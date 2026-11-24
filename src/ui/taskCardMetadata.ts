import { uiText } from "../i18n/runtime";
import { msg } from "@lingui/core/macro";
import { setIcon, setTooltip } from "obsidian";
import type TaskNotesPlugin from "../main";
import type { TaskInfo } from "../types";
import { formatDateTimeForDisplay } from "../utils/dateUtils";
import { parseLinkToPath } from "../utils/linkUtils";
import { convertInternalToUserProperties, isPropertyForField } from "../utils/propertyMapping";
import {
	getDefaultVisibleProperties,
	renderPropertyMetadata,
	updateMetadataVisibility,
	type TaskCardPropertyOptions,
} from "./taskCardProperties";
import { getBlockedByTaskPaths, resolveBlockedConstraint } from "./taskCardRelationships";
import { prepareInteractiveControl } from "./taskCardIndicators";
import { openPopover } from "./kit/popover";
import { BLOCKING_TASKS_SELECTOR } from "./taskCardRelationshipExpansion";
import {
	setTaskCardBlockingControlExpanded,
	toggleTaskCardBlockedByExpansion,
	toggleTaskCardBlockingExpansion,
	type TaskCardSecondaryBadgeHandlers,
	type TaskCardSecondaryBadgeOptions,
} from "./taskCardSecondaryBadges";

const metadataObservers = new WeakMap<HTMLElement, ResizeObserver>();

export function cleanupTaskCardMetadata(metadataLine: HTMLElement): void {
	metadataObservers.get(metadataLine)?.disconnect();
	metadataObservers.delete(metadataLine);
}

/**
 * Keeps a card's metadata on one line, hiding what does not fit behind a "+N" count. With `wrap`,
 * nothing is hidden: the properties wrap onto further lines instead.
 */
export function fitTaskCardMetadata(values: HTMLElement, metadataLine: HTMLElement, plugin?: TaskNotesPlugin, occurrenceScheduled = "", wrap = false): void {
	const atoms: HTMLElement[] = [];
	const groups: Array<{ property: HTMLElement; chips: HTMLElement[] }> = [];
	for (const property of Array.from(values.children) as HTMLElement[]) {
		const chips = Array.from(
			property.querySelectorAll<HTMLElement>(".tag, .context-tag, .task-card__project-link")
		);
		if (chips.length) {
			property.classList.add("task-card__metadata-chips");
			groups.push({ property, chips });
			for (const node of Array.from(property.childNodes)) {
				if (node.nodeType === Node.TEXT_NODE) node.remove();
			}
			atoms.push(...chips);
		} else atoms.push(property);
	}
	const allDateSlots = Array.from(metadataLine.querySelectorAll<HTMLElement>(".task-card__date-slot"));
	const dateSlots = allDateSlots.filter((slot) => slot.childElementCount > 0);
	// The wide Task List keeps an empty column for a date this task lacks (#2756).
	const emptyDateColumns = allDateSlots.length - dateSlots.length;
	const summary = metadataLine.createSpan({
		cls: "task-card__metadata-overflow",
		attr: { "aria-haspopup": "dialog", "aria-expanded": "false" },
	});
	prepareInteractiveControl(summary);
	summary.dataset.occurrenceScheduled = occurrenceScheduled;
	summary.hidden = true;
	let hiddenLabels: string[] = [];
	// Styles separate the first property from a date before it; dates come first on the line but
	// after the properties in the DOM, so CSS cannot tell on its own whether one is showing.
	// The wide Task List also reserves room for each date column showing (data-dates), including
	// the empty column of a date this task lacks, so the dates are never clipped at the start of
	// the line.
	const markVisibleDates = () => {
		const shown = dateSlots.filter((slot) => !slot.hidden).length;
		metadataLine.classList.toggle("task-card__metadata--dated", shown > 0);
		metadataLine.dataset.dates = String(shown + emptyDateColumns);
	};
	markVisibleDates();
	metadataLine.classList.toggle("task-card__metadata--wrap", wrap);
	metadataLine.closest(".task-card")?.classList.toggle("task-card--metadata-wrap", wrap);
	if (wrap) return;
	summary.addEventListener("click", (event) => {
		event.stopPropagation();
		if (!hiddenLabels.length) return;
		const card = summary.closest<HTMLElement>(".task-card");
		const root = summary.closest<HTMLElement>(".tasknotes-plugin") ?? card?.parentElement;
		const path = card?.dataset.taskPath;
		const inDayPanel = !!summary.closest(".tn-calendar-day-panel");
		let currentSummary = summary;
		const resolveAnchor = () => {
			if (!root?.isConnected) return null;
			if (currentSummary.isConnected) return currentSummary;
			const replacement = Array.from(root.querySelectorAll<HTMLElement>(".task-card"))
				.filter((element) => element.dataset.taskPath === path && !!element.closest(".tn-calendar-day-panel") === inDayPanel)
				.flatMap((element) => Array.from(element.querySelectorAll<HTMLElement>(".task-card__metadata-overflow")))
				.find((element) => element.dataset.occurrenceScheduled === occurrenceScheduled);
			if (!replacement) return null;
			currentSummary = replacement;
			currentSummary.setAttribute("aria-expanded", "true");
			return currentSummary;
		};
		const popover = openPopover({
			anchor: summary,
			resolveAnchor,
			app: plugin?.app,
			className: "tn-picker",
			onClose: () => {
				currentSummary.setAttribute("aria-expanded", "false");
			},
		});
		summary.setAttribute("aria-expanded", "true");
		popover.el.setAttribute("role", "dialog");
		popover.el.setAttribute("aria-label", summary.getAttribute("aria-label") || "");
		const list = popover.el.createDiv({ cls: "tn-picker__list" });
		for (const label of hiddenLabels) list.createDiv({ cls: "tn-picker__row", text: label });
		popover.el.tabIndex = -1;
		popover.reposition();
		popover.el.focus();
	});
	const atomSet = new Set<HTMLElement>(atoms);
	const syncGroups = () => {
		for (const group of groups)
			group.property.hidden = group.chips.every((chip) => chip.hidden);
	};
	// Each fits() reads layout after a change, which makes the browser lay out again. In a long
	// list that is the costly part (#2716), so fit() keeps the number of fits() calls small.
	const fits = () => {
		values.hidden = !atoms.some((atom) => !atom.hidden);
		markVisibleDates();
		const valuesBox = values.getBoundingClientRect();
		const lineBox = metadataLine.getBoundingClientRect();
		return [...atoms, ...dateSlots, summary].every((element) => {
			if (element.hidden) return true;
			const bounds = element.getBoundingClientRect();
			const box = atomSet.has(element) ? valuesBox : lineBox;
			// The line is end-aligned in wide lists, so an item can also overflow at its start.
			return bounds.left >= box.left - 0.5 && bounds.right <= box.right + 0.5 && element.scrollWidth <= element.clientWidth + 1;
		});
	};
	const hiddenLabelsNow = () =>
		[...atoms, ...dateSlots]
			.filter((atom) => atom.hidden)
			.map((atom) => atom.getAttribute("aria-label") || atom.firstElementChild?.getAttribute("aria-label") || atom.textContent || "");
	const showSummary = (hidden: string[]) => {
		summary.textContent = hidden.length ? `+${hidden.length}` : "";
		summary.hidden = hidden.length === 0;
	};
	// The observer reports the sizes a fit leaves behind; those are not a reason to fit again.
	const observed = [values, metadataLine];
	const row = metadataLine.closest<HTMLElement>(".task-card__main-row");
	if (row) observed.push(row);
	let settledSizes: Map<Element, { width: number; height: number }> | null = null;
	const recordSettledSizes = () => {
		settledSizes = new Map(
			observed.map((element) => {
				const bounds = element.getBoundingClientRect();
				return [element, { width: bounds.width, height: bounds.height }];
			})
		);
	};
	const fit = () => {
		if (!values.isConnected) {
			cleanupTaskCardMetadata(metadataLine);
			return;
		}
		if (metadataLine.clientWidth === 0) return;
		const overflowFocused = metadataLine.ownerDocument.activeElement === summary;
		values.hidden = false;
		for (const atom of atoms) atom.hidden = false;
		for (const group of groups) group.property.hidden = false;
		for (const slot of dateSlots) slot.hidden = false;
		summary.hidden = true;
		hiddenLabels = [];
		if (fits()) {
			recordSettledSizes();
			return;
		}
		summary.hidden = false;
		summary.textContent = `+${atoms.length + dateSlots.length}`;
		for (const atom of atoms) atom.hidden = true;
		for (const group of groups) group.property.hidden = true;
		for (const slot of dateSlots) {
			if (fits()) break;
			slot.hidden = true;
		}
		// With the dates settled, show every atom and measure once. Atoms are laid out from the
		// start of the values lane and hiding later ones does not move earlier ones, so the
		// longest run that fits now still fits on its own.
		let verified = false;
		if (atoms.length) {
			for (const atom of atoms) atom.hidden = false;
			for (const group of groups) group.property.hidden = false;
			values.hidden = false;
			const lane = values.getBoundingClientRect();
			const bounds = atoms.map((atom) => atom.getBoundingClientRect());
			const clipped = atoms.map((atom) => atom.scrollWidth > atom.clientWidth + 1);
			let fitting = 0;
			while (
				fitting < atoms.length &&
				!clipped[fitting] &&
				bounds[fitting].left >= lane.left - 0.5 &&
				bounds[fitting].right <= lane.right + 0.5
			)
				fitting++;
			for (const atom of atoms.slice(fitting)) atom.hidden = true;
			syncGroups();
			// A later, shorter atom may still fit after the first one that did not. Only atoms
			// no wider than the space left are tried, each with a real measurement.
			let end = fitting > 0 ? bounds[fitting - 1].right : lane.left;
			let laneRight = lane.right;
			for (let index = fitting + 1; index < atoms.length; index++) {
				const width = bounds[index].right - bounds[index].left;
				if (width > laneRight - end + 0.5) continue;
				const atom = atoms[index];
				const wasVerified: boolean = verified;
				atom.hidden = false;
				syncGroups();
				if (fits()) {
					verified = true;
					end = atom.getBoundingClientRect().right;
					laneRight = values.getBoundingClientRect().right;
				} else {
					atom.hidden = true;
					syncGroups();
					verified = wasVerified;
				}
			}
		}
		let hidden = hiddenLabelsNow();
		showSummary(hidden);
		if (!verified && !fits()) {
			// The run measured with every atom showing did not hold up; add atoms back one at a time.
			summary.hidden = false;
			summary.textContent = `+${atoms.length + dateSlots.length}`;
			for (const atom of atoms) atom.hidden = true;
			for (const atom of atoms) {
				atom.hidden = false;
				syncGroups();
				if (!fits()) atom.hidden = true;
			}
			syncGroups();
			values.hidden = !atoms.some((atom) => !atom.hidden);
			markVisibleDates();
			hidden = hiddenLabelsNow();
			showSummary(hidden);
		} else if (verified) {
			// The last accepted atom was measured with the summary still showing its first count.
			values.hidden = !atoms.some((atom) => !atom.hidden);
			markVisibleDates();
		}
		const label = hidden.join(" · ");
		hiddenLabels = hidden;
		summary.setAttribute("aria-label", label);
		setTooltip(summary, label, { placement: "top" });
		recordSettledSizes();
		if (overflowFocused && !summary.hidden && metadataLine.ownerDocument.activeElement === metadataLine.ownerDocument.body) {
			summary.focus({ preventScroll: true });
		}
	};
	const Observer = metadataLine.ownerDocument.defaultView?.ResizeObserver;
	if (Observer) {
		const observer = new Observer((entries?: ResizeObserverEntry[]) => {
			const sizes = settledSizes;
			const unchanged =
				!!sizes &&
				!!entries?.length &&
				entries.every((entry) => {
					const settled = sizes.get(entry.target);
					const box = entry.borderBoxSize?.[0];
					return !!settled && !!box && Math.abs(box.inlineSize - settled.width) <= 0.5 && Math.abs(box.blockSize - settled.height) <= 0.5;
				});
			if (!unchanged) fit();
		});
		// The line can be sized to what it shows, so it does not grow when the list widens. The
		// row does, so it is watched too and hidden properties come back when there is room.
		for (const element of observed) observer.observe(element);
		metadataObservers.set(metadataLine, observer);
	}
}

export interface RenderTaskCardMetadataConfig {
	metadataLine: HTMLElement;
	card: HTMLElement;
	task: TaskInfo;
	plugin: TaskNotesPlugin;
	visibleProperties?: string[];
	propertyOptions?: TaskCardPropertyOptions & Pick<TaskCardSecondaryBadgeOptions, "showSecondaryBadges">;
	onBlockedByToggle: () => void;
	onBlockingToggle: () => void;
}

export interface RenderTaskCardMetadataLineConfig {
	metadataLine: HTMLElement;
	card: HTMLElement;
	task: TaskInfo;
	plugin: TaskNotesPlugin;
	visibleProperties?: string[];
	propertyOptions?: TaskCardPropertyOptions & Pick<TaskCardSecondaryBadgeOptions, "showSecondaryBadges">;
	handlers: Pick<TaskCardSecondaryBadgeHandlers, "toggleBlockedByTasks" | "toggleBlockingTasks">;
}

function getPropertiesToShow(
	visibleProperties: string[] | undefined,
	plugin: TaskNotesPlugin
): string[] {
	return (
		visibleProperties ||
		(plugin.settings.defaultVisibleProperties
			? convertInternalToUserProperties(plugin.settings.defaultVisibleProperties, plugin)
			: getDefaultVisibleProperties(plugin))
	);
}

function createBlockedMetadataPill(config: RenderTaskCardMetadataConfig): HTMLElement | null {
	const { metadataLine, card, task, plugin, onBlockedByToggle } = config;
	if (!task.isBlocked) {
		return null;
	}

	const blocked = resolveBlockedConstraint(task, plugin);
	if (blocked.state !== "start" && blocked.state !== "finish") {
		return null;
	}
	const isFinish = blocked.state === "finish";
	const blockedLabel = plugin.i18n.translate(
		isFinish
			? msg({ message: "{label} · finish", context: "ui.taskCard.blockedFinish" })
			: msg({ message: "{label} · start", context: "ui.taskCard.blockedStart" }),
		{
			label: plugin.i18n.translate(
				msg({ message: "Blocked", context: "ui.taskCard.blockedBadge" })
			),
		}
	);
	const pillText = `${blockedLabel} (${blocked.count})`;
	const blockedPill = metadataLine.createSpan({
		cls: `task-card__metadata-pill task-card__metadata-pill--blocked ${
			isFinish ? "is-finish-blocked" : "is-start-blocked"
		}`,
		text: pillText,
	});
	setTooltip(
		blockedPill,
		plugin.i18n.translate(
			isFinish
				? msg({
						message: "Can start, but cannot finish yet — waiting on a predecessor",
						context: "ui.taskCard.blockedFinishTooltip",
					})
				: msg({
						message: "Cannot start yet — waiting on a predecessor",
						context: "ui.taskCard.blockedStartTooltip",
					})
		),
		{
			placement: "top",
		}
	);

	if (getBlockedByTaskPaths(task, plugin.app).length > 0) {
		prepareInteractiveControl(blockedPill);
		blockedPill.setAttribute("aria-label", pillText);
		blockedPill.setAttribute(
			"aria-expanded",
			String(Boolean(card.querySelector(".task-card__blocked-by")))
		);
		blockedPill.addEventListener("click", (event) => {
			event.stopPropagation();
			onBlockedByToggle();
		});
	}

	return blockedPill;
}

function createBlockingMetadataPill(config: RenderTaskCardMetadataConfig): HTMLElement | null {
	const { metadataLine, card, task, plugin, onBlockingToggle } = config;
	if (!task.isBlocking) {
		return null;
	}

	const blockingLabel = plugin.i18n.translate(
		msg({ message: "Blocking", context: "ui.taskCard.blockingBadge" })
	);
	const blockingCount = task.blocking?.length ?? 0;
	const pillText = blockingCount > 0 ? `${blockingLabel} (${blockingCount})` : blockingLabel;
	const blockingPill = metadataLine.createSpan({
		cls: "task-card__metadata-pill task-card__metadata-pill--blocking",
		text: pillText,
	});
	if (blockingCount > 0) {
		prepareInteractiveControl(blockingPill);
		setTaskCardBlockingControlExpanded(
			blockingPill,
			Boolean(card.querySelector(BLOCKING_TASKS_SELECTOR))
		);
		blockingPill.addEventListener("click", (event) => {
			event.stopPropagation();
			onBlockingToggle();
		});
	}
	setTooltip(
		blockingPill,
		plugin.i18n.translate(
			msg({
				message: "This task is blocking another task",
				context: "ui.taskCard.blockingBadgeTooltip",
			})
		),
		{
			placement: "top",
		}
	);
	return blockingPill;
}

function createGoogleCalendarSyncPill(config: RenderTaskCardMetadataConfig): HTMLElement | null {
	const { metadataLine, task, plugin } = config;
	if (!task.googleCalendarEventId) {
		return null;
	}

	const syncPill = metadataLine.createSpan({
		cls: "task-card__metadata-pill task-card__metadata-pill--google-calendar",
	});
	setIcon(syncPill, "calendar");
	setTooltip(
		syncPill,
		plugin.i18n.translate(
			msg({
				message: "Synced to Google Calendar",
				context: "ui.taskCard.googleCalendarSyncTooltip",
			})
		),
		{
			placement: "top",
		}
	);
	return syncPill;
}

function createOccurrenceMetadataPill(config: RenderTaskCardMetadataConfig): HTMLElement | null {
	const { metadataLine, task, plugin } = config;
	if (!task.recurrence_parent || !task.occurrence_date) {
		return null;
	}

	const dateLabel = formatDateTimeForDisplay(task.occurrence_date, {
		dateDisplayFormat: plugin.settings.dateDisplayFormat,
		dateFormat: "MMM d",
		showTime: false,
		userTimeFormat: plugin.settings.calendarViewSettings?.timeFormat,
	});
	const pill = metadataLine.createSpan({
		cls: "task-card__metadata-pill task-card__metadata-pill--occurrence",
	});
	setIcon(pill, "refresh-ccw");
	pill.createSpan({
		text: uiText(
			msg({
				message: "Occurrence: {dateLabel}",
				context: "ui/taskCardMetadata: createOccurrenceMetadataPill text",
			}),
			{ dateLabel: dateLabel }
		),
	});
	prepareInteractiveControl(pill);
	pill.setAttribute(
		"aria-label",
		uiText(
			msg({
				message: "Open recurring parent for occurrence on {occurrence_date}",
				context: "ui/taskCardMetadata: createOccurrenceMetadataPill display",
			}),
			{ occurrence_date: task.occurrence_date }
		)
	);
	setTooltip(
		pill,
		uiText(
			msg({
				message: "Occurrence of {recurrence_parent} on {occurrence_date}",
				context: "ui/taskCardMetadata: createOccurrenceMetadataPill display",
			}),
			{ recurrence_parent: task.recurrence_parent, occurrence_date: task.occurrence_date }
		),
		{
			placement: "top",
		}
	);
	pill.addEventListener("click", (event) => {
		event.stopPropagation();
		const parentPath = parseLinkToPath(task.recurrence_parent || "");
		void plugin.app.workspace.openLinkText(parentPath, task.path, false);
	});
	return pill;
}

/** The card heading already shows the title, so the file name would repeat it. */
function isTitleProperty(propertyId: string, plugin: TaskNotesPlugin): boolean {
	return (
		propertyId === "file.name" ||
		propertyId === "file.basename" ||
		isPropertyForField(propertyId, "title", plugin)
	);
}

export function renderTaskCardMetadata(config: RenderTaskCardMetadataConfig): HTMLElement[] {
	const { metadataLine, card, task, plugin, visibleProperties, propertyOptions = {} } = config;
	cleanupTaskCardMetadata(metadataLine);
	metadataLine.empty();
	const metadataElements: HTMLElement[] = [];
	const propertiesToShow = getPropertiesToShow(visibleProperties, plugin);
	for (const field of ["scheduled", "due"] as const) {
		metadataLine.classList.toggle(`task-card__metadata--with-${field}`,
			propertiesToShow.some((property) => isPropertyForField(property, field, plugin)));
	}

	const occurrencePill = createOccurrenceMetadataPill(config);
	if (occurrencePill) {
		metadataElements.push(occurrencePill);
	}

	for (const propertyId of propertiesToShow) {
		if (
			isPropertyForField(propertyId, "status", plugin) ||
			isPropertyForField(propertyId, "priority", plugin) ||
			isTitleProperty(propertyId, plugin)
		) {
			continue;
		}

		// The recurrence indicator on the title line already marks a repeating task. Inline cards
		// have no indicators, so they keep the property.
		if (
			propertyOptions.showSecondaryBadges !== false &&
			card.querySelector(".task-card__badges") &&
			task.recurrence &&
			isPropertyForField(propertyId, "recurrence", plugin)
		) {
			continue;
		}

		if (propertyId === "blocked") {
			const blockedPill = createBlockedMetadataPill(config);
			if (blockedPill) {
				metadataElements.push(blockedPill);
			}
			continue;
		}

		if (propertyId === "blocking") {
			const blockingPill = createBlockingMetadataPill(config);
			if (blockingPill) {
				metadataElements.push(blockingPill);
			}
			continue;
		}

		if (propertyId === "googleCalendarSync") {
			const syncPill = createGoogleCalendarSyncPill(config);
			if (syncPill) {
				metadataElements.push(syncPill);
			}
			continue;
		}

		const propertyElement = renderPropertyMetadata(
			metadataLine,
			propertyId,
			task,
			plugin,
			propertyOptions
		);
		if (propertyElement) {
			metadataElements.push(propertyElement);
		}
	}

	// Attachment names on the card replace the paperclip count. Badges render (and update) before
	// the metadata, so the count is removed here.
	if (metadataElements.some((element) => element.querySelector(".task-card__attachment-link"))) {
		card.querySelector(".task-card__attachment-indicator")?.remove();
	}
	updateMetadataVisibility(metadataLine, metadataElements);
	metadataLine.hidden = metadataElements.length === 0;
	card.classList.toggle("task-card--metadata-empty", metadataLine.hidden);
	const values = metadataLine.createSpan({ cls: "task-card__metadata-values" });
	for (const element of metadataElements) {
		if (!element.classList.contains("task-card__metadata-date")) values.appendChild(element);
	}
	metadataLine.prepend(values);
	// Date slots keep a dated row's dates in their columns in the wide Task List, with an empty
	// column for a date the task lacks (#2756). A task with no date shows none, so it gets no
	// slots and its properties keep the whole line (#2782).
	const hasDate = metadataElements.some((element) =>
		element.classList.contains("task-card__metadata-date")
	);
	for (const field of ["scheduled", "due"] as const) {
		if (
			!hasDate ||
			!propertiesToShow.some((property) => isPropertyForField(property, field, plugin))
		)
			continue;
		const slot = metadataLine.createSpan({
			cls: `task-card__date-slot task-card__date-slot--${field}`,
		});
		const date = metadataElements.find((element) =>
			element.classList.contains(`task-card__metadata-date--${field}`)
		);
		slot.hidden = !date;
		if (date) slot.appendChild(date);
	}
	fitTaskCardMetadata(
		values,
		metadataLine,
		plugin,
		propertyOptions.occurrenceScheduled,
		card.classList.contains("task-card--layout-inline")
			? plugin.settings.wrapInlineTaskProperties === true
			: plugin.settings.wrapTaskCardProperties === true
	);
	return metadataElements;
}

export function renderTaskCardMetadataLine(
	config: RenderTaskCardMetadataLineConfig
): HTMLElement[] {
	const { metadataLine, card, task, plugin, visibleProperties, propertyOptions, handlers } =
		config;

	return renderTaskCardMetadata({
		metadataLine,
		card,
		task,
		plugin,
		visibleProperties,
		propertyOptions,
		onBlockingToggle: () => void toggleTaskCardBlockingExpansion(card, task, handlers),
		onBlockedByToggle: () =>
			void toggleTaskCardBlockedByExpansion({
				card,
				task,
				plugin,
				handlers,
			}),
	});
}

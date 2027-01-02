import { uiData } from "../i18n/dataText";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Menu, setIcon, setTooltip, TFile } from "obsidian";
import TaskNotesPlugin from "../main";
import { TaskDependency, TaskDependencyRelType, TaskInfo } from "../types";
import {
	DEFAULT_DEPENDENCY_RELTYPE,
	type DependencyGapUnit,
	formatDependencyLink,
	normalizeDependencyEntry,
	parseDependencyGap,
	resolveDependencyEntry,
} from "../utils/dependencyUtils";
import { appendInternalLink, type LinkServices } from "../ui/renderers/linkRenderer";
import { createTaskModalTaskRow } from "./taskModalTaskRow";
import { stringifyUnknown } from "../utils/stringUtils";
import { uiNumber } from "../i18n/formatters";
import {
	DEPENDENCY_RELTYPE_LABELS,
	DEPENDENCY_RELTYPE_ORDER,
	dependencyReltypeMeaning,
	dependencyReltypeMenuTitle,
	type DependencyReltypeSide,
} from "../ui/dependencyReltypeOptions";
import { DependencyLagModal } from "./DependencyLagModal";

export interface DependencyItem {
	dependency: TaskDependency;
	name: string;
	path?: string;
	unresolved?: boolean;
}

export interface CreateDependencyContext {
	plugin: TaskNotesPlugin;
	sourcePath: string;
}

export interface RenderDependencyListOptions {
	plugin: TaskNotesPlugin;
	listEl: HTMLElement | undefined;
	items: DependencyItem[];
	linkServices: LinkServices;
	translate: (key: MessageDescriptor, params?: Record<string, string | number>) => string;
	onRemove: (index: number) => void;
	/** Omit to render rows without reltype and gap controls. */
	reltypeControls?: DependencyReltypeControls;
}

export interface DependencyReltypeControls {
	side: DependencyReltypeSide;
	/** Like `onGapChange`, must not re-render the list: the row relabels its own control. */
	onReltypeChange: (index: number, reltype: TaskDependencyRelType) => void;
	/** `gap` is undefined when the entry composes no duration, which removes a stored gap. */
	onGapChange: (index: number, gap: string | undefined) => void;
}

const GAP_UNIT_INTL: Record<DependencyGapUnit, string> = { hours: "hour", days: "day", weeks: "week" };

export function createDependencyItemFromFile(
	{ plugin, sourcePath }: CreateDependencyContext,
	file: TFile
): DependencyItem {
	const uid = formatDependencyLink(
		plugin.app,
		sourcePath,
		file.path,
		plugin.settings.useFrontmatterMarkdownLinks
	);
	return {
		dependency: { uid, reltype: DEFAULT_DEPENDENCY_RELTYPE },
		path: file.path,
		name: file.basename,
	};
}

export function createDependencyItemFromDependency(
	{ plugin, sourcePath }: CreateDependencyContext,
	dependency: TaskDependency
): DependencyItem {
	const normalized = normalizeDependencyEntry(dependency);
	if (!normalized) {
		const fallbackName =
			typeof dependency === "object" &&
			dependency &&
			"uid" in dependency &&
			typeof dependency.uid === "string"
				? dependency.uid
				: stringifyUnknown(dependency);
		return {
			dependency: { uid: fallbackName, reltype: DEFAULT_DEPENDENCY_RELTYPE },
			name: fallbackName,
			unresolved: true,
		};
	}

	const resolution = resolveDependencyEntry(plugin.app, sourcePath, normalized);
	if (resolution) {
		const name = resolution.file?.basename || resolution.path.split("/").pop() || normalized.uid;
		return {
			dependency: normalized,
			path: resolution.path,
			name,
		};
	}

	const cleaned = normalized.uid.replace(/^\[\[/, "").replace(/\]\]$/, "");
	return {
		dependency: normalized,
		name: cleaned || dependency.uid,
		unresolved: true,
	};
}

/** The entry on the blocked task that links back to `taskPath`: a blocking edge is stored there, not on the blocker. */
export function findBlockingEdgeDependency(
	plugin: TaskNotesPlugin,
	taskPath: string,
	blockedTask: Pick<TaskInfo, "path" | "blockedBy">
): TaskDependency | null {
	for (const entry of blockedTask.blockedBy ?? []) {
		const normalized = normalizeDependencyEntry(entry);
		if (
			normalized &&
			resolveDependencyEntry(plugin.app, blockedTask.path, normalized)?.path === taskPath
		) {
			return normalized;
		}
	}
	return null;
}

export function createDependencyItemFromPath(
	{ plugin, sourcePath }: CreateDependencyContext,
	path: string
): DependencyItem {
	const file = plugin.app.vault.getAbstractFileByPath(path);
	if (file instanceof TFile) {
		return createDependencyItemFromFile({ plugin, sourcePath }, file);
	}

	const basename = path.split("/").pop() || path;
	const nameWithoutExt = basename.replace(/\.md$/i, "");
	return {
		dependency: {
			uid: `[[${nameWithoutExt}]]`,
			reltype: DEFAULT_DEPENDENCY_RELTYPE,
		},
		path,
		name: nameWithoutExt,
		unresolved: true,
	};
}

export interface DependencyCandidateOptions {
	plugin: TaskNotesPlugin;
	sourcePath: string;
	allTasks: readonly TaskInfo[];
	existingItems: readonly DependencyItem[];
	currentPath?: string;
	/** Tasks left out even though they are not listed, such as dependents that already link here. */
	excludedPaths?: readonly string[];
}

export function dependencyItemExists(
	items: readonly DependencyItem[],
	item: DependencyItem
): boolean {
	return items.some(
		(existing) =>
			existing.dependency.uid === item.dependency.uid ||
			(Boolean(item.path) && existing.path === item.path)
	);
}

export function addDependencyItem(
	items: readonly DependencyItem[],
	item: DependencyItem
): DependencyItem[] {
	if (dependencyItemExists(items, item)) {
		return [...items];
	}

	return [...items, item];
}

export function removeDependencyItemAtIndex(
	items: readonly DependencyItem[],
	indexToRemove: number
): DependencyItem[] {
	return items.filter((_, index) => index !== indexToRemove);
}

export function updateDependencyItemAtIndex(
	items: readonly DependencyItem[],
	indexToUpdate: number,
	patch: Partial<TaskDependency>
): DependencyItem[] {
	return items.map((item, index) =>
		index === indexToUpdate ? { ...item, dependency: { ...item.dependency, ...patch } } : item
	);
}

const dependencyListRenderVersions = new WeakMap<HTMLElement, number>();

export async function renderDependencyList({
	plugin,
	listEl,
	items,
	linkServices,
	translate,
	onRemove,
	reltypeControls,
}: RenderDependencyListOptions): Promise<void> {
	if (!listEl) {
		return;
	}

	listEl.toggleClass("task-dependency-list--with-reltype", Boolean(reltypeControls));
	const version = (dependencyListRenderVersions.get(listEl) ?? 0) + 1;
	dependencyListRenderVersions.set(listEl, version);
	// Build off-DOM so concurrent renders cannot interleave rows in the visible list.
	const rows = listEl.cloneNode(false) as HTMLElement;

	for (const [index, item] of items.entries()) {
		if (dependencyListRenderVersions.get(listEl) !== version) return;

		const hasResolvedTaskPath = Boolean(item.path && !item.unresolved);
		const itemEl = rows.createDiv({
			cls: hasResolvedTaskPath
				? "task-project-item task-project-item--task-card"
				: "task-project-item",
		});
		if (item.unresolved) {
			itemEl.addClass("task-project-item--unresolved");
			setTooltip(
				itemEl,
				translate(msg({ message: "Could not resolve: {entries}", context: "contextMenus.task.dependencies.notices.unresolved" }), {
					entries: item.dependency.uid,
				}),
				{ placement: "top" }
			);
		}

		const contentEl = itemEl.createDiv({
			cls: hasResolvedTaskPath ? "task-project-card-host" : "task-project-info",
		});

		if (item.path && !item.unresolved) {
			await renderResolvedDependency(plugin, contentEl, item, linkServices);
			if (dependencyListRenderVersions.get(listEl) !== version) return;
		} else {
			renderUnresolvedDependency(contentEl, item);
		}

		if (reltypeControls) {
			renderReltypeControl(itemEl, {
				plugin,
				item,
				index,
				controls: reltypeControls,
				translate,
				isCurrent: () => dependencyListRenderVersions.get(listEl) === version,
			});
		}

		const removeBtn = itemEl.createEl("button", {
			cls: "task-project-remove",
			text: "×",
		});
		setTooltip(removeBtn, translate(msg({ message: "Remove task", context: "modals.task.dependencies.removeTaskTooltip" })), {
			placement: "top",
		});
		removeBtn.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			// The visible rows may belong to an older list while its replacement loads.
			if (dependencyListRenderVersions.get(listEl) !== version) return;
			onRemove(index);
		});
	}

	if (dependencyListRenderVersions.get(listEl) === version) {
		listEl.replaceChildren(...rows.childNodes);
	}
}

interface ReltypeControlOptions {
	plugin: TaskNotesPlugin;
	item: DependencyItem;
	index: number;
	controls: DependencyReltypeControls;
	translate: RenderDependencyListOptions["translate"];
	/** False once a newer render has started, when `index` may no longer be this row's. */
	isCurrent: () => boolean;
}

function renderReltypeControl(itemEl: HTMLElement, options: ReltypeControlOptions): void {
	const { plugin, item, index, controls, translate, isCurrent } = options;
	const { side } = controls;
	let { reltype, gap } = item.dependency;

	itemEl.addClass("task-project-item--with-reltype");
	const button = itemEl.createEl("button", {
		cls: "task-dependency-reltype",
		attr: { type: "button", "aria-haspopup": "menu" },
	});
	const labelEl = button.createSpan({ cls: "task-dependency-reltype__label" });
	const lagEl = button.createSpan({ cls: "task-dependency-reltype__lag" });
	setIcon(button.createSpan({ cls: "task-dependency-reltype__chevron" }), "chevron-down");

	const refresh = () => {
		labelEl.textContent = translate(DEPENDENCY_RELTYPE_LABELS[reltype]);
		lagEl.textContent = formatLag(gap);
		lagEl.toggleClass("is-hidden", !gap);
		const meaning = dependencyReltypeMeaning(translate, side, reltype);
		button.setAttr("aria-label", meaning);
		setTooltip(button, meaning, { placement: "top" });
	};
	refresh();

	button.addEventListener("click", (event) => {
		event.preventDefault();
		event.stopPropagation();
		if (!isCurrent()) return;

		const menu = new Menu();
		for (const option of DEPENDENCY_RELTYPE_ORDER) {
			menu.addItem((menuItem) =>
				menuItem
					.setTitle(dependencyReltypeMenuTitle(translate, side, option))
					.setChecked(option === reltype)
					.onClick(() => {
						if (!isCurrent() || option === reltype) return;
						reltype = option;
						refresh();
						controls.onReltypeChange(index, reltype);
					})
			);
		}
		menu.addSeparator();

		const currentGap = gap;
		const parsedGap = parseDependencyGap(currentGap);
		if (currentGap && !parsedGap) {
			// Read-only: any value composed here would replace a duration this control cannot express.
			menu.addItem((menuItem) =>
				menuItem
					.setTitle(
						translate(msg({ message: "Custom offset: {gap}", context: "modals.task.dependencies.gap.exotic" }), { gap: currentGap })
					)
					.setIcon("timer")
					.setDisabled(true)
			);
		} else {
			menu.addItem((menuItem) =>
				menuItem
					.setTitle(translate(msg({ message: "Set lag…", context: "modals.task.dependencies.gap.setLag" })))
					.setIcon("timer")
					.onClick(() => {
						new DependencyLagModal(plugin.app, translate, parsedGap, (nextGap) => {
							if (!isCurrent() || nextGap === gap) return;
							gap = nextGap;
							refresh();
							controls.onGapChange(index, nextGap);
						}).open();
					})
			);
		}
		const rect = button.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom });
	});
}

function formatLag(gap: string | undefined): string {
	if (!gap) return "";
	const parsed = parseDependencyGap(gap);
	if (!parsed) return gap;
	return uiNumber(parsed.value, {
		style: "unit",
		unit: GAP_UNIT_INTL[parsed.unit],
		unitDisplay: "narrow",
		signDisplay: "always",
	});
}

async function renderResolvedDependency(
	plugin: TaskNotesPlugin,
	contentEl: HTMLElement,
	item: DependencyItem,
	linkServices: LinkServices
): Promise<void> {
	if (!item.path) {
		return;
	}

	const taskInfo = await plugin.cacheManager.getCachedTaskInfo(item.path);
	if (taskInfo) {
		contentEl.appendChild(createTaskModalTaskRow(taskInfo, plugin));
		return;
	}

	const nameEl = contentEl.createSpan({ cls: "task-project-name clickable-dependency" });
	appendInternalLink(nameEl, item.path, uiData(item.name, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"), linkServices, {
		cssClass: "task-dependency-link internal-link",
		hoverSource: "tasknotes-dependency-link",
		showErrorNotices: true,
	});
	if (item.path !== item.name) {
		contentEl.createDiv({ cls: "task-project-path", text: item.path });
	}
}

/** Sits where a task's status glyph would, so missing tasks align with the found ones. */
function renderUnresolvedDependency(contentEl: HTMLElement, item: DependencyItem): void {
	setIcon(contentEl.createSpan({ cls: "tn-task-modal__task-row-placeholder" }), "unlink");
	const nameEl = contentEl.createSpan({ cls: "task-project-name" });
	nameEl.textContent = item.name;
}

export function candidateDependencyUid(
	plugin: TaskNotesPlugin,
	sourcePath: string,
	task: TaskInfo
): string {
	return formatDependencyLink(
		plugin.app,
		sourcePath,
		task.path,
		plugin.settings.useFrontmatterMarkdownLinks
	);
}

export function getBlockedByDependencyCandidates({
	plugin,
	sourcePath,
	allTasks,
	existingItems,
	currentPath,
}: DependencyCandidateOptions): TaskInfo[] {
	const existingUids = new Set(existingItems.map((item) => item.dependency.uid));
	return allTasks.filter((candidate) => {
		if (currentPath && candidate.path === currentPath) {
			return false;
		}
		const candidateUid = candidateDependencyUid(plugin, sourcePath, candidate);
		return !existingUids.has(candidateUid);
	});
}

export function getBlockingDependencyCandidates({
	plugin,
	sourcePath,
	allTasks,
	existingItems,
	currentPath,
	excludedPaths = [],
}: DependencyCandidateOptions): TaskInfo[] {
	const existingPaths = new Set([
		...existingItems
			.map((item) => item.path)
			.filter((path): path is string => typeof path === "string"),
		...excludedPaths,
	]);
	const existingUids = new Set(existingItems.map((item) => item.dependency.uid));

	return allTasks.filter((candidate) => {
		if (currentPath && candidate.path === currentPath) {
			return false;
		}
		if (existingPaths.has(candidate.path)) {
			return false;
		}
		const candidateUid = candidateDependencyUid(plugin, sourcePath, candidate);
		return !existingUids.has(candidateUid);
	});
}

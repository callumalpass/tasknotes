import type { MessageSuffix } from "../i18n/concepts";
import { messageForKey } from "../i18n/messages";
import { msg } from "@lingui/core/macro";
import { Notice, setTooltip } from "obsidian";
import type TaskNotesPlugin from "../main";
import type { TaskInfo } from "../types";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { createRecurrenceClickHandler, createReminderClickHandler } from "./taskCardActions";
import {
	getAttachmentCountLabel,
	getChevronTooltip,
	getRecurrenceTooltip,
	getReminderTooltip,
} from "./taskCardHelpers";
import { createBadgeIndicator, updateBadgeIndicator } from "./taskCardIndicators";
import {
	BLOCKING_TASKS_SELECTOR,
	removeRelationshipContainer,
} from "./taskCardRelationshipExpansion";
import { type BlockedConstraintState, resolveBlockedConstraint } from "./taskCardRelationships";
import { type TaskCardPresentationOptions } from "./taskCardPresentation";

export interface TaskCardSecondaryBadgeOptions {
	propertyLabels?: TaskCardPresentationOptions["propertyLabels"];
	showSecondaryBadges?: boolean;
	showDescriptionIndicator?: boolean;
}

export interface TaskCardSecondaryBadgeHandlers {
	toggleSubtasks(card: HTMLElement, task: TaskInfo, expanded: boolean): Promise<void>;
	toggleBlockingTasks(card: HTMLElement, task: TaskInfo, expanded: boolean): Promise<void>;
	toggleBlockedByTasks(card: HTMLElement, task: TaskInfo, expanded: boolean): Promise<void>;
}

export interface RenderTaskCardSecondaryBadgesOptions {
	card: HTMLElement;
	badgesContainer: HTMLElement | null;
	task: TaskInfo;
	plugin: TaskNotesPlugin;
	hasDetails: boolean;
	propertyOptions: TaskCardSecondaryBadgeOptions;
	handlers: TaskCardSecondaryBadgeHandlers;
}

export interface UpdateTaskCardSecondaryBadgesOptions {
	card: HTMLElement;
	mainRow: HTMLElement | null;
	task: TaskInfo;
	plugin: TaskNotesPlugin;
	hasDetails: boolean;
	propertyOptions: TaskCardSecondaryBadgeOptions;
	handlers: TaskCardSecondaryBadgeHandlers;
}

export interface ToggleBlockedByExpansionOptions {
	card: HTMLElement;
	task: TaskInfo;
	plugin: TaskNotesPlugin;
	handlers: Pick<TaskCardSecondaryBadgeHandlers, "toggleBlockedByTasks">;
}

const SECONDARY_BADGE_SELECTORS = [
	".task-card__recurring-indicator",
	".task-card__reminder-indicator",
	".task-card__details-indicator",
	".task-card__attachment-indicator",
	".task-card__project-indicator",
	".task-card__chevron",
	".task-card__blocking-toggle",
	".task-card__blocked-toggle",
];

function getTaskCardBadgeLogger(plugin: TaskNotesPlugin) {
	return createTaskNotesLogger({
		tag: "TaskCard/Badges",
		isDebugEnabled: () => plugin.settings.enableDebugLogging,
	});
}

function tTaskCard(
	plugin: TaskNotesPlugin,
	key: MessageSuffix<"ui.taskCard.">,
	vars?: Record<string, string | number>
): string {
	return plugin.i18n.translate(messageForKey(`ui.taskCard.${key}`), vars);
}

function canToggleProjectSubtasks(plugin: TaskNotesPlugin): boolean {
	return plugin.settings?.showExpandableSubtasks === true;
}

function shouldExpandSubtasksByDefault(plugin: TaskNotesPlugin): boolean {
	// Only auto-expand by default when expandable subtasks are enabled.
	return plugin.settings?.expandSubtasksByDefault === true && canToggleProjectSubtasks(plugin);
}

export function isTaskCardSubtasksExpanded(task: TaskInfo, plugin: TaskNotesPlugin): boolean {
	if (!canToggleProjectSubtasks(plugin)) {
		return false;
	}

	return (
		plugin.expandedProjectsService?.isExpanded(
			task.path,
			shouldExpandSubtasksByDefault(plugin)
		) || false
	);
}

function syncBadgeInteractionLayout(card: HTMLElement): void {
	const badges = card.querySelector<HTMLElement>(".task-card__badges");
	const interactive = Boolean(badges?.querySelector('[role="button"]'));
	badges?.classList.toggle("task-card__badges--interactive", interactive);
	card.classList.toggle("task-card--has-interactive-badges", interactive);
	card.classList.toggle("task-card--has-decorative-badges", Boolean(badges?.childElementCount) && !interactive);
	card.classList.toggle("task-card--has-chevron", Boolean(badges?.querySelector(".task-card__chevron")));
}

function removeSecondaryBadges(card: HTMLElement): void {
	for (const selector of SECONDARY_BADGE_SELECTORS) {
		for (const badge of card.querySelectorAll(selector)) {
			badge.remove();
		}
	}
	removeRelationshipContainer(card, ".task-card__subtasks");
	removeRelationshipContainer(card, BLOCKING_TASKS_SELECTOR);
	removeRelationshipContainer(card, ".task-card__blocked-by");
	syncBadgeInteractionLayout(card);
}

function updateChevronElement(
	chevron: HTMLElement,
	plugin: TaskNotesPlugin,
	expanded: boolean
): void {
	chevron.classList.toggle("task-card__chevron--expanded", expanded);
	const tooltip = getChevronTooltip(plugin, expanded);
	chevron.setAttribute("aria-label", tooltip);
	setTooltip(chevron, tooltip, { placement: "top" });
}

function createChevronClickHandler(
	task: TaskInfo,
	plugin: TaskNotesPlugin,
	card: HTMLElement,
	handlers: TaskCardSecondaryBadgeHandlers
): () => void {
	return () => {
		void (async () => {
			const logger = getTaskCardBadgeLogger(plugin);
			try {
				if (!plugin.expandedProjectsService) {
					new Notice(plugin.i18n.translate(msg({ message: "Service not available. Please try reloading the plugin.", context: "notices.interface.serviceUnavailable" })));
					return;
				}

				const chevron = card.querySelector<HTMLElement>(".task-card__chevron");
				if (!chevron) {
					return;
				}

				const newExpanded = plugin.expandedProjectsService.toggle(
					task.path,
					shouldExpandSubtasksByDefault(plugin)
				);
				updateChevronElement(chevron, plugin, newExpanded);
				await handlers.toggleSubtasks(card, task, newExpanded);
			} catch (error) {
				logger.error("Error toggling subtasks", {
					category: "internal",
					operation: "toggle-subtasks",
					details: { taskPath: task.path },
					error,
				});
				new Notice(plugin.i18n.translate(msg({ message: "Failed to toggle subtasks", context: "notices.interface.subtasksFailed" })));
			}
		})();
	};
}

/**
 * Toggles the inline subtask list for a project task card. Used by the folder
 * (project) badge so it works whether or not the expand chevron is rendered,
 * keeping the chevron visual in sync when it is present. Shares expansion state
 * with the chevron via expandedProjectsService, so the two never diverge.
 */
function createProjectSubtasksToggleHandler(
	task: TaskInfo,
	plugin: TaskNotesPlugin,
	card: HTMLElement,
	handlers: TaskCardSecondaryBadgeHandlers
): () => void {
	return () => {
		void (async () => {
			const logger = getTaskCardBadgeLogger(plugin);
			try {
				if (!plugin.expandedProjectsService) {
					new Notice(plugin.i18n.translate(msg({ message: "Service not available. Please try reloading the plugin.", context: "notices.interface.serviceUnavailable" })));
					return;
				}

				const newExpanded = plugin.expandedProjectsService.toggle(
					task.path,
					shouldExpandSubtasksByDefault(plugin)
				);

				const chevron = card.querySelector<HTMLElement>(".task-card__chevron");
				if (chevron) {
					updateChevronElement(chevron, plugin, newExpanded);
				}

				await handlers.toggleSubtasks(card, task, newExpanded);
			} catch (error) {
				logger.error("Error toggling project subtasks", {
					category: "internal",
					operation: "toggle-project-subtasks",
					details: { taskPath: task.path },
					error,
				});
				new Notice(plugin.i18n.translate(msg({ message: "Failed to toggle subtasks", context: "notices.interface.subtasksFailed" })));
			}
		})();
	};
}

export function setTaskCardBlockingControlExpanded(control: HTMLElement, expanded: boolean): void {
	control.classList.toggle("task-card__blocking-toggle--expanded", expanded);
	control.setAttribute("aria-expanded", String(expanded));
}

export async function toggleTaskCardBlockingExpansion(
	card: HTMLElement,
	task: TaskInfo,
	handlers: Pick<TaskCardSecondaryBadgeHandlers, "toggleBlockingTasks">
): Promise<void> {
	const expanded = !card.querySelector(BLOCKING_TASKS_SELECTOR);
	for (const control of card.querySelectorAll<HTMLElement>(
		'.task-card__blocking-toggle, .task-card__metadata-pill--blocking[role="button"]'
	)) {
		if (control.closest(".task-card") === card) {
			setTaskCardBlockingControlExpanded(control, expanded);
		}
	}
	await handlers.toggleBlockingTasks(card, task, expanded);
}

function createBlockedByToggleClickHandler(
	task: TaskInfo,
	plugin: TaskNotesPlugin,
	card: HTMLElement,
	handlers: TaskCardSecondaryBadgeHandlers
): () => void {
	return () => {
		void toggleTaskCardBlockedByExpansion({ card, task, plugin, handlers });
	};
}

export function syncTaskCardBlockedByExpansionControls(card: HTMLElement, expanded: boolean): void {
	const toggle = card.querySelector<HTMLElement>(".task-card__blocked-toggle");
	if (toggle) {
		toggle.classList.toggle("task-card__blocked-toggle--expanded", expanded);
		toggle.setAttribute("aria-expanded", String(expanded));
	}

	for (const pill of card.querySelectorAll<HTMLElement>(".task-card__metadata-pill--blocked")) {
		if (pill.getAttribute("role") === "button") {
			pill.setAttribute("aria-expanded", String(expanded));
		}
	}
}

export async function toggleTaskCardBlockedByExpansion(
	options: ToggleBlockedByExpansionOptions
): Promise<void> {
	const { card, task, handlers } = options;
	const expanded = !card.querySelector(".task-card__blocked-by");
	syncTaskCardBlockedByExpansionControls(card, expanded);
	await handlers.toggleBlockedByTasks(card, task, expanded);
}

function setAttachmentCount(indicator: HTMLElement, count: number): void {
	indicator.dataset.count = String(count);
	let countEl = indicator.querySelector<HTMLElement>(".task-card__attachment-count");
	if (!countEl) {
		countEl = indicator.createSpan({
			cls: "task-card__attachment-count",
			attr: { "aria-hidden": "true" },
		});
	}
	countEl.textContent = String(count);
}

function renderProjectBadges(
	options: RenderTaskCardSecondaryBadgesOptions,
	badgesContainer: HTMLElement
): void {
	const { card, task, plugin, handlers } = options;
	const isProject = plugin.projectSubtasksService.isTaskUsedAsProjectSync(task.path);
	if (!isProject) {
		return;
	}

	const isExpanded = isTaskCardSubtasksExpanded(task, plugin);

	const canToggleSubtasks = canToggleProjectSubtasks(plugin);

	// The folder badge always identifies project tasks. It only acts as an
	// expansion control when expandable subtasks are enabled.
	createBadgeIndicator({
		container: badgesContainer,
		className: "task-card__project-indicator",
		icon: "folder",
		tooltip: tTaskCard(
			plugin,
			canToggleSubtasks ? "projectTooltip" : "projectIndicatorTooltip"
		),
		onClick: canToggleSubtasks
			? createProjectSubtasksToggleHandler(task, plugin, card, handlers)
			: undefined,
	});

	if (canToggleSubtasks) {
		createBadgeIndicator({
			container: badgesContainer,
			className: `task-card__chevron${isExpanded ? " task-card__chevron--expanded" : ""}`,
			icon: "chevron-right",
			tooltip: getChevronTooltip(plugin, isExpanded),
			onClick: createChevronClickHandler(task, plugin, card, handlers),
		});
	}

	// Render the subtask list immediately when expanded.
	if (isExpanded) {
		handlers.toggleSubtasks(card, task, true).catch((error: unknown) => {
			getTaskCardBadgeLogger(plugin).error("Error showing initial subtasks", {
				category: "internal",
				operation: "show-initial-subtasks",
				details: { taskPath: task.path },
				error,
			});
		});
	}
}

function getBlockingToggleTooltip(task: TaskInfo, plugin: TaskNotesPlugin, count: number): string {
	const finishCount =
		plugin.dependencyCache?.getFinishBlockedDependentPaths(task.path).length ?? 0;
	if (finishCount === 0) {
		return plugin.i18n.translate(
			msg({ message: "Blocking {count} tasks", context: "ui.taskCard.blockingToggle" }),
			{ count }
		);
	}
	const startCount = plugin.dependencyCache?.getStartBlockedDependentPaths(task.path).length ?? 0;
	return plugin.i18n.translate(
		msg({
			message: "Blocking {count} tasks:\n{start} to start\n{finish} to finish",
			context: "ui.taskCard.blockingToggleBreakdown",
		}),
		{ count, start: startCount, finish: finishCount }
	);
}

type BlockedToggleState = Exclude<BlockedConstraintState, "none">;

const BLOCKED_STATE_CLASSES: Record<BlockedToggleState, string> = {
	start: "is-start-blocked",
	finish: "is-finish-blocked",
	released: "is-released",
};

interface BlockedToggleDescriptor {
	state: BlockedToggleState;
	stateClass: string;
	className: string;
	tooltip: string;
	count: number;
}

function getBlockedToggleLabel(plugin: TaskNotesPlugin, state: BlockedToggleState): string {
	if (state === "released") {
		return plugin.i18n.translate(
			msg({ message: "Dependencies", context: "contextMenus.task.dependencies.title" })
		);
	}
	return tTaskCard(plugin, state === "start" ? "blockedStart" : "blockedFinish", {
		label: tTaskCard(plugin, "blockedBadge"),
	});
}

function describeBlockedToggle(
	task: TaskInfo,
	plugin: TaskNotesPlugin
): BlockedToggleDescriptor | null {
	const blocked = resolveBlockedConstraint(task, plugin);
	if (blocked.state === "none") {
		return null;
	}
	const stateClass = BLOCKED_STATE_CLASSES[blocked.state];
	return {
		state: blocked.state,
		stateClass,
		className: `task-card__blocked-toggle is-visible ${stateClass}`,
		tooltip: `${getBlockedToggleLabel(plugin, blocked.state)} (${blocked.count})`,
		count: blocked.count,
	};
}

function renderDependencyToggles(
	options: RenderTaskCardSecondaryBadgesOptions,
	badgesContainer: HTMLElement
): void {
	const { card, task, plugin, handlers } = options;

	if (task.blocking && task.blocking.length > 0) {
		const blockingCount = task.blocking.length;
		const toggleLabel = getBlockingToggleTooltip(task, plugin, blockingCount);
		const toggle = createBadgeIndicator({
			container: badgesContainer,
			className: "task-card__blocking-toggle is-visible",
			icon: "git-branch",
			tooltip: toggleLabel,
			onClick: () => void toggleTaskCardBlockingExpansion(card, task, handlers),
		});
		if (toggle) {
			toggle.dataset.count = String(blockingCount);
			setTaskCardBlockingControlExpanded(
				toggle,
				Boolean(card.querySelector(BLOCKING_TASKS_SELECTOR))
			);
		}
	}

	const blocked = describeBlockedToggle(task, plugin);
	if (blocked) {
		const toggle = createBadgeIndicator({
			container: badgesContainer,
			className: blocked.className,
			icon: "git-merge",
			tooltip: blocked.tooltip,
			onClick: createBlockedByToggleClickHandler(task, plugin, card, handlers),
		});
		if (toggle) {
			toggle.dataset.count = String(blocked.count);
			toggle.dataset.blockedState = blocked.state;
		}
	}
}

export function renderTaskCardSecondaryBadges(options: RenderTaskCardSecondaryBadgesOptions): void {
	const { badgesContainer, task, plugin, hasDetails, propertyOptions } = options;
	if (!badgesContainer || propertyOptions.showSecondaryBadges === false) {
		return;
	}

	if (task.recurrence) {
		createBadgeIndicator({
			container: badgesContainer,
			className: "task-card__recurring-indicator",
			icon: "rotate-ccw",
			tooltip: getRecurrenceTooltip(plugin, task.recurrence, propertyOptions.propertyLabels),
			onClick: createRecurrenceClickHandler(task, plugin),
		});
	}

	if (task.reminders && task.reminders.length > 0) {
		const count = task.reminders.length;
		createBadgeIndicator({
			container: badgesContainer,
			className: "task-card__reminder-indicator",
			icon: "bell",
			tooltip: getReminderTooltip(plugin, count),
			onClick: createReminderClickHandler(task, plugin),
		});
	}

	if (hasDetails && propertyOptions.showDescriptionIndicator !== false) {
		createBadgeIndicator({
			container: badgesContainer,
			className: "task-card__details-indicator",
			icon: "file-text",
			tooltip: tTaskCard(plugin, "detailsTooltip"),
		});
	}

	const attachmentCount = task.attachments?.length ?? 0;
	if (attachmentCount > 0) {
		const indicator = createBadgeIndicator({
			container: badgesContainer,
			className: "task-card__attachment-indicator",
			icon: "paperclip",
			tooltip: getAttachmentCountLabel(plugin, attachmentCount),
		});
		if (indicator) {
			setAttachmentCount(indicator, attachmentCount);
		}
	}

	renderProjectBadges(options, badgesContainer);
	renderDependencyToggles(options, badgesContainer);
	syncBadgeInteractionLayout(options.card);
}

function updateProjectBadges(options: UpdateTaskCardSecondaryBadgesOptions): void {
	const { card, mainRow, task, plugin, handlers } = options;
	const logger = getTaskCardBadgeLogger(plugin);

	plugin.projectSubtasksService
		.isTaskUsedAsProject(task.path)
		.then((isProject: boolean) => {
			card.querySelector(".task-card__project-indicator-placeholder")?.remove();
			card.querySelector(".task-card__chevron-placeholder")?.remove();
			const canToggleSubtasks = canToggleProjectSubtasks(plugin);
			const existingProjectBadge = card.querySelector<HTMLElement>(
				".task-card__project-indicator"
			);
			const projectBadgeIsInteractive =
				existingProjectBadge?.getAttribute("role") === "button";

			// updateBadgeIndicator cannot remove existing interaction listeners, so
			// recreate the badge if this setting changed while the card was mounted.
			if (
				isProject &&
				existingProjectBadge &&
				projectBadgeIsInteractive !== canToggleSubtasks
			) {
				existingProjectBadge.remove();
			}

			updateBadgeIndicator(card, ".task-card__project-indicator", {
				shouldExist: isProject,
				className: "task-card__project-indicator",
				icon: "folder",
				tooltip: tTaskCard(
					plugin,
					canToggleSubtasks ? "projectTooltip" : "projectIndicatorTooltip"
				),
				onClick: canToggleSubtasks
					? createProjectSubtasksToggleHandler(task, plugin, card, handlers)
					: undefined,
			});

			const showChevron = isProject && canToggleSubtasks;
			const existingChevron = card.querySelector<HTMLElement>(".task-card__chevron");
			const isExpanded = isProject && isTaskCardSubtasksExpanded(task, plugin);

			// Keep the chevron in sync with the setting (create / update / remove).
			if (showChevron && !existingChevron) {
				createBadgeIndicator({
					container:
						card.querySelector<HTMLElement>(".task-card__badges") ?? mainRow ?? card,
					className: `task-card__chevron${isExpanded ? " task-card__chevron--expanded" : ""}`,
					icon: "chevron-right",
					tooltip: getChevronTooltip(plugin, isExpanded),
					onClick: createChevronClickHandler(task, plugin, card, handlers),
				});
			} else if (showChevron && existingChevron) {
				updateChevronElement(existingChevron, plugin, isExpanded);
			} else if (!showChevron && existingChevron) {
				existingChevron.remove();
			}

			// Sync the inline subtask list with the saved expansion state.
			if (isExpanded) {
				handlers.toggleSubtasks(card, task, true).catch((error: unknown) => {
					logger.error("Error showing subtasks in update", {
						category: "internal",
						operation: "show-subtasks-update",
						details: { taskPath: task.path },
						error,
					});
				});
			} else {
				removeRelationshipContainer(card, ".task-card__subtasks");
			}
			syncBadgeInteractionLayout(card);
		})
		.catch((error: unknown) => {
			logger.error("Error checking if task is used as project in update", {
				category: "internal",
				operation: "check-project-task",
				details: { taskPath: task.path },
				error,
			});
		});
}

function updateBlockingToggle(options: UpdateTaskCardSecondaryBadgesOptions): void {
	const { card, task, plugin, handlers } = options;
	const blockingCount = task.blocking?.length ?? 0;
	const shouldExist = blockingCount > 0;
	const toggleLabel = getBlockingToggleTooltip(task, plugin, blockingCount);

	const toggle = updateBadgeIndicator(card, ".task-card__blocking-toggle", {
		shouldExist,
		className: "task-card__blocking-toggle is-visible",
		icon: "git-branch",
		tooltip: toggleLabel,
		onClick: () => void toggleTaskCardBlockingExpansion(card, task, handlers),
	});

	if (!shouldExist) {
		removeRelationshipContainer(card, BLOCKING_TASKS_SELECTOR);
		return;
	}

	if (!toggle) {
		return;
	}

	toggle.classList.add("is-visible");
	toggle.classList.remove("is-hidden");
	toggle.dataset.count = String(blockingCount);

	const expanded = Boolean(card.querySelector(BLOCKING_TASKS_SELECTOR));
	setTaskCardBlockingControlExpanded(toggle, expanded);
	if (expanded) {
		handlers.toggleBlockingTasks(card, task, true).catch((error: unknown) => {
			getTaskCardBadgeLogger(plugin).error("Error refreshing blocking tasks", {
				category: "internal",
				operation: "refresh-blocking-tasks",
				details: { taskPath: task.path, blockingCount },
				error,
			});
		});
	}
}

function updateBlockedByToggle(options: UpdateTaskCardSecondaryBadgesOptions): void {
	const { card, task, plugin, handlers } = options;
	const blocked = describeBlockedToggle(task, plugin);

	const toggle = updateBadgeIndicator(card, ".task-card__blocked-toggle", {
		shouldExist: blocked !== null,
		className: blocked?.className ?? "task-card__blocked-toggle is-visible",
		icon: "git-merge",
		tooltip: blocked?.tooltip ?? "",
		onClick: createBlockedByToggleClickHandler(task, plugin, card, handlers),
	});

	if (!blocked) {
		removeRelationshipContainer(card, ".task-card__blocked-by");
		return;
	}

	if (!toggle) {
		return;
	}

	toggle.classList.add("is-visible");
	toggle.classList.remove("is-hidden");
	for (const stateClass of Object.values(BLOCKED_STATE_CLASSES)) {
		toggle.classList.toggle(stateClass, stateClass === blocked.stateClass);
	}
	toggle.dataset.count = String(blocked.count);
	toggle.dataset.blockedState = blocked.state;

	if (toggle.classList.contains("task-card__blocked-toggle--expanded")) {
		handlers.toggleBlockedByTasks(card, task, true).catch((error: unknown) => {
			getTaskCardBadgeLogger(plugin).error("Error refreshing blocked-by tasks", {
				category: "internal",
				operation: "refresh-blocked-by-tasks",
				details: { taskPath: task.path, blockedByCount: blocked.count },
				error,
			});
		});
	}
}

export function updateTaskCardSecondaryBadges(options: UpdateTaskCardSecondaryBadgesOptions): void {
	const { card, mainRow, task, plugin, hasDetails, propertyOptions } = options;
	const badgesContainer = card.querySelector<HTMLElement>(".task-card__badges");

	if (!badgesContainer || propertyOptions.showSecondaryBadges === false) {
		removeSecondaryBadges(card);
		return;
	}

	updateBadgeIndicator(card, ".task-card__recurring-indicator", {
		shouldExist: !!task.recurrence,
		className: "task-card__recurring-indicator",
		icon: "rotate-ccw",
		tooltip: task.recurrence
			? getRecurrenceTooltip(plugin, task.recurrence, propertyOptions.propertyLabels)
			: "",
		onClick: createRecurrenceClickHandler(task, plugin),
	});

	const reminderCount = task.reminders?.length ?? 0;
	updateBadgeIndicator(card, ".task-card__reminder-indicator", {
		shouldExist: reminderCount > 0,
		className: "task-card__reminder-indicator",
		icon: "bell",
		tooltip: getReminderTooltip(plugin, reminderCount),
		onClick: createReminderClickHandler(task, plugin),
	});

	updateBadgeIndicator(card, ".task-card__details-indicator", {
		shouldExist: hasDetails && propertyOptions.showDescriptionIndicator !== false,
		className: "task-card__details-indicator",
		icon: "file-text",
		tooltip: tTaskCard(plugin, "detailsTooltip"),
	});

	const attachmentCount = task.attachments?.length ?? 0;
	const attachmentIndicator = updateBadgeIndicator(card, ".task-card__attachment-indicator", {
		shouldExist: attachmentCount > 0,
		className: "task-card__attachment-indicator",
		icon: "paperclip",
		tooltip: getAttachmentCountLabel(plugin, attachmentCount),
	});
	if (attachmentIndicator) {
		setAttachmentCount(attachmentIndicator, attachmentCount);
	}

	updateProjectBadges({ ...options, mainRow: mainRow ?? badgesContainer });
	updateBlockingToggle(options);
	updateBlockedByToggle(options);
	syncBadgeInteractionLayout(card);
}

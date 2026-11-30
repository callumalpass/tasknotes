import { EditorView, WidgetType } from "@codemirror/view";
import { TaskInfo } from "../types";
import TaskNotesPlugin from "../main";
import { dispatchTaskUpdate } from "./TaskLinkOverlay";
import { createTaskCard } from "../ui/TaskCard";
import { getActiveBlockedByTaskPaths } from "../ui/taskCardRelationships";
import { convertInternalToUserProperties } from "../utils/propertyMapping";
import { createUTCDateFromLocalCalendarDate, formatDateForStorage } from "../utils/dateUtils";

export class TaskLinkWidget extends WidgetType {
	private taskInfo: TaskInfo;
	private plugin: TaskNotesPlugin;
	private originalText: string;
	private displayText?: string;
	private targetDate: Date;
	private targetDateKey: string;
	/** Inline display settings this widget was drawn with, so a settings change redraws it. */
	private displaySettingsKey: string;
	private activeBlockedByKey: string;

	constructor(
		taskInfo: TaskInfo,
		plugin: TaskNotesPlugin,
		originalText: string,
		displayText?: string,
		targetDate: Date = createUTCDateFromLocalCalendarDate(new Date()),
		private subpath?: string,
		private inSentence = false
	) {
		super();
		this.taskInfo = taskInfo;
		this.plugin = plugin;
		this.originalText = originalText;
		this.displayText = displayText;
		this.targetDate = targetDate;
		this.targetDateKey = formatDateForStorage(targetDate);
		this.displaySettingsKey = JSON.stringify([
			plugin.settings?.inlineVisibleProperties,
			plugin.settings?.wrapInlineTaskProperties,
		]);
		this.activeBlockedByKey = JSON.stringify(
			getActiveBlockedByTaskPaths(taskInfo, plugin).sort()
		);
	}

	toDOM(view: EditorView): HTMLElement {
		// Get visible properties from settings (stores internal FieldMapping keys)
		// Convert to user-configured frontmatter property names before passing to TaskCard
		const internalProperties = this.plugin.settings.inlineVisibleProperties || [
			"status",
			"priority",
			"due",
			"scheduled",
			"recurrence",
		];
		const visibleProperties = convertInternalToUserProperties(
			this.taskInfo.isBlocked ? [...new Set([...internalProperties, "blocked"])] : internalProperties,
			this.plugin
		);

		// Create a wrapper span with the tasknotes-plugin class for CSS scoping
		const wrapper = activeWindow.createSpan();
		wrapper.className = "tasknotes-plugin tasknotes-inline-widget";
		wrapper.classList.toggle("tasknotes-inline-widget--sentence", this.inSentence);
		// Ensure wrapper displays inline to prevent line breaks
		wrapper.classList.remove(
			"tn-static-display-block-2a1b75c9",
			"tn-static-display-flex-4d51fc62",
			"tn-static-display-flex-75816cae",
			"tn-static-display-flex-8bb39979",
			"tn-static-display-inline-block-60e32dcb",
			"tn-static-display-inline-flex-f984c520",
			"tn-static-display-none-6b99de8b",
			"tn-static-min-height-800px-997b4c8c"
		);
		wrapper.classList.add("tn-static-display-inline-cccfa456");
		wrapper.classList.add("tn-static-vertical-align-baseline-657d9c46");

		// Keep CodeMirror from moving the selection onto the replaced link before
		// the card receives its click/contextmenu event.
		wrapper.addEventListener("pointerdown", (event) => {
			event.stopPropagation();
		});
		// A draggable wrapper already keeps the caret in place, and cancelling its
		// mousedown would stop it from being dragged onto a Calendar view.
		wrapper.addEventListener("mousedown", (event) => {
			event.stopPropagation();
			if (event.button === 0 && !wrapper.draggable) {
				event.preventDefault();
			}
		});
		wrapper.addEventListener("mouseup", (event) => {
			event.stopPropagation();
		});

		// Use createTaskCard with inline layout
		const card = createTaskCard(this.taskInfo, this.plugin, visibleProperties, {
			layout: "inline",
			targetDate: this.targetDate,
			displayText: this.displayText,
			navigationSubpath: this.subpath,
		});
		const mainRow = card.querySelector(".task-card__main-row");
		const content = card.querySelector(".task-card__content");
		const status = card.querySelector(".task-card__status-dot");
		const menu = card.querySelector(".task-card__context-menu");
		if (this.inSentence && mainRow && content && menu) {
			const controls = activeWindow.createSpan();
			controls.className = "task-card__inline-controls";
			if (status) controls.append(status);
			mainRow.insertBefore(controls, content);
			mainRow.insertBefore(card.ownerDocument.createTextNode("\u2060"), content);
			mainRow.append(menu);
		}

		// Add card to wrapper
		wrapper.appendChild(card);

		// Store original text for reference
		card.dataset.originalText = this.originalText;

		// Let the widget be dragged onto Calendar views to schedule the task
		this.plugin.dragDropManager?.makeTaskCardDraggable(wrapper, this.taskInfo.path);

		// Trigger update after status changes (for editor sync)
		// Listen for task updates within the card
		card.addEventListener("tasknotes:task-updated", () => {
			window.setTimeout(() => {
				if (view && typeof view.dispatch === "function") {
					dispatchTaskUpdate(view, this.taskInfo.path);
				}
			}, 50);
		});

		return wrapper;
	}

	/**
	 * Check if this widget should be updated when task data changes
	 */
	eq(other: WidgetType): boolean {
		if (!(other instanceof TaskLinkWidget)) {
			return false;
		}
		return (
			this.inSentence === other.inSentence &&
			this.taskInfo.path === other.taskInfo.path &&
			this.taskInfo.status === other.taskInfo.status &&
			this.taskInfo.title === other.taskInfo.title &&
			this.taskInfo.priority === other.taskInfo.priority &&
			this.taskInfo.archived === other.taskInfo.archived &&
			this.taskInfo.due === other.taskInfo.due &&
			this.taskInfo.scheduled === other.taskInfo.scheduled &&
			this.taskInfo.recurrence === other.taskInfo.recurrence &&
			this.taskInfo.isBlocked === other.taskInfo.isBlocked &&
			this.activeBlockedByKey === other.activeBlockedByKey &&
			JSON.stringify(this.taskInfo.blockedBy) === JSON.stringify(other.taskInfo.blockedBy) &&
			this.displayText === other.displayText &&
			this.subpath === other.subpath &&
			this.originalText === other.originalText &&
			this.targetDateKey === other.targetDateKey &&
			this.displaySettingsKey === other.displaySettingsKey &&
			JSON.stringify(this.taskInfo.complete_instances) ===
				JSON.stringify(other.taskInfo.complete_instances) &&
			JSON.stringify(this.taskInfo.skipped_instances) ===
				JSON.stringify(other.taskInfo.skipped_instances) &&
			this.taskInfo.dateModified === other.taskInfo.dateModified
		);
	}

	/**
	 * Ignore mouse events on the widget to prevent cursor movement
	 * when clicking interactive elements like status dot
	 */
	ignoreEvent(event: Event): boolean {
		// Ignore mouse events to prevent cursor from moving into widget
		// This keeps the widget rendered while interacting with it
		if (
			event.type === "mousedown" ||
			event.type === "click" ||
			event.type === "dragstart" ||
			event.type === "dragend"
		) {
			return true;
		}
		return false;
	}

	/**
	 * This widget should be inline, not block
	 */
	get estimatedHeight(): number {
		return -1; // Indicates inline widget
	}

	/**
	 * Ensure this is treated as an inline widget
	 */
	get block(): boolean {
		return false;
	}
}

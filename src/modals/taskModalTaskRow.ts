import type TaskNotesPlugin from "../main";
import type { TaskInfo } from "../types";
import { createTaskCard, updateTaskCard } from "../ui/TaskCard";
import { convertInternalToUserProperties } from "../utils/propertyMapping";

const MODAL_TASK_ROW_PROPERTIES = ["status", "priority", "due", "scheduled"] as const;
const MODAL_TASK_ROW_OPTIONS = {
	layout: "default" as const,
	showSecondaryBadges: false,
	enableHoverPreview: false,
};

/** Linked tasks in the modal read as one line: glyphs, a truncating title, then short dates. */
export function createTaskModalTaskRow(task: TaskInfo, plugin: TaskNotesPlugin): HTMLElement {
	const row = createTaskCard(
		task,
		plugin,
		convertInternalToUserProperties([...MODAL_TASK_ROW_PROPERTIES], plugin),
		MODAL_TASK_ROW_OPTIONS
	);
	row.addClass("tn-task-modal__task-row");
	row.toggleClass("tn-task-modal__task-row--has-due", Boolean(task.due));
	return row;
}

/** Keeps linked subtask and dependency rows in sync after quick edits from inside the modal. */
export function updateTaskModalTaskRow(
	row: HTMLElement,
	task: TaskInfo,
	plugin: TaskNotesPlugin
): void {
	updateTaskCard(
		row,
		task,
		plugin,
		convertInternalToUserProperties([...MODAL_TASK_ROW_PROPERTIES], plugin),
		MODAL_TASK_ROW_OPTIONS
	);
	row.addClass("tn-task-modal__task-row");
	row.toggleClass("tn-task-modal__task-row--has-due", Boolean(task.due));
}

import fs from "fs";
import path from "path";
import type TaskNotesPlugin from "../../../src/main";
import type { TaskInfo } from "../../../src/types";
import { createTaskCard, updateTaskCard } from "../../../src/ui/TaskCard";
import { observeTranslation } from "../../helpers/real-i18n";

const repoRoot = path.resolve(__dirname, "../../..");

function readRepoFile(relativePath: string): string {
	return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

function createPlugin(subtaskChevronPosition: "left" | "right" = "left"): TaskNotesPlugin {
	return {
		app: {
			vault: { getAbstractFileByPath: jest.fn(() => null) },
			workspace: { getLeaf: jest.fn(), openLinkText: jest.fn() },
			metadataCache: { getFirstLinkpathDest: jest.fn(() => null) },
		},
		settings: {
			subtaskChevronPosition,
			showCompletedTaskStrikethrough: true,
			defaultVisibleProperties: ["status", "priority", "due"],
			hideIdentifyingTagsInCards: true,
			taskTag: "task",
			wrapTaskCardProperties: false,
			enableTaskHoverPreview: false,
		},
		fieldMapper: {
			isPropertyForField: jest.fn(
				(propertyId: string, field: string) =>
					propertyId === field || propertyId === `note.${field}`
			),
			toUserField: jest.fn((field: string) => field),
		},
		statusManager: {
			getAllStatuses: jest.fn(() => [
				{ value: "open", label: "Open", color: "#2563eb", isCompleted: false, order: 0 },
				{ value: "done", label: "Done", color: "#16a34a", isCompleted: true, order: 1 },
			]),
			getStatusConfig: jest.fn((status: string) =>
				status === "done"
					? { value: "done", label: "Done", color: "#16a34a", isCompleted: true, order: 1 }
					: { value: "open", label: "Open", color: "#2563eb", isCompleted: false, order: 0 }
			),
			getNextStatus: jest.fn(() => "done"),
			isCompletedStatus: jest.fn((status: string) => status === "done"),
			getCompletedStatuses: jest.fn(() => ["done"]),
		},
		priorityManager: {
			getAllPriorities: jest.fn(() => [
				{ value: "normal", label: "Normal", color: "#2563eb", weight: 1 },
				{ value: "high", label: "High", color: "#ef4444", weight: 2 },
			]),
			getPriorityConfig: jest.fn((priority: string) =>
				priority === "high"
					? { value: "high", label: "High", color: "#ef4444", weight: 2 }
					: { value: "normal", label: "Normal", color: "#2563eb", weight: 1 }
			),
		},
		projectSubtasksService: {
			isTaskUsedAsProjectSync: jest.fn(() => false),
			isTaskUsedAsProject: jest.fn(async () => false),
		},
		expandedProjectsService: {
			isExpanded: jest.fn(() => false),
		},
		getActiveTimeSession: jest.fn(() => null),
		i18n: {
			translate: observeTranslation(),
		},
	} as unknown as TaskNotesPlugin;
}

function createTask(overrides: Partial<TaskInfo> = {}): TaskInfo {
	return {
		title: "Kanban task",
		status: "open",
		priority: "high",
		path: "Tasks/kanban-task.md",
		archived: false,
		...overrides,
	};
}

describe("Issue #2771: left subtask chevron and consolidated Kanban status layout", () => {
	it("adds task-card--no-lead when hideStatusIndicator is true even if priority is visible", () => {
		const plugin = createPlugin("left");
		const task = createTask();

		const card = createTaskCard(task, plugin, ["status", "priority", "due"], {
			hideStatusIndicator: true,
		});

		expect(card.classList.contains("task-card--no-lead")).toBe(true);
		expect(card.querySelector(".task-card__status-dot")).toBeNull();
		expect(card.querySelector(".task-card__priority-dot")).not.toBeNull();

		updateTaskCard(card, task, plugin, ["status", "priority", "due"], {
			hideStatusIndicator: false,
		});
		expect(card.classList.contains("task-card--no-lead")).toBe(false);
		expect(card.querySelector(".task-card__status-dot")).not.toBeNull();

		updateTaskCard(card, task, plugin, ["status", "priority", "due"], {
			hideStatusIndicator: true,
		});
		expect(card.classList.contains("task-card--no-lead")).toBe(true);
		expect(card.querySelector(".task-card__status-dot")).toBeNull();
	});

	it("places the reorder drag handle beside the left chevron in Task List rows", () => {
		const bemCss = readRepoFile("styles/task-card-bem.css");
		const listCss = readRepoFile("styles/task-list-view.css");

		expect(bemCss).toMatch(
			/body:not\(\.is-mobile\)\s+\.tn-tasknotesTaskList\s+\.task-card--reorderable\.task-card--chevron-left:not\(\.task-card--layout-inline\)\s*\{\s*padding-left:\s*calc\(var\(--tn-space-2\)\s*\+\s*var\(--tn-space-5\)\s*\+\s*var\(--tn-control-sm\)\);/s
		);
		expect(bemCss).toMatch(
			/body:not\(\.is-mobile\)\s+\.tn-tasknotesTaskList\s+\.task-card--reorderable\.task-card--chevron-left:not\(\.task-card--layout-inline\)\s*>\s*\.task-card__main-row\s*>\s*\.task-card__drag-handle\s*\{\s*left:\s*calc\(var\(--tn-space-half\)\s*-\s*var\(--tn-space-2\)\s*-\s*var\(--tn-space-5\)\s*-\s*var\(--tn-control-sm\)\);/s
		);
		expect(listCss).toMatch(
			/body:not\(\.is-mobile\)\s+\.tn-tasknotesTaskList\s+\.task-card\.task-card--reorderable\.task-card--chevron-left:not\(\.task-card--layout-inline\)\s*>\s*\.task-card__main-row::before\s*\{\s*inset-inline-start:\s*calc\(-1\s*\*\s*\(var\(--tn-space-2\)\s*\+\s*var\(--tn-space-5\)\s*\+\s*var\(--tn-control-sm\)\)\);/s
		);
	});

	it("toggles task-card--has-chevron only on cards that render a subtask chevron", () => {
		const plugin = createPlugin("left");
		plugin.settings.showExpandableSubtasks = true;
		const task = createTask();

		const plainCard = createTaskCard(task, plugin, ["status", "priority"]);
		expect(plainCard.classList.contains("task-card--chevron-left")).toBe(true);
		expect(plainCard.classList.contains("task-card--has-chevron")).toBe(false);
		expect(plainCard.querySelector(".task-card__chevron")).toBeNull();

		(plugin.projectSubtasksService.isTaskUsedAsProjectSync as jest.Mock).mockReturnValue(true);
		const parentCard = createTaskCard(task, plugin, ["status", "priority"]);
		expect(parentCard.classList.contains("task-card--chevron-left")).toBe(true);
		expect(parentCard.classList.contains("task-card--has-chevron")).toBe(true);
		expect(parentCard.querySelector(".task-card__chevron")).not.toBeNull();
	});

	it("reserves left chevron padding inside Kanban cards that have subtasks and keeps no-lead priority in its trailing column", () => {
		const layoutCss = readRepoFile("styles/task-card-layout.css");

		expect(layoutCss).toMatch(
			/body\s+\.tasknotes-plugin\s+\.kanban-view__card-wrapper\s*>\s*\.task-card\.task-card--chevron-left\.task-card--has-chevron:not\(\.task-card--layout-inline\)\s*\{\s*padding-left:\s*calc\(var\(--tn-space-2\)\s*\+\s*var\(--tn-control-sm\)\s*\+\s*var\(--tn-space-half\)\);/s
		);
		expect(layoutCss).toMatch(
			/@container\s+tn-task-card\s*\(max-width:\s*240px\)\s*\{[^}]*\.task-card:not\(\.task-card--layout-inline,\s*\.task-card--no-lead\)\s+\.task-card__priority-dot/s
		);
	});
});

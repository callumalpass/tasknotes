import { observeTranslation as mockObserveTranslation } from "../../helpers/real-i18n";
/**
 * Issue #2736: Blocked (x) count on task cards includes completed blockers.
 *
 * Task cards, blocked property renderers, secondary blocked toggles, and
 * expanded blocker lists should count and display only incomplete blockers,
 * and hide the pill/toggle once no open blockers remain.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2736
 */

import { TFile } from "obsidian";
import type TaskNotesPlugin from "../../../src/main";
import { FieldMapper } from "../../../src/services/FieldMapper";
import { DEFAULT_FIELD_MAPPING, DEFAULT_SETTINGS } from "../../../src/settings/defaults";
import { DependencyCache } from "../../../src/utils/DependencyCache";
import { createTaskCard, updateTaskCard } from "../../../src/ui/TaskCard";
import { renderPropertyMetadata } from "../../../src/ui/taskCardProperties";
import { getActiveBlockedByTaskPaths } from "../../../src/ui/taskCardRelationships";
import { buildTaskListTaskSignature } from "../../../src/bases/taskListRenderSignatures";
import { TaskLinkWidget } from "../../../src/editor/TaskLinkWidget";
import { runTaskPropertyChangeSideEffects } from "../../../src/services/task-service/taskPropertyChangeSideEffects";
import { EVENT_TASK_UPDATED, type TaskInfo } from "../../../src/types";
import { PluginFactory, TaskFactory } from "../../helpers/mock-factories";

type MetadataChangedHandler = (file: TFile, data: unknown, cache: unknown) => void;

function waitForAsyncRender(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 20));
}

function createHarness() {
	const files = new Map<string, TFile>();
	const metadata = new Map<string, { frontmatter: Record<string, unknown> }>();
	const changedHandlers: MetadataChangedHandler[] = [];

	const statusManager = {
		getAllStatuses: jest.fn(() => [
			{ value: "open", label: "Open", color: "#666666", isCompleted: false, order: 0 },
			{ value: "done", label: "Done", color: "#00ff00", isCompleted: true, order: 1 },
		]),
		isCompletedStatus: jest.fn((status: string) => status === "done"),
		isStarted: jest.fn((status: string) => status === "done"),
		getCompletedStatuses: jest.fn(() => ["done"]),
		getStatusConfig: jest.fn(() => ({ color: "#666666" })),
		getNextStatus: jest.fn(() => "done"),
	};

	const fieldMapper = new FieldMapper(DEFAULT_FIELD_MAPPING);

	const plugin = PluginFactory.createMockPlugin({
		fieldMapper,
		statusManager,
		priorityManager: {
			getAllPriorities: jest.fn(() => [
				{ value: "normal", label: "Normal", color: "#666666", weight: 1 },
			]),
			getPriorityConfig: jest.fn(() => ({ color: "#666666", label: "Normal" })),
			getPriorityWeight: jest.fn(() => 0),
		},
		projectSubtasksService: {
			isTaskUsedAsProjectSync: jest.fn(() => false),
			isTaskUsedAsProject: jest.fn(async () => false),
			sortTasks: jest.fn((tasks: TaskInfo[]) => tasks),
		},
	}) as TaskNotesPlugin;

	plugin.app.vault.getMarkdownFiles = jest.fn(() => Array.from(files.values()));
	plugin.app.vault.getAbstractFileByPath = jest.fn((path: string) => files.get(path) ?? null);
	plugin.app.vault.on = jest.fn(() => ({}) as never);
	plugin.app.metadataCache.getFileCache = jest.fn(
		(file: TFile) => (metadata.get(file.path) ?? null) as never
	);
	plugin.app.metadataCache.getFirstLinkpathDest = jest.fn((linkpath: string) => {
		const cleaned = linkpath.replace(/\.md$/i, "");
		return (
			files.get(linkpath) ??
			files.get(`${cleaned}.md`) ??
			files.get(`Tasks/${cleaned}.md`) ??
			null
		);
	});
	plugin.app.metadataCache.on = jest.fn(
		(eventName: string, handler: MetadataChangedHandler) => {
			if (eventName === "changed") {
				changedHandlers.push(handler);
			}
			return {} as never;
		}
	);
	plugin.app.metadataCache.offref = jest.fn();
	plugin.i18n.translate = mockObserveTranslation();

	const addTaskFile = (path: string, frontmatter: Record<string, unknown>) => {
		const file = new TFile(path);
		files.set(path, file);
		metadata.set(path, { frontmatter });
		return file;
	};

	const updateTaskFile = (path: string, frontmatter: Record<string, unknown>) => {
		const file = files.get(path);
		if (!file) throw new Error(`Missing file ${path}`);
		metadata.set(path, { frontmatter });
		for (const handler of changedHandlers) {
			handler(file, null, { frontmatter });
		}
	};

	const dependencyCache = new DependencyCache(
		plugin.app,
		{
			...DEFAULT_SETTINGS,
			taskIdentificationMethod: "tag",
			taskTag: "task",
		},
		fieldMapper,
		statusManager as never,
		(fm) => Array.isArray((fm as { tags?: unknown }).tags)
	);
	plugin.dependencyCache = dependencyCache;

	const buildTaskFromMetadata = (path: string): TaskInfo => {
		const fm = metadata.get(path)?.frontmatter;
		if (!fm) throw new Error(`Missing metadata for ${path}`);
		return TaskFactory.createTask({
			path,
			title: String(fm.title ?? path),
			status: String(fm.status ?? "open"),
			blockedBy: fm.blockedBy as TaskInfo["blockedBy"],
			isBlocked: dependencyCache.isTaskBlocked(path),
			blocking: dependencyCache.getBlockedTaskPaths(path),
			isBlocking: dependencyCache.getBlockedTaskPaths(path).length > 0,
		});
	};

	plugin.cacheManager.getTaskInfo = jest.fn(async (path: string) =>
		metadata.has(path) ? buildTaskFromMetadata(path) : null
	);
	plugin.cacheManager.getCachedTaskInfoSync = jest.fn((path: string) =>
		metadata.has(path) ? buildTaskFromMetadata(path) : null
	);

	return {
		plugin,
		dependencyCache,
		addTaskFile,
		updateTaskFile,
		buildTaskFromMetadata,
	};
}

describe("Issue #2736: Blocked (x) count excludes completed blockers", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
		jest.clearAllMocks();
	});

	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("counts only open blockers on the card pill, badge toggle, property renderer, and expansion list", async () => {
		const { plugin, dependencyCache, addTaskFile, updateTaskFile, buildTaskFromMetadata } =
			createHarness();

		addTaskFile("Tasks/Task B.md", { title: "Task B", status: "open", tags: ["task"] });
		addTaskFile("Tasks/Task C.md", { title: "Task C", status: "open", tags: ["task"] });
		addTaskFile("Tasks/Task A.md", {
			title: "Task A",
			status: "open",
			tags: ["task"],
			blockedBy: [
				{ uid: "[[Task B]]", reltype: "FINISHTOSTART" },
				{ uid: "[[Task C]]", reltype: "FINISHTOSTART" },
			],
		});

		dependencyCache.initialize();
		await dependencyCache.buildIndexes();

		// Initially both B and C are open -> Blocked (2)
		const initialA = buildTaskFromMetadata("Tasks/Task A.md");
		const initialSignature = buildTaskListTaskSignature(initialA, plugin, ["blocked"]);
		const initialWidget = new TaskLinkWidget(initialA, plugin, "[[Task A]]");

		const card = createTaskCard(initialA, plugin, ["blocked"]);
		document.body.appendChild(card);

		expect(card.querySelector(".task-card__metadata-pill--blocked")?.textContent).toBe(
			"Blocked · start (2)"
		);
		expect(
			card.querySelector(".task-card__metadata-pill--blocked")?.getAttribute("aria-label")
		).toBe("Blocked · start (2)");
		expect(card.querySelector<HTMLElement>(".task-card__blocked-toggle")?.dataset.count).toBe(
			"2"
		);

		// Mark Task B as done -> Task A should show Blocked (1)
		updateTaskFile("Tasks/Task B.md", { title: "Task B", status: "done", tags: ["task"] });
		expect(dependencyCache.isTaskBlocked("Tasks/Task A.md")).toBe(true);
		expect(dependencyCache.getActiveBlockingTaskPaths("Tasks/Task A.md")).toEqual([
			"Tasks/Task C.md",
		]);

		const afterB = buildTaskFromMetadata("Tasks/Task A.md");
		const afterBSignature = buildTaskListTaskSignature(afterB, plugin, ["blocked"]);
		const afterBWidget = new TaskLinkWidget(afterB, plugin, "[[Task A]]");

		// Signatures and widget equality must detect the count change even though isBlocked is still true
		expect(afterBSignature).not.toBe(initialSignature);
		expect(initialWidget.eq(afterBWidget)).toBe(false);

		updateTaskCard(card, afterB, plugin, ["blocked"]);

		const pillAfterB = card.querySelector<HTMLElement>(".task-card__metadata-pill--blocked");
		expect(pillAfterB?.textContent).toBe("Blocked · start (1)");
		expect(pillAfterB?.getAttribute("aria-label")).toBe("Blocked · start (1)");
		expect(card.querySelector<HTMLElement>(".task-card__blocked-toggle")?.dataset.count).toBe(
			"1"
		);

		// Direct blocked property renderer also reports Blocked (1)
		const propHost = document.createElement("div");
		const propEl = renderPropertyMetadata(propHost, "blocked", afterB, plugin);
		expect(propEl?.textContent).toBe("Blocked · start (1)");

		// Expanding the Blocked (1) pill renders only the remaining open blocker (Task C)
		pillAfterB?.click();
		await waitForAsyncRender();
		const expandedPaths = Array.from(
			card.querySelectorAll<HTMLElement>(".task-card__blocked-by > .task-card")
		).map((el) => el.dataset.taskPath);
		expect(expandedPaths).toEqual(["Tasks/Task C.md"]);

		// Mark Task C as done -> pill disappears, toggle stays as released and lists both dependencies
		updateTaskFile("Tasks/Task C.md", { title: "Task C", status: "done", tags: ["task"] });
		expect(dependencyCache.isTaskBlocked("Tasks/Task A.md")).toBe(false);
		expect(dependencyCache.getActiveBlockingTaskPaths("Tasks/Task A.md")).toEqual([]);

		const afterC = buildTaskFromMetadata("Tasks/Task A.md");
		updateTaskCard(card, afterC, plugin, ["blocked"]);

		expect(card.querySelector(".task-card__metadata-pill--blocked")).toBeNull();
		expect(
			card.querySelector<HTMLElement>(".task-card__blocked-toggle")?.dataset.blockedState
		).toBe("released");
		await waitForAsyncRender();
		expect(
			Array.from(
				card.querySelectorAll<HTMLElement>(".task-card__blocked-by > .task-card")
			).map((el) => el.dataset.taskPath)
		).toEqual(["Tasks/Task B.md", "Tasks/Task C.md"]);

		const propHostAfterC = document.createElement("div");
		expect(renderPropertyMetadata(propHostAfterC, "blocked", afterC, plugin)).toBeNull();

		// Reopening Task B restores Blocked (1)
		updateTaskFile("Tasks/Task B.md", { title: "Task B", status: "open", tags: ["task"] });
		const reopenedB = buildTaskFromMetadata("Tasks/Task A.md");
		updateTaskCard(card, reopenedB, plugin, ["blocked"]);

		expect(card.querySelector(".task-card__metadata-pill--blocked")?.textContent).toBe(
			"Blocked · start (1)"
		);
		expect(card.querySelector<HTMLElement>(".task-card__blocked-toggle")?.dataset.count).toBe(
			"1"
		);
	});

	it("filters completed blockers in fallback mode when DependencyCache is unavailable", () => {
		const { plugin, addTaskFile } = createHarness();
		plugin.dependencyCache = undefined as unknown as DependencyCache;

		addTaskFile("Tasks/Task B.md", { title: "Task B", status: "done", tags: ["task"] });
		addTaskFile("Tasks/Task C.md", { title: "Task C", status: "open", tags: ["task"] });

		const task = TaskFactory.createTask({
			path: "Tasks/Task A.md",
			isBlocked: true,
			blockedBy: [
				{ uid: "[[Task B]]", reltype: "FINISHTOSTART" },
				{ uid: "[[Task C]]", reltype: "FINISHTOSTART" },
			],
		});

		expect(getActiveBlockedByTaskPaths(task, plugin)).toEqual(["Tasks/Task C.md"]);

		const card = createTaskCard(task, plugin, ["blocked"]);
		expect(card.querySelector(".task-card__metadata-pill--blocked")?.textContent).toBe(
			"Blocked · start (1)"
		);
		expect(card.querySelector<HTMLElement>(".task-card__blocked-toggle")?.dataset.count).toBe(
			"1"
		);

		// When every blocker is completed even with stale isBlocked=true, hide the pill; the toggle shows released
		addTaskFile("Tasks/Task C.md", { title: "Task C", status: "done", tags: ["task"] });
		const cardAllDone = createTaskCard(task, plugin, ["blocked"]);
		expect(cardAllDone.querySelector(".task-card__metadata-pill--blocked")).toBeNull();
		expect(
			cardAllDone.querySelector<HTMLElement>(".task-card__blocked-toggle")?.dataset.blockedState
		).toBe("released");
	});

	it("still notifies dependent tasks when a blocker transitions to done", async () => {
		const { plugin, dependencyCache, addTaskFile, buildTaskFromMetadata } = createHarness();

		const blockerFile = addTaskFile("Tasks/Task B.md", {
			title: "Task B",
			status: "open",
			tags: ["task"],
		});
		addTaskFile("Tasks/Task C.md", { title: "Task C", status: "open", tags: ["task"] });
		addTaskFile("Tasks/Task A.md", {
			title: "Task A",
			status: "open",
			tags: ["task"],
			blockedBy: [
				{ uid: "[[Task B]]", reltype: "FINISHTOSTART" },
				{ uid: "[[Task C]]", reltype: "FINISHTOSTART" },
			],
		});

		dependencyCache.initialize();
		await dependencyCache.buildIndexes();

		const originalB = buildTaskFromMetadata("Tasks/Task B.md");
		const completedB = { ...originalB, status: "done" };
		const emitter = { trigger: jest.fn() };

		await runTaskPropertyChangeSideEffects(
			{
				cacheManager: {
					waitForFreshTaskData: jest.fn().mockResolvedValue(undefined),
					updateTaskInfoInCache: jest.fn((path: string, task: TaskInfo) => {
						dependencyCache.updateTaskCompletionStatus(path, task.status);
					}),
					getBlockedTaskPaths: (path: string) =>
						dependencyCache.getBlockedTaskPaths(path),
					getDependentTaskPaths: (path: string) =>
						dependencyCache.getDependentTaskPaths(path),
					getTaskInfo: (path: string) => plugin.cacheManager.getTaskInfo(path),
				},
				emitter,
				statusManager: {
					isCompletedStatus: (status: string) => status === "done",
					isStarted: (status: string) => status === "done",
					getStatusConfig: () => undefined,
				},
				normalizeStatusValue: (value) => String(value),
			},
			{
				file: blockerFile,
				originalTask: originalB,
				updatedTask: completedB,
				property: "status",
				oldValue: "open",
				newValue: "done",
			}
		);

		expect(dependencyCache.getBlockedTaskPaths("Tasks/Task B.md")).toEqual([]);
		expect(dependencyCache.getActiveBlockingTaskPaths("Tasks/Task A.md")).toEqual([
			"Tasks/Task C.md",
		]);
		expect(emitter.trigger).toHaveBeenCalledWith(
			EVENT_TASK_UPDATED,
			expect.objectContaining({
				path: "Tasks/Task A.md",
			})
		);
	});
});

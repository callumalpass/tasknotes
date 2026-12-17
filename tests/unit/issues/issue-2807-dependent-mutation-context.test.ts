import { TFile } from "obsidian";
import {
	TaskNotesAPI,
	type TaskNotesApiEventPayload,
	type TaskNotesTaskPatch,
} from "../../../src/api/TaskNotesAPI";
import type TaskNotesPlugin from "../../../src/main";
import { TaskUpdateService } from "../../../src/services/task-service/TaskUpdateService";
import { runTaskPropertyChangeSideEffects } from "../../../src/services/task-service/taskPropertyChangeSideEffects";
import { type TaskInfo } from "../../../src/types";

interface Deferred<T = void> {
	promise: Promise<T>;
	resolve: (value: T | PromiseLike<T>) => void;
}

function createDeferred<T = void>(): Deferred<T> {
	let resolve!: (value: T | PromiseLike<T>) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

type Listener = (payload: unknown) => void;

interface TestEventRef {
	event: string;
	listener: Listener;
}

function createEmitter() {
	const listeners = new Map<string, Set<Listener>>();

	return {
		on: jest.fn((event: string, listener: Listener): TestEventRef => {
			const eventListeners = listeners.get(event) ?? new Set<Listener>();
			eventListeners.add(listener);
			listeners.set(event, eventListeners);
			return { event, listener };
		}),
		offref: jest.fn((ref: TestEventRef) => {
			listeners.get(ref.event)?.delete(ref.listener);
		}),
		trigger: jest.fn((event: string, payload: unknown) => {
			for (const listener of listeners.get(event) ?? []) {
				listener(payload);
			}
		}),
	};
}

function createTask(overrides: Partial<TaskInfo> = {}): TaskInfo {
	return {
		title: "Task",
		status: "open",
		priority: "normal",
		path: "Task.md",
		archived: false,
		dateCreated: "2026-06-01T09:00:00.000Z",
		dateModified: "2026-06-01T09:00:00.000Z",
		...overrides,
	};
}

/**
 * Mirrors initializeCoreServices() in src/bootstrap/pluginBootstrap.ts, where
 * `plugin.api = new TaskNotesAPI(plugin)` runs BEFORE `plugin.emitter = plugin.cacheManager`.
 */
function createBootstrapOrderHarness(initialTasks: TaskInfo[]) {
	const tasks = new Map(initialTasks.map((task) => [task.path, task]));
	const files = new Map(
		initialTasks.map((task) => [
			task.path,
			Object.assign(Object.create(TFile.prototype), {
				path: task.path,
				name: task.path.split("/").pop() ?? task.path,
				basename: (task.path.split("/").pop() ?? task.path).replace(/\.md$/u, ""),
				parent: {
					path: task.path.includes("/")
						? task.path.slice(0, task.path.lastIndexOf("/"))
						: "",
				},
			}) as TFile,
		])
	);
	const frontmatters = new Map<string, Record<string, unknown>>(
		initialTasks.map((task) => [
			task.path,
			{
				title: task.title,
				status: task.status,
				priority: task.priority,
				tags: task.tags ?? ["task"],
				blockedBy: task.blockedBy,
			},
		])
	);
	const dependentMap = new Map<string, string[]>();

	const statusManager = {
		isCompletedStatus: jest.fn((status: string) => status === "done"),
		isStarted: jest.fn((status: string) => status === "done"),
		getCompletedStatuses: jest.fn(() => ["done"]),
		getStatusConfig: jest.fn((status: string) => ({
			id: status,
			value: status,
			label: status,
			color: "#000000",
			isCompleted: status === "done",
			order: 0,
		})),
	};

	const fieldMapper = {
		mapFromFrontmatter: jest.fn((fm: Record<string, unknown>, path: string) => ({
			...tasks.get(path),
			...fm,
			path,
		})),
		mapToFrontmatter: jest.fn((data: Partial<TaskInfo>) => ({ ...data })),
		toUserField: jest.fn((key: string) => key),
	};

	const cacheManager = {
		getTaskInfo: jest.fn(async (path: string) => tasks.get(path) ?? null),
		getTasksById: jest.fn(async () => []),
		getAllTasks: jest.fn(async () => Array.from(tasks.values())),
		clearCacheEntry: jest.fn((path: string) => {
			tasks.delete(path);
		}),
		updateTaskInfoInCache: jest.fn((path: string, task: TaskInfo) => {
			tasks.set(path, task);
		}),
		getDependentTaskPaths: jest.fn((path: string) => dependentMap.get(path) ?? []),
		getBlockedTaskPaths: jest.fn((path: string) => dependentMap.get(path) ?? []),
	};

	const app = {
		vault: {
			getAbstractFileByPath: jest.fn((path: string) => files.get(path) ?? null),
			createFolder: jest.fn(),
			process: jest.fn(),
		},
		fileManager: {
			processFrontMatter: jest.fn(
				async (file: TFile, fn: (frontmatter: Record<string, unknown>) => void) => {
					const fm = frontmatters.get(file.path) ?? {};
					fn(fm);
					frontmatters.set(file.path, fm);
				}
			),
			renameFile: jest.fn(),
		},
	};

	const settings = {
		defaultTaskStatus: "open",
		defaultTaskPriority: "normal",
		storeTitleInFilename: false,
		maintainDueDateOffsetInRecurring: false,
		taskIdentificationMethod: "tag",
		taskTag: "task",
		taskPropertyName: "type",
		taskPropertyValue: "task",
		excludedFolders: "",
		customStatuses: [],
		customPriorities: [],
		userFields: [],
		fieldMapping: {},
	};

	// Step 1: plugin starts without emitter, matching pluginBootstrap.ts line 116
	const plugin = {
		app,
		settings,
		emitter: undefined as unknown as ReturnType<typeof createEmitter>,
		cacheManager,
		statusManager,
		taskService: undefined as unknown,
		expandedProjectsService: { renamePath: jest.fn() },
		projectSubtasksService: { invalidateIndex: jest.fn() },
		fieldMapper,
		initializationComplete: true,
		onReady: jest.fn(async () => undefined),
	};

	const api = new TaskNotesAPI(plugin as unknown as TaskNotesPlugin);

	// Step 2: emitter and taskService are wired AFTER TaskNotesAPI construction (line 149+)
	const emitter = createEmitter();
	plugin.emitter = emitter;

	const taskUpdateService = new TaskUpdateService({
		runtime: plugin as never,
		updateCompletedDateInFrontmatter: jest.fn(),
	});

	const taskService = {
		updateTask: jest.fn((task: TaskInfo, patch: TaskNotesTaskPatch) =>
			taskUpdateService.updateTask(task, patch)
		),
		updateProperty: jest.fn(
			async (task: TaskInfo, property: keyof TaskInfo, value: unknown) => {
				const updatedTask: TaskInfo = { ...task, [property]: value };
				tasks.set(task.path, updatedTask);
				const file = files.get(task.path) ?? new TFile(task.path);
				await runTaskPropertyChangeSideEffects(
					{
						cacheManager,
						emitter: plugin.emitter,
						statusManager,
						normalizeStatusValue: (v) => String(v ?? ""),
					},
					{
						file,
						originalTask: task,
						updatedTask,
						property,
						oldValue: task[property],
						newValue: value,
					}
				);
				return updatedTask;
			}
		),
	};
	plugin.taskService = taskService;

	return {
		api,
		plugin,
		tasks,
		emitter,
		cacheManager,
		taskUpdateService,
		dependentMap,
	};
}

describe("Issue #2807: Dependent task.updated events carry originating write context after bootstrap", () => {
	it("carries the originating write context on Dependent.md when plugin.emitter is assigned after TaskNotesAPI construction", async () => {
		const blocker = createTask({ path: "Blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Blocker]]", reltype: "FINISHTOSTART" }],
		});
		const harness = createBootstrapOrderHarness([blocker, dependent]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		const received: TaskNotesApiEventPayload[] = [];
		harness.api.events.on("task.updated", (payload) => received.push(payload));

		await harness.api.tasks.update(
			"Blocker.md",
			{ status: "done" },
			{ source: "repro", correlationId: "save-1" }
		);

		const blockerEvent = received.find((e) => e.taskPath === "Blocker.md");
		const dependentEvent = received.find((e) => e.taskPath === "Dependent.md");

		expect(blockerEvent?.correlationId).toBe("save-1");
		expect(blockerEvent?.context).toEqual({ source: "repro", correlationId: "save-1" });

		expect(dependentEvent).toBeDefined();
		expect(dependentEvent?.correlationId).toBe("save-1");
		expect(dependentEvent?.source).toBe("repro");
		expect(dependentEvent?.context).toEqual({ source: "repro", correlationId: "save-1" });

		await harness.api.dispose();
	});

	it("carries the originating write context on completeTask dependent emissions after late emitter assignment", async () => {
		const blocker = createTask({ path: "Blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Blocker]]", reltype: "FINISHTOSTART" }],
		});
		const harness = createBootstrapOrderHarness([blocker, dependent]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		const received: TaskNotesApiEventPayload[] = [];
		harness.api.events.on("task.updated", (payload) => received.push(payload));

		await harness.api.tasks.complete("Blocker.md", undefined, {
			source: "repro",
			correlationId: "complete-1",
		});

		const dependentEvent = received.find((e) => e.taskPath === "Dependent.md");
		expect(dependentEvent).toBeDefined();
		expect(dependentEvent?.correlationId).toBe("complete-1");
		expect(dependentEvent?.context).toEqual({
			source: "repro",
			correlationId: "complete-1",
		});

		await harness.api.dispose();
	});

	it("preserves originating context under overlapping writes after late emitter assignment without leaking another write's context", async () => {
		const blocker = createTask({ path: "Blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Blocker]]", reltype: "FINISHTOSTART" }],
		});
		const other = createTask({ path: "Other.md", title: "Other", status: "open" });
		const harness = createBootstrapOrderHarness([blocker, dependent, other]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		const lookupStarted = createDeferred<void>();
		const releaseLookup = createDeferred<TaskInfo | null>();

		harness.cacheManager.getTaskInfo.mockImplementation(async (path: string) => {
			if (path === dependent.path) {
				lookupStarted.resolve();
				return releaseLookup.promise;
			}
			return harness.tasks.get(path) ?? null;
		});

		const received: TaskNotesApiEventPayload[] = [];
		harness.api.events.on("task.updated", (payload) => received.push(payload));

		const writeA = harness.api.tasks.update(
			"Blocker.md",
			{ status: "done" },
			{ source: "repro", correlationId: "save-1" }
		);

		await lookupStarted.promise;

		const writeB = harness.api.tasks.update(
			"Other.md",
			{ priority: "high" },
			{ source: "repro", correlationId: "save-2" }
		);

		releaseLookup.resolve(dependent);
		await Promise.all([writeA, writeB]);

		const dependentEvent = received.find((e) => e.taskPath === "Dependent.md");
		const otherEvent = received.find((e) => e.taskPath === "Other.md");
		expect(dependentEvent?.correlationId).toBe("save-1");
		expect(dependentEvent?.context).toEqual({ source: "repro", correlationId: "save-1" });
		expect(otherEvent?.correlationId).toBe("save-2");

		await harness.api.dispose();
	});

	it("tracks emitter reassignment if plugin.emitter is replaced after initialization", async () => {
		const blocker = createTask({ path: "Blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Blocker]]", reltype: "FINISHTOSTART" }],
		});
		const harness = createBootstrapOrderHarness([blocker, dependent]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		// Trigger first registration on initial emitter
		await harness.api.tasks.update(
			"Blocker.md",
			{ priority: "high" },
			{ source: "repro", correlationId: "warmup" }
		);

		// Replace plugin.emitter with a new instance
		const replacementEmitter = createEmitter();
		harness.plugin.emitter = replacementEmitter;

		const received: TaskNotesApiEventPayload[] = [];
		harness.api.events.on("task.updated", (payload) => received.push(payload));

		await harness.api.tasks.update(
			"Blocker.md",
			{ status: "done" },
			{ source: "repro", correlationId: "after-swap" }
		);

		const dependentEvent = received.find((e) => e.taskPath === "Dependent.md");
		expect(dependentEvent?.correlationId).toBe("after-swap");
		expect(dependentEvent?.context).toEqual({
			source: "repro",
			correlationId: "after-swap",
		});

		await harness.api.dispose();
	});
});

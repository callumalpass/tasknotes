import { TFile } from "obsidian";
import {
	TaskNotesAPI,
	type TaskNotesApiEventPayload,
	type TaskNotesMutationContext,
	type TaskNotesTaskPatch,
} from "../../../src/api/TaskNotesAPI";
import type TaskNotesPlugin from "../../../src/main";
import { TaskUpdateService } from "../../../src/services/task-service/TaskUpdateService";
import { runTaskPropertyChangeSideEffects } from "../../../src/services/task-service/taskPropertyChangeSideEffects";
import {
	EVENT_TASK_UPDATED,
	type TaskCreationData,
	type TaskInfo,
} from "../../../src/types";

interface Deferred<T = void> {
	promise: Promise<T>;
	resolve: (value: T | PromiseLike<T>) => void;
	reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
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
		path: "Tasks/task.md",
		archived: false,
		dateCreated: "2026-06-01T09:00:00.000Z",
		dateModified: "2026-06-01T09:00:00.000Z",
		...overrides,
	};
}

function createBaseHarness(initialTasks: TaskInfo[]) {
	const tasks = new Map(initialTasks.map((task) => [task.path, task]));
	const files = new Map(
		initialTasks.map((task) => [
			task.path,
			Object.assign(Object.create(TFile.prototype), {
				path: task.path,
				name: task.path.split("/").pop() ?? task.path,
				basename: (task.path.split("/").pop() ?? task.path).replace(/\.md$/u, ""),
				parent: { path: task.path.includes("/") ? task.path.slice(0, task.path.lastIndexOf("/")) : "" },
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
	const emitter = createEmitter();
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

	const taskUpdateService = new TaskUpdateService({
		runtime: {
			app: app as never,
			settings: settings as never,
			fieldMapper: fieldMapper as never,
			statusManager: statusManager as never,
			cacheManager: cacheManager as never,
			emitter,
			expandedProjectsService: { renamePath: jest.fn() },
			projectSubtasksService: { invalidateIndex: jest.fn() },
		},
		updateCompletedDateInFrontmatter: jest.fn(),
	});

	const taskService = {
		createTask: jest.fn(async (taskData: TaskCreationData) => {
			const path = taskData.path ?? `Tasks/${taskData.title ?? "new"}.md`;
			const created = createTask({
				title: taskData.title ?? "New",
				path,
				status: taskData.status ?? "open",
				priority: taskData.priority ?? "normal",
			});
			tasks.set(path, created);
			emitter.trigger(EVENT_TASK_UPDATED, {
				path,
				updatedTask: created,
			});
			return { file: new TFile(path), taskInfo: created };
		}),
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
						emitter,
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

	const plugin = {
		app,
		settings,
		emitter,
		cacheManager,
		statusManager,
		taskService,
		initializationComplete: true,
		onReady: jest.fn(async () => undefined),
	} as unknown as TaskNotesPlugin;

	return {
		plugin,
		tasks,
		files,
		emitter,
		cacheManager,
		taskService,
		taskUpdateService,
		dependentMap,
	};
}

describe("Issue #2774: API mutation context isolation across overlapping writes", () => {
	it("removes overlapping stack-backed contexts by identity when writes finish out of order", async () => {
		const harness = createBaseHarness([]);
		const api = new TaskNotesAPI(harness.plugin);
		const gateA = createDeferred<void>();
		const gateB = createDeferred<void>();
		const emittedA = createDeferred<void>();
		const startedB = createDeferred<void>();

		let callCount = 0;
		harness.taskService.createTask.mockImplementation(async (taskData: TaskCreationData) => {
			callCount += 1;
			const isFirst = callCount === 1;
			const path = `Tasks/${taskData.title}.md`;
			const created = createTask({ title: taskData.title, path });
			if (isFirst) {
				harness.tasks.set(path, created);
				harness.emitter.trigger(EVENT_TASK_UPDATED, {
					path,
					updatedTask: created,
				});
				emittedA.resolve();
				// Stay in flight (e.g. awaiting post-emit webhook) while write B starts
				await gateA.promise;
				return { file: new TFile(path), taskInfo: created };
			}
			startedB.resolve();
			await gateB.promise;
			harness.tasks.set(path, created);
			harness.emitter.trigger(EVENT_TASK_UPDATED, {
				path,
				updatedTask: created,
			});
			return { file: new TFile(path), taskInfo: created };
		});

		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		const writeA = api.tasks.create(
			{ title: "Task A" },
			{ source: "gantt", correlationId: "A" }
		);
		await emittedA.promise;

		const writeB = api.tasks.create(
			{ title: "Task B" },
			{ source: "gantt", correlationId: "B" }
		);

		await startedB.promise;

		// A finishes first while B is still in flight
		gateA.resolve();
		await writeA;

		// Now B emits and finishes
		gateB.resolve();
		await writeB;

		const eventA = received.find((e) => e.taskPath === "Tasks/Task A.md");
		const eventB = received.find((e) => e.taskPath === "Tasks/Task B.md");
		expect(eventA?.correlationId).toBe("A");
		expect(eventB?.correlationId).toBe("B");

		// After both writes settle, an outside edit carries no context
		const outsideBefore = createTask({ path: "Tasks/outside.md", title: "Outside", priority: "normal" });
		const outsideAfter = { ...outsideBefore, priority: "high" };
		harness.emitter.trigger(EVENT_TASK_UPDATED, {
			path: outsideAfter.path,
			originalTask: outsideBefore,
			updatedTask: outsideAfter,
		});
		const outsideEvent = received.find((e) => e.taskPath === "Tasks/outside.md");
		expect(outsideEvent?.context).toBeUndefined();
		expect(outsideEvent?.correlationId).toBeUndefined();
		expect(outsideEvent?.source).toBeUndefined();

		await api.dispose();
	});

	it("removes overlapping per-path contexts by identity when same-path writes finish out of order", async () => {
		const sharedTask = createTask({ path: "Tasks/shared.md", title: "Shared" });
		const harness = createBaseHarness([sharedTask]);
		const api = new TaskNotesAPI(harness.plugin);

		const gateA = createDeferred<void>();
		const gateB = createDeferred<void>();
		const enteredB = createDeferred<void>();

		let callCount = 0;
		harness.taskService.updateTask.mockImplementation(
			async (task: TaskInfo, patch: TaskNotesTaskPatch) => {
				callCount += 1;
				const isFirst = callCount === 1;
				if (isFirst) {
					await gateA.promise;
					const updated = { ...task, ...patch };
					harness.tasks.set(task.path, updated);
					return updated;
				}
				enteredB.resolve();
				await gateB.promise;
				const updated = { ...task, ...patch };
				harness.tasks.set(task.path, updated);
				harness.emitter.trigger(EVENT_TASK_UPDATED, {
					path: task.path,
					originalTask: task,
					updatedTask: updated,
				});
				return updated;
			}
		);

		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		const writeA = api.tasks.update(
			sharedTask.path,
			{ priority: "high" },
			{ source: "gantt", correlationId: "A" }
		);
		const writeB = api.tasks.update(
			sharedTask.path,
			{ priority: "low" },
			{ source: "gantt", correlationId: "B" }
		);

		await enteredB.promise;

		// A finishes first; B's per-path entry must stay intact
		gateA.resolve();
		await writeA;

		// B now emits its update
		gateB.resolve();
		await writeB;

		expect(received).toHaveLength(1);
		expect(received[0]?.correlationId).toBe("B");
		expect(received[0]?.source).toBe("gantt");

		await api.dispose();
	});

	it("handles overlapping same-path writes that reuse the same context object reference", async () => {
		const sharedTask = createTask({ path: "Tasks/shared.md", title: "Shared" });
		const harness = createBaseHarness([sharedTask]);
		const api = new TaskNotesAPI(harness.plugin);

		const gateA = createDeferred<void>();
		const gateB = createDeferred<void>();
		const enteredB = createDeferred<void>();

		let callCount = 0;
		harness.taskService.updateTask.mockImplementation(
			async (task: TaskInfo, patch: TaskNotesTaskPatch) => {
				callCount += 1;
				if (callCount === 1) {
					await gateA.promise;
					return { ...task, ...patch };
				}
				enteredB.resolve();
				await gateB.promise;
				const updated = { ...task, ...patch };
				harness.emitter.trigger(EVENT_TASK_UPDATED, {
					path: task.path,
					originalTask: task,
					updatedTask: updated,
				});
				return updated;
			}
		);

		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		const sharedContext: TaskNotesMutationContext = {
			source: "gantt",
			correlationId: "shared-ref",
		};

		const writeA = api.tasks.update(sharedTask.path, { priority: "high" }, sharedContext);
		const writeB = api.tasks.update(sharedTask.path, { priority: "low" }, sharedContext);

		await enteredB.promise;
		gateA.resolve();
		await writeA;

		gateB.resolve();
		await writeB;

		expect(received).toHaveLength(1);
		expect(received[0]?.correlationId).toBe("shared-ref");

		await api.dispose();
	});

	it("does not attribute an in-flight path-scoped write context to an unrelated outside edit", async () => {
		const taskA = createTask({ path: "Tasks/a.md", title: "A" });
		const taskB = createTask({ path: "Tasks/b.md", title: "B" });
		const outsideTask = createTask({ path: "Tasks/outside.md", title: "Outside" });
		const harness = createBaseHarness([taskA, taskB, outsideTask]);
		const api = new TaskNotesAPI(harness.plugin);

		const gateA = createDeferred<void>();
		const gateB = createDeferred<void>();
		const enteredB = createDeferred<void>();

		harness.taskService.updateTask.mockImplementation(
			async (task: TaskInfo, patch: TaskNotesTaskPatch) => {
				if (task.path === taskA.path) {
					await gateA.promise;
				} else if (task.path === taskB.path) {
					enteredB.resolve();
					await gateB.promise;
				}
				const updated = { ...task, ...patch };
				harness.tasks.set(task.path, updated);
				harness.emitter.trigger(EVENT_TASK_UPDATED, {
					path: task.path,
					originalTask: task,
					updatedTask: updated,
				});
				return updated;
			}
		);

		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		const writeA = api.tasks.update(
			taskA.path,
			{ priority: "high" },
			{ source: "gantt", correlationId: "A" }
		);
		const writeB = api.tasks.update(
			taskB.path,
			{ priority: "low" },
			{ source: "gantt", correlationId: "B" }
		);

		await enteredB.promise;

		// A finishes first while B stays in flight
		gateA.resolve();
		await writeA;

		// An outside edit happens on an unrelated task while B is still in flight
		const updatedOutside = { ...outsideTask, priority: "urgent" };
		harness.emitter.trigger(EVENT_TASK_UPDATED, {
			path: outsideTask.path,
			originalTask: outsideTask,
			updatedTask: updatedOutside,
		});

		gateB.resolve();
		await writeB;

		const outsideEvent = received.find((e) => e.taskPath === outsideTask.path);
		const eventB = received.find((e) => e.taskPath === taskB.path);
		expect(outsideEvent?.context).toBeUndefined();
		expect(outsideEvent?.correlationId).toBeUndefined();
		expect(outsideEvent?.source).toBeUndefined();
		expect(eventB?.correlationId).toBe("B");

		await api.dispose();
	});

	it("preserves the originating write context on TaskUpdateService dependent emissions when another write starts during dependent lookup", async () => {
		const blocker = createTask({ path: "Tasks/blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Tasks/dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Tasks/blocker]]", reltype: "FINISHTOSTART" }],
		});
		const other = createTask({ path: "Tasks/other.md", title: "Other", status: "open" });
		const harness = createBaseHarness([blocker, dependent, other]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		const dependentLookupStarted = createDeferred<void>();
		const releaseDependentLookup = createDeferred<TaskInfo | null>();
		const createGate = createDeferred<void>();
		const createStarted = createDeferred<void>();

		harness.cacheManager.getTaskInfo.mockImplementation(async (path: string) => {
			if (path === dependent.path) {
				dependentLookupStarted.resolve();
				return releaseDependentLookup.promise;
			}
			return harness.tasks.get(path) ?? null;
		});

		harness.taskService.createTask.mockImplementation(async (taskData: TaskCreationData) => {
			createStarted.resolve();
			await createGate.promise;
			const path = `Tasks/${taskData.title}.md`;
			const created = createTask({ title: taskData.title, path });
			harness.tasks.set(path, created);
			harness.emitter.trigger(EVENT_TASK_UPDATED, {
				path,
				updatedTask: created,
			});
			return { file: new TFile(path), taskInfo: created };
		});

		const api = new TaskNotesAPI(harness.plugin);
		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		// Write A completes blocker.md, triggering dependent lookup for dependent.md
		const writeA = api.tasks.update(
			blocker.path,
			{ status: "done" },
			{ source: "gantt", correlationId: "A", reason: "complete-blocker" }
		);

		await dependentLookupStarted.promise;

		// While A is awaiting dependent lookup, start both a path-scoped write B and a stack-backed create C
		const writeB = api.tasks.update(
			other.path,
			{ priority: "high" },
			{ source: "gantt", correlationId: "B" }
		);
		const writeC = api.tasks.create(
			{ title: "Created During Lookup" },
			{ source: "gantt", correlationId: "C" }
		);
		await createStarted.promise;

		// Release dependent lookup while B and/or C are on top
		releaseDependentLookup.resolve(dependent);
		createGate.resolve();
		await Promise.all([writeA, writeB, writeC]);

		const blockerEvent = received.find((e) => e.taskPath === blocker.path);
		const dependentEvent = received.find((e) => e.taskPath === dependent.path);
		const otherEvent = received.find((e) => e.taskPath === other.path);

		expect(blockerEvent?.correlationId).toBe("A");
		expect(dependentEvent).toBeDefined();
		expect(dependentEvent?.correlationId).toBe("A");
		expect(dependentEvent?.source).toBe("gantt");
		expect(dependentEvent?.reason).toBe("complete-blocker");
		expect(otherEvent?.correlationId).toBe("B");

		await api.dispose();
	});

	it("preserves the originating write context on property-change dependent emissions (completeTask) when another write starts during dependent lookup", async () => {
		const blocker = createTask({ path: "Tasks/blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Tasks/dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Tasks/blocker]]", reltype: "FINISHTOSTART" }],
		});
		const other = createTask({ path: "Tasks/other.md", title: "Other", status: "open" });
		const harness = createBaseHarness([blocker, dependent, other]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		const dependentLookupStarted = createDeferred<void>();
		const releaseDependentLookup = createDeferred<TaskInfo | null>();

		harness.cacheManager.getTaskInfo.mockImplementation(async (path: string) => {
			if (path === dependent.path) {
				dependentLookupStarted.resolve();
				return releaseDependentLookup.promise;
			}
			return harness.tasks.get(path) ?? null;
		});

		const api = new TaskNotesAPI(harness.plugin);
		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		const writeA = api.tasks.complete(blocker.path, undefined, {
			source: "gantt",
			correlationId: "A-complete",
		});

		await dependentLookupStarted.promise;

		const writeB = api.tasks.update(
			other.path,
			{ priority: "high" },
			{ source: "gantt", correlationId: "B" }
		);

		releaseDependentLookup.resolve(dependent);
		await Promise.all([writeA, writeB]);

		const dependentEvent = received.find((e) => e.taskPath === dependent.path);
		expect(dependentEvent).toBeDefined();
		expect(dependentEvent?.correlationId).toBe("A-complete");
		expect(dependentEvent?.source).toBe("gantt");

		await api.dispose();
	});

	it("attaches no context to dependent emissions from an unattributed write even when API writes are in flight", async () => {
		const blocker = createTask({ path: "Tasks/blocker.md", title: "Blocker", status: "open" });
		const dependent = createTask({
			path: "Tasks/dependent.md",
			title: "Dependent",
			status: "open",
			blockedBy: [{ uid: "[[Tasks/blocker]]", reltype: "FINISHTOSTART" }],
		});
		const other = createTask({ path: "Tasks/other.md", title: "Other", status: "open" });
		const harness = createBaseHarness([blocker, dependent, other]);
		harness.dependentMap.set(blocker.path, [dependent.path]);

		const dependentLookupStarted = createDeferred<void>();
		const releaseDependentLookup = createDeferred<TaskInfo | null>();
		const createGate = createDeferred<void>();
		const createStarted = createDeferred<void>();

		harness.cacheManager.getTaskInfo.mockImplementation(async (path: string) => {
			if (path === dependent.path) {
				dependentLookupStarted.resolve();
				return releaseDependentLookup.promise;
			}
			return harness.tasks.get(path) ?? null;
		});

		harness.taskService.createTask.mockImplementation(async (taskData: TaskCreationData) => {
			createStarted.resolve();
			await createGate.promise;
			const path = `Tasks/${taskData.title}.md`;
			const created = createTask({ title: taskData.title, path });
			harness.tasks.set(path, created);
			harness.emitter.trigger(EVENT_TASK_UPDATED, {
				path,
				updatedTask: created,
			});
			return { file: new TFile(path), taskInfo: created };
		});

		const api = new TaskNotesAPI(harness.plugin);
		const received: TaskNotesApiEventPayload[] = [];
		api.on("task.updated", (payload) => received.push(payload));

		// Unattributed write (e.g. direct UI edit, not via API mutation context)
		const unattributedWrite = harness.taskUpdateService.updateTask(blocker, {
			status: "done",
		});

		await dependentLookupStarted.promise;

		// Concurrent API writes (both path-scoped and stack-backed) are active during the lookup
		const writeB = api.tasks.update(
			other.path,
			{ priority: "high" },
			{ source: "gantt", correlationId: "B" }
		);
		const writeC = api.tasks.create(
			{ title: "Created During Unattributed Lookup" },
			{ source: "gantt", correlationId: "C" }
		);
		await createStarted.promise;

		releaseDependentLookup.resolve(dependent);
		createGate.resolve();
		await Promise.all([unattributedWrite, writeB, writeC]);

		const dependentEvent = received.find((e) => e.taskPath === dependent.path);
		expect(dependentEvent).toBeDefined();
		expect(dependentEvent?.context).toBeUndefined();
		expect(dependentEvent?.correlationId).toBeUndefined();
		expect(dependentEvent?.source).toBeUndefined();

		await api.dispose();
	});
});

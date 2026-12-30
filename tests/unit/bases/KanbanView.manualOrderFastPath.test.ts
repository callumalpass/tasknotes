import { KanbanView } from "../../../src/bases/KanbanView";
import type { KanbanTaskDropUpdatePlan } from "../../../src/bases/kanbanDragUtils";
import type { SortOrderPlan } from "../../../src/bases/sortOrderUtils";
import type { TaskInfo } from "../../../src/types";
import { buildTaskCardRenderState } from "../../../src/ui/taskCardState";
import { TFile } from "obsidian";

function createTask(path: string, sortOrder: string): TaskInfo {
	return {
		title: path,
		status: "todo",
		priority: "normal",
		path,
		archived: false,
		sortOrder,
	};
}

function makeView(): KanbanView {
	return new KanbanView(
		{},
		document.createElement("div"),
		{
			app: {},
			fieldMapper: {
				toUserField: (field: string) => field,
				isRecognizedProperty: () => true,
			},
			priorityManager: {
				getAllPriorities: () => [],
			},
			settings: {
				customStatuses: [],
				fieldMapping: {
					sortOrder: "sort_order",
				},
			},
		} as any
	);
}

function createStatusDropPlan(
	path: string,
	sourceColumn: string,
	newGroupValue: string
): KanbanTaskDropUpdatePlan {
	return {
		path,
		sourceColumn,
		sourceSwimlane: null,
		needsGroupUpdate: sourceColumn !== newGroupValue,
		needsSwimlaneUpdate: false,
		groupByFrontmatterKey: "status",
		groupByTaskProp: "status",
		swimlaneTaskProp: null,
		changedTaskProp: "status",
		oldPropValue: sourceColumn,
		newPropValue: newGroupValue,
		newGroupValue,
		newSwimLaneValue: null,
		isGroupByListProperty: false,
		isSwimlaneListProperty: false,
	};
}

describe("Manual order in Kanban cells with double colons in their names", () => {
	function openBoard() {
		const view = makeView() as any;
		view.swimLanePropertyId = "note.area";
		view.setSortScopePathsForScope("B::C", "A", ["first.md", "second.md"]);
		view.setSortScopePathsForScope("C", "A::B", ["third.md"]);
		return view;
	}

	it("should keep the cards in each cell in their own order", () => {
		const view = openBoard();
		expect(view.getVisibleSortScopePaths("B::C", "A")).toEqual(["first.md", "second.md"]);
		expect(view.getVisibleSortScopePaths("C", "A::B")).toEqual(["third.md"]);
	});

	it("should count only the cards in the named column after a move", () => {
		const view = openBoard();
		view.setSortScopePathsForScope("C", "A::B", []);
		view.setSortScopePathsForScope("D", "A::B", ["third.md"]);
		const board = document.createElement("div");
		view.boardEl = board;
		const counts = ["B::C", "C", "D"].map(key => {
			const header = board.createDiv({
				cls: "kanban-view__column-header-cell",
				attr: { "data-column-key": key },
			});
			const count = header.createDiv({ cls: "kanban-view__column-count" });
			view.updateCountDisplaysForScope(key, "A::B");
			return count.textContent?.trim().replace(/^\((\d+)\)$/, "$1");
		});
		expect(counts).toEqual(["2", "0", "1"]);
	});

	it("should keep a longer lane's cards out of the shorter lane's total", () => {
		const view = openBoard();
		const board = document.createElement("div");
		const row = board.createDiv({ cls: "kanban-view__swimlane-row" });
		row.createDiv({ cls: "kanban-view__swimlane-column", attr: { "data-swimlane": "A" } });
		const total = row.createDiv({ cls: "kanban-view__swimlane-count" });
		view.boardEl = board;
		view.setSortScopePathsForScope("D", "A::B", ["fourth.md", "fifth.md"]);
		view.updateSwimLaneCountDisplay("A");
		expect(total.textContent).toMatch(/^2\b/);
	});
});

describe("KanbanView manual-order fast path", () => {
	it.each(["tnzzzzzzzzzz", undefined])("uses an Undo-published rank before metadata catches up: %s", (sortOrder) => {
		const view = makeView();
		const task = createTask("tasks/a.md", "tnaaaaaaaaaa");
		const file = new TFile(task.path);
		const plugin = (view as any).plugin;
		plugin.app.vault = { getAbstractFileByPath: () => file };
		plugin.app.metadataCache = { getFileCache: () => ({ frontmatter: { sort_order: task.sortOrder } }) };
		plugin.cacheManager = { getCachedTaskInfoSync: () => ({ ...task, sortOrder }) };
		const values = (view as any).getSortOrderValues([task], "sort_order") as Map<string, unknown>;
		expect(values.get(task.path)).toBe(sortOrder);
		expect(values.has(task.path)).toBe(sortOrder !== undefined);
	});

	it("uses native metadata for a task without a shared cache entry", () => {
		const view = makeView();
		const task = createTask("tasks/a.md", "old");
		const file = new TFile(task.path);
		const plugin = (view as any).plugin;
		plugin.app.vault = { getAbstractFileByPath: () => file };
		plugin.app.metadataCache = { getFileCache: () => ({ frontmatter: { sort_order: "tnzzzzzzzzzz" } }) };
		plugin.cacheManager = { getCachedTaskInfoSync: () => null };
		expect((view as any).getSortOrderValues([task], "sort_order").get(task.path)).toBe("tnzzzzzzzzzz");
	});

	it("patches sort-order cache and visible scope order after a same-column optimistic drop", () => {
		const view = makeView();
		const taskA = createTask("tasks/a.md", "old-a");
		const taskB = createTask("tasks/b.md", "old-b");
		const taskC = createTask("tasks/c.md", "old-c");
		const plan: SortOrderPlan = {
			sortOrder: "tnmzzzzzzzzz",
			additionalWrites: [
				{ path: "tasks/a.md", sortOrder: "tnaaaaaaaaaa" },
				{ path: "tasks/b.md", sortOrder: "tnzzzzzzzzzz" },
			],
			reason: "rebalance",
		};

		(view as any).taskInfoCache.set(taskA.path, taskA);
		(view as any).taskInfoCache.set(taskB.path, taskB);
		(view as any).taskInfoCache.set(taskC.path, taskC);
		(view as any).sortScopeTaskPaths.set("todo", [
			"tasks/a.md",
			"tasks/b.md",
			"tasks/c.md",
		]);
		(view as any).setCurrentVisibleTaskPaths([taskA, taskB, taskC]);

		const result = (view as any).applyOptimisticSortOrderResult(
			"tasks/c.md",
			"tasks/a.md",
			false,
			"todo",
			null,
			plan
		);

		expect(result).toBe(true);
		expect((view as any).sortScopeTaskPaths.get("todo")).toEqual([
			"tasks/a.md",
			"tasks/c.md",
			"tasks/b.md",
		]);
		expect((view as any).currentVisibleTaskOrder.get("tasks/c.md")).toBe(1);
		expect(taskA.sortOrder).toBe("tnaaaaaaaaaa");
		expect(taskB.sortOrder).toBe("tnzzzzzzzzzz");
		expect(taskC.sortOrder).toBe("tnmzzzzzzzzz");
	});

	it("declines the fast path when the drop scope is not tracked", () => {
		const view = makeView();
		const taskA = createTask("tasks/a.md", "old-a");
		const taskB = createTask("tasks/b.md", "old-b");
		const plan: SortOrderPlan = {
			sortOrder: "tnmzzzzzzzzz",
			additionalWrites: [],
			reason: "midpoint",
		};
		(view as any).setCurrentVisibleTaskPaths([taskA, taskB]);

		expect(
			(view as any).applyOptimisticSortOrderResult(
				"tasks/b.md",
				"tasks/a.md",
				false,
				"todo",
				null,
				plan
			)
		).toBe(false);
	});

	it("allows virtualized columns to fast-patch manual order drops", () => {
		const view = makeView();
		(view as any).columnScrollers.set("todo", { reorderItems: jest.fn() });

		expect(
			(view as any).canFastPatchManualOrderDrop(
				{ draggedPaths: ["tasks/c.md"] },
				{ taskPath: "tasks/a.md", above: false },
				["tasks/c.md"],
				"todo",
				null
			)
			).toBe(true);
	});

	it("only allows single-card cross-column drops to use the local patch path", () => {
		const view = makeView();

		expect((view as any).canFastPatchCrossScopeDrop({}, ["tasks/a.md"])).toBe(true);
		expect(
			(view as any).canFastPatchCrossScopeDrop(
				{ draggedPaths: ["tasks/a.md", "tasks/b.md"] },
				["tasks/a.md", "tasks/b.md"]
			)
		).toBe(false);
	});

	it("uses the virtual scroller reorder API during the fast path", () => {
		const view = makeView();
		const taskA = createTask("tasks/a.md", "old-a");
		const taskB = createTask("tasks/b.md", "old-b");
		const taskC = createTask("tasks/c.md", "old-c");
		const reorderItems = jest.fn().mockReturnValue(true);
		const getItems = jest.fn().mockReturnValue([taskA, taskB, taskC]);
		const invalidateItems = jest.fn();
		const plan: SortOrderPlan = {
			sortOrder: "tnmzzzzzzzzz",
			additionalWrites: [{ path: "tasks/a.md", sortOrder: "tnaaaaaaaaaa" }],
			reason: "rebalance",
		};

		(view as any).taskInfoCache.set(taskA.path, taskA);
		(view as any).taskInfoCache.set(taskB.path, taskB);
		(view as any).taskInfoCache.set(taskC.path, taskC);
		(view as any).sortScopeTaskPaths.set("todo", [
			"tasks/a.md",
			"tasks/b.md",
			"tasks/c.md",
		]);
		(view as any).columnScrollers.set("todo", {
			getItems,
			invalidateItems,
			reorderItems,
		});
		(view as any).setCurrentVisibleTaskPaths([taskA, taskB, taskC]);

		const result = (view as any).applyOptimisticSortOrderResult(
			"tasks/c.md",
			"tasks/a.md",
			false,
			"todo",
			null,
			plan
		);

		expect(result).toBe(true);
		expect(reorderItems).toHaveBeenCalledWith({
			movedKeys: ["tasks/c.md"],
			targetKey: "tasks/a.md",
			position: "after",
		});
		expect(invalidateItems).toHaveBeenCalledWith(["tasks/c.md", "tasks/a.md"]);
		expect(taskA.sortOrder).toBe("tnaaaaaaaaaa");
		expect(taskC.sortOrder).toBe("tnmzzzzzzzzz");
	});

	it("patches cross-column drops through virtual scrollers after a successful write", () => {
		const view = makeView();
		const taskA = createTask("tasks/a.md", "old-a");
		const taskB = createTask("tasks/b.md", "old-b");
		const taskC = createTask("tasks/c.md", "old-c");
		const updatedTaskC = { ...taskC, status: "done" };
		const sourceScroller = {
			canRemoveItems: jest.fn().mockReturnValue(true),
			getItems: jest.fn().mockReturnValue([taskA]),
			invalidateItems: jest.fn(),
			removeItems: jest.fn().mockReturnValue(true),
		};
		const targetScroller = {
			canInsertItems: jest.fn().mockReturnValue(true),
			getItems: jest.fn().mockReturnValue([taskB, updatedTaskC]),
			insertItems: jest.fn().mockReturnValue(true),
			invalidateItems: jest.fn(),
		};
		const plan: SortOrderPlan = {
			sortOrder: "tnmzzzzzzzzz",
			additionalWrites: [{ path: "tasks/b.md", sortOrder: "tnaaaaaaaaaa" }],
			reason: "rebalance",
		};

		(view as any).taskInfoCache.set(taskA.path, taskA);
		(view as any).taskInfoCache.set(taskB.path, taskB);
		(view as any).taskInfoCache.set(taskC.path, taskC);
		(view as any).sortScopeTaskPaths.set("todo", ["tasks/a.md", "tasks/c.md"]);
		(view as any).sortScopeTaskPaths.set("done", ["tasks/b.md"]);
		(view as any).setCurrentVisibleTaskPaths([taskA, taskC, taskB]);
		(view as any).columnScrollers.set("todo", sourceScroller);
		(view as any).columnScrollers.set("done", targetScroller);

		const result = (view as any).applySuccessfulKanbanDropLocally({
			path: "tasks/c.md",
			dropPlan: createStatusDropPlan("tasks/c.md", "todo", "done"),
			dropTarget: { taskPath: "tasks/b.md", above: false },
			sortOrderPlan: plan,
			updatedTask: updatedTaskC,
			optimisticReorderApplied: false,
		});

		expect(result).toBe(true);
		expect(sourceScroller.removeItems).toHaveBeenCalledWith(["tasks/c.md"]);
		expect(targetScroller.insertItems).toHaveBeenCalledWith({
			items: [
				expect.objectContaining({
					path: "tasks/c.md",
					status: "done",
					sortOrder: "tnmzzzzzzzzz",
				}),
			],
			targetKey: "tasks/b.md",
			position: "after",
		});
		expect((view as any).sortScopeTaskPaths.get("todo")).toEqual(["tasks/a.md"]);
		expect((view as any).sortScopeTaskPaths.get("done")).toEqual([
			"tasks/b.md",
			"tasks/c.md",
		]);
		expect((view as any).getCurrentVisibleTaskPathOrder()).toEqual([
			"tasks/a.md",
			"tasks/b.md",
			"tasks/c.md",
		]);
		expect((view as any).taskInfoCache.get("tasks/c.md").status).toBe("done");
		expect((view as any).taskInfoCache.get("tasks/b.md").sortOrder).toBe("tnaaaaaaaaaa");
	});

	it("falls back when a cross-column virtual scroller patch is not safe", () => {
		const view = makeView();
		const taskA = createTask("tasks/a.md", "old-a");
		const taskC = createTask("tasks/c.md", "old-c");
		const sourceScroller = {
			canRemoveItems: jest.fn().mockReturnValue(false),
		};

		(view as any).taskInfoCache.set(taskA.path, taskA);
		(view as any).taskInfoCache.set(taskC.path, taskC);
		(view as any).sortScopeTaskPaths.set("todo", ["tasks/a.md", "tasks/c.md"]);
		(view as any).sortScopeTaskPaths.set("done", []);
		(view as any).setCurrentVisibleTaskPaths([taskA, taskC]);
		(view as any).columnScrollers.set("todo", sourceScroller);

		const result = (view as any).applySuccessfulKanbanDropLocally({
			path: "tasks/c.md",
			dropPlan: createStatusDropPlan("tasks/c.md", "todo", "done"),
			sortOrderPlan: null,
			updatedTask: { ...taskC, status: "done" },
			optimisticReorderApplied: false,
		});

		expect(result).toBe(false);
		expect((view as any).sortScopeTaskPaths.get("todo")).toEqual([
			"tasks/a.md",
			"tasks/c.md",
		]);
		expect((view as any).taskInfoCache.get("tasks/c.md").status).toBe("todo");
	});

	it("suppresses immediate metadata echo refreshes after finishFastPostDrop", () => {
		jest.useFakeTimers();
		const view = makeView() as any;
		try {
			view.rootElement = document.createElement("div");
			view.boardEl = document.createElement("div");
			view.render = jest.fn().mockResolvedValue(undefined);

			view.debouncedRefresh();
			expect(view.updateDebounceTimer).not.toBeNull();

			view.finishFastPostDrop();
			expect(view.updateDebounceTimer).toBeNull();
			expect(view.suppressRenderUntil).toBeGreaterThan(Date.now());

			view.onDataUpdated();
			view.debouncedRefresh();
			jest.advanceTimersByTime(150);
			expect(view.render).not.toHaveBeenCalled();

			jest.advanceTimersByTime(500);
			view.onDataUpdated();
			expect(view.render).toHaveBeenCalledTimes(1);
		} finally {
			view.unload?.();
			jest.useRealTimers();
		}
	});
});

describe("KanbanView pending moved recurring occurrence (#2396)", () => {
	const utcDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
	// An exhausted, completed occurrence that was moved from 12 Oct to 19 Oct.
	const completedMoved = (): TaskInfo => ({
		...createTask("tasks/moved.md", "a"),
		recurrence: "DTSTART:20261012;FREQ=DAILY;COUNT=1",
		scheduled: "2026-10-19",
		recurrence_original_date: "2026-10-12",
		complete_instances: ["2026-10-12"],
		skipped_instances: [],
	});
	const plugin = {
		settings: { showCompletedTaskStrikethrough: true, subtaskChevronPosition: "right" },
		statusManager: {
			getCompletedStatuses: jest.fn(() => ["done"]),
			isCompletedStatus: jest.fn((status: string) => status === "done"),
		},
		getActiveTimeSession: jest.fn(() => null),
		app: { metadataCache: { getCache: jest.fn(() => null) } },
	} as any;

	it("targets the pending original for default actions", () => {
		const view = makeView() as any;

		expect(view.getTaskActionDate(completedMoved())).toEqual(utcDay("2026-10-12"));
		expect(view.getTaskActionDate({ ...completedMoved(), recurrence_original_date: undefined })).toEqual(
			utcDay("2026-10-19")
		);
	});

	it("opts board cards into the pending occurrence so an exhausted completed card renders checked", () => {
		const view = makeView() as any;
		view.getVisiblePropertyLabels = jest.fn(() => ({}));

		const options = view.getCardOptions();
		expect(options.usePendingOccurrenceIdentity).toBe(true);

		// The board passes today's date as the generic target; the opt-in overrides it.
		const state = buildTaskCardRenderState(completedMoved(), plugin, {
			...options,
			targetDate: utcDay("2026-10-19"),
		});
		expect(state.targetDate).toEqual(utcDay("2026-10-12"));
		expect(state.isCompleted).toBe(true);

		// Without the opt-in an explicit projected date stays a distinct occurrence.
		expect(
			buildTaskCardRenderState(completedMoved(), plugin, { targetDate: utcDay("2026-10-19") })
				.isCompleted
		).toBe(false);
	});
});

import { KanbanView } from "../../../src/bases/KanbanView";
import * as helpers from "../../../src/bases/helpers";
import { PriorityManager } from "../../../src/services/PriorityManager";
import { StatusManager } from "../../../src/services/StatusManager";
import type { StatusConfig, TaskInfo } from "../../../src/types";

const STATUS_VALUES = ["open", "in-progress", "review", "done"];

function makeStatuses(): StatusConfig[] {
	return STATUS_VALUES.map((value, order) => ({
		id: value,
		value,
		label: value,
		color: "#7c3aed",
		icon: "lucide-circle",
		isCompleted: value === "done",
		order,
		autoArchive: false,
		autoArchiveDelay: 5,
	}));
}

function makePlugin() {
	const statuses = makeStatuses();
	return {
		app: {
			metadataCache: {
				getFirstLinkpathDest: () => null,
				getFileCache: () => undefined,
			},
			vault: {
				getAbstractFileByPath: () => null,
			},
			workspace: {
				getLeaf: () => ({ openFile: jest.fn() }),
				openLinkText: jest.fn(),
			},
		},
		fieldMapper: {
			toUserField: (field: string) => field,
			isRecognizedProperty: () => true,
			getMapping: () => ({ sortOrder: "sort_order" }),
		},
		statusManager: new StatusManager(statuses, "open"),
		priorityManager: new PriorityManager([]),
		cacheManager: {
			getCachedTaskInfoSync: () => undefined,
		},
		projectSubtasksService: {
			isTaskUsedAsProjectSync: () => false,
		},
		getActiveTimeSession: () => null,
		i18n: {
			translate: (descriptor: { message: string }, variables?: Record<string, string>) =>
				descriptor.message.replace("{column}", variables?.column ?? "column"),
		},
		settings: {
			customStatuses: statuses,
			fieldMapping: {
				sortOrder: "sort_order",
			},
		},
	};
}

function makeTask(path: string, status: string, priority = "normal"): TaskInfo {
	return {
		path,
		title: path,
		status,
		priority,
		archived: false,
	};
}

function makeBoard(clientWidth: number): HTMLDivElement {
	const board = document.createElement("div");
	Object.defineProperty(board, "clientWidth", {
		configurable: true,
		value: clientWidth,
	});
	return board;
}

function makeView(store: Record<string, unknown>, clientWidth = 1000) {
	const view = new KanbanView({}, document.createElement("div"), makePlugin() as any);
	const internals = view as any;
	const board = makeBoard(clientWidth);
	internals.rootElement = board;
	internals.boardEl = board;
	internals.config = {
		get: jest.fn((key: string) => store[key]),
		set: jest.fn((key: string, value: unknown) => {
			store[key] = value;
		}),
		getOrder: jest.fn(() => ["note.status", "note.priority"]),
		getSort: jest.fn(() => []),
		getDisplayName: jest.fn(() => undefined),
	};
	internals.getGroupByPropertyId = () => "note.status";
	internals.getVisibleProperties = () => [];
	internals.createNormalColumn = jest.fn();
	internals.setupColumnHeaderDragHandlers = jest.fn();
	internals.setupColumnDragDrop = jest.fn();
	internals.setupSwimLaneCellDragDrop = jest.fn();
	internals.setupSwimLaneLabelDragHandlers = jest.fn();
	internals.renderEmptyCellHint = jest.fn();
	internals.createAddTaskButton = jest.fn();
	internals.readViewOptions();
	return { view, internals, board };
}

function makeGroups(): Map<string, TaskInfo[]> {
	return new Map(
		STATUS_VALUES.map((status) => [status, [makeTask(`tasks/${status}.md`, status)]])
	);
}

describe("Issue #2754: Kanban column width respects slider and .base configuration", () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("updates flat column widths across the slider range on desktop even when columns overflow the pane", async () => {
		const store: Record<string, unknown> = { columnWidth: 280 };
		// 4 open columns in a 1000px board: available/openCount is ~240px (< 280px and < 320px).
		const { internals, board } = makeView(store, 1000);
		const groups = makeGroups();

		for (const width of [280, 200, 320, 440, 500, 240]) {
			store.columnWidth = width;
			internals.readViewOptions();
			board.empty();
			await internals.renderFlat(groups, groups);
			internals.updateBoardLayout();

			expect(board.style.getPropertyValue("--kanban-column-width")).toBe(`${width}px`);
			const columns = Array.from(board.querySelectorAll<HTMLElement>(".kanban-view__column"));
			expect(columns).toHaveLength(4);
			for (const column of columns) {
				expect(column.style.width).toBe(`var(--kanban-column-width, ${width}px)`);
			}
		}
	});

	it("updates swimlane column widths and preserves collapsed column rails", async () => {
		const store: Record<string, unknown> = {
			columnWidth: 280,
			swimLane: "note.priority",
		};
		const { internals, board } = makeView(store, 1000);
		const swimLanes = new Map<string, Map<string, TaskInfo[]>>([
			[
				"normal",
				new Map([
					["open", [makeTask("tasks/open.md", "open")]],
					["in-progress", [makeTask("tasks/in-progress.md", "in-progress")]],
					["review", []],
					["done", [makeTask("tasks/done.md", "done")]],
				]),
			],
		]);

		for (const width of [280, 220, 420]) {
			store.columnWidth = width;
			internals.readViewOptions();
			board.empty();
			await internals.renderSwimLaneTable(swimLanes, STATUS_VALUES, new Map(), "status");
			internals.updateBoardLayout();

			expect(board.style.getPropertyValue("--kanban-column-width")).toBe(`${width}px`);
			const rows = Array.from(board.querySelectorAll<HTMLElement>(".kanban-view__swimlane-row"));
			expect(rows).toHaveLength(2);
			for (const row of rows) {
				expect(row.style.gridTemplateColumns).toBe(
					`var(--kanban-swimlane-label-width, 96px) var(--kanban-column-width, ${width}px) var(--kanban-column-width, ${width}px) var(--tn-kanban-collapsed-column-width, 48px) var(--kanban-column-width, ${width}px)`
				);
			}
		}
	});

	it("re-renders with the updated columnWidth when config changes without task data changes", async () => {
		const store: Record<string, unknown> = { columnWidth: 280 };
		const { view, internals, board } = makeView(store, 1000);
		const tasks = STATUS_VALUES.map((status) => makeTask(`tasks/${status}.md`, status));
		internals.data = { data: [] };
		internals.dataAdapter.extractDataItems = jest.fn(() =>
			tasks.map((task) => ({ path: task.path, properties: { status: task.status }, basesData: {} }))
		);
		internals.dataAdapter.getComputedProperty = jest.fn(() => null);
		internals.setupSearch = jest.fn();
		internals.applySearchFilter = (items: TaskInfo[]) => items;
		internals.groupTasks = jest.fn(() => makeGroups());
		internals.updateColumnNavigator = jest.fn();
		jest.spyOn(helpers, "identifyTaskNotesFromBasesData").mockResolvedValue(tasks);

		await view.render();
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("280px");

		store.columnWidth = 400;
		await view.render();
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("400px");

		store.columnWidth = 220;
		await view.render();
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("220px");
	});

	it("clamps oversized widths on narrow panes while still honoring smaller widths and unmeasured boards", async () => {
		const store: Record<string, unknown> = { columnWidth: 440 };
		const { internals, board } = makeView(store, 360);
		const groups = makeGroups();

		await internals.renderFlat(groups, groups);
		internals.updateBoardLayout();
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("344px");

		store.columnWidth = 220;
		internals.readViewOptions();
		internals.updateBoardLayout();
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("220px");

		// Narrow swimlane pane also accounts for the 72px compact swimlane label.
		board.classList.add("kanban-view__board--swimlanes");
		store.columnWidth = 400;
		internals.readViewOptions();
		internals.updateBoardLayout();
		expect(board.style.getPropertyValue("--kanban-swimlane-label-width")).toBe("72px");
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("272px");

		// Detached / hidden boards with clientWidth === 0 keep configured width instead of collapsing to 0px.
		board.classList.remove("kanban-view__board--swimlanes");
		Object.defineProperty(board, "clientWidth", { configurable: true, value: 0 });
		store.columnWidth = 360;
		internals.readViewOptions();
		internals.updateBoardLayout();
		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("360px");
	});
});

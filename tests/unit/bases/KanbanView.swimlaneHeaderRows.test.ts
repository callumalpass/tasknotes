import { Platform } from "obsidian";
import { KanbanView } from "../../../src/bases/KanbanView";
import { StatusManager } from "../../../src/services/StatusManager";
import type { StatusConfig, TaskInfo } from "../../../src/types";

const STATUSES: StatusConfig[] = ["open", "done"].map((value, order) => ({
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

function makeTask(path: string, status: string): TaskInfo {
	return { path, title: path, status, priority: "normal", archived: false } as TaskInfo;
}

async function openBoard({ boardWidth = 1200, columnWidth = 280, realDropHandlers = false, realAddButtons = false } = {}) {
	const plugin = {
		app: {
			metadataCache: { getFirstLinkpathDest: () => null, getFileCache: () => undefined },
			vault: { getAbstractFileByPath: () => null },
			workspace: { getLeaf: () => ({ openFile: jest.fn() }), openLinkText: jest.fn() },
		},
		fieldMapper: {
			toUserField: (field: string) => field,
			isRecognizedProperty: (field: string) => field === "status",
			getMapping: () => ({ sortOrder: "sort_order" }),
		},
		statusManager: new StatusManager(STATUSES, "open"),
		priorityManager: {
			getAllPriorities: () => [],
			getPriorityConfig: () => undefined,
			normalizePriorityValue: (value: string) => value,
		},
		cacheManager: { getCachedTaskInfoSync: () => undefined },
		projectSubtasksService: { isTaskUsedAsProjectSync: () => false },
		getActiveTimeSession: () => null,
		i18n: { translate: (descriptor: { message: string }) => descriptor.message },
		settings: { customStatuses: STATUSES, userFields: [{ key: "day", type: "text" }], fieldMapping: { sortOrder: "sort_order" } },
	};
	const view = new KanbanView({}, document.createElement("div"), plugin as any);
	const internals = view as any;
	const config: Record<string, unknown> = { columnWidth, swimLane: "note.day" };
	internals.config = {
		get: jest.fn((key: string) => config[key]),
		set: jest.fn(),
		getOrder: jest.fn(() => []),
		getDisplayName: jest.fn(() => undefined),
	};
	internals.readViewOptions();

	const board = document.createElement("div");
	Object.defineProperty(board, "clientWidth", { value: boardWidth });
	document.body.append(board);
	internals.boardEl = board;
	internals.getGroupByPropertyId = () => "note.status";
	internals.getVisibleProperties = () => [];
	internals.setupColumnHeaderDragHandlers = jest.fn();
	internals.startStructureDrag = jest.fn();
	internals.endStructureDrag = jest.fn();
	if (!realDropHandlers) internals.setupSwimLaneCellDragDrop = jest.fn();
	internals.renderEmptyCellHint = jest.fn();
	if (!realAddButtons) internals.createAddTaskButton = jest.fn();
	await internals.renderSwimLaneTable(
		new Map([
			[
				"Waiting on the quarterly release review",
				new Map([
					["open", [makeTask("a.md", "open"), makeTask("b.md", "open")]],
					["done", [makeTask("c.md", "done")]],
				]),
			],
			["Later", new Map([["open", []], ["done", []]])],
		]),
		["open", "done"],
		new Map(),
		"status"
	);
	internals.updateBoardLayout();

	return {
		board,
		internals,
		header: () => board.querySelector<HTMLElement>(".kanban-view__swimlane-row--header")!,
		lanes: () => Array.from(board.querySelectorAll<HTMLElement>(".kanban-view__swimlane-row:not(.kanban-view__swimlane-row--header)")),
		bar: (lane: string) =>
			board.querySelector<HTMLElement>(`.kanban-view__swimlane-label[data-swimlane-key="${lane}"]`)!,
	};
}

const elementFromPoint = document.elementFromPoint;

afterEach(() => {
	document.body.empty();
	document.elementFromPoint = elementFromPoint;
});

describe("Kanban swimlane names in a bar above each lane", () => {
	it("starts the column headers at the left edge, with no corner cell for a label column", async () => {
		const { header } = await openBoard();

		expect(header().firstElementChild?.classList.contains("kanban-view__column-header-cell")).toBe(true);
		expect(header().querySelector(".kanban-view__swimlane-label")).toBeNull();
	});

	it("lays out every lane with the status columns only", async () => {
		const { lanes } = await openBoard({ columnWidth: 300 });

		expect(lanes()).toHaveLength(2);
		for (const lane of lanes()) {
			expect(lane.style.gridTemplateColumns).toBe(
				"var(--kanban-column-width, 300px) var(--kanban-column-width, 300px)"
			);
		}
	});

	it("puts the lane name ahead of the lane's cards", async () => {
		const { lanes } = await openBoard();

		const [first] = lanes();
		expect(first.firstElementChild?.classList.contains("kanban-view__swimlane-label")).toBe(true);
		expect(first.querySelectorAll(":scope > .kanban-view__swimlane-column")).toHaveLength(2);
	});

	it("should show a task total for each lane, including empty lanes", async () => {
		const { bar } = await openBoard();

		const count = () => bar("Waiting on the quarterly release review").querySelector(".kanban-view__swimlane-count")?.textContent;
		expect(count()).toBe("3 tasks");
		expect(bar("Later").querySelector(".kanban-view__swimlane-count")?.textContent).toBe("0 tasks");
	});

	it("should use the singular when a lane gains its first task", async () => {
		const { bar, internals } = await openBoard();

		internals.sortScopeTaskPaths.set(internals.getSortScopeKey("open", "Later"), ["moved.md"]);
		internals.updateSwimLaneCountDisplay("Later");

		expect(bar("Later").querySelector(".kanban-view__swimlane-count")?.textContent).toBe("1 task");
	});

	it("takes drops on each column of a lane's bar into that column and lane", async () => {
		const { bar, internals } = await openBoard({ realDropHandlers: true });
		internals.handleTaskDrop = jest.fn();
		internals.performOptimisticReorder = jest.fn(() => false);
		const slots = Array.from(bar("Later").querySelectorAll<HTMLElement>(".kanban-view__swimlane-label-slot"));

		for (const slot of slots) {
			internals.draggedTaskPath = "a.md";
			slot.dispatchEvent(new Event("drop", { bubbles: true }));
			await Promise.resolve();
		}

		expect(slots.map(slot => slot.style.gridColumn)).toEqual(["1", "2"]);
		expect(internals.handleTaskDrop.mock.calls.map(([path, column, lane]: string[]) => [path, column, lane])).toEqual([
			["a.md", "open", "Later"],
			["a.md", "done", "Later"],
		]);
	});

	it("should forget the last hovered card when dropping on its own column's header", async () => {
		const { bar, internals } = await openBoard({ realDropHandlers: true });
		const lane = "Waiting on the quarterly release review";
		internals.handleTaskDrop = jest.fn();
		internals.performOptimisticReorder = jest.fn(() => false);
		internals.draggedTaskPath = "a.md";
		internals.draggedFromColumn = "open";
		internals.draggedFromSwimlane = lane;
		internals.dropTargetPath = "b.md";
		bar(lane).querySelector('[data-bar-column="open"]')!.dispatchEvent(new Event("drop", { bubbles: true }));

		expect(internals.handleTaskDrop.mock.calls[0].slice(0, 4)).toEqual(["a.md", "open", lane, undefined]);
	});

	it("should target the column and lane under a dragged card on touch", async () => {
		const wasMobile = Platform.isMobile;
		Platform.isMobile = true;
		try {
			const { board, bar, internals } = await openBoard();
			const card = board.querySelector<HTMLElement>(".kanban-view__card-wrapper")!;
			document.elementFromPoint = () => bar("Later").querySelector('[data-bar-column="done"]');
			internals.handleTaskDrop = jest.fn();
			jest.useFakeTimers();
			const touch = { clientX: 20, clientY: 40 } as Touch;
			card.dispatchEvent(new TouchEvent("touchstart", { touches: [touch] }));
			jest.advanceTimersByTime(internals.LONG_PRESS_DELAY);
			expect(board.classList.contains("kanban-view__board--task-dragging")).toBe(true);
			card.dispatchEvent(new TouchEvent("touchend", { changedTouches: [touch] }));
			await jest.advanceTimersByTimeAsync(0);
			expect(internals.handleTaskDrop.mock.calls[0].slice(0, 3)).toEqual(["a.md", "done", "Later"]);
			expect(board.classList.contains("kanban-view__board--task-dragging")).toBe(false);
		} finally {
			jest.useRealTimers();
			Platform.isMobile = wasMobile;
		}
	});

	it("should pin the bar below the measured headers and fit the visible board", async () => {
		const { board, header, internals } = await openBoard({ boardWidth: 600 });
		board.style.padding = "0 8px";
		Object.defineProperty(header(), "offsetHeight", { value: 43 });
		internals.updateBoardLayout();

		expect(board.style.getPropertyValue("--kanban-swimlane-header-height")).toBe("43px");
		expect(board.style.getPropertyValue("--kanban-swimlane-board-width")).toBe("584px");
	});

	it("gives narrow boards the whole width for a task column", async () => {
		const { board } = await openBoard({ boardWidth: 360, columnWidth: 400 });

		expect(board.style.getPropertyValue("--kanban-column-width")).toBe("344px");
	});
});

describe("Kanban swimlane add buttons in the name bar", () => {
	it("offers each lane's add buttons in its bar, one per column, instead of at the foot of its cells", async () => {
		const { board, bar } = await openBoard({ realAddButtons: true });

		const barButtons = (lane: string) =>
			Array.from(bar(lane).querySelectorAll<HTMLElement>(".kanban-view__swimlane-label-slot")).map(slot => [
				slot.dataset.barColumn,
				slot.querySelectorAll(".kanban-view__add-task-button").length,
			]);
		expect(barButtons("Waiting on the quarterly release review")).toEqual([["open", 1], ["done", 1]]);
		expect(barButtons("Later")).toEqual([["open", 1], ["done", 1]]);
		expect(board.querySelectorAll(".kanban-view__swimlane-column .kanban-view__add-task-button")).toHaveLength(0);
	});

	it("opens a new task for the button's own column and swimlane", async () => {
		const { bar, internals } = await openBoard({ realAddButtons: true });
		internals.createFileForView = jest.fn();

		bar("Later").querySelector<HTMLButtonElement>('[data-bar-column="done"] .kanban-view__add-task-button')!.click();

		const defaults = {};
		internals.createFileForView.mock.calls[0][1](defaults);
		expect(defaults).toEqual({ status: "done", day: "Later" });
	});

	it("marks a collapsed column's stretch of every bar as collapsed", async () => {
		const { header, bar, internals } = await openBoard();

		header().querySelector('[data-column-key="done"]')!.classList.add("kanban-view__column--collapsed");
		internals.updateBoardLayout();

		const collapsedSlots = (lane: string) =>
			Array.from(bar(lane).querySelectorAll<HTMLElement>(".kanban-view__swimlane-label-slot"))
				.filter(slot => slot.classList.contains("kanban-view__column--collapsed"))
				.map(slot => slot.dataset.barColumn);
		expect(collapsedSlots("Waiting on the quarterly release review")).toEqual(["done"]);
		expect(collapsedSlots("Later")).toEqual(["done"]);
	});
});

describe("Opening a swimlane from its heading", () => {
	async function collapsedLane() {
		const { bar } = await openBoard();
		const label = bar("Later");
		const name = label.querySelector<HTMLElement>(".kanban-view__swimlane-title")!;
		const expanded = () => label.querySelector("button")!.getAttribute("aria-expanded");
		return { label, name, expanded };
	}

	it("should expand the lane from its name", async () => {
		const { name, expanded } = await collapsedLane();
		name.click();
		expect(expanded()).toBe("true");
	});

	it("should open links in the name without opening the lane", async () => {
		const { name, expanded } = await collapsedLane();
		const link = name.createEl("a", { href: "#note", text: "Note" });
		const open = jest.fn((event: Event) => event.preventDefault());
		link.addEventListener("click", open);
		link.click();
		expect(open).toHaveBeenCalledTimes(1);
		expect(expanded()).toBe("false");
	});

	it("should leave the lane closed when clicking below its name", async () => {
		const { label, expanded } = await collapsedLane();
		label.querySelector<HTMLElement>(".kanban-view__swimlane-label-slot")!.click();
		expect(expanded()).toBe("false");
	});

	it("should keep the lane closed after dragging the grip", async () => {
		const { label, expanded } = await collapsedLane();
		const grip = label.querySelector<HTMLElement>(".kanban-view__swimlane-drag-handle")!;
		const start = new Event("dragstart", { bubbles: true });
		Object.defineProperty(start, "dataTransfer", { value: { setData: jest.fn() } });
		label.dispatchEvent(start);
		label.dispatchEvent(new Event("dragend", { bubbles: true }));
		grip.click();
		expect(expanded()).toBe("false");
		label.querySelector("button")!.click();
		expect(expanded()).toBe("true");
	});
});

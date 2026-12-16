import { KanbanView } from "../../../src/bases/KanbanView";

function makeView() {
	return new KanbanView({}, document.createElement("div"), {
		app: {},
		fieldMapper: { toUserField: (field: string) => field, isRecognizedProperty: () => true },
		priorityManager: { getAllPriorities: () => [] },
		settings: { customStatuses: [], fieldMapping: { sortOrder: "manual_order" } },
		i18n: { translate: (descriptor: { message: string }) => descriptor.message },
	} as any) as any;
}

function startNativeDrag(view: ReturnType<typeof makeView>) {
	jest.useFakeTimers();
	const board = document.createElement("div");
	view.boardEl = board;
	view.draggedTaskPath = "tasks/source.md";
	const autoScroll = jest.spyOn(view, "handleAutoScroll").mockImplementation(() => {});
	view.registerBoardListeners();
	return { board, autoScroll };
}

function dispatchDrag(target: HTMLElement, type: string, clientY = 120) {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY });
	const dataTransfer = { dropEffect: "copy" };
	Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
	target.dispatchEvent(event);
	return { event, dataTransfer };
}

describe("Kanban drag feedback", () => {
	afterEach(() => {
		jest.restoreAllMocks();
		jest.useRealTimers();
		document.body.empty();
	});
	it("restores both board axes synchronously without snapping the column navigator", () => {
		const view = makeView();
		view.rootElement = document.body.createDiv();
		view.boardEl = view.rootElement.createDiv();
		view.boardEl.scrollLeft = 2164;
		view.boardEl.scrollTop = 76;
		const saved = view.getEphemeralState();
		view.boardEl.scrollLeft = 0;
		view.boardEl.scrollTop = 0;
		view.setEphemeralState(saved);
		expect(view.boardEl.scrollLeft).toBe(2164);
		expect(view.boardEl.scrollTop).toBe(76);
	});

	it("restores each cell's own scroll position when names contain colons", () => {
		const view = makeView();
		view.rootElement = document.createElement("div");
		view.boardEl = view.rootElement.createDiv();
		function cell(lane: string, column: string) {
			return view.boardEl.createDiv({
				cls: "kanban-view__swimlane-column",
				attr: { "data-column": column, "data-swimlane": lane },
			}).createDiv({ cls: "kanban-view__tasks-container" });
		}
		const first = cell("A", "B::C");
		const second = cell("A:B:", "C");
		first.scrollTop = 60;
		second.scrollTop = 125;
		const saved = view.getEphemeralState();
		first.scrollTop = second.scrollTop = 0;
		view.setEphemeralState(saved);
		expect([first.scrollTop, second.scrollTop]).toEqual([60, 125]);
	});

	it("anchors swimlane vertical scroll to the visible lane row when earlier rows change height", () => {
		const view = makeView();
		view.rootElement = document.body.createDiv();
		const board = view.rootElement.createDiv({
			cls: "kanban-view__board kanban-view__board--swimlanes",
		});
		view.boardEl = board;

		const buildSwimlaneBoard = (firstRowHeight: number, targetRowTopDoc: number) => {
			board.empty();
			const header = board.createDiv({
				cls: "kanban-view__swimlane-row kanban-view__swimlane-row--header",
			});
			const rowA = board.createDiv({ cls: "kanban-view__swimlane-row" });
			rowA.createDiv({
				cls: "kanban-view__swimlane-label",
				attr: { "data-swimlane-key": "Work" },
			});
			const rowB = board.createDiv({ cls: "kanban-view__swimlane-row" });
			rowB.createDiv({
				cls: "kanban-view__swimlane-label",
				attr: { "data-swimlane-key": "Books" },
			});

			jest.spyOn(board, "getBoundingClientRect").mockReturnValue({
				top: 100,
				bottom: 700,
				height: 600,
			} as DOMRect);
			jest.spyOn(header, "getBoundingClientRect").mockReturnValue({
				top: 100,
				bottom: 140,
				height: 40,
			} as DOMRect);
			jest.spyOn(rowA, "getBoundingClientRect").mockImplementation(() => ({
				top: 140 - board.scrollTop,
				bottom: 140 + firstRowHeight - board.scrollTop,
				height: firstRowHeight,
			} as DOMRect));
			jest.spyOn(rowB, "getBoundingClientRect").mockImplementation(() => ({
				top: targetRowTopDoc - board.scrollTop,
				bottom: targetRowTopDoc + 300 - board.scrollTop,
				height: 300,
			} as DOMRect));
		};

		buildSwimlaneBoard(500, 640);
		board.scrollTop = 520;
		const saved = view.getEphemeralState();

		buildSwimlaneBoard(380, 520);
		board.scrollTop = 0;
		view.setEphemeralState(saved);
		expect(board.scrollTop).toBe(400);
	});

	it("cancels the queued scroll restore frame when the user scrolls", () => {
		const queued: FrameRequestCallback[] = [];
		const rafSpy = jest.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
			queued.push(cb);
			return queued.length;
		});
		const cancelSpy = jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
		try {
			const view = makeView();
			view.rootElement = document.body.createDiv();
			const board = view.rootElement.createDiv({
				cls: "kanban-view__board kanban-view__board--swimlanes",
			});
			view.boardEl = board;
			board.scrollTop = 120;
			const saved = view.getEphemeralState();
			board.scrollTop = 0;

			view.setEphemeralState(saved);
			expect(board.scrollTop).toBe(120);
			expect(queued).toHaveLength(1);

			board.scrollTop = 260;
			board.dispatchEvent(new Event("wheel"));
			expect(cancelSpy).toHaveBeenCalledWith(1);
			expect(board.scrollTop).toBe(260);
		} finally {
			rafSpy.mockRestore();
			cancelSpy.mockRestore();
		}
	});

	it.each(["draggedTaskPath", "structureDragActive", "touchDragActive"])("defers direct renders during %s", async state => {
		const view = makeView();
		view.boardEl = document.createElement("div");
		view.rootElement = document.createElement("div");
		view.data = { data: [] };
		view[state] = state === "draggedTaskPath" ? "tasks/a.md" : true;
		await view.render();
		expect(view.pendingRender).toBe(true);
	});

	it("rejects formula targets before accepting a native drop", () => {
		const view = makeView();
		const { board, autoScroll } = startNativeDrag(view);
		const column = board.createDiv("kanban-view__column");
		jest.spyOn(view, "getGroupByPropertyId").mockReturnValue("formula.status");
		const preview = jest.spyOn(view.dragPreview, "setInvalid");
		const onDragOver = jest.fn();
		const onDrop = jest.fn();
		column.addEventListener("dragover", onDragOver);
		column.addEventListener("drop", onDrop);
		const { event, dataTransfer } = dispatchDrag(column, "dragover");
		expect(event.defaultPrevented).toBe(true);
		expect(dataTransfer.dropEffect).toBe("none");
		expect(onDragOver).not.toHaveBeenCalled();
		expect(autoScroll).not.toHaveBeenCalled();
		expect(preview).not.toHaveBeenCalled();

		jest.advanceTimersByTime(16);
		expect(board.classList.contains("kanban-view__board--invalid-drop")).toBe(true);
		expect(preview).toHaveBeenCalledWith(expect.stringContaining("Formula values are computed"));

		dispatchDrag(column, "dragover");
		expect(dispatchDrag(column, "drop").event.defaultPrevented).toBe(true);
		expect(onDrop).not.toHaveBeenCalled();
		jest.advanceTimersByTime(16);
		expect(autoScroll).toHaveBeenCalledTimes(1);
		view.unload();
	});

	it("clears stale target and insertion feedback on leaving a cell", () => {
		const view = makeView();
		const { board } = startNativeDrag(view);
		const preview = jest.spyOn(view.dragPreview, "setInvalid");
		const column = board.createDiv("kanban-view__column");
		const cards = column.createDiv("kanban-view__cards");
		jest.spyOn(view, "getGroupByPropertyId").mockReturnValue("note.status");
		jest.spyOn(view.dataAdapter, "getSortConfig").mockReturnValue([{ property: "manual_order" }]);
		dispatchDrag(column, "dragenter");
		jest.advanceTimersByTime(16);
		expect(column.classList.contains("kanban-view__column--dragover")).toBe(true);
		expect(cards.classList.contains("kanban-view__cards--drop-marker-end")).toBe(true);

		const { event, dataTransfer } = dispatchDrag(board, "dragover");
		expect(event.defaultPrevented).toBe(false);
		expect(dataTransfer.dropEffect).toBe("none");
		jest.advanceTimersByTime(16);
		expect(column.classList.contains("kanban-view__column--dragover")).toBe(false);
		expect(cards.classList.contains("kanban-view__cards--drop-marker-end")).toBe(false);
		expect(view.dragContainer).toBeNull();
		expect(board.classList.contains("kanban-view__board--invalid-drop")).toBe(true);
		expect(preview).toHaveBeenCalledWith("Drop on a task row or group destination.");
		view.unload();
	});

	it.each(["kanban-view__column", "kanban-view__swimlane-column"])("updates %s feedback on nested dragenter without waiting for dragover", columnClass => {
		const view = makeView();
		const { board } = startNativeDrag(view);
		const previous = board.createDiv(columnClass);
		const destination = board.createDiv(columnClass);
		const card = destination.createDiv("kanban-view__card-wrapper");
		const content = card.createDiv("task-card__main-row");
		jest.spyOn(view, "getGroupByPropertyId").mockReturnValue("note.status");
		card.addEventListener("dragenter", event => event.stopPropagation());
		dispatchDrag(previous, "dragenter");
		jest.advanceTimersByTime(16);
		expect(previous.classList.contains(`${columnClass}--dragover`)).toBe(true);

		const { event, dataTransfer } = dispatchDrag(content, "dragenter");
		expect(event.defaultPrevented).toBe(true);
		expect(dataTransfer.dropEffect).toBe("move");
		expect(destination.classList.contains(`${columnClass}--dragover`)).toBe(false);
		jest.advanceTimersByTime(16);
		expect(previous.classList.contains(`${columnClass}--dragover`)).toBe(false);
		expect(destination.classList.contains(`${columnClass}--dragover`)).toBe(true);
		view.unload();
	});

	it("uses only the last dragover in a frame while accepting every valid event immediately", () => {
		const view = makeView();
		const { board, autoScroll } = startNativeDrag(view);
		jest.spyOn(view, "getGroupByPropertyId").mockReturnValue("note.status");
		const firstColumn = board.createDiv("kanban-view__column");
		const lastColumn = board.createDiv("kanban-view__column");
		for (let index = 0; index < 100; index++) {
			const { event, dataTransfer } = dispatchDrag(firstColumn, "dragover", index);
			expect(event.defaultPrevented).toBe(true);
			expect(dataTransfer.dropEffect).toBe("move");
		}
		expect(dispatchDrag(lastColumn, "dragover", 200).event.defaultPrevented).toBe(true);
		expect(autoScroll).not.toHaveBeenCalled();

		jest.advanceTimersByTime(16);
		expect(autoScroll).toHaveBeenCalledTimes(1);
		expect(autoScroll).toHaveBeenCalledWith(100, 200);
		expect(firstColumn.classList.contains("kanban-view__column--dragover")).toBe(false);
		expect(lastColumn.classList.contains("kanban-view__column--dragover")).toBe(true);
		view.unload();
	});

	it("touch previews never duplicate live task identities or selection rings", () => {
		const view = makeView();
		const source = document.createElement("div");
		source.className = "kanban-view__card-wrapper kanban-view__card--dragging kanban-view__touch-drag-source kanban-view__card-wrapper--selected-primary";
		source.dataset.taskPath = "tasks/a.md";
		const card = document.createElement("div");
		card.className = "task-card tn-task-focused task-card--selected";
		card.dataset.taskPath = "tasks/a.md";
		source.appendChild(card);
		view.draggedTaskPaths = ["tasks/a.md", "tasks/b.md"];
		const ghost = view.createTouchDragGhost(source, 100, 150);
		expect(ghost.dataset.dragCount).toBe("2");
		expect(ghost.querySelector("[data-task-path], .kanban-view__touch-drag-source, .tn-task-focused, .task-card--selected")).toBeNull();
		expect(ghost.getAttribute("aria-hidden")).toBe("true");
		ghost.remove();
	});

	it("does not restore a stale snapshot over scroll input received during a delayed refresh", async () => {
		jest.useFakeTimers();
		const view = makeView();
		view.rootElement = document.createElement("div");
		view.boardEl = document.createElement("div");
		let finish!: () => void;
		view.render = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
		const restore = jest.spyOn(view, "setEphemeralState");
		try {
			view.debouncedRefresh();
			jest.advanceTimersByTime(150);
			view.boardEl.scrollLeft = 90;
			finish();
			await Promise.resolve();
			expect(view.boardEl.scrollLeft).toBe(90);
			expect(restore).not.toHaveBeenCalled();
		} finally {
			view.unload();
			jest.useRealTimers();
		}
	});
});

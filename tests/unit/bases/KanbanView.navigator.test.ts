import { KanbanView } from "../../../src/bases/KanbanView";

function navigator() {
	const view = new KanbanView({}, document.createElement("div"), {
		app: {},
		fieldMapper: { toUserField: (field: string) => field, isRecognizedProperty: () => true },
		priorityManager: { getAllPriorities: () => [] },
		settings: { customStatuses: [], fieldMapping: { sortOrder: "manual_order" } },
		i18n: { translate: (descriptor: { message: string }) => descriptor.message },
	} as any) as any;
	view.boardEl = document.createElement("div");
	view.columnNav = document.createElement("div");
	Object.defineProperty(view.columnNav, "offsetWidth", { value: 360 });
	view.columnSelect = document.createElement("select");
	view.previousColumn = document.createElement("button");
	view.nextColumn = document.createElement("button");
	const columns = (keys: string[]) => {
		view.boardEl.empty();
		keys.forEach((key, index) => {
			const column = view.boardEl.createDiv({ cls: "kanban-view__column", attr: { "data-group": key } });
			column.createSpan({ cls: "kanban-view__column-title", text: key });
			column.createSpan({ cls: "kanban-view__column-count", text: key === "none" ? "0" : "2" });
			if (key !== "none") column.createDiv({ cls: "task-card" });
			column.getBoundingClientRect = () => ({ left: index * 300 - view.boardEl.scrollLeft }) as DOMRect;
		});
	};
	return { view, columns };
}

it("initially aligns the first populated column while retaining empty options", () => {
	const { view, columns } = navigator();
	columns(["none", "open", "in-progress"]);
	view.updateColumnNavigator(true);
	expect(view.columnSelect.value).toBe("open");
	expect(view.boardEl.scrollLeft).toBe(300);
	expect(Array.from(view.columnSelect.options, (option: HTMLOptionElement) => option.value)).toEqual(["none", "open", "in-progress"]);
	expect(view.previousColumn.disabled).toBe(false);
});

it("derives selection from scroll and restores the same empty group after reordering", () => {
	const { view, columns } = navigator();
	columns(["none", "open"]);
	view.updateColumnNavigator(true);
	view.boardEl.scrollLeft = 0;
	view.updateColumnNavigator();
	expect(view.activeNavigatorColumn).toBe("none");
	expect(view.previousColumn.disabled).toBe(true);
	columns(["open", "none"]);
	view.updateColumnNavigator(true);
	expect(view.columnSelect.value).toBe("none");
	expect(view.boardEl.scrollLeft).toBe(300);
	expect(view.nextColumn.disabled).toBe(true);
});

it("falls back to a populated column if the selected group is removed", () => {
	const { view, columns } = navigator();
	view.activeNavigatorColumn = "removed";
	columns(["none", "open"]);
	view.updateColumnNavigator(true);
	expect(view.columnSelect.value).toBe("open");
	expect(view.activeNavigatorColumn).toBe("open");
});

it("ignores vertical scroll and updates the navigator once per horizontal frame", () => {
	const { view, columns } = navigator();
	columns(["none", "open", "in-progress"]);
	let frameCallback: FrameRequestCallback | undefined;
	const schedule = jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
		frameCallback = callback;
		return 1;
	});
	const cancel = jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
	try {
		view.registerDomEvent = (element: HTMLElement, type: string, cb: EventListener) =>
			element.addEventListener(type, cb);
		let cleanup: () => void = () => {};
		view.register = (cb: () => void) => { cleanup = cb; };
		view.registerNavigatorScroll(view.boardEl);
		view.boardEl.scrollTop = 120;
		view.boardEl.dispatchEvent(new Event("scroll"));
		expect(schedule).not.toHaveBeenCalled();

		for (const offset of [80, 310, 590]) {
			view.boardEl.scrollLeft = offset;
			view.boardEl.dispatchEvent(new Event("scroll"));
		}
		expect(schedule).toHaveBeenCalledTimes(1);
		const layoutReads = Array.from(view.boardEl.children as HTMLCollectionOf<HTMLElement>,
			(column) => jest.spyOn(column, "getBoundingClientRect"));
		frameCallback?.(16);
		expect(view.columnSelect.value).toBe("in-progress");
		for (const read of layoutReads) expect(read).toHaveBeenCalledTimes(1);

		view.boardEl.scrollLeft = 20;
		view.boardEl.dispatchEvent(new Event("scroll"));
		cleanup();
		expect(cancel).toHaveBeenCalledWith(1);
	} finally {
		schedule.mockRestore();
		cancel.mockRestore();
	}
});

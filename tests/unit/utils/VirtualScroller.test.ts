import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { VirtualScroller } from "../../../src/utils/VirtualScroller";

type TestItem = {
	id: string;
	label: string;
};

function createTestScroller(items: TestItem[]) {
	const container = document.createElement("div");
	container.style.overflowY = "auto";

	const renderItem = jest.fn((item: TestItem, index: number) => {
		const element = document.createElement("div");
		element.dataset.key = item.id;
		element.textContent = `${item.label}:${index}`;
		return element;
	});

	const scroller = new VirtualScroller<TestItem>({
		container,
		items,
		itemHeight: 20,
		overscan: 0,
		renderItem,
		getItemKey: (item) => item.id,
	});

	return { container, renderItem, scroller };
}

function createTestScrollerWithContainer(container: HTMLElement, items: TestItem[]) {
	const renderItem = jest.fn((item: TestItem, index: number) => {
		const element = document.createElement("div");
		element.dataset.key = item.id;
		element.textContent = `${item.label}:${index}`;
		return element;
	});

	const scroller = new VirtualScroller<TestItem>({
		container,
		items,
		itemHeight: 20,
		overscan: 0,
		renderItem,
		getItemKey: (item) => item.id,
	});

	return { renderItem, scroller };
}

function rectAt(top: number, bottom: number): DOMRect {
	return {
		top,
		bottom,
		left: 0,
		right: 300,
		width: 300,
		height: bottom - top,
		x: 0,
		y: top,
		toJSON: () => ({}),
	} as DOMRect;
}

function renderedKeys(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll<HTMLElement>("[data-key]")).map(
		(element) => element.dataset.key ?? ""
	);
}

describe("VirtualScroller", () => {
	it("does not update the visible range when adding pins", () => {
		const { container, scroller } = createTestScroller([{ id: "source", label: "Source" }]);
		const observer = new MutationObserver(() => {});
		observer.observe(container, { attributes: true, subtree: true });
		scroller.setPinnedItemKeys(["source"]);
		expect(observer.takeRecords()).toHaveLength(0);
		observer.disconnect();
		scroller.destroy();
	});

	it("defers a pinned item's invalidation until the interaction ends", () => {
		const { container, scroller } = createTestScroller([{ id: "a", label: "A" }]);
		const source = container.querySelector('[data-key="a"]');
		scroller.setPinnedItemKeys(["a"]);
		scroller.invalidateItem("a");
		expect(container.querySelector('[data-key="a"]')).toBe(source);
		scroller.setPinnedItemKeys([]);
		expect(container.querySelector('[data-key="a"]')).not.toBe(source);
		scroller.destroy();
	});

	it("keeps pinned drag sources connected outside the visible range and restores their layout", () => {
		const stylesheet = document.createElement("style");
		stylesheet.textContent = readFileSync(resolve(__dirname, "../../../styles/static-style-utilities.css"), "utf8");
		document.head.appendChild(stylesheet);
		const container = document.createElement("div");
		container.style.overflowY = "auto";
		Object.defineProperty(container, "clientHeight", { value: 40 });
		document.body.appendChild(container);
		const { scroller } = createTestScrollerWithContainer(container,
			Array.from({ length: 30 }, (_, index) => ({ id: String(index), label: `Item ${index}` })));
		const source = container.querySelector<HTMLElement>('[data-key="0"]')!;
		source.style.position = "relative";
		source.style.width = "295px";
		scroller.setPinnedItemKeys(["0"]);
		container.scrollTop = 240;
		scroller.recalculate();
		expect(source.isConnected).toBe(true);
		expect(source.classList.contains("virtual-scroller__pinned")).toBe(true);
		expect(source.style.position).toBe("");
		expect(getComputedStyle(source).position).toBe("absolute");
		expect(source.style.width).toBe("295px");
		expect(parseFloat(source.style.top) + scroller.getState().offsetY).toBe(0);
		expect(renderedKeys(container)).toContain("12");
		container.scrollTop = 0;
		scroller.recalculate();
		expect(container.querySelector('[data-key="0"]')).toBe(source);
		expect(source.classList.contains("virtual-scroller__pinned")).toBe(false);
		expect(source.style.position).toBe("relative");
		expect(getComputedStyle(source).position).toBe("relative");
		expect(source.style.top).toBe("");
		expect(source.style.width).toBe("295px");
		container.scrollTop = 240;
		scroller.recalculate();
		scroller.setPinnedItemKeys([]);
		expect(source.isConnected).toBe(false);
		expect(source.classList.contains("virtual-scroller__pinned")).toBe(false);
		expect(source.style.position).toBe("relative");
		scroller.destroy();
		container.remove();
		stylesheet.remove();
	});

	it("includes container bottom padding in the spacer height", () => {
		const container = document.createElement("div");
		container.style.overflowY = "auto";
		container.style.paddingBottom = "112px";

		createTestScrollerWithContainer(container, [
			{ id: "a", label: "A" },
			{ id: "b", label: "B" },
			{ id: "c", label: "C" },
		]);

		expect(
			container.querySelector<HTMLElement>(".virtual-scroller__spacer")?.style.height
		).toBe("172px");
	});

	describe("when a Base is embedded in a note", () => {
		let raf: jest.SpyInstance;
		let note: HTMLElement;
		let container: HTMLElement;
		let listTop: number;

		beforeEach(() => {
			raf = jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
				callback(0);
				return 1;
			});
			// The note scrolls; the embedded view between it and the list grows with
			// its content, so it never scrolls the list itself.
			note = document.createElement("div");
			note.style.overflowY = "auto";
			const embeddedView = document.createElement("div");
			container = document.createElement("div");
			embeddedView.appendChild(container);
			note.appendChild(embeddedView);
			document.body.appendChild(note);

			listTop = 300;
			note.getBoundingClientRect = () => rectAt(0, 500);
			container.getBoundingClientRect = () => rectAt(listTop, listTop + 1000);
		});

		afterEach(() => {
			raf.mockRestore();
			note.remove();
		});

		const items = Array.from({ length: 50 }, (_, index) => ({
			id: `i${index}`,
			label: `I${index}`,
		}));

		it("renders the rows inside the note's viewport, measured from the list's own top", () => {
			const { scroller } = createTestScrollerWithContainer(container, items);

			const keys = renderedKeys(container);
			expect(keys[0]).toBe("i0");
			expect(keys[keys.length - 1]).toBe("i10");
			scroller.destroy();
		});

		it("renders the rows the note scrolls into view", () => {
			const { scroller } = createTestScrollerWithContainer(container, items);

			listTop = -400;
			note.dispatchEvent(new Event("scroll"));

			const keys = renderedKeys(container);
			expect(keys[0]).toBe("i19");
			expect(keys[keys.length - 1]).toBe("i45");
			scroller.destroy();
		});

		it("ignores an ancestor with no box, such as a multi-column callout's content", () => {
			const columns = document.createElement("div");
			columns.style.display = "contents";
			columns.style.overflowY = "auto";
			columns.getBoundingClientRect = () => rectAt(0, 0);
			const embeddedView = container.parentElement as HTMLElement;
			note.replaceChild(columns, embeddedView);
			columns.appendChild(embeddedView);

			const { scroller } = createTestScrollerWithContainer(container, items);

			const keys = renderedKeys(container);
			expect(keys[keys.length - 1]).toBe("i10");
			scroller.destroy();
		});

		describe("and its view has a scrollbar of its own, capped to a few rows", () => {
			let ownScroll: number;
			let frames: FrameRequestCallback[];

			const scrollAndDraw = () => {
				note.dispatchEvent(new Event("scroll"));
				for (const frame of frames.splice(0)) frame(0);
			};

			beforeEach(() => {
				ownScroll = 0;
				frames = [];
				// One frame at a time: a scroll waits for the frame before it to finish.
				raf.mockImplementation((callback) => {
					frames.push(callback);
					return 1;
				});
				const view = container.parentElement as HTMLElement;
				view.style.overflowY = "auto";
				Object.defineProperty(view, "clientHeight", { value: 200 });
				Object.defineProperty(view, "scrollHeight", { value: 2000 });
				view.getBoundingClientRect = () => rectAt(listTop, listTop + 200);
				container.getBoundingClientRect = () =>
					rectAt(listTop - ownScroll, listTop - ownScroll + 2000);
			});

			it("renders from its own viewport, wherever the note has it", () => {
				const { scroller } = createTestScrollerWithContainer(container, items);
				const before = renderedKeys(container);

				for (const top of [250, 100, -100, -180, -600, 900]) {
					listTop = top;
					scrollAndDraw();
					expect(renderedKeys(container)).toEqual(before);
				}
				scroller.destroy();
			});

			it("adds the row that scrolls in without moving the rows already there", () => {
				const { scroller } = createTestScrollerWithContainer(container, items);
				const before = renderedKeys(container);
				const moves = new MutationObserver(() => undefined);
				moves.observe(container, { childList: true, subtree: true });

				ownScroll = 200;
				scrollAndDraw();

				const added = moves
					.takeRecords()
					.flatMap((record) => Array.from(record.addedNodes))
					.map((node) => (node as HTMLElement).dataset.key);
				moves.disconnect();
				const after = renderedKeys(container);
				expect(after).not.toEqual(before);
				expect(added.sort()).toEqual(after.filter((key) => !before.includes(key)).sort());
				scroller.destroy();
			});

			it("renders the rows its own scrollbar brings into view", () => {
				const { scroller } = createTestScrollerWithContainer(container, items);

				const before = renderedKeys(container);
				ownScroll = 800;
				scrollAndDraw();

				const keys = renderedKeys(container);
				expect(keys).not.toContain(before[0]);
				expect(keys.length).toBe(before.length);
				scroller.destroy();
			});
		});

		it("reserves the list's full height so the note can scroll to unrendered rows", () => {
			const { scroller } = createTestScrollerWithContainer(container, items);

			expect(container.style.minHeight).toBe("1000px");
			scroller.destroy();
		});
	});

	it("reorders keyed items without rerendering existing visible elements", () => {
		const { container, renderItem, scroller } = createTestScroller([
			{ id: "a", label: "A" },
			{ id: "b", label: "B" },
			{ id: "c", label: "C" },
		]);
		const firstElement = container.querySelector<HTMLElement>("[data-key='a']");
		const secondElement = container.querySelector<HTMLElement>("[data-key='b']");
		const thirdElement = container.querySelector<HTMLElement>("[data-key='c']");
		renderItem.mockClear();

		const reordered = scroller.reorderItems({
			movedKeys: ["c"],
			targetKey: "a",
			position: "after",
		});

		expect(reordered).toBe(true);
		expect(scroller.getItems().map((item) => item.id)).toEqual(["a", "c", "b"]);
		expect(renderedKeys(container)).toEqual(["a", "c", "b"]);
		expect(renderItem).not.toHaveBeenCalled();
		expect(container.querySelector("[data-key='a']")).toBe(firstElement);
		expect(container.querySelector("[data-key='b']")).toBe(secondElement);
		expect(container.querySelector("[data-key='c']")).toBe(thirdElement);
	});

	it("preserves measured heights by item key when reordering", () => {
		const { scroller } = createTestScroller([
			{ id: "a", label: "A" },
			{ id: "b", label: "B" },
			{ id: "c", label: "C" },
		]);
		(scroller as any).itemHeights = new Map([
			[0, 11],
			[1, 22],
			[2, 33],
		]);

		expect(
			scroller.reorderItems({
				movedKeys: ["c"],
				targetKey: "a",
				position: "after",
			})
		).toBe(true);

		expect(Array.from((scroller as any).itemHeights.entries())).toEqual([
			[0, 11],
			[1, 33],
			[2, 22],
		]);
	});

	it("rejects reorders when keys are not stable after the move", () => {
		const container = document.createElement("div");
		container.style.overflowY = "auto";
		const scroller = new VirtualScroller<TestItem>({
			container,
			items: [
				{ id: "a", label: "A" },
				{ id: "b", label: "B" },
				{ id: "c", label: "C" },
			],
			itemHeight: 20,
			overscan: 0,
			renderItem: (item) => {
				const element = document.createElement("div");
				element.textContent = item.label;
				return element;
			},
		});

		expect(
			scroller.reorderItems({
				movedKeys: ["2"],
				targetKey: "0",
				position: "after",
			})
		).toBe(false);
	});

	it("rerenders only invalidated visible items", () => {
		const items = [
			{ id: "a", label: "A" },
			{ id: "b", label: "B" },
			{ id: "c", label: "C" },
		];
		const { container, renderItem, scroller } = createTestScroller(items);
		const firstElement = container.querySelector<HTMLElement>("[data-key='a']");
		const secondElement = container.querySelector<HTMLElement>("[data-key='b']");
		renderItem.mockClear();

		items[1].label = "B2";
		scroller.invalidateItems(["b"]);

		expect(renderItem).toHaveBeenCalledTimes(1);
		expect(container.querySelector("[data-key='a']")).toBe(firstElement);
		expect(container.querySelector("[data-key='b']")).not.toBe(secondElement);
		expect(container.querySelector("[data-key='b']")?.textContent).toBe("B2:1");
		expect(renderedKeys(container)).toEqual(["a", "b", "c"]);
	});

	it("removes keyed items without rebuilding remaining visible elements", () => {
		const { container, renderItem, scroller } = createTestScroller([
			{ id: "a", label: "A" },
			{ id: "b", label: "B" },
			{ id: "c", label: "C" },
		]);
		const firstElement = container.querySelector<HTMLElement>("[data-key='a']");
		const thirdElement = container.querySelector<HTMLElement>("[data-key='c']");
		renderItem.mockClear();

		expect(scroller.canRemoveItems(["b"])).toBe(true);
		expect(scroller.removeItems(["b"])).toBe(true);

		expect(scroller.getItems().map((item) => item.id)).toEqual(["a", "c"]);
		expect(renderedKeys(container)).toEqual(["a", "c"]);
		expect(renderItem).not.toHaveBeenCalled();
		expect(container.querySelector("[data-key='a']")).toBe(firstElement);
		expect(container.querySelector("[data-key='c']")).toBe(thirdElement);
	});

	it("inserts keyed items relative to a target without rebuilding visible elements", () => {
		const { container, renderItem, scroller } = createTestScroller([
			{ id: "a", label: "A" },
			{ id: "c", label: "C" },
		]);
		const firstElement = container.querySelector<HTMLElement>("[data-key='a']");
		const thirdElement = container.querySelector<HTMLElement>("[data-key='c']");
		renderItem.mockClear();

		expect(
			scroller.canInsertItems({
				items: [{ id: "b", label: "B" }],
				targetKey: "a",
				position: "after",
			})
		).toBe(true);
		expect(
			scroller.insertItems({
				items: [{ id: "b", label: "B" }],
				targetKey: "a",
				position: "after",
			})
		).toBe(true);

		expect(scroller.getItems().map((item) => item.id)).toEqual(["a", "b", "c"]);
		expect(renderedKeys(container)).toEqual(["a", "b", "c"]);
		expect(renderItem).toHaveBeenCalledTimes(1);
		expect(container.querySelector("[data-key='a']")).toBe(firstElement);
		expect(container.querySelector("[data-key='c']")).toBe(thirdElement);
	});
});

describe("VirtualScroller measurement", () => {
	it("fills the viewport when measured rows are shorter than the estimate", () => {
		const frames: FrameRequestCallback[] = [];
		const raf = jest
			.spyOn(window, "requestAnimationFrame")
			.mockImplementation((callback) => frames.push(callback));
		const flushFrames = () => {
			for (let i = 0; i < 10 && frames.length > 0; i++) {
				frames.splice(0).forEach((callback) => callback(0));
			}
		};

		const container = document.createElement("div");
		container.style.overflowY = "auto";
		Object.defineProperty(container, "clientHeight", { value: 200 });
		const items = Array.from({ length: 50 }, (_, i) => ({ id: `${i}`, label: `${i}` }));
		const scroller = new VirtualScroller<TestItem>({
			container,
			items,
			itemHeight: 50,
			overscan: 0,
			renderItem: (item) => {
				const element = document.createElement("div");
				element.dataset.key = item.id;
				element.getBoundingClientRect = () => ({ height: 20 }) as DOMRect;
				return element;
			},
			getItemKey: (item) => item.id,
		});

		expect(renderedKeys(container).length).toBeLessThan(10);
		flushFrames();
		// 200px of 20px rows: rows 0-10 reach the bottom of the viewport.
		expect(renderedKeys(container).length).toBeGreaterThanOrEqual(10);

		scroller.destroy();
		raf.mockRestore();
	});
});

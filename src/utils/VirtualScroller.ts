import { createTaskNotesLogger } from "./tasknotesLogger";

const tasknotesLogger = createTaskNotesLogger({ tag: "Utils/VirtualScroller" });

/** How many range rechecks measurements may trigger before a scroll or other update. */
const MAX_MEASUREMENT_RANGE_UPDATES = 4;
/**
 * Simple virtual scrolling implementation for large lists
 *
 * Renders only visible items plus a buffer to improve performance
 * with large datasets (1000+ items).
 */

export interface VirtualScrollerOptions<T> {
	/** Container element that will have overflow scroll */
	container: HTMLElement;
	/** Array of items to virtualize */
	items: T[];
	/**
	 * Initial estimated height of each item in pixels.
	 * If not provided, VirtualScroller will measure a sample of items to calculate average height.
	 * Actual heights are measured via ResizeObserver after rendering.
	 */
	itemHeight?: number;
	/** Number of items to render above/below viewport (buffer) */
	overscan?: number;
	/** Function to render an item */
	renderItem: (item: T, index: number) => HTMLElement;
	/** Optional function to get unique key for item */
	getItemKey?: (item: T, index: number) => string;
	/**
	 * Called on scroll (RAF-throttled) with the current scrollTop.
	 * Fires even when the visible item range does not change — useful for sticky headers.
	 */
	onScroll?: (scrollTop: number) => void;
}

export interface VirtualScrollState {
	/** Index of first visible item */
	startIndex: number;
	/** Index of last visible item */
	endIndex: number;
	/** Total items */
	totalItems: number;
	/** Offset from top in pixels */
	offsetY: number;
}

export interface VirtualScrollerReorderOptions {
	/** Stable keys for the items being moved, in the order they should be inserted. */
	movedKeys: readonly string[];
	/** Stable key for the item that receives the moved items. */
	targetKey: string;
	/** Whether to insert moved items before or after the target item. */
	position: "before" | "after";
}

export interface VirtualScrollerInvalidateOptions {
	/** Clear cached heights for invalidated items before rerendering them. */
	invalidateHeights?: boolean;
}

export interface VirtualScrollerInsertOptions<T> {
	/** Items to insert, in render order. */
	items: readonly T[];
	/** Stable key for the item that receives the inserted items. Omit to append. */
	targetKey?: string;
	/** Whether to insert before/after the target item, or append to the end. */
	position?: "before" | "after" | "end";
}

type VirtualScrollerItemEntry<T> = {
	item: T;
	key: string;
	height?: number;
};

export class VirtualScroller<T> {
	private container: HTMLElement;
	private scrollContainer: HTMLElement;
	private contentContainer: HTMLElement;
	private spacer: HTMLElement;

	private items: T[] = [];
	private estimatedHeight: number; // Default estimated height for unmeasured items
	private overscan: number;
	private renderItem: (item: T, index: number) => HTMLElement;
	private getItemKey: (item: T, index: number) => string;
	private onScroll: ((scrollTop: number) => void) | null;

	private state: VirtualScrollState = {
		startIndex: 0,
		endIndex: 0,
		totalItems: 0,
		offsetY: 0,
	};

	private renderedElements = new Map<string, HTMLElement>();
	private pinnedItemKeys = new Set<string>();
	private pinnedItemStyles = new Map<string, { position: string; top: string; width: string }>();
	private scrollRAF: number | null = null;
	private measurementRangeUpdates = 0;

	// Variable height tracking
	private itemHeights = new Map<number, number>(); // index -> measured height
	private positionCache: number[] = []; // Cumulative positions [0, 60, 125, 200...]
	private totalHeight = 0;
	private resizeObserver: ResizeObserver | null = null;
	private measurementRAF: number | null = null;
	private pendingMeasurements = new Set<number>();
	private invalidatedKeys = new Set<string>();

	constructor(options: VirtualScrollerOptions<T>) {
		this.container = options.container;
		this.items = options.items;
		this.estimatedHeight = options.itemHeight ?? 0; // Will be calculated if not provided
		this.overscan = options.overscan ?? 5;
		this.renderItem = options.renderItem;
		this.getItemKey = options.getItemKey ?? ((item, index) => String(index));
		this.onScroll = options.onScroll ?? null;

		this.setupDOM();
		this.attachScrollListener();
		this.setupResizeObserver();

		// If no itemHeight provided, calculate from sample
		if (!options.itemHeight && this.items.length > 0) {
			this.calculateEstimatedHeight();
		}

		this.rebuildPositionCache();
		this.updateVisibleRange();
	}

	private setupDOM(): void {
		// Clear existing content
		this.container.empty();

		// Container should just be relative, parent handles overflow
		this.container.classList.remove("tn-static-margin-top-12px-91e0f558");
		this.container.classList.add("tn-virtual-scroller", "tn-static-position-relative-d461c96d");

		// Create spacer to maintain scroll height
		this.spacer = this.container.createDiv({
			cls: "virtual-scroller__spacer",
		});
		this.updateSpacerHeight();

		// Create content container for rendered items
		this.contentContainer = this.container.createDiv({
			cls: "virtual-scroller__content",
		});

		// Find the actual scrolling container by walking up the DOM
		this.scrollContainer = this.findScrollContainer(this.container);
		this.updateSpacerHeight();
	}

	/**
	 * Calculate estimated height by measuring a sample of items
	 * Renders up to 5 items, measures them, and calculates average
	 */
	private calculateEstimatedHeight(): void {
		const sampleSize = Math.min(5, this.items.length);
		const sampleHeights: number[] = [];

		// Temporarily render sample items for measurement
		// A container with no width yet (a Base embed that has not been laid out) would
		// measure every card as one word per line, many times its real height.
		if (this.container.getBoundingClientRect().width === 0) {
			this.estimatedHeight = 60;
			return;
		}

		const tempContainer = this.contentContainer.createDiv({
			cls: "virtual-scroller__sample",
		});

		for (let i = 0; i < sampleSize; i++) {
			const element = this.renderItem(this.items[i], i);
			tempContainer.appendChild(element);

			// Force layout and measure
			const height = element.getBoundingClientRect().height;
			if (height > 0) {
				sampleHeights.push(height);
			}
		}

		// Remove sample container
		tempContainer.remove();

		// Calculate average height
		if (sampleHeights.length > 0) {
			const sum = sampleHeights.reduce((a, b) => a + b, 0);
			this.estimatedHeight = Math.ceil(sum / sampleHeights.length);
		} else {
			// Fallback if measurement fails
			this.estimatedHeight = 60;
		}
	}

	private findScrollContainer(element: HTMLElement): HTMLElement {
		let current: HTMLElement | null = element;

		// Walk up the DOM tree to find an element with overflow scroll/auto
		while (current) {
			const style = window.getComputedStyle(current);
			const overflowY = style.overflowY;

			if (overflowY === "scroll" || overflowY === "auto") {
				return current;
			}

			current = current.parentElement;
		}

		// Fallback to container itself
		return element;
	}

	private getContainerBottomPadding(): number {
		const view = this.container.ownerDocument.defaultView;
		const paddingBottom = view?.getComputedStyle(this.container).paddingBottom ?? "";
		const parsedPadding = Number.parseFloat(paddingBottom);
		return Number.isFinite(parsedPadding) ? parsedPadding : 0;
	}

	private updateSpacerHeight(): void {
		const height = `${this.totalHeight + this.getContainerBottomPadding()}px`;
		this.spacer.style.height = height;
		// The spacer is absolutely positioned, so it does not give the container any
		// height. When the list is scrolled by an ancestor (a Base embedded in a note),
		// the container must reserve the list's full height itself, or the note cannot
		// scroll to the items that are not rendered yet. Transforms and the absolute
		// spacer do not size the sticky boundary either.
		if (this.scrollContainer && this.scrollContainer !== this.container) {
			this.container.style.minHeight = height;
		}
	}

	/**
	 * Binary search to find the index of the first item at or after the given scroll position
	 */
	private binarySearchPosition(scrollTop: number): number {
		if (this.positionCache.length === 0) return 0;

		let left = 0;
		let right = this.positionCache.length - 1;

		while (left < right) {
			const mid = Math.floor((left + right) / 2);
			if (this.positionCache[mid] < scrollTop) {
				left = mid + 1;
			} else {
				right = mid;
			}
		}

		return Math.max(0, left - 1);
	}

	/**
	 * Get the height of an item (measured or estimated)
	 */
	private getItemHeight(index: number): number {
		return this.itemHeights.get(index) ?? this.estimatedHeight;
	}

	/**
	 * Get the position (top offset) of an item
	 */
	private getItemPosition(index: number): number {
		if (index < 0 || index >= this.positionCache.length) return 0;
		return this.positionCache[index];
	}

	/**
	 * Rebuild the position cache from measured heights
	 */
	private rebuildPositionCache(): void {
		this.positionCache = [];
		let currentPosition = 0;

		for (let i = 0; i < this.items.length; i++) {
			this.positionCache[i] = currentPosition;
			currentPosition += this.getItemHeight(i);
		}

		this.totalHeight = currentPosition;
		this.updateSpacerHeight();
	}

	private getItemEntries(): VirtualScrollerItemEntry<T>[] {
		return this.items.map((item, index) => ({
			item,
			key: this.getItemKey(item, index),
			height: this.itemHeights.get(index),
		}));
	}

	private hasUniqueStableKeys(entries: readonly VirtualScrollerItemEntry<T>[]): boolean {
		const seen = new Set<string>();
		for (const entry of entries) {
			if (seen.has(entry.key)) {
				return false;
			}
			seen.add(entry.key);
		}
		return true;
	}

	private applyItemEntries(entries: readonly VirtualScrollerItemEntry<T>[]): void {
		this.items = entries.map((entry) => entry.item);
		this.state.totalItems = this.items.length;

		const nextHeights = new Map<number, number>();
		entries.forEach((entry, index) => {
			if (entry.height !== undefined) {
				nextHeights.set(index, entry.height);
			}
		});
		this.itemHeights = nextHeights;
		this.pendingMeasurements.clear();
		this.rebuildPositionCache();
	}

	private forceVisibleRangeUpdate(): void {
		this.state.startIndex = -1;
		this.state.endIndex = -1;
		this.updateVisibleRange();
	}

	private getUniqueCurrentEntries(): VirtualScrollerItemEntry<T>[] | null {
		const currentEntries = this.getItemEntries();
		return this.hasUniqueStableKeys(currentEntries) ? currentEntries : null;
	}

	private buildEntriesAfterRemoval(
		keys: readonly string[]
	): VirtualScrollerItemEntry<T>[] | null {
		const keySet = new Set(keys);
		if (keys.length === 0 || keySet.size !== keys.length) {
			return null;
		}

		const currentEntries = this.getUniqueCurrentEntries();
		if (!currentEntries) {
			return null;
		}

		const currentKeys = new Set(currentEntries.map((entry) => entry.key));
		if (!keys.every((key) => currentKeys.has(key))) {
			return null;
		}

		const nextEntries = currentEntries.filter((entry) => !keySet.has(entry.key));
		const keysRemainStable = nextEntries.every(
			(entry, index) => this.getItemKey(entry.item, index) === entry.key
		);
		return keysRemainStable ? nextEntries : null;
	}

	private buildEntriesAfterInsertion(
		options: VirtualScrollerInsertOptions<T>
	): VirtualScrollerItemEntry<T>[] | null {
		if (options.items.length === 0) {
			return null;
		}

		const currentEntries = this.getUniqueCurrentEntries();
		if (!currentEntries) {
			return null;
		}

		const position = options.position ?? "end";
		if (position !== "end" && !options.targetKey) {
			return null;
		}

		let insertAt = currentEntries.length;
		if (position !== "end") {
			const targetIndex = currentEntries.findIndex((entry) => entry.key === options.targetKey);
			if (targetIndex === -1) {
				return null;
			}
			insertAt = position === "before" ? targetIndex : targetIndex + 1;
		}

		const insertedEntries = options.items.map((item, index) => ({
			item,
			key: this.getItemKey(item, insertAt + index),
		}));
		const nextEntries = [
			...currentEntries.slice(0, insertAt),
			...insertedEntries,
			...currentEntries.slice(insertAt),
		];

		if (!this.hasUniqueStableKeys(nextEntries)) {
			return null;
		}

		const keysRemainStable = nextEntries.every(
			(entry, index) => this.getItemKey(entry.item, index) === entry.key
		);
		return keysRemainStable ? nextEntries : null;
	}

	/**
	 * Setup ResizeObserver to detect height changes in rendered items
	 */
	private setupResizeObserver(): void {
		this.resizeObserver = new ResizeObserver((entries) => {
			// Collect indices that need remeasurement
			for (const entry of entries) {
				const element = entry.target as HTMLElement;
				const index = parseInt(element.dataset.virtualIndex || "-1", 10);

				if (index >= 0 && index < this.items.length) {
					this.pendingMeasurements.add(index);
				}
			}

			// Debounce the actual measurement update
			if (this.measurementRAF === null) {
				this.measurementRAF = window.requestAnimationFrame(() => {
					this.processPendingMeasurements();
					this.measurementRAF = null;
				});
			}
		});
	}

	/**
	 * Measure items and update position cache if heights changed
	 */
	private processPendingMeasurements(): void {
		if (this.pendingMeasurements.size === 0) return;

		let heightsChanged = false;

		for (const index of this.pendingMeasurements) {
			const element = this.contentContainer.querySelector(
				`[data-virtual-index="${index}"]`
			) as HTMLElement;

			if (element) {
				const newHeight = element.getBoundingClientRect().height;
				const oldHeight = this.itemHeights.get(index);

				if (oldHeight !== newHeight && newHeight > 0) {
					this.itemHeights.set(index, newHeight);
					heightsChanged = true;
				}
			}
		}

		this.pendingMeasurements.clear();

		if (heightsChanged) {
			this.rebuildPositionCache();
			this.updateVisibleRange(true);
		}
	}

	/**
	 * Measure all currently rendered items
	 */
	private measureRenderedItems(): void {
		const elements = this.contentContainer.querySelectorAll("[data-virtual-index]");
		let heightsChanged = false;

		for (const element of elements) {
			const index = parseInt((element as HTMLElement).dataset.virtualIndex || "-1", 10);
			if (index >= 0 && index < this.items.length) {
				const newHeight = element.getBoundingClientRect().height;
				const oldHeight = this.itemHeights.get(index);

				if (oldHeight !== newHeight && newHeight > 0) {
					this.itemHeights.set(index, newHeight);
					heightsChanged = true;
				}
			}
		}

		if (heightsChanged) {
			// Items not rendered yet are sized by the estimate, and the container
			// reserves their height, so keep it at the average of what was measured.
			let measuredTotal = 0;
			for (const height of this.itemHeights.values()) {
				measuredTotal += height;
			}
			this.estimatedHeight = Math.ceil(measuredTotal / this.itemHeights.size);
			this.rebuildPositionCache();
			this.updateVisibleRange(true);
		}
	}

	private attachScrollListener(): void {
		// Scroll events do not bubble, but a capturing listener on the document sees
		// every scroll: the list's own scroll container and the note scrolling a Base
		// that is embedded in it.
		const doc = this.container.ownerDocument;
		doc.addEventListener("scroll", this.handleScroll, { capture: true, passive: true });
		doc.defaultView?.addEventListener("resize", this.handleScroll);
	}

	/**
	 * The part of the list that is on screen, in the container's own coordinates:
	 * the viewport, clipped by every ancestor that clips its content. Returns null
	 * when the container has no layout yet (not attached, hidden, or a test DOM).
	 */
	private getVisibleWindow(): { top: number; bottom: number } | null {
		const rect = this.container.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			return null;
		}

		const view = this.container.ownerDocument.defaultView ?? window;
		let top = -Infinity;
		let bottom = Infinity;
		let hasOwnViewport = false;
		for (let current = this.container.parentElement; current; current = current.parentElement) {
			const style = view.getComputedStyle(current);
			// An element with `display: contents` has no box and clips nothing, though its
			// computed overflow may say otherwise (a multi-column callout's content).
			if (
				style.display === "contents" ||
				!["auto", "scroll", "hidden", "clip"].includes(style.overflowY)
			) {
				continue;
			}
			const clip = current.getBoundingClientRect();
			top = Math.max(top, clip.top);
			bottom = Math.min(bottom, clip.bottom);
			// The first ancestor that really scrolls is the list's viewport. Anything
			// further out only moves the list and that viewport together, so a capped
			// list must not redraw its rows while the note around it scrolls.
			if (
				["auto", "scroll"].includes(style.overflowY) &&
				current.scrollHeight > current.clientHeight + 1
			) {
				hasOwnViewport = true;
				break;
			}
		}
		if (!hasOwnViewport) {
			top = Math.max(top, 0);
			bottom = Math.min(bottom, view.innerHeight);
		}

		const visibleTop = Math.min(Math.max(0, top - rect.top), this.totalHeight);
		const visibleBottom = Math.min(Math.max(visibleTop, bottom - rect.top), this.totalHeight);
		return { top: visibleTop, bottom: visibleBottom };
	}

	private handleScroll = (): void => {
		// Use RAF to throttle scroll updates
		if (this.scrollRAF !== null) {
			return;
		}

		this.scrollRAF = window.requestAnimationFrame(() => {
			this.updateVisibleRange();
			this.onScroll?.(this.scrollContainer.scrollTop);
			this.scrollRAF = null;
		});
	};

	/**
	 * Measured rows can be shorter than the estimate, leaving part of the viewport empty
	 * until the next scroll. Measurements therefore recheck the range, but only a few
	 * times in a row: rows whose height keeps changing must not keep re-rendering.
	 */
	private updateVisibleRange(fromMeasurement = false): void {
		if (fromMeasurement) {
			if (this.measurementRangeUpdates >= MAX_MEASUREMENT_RANGE_UPDATES) return;
			this.measurementRangeUpdates++;
		} else {
			this.measurementRangeUpdates = 0;
		}

		// Measure what is actually on screen. The nearest ancestor with overflow is not
		// always the element that scrolls the list: Obsidian gives an embedded Base's
		// view `overflow-x: auto`, which computes `overflow-y` to `auto` as well, yet
		// that element grows with its content while the note scrolls it.
		const visibleWindow = this.getVisibleWindow();
		const scrollTop = visibleWindow ? visibleWindow.top : this.getScrollTop();
		let containerHeight = visibleWindow
			? visibleWindow.bottom - visibleWindow.top
			: this.scrollContainer.clientHeight;

		// If container height is 0, try to get a better estimate
		if (!visibleWindow && containerHeight === 0) {
			// Try parent element height
			containerHeight = this.scrollContainer.parentElement?.clientHeight || 0;
		}
		if (!visibleWindow && containerHeight === 0) {
			// Fall back to window height as last resort
			containerHeight = window.innerHeight;
			tasknotesLogger.warn("[VirtualScroller] Using window height as fallback:", {
				category: "configuration",
				operation: "using-window-height-as-fallback",
				details: { value: containerHeight },
			});
		}

		// Use binary search to find visible range based on actual positions
		const startIndex = Math.max(0, this.binarySearchPosition(scrollTop) - this.overscan);

		// Find end index by searching from startIndex
		let endIndex = startIndex;
		const viewportBottom = scrollTop + containerHeight;

		while (endIndex < this.items.length - 1) {
			const itemBottom = this.getItemPosition(endIndex) + this.getItemHeight(endIndex);
			if (itemBottom > viewportBottom) {
				break;
			}
			endIndex++;
		}

		// Add overscan to end
		endIndex = Math.min(this.items.length - 1, endIndex + this.overscan);

		const offsetY = this.getItemPosition(startIndex);

		// Only update if range changed
		if (
			startIndex !== this.state.startIndex ||
			endIndex !== this.state.endIndex ||
			this.items.length !== this.state.totalItems
		) {
			this.state = {
				startIndex,
				endIndex,
				totalItems: this.items.length,
				offsetY,
			};
			this.renderVisibleItems();
		}
	}

	private renderVisibleItems(): void {
		const { startIndex, endIndex, offsetY } = this.state;

		// Track which items are currently visible
		const visibleKeys = new Set<string>();

		// Position the content container
		this.contentContainer.style.transform = `translateY(${offsetY}px)`;

		// Build map of currently rendered elements by key
		const currentElements = new Map<string, HTMLElement>();
		for (const [key, element] of this.renderedElements) {
			if (element.parentElement === this.contentContainer) {
				currentElements.set(key, element);
			}
		}

		for (let i = startIndex; i <= endIndex; i++) {
			visibleKeys.add(this.getItemKey(this.items[i], i));
		}

		// Remove elements that are no longer visible. This comes before the rows are
		// placed: with a row that left still in front of them, every remaining row
		// looks out of place, and moving each one costs a layout of the whole list.
		for (const [key, element] of this.renderedElements) {
			if (!visibleKeys.has(key)) {
				const pinnedIndex = this.pinnedItemKeys.has(key)
					? this.items.findIndex((item, index) => this.getItemKey(item, index) === key)
					: -1;
				if (pinnedIndex >= 0) {
					const width = element.ownerDocument.defaultView?.getComputedStyle(element).width;
					if (!this.pinnedItemStyles.has(key)) {
						this.pinnedItemStyles.set(key, { position: element.style.position, top: element.style.top, width: element.style.width });
					}
					element.classList.add("virtual-scroller__pinned");
					element.style.removeProperty("position");
					element.setCssProps({
						top: `${this.getItemPosition(pinnedIndex) - offsetY}px`,
						width: width || element.style.width,
					});
					continue;
				}
				this.restorePinnedItemStyle(key, element);
				if (this.resizeObserver) {
					this.resizeObserver.unobserve(element);
				}
				element.remove();
				this.renderedElements.delete(key);
				this.invalidatedKeys.delete(key);
			}
		}

		// Render visible items in order
		let previousElement: HTMLElement | null = null;
		for (let i = startIndex; i <= endIndex; i++) {
			const item = this.items[i];
			const key = this.getItemKey(item, i);

			let element = this.renderedElements.get(key);

			if (element && this.invalidatedKeys.has(key) && !this.pinnedItemKeys.has(key)) {
				if (this.resizeObserver) {
					this.resizeObserver.unobserve(element);
				}
				element.remove();
				this.renderedElements.delete(key);
				element = undefined;
			}

			if (!element) {
				// Create new element
				element = this.renderItem(item, i);

				// Add data attribute for measurement tracking
				element.dataset.virtualIndex = String(i);

				this.renderedElements.set(key, element);

				// Observe for size changes
				if (this.resizeObserver) {
					this.resizeObserver.observe(element);
				}
			} else {
				// Update index for existing element
				element.dataset.virtualIndex = String(i);
			}
			this.restorePinnedItemStyle(key, element);
			if (!this.pinnedItemKeys.has(key)) this.invalidatedKeys.delete(key);

			// Only manipulate DOM if element is not in correct position
			if (previousElement) {
				// Element should come after previousElement
				if (element.previousElementSibling !== previousElement) {
					// Insert after previousElement
					previousElement.after(element);
				}
			} else {
				// Element should be first
				if (this.contentContainer.firstChild !== element) {
					this.contentContainer.prepend(element);
				}
			}

			previousElement = element;
		}

		// Schedule measurement after render
		window.requestAnimationFrame(() => {
			this.measureRenderedItems();
		});
	}

	setPinnedItemKeys(keys: readonly string[]): void {
		if (keys.length === 0 && this.pinnedItemKeys.size === 0) return;
		const nextKeys = new Set(keys);
		const unpinnedItem = [...this.pinnedItemKeys].some((key) => !nextKeys.has(key));
		this.pinnedItemKeys = nextKeys;
		if (unpinnedItem) this.forceVisibleRangeUpdate();
	}

	private restorePinnedItemStyle(key: string, element: HTMLElement): void {
		const original = this.pinnedItemStyles.get(key);
		if (!original) return;
		element.classList.remove("virtual-scroller__pinned");
		Object.assign(element.style, original);
		this.pinnedItemStyles.delete(key);
	}

	/**
	 * Update the items list and re-render
	 */
	updateItems(items: T[]): void {
		// Save current scroll position
		const currentScrollTop = this.scrollContainer.scrollTop;

		this.items = items;
		this.state.totalItems = items.length;

		// Keep existing height measurements - they're usually still valid
		// Only clear measurements for indices beyond the new length
		const maxIndex = this.itemHeights.size;
		for (let i = items.length; i < maxIndex; i++) {
			this.itemHeights.delete(i);
		}

		// Rebuild position cache with existing measurements
		this.rebuildPositionCache();

		// Clear rendered elements cache since items changed
		// This forces fresh cards to be created with updated data
		for (const element of this.renderedElements.values()) {
			if (this.resizeObserver) {
				this.resizeObserver.unobserve(element);
			}
		}
		this.renderedElements.clear();
		this.contentContainer.empty();
		this.pinnedItemKeys.clear();
		this.pinnedItemStyles.clear();

		// Force state reset to trigger re-render at current scroll position
		this.state.startIndex = -1;
		this.state.endIndex = -1;

		// IMPORTANT: Restore scroll position BEFORE updateVisibleRange
		// so it calculates the right visible range
		this.scrollContainer.scrollTop = currentScrollTop;

		this.updateVisibleRange();
	}

	/**
	 * Return a shallow copy of the current items in render order.
	 */
	getItems(): readonly T[] {
		return [...this.items];
	}

	/**
	 * Reorder existing items by stable item key without clearing rendered DOM.
	 * Returns false if the move cannot be represented safely with the current keys.
	 */
	reorderItems(options: VirtualScrollerReorderOptions): boolean {
		const movedKeys = [...options.movedKeys];
		const movedKeySet = new Set(movedKeys);
		if (
			movedKeys.length === 0 ||
			movedKeySet.size !== movedKeys.length ||
			movedKeySet.has(options.targetKey)
		) {
			return false;
		}

		const currentEntries = this.getItemEntries();
		if (!this.hasUniqueStableKeys(currentEntries)) {
			return false;
		}

		const entriesByKey = new Map(currentEntries.map((entry) => [entry.key, entry]));
		if (!entriesByKey.has(options.targetKey)) {
			return false;
		}
		if (!movedKeys.every((key) => entriesByKey.has(key))) {
			return false;
		}

		const remainingEntries = currentEntries.filter((entry) => !movedKeySet.has(entry.key));
		const targetIndex = remainingEntries.findIndex((entry) => entry.key === options.targetKey);
		if (targetIndex === -1) {
			return false;
		}

		const movingEntries: VirtualScrollerItemEntry<T>[] = [];
		for (const key of movedKeys) {
			const entry = entriesByKey.get(key);
			if (!entry) {
				return false;
			}
			movingEntries.push(entry);
		}
		const insertAt = options.position === "before" ? targetIndex : targetIndex + 1;
		const nextEntries = [
			...remainingEntries.slice(0, insertAt),
			...movingEntries,
			...remainingEntries.slice(insertAt),
		];

		const keysRemainStable = nextEntries.every(
			(entry, index) => this.getItemKey(entry.item, index) === entry.key
		);
		if (!keysRemainStable) {
			return false;
		}

		const currentScrollTop = this.scrollContainer.scrollTop;
		this.applyItemEntries(nextEntries);
		this.scrollContainer.scrollTop = currentScrollTop;
		this.forceVisibleRangeUpdate();
		return true;
	}

	canRemoveItems(keys: readonly string[]): boolean {
		return this.buildEntriesAfterRemoval(keys) !== null;
	}

	removeItems(keys: readonly string[]): boolean {
		const nextEntries = this.buildEntriesAfterRemoval(keys);
		if (!nextEntries) {
			return false;
		}

		const currentScrollTop = this.scrollContainer.scrollTop;
		for (const key of keys) {
			const element = this.renderedElements.get(key);
			if (element) {
				if (this.resizeObserver) {
					this.resizeObserver.unobserve(element);
				}
				element.remove();
				this.renderedElements.delete(key);
			}
			this.invalidatedKeys.delete(key);
		}

		this.applyItemEntries(nextEntries);
		this.scrollContainer.scrollTop = currentScrollTop;
		this.forceVisibleRangeUpdate();
		return true;
	}

	canInsertItems(options: VirtualScrollerInsertOptions<T>): boolean {
		return this.buildEntriesAfterInsertion(options) !== null;
	}

	insertItems(options: VirtualScrollerInsertOptions<T>): boolean {
		const nextEntries = this.buildEntriesAfterInsertion(options);
		if (!nextEntries) {
			return false;
		}

		const currentScrollTop = this.scrollContainer.scrollTop;
		this.applyItemEntries(nextEntries);
		this.scrollContainer.scrollTop = currentScrollTop;
		this.forceVisibleRangeUpdate();
		return true;
	}

	/**
	 * Re-render currently visible items by key without rebuilding the whole scroller.
	 */
	invalidateItems(keys: readonly string[], options: VirtualScrollerInvalidateOptions = {}): void {
		if (keys.length === 0) {
			return;
		}

		const keySet = new Set(keys);
		if (options.invalidateHeights) {
			for (const key of keySet) {
				const element = this.renderedElements.get(key);
				if (!element) continue;

				const index = parseInt(element.dataset.virtualIndex || "-1", 10);
				if (index >= 0) {
					this.itemHeights.delete(index);
				}
			}
			this.rebuildPositionCache();
		}

		for (const key of keySet) {
			this.invalidatedKeys.add(key);
		}
		this.forceVisibleRangeUpdate();
	}

	/**
	 * Scroll to a specific item index
	 */
	scrollToIndex(index: number, behavior: ScrollBehavior = "smooth"): void {
		const targetScroll = this.getItemPosition(index);
		this.scrollContainer.scrollTo({
			top: targetScroll,
			behavior,
		});
	}

	/**
	 * Force recalculation of visible range (useful after container resize)
	 */
	recalculate(): void {
		// Bases may attach an embedded view only after its first render.
		const scrollContainer = this.findScrollContainer(this.container);
		// The document-level scroll listener already sees the new container's scrolls.
		this.scrollContainer = scrollContainer;
		// Force a fresh calculation by resetting state
		this.state.startIndex = -1;
		this.state.endIndex = -1;
		this.updateSpacerHeight();
		this.updateVisibleRange();
	}

	/**
	 * Invalidate a specific item by key, forcing it to re-render
	 */
	invalidateItem(key: string): void {
		this.invalidateItems([key], { invalidateHeights: true });
	}

	/**
	 * Invalidate height measurements for specific indices
	 * Useful when items change but you're about to call updateItems anyway
	 */
	invalidateHeights(indices: number[]): void {
		for (const index of indices) {
			this.itemHeights.delete(index);
		}
		this.rebuildPositionCache();
	}

	/**
	 * Get current scroll state (for debugging)
	 */
	getState(): VirtualScrollState {
		return { ...this.state };
	}

	/**
	 * Top offset of an item within the virtual list (pixels from content start).
	 */
	getItemOffset(index: number): number {
		return this.getItemPosition(index);
	}

	/**
	 * Measured or estimated height of an item at the given index.
	 */
	getMeasuredItemHeight(index: number): number {
		return this.getItemHeight(index);
	}

	/**
	 * Current scroll offset of the scroll container.
	 */
	getScrollTop(): number {
		if (this.container === this.scrollContainer) return this.scrollContainer.scrollTop;
		// Embedded lists begin below the note's scroll origin.
		return this.scrollContainer.getBoundingClientRect().top + this.scrollContainer.clientTop -
			this.container.getBoundingClientRect().top;
	}

	/**
	 * Clean up event listeners
	 */
	destroy(): void {
		if (this.scrollRAF !== null) {
			window.cancelAnimationFrame(this.scrollRAF);
		}
		if (this.measurementRAF !== null) {
			window.cancelAnimationFrame(this.measurementRAF);
		}
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
		const doc = this.container.ownerDocument;
		doc.removeEventListener("scroll", this.handleScroll, { capture: true });
		doc.defaultView?.removeEventListener("resize", this.handleScroll);
		if (this.scrollContainer !== this.container) this.container.style.removeProperty("min-height");
		this.pinnedItemKeys.clear();
		this.pinnedItemStyles.clear();
		this.renderedElements.clear();
		this.contentContainer.empty();
		this.itemHeights.clear();
		this.positionCache = [];
		this.pendingMeasurements.clear();
		this.invalidatedKeys.clear();
	}
}

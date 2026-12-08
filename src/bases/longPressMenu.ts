export interface MenuPoint {
	x: number;
	y: number;
}

interface LongPressMenuOptions {
	open: (point: MenuPoint) => void;
	delay?: number;
	threshold?: number;
}

/**
 * Opens a menu on right-click or on a touch held in place. iOS sends no contextmenu
 * for a held touch, hence the timer; the click that ends a held touch is swallowed.
 */
export function attachLongPressMenu(element: HTMLElement, options: LongPressMenuOptions): void {
	const win = element.ownerDocument.defaultView ?? window;
	let timer: number | null = null;
	let start: MenuPoint = { x: 0, y: 0 };
	let openedByPress = false;
	const clearTimer = () => {
		if (timer !== null) win.clearTimeout(timer);
		timer = null;
	};

	element.addEventListener("touchstart", (event: TouchEvent) => {
		clearTimer();
		openedByPress = false;
		if (event.touches.length !== 1) return;
		const touch = event.touches[0];
		start = { x: touch.clientX, y: touch.clientY };
		timer = win.setTimeout(() => {
			timer = null;
			openedByPress = true;
			options.open(start);
		}, options.delay ?? 350);
	}, { passive: true });
	element.addEventListener("touchmove", (event: TouchEvent) => {
		const touch = event.touches[0];
		const threshold = options.threshold ?? 10;
		if (!touch || Math.abs(touch.clientX - start.x) > threshold || Math.abs(touch.clientY - start.y) > threshold) {
			clearTimer();
		}
	}, { passive: true });
	element.addEventListener("touchend", clearTimer);
	element.addEventListener("touchcancel", clearTimer);
	element.addEventListener("pointerdown", (event: PointerEvent) => {
		if (event.pointerType === "mouse") openedByPress = false;
	});
	element.addEventListener("contextmenu", (event: MouseEvent) => {
		event.preventDefault();
		event.stopPropagation();
		if (!openedByPress) options.open({ x: event.clientX, y: event.clientY });
	});
	element.addEventListener("click", (event: MouseEvent) => {
		if (!openedByPress) return;
		openedByPress = false;
		event.preventDefault();
		event.stopImmediatePropagation();
	});
}

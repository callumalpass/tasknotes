import { attachLongPressMenu } from "../../../src/bases/longPressMenu";

function touch(element: HTMLElement, type: string, x = 10, y = 10): void {
	const point = { clientX: x, clientY: y } as Touch;
	const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
	Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [point] });
	Object.defineProperty(event, "changedTouches", { value: [point] });
	element.dispatchEvent(event);
}

function setup() {
	const element = document.createElement("button");
	document.body.appendChild(element);
	const open = jest.fn();
	attachLongPressMenu(element, { open, delay: 350, threshold: 10 });
	const click = jest.fn();
	element.addEventListener("click", click);
	return { element, open, click };
}

describe("attachLongPressMenu", () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it("opens on right-click at the pointer and keeps the browser menu closed", () => {
		const { element, open } = setup();
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 });
		element.dispatchEvent(event);
		expect(open).toHaveBeenCalledWith({ x: 40, y: 50 });
		expect(event.defaultPrevented).toBe(true);
	});

	it("opens once a touch is held, and swallows the click and contextmenu that follow", () => {
		const { element, open, click } = setup();
		touch(element, "touchstart", 20, 30);
		jest.advanceTimersByTime(349);
		expect(open).not.toHaveBeenCalled();
		jest.advanceTimersByTime(1);
		expect(open).toHaveBeenCalledWith({ x: 20, y: 30 });

		element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		touch(element, "touchend");
		element.click();

		expect(open).toHaveBeenCalledTimes(1);
		expect(click).not.toHaveBeenCalled();
	});

	it("leaves a short tap as a normal click", () => {
		const { element, open, click } = setup();
		touch(element, "touchstart");
		jest.advanceTimersByTime(100);
		touch(element, "touchend");
		element.click();
		jest.advanceTimersByTime(1000);
		expect(open).not.toHaveBeenCalled();
		expect(click).toHaveBeenCalledTimes(1);
	});

	it("cancels the hold when the finger moves past the threshold", () => {
		const { element, open } = setup();
		touch(element, "touchstart", 10, 10);
		touch(element, "touchmove", 10, 25);
		jest.advanceTimersByTime(1000);
		expect(open).not.toHaveBeenCalled();
	});

	it("does not swallow the next click once a later tap starts", () => {
		const { element, click } = setup();
		touch(element, "touchstart");
		jest.advanceTimersByTime(400);
		touch(element, "touchend");
		touch(element, "touchstart");
		touch(element, "touchend");
		element.click();
		expect(click).toHaveBeenCalledTimes(1);
	});
});

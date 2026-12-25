jest.mock("obsidian", () => ({ setIcon: jest.fn() }));

import {
	attachTaskModalListChips,
	taskModalListChipLabel,
} from "../../../src/modals/taskModalListChips";

function setup(value = "home, work") {
	const parent = document.createElement("div");
	document.body.appendChild(parent);
	const input = parent.createEl("input");
	const onChange = jest.fn();
	const chips = attachTaskModalListChips({
		input,
		value,
		removeLabel: (item) => `Remove ${item}`,
		onChange,
	});
	const labels = () =>
		Array.from(parent.querySelectorAll(".tn-list-chips__label")).map((label) => label.textContent);
	return { parent, input, onChange, chips, labels };
}

function type(input: HTMLInputElement, value: string): void {
	input.value = value;
	input.dispatchEvent(new Event("input"));
}

function press(input: HTMLInputElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
	const event = new KeyboardEvent("keydown", { key, cancelable: true, ...init });
	input.dispatchEvent(event);
	return event;
}

describe("taskModalListChips", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
	});

	it("shows each stored value as a chip and leaves the input for the next one", () => {
		const { input, labels, onChange } = setup();

		expect(labels()).toEqual(["home", "work"]);
		expect(input.value).toBe("");
		expect(onChange).not.toHaveBeenCalled();
	});

	it("keeps phone keyboards from capitalising each new value", () => {
		const { input } = setup();

		expect(input.getAttribute("autocapitalize")).toBe("none");
	});

	it("turns text before a comma into a chip and reports the text still being typed", () => {
		const { input, labels, onChange } = setup();

		type(input, "errands, pho");

		expect(labels()).toEqual(["home", "work", "errands"]);
		expect(input.value).toBe("pho");
		expect(onChange).toHaveBeenLastCalledWith("home, work, errands, pho");
	});

	it("starts the next value without the space typed after a comma", () => {
		const { input, labels } = setup("");

		type(input, "work,");
		type(input, " home");

		expect(labels()).toEqual(["work"]);
		expect(input.value).toBe("home");
	});

	it("adds the typed value on Enter and on leaving the field, without duplicates", () => {
		const { input, labels, onChange } = setup();

		type(input, "phone");
		press(input, "Enter");
		type(input, "home");
		input.dispatchEvent(new FocusEvent("blur"));

		expect(labels()).toEqual(["home", "work", "phone"]);
		expect(input.value).toBe("");
		expect(onChange).toHaveBeenLastCalledWith("home, work, phone");
	});

	it("leaves a half-typed link as text when the field is left", () => {
		const { input, labels, onChange } = setup("");

		type(input, "[[Chu");
		input.dispatchEvent(new FocusEvent("blur"));

		expect(labels()).toEqual([]);
		expect(input.value).toBe("[[Chu");
		expect(onChange).toHaveBeenLastCalledWith("[[Chu");
	});

	it("removes a chip with its button or with Backspace in an empty input", () => {
		const { parent, input, labels, onChange } = setup("home, work, phone");

		parent.querySelector<HTMLButtonElement>('[aria-label="Remove work"]')?.click();
		expect(labels()).toEqual(["home", "phone"]);
		expect(onChange).toHaveBeenLastCalledWith("home, phone");

		press(input, "Backspace");
		expect(labels()).toEqual(["home"]);
		expect(onChange).toHaveBeenLastCalledWith("home");
	});

	it("removes one chip per Backspace press, not while the key is held after clearing the text", () => {
		const { input, labels } = setup("home, work, phone");

		press(input, "Backspace", { repeat: true });

		expect(labels()).toEqual(["home", "work", "phone"]);
	});

	it("leaves Enter to an open suggestion list", () => {
		const { input, labels } = setup();
		document.body.createDiv({ cls: "suggestion-container" });
		type(input, "ph");

		const event = press(input, "Enter");

		expect(labels()).toEqual(["home", "work"]);
		expect(event.defaultPrevented).toBe(false);
	});

	it("keeps focus in the input when a remove button is pressed, so a typed value cannot swallow the click", () => {
		const { parent, input, labels } = setup();
		type(input, "errands");
		const remove = parent.querySelector<HTMLButtonElement>('[aria-label="Remove home"]');
		const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

		remove?.dispatchEvent(press);
		remove?.click();

		expect(press.defaultPrevented).toBe(true);
		expect(labels()).toEqual(["work"]);
		expect(input.value).toBe("errands");
	});

	it("keeps repeated stored values, and does not repeat a typed value that is already a chip", () => {
		const { input, chips, onChange } = setup("home, home");

		type(input, "home");

		expect(chips.getItems()).toEqual(["home", "home"]);
		expect(onChange).toHaveBeenLastCalledWith("home, home");
	});

	it("replaces its chips from outside without reporting a change", () => {
		const { chips, labels, onChange } = setup();

		chips.setValue("a, b");

		expect(labels()).toEqual(["a", "b"]);
		expect(chips.getValue()).toBe("a, b");
		expect(onChange).not.toHaveBeenCalled();
	});

	it("labels a wikilink with its alias or note name", () => {
		expect(taskModalListChipLabel("[[People/Chuck Norris]]")).toBe("Chuck Norris");
		expect(taskModalListChipLabel("[[People/Chuck Norris|Chuck]]")).toBe("Chuck");
		expect(taskModalListChipLabel("plain")).toBe("plain");
	});
});

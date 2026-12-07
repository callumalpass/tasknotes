import { setIcon } from "obsidian";
import { parseListUserFieldInput } from "./taskModalUserFields";

export interface TaskModalListChipsOptions {
	input: HTMLInputElement;
	/** Comma-separated, as the form stores it. */
	value: string;
	removeLabel: (item: string) => string;
	/** Receives the comma-separated value, including any text still being typed. */
	onChange: (value: string) => void;
	normalize?: (item: string) => string;
}

export interface TaskModalListChips {
	getValue(): string;
	getItems(): string[];
	/** Replaces the chips without calling onChange. */
	setValue(value: string): void;
}

const chipLists = new WeakMap<HTMLInputElement, TaskModalListChips>();

export function getTaskModalListChips(input: HTMLInputElement): TaskModalListChips | undefined {
	return chipLists.get(input);
}

/** Values already chosen in a list field, so suggestions can leave them out. */
export function getTaskModalListSelection(input: HTMLInputElement): string[] {
	return chipLists.get(input)?.getItems() ?? [];
}

/** Shows the value in a plain or list input, leaving it untouched when it already holds that value. */
export function syncTaskModalInputValue(input: HTMLInputElement, value: string): void {
	const chips = chipLists.get(input);
	if (chips) {
		if (chips.getValue() !== value) chips.setValue(value);
	} else if (input.value !== value) {
		input.value = value;
	}
}

const WIKILINK = /^\[\[([^\]]+)\]\]$/;

/** The text a chip shows: a wikilink's alias, else its note name. */
export function taskModalListChipLabel(item: string): string {
	const link = WIKILINK.exec(item);
	if (!link) return item;
	const [target, alias] = link[1].split("|");
	return (alias ?? target.split("/").pop() ?? target).trim();
}

/** Shows each value of a comma-separated field as a removable chip; the input keeps only the value being typed. */
export function attachTaskModalListChips(options: TaskModalListChipsOptions): TaskModalListChips {
	const { input, removeLabel, onChange } = options;
	const normalize = options.normalize ?? ((item: string) => item);
	let items: string[] = [];

	const parent = input.parentElement;
	if (!parent) throw new Error("A list field needs a parent element");
	const field = parent.createDiv({ cls: "tn-list-chips" });
	parent.insertBefore(field, input);
	field.appendChild(input);
	input.classList.add("tn-list-chips__input");
	input.setAttribute("autocapitalize", "none");
	field.addEventListener("mousedown", (event) => {
		if (event.target === field) {
			event.preventDefault();
			input.focus();
		}
	});

	const compose = () => {
		const draft = input.value.trim();
		return (draft && !items.includes(draft) ? [...items, draft] : items).join(", ");
	};
	const emit = () => onChange(compose());

	const add = (raw: string) => {
		const item = normalize(raw.trim()).trim();
		if (item && !items.includes(item)) items.push(item);
	};

	const placeholder = input.placeholder;
	const render = () => {
		input.placeholder = items.length > 0 ? "" : placeholder;
		field.querySelectorAll(".tn-list-chips__chip").forEach((chip) => chip.remove());
		items.forEach((item, index) => {
			const chip = field.createSpan({
				cls: WIKILINK.test(item) ? "tn-list-chips__chip tn-list-chips__chip--link" : "tn-list-chips__chip",
				attr: { title: item },
			});
			chip.createSpan({ cls: "tn-list-chips__label", text: taskModalListChipLabel(item) });
			const remove = chip.createEl("button", {
				cls: "clickable-icon tn-list-chips__remove",
				attr: { type: "button", "aria-label": removeLabel(item) },
			});
			setIcon(remove, "x");
			// Keeps the input focused, so a blur commit does not re-render and drop this click.
			remove.addEventListener("mousedown", (event) => event.preventDefault());
			remove.addEventListener("click", () => {
				items.splice(index, 1);
				render();
				emit();
				input.focus();
			});
			field.insertBefore(chip, input);
		});
	};

	const commitDraft = () => {
		const draft = input.value.trim();
		// A link still being typed stays text until its suggestion is picked or it is closed.
		if (!draft || (draft.startsWith("[[") && !WIKILINK.test(draft))) return false;
		add(input.value);
		input.value = "";
		render();
		return true;
	};

	input.addEventListener("input", () => {
		const parts = input.value.split(",");
		const draft = parts[parts.length - 1].trimStart();
		if (parts.length > 1) {
			parts.slice(0, -1).forEach(add);
			render();
		}
		if (input.value !== draft) input.value = draft;
		emit();
	});
	input.addEventListener("keydown", (event) => {
		if (event.isComposing) return;
		if (
			event.key === "Enter" &&
			!input.ownerDocument.querySelector(".suggestion-container") &&
			commitDraft()
		) {
			event.preventDefault();
			emit();
		} else if (event.key === "Backspace" && !event.repeat && input.value === "" && items.length > 0) {
			event.preventDefault();
			items.pop();
			render();
			emit();
		}
	});
	input.addEventListener("blur", () => {
		if (commitDraft()) emit();
	});

	const chips: TaskModalListChips = {
		getValue: compose,
		getItems: () => [...items],
		setValue(value: string) {
			items = parseListUserFieldInput(value)
				.map((item) => normalize(item).trim())
				.filter((item) => item.length > 0);
			input.value = "";
			render();
		},
	};
	chips.setValue(options.value);
	chipLists.set(input, chips);
	return chips;
}

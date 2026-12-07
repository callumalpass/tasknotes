import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { App, Setting } from "obsidian";
import TaskNotesPlugin from "../main";
import { sanitizeTags } from "../utils/helpers";
import { attachTaskModalListChips } from "./taskModalListChips";
import { ContextSuggest, TagSuggest } from "./taskModalSuggests";

export interface TaskModalMetadataFieldContext {
	app: App;
	plugin: TaskNotesPlugin;
	translate: (key: MessageDescriptor, params?: Record<string, string | number>) => string;
	attachMobileKeyboardScrollGuard: (input: HTMLInputElement) => void;
}

export interface CreateTaskModalTextFieldOptions {
	container: HTMLElement;
	value: string;
	onChange: (value: string) => void;
}

export function taskModalListChipRemoveLabel(
	translate: TaskModalMetadataFieldContext["translate"],
	item: string
): string {
	return translate(msg({ message: "Remove {item}", context: "modals.task.listChips.remove" }), { item });
}

export interface CreateTaskModalTimeEstimateFieldOptions {
	container: HTMLElement;
	value: number;
	/** Receives null when the text is not a duration. */
	onChange: (value: number | null) => void;
}

const TIME_ESTIMATE_PART = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)(?![a-z])/gi;

/** Minutes for "45", "1h", "1.5h", "1h 30m" or "1:30"; null when the text is not a duration. */
export function parseTaskModalTimeEstimate(value: string): number | null {
	const text = value.trim();
	if (!text) return 0;
	if (/^\d+$/.test(text)) return parseInt(text, 10);

	const clock = /^(\d+):([0-5]\d)$/.exec(text);
	if (clock) return parseInt(clock[1], 10) * 60 + parseInt(clock[2], 10);

	let minutes = 0;
	const unparsed = text.replace(TIME_ESTIMATE_PART, (_match, amount: string, unit: string) => {
		minutes += parseFloat(amount) * (unit.toLowerCase().startsWith("h") ? 60 : 1);
		return "";
	});
	return unparsed.trim() || minutes === 0 ? null : Math.round(minutes);
}

export function formatTaskModalTimeEstimate(minutes: number): string {
	return minutes > 0 ? minutes.toString() : "";
}

export function createTaskModalContextsField(
	context: TaskModalMetadataFieldContext,
	options: CreateTaskModalTextFieldOptions
): HTMLInputElement {
	let inputEl: HTMLInputElement | null = null;
	const setting = new Setting(options.container);
	setting.setName(context.translate(msg({ message: "Contexts", context: "modals.task.contextsLabel" }))).addText((text) => {
		text.setPlaceholder(context.translate(msg({ message: "Add contexts", context: "modals.task.contextsPlaceholder" })));

		inputEl = text.inputEl;
		context.attachMobileKeyboardScrollGuard(text.inputEl);
		attachTaskModalListChips({
			input: text.inputEl,
			value: options.value,
			removeLabel: (item) => taskModalListChipRemoveLabel(context.translate, item),
			onChange: options.onChange,
		});
		new ContextSuggest(context.app, text.inputEl, context.plugin);
	});

	if (!inputEl) {
		throw new Error("Failed to create contexts input");
	}
	return inputEl;
}

export function createTaskModalTagsField(
	context: TaskModalMetadataFieldContext,
	options: CreateTaskModalTextFieldOptions
): HTMLInputElement {
	let inputEl: HTMLInputElement | null = null;
	const setting = new Setting(options.container);
	setting.setName(context.translate(msg({ message: "Tags", context: "modals.task.tagsLabel" }))).addText((text) => {
		text.setPlaceholder(context.translate(msg({ message: "Add tags", context: "modals.task.tagsPlaceholder" })));

		inputEl = text.inputEl;
		context.attachMobileKeyboardScrollGuard(text.inputEl);
		attachTaskModalListChips({
			input: text.inputEl,
			value: options.value,
			removeLabel: (item) => taskModalListChipRemoveLabel(context.translate, item),
			onChange: (value) => options.onChange(sanitizeTags(value)),
			normalize: sanitizeTags,
		});
		new TagSuggest(context.app, text.inputEl, context.plugin);
	});

	if (!inputEl) {
		throw new Error("Failed to create tags input");
	}
	return inputEl;
}

export function createTaskModalTimeEstimateField(
	context: TaskModalMetadataFieldContext,
	options: CreateTaskModalTimeEstimateFieldOptions
): HTMLInputElement {
	let inputEl: HTMLInputElement | null = null;
	const setting = new Setting(options.container)
		.setName(context.translate(msg({ message: "Time estimate", context: "modals.task.timeEstimateLabel" })))
		.addText((text) => {
			text.setPlaceholder(context.translate(msg({ message: "Add estimate", context: "modals.task.timeEstimatePlaceholder" })))
				.setValue(formatTaskModalTimeEstimate(options.value))
				.onChange((value) => {
					options.onChange(parseTaskModalTimeEstimate(value));
				});

			inputEl = text.inputEl;
			context.attachMobileKeyboardScrollGuard(text.inputEl);
			// Show what will be saved: "1h" becomes "60" once the field is left.
			text.inputEl.addEventListener("blur", () => {
				const minutes = parseTaskModalTimeEstimate(text.inputEl.value);
				if (minutes !== null) text.inputEl.value = formatTaskModalTimeEstimate(minutes);
			});
		});

	// The unit follows the field on the same line
	setting.controlEl.addClass("task-modal__estimate-control");
	setting.controlEl.createSpan({
		cls: "task-modal__estimate-unit",
		text: context.translate(msg({ message: "min", context: "modals.task.timeEstimateUnit" })),
	});

	if (!inputEl) {
		throw new Error("Failed to create time estimate input");
	}
	return inputEl;
}

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { App, Modal, Setting } from "obsidian";
import {
	composeDependencyGap,
	MAX_DEPENDENCY_GAP_VALUE,
	type DependencyGapUnit,
	type StructuredGap,
} from "../utils/dependencyUtils";

const DEPENDENCY_GAP_UNIT_LABELS: Record<DependencyGapUnit, MessageDescriptor> = {
	days: msg({ message: "days", context: "settings.defaults.reminders.units.days" }),
	weeks: msg({ message: "weeks", context: "modals.task.dependencies.gap.units.weeks" }),
	hours: msg({ message: "hours", context: "settings.defaults.reminders.units.hours" }),
};

export class DependencyLagModal extends Modal {
	/** `onSave` receives undefined when the entry composes no duration, which removes the lag. */
	constructor(
		app: App,
		private readonly translate: (key: MessageDescriptor) => string,
		private readonly current: StructuredGap | null,
		private readonly onSave: (gap: string | undefined) => void
	) {
		super(app);
	}

	onOpen(): void {
		const lagLabel = this.translate(msg({ message: "Lag", context: "modals.task.dependencies.gap.label" }));
		this.setTitle(lagLabel);
		this.containerEl.addClass("tasknotes-plugin");

		const field = new Setting(this.contentEl).setDesc(
				this.translate(
					msg({
						message: "Time to wait after the linked task starts or finishes, kept for scheduling. Blocking does not wait for it. Leave empty for none.",
						context: "modals.task.dependencies.gap.description",
					})
				)
			);
		field.settingEl.addClass("tn-dependency-lag-modal__field");

		const valueInput = field.controlEl.createEl("input", {
			cls: "task-dependency-gap-value",
			type: "number",
			value: this.current ? String(this.current.value) : "",
			attr: { "aria-label": lagLabel, min: "0", max: String(MAX_DEPENDENCY_GAP_VALUE), step: "1", placeholder: "0" },
		});
		valueInput.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				save();
			}
		});
		const unitSelect = field.controlEl.createEl("select", {
			cls: "dropdown task-dependency-gap-unit",
			attr: { "aria-label": lagLabel },
		});
		for (const [unit, label] of Object.entries(DEPENDENCY_GAP_UNIT_LABELS)) {
			unitSelect.createEl("option", { value: unit, text: this.translate(label) });
		}
		unitSelect.value = this.current?.unit ?? "days";
		valueInput.addEventListener("input", () => valueInput.setCustomValidity(""));
		const save = () => {
			const value = Number(valueInput.value);
			const max = MAX_DEPENDENCY_GAP_VALUE;
			const gap = composeDependencyGap(value, unitSelect.value as DependencyGapUnit);
			if (!gap && value !== 0) {
				valueInput.setCustomValidity(
					this.translate(
						msg({
							message: `Enter a whole number from 0 to ${max}.`,
							context: "modals.task.dependencies.gap.invalid",
						})
					)
				);
				valueInput.reportValidity();
				return;
			}
			this.onSave(gap);
			this.close();
		};

		new Setting(this.contentEl)
			.addButton((button) =>
				button
					.setButtonText(this.translate(msg({ message: "Cancel", context: "common.cancel" })))
					.onClick(() => this.close())
			)
			.addButton((button) =>
				button
					.setButtonText(this.translate(msg({ message: "Save", context: "common.save" })))
					.setCta()
					.onClick(save)
			);

		window.setTimeout(() => valueInput.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

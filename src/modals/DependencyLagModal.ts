import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { App, Modal, Setting } from "obsidian";
import {
	composeDependencyGap,
	type DependencyGapUnit,
	type StructuredGap,
} from "../utils/dependencyUtils";

const DEPENDENCY_GAP_UNIT_LABELS: Record<DependencyGapUnit, MessageDescriptor> = {
	days: msg({ message: "days", context: "settings.defaults.reminders.units.days" }),
	weeks: msg({ message: "weeks", context: "modals.task.dependencies.gap.units.weeks" }),
	hours: msg({ message: "hours", context: "settings.defaults.reminders.units.hours" }),
};

export class DependencyLagModal extends Modal {
	private valueInput: HTMLInputElement | undefined;
	private unitSelect: HTMLSelectElement | undefined;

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
		this.modalEl.addClass("tn-dependency-lag-modal");

		const field = new Setting(this.contentEl).setDesc(
				this.translate(
					msg({
						message: "Time to wait after the linked task starts or finishes. Leave empty for none.",
						context: "modals.task.dependencies.gap.description",
					})
				)
			);
		field.settingEl.addClass("tn-dependency-lag-modal__field");

		const valueInput = field.controlEl.createEl("input", {
			cls: "task-dependency-gap-value",
			type: "number",
			value: this.current ? String(this.current.value) : "",
			attr: { "aria-label": lagLabel, min: "0", max: "100000", step: "1", placeholder: "0" },
		});
		valueInput.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				this.save();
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
		this.valueInput = valueInput;
		this.unitSelect = unitSelect;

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
					.onClick(() => this.save())
			);

		window.setTimeout(() => valueInput.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private save(): void {
		if (!this.valueInput || !this.unitSelect) return;
		this.onSave(
			composeDependencyGap(Number(this.valueInput.value), this.unitSelect.value as DependencyGapUnit)
		);
		this.close();
	}
}

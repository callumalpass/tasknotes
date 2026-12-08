import { getConfiguredVaultTimeZone, parseVaultDateOption } from "../utils/vaultTime";
import { applyModalShell } from "../ui/kit/modal";
import { msg } from "@lingui/core/macro";
import { App, Modal, Notice, Setting, setIcon } from "obsidian";
import type { EmbeddableMarkdownEditor } from "../editor/EmbeddableMarkdownEditor";
import { TimeEntry, TaskInfo } from "../types";
import type TaskNotesPlugin from "../main";
import { MessageDescriptor } from "../i18n";
import { getPluginCalendarLocale } from "../components/CustomRecurrenceModal";
import { formatDateLabel } from "../utils/dateUtils";
import { createTaskModalMarkdownEditor } from "./taskModalEditorAdapter";

export class TimeEntryEditorModal extends Modal {
	private plugin: TaskNotesPlugin;
	private task: TaskInfo;
	private timeEntries: TimeEntry[];
	private focusedEntry: TimeEntry | undefined;
	private onSave: (timeEntries: TimeEntry[]) => void;
	private translate: (key: MessageDescriptor, variables?: Record<string, unknown>) => string;
	private entriesContainerEl: HTMLElement;
	private keyboardHandler: ((e: KeyboardEvent) => void) | null = null;
	private totalEl: HTMLElement | null = null;
	private descriptionEditors: EmbeddableMarkdownEditor[] = [];

	constructor(
		app: App,
		plugin: TaskNotesPlugin,
		task: TaskInfo,
		onSave: (timeEntries: TimeEntry[]) => void,
		focusedEntryIndex?: number
	) {
		super(app);
		applyModalShell(this);
		this.plugin = plugin;
		this.task = task;
		// Create a working copy of time entries
		this.timeEntries = JSON.parse(JSON.stringify(task.timeEntries || []));
		this.focusedEntry = focusedEntryIndex === undefined ? undefined : this.timeEntries[focusedEntryIndex];
		this.onSave = onSave;
		this.translate = plugin.i18n.translate.bind(plugin.i18n);
	}

	onOpen() {
		const { contentEl } = this;
		this.cleanupDescriptionEditors();
		contentEl.empty();
		contentEl.addClass("time-entry-editor-modal");

		// Modal title
		this.titleEl.setText(
			this.translate(msg({ message: "Time Entries - {taskTitle}", context: "modals.timeEntryEditor.title" }), { taskTitle: this.task.title })
		);

		// Add global keyboard shortcut handler for CMD/Ctrl+Enter
		if (this.keyboardHandler) {
			this.containerEl.removeEventListener("keydown", this.keyboardHandler);
		}

		this.keyboardHandler = (e: KeyboardEvent) => {
			if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				this.save();
			}
		};
		this.containerEl.addEventListener("keydown", this.keyboardHandler);

		// Create container for entries
		this.entriesContainerEl = contentEl.createDiv({ cls: "time-entry-editor-modal__entries" });

		this.renderEntries();
		this.entriesContainerEl
			.querySelector(".time-entry-editor-modal__entry.is-focused")
			?.scrollIntoView({ block: "center" });

		// Add new entry button
		const addButtonContainer = contentEl.createDiv({
			cls: "time-entry-editor-modal__add-button-container",
		});
		const addButton = addButtonContainer.createEl("button", {
			text: this.translate(msg({ message: "Add time entry", context: "modals.timeEntryEditor.addEntry" })),
			cls: "mod-cta",
		});
		addButton.addEventListener("click", () => this.addNewEntry());

		// Footer with total time and actions
		const footer = contentEl.createDiv({ cls: "time-entry-editor-modal__footer" });

		this.totalEl = footer.createDiv({
			cls: "time-entry-editor-modal__total",
		});
		this.updateTotalDisplay();

		const buttonContainer = footer.createDiv({ cls: "time-entry-editor-modal__buttons" });

		const cancelButton = buttonContainer.createEl("button", {
			text: this.translate(msg({ message: "Cancel", context: "common.cancel" })),
		});
		cancelButton.addEventListener("click", () => this.close());

		const saveButton = buttonContainer.createEl("button", {
			text: this.translate(msg({ message: "Save", context: "common.save" })),
			cls: "mod-cta",
		});
		saveButton.addEventListener("click", () => this.save());
	}

	private renderEntries() {
		this.cleanupDescriptionEditors();
		this.entriesContainerEl.empty();

		if (this.timeEntries.length === 0) {
			this.entriesContainerEl.createDiv({
				cls: "time-entry-editor-modal__empty",
				text: this.translate(msg({ message: "No time entries yet", context: "modals.timeEntryEditor.noEntries" })),
			});
			return;
		}

		// Sort entries by start time (newest first)
		const sortedEntries = [...this.timeEntries].sort((a, b) => {
			return new Date(b.startTime).getTime() - new Date(a.startTime).getTime();
		});

		sortedEntries.forEach((entry) => {
			// Find original index in unsorted array
			const idx = this.timeEntries.indexOf(entry);
			this.renderEntry(entry, idx);
		});
	}

	private renderEntry(entry: TimeEntry, index: number) {
		const entryEl = this.entriesContainerEl.createDiv({
			cls: "time-entry-editor-modal__entry",
		});
		entryEl.toggleClass("is-focused", entry === this.focusedEntry);

		// Entry header with delete button
		const headerEl = entryEl.createDiv({ cls: "time-entry-editor-modal__entry-header" });

		const dateStr = this.formatEntryDate(entry.startTime);
		headerEl.createSpan({
			cls: "time-entry-editor-modal__entry-date",
			text: dateStr,
		});

		const deleteButton = headerEl.createEl("button", {
			cls: "time-entry-editor-modal__delete-button",
			attr: { "aria-label": this.translate(msg({ message: "Delete entry", context: "modals.timeEntryEditor.deleteEntry" })) },
		});
		setIcon(deleteButton, "trash-2");
		deleteButton.addEventListener("click", () => this.deleteEntry(index));

		// Time inputs
		const timeContainer = entryEl.createDiv({ cls: "time-entry-editor-modal__time-container" });

		// Start time input
		const startSetting = new Setting(timeContainer).setName(
			this.translate(msg({ message: "Start time", context: "modals.timeEntryEditor.startTime" }))
		);

		const startInput = startSetting.controlEl.createEl("input", {
			type: "datetime-local",
			cls: "time-entry-editor-modal__datetime-input",
		});
		startInput.value = this.formatDateTimeForInput(parseVaultDateOption(entry.startTime));
		startInput.addEventListener("change", () => {
			const newDate = parseVaultDateOption(startInput.value);
			if (!isNaN(newDate.getTime())) {
				entry.startTime = newDate.toISOString();
				this.updateTotalDisplay();
			}
		});

		// End time input
		const endSetting = new Setting(timeContainer).setName(
			this.translate(msg({ message: "End time (leave empty if still running)", context: "modals.timeEntryEditor.endTime" }))
		);

		const endInput = endSetting.controlEl.createEl("input", {
			type: "datetime-local",
			cls: "time-entry-editor-modal__datetime-input",
		});
		if (entry.endTime) {
			endInput.value = this.formatDateTimeForInput(parseVaultDateOption(entry.endTime));
		}
		endInput.addEventListener("change", () => {
			if (endInput.value) {
				const newDate = parseVaultDateOption(endInput.value);
				if (!isNaN(newDate.getTime())) {
					entry.endTime = newDate.toISOString();
					this.updateTotalDisplay();
				}
			} else {
				entry.endTime = undefined;
				this.updateTotalDisplay();
			}
		});

		// Description
		const descriptionSetting = new Setting(timeContainer).setName(
			this.translate(msg({ message: "Description", context: "modals.timeEntryEditor.description" }))
		);
		descriptionSetting.settingEl.addClass("time-entry-editor-modal__description-setting");

		const editorContainer = descriptionSetting.controlEl.createDiv({
			cls: "time-entry-editor-modal__description-editor-container",
		});

		this.renderLazyDescriptionEditor(entry, editorContainer);
	}

	private renderLazyDescriptionEditor(entry: TimeEntry, editorContainer: HTMLElement): void {
		const textarea = editorContainer.createEl("textarea", {
			cls: "time-entry-editor-modal__description-editor-fallback",
			placeholder: this.translate(msg({ message: "What did you work on?", context: "modals.timeEntryEditor.descriptionPlaceholder" })),
		});
		textarea.value = entry.description || "";

		textarea.addEventListener("input", () => {
			entry.description = textarea.value || undefined;
		});

		textarea.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				this.save();
			} else if (e.key === "Escape") {
				e.preventDefault();
				this.close();
			}
		});

		let hydrated = false;
		const hydrateMarkdownEditor = () => {
			if (hydrated) {
				return;
			}
			hydrated = true;

			entry.description = textarea.value || undefined;
			editorContainer.empty();

			const editor = this.createDescriptionMarkdownEditor(entry, editorContainer);
			if (editor) {
				this.descriptionEditors.push(editor);
			}
			this.focusDescriptionEditor(editorContainer);
		};

		textarea.addEventListener("focus", hydrateMarkdownEditor, { once: true });
	}

	private createDescriptionMarkdownEditor(
		entry: TimeEntry,
		editorContainer: HTMLElement
	): EmbeddableMarkdownEditor | null {
		const editor = createTaskModalMarkdownEditor(this.app, editorContainer, {
			value: entry.description || "",
			placeholder: this.translate(msg({ message: "What did you work on?", context: "modals.timeEntryEditor.descriptionPlaceholder" })),
			cls: "time-entry-editor-modal__description-editor",
			onChange: (value) => {
				entry.description = value || undefined;
			},
			onSubmit: () => this.save(),
			onEscape: () => this.close(),
			onTab: () => false,
		});

		return editor;
	}

	private focusDescriptionEditor(editorContainer: HTMLElement): void {
		window.setTimeout(() => {
			const focusTarget = editorContainer.querySelector<HTMLElement>(".cm-content, textarea");
			focusTarget?.focus();
		}, 0);
	}

	private cleanupDescriptionEditors(): void {
		this.descriptionEditors.forEach((editor) => editor.destroy());
		this.descriptionEditors = [];
	}

	private updateTotalDisplay(): void {
		if (!this.totalEl) {
			return;
		}

		const totalMinutes = this.calculateTotalMinutes();
		const totalHours = Math.floor(totalMinutes / 60);
		const remainingMinutes = totalMinutes % 60;
		const totalText =
			totalHours > 0
				? this.translate(msg({ message: "{hours}h {minutes}m total", context: "modals.timeEntryEditor.totalTime" }), {
						hours: totalHours.toString(),
						minutes: remainingMinutes.toString(),
					})
				: this.translate(msg({ message: "{minutes}m total", context: "modals.timeEntryEditor.totalMinutes" }), {
						minutes: totalMinutes.toString(),
					});

		this.totalEl.setText(totalText);
	}

	private calculateDuration(entry: TimeEntry): number {
		if (!entry.endTime) {
			// Entry is still running, calculate from start to now
			const now = new Date();
			const start = new Date(entry.startTime);
			return Math.round((now.getTime() - start.getTime()) / 60000);
		}
		const start = new Date(entry.startTime);
		const end = new Date(entry.endTime);
		return Math.round((end.getTime() - start.getTime()) / 60000);
	}

	private calculateTotalMinutes(): number {
		return this.timeEntries.reduce((total, entry) => {
			const duration = this.calculateDuration(entry);
			return total + duration;
		}, 0);
	}

	private addNewEntry() {
		const now = new Date();
		const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

		const newEntry: TimeEntry = {
			startTime: oneHourAgo.toISOString(),
			endTime: now.toISOString(),
			description: "",
		};

		this.timeEntries.push(newEntry);
		this.renderEntries();
		this.updateTotalDisplay();
	}

	private deleteEntry(index: number) {
		this.timeEntries.splice(index, 1);
		this.renderEntries();
		this.updateTotalDisplay();
	}

	private formatEntryDate(startTime: string): string {
		const startDate = parseVaultDateOption(startTime);
		if (this.plugin.settings?.dateDisplayFormat === "iso") {
			return formatDateLabel(startDate, this.plugin.settings);
		}
		const date = new Date(startDate.getTime());
		const options: Intl.DateTimeFormatOptions = {
			timeZone: getConfiguredVaultTimeZone(),
		};
		const locale = getPluginCalendarLocale(this.plugin);
		try {
			return date.toLocaleDateString(locale, options);
		} catch {
			return date.toLocaleDateString(undefined, options);
		}
	}

	private formatDateTimeForInput(date: Date): string {
		// Format for datetime-local input: YYYY-MM-DDTHH:mm
		const year = date.getFullYear();
		const month = String(date.getMonth() + 1).padStart(2, "0");
		const day = String(date.getDate()).padStart(2, "0");
		const hours = String(date.getHours()).padStart(2, "0");
		const minutes = String(date.getMinutes()).padStart(2, "0");
		return `${year}-${month}-${day}T${hours}:${minutes}`;
	}

	private save() {
		// Validate entries
		for (const entry of this.timeEntries) {
			if (!entry.startTime) {
				new Notice(this.translate(msg({ message: "Start time is required", context: "modals.timeEntryEditor.validation.missingStartTime" })));
				return;
			}

			if (entry.endTime) {
				const start = new Date(entry.startTime);
				const end = new Date(entry.endTime);
				if (end <= start) {
					new Notice(this.translate(msg({ message: "End time must be after start time", context: "modals.timeEntryEditor.validation.endBeforeStart" })));
					return;
				}
			}
		}

		const sanitizedEntries = this.timeEntries.map((entry) => {
			const sanitizedEntry = { ...entry };
			delete sanitizedEntry.duration;
			return sanitizedEntry;
		});
		this.onSave(sanitizedEntries);
		this.close();
	}

	onClose() {
		this.cleanupDescriptionEditors();
		this.totalEl = null;

		// Clean up keyboard handler
		if (this.keyboardHandler) {
			this.containerEl.removeEventListener("keydown", this.keyboardHandler);
			this.keyboardHandler = null;
		}

		const { contentEl } = this;
		contentEl.empty();
	}
}

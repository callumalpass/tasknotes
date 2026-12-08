import { TimeEntryEditorModal } from "../../../src/modals/TimeEntryEditorModal";
import { createTaskModalMarkdownEditor } from "../../../src/modals/taskModalEditorAdapter";
import { createI18nService } from "../../../src/i18n";
import { setVaultTimeZone } from "../../../src/utils/vaultTime";
import { PluginFactory, TaskFactory, TimeEntryFactory } from "../../helpers/mock-factories";

jest.mock("../../../src/modals/taskModalEditorAdapter", () => ({
	createTaskModalMarkdownEditor: jest.fn(),
}));

describe("TimeEntryEditorModal", () => {
	const createTaskModalMarkdownEditorMock = createTaskModalMarkdownEditor as jest.MockedFunction<
		typeof createTaskModalMarkdownEditor
	>;
	const originalNavigatorLanguage = Object.getOwnPropertyDescriptor(
		window.navigator,
		"language"
	);

	function setNavigatorLanguage(language: string) {
		Object.defineProperty(window.navigator, "language", {
			configurable: true,
			value: language,
		});
	}

	function focusFirstDescriptionEditor(modal: TimeEntryEditorModal) {
		const textarea = modal.contentEl.querySelector<HTMLTextAreaElement>(
			".time-entry-editor-modal__description-editor-fallback"
		);
		expect(textarea).not.toBeNull();

		textarea?.dispatchEvent(new Event("focus"));
		expect(createTaskModalMarkdownEditorMock).toHaveBeenCalled();

		return createTaskModalMarkdownEditorMock.mock.calls[
			createTaskModalMarkdownEditorMock.mock.calls.length - 1
		][2];
	}

	beforeEach(() => {
		jest.clearAllMocks();
	});

	afterEach(() => {
		delete (Element.prototype as Partial<Element>).scrollIntoView;
		setVaultTimeZone(undefined);
		createI18nService();
		if (originalNavigatorLanguage) {
			Object.defineProperty(window.navigator, "language", originalNavigatorLanguage);
		} else {
			delete (window.navigator as { language?: string }).language;
		}
	});

	it("saves description updates from the lightweight description field", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({
			timeEntries: [TimeEntryFactory.createEntry({ description: "Initial work" })],
		});
		const onSave = jest.fn();

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, onSave);
		modal.onOpen();

		const textarea = modal.contentEl.querySelector<HTMLTextAreaElement>(
			".time-entry-editor-modal__description-editor-fallback"
		);
		expect(textarea).not.toBeNull();
		expect(createTaskModalMarkdownEditorMock).not.toHaveBeenCalled();

		if (textarea) {
			textarea.value = "Worked on #learning";
			textarea.dispatchEvent(new Event("input"));
		}
		(modal as any).save();

		expect(onSave).toHaveBeenCalledWith([
			expect.objectContaining({ description: "Worked on #learning" }),
		]);
	});

	it("saves description updates coming from the lazily hydrated markdown editor", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({
			timeEntries: [TimeEntryFactory.createEntry({ description: "Initial work" })],
		});
		const onSave = jest.fn();

		createTaskModalMarkdownEditorMock.mockReturnValue({
			destroy: jest.fn(),
		} as any);

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, onSave);
		modal.onOpen();

		expect(createTaskModalMarkdownEditorMock).not.toHaveBeenCalled();
		const editorOptions = focusFirstDescriptionEditor(modal);
		expect(createTaskModalMarkdownEditorMock).toHaveBeenCalledTimes(1);

		editorOptions.onChange("Worked on #learning");
		(modal as any).save();

		expect(onSave).toHaveBeenCalledWith([
			expect.objectContaining({ description: "Worked on #learning" }),
		]);
	});

	it("marks and scrolls to the entry it was opened on", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({
			timeEntries: [
				TimeEntryFactory.createEntry({ startTime: "2026-12-01T09:00:00.000Z", description: "Older" }),
				TimeEntryFactory.createEntry({ startTime: "2026-12-05T09:00:00.000Z", description: "Newer" }),
			],
		});

		const scrollIntoView = jest.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn(), 0);
		modal.onOpen();

		const focused = modal.contentEl.querySelectorAll(".time-entry-editor-modal__entry.is-focused");
		expect(focused).toHaveLength(1);
		expect(focused[0].querySelector("textarea")?.value).toBe("Older");
		expect(scrollIntoView).toHaveBeenCalledTimes(1);
		expect(scrollIntoView.mock.contexts[0]).toBe(focused[0]);
	});

	it("marks nothing when the entry it was opened on no longer exists", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({ timeEntries: [TimeEntryFactory.createEntry()] });

		const scrollIntoView = jest.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn(), 3);
		modal.onOpen();

		expect(modal.contentEl.querySelectorAll(".is-focused")).toHaveLength(0);
		expect(scrollIntoView).not.toHaveBeenCalled();
	});

	it("keeps the focused entry marked after an older entry is deleted", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({
			timeEntries: [
				TimeEntryFactory.createEntry({ startTime: "2026-12-01T09:00:00.000Z", description: "Older" }),
				TimeEntryFactory.createEntry({ startTime: "2026-12-05T09:00:00.000Z", description: "Newer" }),
			],
		});

		const scrollIntoView = jest.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn(), 1);
		modal.onOpen();
		modal.contentEl
			.querySelectorAll<HTMLButtonElement>(".time-entry-editor-modal__delete-button")[1]
			.click();

		const focused = modal.contentEl.querySelector(".time-entry-editor-modal__entry.is-focused");
		expect(focused?.querySelector("textarea")?.value).toBe("Newer");
		expect(scrollIntoView).toHaveBeenCalledTimes(1);
	});

	it("closes the modal when Escape is pressed inside the markdown editor", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({
			timeEntries: [TimeEntryFactory.createEntry()],
		});

		createTaskModalMarkdownEditorMock.mockReturnValue({
			destroy: jest.fn(),
		} as any);

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn());
		const closeSpy = jest.spyOn(modal, "close").mockImplementation(jest.fn());
		modal.onOpen();

		const editorOptions = focusFirstDescriptionEditor(modal);
		editorOptions.onEscape();

		expect(closeSpy).toHaveBeenCalledTimes(1);
	});

	it("destroys markdown editors before rerendering and when closing", () => {
		const plugin = PluginFactory.createMockPlugin();
		const task = TaskFactory.createTask({
			timeEntries: [TimeEntryFactory.createEntry()],
		});

		const firstEditor = { destroy: jest.fn() } as any;
		const secondEditor = { destroy: jest.fn() } as any;
		const thirdEditor = { destroy: jest.fn() } as any;

		createTaskModalMarkdownEditorMock
			.mockReturnValueOnce(firstEditor)
			.mockReturnValueOnce(secondEditor);

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn());
		modal.onOpen();
		focusFirstDescriptionEditor(modal);

		(modal as any).addNewEntry();

		expect(firstEditor.destroy).toHaveBeenCalledTimes(1);
		expect(createTaskModalMarkdownEditorMock).toHaveBeenCalledTimes(1);

		focusFirstDescriptionEditor(modal);

		modal.onClose();

		expect(secondEditor.destroy).toHaveBeenCalledTimes(1);
		expect(createTaskModalMarkdownEditorMock).toHaveBeenCalledTimes(2);
	});

	it("formats entry date headers with the browser locale rather than the English UI language (#2740)", () => {
		createI18nService({ initialLocale: "en" });
		setNavigatorLanguage("de");
		setVaultTimeZone("Europe/Berlin");

		const plugin = PluginFactory.createMockPlugin({
			settings: {
				dateDisplayFormat: "default",
				calendarViewSettings: { locale: "" },
			},
		});
		const task = TaskFactory.createTask({
			timeEntries: [
				TimeEntryFactory.createEntry({
					startTime: "2026-11-30T10:00:00.000Z",
					endTime: "2026-11-30T11:00:00.000Z",
				}),
			],
		});

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn());
		modal.onOpen();

		const dateEl = modal.contentEl.querySelector(".time-entry-editor-modal__entry-date");
		expect(dateEl?.textContent).toBe("30.11.2026");
	});

	it("prefers an explicit calendarViewSettings.locale over navigator.language and UI language", () => {
		createI18nService({ initialLocale: "en" });
		setNavigatorLanguage("en-US");
		setVaultTimeZone("UTC");

		const plugin = PluginFactory.createMockPlugin({
			settings: {
				dateDisplayFormat: "default",
				calendarViewSettings: { locale: "en-GB" },
			},
		});
		const task = TaskFactory.createTask({
			timeEntries: [
				TimeEntryFactory.createEntry({
					startTime: "2026-11-30T10:00:00.000Z",
					endTime: "2026-11-30T11:00:00.000Z",
				}),
			],
		});

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn());
		modal.onOpen();

		const dateEl = modal.contentEl.querySelector(".time-entry-editor-modal__entry-date");
		expect(dateEl?.textContent).toBe("30/11/2026");
	});

	it("honors ISO dateDisplayFormat and configured vault time zone for entry date headers", () => {
		createI18nService({ initialLocale: "en" });
		setNavigatorLanguage("de");
		setVaultTimeZone("Pacific/Auckland");

		const plugin = PluginFactory.createMockPlugin({
			settings: {
				dateDisplayFormat: "iso",
				calendarViewSettings: { locale: "" },
			},
		});
		const task = TaskFactory.createTask({
			timeEntries: [
				TimeEntryFactory.createEntry({
					startTime: "2026-11-30T23:30:00.000Z",
					endTime: "2026-12-01T00:30:00.000Z",
				}),
			],
		});

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn());
		modal.onOpen();

		const dateEl = modal.contentEl.querySelector(".time-entry-editor-modal__entry-date");
		const startInput = modal.contentEl.querySelector<HTMLInputElement>(
			".time-entry-editor-modal__datetime-input"
		);
		expect(dateEl?.textContent).toBe("2026-12-01");
		expect(startInput?.value).toBe("2026-12-01T12:30");
	});

	it("falls back cleanly when calendarViewSettings.locale is invalid", () => {
		setVaultTimeZone("UTC");

		const plugin = PluginFactory.createMockPlugin({
			settings: {
				dateDisplayFormat: "default",
				calendarViewSettings: { locale: "not_a_valid_locale!!!" },
			},
		});
		const task = TaskFactory.createTask({
			timeEntries: [
				TimeEntryFactory.createEntry({
					startTime: "2026-11-30T10:00:00.000Z",
				}),
			],
		});

		const modal = new TimeEntryEditorModal(plugin.app as any, plugin as any, task, jest.fn());
		expect(() => modal.onOpen()).not.toThrow();

		const dateEl = modal.contentEl.querySelector(".time-entry-editor-modal__entry-date");
		expect(dateEl?.textContent).toBe(
			new Date("2026-11-30T10:00:00.000Z").toLocaleDateString(undefined, { timeZone: "UTC" })
		);
	});
});

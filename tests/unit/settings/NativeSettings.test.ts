import { Platform } from "obsidian";
import { getStarterNoteContent } from "../../../src/bootstrap/starterNote";
import { settingsFixture, flattenSettings, control, page, list } from "../../helpers/native-settings";

describe("Native settings navigation and search", () => {
	test("keeps main's recurring-status and calendar-height controls in native settings", async () => {
		const { plugin, tab } = settingsFixture();
		const definitions = tab.getSettingDefinitions();
		expect(control(definitions, "resetRecurringStatusAfterOccurrence").name).toBe(
			"Reset status after each occurrence"
		);
		expect(control(definitions, "calendarViewSettings.slotHeight").name).toBe("Time slot height");
		await tab.setControlValue("resetRecurringStatusAfterOccurrence", false);
		await tab.setControlValue("calendarViewSettings.slotHeight", 36);
		expect(plugin.settings.resetRecurringStatusAfterOccurrence).toBe(false);
		expect(plugin.settings.calendarViewSettings.slotHeight).toBe(36);
		expect(plugin.saveSettings).toHaveBeenCalledTimes(2);
		await expect(tab.setControlValue("calendarViewSettings.slotHeight", -1)).rejects.toThrow();
		expect(plugin.settings.calendarViewSettings.slotHeight).toBe(36);
	});

	test("mutable lists expose deletion in entry editors and plain rows", () => {
		const { plugin, tab } = settingsFixture();
		plugin.settings.userFields = [
			{ id: "effort", key: "effort", displayName: "Effort", type: "number" },
		];
		plugin.settings.taskCreationDefaults.defaultProjects = "[[Test project]]";
		plugin.settings.taskCreationDefaults.defaultReminders = [
			{
				id: "reminder",
				type: "relative",
				relatedTo: "due",
				offset: 1,
				unit: "hours",
				direction: "before",
				description: "",
			},
		];
		plugin.settings.webhooks = [
			{
				id: "hook",
				url: "",
				events: [],
				active: false,
				secret: "",
				createdAt: "",
				failureCount: 0,
				successCount: 0,
				corsHeaders: true,
			},
		];
		const definitions = tab.getSettingDefinitions();
		for (const heading of ["Statuses", "Priorities", "Custom user fields", "Reminders", "Webhooks"]) {
			const entry = list(definitions, heading).items![0];
			expect(entry).toMatchObject({ type: "page" });
			const deleteAction = "items" in entry
				? entry.items?.find((item) => "action" in item && item.name.startsWith("Delete "))
				: undefined;
			expect(deleteAction).toEqual(expect.objectContaining({ action: expect.any(Function) }));
		}
		const project = list(definitions, "Projects").items![0];
		expect(project).toMatchObject({ name: "[[Test project]]" });
		expect(list(definitions, "Projects").onDelete).toEqual(expect.any(Function));
	});
	test("starter routes name real native settings pages and groups", () => {
		const { tab } = settingsFixture();
		const definitions = tab.getSettingDefinitions();
		for (const name of ["Task files", "Properties", "Task creation", "Form fields", "Appearance & interaction"]) {
			expect(page(definitions, name)).toBeDefined();
			expect(getStarterNoteContent()).toContain(name);
		}
		expect(flattenSettings(definitions).some(item => "heading" in item && item.heading === "Views & base files")).toBe(true);
		expect(getStarterNoteContent()).toContain("Views & base files");
	});

	test("does not expose retired settings", () => {
		const { tab } = settingsFixture();
		const entries = flattenSettings(tab.getSettingDefinitions());
		const keys = entries.flatMap(item => "control" in item && item.control ? [item.control.key] : []);
		for (const retired of [
			"viewsButtonAlignment",
			"disableNoteIndexing",
			"projectAutosuggest.enableFuzzy",
			"calendarViewSettings.defaultShowDueWhenScheduled",
			"calendarViewSettings.defaultShowICSEvents",
		]) {
			expect(keys).not.toContain(retired);
		}
	});

	test("uses inline groups for ordinary preferences while retaining substantial editors", () => {
		const { tab } = settingsFixture();
		const definitions = tab.getSettingDefinitions();
		const time = page(definitions, "Time & reminders");
		expect(time.items?.every((item) => "type" in item && item.type === "group")).toBe(true);
		expect(control(time.items ?? [], "pomodoroWorkDuration")).toBeDefined();
		const creation = page(definitions, "Task creation");
		expect(
			creation.items?.some(
				(item) => "type" in item && item.type === "group" && item.heading === "Defaults"
			)
		).toBe(true);
		expect(page(creation.items ?? [], "Form fields")).toBeDefined();
		expect(page(definitions, "Calendar defaults")).toBeDefined();
		const files = page(definitions, "Task files");
		expect(
			files.items?.some(
				(item) => "type" in item && item.type === "group" && item.heading === "Filenames"
			)
		).toBe(true);
	});

	test("keeps custom-property triggers inline and advanced filters on a detail page", () => {
		const { plugin, tab } = settingsFixture();
		plugin.settings.userFields = [
			{ id: "client", key: "client", displayName: "Client", type: "text" },
		];
		const editor = page(tab.getSettingDefinitions(), "Client");
		const nlp = editor.items?.find((item) => "type" in item && item.type === "group");
		expect(
			nlp && "items" in nlp && control(nlp.items ?? [], "nlp.client.trigger")
		).toBeTruthy();
		expect(page(editor.items ?? [], "Autosuggestion filters (advanced)")).toBeDefined();
		expect(
			editor.items?.some(
				(item) => "type" in item && item.type === "page" && item.name === "NLP trigger:"
			)
		).toBe(false);
	});
	test("preserves every scalar binding inventoried from the v5 beta.3 settings", () => {
		const inventory: string[] = require("../../fixtures/native-settings-coverage.json");
		const { tab } = settingsFixture();
		const entries = flattenSettings(tab.getSettingDefinitions());
		const indexed = new Set(
			entries.flatMap((item) => [
				...("control" in item && item.control ? [item.control.key] : []),
				...("aliases" in item ? (item.aliases ?? []) : []),
			])
		);
		expect(inventory.filter((key) => !indexed.has(key))).toEqual([]);
	});
	test("exposes individual controls before rendering any page, without side effects", () => {
		const { plugin, tab } = settingsFixture();
		const before = JSON.stringify(plugin.settings);
		const definitions = tab.getSettingDefinitions();
		const entries = flattenSettings(definitions);
		expect(entries.filter((item) => "control" in item && item.control).length).toBeGreaterThan(
			200
		);
		expect(
			definitions.filter((item) => "type" in item && item.type === "page").length
		).toBeGreaterThanOrEqual(7);
		expect(entries.some((item) => "name" in item && item.name?.startsWith("settings."))).toBe(
			false
		);
		expect(JSON.stringify(plugin.settings)).toBe(before);
		expect(plugin.saveSettings).not.toHaveBeenCalled();
		expect(tab.containerEl.children).toHaveLength(0);
	});

	test("has stable, unique bindings across repeated indexing", () => {
		const { tab } = settingsFixture();
		const keys = () =>
			flattenSettings(tab.getSettingDefinitions()).flatMap((item) =>
				"control" in item && item.control ? [item.control.key] : []
			);
		const first = keys();
		expect(new Set(first).size).toBe(first.length);
		expect(keys()).toEqual(first);
	});

	test("keeps disabled feature options searchable and updates predicates without rebuilding", async () => {
		const { plugin, tab } = settingsFixture();
		plugin.settings.moveArchivedTasks = false;
		const definitions = tab.getSettingDefinitions();
		const archive = control(definitions, "archiveFolder");
		expect(archive.visible).toBeUndefined();
		expect(archive.searchable).toBeUndefined();
		expect((archive.control.disabled as () => boolean)()).toBe(true);
		await tab.setControlValue("moveArchivedTasks", true);
		expect((archive.control.disabled as () => boolean)()).toBe(false);
	});

	test("keeps templates editable as text and uses pickers for concrete paths", () => {
		const { tab } = settingsFixture();
		const definitions = tab.getSettingDefinitions();
		for (const key of ["tasksFolder", "inlineTaskConvertFolder", "archiveFolder"]) {
			expect(control(definitions, key).control.type).toBe("text");
		}
		expect(control(definitions, "icsIntegration.defaultNoteFolder").control.type).toBe("folder");
		expect(control(definitions, "taskCreationDefaults.bodyTemplate").control.type).toBe("file");
		expect(control(definitions, "commandFileMapping.open-tasks-view").control.type).toBe(
			"file"
		);
		expect(control(definitions, "tasksFolder").aliases).toContain("directory");
	});

	test("saves through the TaskNotes lifecycle, not PluginSettingTab.saveData", async () => {
		const { tab, plugin } = settingsFixture();
		tab.getSettingDefinitions();
		await tab.setControlValue("tasksFolder", "Projects/Tasks");
		expect(plugin.settings.tasksFolder).toBe("Projects/Tasks");
		expect(plugin.saveSettings).toHaveBeenCalled();
		expect(plugin.saveData).not.toHaveBeenCalled();
	});

	test("rejects invalid types, enums, and numeric bounds without changing settings", async () => {
		const { tab, plugin } = settingsFixture();
		tab.getSettingDefinitions();
		const before = plugin.settings.pomodoroWorkDuration;
		await expect(tab.setControlValue("pomodoroWorkDuration", -1)).rejects.toThrow();
		await expect(tab.setControlValue("pomodoroWorkDuration", "25")).rejects.toThrow();
		await expect(tab.setControlValue("taskIdentificationMethod", "invalid")).rejects.toThrow();
		expect(plugin.settings.pomodoroWorkDuration).toBe(before);
		expect(plugin.saveSettings).not.toHaveBeenCalled();
	});

	test("reports save failures rather than resolving as if persisted", async () => {
		const { tab, plugin } = settingsFixture();
		tab.getSettingDefinitions();
		(plugin.saveSettings as jest.Mock).mockRejectedValueOnce(new Error("Disk full"));
		await expect(tab.setControlValue("tasksFolder", "Changed")).rejects.toThrow("Disk full");
		await expect(tab.setControlValue("tasksFolder", "Retry")).resolves.toBeUndefined();
	});

	test("keeps secrets out of search definitions", () => {
		const { tab, plugin } = settingsFixture();
		plugin.settings.apiAuthToken = "SECRET-MUST-NOT-BE-INDEXED";
		const definitions = tab.getSettingDefinitions();
		expect(JSON.stringify(definitions)).not.toContain(plugin.settings.apiAuthToken);
		expect(
			flattenSettings(definitions).some(
				(item) => "name" in item && item.name === "Client secret"
			)
		).toBe(true);
	});

	test("hides desktop-only API configuration on mobile", () => {
		const { tab } = settingsFixture();
		const api = page(tab.getSettingDefinitions(), "HTTP API");
		const original = Platform.isMobile;
		try {
			Object.assign(Platform, { isMobile: true });
			expect((api.visible as () => boolean)()).toBe(false);
		} finally {
			Object.assign(Platform, { isMobile: original });
		}
	});
});

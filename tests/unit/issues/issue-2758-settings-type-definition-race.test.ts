import { TFile } from "obsidian";
import YAML from "yaml";
import { FieldMapper } from "../../../src/services/FieldMapper";
import { MdbaseSpecService } from "../../../src/services/MdbaseSpecService";
import { SettingsLifecycleService } from "../../../src/services/SettingsLifecycleService";
import { DEFAULT_SETTINGS } from "../../../src/settings/defaults";
import { control, flattenSettings, settingsFixture } from "../../helpers/native-settings";

function extractFrontmatter(markdown: string): Record<string, unknown> {
	const match = markdown.match(/^---\n([\s\S]*?)\n---/);
	if (!match) throw new Error("Missing frontmatter");
	return YAML.parse(match[1]) as Record<string, unknown>;
}

function createVaultHarness(initialSettings: Partial<typeof DEFAULT_SETTINGS> = {}, initialFiles: Record<string, string> = {}) {
	const { app, plugin, tab } = settingsFixture();
	Object.assign(plugin.settings, structuredClone(DEFAULT_SETTINGS), initialSettings);
	plugin.fieldMapper = new FieldMapper(plugin.settings.fieldMapping) as never;

	const files = new Map<string, string>(Object.entries(initialFiles));
	const folders = new Set<string>();
	const addParents = (filePath: string) => {
		const parts = filePath.split("/").slice(0, -1);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			folders.add(current);
		}
	};
	for (const filePath of files.keys()) addParents(filePath);

	const adapter = {
		exists: jest.fn((p: string) => Promise.resolve(files.has(p) || folders.has(p))),
		read: jest.fn((p: string) => {
			const content = files.get(p);
			return content === undefined
				? Promise.reject(new Error(`Missing file: ${p}`))
				: Promise.resolve(content);
		}),
		write: jest.fn((p: string, content: string) => {
			files.set(p, content);
			addParents(p);
			return Promise.resolve();
		}),
		rename: jest.fn((from: string, to: string) => {
			const content = files.get(from);
			if (content === undefined) return Promise.reject(new Error(`Missing file: ${from}`));
			files.set(to, content);
			files.delete(from);
			addParents(to);
			return Promise.resolve();
		}),
		remove: jest.fn((p: string) => {
			files.delete(p);
			return Promise.resolve();
		}),
		list: jest.fn((folder: string) => {
			const prefix = folder ? `${folder}/` : "";
			const listedFiles = [...files.keys()].filter(
				(p) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/")
			);
			const listedFolders = [...folders].filter(
				(p) => p.startsWith(prefix) && p !== folder && !p.slice(prefix.length).includes("/")
			);
			return Promise.resolve({ files: listedFiles, folders: listedFolders });
		}),
	};

	Object.assign(app, {
		vault: {
			adapter,
			on: jest.fn().mockReturnValue({}),
			createFolder: jest.fn((p: string) => {
				folders.add(p);
				addParents(p);
				return Promise.resolve();
			}),
			create: jest.fn((p: string, content: string) => {
				files.set(p, content);
				addParents(p);
				return Promise.resolve({ path: p });
			}),
			getAbstractFileByPath: jest.fn((p: string) => (files.has(p) ? new TFile(p) : null)),
			process: jest.fn((file: { path: string }, update: (content: string) => string) => {
				const current = files.get(file.path);
				if (current === undefined) return Promise.reject(new Error(`Missing file: ${file.path}`));
				const next = update(current);
				files.set(file.path, next);
				return Promise.resolve(next);
			}),
		},
	});

	const notices: string[] = [];
	const emitter = {
		on: jest.fn(),
		offref: jest.fn(),
		trigger: jest.fn((event: string, payload?: { message?: string }) => {
			if (event === "user-notice" && payload?.message) notices.push(payload.message);
		}),
	};

	const mdbaseSpecService = new MdbaseSpecService(plugin);
	const settingsLifecycleService = new SettingsLifecycleService(plugin);
	Object.assign(plugin, {
		emitter,
		mdbaseSpecService,
		settingsLifecycleService,
		saveSettingsDataOnly: jest.fn().mockResolvedValue(undefined),
		saveSettings: () => settingsLifecycleService.saveSettings(),
		cacheManager: { updateConfig: jest.fn() },
		dependencyCache: { updateConfig: jest.fn() },
		statusManager: { updateStatuses: jest.fn(), isCompletedStatus: jest.fn() },
		priorityManager: { updatePriorities: jest.fn() },
		injectCustomStyles: jest.fn(),
		notifyDataChanged: jest.fn(),
	});
	settingsLifecycleService.captureCurrentSettings();

	return { plugin, tab, files, mdbaseSpecService, settingsLifecycleService, notices };
}

describe("Issue #2758: multi-part settings with canonical mdbase type definitions enabled", () => {
	it("lets the user switch task identification from tag to property and fill in property fields without reverting", async () => {
		const { plugin, tab, files, mdbaseSpecService, notices } = createVaultHarness({
			enableMdbaseSpec: true,
			taskIdentificationMethod: "tag",
			taskTag: "task",
			taskPropertyName: "",
			taskPropertyValue: "",
		});
		await mdbaseSpecService.initialize();

		const typePath = "_mdbase/types/task.md";
		const initialTypeContent = files.get(typePath);
		expect(initialTypeContent).toBeDefined();

		const definitions = tab.getSettingDefinitions();
		const propertyNameControl = control(definitions, "taskPropertyName");
		const propertyValueControl = control(definitions, "taskPropertyValue");
		const warning = flattenSettings(definitions).find(
			(item) => "render" in item && "visible" in item && item.name === ""
		) as { visible: () => boolean };

		// Step 1: Switch dropdown from Tag to Property while property name is still empty.
		await tab.setControlValue("taskIdentificationMethod", "property");

		expect(plugin.settings.taskIdentificationMethod).toBe("property");
		expect((propertyNameControl.control.disabled as () => boolean)()).toBe(false);
		expect((propertyValueControl.control.disabled as () => boolean)()).toBe(false);
		expect(warning.visible()).toBe(true);
		// Existing valid canonical type stays intact instead of being rewritten with a fallback.
		expect(files.get(typePath)).toBe(initialTypeContent);
		expect(notices).toEqual([]);

		// Step 2: Filling property value first keeps the value and waits for a property name.
		await tab.setControlValue("taskPropertyValue", "task");
		expect(plugin.settings.taskIdentificationMethod).toBe("property");
		expect(plugin.settings.taskPropertyValue).toBe("task");
		expect(files.get(typePath)).toBe(initialTypeContent);

		// Step 3: Entering the property name completes the setting and syncs the canonical type.
		await tab.setControlValue("taskPropertyName", "category");
		expect(plugin.settings.taskIdentificationMethod).toBe("property");
		expect(plugin.settings.taskPropertyName).toBe("category");
		expect(plugin.settings.taskPropertyValue).toBe("task");
		expect(warning.visible()).toBe(false);
		expect(extractFrontmatter(files.get(typePath)!).match).toEqual({
			where: { category: { eq: "task" } },
		});
		expect(notices).toEqual([]);
	});

	it("keeps property mode and the last valid canonical type while clearing and replacing taskPropertyName", async () => {
		const { plugin, tab, files, mdbaseSpecService } = createVaultHarness({
			enableMdbaseSpec: true,
			taskIdentificationMethod: "property",
			taskPropertyName: "category",
			taskPropertyValue: "action",
		});
		await mdbaseSpecService.initialize();
		const typePath = "_mdbase/types/task.md";
		const before = files.get(typePath)!;
		expect(extractFrontmatter(before).match).toEqual({
			where: { category: { eq: "action" } },
		});

		tab.getSettingDefinitions();
		await tab.setControlValue("taskPropertyName", "");

		expect(plugin.settings.taskIdentificationMethod).toBe("property");
		expect(plugin.settings.taskPropertyName).toBe("");
		expect(files.get(typePath)).toBe(before);

		await tab.setControlValue("taskPropertyName", "kind");
		expect(plugin.settings.taskIdentificationMethod).toBe("property");
		expect(plugin.settings.taskPropertyName).toBe("kind");
		expect(extractFrontmatter(files.get(typePath)!).match).toEqual({
			where: { kind: { eq: "action" } },
		});
	});

	it("does not snap taskTag back to 'task' while clearing it to enter another tag", async () => {
		const { plugin, tab, files, mdbaseSpecService } = createVaultHarness({
			enableMdbaseSpec: true,
			taskIdentificationMethod: "tag",
			taskTag: "todo",
		});
		await mdbaseSpecService.initialize();
		const typePath = "_mdbase/types/task.md";
		const before = files.get(typePath)!;

		tab.getSettingDefinitions();
		await tab.setControlValue("taskTag", "");

		expect(plugin.settings.taskTag).toBe("");
		expect(files.get(typePath)).toBe(before);

		await tab.setControlValue("taskTag", "work");
		expect(plugin.settings.taskTag).toBe("work");
		expect(extractFrontmatter(files.get(typePath)!).match).toEqual({
			where: { tags: { contains: "work" } },
		});
	});

	it("does not write a canonical type definition when type definitions are turned on without usable task identification", async () => {
		const { plugin, tab, files, notices } = createVaultHarness({
			enableMdbaseSpec: false,
			taskIdentificationMethod: "property",
			taskPropertyName: "",
			taskPropertyValue: "",
		});
		tab.getSettingDefinitions();

		await tab.setControlValue("enableMdbaseSpec", true);

		expect(plugin.settings.enableMdbaseSpec).toBe(true);
		expect(plugin.settings.taskIdentificationMethod).toBe("property");
		expect(files.has("mdbase.yaml")).toBe(false);
		expect(files.has("_mdbase/types/task.md")).toBe(false);
		expect(notices).toEqual([]);

		// Completing the property name now creates the canonical collection and type.
		await tab.setControlValue("taskPropertyName", "isTask");
		expect(files.has("mdbase.yaml")).toBe(true);
		expect(files.has("_mdbase/types/task.md")).toBe(true);
		expect(extractFrontmatter(files.get("_mdbase/types/task.md")!).match).toEqual({
			where: { isTask: { exists: true } },
		});
	});

	it("allows switching to custom filename format with an empty template without throwing or reverting", async () => {
		const { plugin, tab, files, mdbaseSpecService, notices } = createVaultHarness({
			enableMdbaseSpec: true,
			storeTitleInFilename: false,
			taskFilenameFormat: "zettel",
			customFilenameTemplate: "",
		});
		await mdbaseSpecService.initialize();
		const typePath = "_mdbase/types/task.md";
		const before = files.get(typePath)!;

		const definitions = tab.getSettingDefinitions();
		const templateControl = control(definitions, "customFilenameTemplate");

		await tab.setControlValue("taskFilenameFormat", "custom");

		expect(plugin.settings.taskFilenameFormat).toBe("custom");
		expect((templateControl.control.disabled as () => boolean)()).toBe(false);
		expect(files.get(typePath)).toBe(before);
		expect(notices).toEqual([]);

		await tab.setControlValue("customFilenameTemplate", "{{date}}-{{title}}");
		expect(plugin.settings.taskFilenameFormat).toBe("custom");
		expect(plugin.settings.customFilenameTemplate).toBe("{{date}}-{{title}}");
		const frontmatter = extractFrontmatter(files.get(typePath)!);
		const impl = (frontmatter.implements as Array<{ contract: string; binding: { title: Record<string, unknown> } }>)
			.find((entry) => entry.contract === "tasknotes.task");
		expect(impl?.binding.title).toMatchObject({
			filename_format: "custom",
			custom_filename_template: "{{date}}-{{title}}",
		});
		expect(notices).toEqual([]);
	});

	it("preserves enabled body template toggles and cleared archiveFolder across portable settings syncs", async () => {
		const { plugin, tab, mdbaseSpecService } = createVaultHarness({
			enableMdbaseSpec: true,
			moveArchivedTasks: true,
			archiveFolder: "TaskNotes/Archive",
			taskCreationDefaults: {
				...DEFAULT_SETTINGS.taskCreationDefaults,
				useBodyTemplate: false,
				bodyTemplate: "",
				useOccurrenceBodyTemplate: false,
				occurrenceBodyTemplate: "",
			},
		});
		await mdbaseSpecService.initialize();
		tab.getSettingDefinitions();

		await tab.setControlValue("taskCreationDefaults.useBodyTemplate", true);
		await tab.setControlValue("taskCreationDefaults.useOccurrenceBodyTemplate", true);
		await tab.setControlValue("archiveFolder", "");

		// Trigger a canonical type write via an unrelated portable setting.
		await tab.setControlValue("tasksFolder", "Work/Tasks");

		expect(plugin.settings.taskCreationDefaults.useBodyTemplate).toBe(true);
		expect(plugin.settings.taskCreationDefaults.useOccurrenceBodyTemplate).toBe(true);
		expect(plugin.settings.archiveFolder).toBe("");
	});

	it("preserves trailing spaces while typing multi-word values in synced text fields", async () => {
		const { plugin, tab, files, mdbaseSpecService } = createVaultHarness({
			enableMdbaseSpec: true,
			taskIdentificationMethod: "property",
			taskPropertyName: "Task",
			taskPropertyValue: "My",
		});
		await mdbaseSpecService.initialize();
		tab.getSettingDefinitions();

		await tab.setControlValue("taskPropertyName", "Task ");
		expect(plugin.settings.taskPropertyName).toBe("Task ");

		await tab.setControlValue("taskPropertyName", "Task Type");
		expect(plugin.settings.taskPropertyName).toBe("Task Type");
		expect(extractFrontmatter(files.get("_mdbase/types/task.md")!).match).toEqual({
			where: { "Task Type": { eq: "My" } },
		});
	});
});

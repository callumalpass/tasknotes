import { FieldMapper } from "../../../src/core/FieldMapper";
import { createI18nService } from "../../../src/i18n";
import TaskNotesPlugin from "../../../src/main";
import { DEFAULT_FIELD_MAPPING } from "../../../src/settings/defaults";
import type { TaskInfo } from "../../../src/types";
import { renderPropertyMetadata } from "../../../src/ui/taskCardProperties";
import { buildPropertySearchQuery } from "../../../src/utils/obsidianSearchView";
import { makeContainer } from "../../helpers/dom-helpers";

function createPlugin(contextsField = "contexts"): {
	plugin: TaskNotesPlugin;
	openPropertySearch: jest.Mock;
	openTagsPane: jest.Mock;
} {
	const openPropertySearch = jest.fn().mockResolvedValue(true);
	const openTagsPane = jest.fn().mockResolvedValue(true);
	const fieldMapper = new FieldMapper({
		...DEFAULT_FIELD_MAPPING,
		contexts: contextsField,
	});

	const plugin = {
		app: {
			metadataCache: {
				getFirstLinkpathDest: jest.fn().mockReturnValue(null),
			},
			workspace: {
				trigger: jest.fn(),
				getLeaf: jest.fn().mockReturnValue({ openFile: jest.fn() }),
				openLinkText: jest.fn(),
			},
		},
		i18n: createI18nService(),
		settings: {
			taskIdentificationMethod: "tag",
			taskTag: "task",
			hideIdentifyingTagsInCards: false,
		},
		fieldMapper,
		openPropertySearch,
		openTagsPane,
	} as unknown as TaskNotesPlugin;

	return { plugin, openPropertySearch, openTagsPane };
}

describe("Issue #2768: clicking a context opens an Obsidian property search", () => {
	describe("buildPropertySearchQuery", () => {
		it("builds a bare [field:value] query for simple field names and values", () => {
			expect(buildPropertySearchQuery("contexts", "work")).toBe("[contexts:work]");
			expect(buildPropertySearchQuery("tn_contexts", "context_name")).toBe(
				"[tn_contexts:context_name]"
			);
			expect(buildPropertySearchQuery("tn_contexts", "home/computer")).toBe(
				"[tn_contexts:home/computer]"
			);
		});

		it("quotes field names and values containing spaces", () => {
			expect(buildPropertySearchQuery("tn_contexts", "deep work")).toBe(
				'[tn_contexts:"deep work"]'
			);
			expect(buildPropertySearchQuery("task contexts", "work")).toBe(
				'["task contexts":work]'
			);
			expect(buildPropertySearchQuery("task contexts", "deep work")).toBe(
				'["task contexts":"deep work"]'
			);
		});

		it("escapes backslashes and quotes inside quoted search terms", () => {
			expect(buildPropertySearchQuery("tn_contexts", 'say "hi" \\ bye')).toBe(
				'[tn_contexts:"say \\"hi\\" \\\\ bye"]'
			);
			expect(buildPropertySearchQuery('my "contexts"', 'a"b')).toBe(
				'["my \\"contexts\\"":"a\\"b"]'
			);
		});

		it("quotes values with Obsidian search operators or syntax characters", () => {
			expect(buildPropertySearchQuery("tn_contexts", "home (upstairs)")).toBe(
				'[tn_contexts:"home (upstairs)"]'
			);
			expect(buildPropertySearchQuery("tn_contexts", "office:2nd")).toBe(
				'[tn_contexts:"office:2nd"]'
			);
			expect(buildPropertySearchQuery("tn_contexts", "team[a]")).toBe(
				'[tn_contexts:"team[a]"]'
			);
			expect(buildPropertySearchQuery("tn_contexts", "-urgent")).toBe(
				'[tn_contexts:"-urgent"]'
			);
			expect(buildPropertySearchQuery("tn_contexts", "/regex/")).toBe(
				'[tn_contexts:"/regex/"]'
			);
			expect(buildPropertySearchQuery("tn_contexts", "#1")).toBe('[tn_contexts:"#1"]');
			expect(buildPropertySearchQuery("tn_contexts", "<5")).toBe('[tn_contexts:"<5"]');
			expect(buildPropertySearchQuery("tn_contexts", "OR")).toBe('[tn_contexts:"OR"]');
			expect(buildPropertySearchQuery("tn_contexts", "null")).toBe('[tn_contexts:"null"]');
		});
	});

	describe("task card context clicks", () => {
		it("searches the mapped contexts property instead of tag search", () => {
			const { plugin, openPropertySearch, openTagsPane } = createPlugin("tn_contexts");
			const task = {
				path: "Tasks/a.md",
				title: "A",
				status: "open",
				priority: "normal",
				archived: false,
				contexts: ["work", "deep work", "home (upstairs)"],
			} as TaskInfo;
			const container = makeContainer();

			const element = renderPropertyMetadata(container, "tn_contexts", task, plugin);
			const chips = Array.from(element?.querySelectorAll<HTMLElement>(".context-tag") ?? []);
			expect(chips.map((chip) => chip.textContent)).toEqual([
				"@work",
				"@deep work",
				"@home upstairs",
			]);

			chips[0].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
			chips[1].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
			chips[2].dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
			);

			expect(openPropertySearch).toHaveBeenNthCalledWith(1, "tn_contexts", "work");
			expect(openPropertySearch).toHaveBeenNthCalledWith(2, "tn_contexts", "deep work");
			expect(openPropertySearch).toHaveBeenNthCalledWith(3, "tn_contexts", "home (upstairs)");
			expect(openTagsPane).not.toHaveBeenCalled();
		});

		it("keeps tag clicks using tag search", () => {
			const { plugin, openPropertySearch, openTagsPane } = createPlugin("tn_contexts");
			const task = {
				path: "Tasks/a.md",
				title: "A",
				status: "open",
				priority: "normal",
				archived: false,
				tags: ["urgent"],
			} as TaskInfo;
			const container = makeContainer();

			const element = renderPropertyMetadata(container, "tags", task, plugin);
			const tag = element?.querySelector<HTMLElement>(".tag");
			expect(tag?.textContent).toBe("#urgent");

			tag?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

			expect(openTagsPane).toHaveBeenCalledWith("#urgent");
			expect(openPropertySearch).not.toHaveBeenCalled();
		});
	});

	describe("TaskNotesPlugin search pane helpers", () => {
		it("applies property and tag queries to the Obsidian search view", async () => {
			const setQuery = jest.fn();
			const searchLeaf = { view: { setQuery } };
			const leaves = Object.assign([searchLeaf], { first: () => searchLeaf });
			const plugin = Object.assign(Object.create(TaskNotesPlugin.prototype), {
				app: {
					workspace: {
						getLeavesOfType: jest.fn(() => leaves),
					},
				},
				i18n: createI18nService(),
				revealLeafReady: jest.fn().mockResolvedValue(undefined),
			}) as TaskNotesPlugin;

			await expect(plugin.openPropertySearch("tn_contexts", "deep work")).resolves.toBe(true);
			expect(setQuery).toHaveBeenNthCalledWith(1, '[tn_contexts:"deep work"]');

			await expect(plugin.openTagsPane("#urgent")).resolves.toBe(true);
			expect(setQuery).toHaveBeenNthCalledWith(2, "tag:#urgent");
		});
	});
});

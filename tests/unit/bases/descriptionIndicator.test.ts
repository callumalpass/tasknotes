import type { BasesViewConfig, BasesViewRegistration } from "obsidian";
import { KanbanView } from "../../../src/bases/KanbanView";
import { registerBasesTaskList } from "../../../src/bases/registration";
import { TaskListView } from "../../../src/bases/TaskListView";
import type TaskNotesPlugin from "../../../src/main";
import type { TaskCardOptions } from "../../../src/ui/TaskCard";

describe("Task card description indicator view option", () => {
	it("registers an enabled-by-default toggle for Task List and Kanban", async () => {
		const registerBasesView = jest.fn<boolean, [string, BasesViewRegistration]>().mockReturnValue(true);
		const plugin = {
			registerBasesView,
			settings: {},
			app: { workspace: { iterateAllLeaves: jest.fn() } },
		} as unknown as TaskNotesPlugin;
		await expect(registerBasesTaskList(plugin)).resolves.toBe(true);

		const config = { get: () => undefined } as unknown as BasesViewConfig;
		for (const type of ["tasknotesTaskList", "tasknotesKanban"]) {
			const option = registerBasesView.mock.calls
				.find(([viewType]) => viewType === type)?.[1].options?.(config)
				.find((item) => item.type === "toggle" && item.key === "showDescriptionIndicator");
			expect(option).toMatchObject({
				type: "toggle",
				displayName: "Show task description indicator",
				default: true,
			});
		}
	});

	it.each([TaskListView, KanbanView])("reads the current view's indicator option (%p)", (View) => {
		const view = new View({}, document.createElement("div"), {
			app: {},
			settings: {},
		} as TaskNotesPlugin);
		let options: Record<string, unknown> = {};
		Object.assign(view, {
			config: { get: (key: string) => options[key] },
			getVisiblePropertyLabels: () => ({}),
		});
		const internals = view as unknown as { getCardOptions(date: Date): TaskCardOptions };
		const visible = () => internals.getCardOptions(new Date("2026-12-06")).showDescriptionIndicator;

		expect(visible()).toBe(true);
		options = { showDescriptionIndicator: false };
		expect(visible()).toBe(false);
		options = { showDescriptionIndicator: true };
		expect(visible()).toBe(true);
		options = { config: { showDescriptionIndicator: false } };
		expect(visible()).toBe(false);
		options = {};
		expect(visible()).toBe(true);
	});
});

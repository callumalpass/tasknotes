import { expect, test, type Page } from "@playwright/test";
import {
	closeObsidian,
	closeObsidianSettings,
	launchObsidian,
	nativeSettingRow,
	openTaskNotesSettings,
	type ObsidianApp,
} from "../obsidian";

let instance: ObsidianApp;

test.afterAll(async () => {
	if (instance) await closeObsidian(instance);
});

async function enterFolder(panel: Page, value: string) {
	// Exercise Enter in the focused editor, including the folder picker's Create suggestion.
	await nativeSettingRow(panel, "Default tasks folder").locator("input, .combobox-button").click();
	await panel.keyboard.press("Control+a");
	await panel.keyboard.insertText(value);
	await panel.keyboard.press("Enter");
}

test("saving a folder template never creates its literal path", async () => {
	instance = await launchObsidian();
	const { page } = instance;
	const root = `Issue 2872 ${Date.now()}`;
	const template = "{{currentNotePath}}";
	const original = await page.evaluate(async (root) => {
		const { vault, workspace, plugins } = (window as any).app;
		await vault.createFolder(root);
		await workspace.getLeaf().openFile(await vault.create(`${root}/Source.md`, ""));
		return plugins.plugins.tasknotes.settings.tasksFolder;
	}, root);

	const savedFolder = () =>
		page.evaluate(async () => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			return (await plugin.loadData()).tasksFolder;
		});
	const exists = (path: string) =>
		page.evaluate((path) => (window as any).app.vault.adapter.exists(path), path);
	const createTask = (title: string) =>
		page.evaluate(async (title) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const { file } = await plugin.taskService.createTask({ title });
			return file.parent.path;
		}, title);

	try {
		expect(await exists(template)).toBe(false);
		let panel = await openTaskNotesSettings(page, "Task files");
		await enterFolder(panel, template);
		await expect.poll(savedFolder).toBe(template);
		await closeObsidianSettings(page, panel);
		expect.soft(await exists(template)).toBe(false);
		expect(await createTask("Beside source")).toBe(root);
		expect.soft(await exists(template)).toBe(false);

		const fixed = `${root}/Inbox`;
		panel = await openTaskNotesSettings(page, "Task files");
		await enterFolder(panel, fixed);
		await expect.poll(savedFolder).toBe(fixed);
		await closeObsidianSettings(page, panel);
		expect.soft(await exists(fixed)).toBe(false);
		expect(await createTask("Fixed folder")).toBe(fixed);
	} finally {
		await page.evaluate(async (original) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			plugin.settings.tasksFolder = original;
			await plugin.saveSettings();
		}, original);
	}
});

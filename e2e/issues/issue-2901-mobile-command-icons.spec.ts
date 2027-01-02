import { expect, test } from "@playwright/test";
import { closeObsidian, launchObsidian, setObsidianViewport } from "../obsidian";

test("TaskNotes commands render icons in Obsidian's emulated mobile toolbar", async ({}, testInfo) => {
	const instance = await launchObsidian();
	const { page } = instance;
	const createTaskId = "tasknotes:create-new-task";
	let originalCommands: string[] | undefined;
	try {
		await setObsidianViewport(page, { width: 390, height: 844 });
		// Obsidian reloads the renderer when phone emulation is enabled.
		await page.evaluate(() => (window as any).app.emulateMobile(true)).catch(() => undefined);
		await expect(page.locator("body")).toHaveClass(/emulate-mobile/);
		await page.waitForFunction(() =>
			(window as any).app?.plugins?.plugins?.tasknotes?.initializationComplete === true
		);

		const toolbar = await page.evaluate((createTaskId) => {
			const app = (window as any).app;
			const originalCommands: string[] = app.vault.getConfig("mobileToolbarCommands");
			const taskNotesIds = Object.keys(app.commands.commands)
				.filter((id) => id.startsWith("tasknotes:") && id !== createTaskId);
			const commandIds = [createTaskId, "editor:attach-file", ...taskNotesIds];
			app.vault.setConfig("mobileToolbarCommands", commandIds);
			app.mobileToolbar.show();
			return { originalCommands, commandIds };
		}, createTaskId);
		originalCommands = toolbar.originalCommands;

		const options = page.locator(".mobile-toolbar-options-list .mobile-toolbar-option");
		await testInfo.attach("mobile-toolbar", { body: await page.screenshot(), contentType: "image/png" });
		expect(toolbar.commandIds.length).toBeGreaterThan(2);
		await expect(options).toHaveCount(toolbar.commandIds.length);
		await expect(options.nth(1).locator("svg.lucide-paperclip")).toBeVisible();
		await expect(options.first().locator("svg.lucide-circle-plus")).toBeVisible();

		const missingIcons = await options.evaluateAll((buttons, ids) =>
			buttons.flatMap((button, index) =>
				button.querySelector('svg[class*="lucide-"]') ? [] : [ids[index]]
			), toolbar.commandIds
		);
		expect(missingIcons).toEqual([]);

		await options.first().click();
		await expect(page.locator(".modal.mod-tasknotes")).toBeVisible();
	} finally {
		try {
			if (originalCommands) {
				await page.evaluate((ids) => (window as any).app.vault.setConfig("mobileToolbarCommands", ids), originalCommands);
			}
		} finally {
			await closeObsidian(instance);
		}
	}
});

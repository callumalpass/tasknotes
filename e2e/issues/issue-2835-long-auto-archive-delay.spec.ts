import { expect, test } from "@playwright/test";
import {
	closeObsidian,
	closeObsidianSettings,
	launchObsidian,
	nativeSettingRow,
	revealTaskNotesSetting,
} from "../obsidian";

test("a one-year auto-archive delay is saved and honored", async () => {
	const instance = await launchObsidian();
	const { page } = instance;
	const taskPath = `Issue 2835 auto-archive ${Date.now()}.md`;
	const delayMinutes = 525_600;
	const minuteMs = 60_000;
	let originalStatus: { autoArchive: boolean; autoArchiveDelay: number } | undefined;

	try {
		originalStatus = await page.evaluate(() => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const { autoArchive, autoArchiveDelay } = plugin.statusManager.getStatusConfig("done");
			return { autoArchive, autoArchiveDelay };
		});
		const panel = await revealTaskNotesSetting(page, "status.done.autoArchiveDelay");
		if (!originalStatus?.autoArchive) {
			await nativeSettingRow(panel, "Automatically archive").locator(".checkbox-container").click();
		}
		const delayInput = nativeSettingRow(panel, "Delay (minutes):").locator("input");
		await delayInput.fill(String(delayMinutes));
		await delayInput.press("Tab");
		await closeObsidianSettings(page, panel);
		await expect.poll(() => page.evaluate(async () => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const data = await plugin.loadData();
			return data.customStatuses.find((status: { id: string }) => status.id === "done");
		})).toMatchObject({ autoArchive: true, autoArchiveDelay: delayMinutes });

		const completedAt = Date.now();
		const archiveAt = completedAt + delayMinutes * minuteMs;
		await page.clock.setFixedTime(completedAt);
		await page.evaluate(async (path) => {
			const app = (window as any).app;
			await app.vault.create(path, "---\ntags: [task]\nstatus: open\n---\n");
		}, taskPath);
		await page.waitForFunction(async (path) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			return (await plugin.cacheManager.getTaskByPath(path))?.status === "open";
		}, taskPath);
		const queued = await page.evaluate(async (path) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const task = await plugin.cacheManager.getTaskByPath(path);
			await plugin.taskService.updateProperty(task, "status", "done");
			const data = await plugin.loadData();
			return data.autoArchiveQueue.find((item: { taskPath: string }) => item.taskPath === path);
		}, taskPath);
		expect(queued).toEqual({
			taskPath,
			statusValue: "done",
			statusChangeTimestamp: completedAt,
			archiveAfterTimestamp: archiveAt,
		});

		const processOnStart = async (time: number) => {
			await page.clock.setFixedTime(time);
			return page.evaluate(async (path) => {
				const plugin = (window as any).app.plugins.plugins.tasknotes;
				await plugin.autoArchiveService.start();
				plugin.autoArchiveService.stop();
				const data = await plugin.loadData();
				return data.autoArchiveQueue.some((item: { taskPath: string }) => item.taskPath === path);
			}, taskPath);
		};
		expect(await processOnStart(archiveAt - 1)).toBe(true);
		const isArchived = () => page.evaluate(async (path) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			return (await plugin.cacheManager.getTaskByPath(path))?.archived;
		}, taskPath);
		expect(await isArchived()).toBe(false);
		expect(await processOnStart(archiveAt)).toBe(false);
		await expect.poll(isArchived).toBe(true);
	} finally {
		try {
			await page.clock.setFixedTime(Date.now());
			await page.evaluate(async ({ taskPath, originalStatus }) => {
				const app = (window as any).app;
				const plugin = app.plugins.plugins.tasknotes;
				await plugin.autoArchiveService.cancelAutoArchive(taskPath);
				const file = app.vault.getAbstractFileByPath(taskPath);
				if (file) await app.vault.delete(file, true);
				if (originalStatus) {
					const done = plugin.settings.customStatuses.find((status: { id: string }) => status.id === "done");
					Object.assign(done, originalStatus);
					await plugin.saveSettings();
				}
			}, { taskPath, originalStatus });
		} finally {
			await closeObsidian(instance);
		}
	}
});

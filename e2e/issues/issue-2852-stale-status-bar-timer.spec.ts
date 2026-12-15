import { expect, test } from "@playwright/test";
import { parse } from "yaml";
import { closeObsidian, launchObsidian } from "../obsidian";

test("rapid status cycling removes only the auto-stopped timer from the status bar", async () => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Status bar timers ${Date.now()}`;
	const completing = `${folder}/Completing task.md`;
	const other = `${folder}/Other timer.md`;
	let originalVisibility: boolean | undefined;

	const readTask = async (path: string) => {
		const markdown = await page.evaluate(async (path) => {
			const app = (window as any).app;
			return app.vault.read(app.vault.getAbstractFileByPath(path));
		}, path);
		return parse(markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)![1]);
	};

	try {
		originalVisibility = await page.evaluate(async () => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			await plugin.onReady();
			return plugin.settings.showTrackedTasksInStatusBar;
		});
		await page.evaluate(async ({ folder, completing, other }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins.tasknotes;
			// Start both sessions before showing the widget so its first display contains both.
			plugin.settings.showTrackedTasksInStatusBar = false;
			plugin.statusBarService.updateVisibility();
			await app.vault.createFolder(folder);
			for (const path of [completing, other]) {
				await app.vault.create(path, "---\ntags: [task]\nstatus: open\n---\n");
				await plugin.startTimeTracking(await plugin.cacheManager.getTaskInfo(path));
			}
			const base = await app.vault.create(
				`${folder}/List.base`,
				`filters:
  and:
    - file.inFolder("${folder}")
    - file.hasTag("task")
views:
  - type: tasknotesTaskList
    name: Tasks
    order:
      - status
`
			);
			await app.workspace.getLeaf("tab").openFile(base);
			plugin.settings.showTrackedTasksInStatusBar = true;
			plugin.statusBarService.updateVisibility();
			plugin.statusBarService.requestUpdate();
		}, { folder, completing, other });

		const statusBar = page.locator(".tasknotes-status-bar:not(.tasknotes-pomodoro-status)");
		const statusDot = page.locator(`[data-task-path="${completing}"] .task-card__status-dot`).first();
		await expect(statusDot).toBeVisible();
		const initialEntry = (await readTask(completing)).timeEntries[0];
		const otherBefore = await readTask(other);
		await expect(statusBar).toBeVisible();
		await expect(statusBar).toContainText("Tracking 2 tasks");

		await statusDot.click();
		await expect.poll(async () => (await readTask(completing)).status, {
			intervals: [20, 50, 100],
		}).toBe("in-progress");
		await statusDot.click();

		// Verify the write independently of what the status bar says.
		await expect.poll(() => readTask(completing)).toMatchObject({
			status: "done",
			timeEntries: [{
				startTime: initialEntry.startTime,
				endTime: expect.any(String),
			}],
		});
		expect(await readTask(other)).toEqual(otherBefore);
		await expect(statusBar).toContainText("Tracking: Other timer", { timeout: 2500 });
		await expect(statusBar).toBeVisible();

		await statusBar.locator(".tasknotes-status-stop").click();
		await expect.poll(async () => (await readTask(other)).timeEntries[0].endTime)
			.toEqual(expect.any(String));
		await expect(statusBar).toBeHidden();
	} finally {
		try {
			await page.evaluate(async ({ folder, originalVisibility }) => {
				const app = (window as any).app;
				const plugin = app.plugins.plugins.tasknotes;
				if (originalVisibility !== undefined) {
					plugin.settings.showTrackedTasksInStatusBar = originalVisibility;
					plugin.statusBarService.updateVisibility();
				}
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			}, { folder, originalVisibility });
		} finally {
			await closeObsidian(instance);
		}
	}
});

import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

async function dragEdge(page: Page, event: Locator, edge: 'start' | 'end', fraction: number) {
	const handle = event.locator(`.tnc-resize-${edge}.is-v`);
	await handle.hover({ timeout: 3000 });
	const { x, y, targetY } = await handle.evaluate((grip, { edge, fraction }) => {
		const handle = grip.getBoundingClientRect();
		const event = grip.closest('.tnc-item')!.getBoundingClientRect();
		return {
			x: handle.x + handle.width / 2,
			y: handle.y + handle.height / 2,
			targetY: (edge === 'start' ? event.top : event.bottom) + event.height * fraction,
		};
	}, { edge, fraction });
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, targetY, { steps: 8 });
	await page.mouse.up();
}

for (const view of ['timeGridDay', 'timeGridWeek']) {
	test(`${view} resizes either edge of a timed task or timeblock`, async ({}, testInfo) => {
		const instance = await launchObsidian();
		const { page } = instance;
		const day = '2026-11-25';
		const folder = `issue-2735-${Date.now()}`;
		const note = `${folder}/${day}.md`;
		const task = `${folder}/Scheduled task.md`;
		const original = await page.evaluate(() => {
			const { options } = (window as any).app.internalPlugins.getEnabledPluginById('daily-notes');
			return { folder: options.folder, format: options.format };
		});
		const frontmatter = (path: string) => page.evaluate(path => {
			return (window as any).app.metadataCache.getCache(path)?.frontmatter;
		}, path);
		try {
			await setObsidianViewport(page, { width: 1200, height: 850 });
			await page.evaluate(async ({ day, folder, note, task, view }) => {
				const app = (window as any).app;
				Object.assign(app.internalPlugins.getEnabledPluginById('daily-notes').options, { folder, format: 'YYYY-MM-DD' });
				app.workspace.leftSplit.collapse();
				app.workspace.rightSplit.collapse();
				await app.vault.createFolder(folder);
				await app.vault.create(note, '---\ntimeblocks:\n  - id: tb-2735\n    title: Focus time\n    startTime: "14:00"\n    endTime: "15:00"\n---\n');
				await app.vault.create(task, `---\ntags: [task]\nstatus: open\nscheduled: "${day}T12:00"\ntimeEstimate: 60\n---\n`);
				const base = await app.vault.create(`${folder}/Calendar.base`, JSON.stringify({
					filters: { and: [`file.inFolder("${folder}")`] },
					views: [{ type: 'tasknotesCalendar', name: 'Calendar', initialDate: day, calendarView: view,
						showTimeblocks: true, showScheduled: true, timeFormat: '24',
						slotMinTime: '11:00:00', slotMaxTime: '17:00:00', slotDuration: '00:15:00', slotHeight: 24 }],
				}));
				await app.workspace.getLeaf('tab').openFile(base);
			}, { day, folder, note, task, view });

			const calendar = page.locator('.workspace-leaf.mod-active .tnc');
			const block = calendar.locator('.tnc-item--timed[data-timeblock-id="tb-2735"]');
			const taskItem = calendar.locator(`.tnc-item--timed[data-task-path="${task}"]`);
			await expect(block).toBeVisible();
			await expect(taskItem).toBeVisible();
			await block.hover();
			await page.screenshot({ path: testInfo.outputPath('timeblock-edges.png') });

			await dragEdge(page, block, 'end', .5);
			await expect.poll(async () => (await frontmatter(note))?.timeblocks).toEqual([
				expect.objectContaining({ startTime: '14:00', endTime: '15:30' }),
			]);

			await dragEdge(page, block, 'start', 1 / 3);
			await expect.poll(async () => (await frontmatter(note))?.timeblocks).toEqual([
				expect.objectContaining({ startTime: '14:30', endTime: '15:30' }),
			]);
			await expect(block.locator('.tnc-item-time')).toHaveText('14:30 – 15:30');

			await dragEdge(page, taskItem, 'start', .5);
			await expect.poll(() => frontmatter(task)).toMatchObject({ scheduled: expect.stringContaining(`${day}T12:30`), timeEstimate: 30 });
			await expect(taskItem.locator('.tnc-item-time')).toHaveText('12:30 – 13:00');

			await dragEdge(page, taskItem, 'end', 1);
			await expect.poll(() => frontmatter(task)).toMatchObject({ scheduled: expect.stringContaining(`${day}T12:30`), timeEstimate: 60 });
		} finally {
			try {
				await page.evaluate(async ({ folder, original }) => {
					const app = (window as any).app;
					Object.assign(app.internalPlugins.getEnabledPluginById('daily-notes').options, original);
					const file = app.vault.getAbstractFileByPath(folder);
					if (file) await app.vault.delete(file, true);
				}, { folder, original });
			} finally {
				await closeObsidian(instance);
			}
		}
	});
}

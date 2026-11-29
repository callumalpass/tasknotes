import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

test('edits the times stored by an existing timeblock dialog', async ({}, testInfo) => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `issue-2734-${Date.now()}`;
	const day = '2026-11-25';
	const note = `${folder}/${day}.md`;
	const original = await page.evaluate(() => {
		const { options } = (window as any).app.internalPlugins.getEnabledPluginById('daily-notes');
		return { folder: options.folder, format: options.format };
	});
	try {
		await setObsidianViewport(page, { width: 1200, height: 850 });
		await page.evaluate(async ({ folder, day, note }) => {
			const app = (window as any).app;
			const { options } = app.internalPlugins.getEnabledPluginById('daily-notes');
			Object.assign(options, { folder, format: 'YYYY-MM-DD' });
			app.workspace.leftSplit.collapse();
			app.workspace.rightSplit.collapse();
			await app.vault.createFolder(folder);
			await app.vault.create(note, '---\ntimeblocks:\n  - id: tb-2734\n    title: Focus time\n    startTime: "14:00"\n    endTime: "15:00"\n---\nDaily note body\n');
			const base = await app.vault.create(`${folder}/Calendar.base`, JSON.stringify({
				views: [{ type: 'tasknotesCalendar', name: 'Day', initialDate: day, calendarView: 'timeGridDay',
					showTimeblocks: true, timeFormat: '24', scrollTime: '12:00:00' }],
			}));
			await app.workspace.getLeaf('tab').openFile(base);
		}, { folder, day, note });

		const timeblock = page.locator('.workspace-leaf.mod-active [data-timeblock-id="tb-2734"]');
		await timeblock.click();
		const modal = page.locator('.timeblock-info-modal');
		const start = modal.getByRole('combobox', { name: 'Start time', exact: true }).first();
		const end = modal.getByRole('combobox', { name: 'End time', exact: true }).first();
		const save = modal.locator('.timeblock-save-button');
		await expect(modal.getByRole('textbox', { name: 'Title', exact: true })).toBeEditable();
		await page.screenshot({ path: testInfo.outputPath('timeblock-dialog.png') });
		await expect(start).toBeEnabled();
		await expect(end).toBeEnabled();
		await start.selectOption('13');
		await modal.getByRole('combobox', { name: 'Start time :', exact: true }).selectOption('30');
		await end.selectOption('12');
		await expect(save).toBeDisabled();
		await modal.getByRole('textbox', { name: 'Title', exact: true }).press('Control+Enter');
		await expect(modal).toBeVisible();
		await end.selectOption('16');
		await expect(save).toBeEnabled();
		await save.click();
		await expect(modal).toBeHidden();
		await expect.poll(() => page.evaluate(note => {
			const app = (window as any).app;
			return app.metadataCache.getCache(note)?.frontmatter?.timeblocks;
		}, note)).toEqual([expect.objectContaining({ id: 'tb-2734', startTime: '13:30', endTime: '16:00' })]);
		await expect(timeblock.locator('.tnc-item-time')).toHaveText('13:30 – 16:00');
	} finally {
		try {
			await page.evaluate(async ({ original, folder }) => {
				const app = (window as any).app;
				Object.assign(app.internalPlugins.getEnabledPluginById('daily-notes').options, original);
				const file = app.vault.getAbstractFileByPath(folder);
				if (file) await app.vault.delete(file, true);
			}, { original, folder });
		} finally {
			await closeObsidian(instance);
		}
	}
});

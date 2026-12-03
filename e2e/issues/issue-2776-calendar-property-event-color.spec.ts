import { expect, test, type Locator } from '@playwright/test';
import { closeObsidian, launchObsidian } from '../obsidian';

function renderedColors(item: Locator) {
	return item.evaluate(el => {
		const style = getComputedStyle(el);
		return { fill: style.backgroundColor, border: style.borderInlineStartColor };
	});
}

test('Bases Calendar exposes note paths and colours property events from a saved property', async ({}, testInfo) => {
	const instance = await launchObsidian();
	const { page } = instance;
	const day = '2026-11-25';
	const folder = `issue-2776-${Date.now()}`;
	const meeting = `${folder}/Meeting with client.md`;
	const fallback = `${folder}/Other meeting.md`;
	const task = `${folder}/Scheduled task.md`;
	try {
		await page.evaluate(async ({ day, folder, meeting, fallback, task }) => {
			const app = (window as any).app;
			await app.vault.createFolder(folder);
			await app.vault.create(meeting, `---\nEvent time: "${day}T09:00"\nevent-color: "#3366ff"\n---\n`);
			await app.vault.create(fallback, `---\nEvent time: "${day}T10:00"\nevent-color: "Work"\n---\n`);
			await app.vault.create(task, `---\ntags: [task]\nstatus: open\nscheduled: "${day}T11:00"\n---\n`);
		}, { day, folder, meeting, fallback, task });
		await expect.poll(() => page.evaluate(paths => {
			const app = (window as any).app;
			return paths.every(path => app.metadataCache.getCache(path)?.frontmatter);
		}, [meeting, fallback, task])).toBe(true);
		await page.evaluate(async ({ day, folder }) => {
			const app = (window as any).app;
			const base = await app.vault.create(`${folder}/Calendar.base`, JSON.stringify({
				filters: { and: [`file.inFolder("${folder}")`] },
				views: [{
					type: 'tasknotesCalendar', name: 'Calendar', initialDate: day, calendarView: 'timeGridDay',
					showPropertyBasedEvents: true, startDateProperty: 'note.Event time', colorProperty: 'note.event-color',
					showScheduled: true, scrollTime: '08:00:00',
				}],
			}));
			const leaf = app.workspace.getLeaf('tab');
			await leaf.openFile(base);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { day, folder });

		const calendar = page.locator('.workspace-leaf.mod-active .tnc');
		const propertyEvents = calendar.locator('.tnc-item--timed[data-event-type="property-based"]');
		const meetingItem = propertyEvents.filter({ hasText: 'Meeting with client' });
		const fallbackItem = propertyEvents.filter({ hasText: 'Other meeting' });
		const taskItem = calendar.locator(`.tnc-item--timed[data-task-path="${task}"]`);
		await expect(taskItem).toBeVisible();
		expect(await taskItem.getAttribute('data-file-path')).toBeNull();
		await expect(meetingItem).toBeVisible();
		await expect(meetingItem).toHaveAttribute('data-file-path', meeting, { timeout: 5000 });
		await expect(meetingItem).toHaveCSS('--tnc-bg', '#3366ff');
		await expect(meetingItem).toHaveCSS('--tnc-border', '#3366ff');
		await expect(fallbackItem).toHaveAttribute('data-file-path', fallback);
		expect(await fallbackItem.evaluate(el => el.style.getPropertyValue('--tnc-bg'))).toBe('var(--color-accent)');
		const blue = await renderedColors(meetingItem);
		const accent = await renderedColors(fallbackItem);
		expect(blue.fill).not.toBe(accent.fill);
		expect(blue.border).not.toBe(accent.border);

		await page.evaluate(path => {
			const app = (window as any).app;
			return app.fileManager.processFrontMatter(app.vault.getAbstractFileByPath(path), (fm: Record<string, unknown>) => {
				fm['event-color'] = 'rebeccapurple';
			});
		}, meeting);
		await expect(meetingItem).toHaveCSS('--tnc-bg', 'rebeccapurple');
		await expect(meetingItem).toHaveCSS('--tnc-border', 'rebeccapurple');
		const purple = await renderedColors(meetingItem);
		expect(purple.fill).not.toBe(blue.fill);
		expect(purple.border).not.toBe(blue.border);
	} catch (error) {
		await page.screenshot({ path: testInfo.outputPath('calendar.png') }).catch(() => {});
		throw error;
	} finally {
		try {
			await page.evaluate(async folder => {
				const app = (window as any).app;
				const file = app.vault.getAbstractFileByPath(folder);
				if (file) await app.vault.delete(file, true);
			}, folder);
		} finally {
			await closeObsidian(instance);
		}
	}
});

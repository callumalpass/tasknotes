import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian } from '../obsidian';

// #2776: property-based Calendar events expose their note path, so a CSS snippet
// can colour them (the documented way to colour these events).
test('Bases Calendar property events expose their note path for CSS snippets', async ({}, testInfo) => {
	const instance = await launchObsidian();
	const { page } = instance;
	const day = '2026-11-25';
	const folder = `issue-2776-${Date.now()}`;
	const meeting = `${folder}/Meetings/Meeting with client.md`;
	const other = `${folder}/Other meeting.md`;
	const task = `${folder}/Scheduled task.md`;
	const styleId = `issue-2776-style-${Date.now()}`;
	try {
		await page.evaluate(async ({ day, folder, meeting, other, task }) => {
			const app = (window as any).app;
			await app.vault.createFolder(folder);
			await app.vault.createFolder(`${folder}/Meetings`);
			await app.vault.create(meeting, `---\nEvent time: "${day}T09:00"\n---\n`);
			await app.vault.create(other, `---\nEvent time: "${day}T10:00"\n---\n`);
			await app.vault.create(task, `---\ntags: [task]\nstatus: open\nscheduled: "${day}T11:00"\n---\n`);
		}, { day, folder, meeting, other, task });
		await expect.poll(() => page.evaluate(paths => {
			const app = (window as any).app;
			return paths.every(path => app.metadataCache.getCache(path)?.frontmatter);
		}, [meeting, other, task])).toBe(true);
		await page.evaluate(async ({ day, folder }) => {
			const app = (window as any).app;
			const base = await app.vault.create(`${folder}/Calendar.base`, JSON.stringify({
				filters: { and: [`file.inFolder("${folder}")`] },
				views: [{
					type: 'tasknotesCalendar', name: 'Calendar', initialDate: day, calendarView: 'timeGridDay',
					showPropertyBasedEvents: true, startDateProperty: 'note.Event time',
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
		const otherItem = propertyEvents.filter({ hasText: 'Other meeting' });
		const taskItem = calendar.locator(`.tnc-item--timed[data-task-path="${task}"]`);
		await expect(taskItem).toBeVisible();
		expect(await taskItem.getAttribute('data-file-path')).toBeNull();
		await expect(meetingItem).toHaveAttribute('data-file-path', meeting, { timeout: 5000 });
		await expect(otherItem).toHaveAttribute('data-file-path', other);

		const colours = (el: Element) => {
			const style = getComputedStyle(el);
			return `${style.backgroundColor} | ${style.borderInlineStartColor}`;
		};
		const before = await meetingItem.evaluate(colours);
		expect(await otherItem.evaluate(colours)).toBe(before);
		// The snippet from docs/views/calendar-views.md, scoped to this test's folder.
		await page.evaluate(({ styleId, folder }) => {
			const style = document.createElement('style');
			style.id = styleId;
			style.textContent = `.tnc-item[data-event-type="property-based"][data-file-path^="${folder}/Meetings/"] {
				--tnc-c: rgb(51, 102, 255) !important;
			}`;
			document.head.appendChild(style);
		}, { styleId, folder });
		await expect.poll(() => meetingItem.evaluate(colours)).not.toBe(before);
		const [fill, border] = (await meetingItem.evaluate(colours)).split(' | ');
		expect(fill).not.toBe(before.split(' | ')[0]);
		expect(border).not.toBe(before.split(' | ')[1]);
		expect(await otherItem.evaluate(colours)).toBe(before);
	} catch (error) {
		await page.screenshot({ path: testInfo.outputPath('calendar.png') }).catch(() => {});
		throw error;
	} finally {
		try {
			await page.evaluate(async ({ folder, styleId }) => {
				document.getElementById(styleId)?.remove();
				const app = (window as any).app;
				const file = app.vault.getAbstractFileByPath(folder);
				if (file) await app.vault.delete(file, true);
			}, { folder, styleId });
		} finally {
			await closeObsidian(instance);
		}
	}
});

import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

const folder = `issue-2739-${Date.now()}`;
const task = `${folder}/Menu shortcuts task.md`;
const views = {
	Calendar: { type: 'tasknotesCalendar', calendarView: 'timeGridDay', slotMinTime: '08:00:00', slotMaxTime: '14:00:00' },
	'Task List': { type: 'tasknotesTaskList' },
	Kanban: { type: 'tasknotesKanban', groupBy: { property: 'status', direction: 'ASC' } },
};
let instance: ObsidianApp;
let page: Page;

test.beforeAll(async () => {
	instance = await launchObsidian();
	page = instance.page;
	await setObsidianViewport(page, { width: 1200, height: 850 });
	await page.evaluate(async ({ folder, task, views }) => {
		const app = (window as any).app;
		const day = (window as any).moment().format('YYYY-MM-DD');
		app.workspace.leftSplit.collapse();
		app.workspace.rightSplit.collapse();
		await app.vault.createFolder(folder);
		await app.vault.create(task, `---\ntags: [task]\nstatus: open\npriority: normal\nscheduled: "${day}T10:00"\n---\n`);
		for (const [name, view] of Object.entries(views)) {
			await app.vault.create(`${folder}/${name}.base`, JSON.stringify({
				filters: { and: [`file.path == "${task}"`] },
				views: [{ ...view, name, initialDate: day }],
			}));
		}
	}, { folder, task, views });
});

test.afterAll(async () => {
	if (!instance) return;
	try {
		await page.evaluate(async folder => {
			const app = (window as any).app;
			for (const leaf of app.workspace.getLeavesOfType('bases')) leaf.detach();
			const fixture = app.vault.getAbstractFileByPath(folder);
			if (fixture) await app.vault.delete(fixture, true);
		}, folder);
	} finally {
		await closeObsidian(instance);
	}
});

async function openView(view: string) {
	await page.evaluate(async path => {
		const app = (window as any).app;
		await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
	}, `${folder}/${view}.base`);
	const item = view === 'Calendar' ? '.tnc-item--timed' : '.task-card';
	return page.locator(`.workspace-leaf.mod-active ${item}[data-task-path="${task}"]`).first();
}

async function closeEditor(editor: Locator) {
	const discard = page.getByRole('button', { name: 'Discard changes', exact: true });
	await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect.poll(async () => await discard.isVisible() || !(await editor.isVisible())).toBe(true);
	if (await discard.isVisible()) await discard.click();
	await expect(editor).toBeHidden();
}

for (const view of Object.keys(views)) {
	test(`${view} task menu activates its displayed keyboard shortcuts`, async ({}, testInfo) => {
		const card = await openView(view);
		const menu = page.locator('.menu:visible').last();
		const edit = page.locator('.modal.mod-tasknotes');
		const menuItem = (title: RegExp) =>
			menu.locator('.menu-item').filter({ has: page.locator('.menu-item-title').filter({ hasText: title }) }).first();
		await expect(card).toBeVisible();
		for (const [key, title, hint, target] of [
			['e', /^Edit task$/i, 'E', edit],
			['s', /^Status$/i, 'S', page.locator('.tn-picker').getByRole('combobox', { name: 'Status', exact: true })],
			['p', /^Priority$/i, 'P', page.locator('.tn-picker').getByRole('combobox', { name: 'Priority', exact: true })],
			['d', /^Due date$/i, 'D', page.locator('.tn-picker').getByRole('combobox', { name: 'Due date', exact: true })],
			['t', /^Tags$/i, 'T', page.locator('.tn-picker').getByRole('combobox', { name: 'Tags', exact: true })],
			['Shift+H', /^Scheduled date$/i, 'H', page.locator('.tn-picker').getByRole('combobox', { name: 'Scheduled date', exact: true })],
		] as const) {
			await card.click({ button: 'right' });
			const keycaps = menuItem(title).locator('.menu-item-shortcut kbd');
			await expect(keycaps).toHaveCount(key.includes('+') ? 2 : 1);
			await expect(keycaps.last()).toHaveText(hint);
			if (key === 'e') await page.screenshot({ path: testInfo.outputPath('task-menu.png') });
			await page.keyboard.press(key);
			await expect(target, `${key} in ${view}`).toBeVisible();
			await expect(menu).toBeHidden();
			if (key === 'e') await closeEditor(edit);
			else {
				await page.keyboard.press('Escape');
				await expect(target).toBeHidden();
			}
		}
		await card.click({ button: 'right' });
		await menuItem(/^Edit task$/i).click();
		await expect(edit).toBeVisible();
		await closeEditor(edit);

		await card.click({ button: 'right' });
		const openNote = menuItem(/^Open note$/i);
		await openNote.hover();
		await expect(openNote).toHaveClass(/\bselected\b/);
		await page.keyboard.press('ArrowUp');
		await expect(menuItem(/^Edit task$/i)).toHaveClass(/\bselected\b/);
		await page.keyboard.press('Enter');
		await expect(edit).toBeVisible();
		await expect(menu).toBeHidden();
		await closeEditor(edit);
	});
}

test('batch task menu activates its displayed keyboard shortcuts', async () => {
	const card = await openView('Task List');
	await card.click({ button: 'right', modifiers: ['Shift'] });
	const menu = page.locator('.menu:visible').last();
	const status = page.locator('.tn-picker').getByRole('combobox', { name: 'Status', exact: true });
	await expect(menu.getByText('1 task selected', { exact: true })).toBeVisible();
	await expect(menu.locator('.menu-item-shortcut kbd').getByText('S', { exact: true })).toBeVisible();
	await page.keyboard.press('s');
	await expect(status).toBeVisible();
	await expect(menu).toBeHidden();
	await page.keyboard.press('Escape');
	await expect(status).toBeHidden();
});

import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

const folder = `issue-2772-${Date.now()}`;
const task = `${folder}/Layout shortcuts task.md`;
const viewPath = `${folder}/Task List.base`;

let instance: ObsidianApp;
let page: Page;

test.beforeAll(async () => {
	instance = await launchObsidian();
	page = instance.page;
	await setObsidianViewport(page, { width: 1200, height: 850 });
	await page.evaluate(async ({ folder, task, viewPath }) => {
		const app = (window as any).app;
		app.workspace.leftSplit.collapse();
		app.workspace.rightSplit.collapse();
		await app.vault.createFolder(folder);
		await app.vault.create(task, '---\ntags: [task]\nstatus: open\npriority: normal\n---\n');
		await app.vault.create(viewPath, JSON.stringify({
			filters: { and: [`file.path == "${task}"`] },
			views: [{ type: 'tasknotesTaskList', name: 'Task List' }],
		}));
		await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(viewPath));
	}, { folder, task, viewPath });
});

test.afterAll(async () => {
	if (!instance) return;
	try {
		await page.evaluate(async (folder) => {
			const app = (window as any).app;
			for (const leaf of app.workspace.getLeavesOfType('bases')) leaf.detach();
			const fixture = app.vault.getAbstractFileByPath(folder);
			if (fixture) await app.vault.delete(fixture, true);
		}, folder);
	} finally {
		await closeObsidian(instance);
	}
});

async function dispatchKey(
	init: { key: string; code: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
	selector?: string
) {
	await page.evaluate(({ init, selector }) => {
		const target = (selector ? document.querySelector(selector) : document.activeElement) ?? document.body;
		target.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
	}, { init, selector });
}

async function closeEditor(editor: Locator) {
	const discard = page.getByRole('button', { name: 'Discard changes', exact: true });
	await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect.poll(async () => await discard.isVisible() || !(await editor.isVisible())).toBe(true);
	if (await discard.isVisible()) await discard.click();
	await expect(editor).toBeHidden();
}

test('task context menu activates letter shortcuts on Cyrillic layout while preserving Latin layout priority', async () => {
	const card = page.locator(`.workspace-leaf.mod-active .task-card[data-task-path="${task}"]`).first();
	const menu = page.locator('.menu:visible').last();
	const edit = page.locator('.modal.mod-tasknotes');
	await expect(card).toBeVisible();

	for (const [key, code, shiftKey, target] of [
		['у', 'KeyE', false, edit],
		['ы', 'KeyS', false, page.locator('.tn-picker').getByRole('combobox', { name: 'Status', exact: true })],
		['з', 'KeyP', false, page.locator('.tn-picker').getByRole('combobox', { name: 'Priority', exact: true })],
		['в', 'KeyD', false, page.locator('.tn-picker').getByRole('combobox', { name: 'Due date', exact: true })],
		['е', 'KeyT', false, page.locator('.tn-picker').getByRole('combobox', { name: 'Tags', exact: true })],
		['Р', 'KeyH', true, page.locator('.tn-picker').getByRole('combobox', { name: 'Scheduled date', exact: true })],
	] as const) {
		await card.click({ button: 'right' });
		await expect(menu).toBeVisible();
		await dispatchKey({ key, code, shiftKey });
		await expect(target, `Cyrillic ${key} (${code})`).toBeVisible();
		await expect(menu).toBeHidden();
		if (code === 'KeyE') await closeEditor(edit);
		else {
			await page.keyboard.press('Escape');
			await expect(target).toBeHidden();
		}
	}

	// Dvorak: key "." on physical KeyE must not activate Edit
	await card.click({ button: 'right' });
	await expect(menu).toBeVisible();
	await dispatchKey({ key: '.', code: 'KeyE' });
	await expect(menu).toBeVisible();
	await expect(edit).toBeHidden();

	// Dvorak: key "e" on physical KeyD must activate Edit rather than Due date
	await dispatchKey({ key: 'e', code: 'KeyD' });
	await expect(edit).toBeVisible();
	await expect(menu).toBeHidden();
	await closeEditor(edit);
});

test('task list shortcuts work on Cyrillic layout without blocking other Obsidian Mod shortcuts', async () => {
	const rootSelector = '.workspace-leaf.mod-active .tn-tasknotesTaskList';
	const root = page.locator(rootSelector).first();
	const card = page.locator(`.workspace-leaf.mod-active .task-card[data-task-path="${task}"]`).first();
	const statusPicker = page.locator('.tn-picker').getByRole('combobox', { name: 'Status', exact: true });
	const edit = page.locator('.modal.mod-tasknotes');
	const actionPalette = page.getByRole('combobox', { name: 'Type to search for an action...' });
	const commandPalette = page.locator('.prompt');

	await expect(card).toBeVisible();
	await root.focus();

	// Cyrillic j (о / KeyJ) focuses the first task
	await dispatchKey({ key: 'о', code: 'KeyJ' }, rootSelector);
	await expect(card).toHaveClass(/\btn-task-focused\b/);

	// Cyrillic s (ы / KeyS) opens status picker
	await dispatchKey({ key: 'ы', code: 'KeyS' }, rootSelector);
	await expect(statusPicker).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(statusPicker).toBeHidden();

	// Cyrillic e (у / KeyE) opens edit modal
	await dispatchKey({ key: 'у', code: 'KeyE' }, rootSelector);
	await expect(edit).toBeVisible();
	await closeEditor(edit);

	// Cyrillic Mod+K (л / KeyK) opens Task Action Palette
	await root.focus();
	await dispatchKey({ key: 'л', code: 'KeyK', ctrlKey: true }, rootSelector);
	await expect(actionPalette).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(actionPalette).toBeHidden();

	// Regular Obsidian Mod+P (Command Palette) still works while view has scope
	await root.focus();
	await page.keyboard.press(process.platform === 'darwin' ? 'Meta+p' : 'Control+p');
	await expect(commandPalette).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(commandPalette).toBeHidden();
});

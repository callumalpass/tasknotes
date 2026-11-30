import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

const folder = `issue-2751-${Date.now()}`;
const parentPath = `${folder}/Parent task.md`;
const subtaskPath = `${folder}/Subtask card.md`;

let instance: ObsidianApp;
let page: Page;

async function closeAllModals() {
	for (let attempt = 0; attempt < 5; attempt++) {
		if ((await page.locator('.modal-container').count()) === 0) break;
		await page.keyboard.press('Escape');
		const discard = page.getByRole('button', { name: 'Discard changes', exact: true });
		if (await discard.isVisible()) await discard.click();
		await page.waitForTimeout(100);
	}
}

async function openParentEditModal(): Promise<{ modal: Locator; subtaskRow: Locator }> {
	await page.evaluate(async (path) => {
		const app = (window as any).app;
		const plugin = app.plugins.plugins.tasknotes;
		const task = await plugin.cacheManager.getTaskInfo(path);
		if (!task) throw new Error(`Task not found in cache: ${path}`);
		plugin.openTaskEditModal(task);
	}, parentPath);

	const modal = page.locator('.modal-container.minimalist-task-modal').last();
	await expect(modal).toBeVisible();
	const subtaskRow = modal
		.locator(`.tn-task-modal__task-row[data-task-path="${subtaskPath}"]`)
		.first();
	await expect(subtaskRow).toBeVisible();
	return { modal, subtaskRow };
}

async function openSubtaskContextMenu(subtaskRow: Locator): Promise<Locator> {
	const title = subtaskRow.locator('.task-card__title-text');
	await title.click({ button: 'right' });
	const menu = page.locator('.menu:visible').last();
	await expect(menu).toBeVisible();
	return menu;
}

function menuItemByTitle(menu: Locator, title: RegExp): Locator {
	return menu
		.locator('.menu-item')
		.filter({ has: page.locator('.menu-item-title').filter({ hasText: title }) })
		.first();
}

async function readTaskFrontmatter(path: string): Promise<string> {
	return page.evaluate(async (filePath) => {
		const app = (window as any).app;
		const file = app.vault.getAbstractFileByPath(filePath);
		return file ? app.vault.read(file) : '';
	}, path);
}

test.beforeAll(async () => {
	instance = await launchObsidian();
	page = instance.page;
	await setObsidianViewport(page, { width: 1200, height: 850 });

	await page.evaluate(
		async ({ folder, parentPath, subtaskPath }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins.tasknotes;
			app.workspace.leftSplit.collapse();
			app.workspace.rightSplit.collapse();
			await app.vault.createFolder(folder);
			await app.vault.create(
				parentPath,
				`---\ntitle: Parent task\ntags: [task]\nstatus: open\npriority: normal\n---\n`
			);
			await app.vault.create(
				subtaskPath,
				`---\ntitle: Subtask card\ntags: [task]\nstatus: open\npriority: normal\ndue: 2026-06-15\nscheduled: 2026-06-10\nprojects:\n  - "[[Parent task]]"\n---\n`
			);
			await plugin.cacheManager.waitForFreshTaskData?.(parentPath);
			await plugin.cacheManager.waitForFreshTaskData?.(subtaskPath);
		},
		{ folder, parentPath, subtaskPath }
	);

	await expect
		.poll(async () =>
			page.evaluate(async ({ parentPath, subtaskPath }) => {
				const plugin = (window as any).app.plugins.plugins.tasknotes;
				const [parent, sub] = await Promise.all([
					plugin.cacheManager.getTaskInfo(parentPath),
					plugin.cacheManager.getTaskInfo(subtaskPath),
				]);
				return Boolean(parent && sub);
			}, { parentPath, subtaskPath })
		)
		.toBe(true);
});

test.afterAll(async () => {
	if (!instance) return;
	try {
		await closeAllModals();
		await page.evaluate(async (folderPath) => {
			const app = (window as any).app;
			const target = app.vault.getAbstractFileByPath(folderPath);
			if (target) await app.vault.delete(target, true);
		}, folder);
	} finally {
		await closeObsidian(instance);
	}
});

test('subtask priority dot and context menu entries open pickers inside the Task Edit modal', async () => {
	const { modal, subtaskRow } = await openParentEditModal();

	// 1. Clicking the subtask's priority dot opens the priority picker inside the modal and updates the task & card.
	await subtaskRow.locator('.task-card__priority-dot').click();
	const priorityPopover = modal.locator('> .tn-popover.tn-picker');
	await expect(priorityPopover).toBeVisible();
	await expect(priorityPopover.getByRole('combobox', { name: 'Priority', exact: true })).toBeVisible();
	await priorityPopover.getByRole('option', { name: 'High', exact: true }).click();
	await expect(priorityPopover).toBeHidden();
	await expect(subtaskRow).toHaveAttribute('data-priority', 'high');
	await expect.poll(() => readTaskFrontmatter(subtaskPath)).toContain('priority: high');

	// 2. Right-clicking the subtask card -> Status opens the status picker inside the modal and updates the task & card.
	let menu = await openSubtaskContextMenu(subtaskRow);
	await menuItemByTitle(menu, /^Status$/i).click();
	const statusPopover = modal.locator('> .tn-popover.tn-picker');
	await expect(statusPopover).toBeVisible();
	await expect(statusPopover.getByRole('combobox', { name: 'Status', exact: true })).toBeVisible();
	await statusPopover.getByRole('option', { name: 'Done', exact: true }).click();
	await expect(statusPopover).toBeHidden();
	await expect(subtaskRow).toHaveAttribute('data-status', 'done');
	await expect.poll(() => readTaskFrontmatter(subtaskPath)).toContain('status: done');

	// 3. Right-clicking the subtask card -> Priority opens the priority picker inside the modal and updates the task & card.
	menu = await openSubtaskContextMenu(subtaskRow);
	await menuItemByTitle(menu, /^Priority$/i).click();
	await expect(priorityPopover).toBeVisible();
	await priorityPopover.getByRole('option', { name: 'Low', exact: true }).click();
	await expect(priorityPopover).toBeHidden();
	await expect(subtaskRow).toHaveAttribute('data-priority', 'low');
	await expect.poll(() => readTaskFrontmatter(subtaskPath)).toContain('priority: low');

	// 4. Tags, Due date, Scheduled date, Recurrence, and Reminders all mount inside the modal and dismiss without closing it.
	for (const [menuLabel, comboboxName] of [
		[/^Tags$/i, 'Tags'],
		[/^Due date$/i, 'Due date'],
		[/^Scheduled date$/i, 'Scheduled date'],
		[/^Recurrence$/i, 'Recurrence'],
		[/^Reminders$/i, 'Reminders'],
	] as const) {
		menu = await openSubtaskContextMenu(subtaskRow);
		await menuItemByTitle(menu, menuLabel).click();
		const picker = modal.locator('> .tn-popover.tn-picker');
		await expect(picker, `${comboboxName} picker`).toBeVisible();
		await expect(picker.getByRole('combobox', { name: comboboxName, exact: true })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(picker).toBeHidden();
		await expect(modal).toBeVisible();
	}

	// 5. Clicking the subtask's due date opens the due date picker inside the modal; clicking inside the modal dismisses only the picker.
	await subtaskRow.getByRole('button', { name: /^Due:/i }).click();
	const duePicker = modal.locator('> .tn-popover.tn-picker');
	await expect(duePicker).toBeVisible();
	await expect(duePicker.getByRole('combobox', { name: 'Due date', exact: true })).toBeVisible();
	await modal.locator('.modal-title').click();
	await expect(duePicker).toBeHidden();
	await expect(modal).toBeVisible();

	await closeAllModals();
});

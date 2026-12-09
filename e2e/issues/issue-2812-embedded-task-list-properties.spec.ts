import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

test('Auto stacks wrapped properties in an embedded Task List so dated titles have room', async () => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Issue 2812 ${Date.now()}`;
	const basePath = `${folder}/task-default.base`;
	const notePath = `${folder}/Dashboard.md`;
	const titleText = 'Prepare the December project review';
	const description = 'Confirm the final acceptance criteria and review all open questions';
	const previousSettings = await page.evaluate(() => {
		const { app } = window as any;
		const { wrapTaskCardProperties, userFields } = app.plugins.plugins.tasknotes.settings;
		return { wrapTaskCardProperties, userFields };
	});

	try {
		await setObsidianViewport(page, { width: 1280, height: 900 });
		await page.evaluate(async ({ folder, basePath, notePath, titleText, description }) => {
			const { app } = window as any;
			const plugin = app.plugins.plugins.tasknotes;
			plugin.settings.wrapTaskCardProperties = true;
			plugin.settings.userFields = [
				...plugin.settings.userFields,
				{ id: 'issue-2812-label', key: '🔖', displayName: '版本', type: 'list' },
			];
			await plugin.saveSettings();

			await app.vault.createFolder(folder);
			await app.vault.create(`${folder}/${titleText}.md`, `---
status: in-progress
priority: high
tags: [task, research, sprint-planning, customer-follow-up]
contexts: [analysis, documentation, planning, coordination]
due: 2026-12-09
📋: ${description}
🔖: ["1.0"]
---

- [ ] Follow up
`);
			await app.vault.create(basePath, `filters:
  and:
    - file.folder == "${folder}"
    - status == "in-progress"
views:
  - type: tasknotesTaskList
    name: Tasks
    order: [note.status, note.priority, note.due, note.scheduled, file.tasks, file.tags, note.contexts, note.📋, "user:issue-2812-label"]
`);
			const note = await app.vault.create(notePath, '![[task-default.base]]\n');
			await app.workspace.getLeaf().openFile(note, { state: { mode: 'preview' } });
		}, { folder, basePath, notePath, titleText, description });

		const embed = page.locator('.workspace-leaf.mod-active .markdown-reading-view .bases-embed');
		const list = embed.locator('.tn-tasknotesTaskList');
		const title = list.getByText(titleText, { exact: true });
		const properties = list.locator('.task-card__metadata');
		await expect(title).toBeVisible();
		await expect(properties.getByText(description, { exact: true })).toBeVisible();
		await expect(properties).toContainText('1.0');
		await expect(properties.getByRole('button', { name: /^Due:/ })).toBeVisible();

		const setWidth = async (width: number) => {
			await embed.evaluate((el, width) => { el.style.width = `${width}px`; }, width);
			await expect.poll(() => list.evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(width);
		};
		const readLayout = () => title.evaluate(el => {
			const title = el.getBoundingClientRect();
			const metadata = el.closest('.task-card')!.querySelector('.task-card__metadata')!;
			const bounds = metadata.getBoundingClientRect();
			const values = metadata.querySelector('.task-card__metadata-values')!.getBoundingClientRect();
			return {
				titleWidth: title.width,
				propertiesBelowTitle: bounds.top >= title.bottom - 1,
				valuesWidth: values.width,
			};
		});

		await setWidth(450);
		await expect.poll(async () => (await readLayout()).propertiesBelowTitle).toBe(true);

		await setWidth(640);
		await expect.poll(async () => (await readLayout()).propertiesBelowTitle).toBe(true);
		const layout = await readLayout();
		expect(layout.titleWidth).toBeGreaterThan(250);
		expect(layout.valuesWidth).toBeGreaterThan(250);

		await embed.locator('.bases-toolbar-views-menu').click();
		await page.locator('.bases-toolbar-menu-item.mod-active .bases-toolbar-menu-item-icon').click();
		const menu = page.locator('.menu.bases-toolbar-menu');
		await menu.locator('.input-row').filter({ hasText: 'Property layout' })
			.getByRole('combobox').selectOption('same-line');
		await menu.locator('.close-icon').click();
		await expect.poll(async () => (await readLayout()).propertiesBelowTitle).toBe(false);
	} finally {
		try {
			await page.evaluate(async ({ folder, previousSettings }) => {
				const { app } = window as any;
				const plugin = app.plugins.plugins.tasknotes;
				Object.assign(plugin.settings, previousSettings);
				await plugin.saveSettings();
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			}, { folder, previousSettings });
		} finally {
			await closeObsidian(instance);
		}
	}
});

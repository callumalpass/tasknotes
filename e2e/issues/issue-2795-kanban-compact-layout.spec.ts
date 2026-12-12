import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

test('desktop Kanban Compact cards shrink without enlarging the status icon', async () => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Issue 2795 ${Date.now()}`;
	const taskPath = `${folder}/Review the proposal.md`;
	try {
		await setObsidianViewport(page, { width: 1200, height: 800 });
		await page.evaluate(async ({ folder, taskPath }) => {
			const { app } = window as any;
			await app.vault.createFolder(folder);
			await app.vault.create(taskPath, '---\ntags: [task]\nstatus: in-progress\npriority: high\ncontexts: [work]\ndue: 2026-12-12\n---\n');
			const board = await app.vault.create(`${folder}/Board.base`, `filters:
  and:
    - file.inFolder("${folder}")
    - file.hasTag("task")
views:
  - type: tasknotesKanban
    name: Board
    groupBy:
      property: status
      direction: ASC
    cardLayout: default
    order: [note.status, note.priority, note.due, note.contexts]
`);
			await app.workspace.getLeaf(false).openFile(board);
		}, { folder, taskPath });

		await page.addStyleTag({ content: 'body { --input-radius: 44px; }' });
		const leaf = page.locator('.workspace-leaf.mod-active');
		const card = leaf.locator(`.kanban-view__card-wrapper > .task-card[data-task-path="${taskPath}"]`);
		await expect(card).toBeVisible();
		await expect(card.getByRole('button', { name: /^Due:/ })).toBeVisible();

		const measure = () => card.evaluate(el => {
			const { paddingBlockStart, paddingInlineStart, borderRadius } = getComputedStyle(el);
			const fontSize = (selector: string) => parseFloat(getComputedStyle(el.querySelector(selector)!).fontSize);
			const size = (selector: string) => {
				const { width, height } = el.querySelector(selector)!.getBoundingClientRect();
				return [width, height];
			};
			return {
				height: el.getBoundingClientRect().height,
				borderRadius,
				blockPadding: parseFloat(paddingBlockStart),
				inlinePadding: parseFloat(paddingInlineStart),
				title: fontSize('.task-card__title-text'),
				metadata: fontSize('.task-card__metadata'),
				date: fontSize('.task-card__metadata-date--due'),
				status: size('.task-card__status-dot'),
				statusIcon: size('.task-card__status-dot svg'),
				priority: size('.task-card__priority-dot'),
			};
		});
		const chooseLayout = async (label: string) => {
			await leaf.locator('.bases-toolbar-views-menu').click();
			await page.locator('.bases-toolbar-menu-item.mod-active .bases-toolbar-menu-item-icon').click();
			const menu = page.locator('.menu.bases-toolbar-menu');
			await menu.locator('.input-row').filter({ has: page.getByText('Card layout', { exact: true }) })
				.getByRole('combobox').selectOption({ label });
			await menu.locator('.close-icon').click();
			await expect(menu).toBeHidden();
		};

		const defaults = await measure();
		await chooseLayout('Compact');
		await expect(card).toHaveClass(/task-card--layout-compact/);
		const compact = await measure();
		expect.soft(compact.borderRadius).toBe(defaults.borderRadius);
		expect.soft(compact.height).toBeLessThan(defaults.height);
		expect.soft(compact.blockPadding).toBeLessThan(defaults.blockPadding);
		expect.soft(compact.inlinePadding).toBeLessThan(defaults.inlinePadding);
		expect.soft(compact.title).toBeLessThan(defaults.title);
		expect.soft(compact.metadata).toBeLessThan(defaults.metadata);
		expect.soft(compact.date).toBeLessThan(defaults.date);
		expect.soft(compact.status).toEqual([14, 14]);
		expect.soft(compact.statusIcon).toEqual([14, 14]);
		expect.soft(compact.priority).toEqual([16, 16]);

		await chooseLayout('Default');
		await expect(card).not.toHaveClass(/task-card--layout-compact/);
		await expect.poll(measure).toEqual(defaults);
	} finally {
		try {
			await page.evaluate(async folder => {
				const { app } = window as any;
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			}, folder);
		} finally {
			await closeObsidian(instance);
		}
	}
});

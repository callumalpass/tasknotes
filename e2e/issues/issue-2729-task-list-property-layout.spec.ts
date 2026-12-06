import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

test('Task List property placement follows the Bases view option at both widths', async () => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Issue 2729 ${Date.now()}`;
	const taskPath = `${folder}/Review the proposal.md`;
	const datedTaskPath = `${folder}/Prepare the agenda.md`;
	const basePath = `${folder}/Property layout.base`;
	try {
		await setObsidianViewport(page, { width: 1200, height: 800 });
		await page.evaluate(async ({ folder, taskPath, datedTaskPath, basePath }) => {
			const { app } = window as any;
			await app.vault.createFolder(folder);
			await app.vault.create(taskPath, '---\ntags: [task]\nstatus: open\ncontexts: [work]\n---\n');
			await app.vault.create(datedTaskPath, '---\ntags: [task]\nstatus: open\ncontexts: [planning]\nscheduled: 2026-12-08\ndue: 2026-12-12\n---\n');
			await app.vault.create(basePath, `filters:
  and:
    - file.folder == "${folder}"
    - file.ext == "md"
views:
  - type: tasknotesTaskList
    name: Tasks
    order: [file.name, note.contexts, note.scheduled, note.due]
`);
		}, { folder, taskPath, datedTaskPath, basePath });
		await expect.poll(() => page.evaluate(path =>
			(window as any).app.metadataCache.getCache(path)?.frontmatter?.contexts, taskPath
		)).toEqual(['work']);

		const openBase = () => page.evaluate(async path => {
			const { app } = window as any;
			await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath(path));
		}, basePath);
		await openBase();

		const activeLeaf = page.locator('.workspace-leaf.mod-active');
		const list = activeLeaf.locator('.tn-tasknotesTaskList');
		const title = list.getByText('Review the proposal', { exact: true });
		const datedTitle = list.getByText('Prepare the agenda', { exact: true });
		const property = list.getByRole('button', { name: '@work', exact: true });
		await expect(title).toBeVisible();
		await expect(datedTitle).toBeVisible();
		await expect(property).toBeVisible();
		await expect(list.getByRole('button', { name: /^Scheduled:/ })).toBeVisible();
		await expect(list.getByRole('button', { name: /^Due:/ })).toBeVisible();
		const sameLine = () => property.evaluate(el => {
			const title = el.closest('.task-card')!.querySelector('.task-card__title-text')!;
			const propertyBox = el.getBoundingClientRect();
			const titleBox = title.getBoundingClientRect();
			return propertyBox.top < titleBox.bottom && propertyBox.left >= titleBox.right;
		});

		const setWidth = async (width: number) => {
			await list.evaluate((el, width) => { el.style.width = `${width}px`; }, width);
			await expect.poll(() => list.evaluate(el => el.clientWidth)).toBe(width);
		};

		// A pre-existing Base has no layout key and follows the 640px container rule.
		await setWidth(639);
		await expect.poll(sameLine).toBe(false);
		await setWidth(640);
		await expect.poll(sameLine).toBe(true);

		const menu = page.locator('.menu.bases-toolbar-menu');
		const openOptions = async () => {
			await activeLeaf.locator('.bases-toolbar-views-menu').click();
			await page.locator('.bases-toolbar-menu-item.mod-active .bases-toolbar-menu-item-icon').click();
		};
		const dropdown = menu.locator('.input-row')
			.filter({ has: page.getByText('Property layout', { exact: true }) }).getByRole('combobox');
		const chooseLayout = async (label: string) => {
			await openOptions();
			await dropdown.selectOption({ label });
			await menu.locator('.close-icon').click();
			await expect(menu).toBeHidden();
		};
		await openOptions();
		await expect(dropdown).toHaveValue('auto');
		await expect(dropdown.locator('option')).toHaveText(['Auto', 'Always new line', 'Always same line']);
		await menu.locator('.close-icon').click();

		await chooseLayout('Always new line');
		for (const width of [800, 450]) {
			await setWidth(width);
			await expect.poll(sameLine).toBe(false);
		}
		await chooseLayout('Always same line');
		for (const width of [450, 800]) {
			await setWidth(width);
			await expect.poll(sameLine).toBe(true);
		}
		await setWidth(320);
		await expect.poll(() => datedTitle.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(48);
		await expect.poll(() => datedTitle.evaluate(el => {
			const titleEdge = el.getBoundingClientRect().right;
			const metadata = el.closest('.task-card')!.querySelector('.task-card__metadata')!;
			return [...metadata.children].every(child =>
				child.getClientRects().length === 0 || child.getBoundingClientRect().left >= titleEdge - 1
			);
		})).toBe(true);

		await expect.poll(() => page.evaluate(async path => {
			const { app } = window as any;
			return app.vault.read(app.vault.getAbstractFileByPath(path));
		}, basePath)).toMatch(/propertyLayout: same-line/);
		await page.evaluate(() => (window as any).app.workspace.getLeaf().setViewState({ type: 'empty' }));
		await openBase();
		await setWidth(450);
		await expect.poll(sameLine).toBe(true);

		await chooseLayout('Auto');
		await setWidth(450);
		await expect.poll(sameLine).toBe(false);
		await setWidth(800);
		await expect.poll(sameLine).toBe(true);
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

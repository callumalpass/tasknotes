import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `MobileCollapsedIcon-${Date.now()}`;
const basePath = `${folder}/Board.base`;
const activeBoard = '.workspace-leaf.mod-active .kanban-view__board';
let instance: ObsidianApp;

test.beforeAll(async () => {
  instance = await launchObsidian();
  await setObsidianViewport(instance.page, { width: 700, height: 800 });
  await instance.page.evaluate(() => document.body.classList.add('is-mobile'));
  await instance.page.evaluate(async ({ folder, basePath, content }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const status = plugin.fieldMapper.toUserField('status');
    await app.vault.createFolder(folder);
    const note = (name: string, state: string) =>
      app.vault.create(`${folder}/${name}.md`, `---\n${status}: ${state}\nlane: Today\ntags: [${plugin.settings.taskTag}]\n---\n`);
    await note('Waiting', 'open');
    await note('Started', 'in-progress');
    await note('Finished', 'done');
    await app.vault.create(basePath, content);
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(basePath));
  }, {
    folder,
    basePath,
    content: stringify({
      views: [{
        type: 'tasknotesKanban',
        name: 'Board',
        filters: { and: [`file.inFolder("${folder}")`, 'file.ext == "md"'] },
        groupBy: { property: 'status', direction: 'ASC' },
        swimLane: 'note.lane',
      }],
    }),
  });
  await expect(instance.page.locator(`${activeBoard} .kanban-view__card-wrapper`)).toHaveCount(3);
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    await instance.page.evaluate(() => document.body.classList.remove('is-mobile'));
    await instance.page.evaluate(async folder => {
      const app = (window as any).app;
      const fixture = app.vault.getAbstractFileByPath(folder);
      if (fixture) await app.vault.delete(fixture, true);
    }, folder);
  } finally {
    await closeObsidian(instance);
  }
});

const openHeader = () => instance.page.locator(`${activeBoard} .kanban-view__column-header-cell[data-column-key="open"]`);

test('on phones, a collapsed column shows its whole status icon', async () => {
  const header = openHeader();
  await header.locator('.kanban-view__column-collapse-button').click();
  await expect(header).toHaveClass(/kanban-view__column--collapsed/);
  await expect(header).toHaveCSS('width', '48px');

  await expect.poll(() => header.evaluate(cell => {
    const box = cell.getBoundingClientRect();
    const icon = cell.querySelector('.kanban-view__column-icon')!.getBoundingClientRect();
    return Math.round(Math.max(box.left - icon.left, icon.right - box.right));
  }), { message: 'px of the status icon outside the collapsed column' }).toBeLessThanOrEqual(0);
});

test('on phones, a collapsed column with a status icon keeps a collapse button tall enough to tap', async () => {
  await expect(openHeader()).toHaveClass(/kanban-view__column--collapsed/);
  await expect(openHeader()).toHaveCSS('width', '48px');
  await expect.poll(() => openHeader().locator('.kanban-view__column-collapse-button').evaluate(button => button.getBoundingClientRect().height),
    { message: 'collapse button touch height (px)' }).toBeGreaterThanOrEqual(40);
});

test('on phones, a collapsed column with no status icon keeps its full-size collapse button', async () => {
  const lanesPath = `${folder}/Lanes.base`;
  await instance.page.evaluate(async ({ lanesPath, content }) => {
    const app = (window as any).app;
    await app.vault.create(lanesPath, content);
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(lanesPath));
  }, {
    lanesPath,
    content: stringify({
      views: [{
        type: 'tasknotesKanban',
        name: 'Lanes',
        filters: { and: [`file.inFolder("${folder}")`, 'file.ext == "md"'] },
        groupBy: { property: 'note.lane', direction: 'ASC' },
        swimLane: 'note.lane',
      }],
    }),
  });
  const header = instance.page.locator(`${activeBoard} .kanban-view__column-header-cell[data-column-key="Today"]`);
  await header.locator('.kanban-view__column-collapse-button').click();
  await expect(header).toHaveClass(/kanban-view__column--collapsed/);
  await expect(header.locator('.kanban-view__column-icon')).toHaveCount(0);
  await expect.poll(() => header.locator('.kanban-view__column-collapse-button').evaluate(button => button.getBoundingClientRect().width),
    { message: 'collapse button touch width (px)' }).toBeGreaterThanOrEqual(40);
});

import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `MobileSwimlaneCells-${Date.now()}`;
const basePath = `${folder}/Board.base`;
const activeBoard = '.workspace-leaf.mod-active .kanban-view__board';
const mixedLaneCells = `${activeBoard} .kanban-view__swimlane-column[data-swimlane="Mixed"]`;
let instance: ObsidianApp;

test.beforeAll(async () => {
  instance = await launchObsidian();
  await setObsidianViewport(instance.page, { width: 700, height: 800 });
  await instance.page.evaluate(() => document.body.classList.add('is-mobile'));
  await instance.page.evaluate(async ({ folder, basePath, content }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const status = plugin.fieldMapper.toUserField('status');
    const note = (name: string, state: string) =>
      app.vault.create(`${folder}/${name}.md`, `---\n${status}: ${state}\nlane: Mixed\ntags: [${plugin.settings.taskTag}]\n---\n`);
    await app.vault.createFolder(folder);
    for (let i = 0; i < 4; i++) await note(`Open ${i}`, 'open');
    await note('Done', 'done');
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
  await expect(instance.page.locator(`${activeBoard} .kanban-view__card-wrapper`)).toHaveCount(5);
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

test('on phones, a swimlane cell with fewer cards still fills the swimlane height', async () => {
  await expect(instance.page.locator(`${activeBoard} .kanban-view__swimlane-label[data-swimlane-key="Mixed"]`), 'phone layout').toHaveCSS('position', 'static');
  await expect(instance.page.locator(`${mixedLaneCells}[data-column="open"] .kanban-view__card-wrapper`)).toHaveCount(4);
  await expect(instance.page.locator(`${mixedLaneCells}[data-column="done"] .kanban-view__card-wrapper`)).toHaveCount(1);
  const gapsBelowCells = () => instance.page.locator(mixedLaneCells).evaluateAll(cells => ({
    cellsWithCards: cells.filter(cell => cell.querySelector('.kanban-view__card-wrapper')).length,
    gaps: cells.map(cell => {
      const row = cell.closest('.kanban-view__swimlane-row')!.getBoundingClientRect();
      return Math.round(row.bottom - cell.getBoundingClientRect().bottom);
    }).filter(gap => gap > 1),
  }));
  await expect.poll(gapsBelowCells, 'px left between a Mixed swimlane cell and the bottom of its swimlane').toEqual({ cellsWithCards: 2, gaps: [] });
});

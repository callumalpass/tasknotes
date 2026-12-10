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
  await instance.page.evaluate(() => document.body.classList.remove('is-mobile'));
  await instance.page.evaluate(async folder => {
    const app = (window as any).app;
    const fixture = app.vault.getAbstractFileByPath(folder);
    if (fixture) await app.vault.delete(fixture, true);
  }, folder);
  await closeObsidian(instance);
});

test('on phones, a swimlane cell with fewer cards still fills the swimlane height', async () => {
  const heights = await instance.page.locator(mixedLaneCells)
    .evaluateAll(cells => cells.map(cell => Math.round(cell.getBoundingClientRect().height)));
  expect(heights.length).toBeGreaterThan(1);
  expect(heights, 'Mixed swimlane cell heights (px)').toEqual(heights.map(() => heights[0]));
});

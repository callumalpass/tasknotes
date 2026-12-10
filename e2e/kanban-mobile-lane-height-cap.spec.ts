import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `MobileLaneHeight-${Date.now()}`;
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
    for (let i = 0; i < 14; i++) {
      await app.vault.create(`${folder}/Busy ${i}.md`, `---\n${status}: open\nlane: Busy\ntags: [${plugin.settings.taskTag}]\n---\n`);
    }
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
        maxSwimlaneHeight: 300,
      }],
    }),
  });
  await expect(instance.page.locator(`${activeBoard} .kanban-view__card-wrapper`)).toHaveCount(14);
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

test('on phones, the last card of a long swimlane is not cut off by the swimlane', async () => {
  const overhang = await instance.page.locator(`${activeBoard} .kanban-view__card-wrapper`).last().evaluate(card => {
    const row = card.closest('.kanban-view__swimlane-row')!;
    return Math.round(card.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom);
  });
  expect(overhang).toBeLessThanOrEqual(0);
});

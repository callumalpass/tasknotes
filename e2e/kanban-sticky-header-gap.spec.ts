import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `StickyHeaderGap-${Date.now()}`;
const basePath = `${folder}/Board.base`;
const activeBoard = '.workspace-leaf.mod-active .kanban-view__board';
let instance: ObsidianApp;

test.beforeAll(async () => {
  instance = await launchObsidian();
  await setObsidianViewport(instance.page, { width: 1100, height: 520 });
  await instance.page.evaluate(async ({ folder, basePath, content }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const status = plugin.fieldMapper.toUserField('status');
    await app.vault.createFolder(folder);
    for (let i = 0; i < 12; i++) {
      await app.vault.create(`${folder}/Task ${i}.md`, `---\n${status}: open\nlane: Lane ${i % 3}\ntags: [${plugin.settings.taskTag}]\n---\n`);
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
      }],
    }),
  });
  await expect(instance.page.locator(`${activeBoard} .kanban-view__card-wrapper`)).toHaveCount(12);
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    await instance.page.evaluate(async folder => {
      const app = (window as any).app;
      const fixture = app.vault.getAbstractFileByPath(folder);
      if (fixture) await app.vault.delete(fixture, true);
    }, folder);
  } finally {
    await closeObsidian(instance);
  }
});

for (const width of [1100, 700, 450]) {
  test(`swimlanes scrolled under the pinned column headers do not show above them (${width}px wide)`, async () => {
    await setObsidianViewport(instance.page, { width, height: 520 });
    const board = instance.page.locator(activeBoard);
    await board.evaluate(el => { el.scrollTop = 200; });
    await expect.poll(() => board.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    const boardTop = () => board.evaluate(el => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + el.clientWidth / 2, box.top + 0.5);
      const header = el.querySelector('.kanban-view__swimlane-row--header')!.getBoundingClientRect();
      return {
        row: hit?.closest('.kanban-view__swimlane-row')?.className ?? hit?.className ?? 'nothing',
        headerFlush: Math.abs(header.top - box.top) <= 0.5,
      };
    });
    await expect.poll(boardTop, `${width}px wide`).toEqual({ row: expect.stringContaining('kanban-view__swimlane-row--header'), headerFlush: true });
  });
}

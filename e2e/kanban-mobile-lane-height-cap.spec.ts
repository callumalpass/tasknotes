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
    for (let i = 0; i < 24; i++) {
      await app.vault.create(`${folder}/Crowded ${i}.md`, `---\n${status}: open\nlane: Crowded\ntags: [${plugin.settings.taskTag}]\n---\n`);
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
  await expect(instance.page.locator(`${activeBoard} .kanban-view__card-wrapper[data-task-path^="${folder}/Busy "]`)).toHaveCount(14);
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

const lastCardOverhang = (lane: string) => instance.page.locator(activeBoard).evaluate(async (board, lane) => {
  const row = board.querySelector(`.kanban-view__swimlane-column[data-swimlane="${lane}"]`)!.closest<HTMLElement>('.kanban-view__swimlane-row')!;
  for (const scroller of [board, ...row.querySelectorAll<HTMLElement>('.kanban-view__tasks-container')]) scroller.scrollTop = scroller.scrollHeight;
  await new Promise(requestAnimationFrame);
  const cards = [...row.querySelectorAll<HTMLElement>('.kanban-view__card-wrapper')];
  const lastCard = cards.reduce((last, card) => Number(card.closest<HTMLElement>('[data-virtual-index]')?.dataset.virtualIndex ?? cards.indexOf(card)) >=
    Number(last.closest<HTMLElement>('[data-virtual-index]')?.dataset.virtualIndex ?? cards.indexOf(last)) ? card : last);
  const rowBox = row.getBoundingClientRect();
  return {
    shownCards: Number(lastCard.closest<HTMLElement>('[data-virtual-index]')?.dataset.virtualIndex ?? cards.length - 1) + 1,
    rowTallerThanLimit: rowBox.height > 300,
    overhang: Math.max(0, Math.round(lastCard.getBoundingClientRect().bottom - rowBox.bottom)),
  };
}, lane);

test('on mobile, the last card of a long swimlane is not cut off by the swimlane', async () => {
  await expect.poll(() => lastCardOverhang('Busy')).toEqual({ shownCards: 14, rowTallerThanLimit: true, overhang: 0 });
});

test('on mobile, the last card of a swimlane long enough to scroll its cards is not cut off', async () => {
  await expect(instance.page.locator(`${activeBoard} .kanban-view__tasks-container--virtual`)).toHaveCount(1);
  await expect.poll(() => lastCardOverhang('Crowded')).toEqual({ shownCards: 24, rowTallerThanLimit: true, overhang: 0 });
});

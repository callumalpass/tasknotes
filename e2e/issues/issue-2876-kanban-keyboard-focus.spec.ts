import { expect, test, type Locator } from '@playwright/test';
import { stringify } from 'yaml';
import { closeObsidian, launchObsidian } from '../obsidian';

// Sample just inside each edge. An outline can have the expected computed
// style but be clipped by the scroller or painted over by the next card.
async function edgePixels(card: Locator): Promise<Record<string, string>> {
  const clip = (await card.boundingBox())!;
  const png = await card.page().screenshot({ clip });
  return card.page().evaluate(async ({ data, width, height }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    // Sample in CSS pixels even on a high-DPI display.
    const canvas = document.createElement('canvas');
    const w = canvas.width = Math.round(width);
    const h = canvas.height = Math.round(height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, w, h);
    const pixel = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data.join(',');
    return {
      top: pixel(w / 2, 1),
      bottom: pixel(w / 2, h - 2),
      left: pixel(1, h / 2),
      right: pixel(w - 2, h / 2),
    };
  }, { data: png.toString('base64'), width: clip.width, height: clip.height });
}

test('keyboard focus paints all four edges of a card in a virtual Kanban swimlane', async () => {
  const instance = await launchObsidian();
  const { page } = instance;
  const folder = `KanbanFocus-${Date.now()}`;
  try {
    const content = stringify({
      views: [{
        type: 'tasknotesKanban',
        name: 'Board',
        filters: { and: [`file.inFolder("${folder}")`, 'file.ext == "md"'] },
        groupBy: { property: 'status', direction: 'ASC' },
        swimLane: 'note.lane',
        maxSwimlaneHeight: 300,
      }],
    });
    await page.evaluate(async ({ folder, content }) => {
      const app = (window as any).app;
      const plugin = app.plugins.plugins.tasknotes;
      const status = plugin.fieldMapper.toUserField('status');
      await app.vault.createFolder(folder);
      for (let i = 0; i < 20; i++) {
        await app.vault.create(`${folder}/Task ${i}.md`, `---\n${status}: open\nlane: Busy\ntags: [${plugin.settings.taskTag}]\n---\n`);
      }
      await app.workspace.getLeaf(false).openFile(await app.vault.create(`${folder}/Board.base`, content));
    }, { folder, content });

    const root = page.locator('.workspace-leaf.mod-active .tn-tasknotesKanban');
    const lane = root.locator('.kanban-view__tasks-container--virtual');
    await expect.poll(() => lane.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.mouse.move(0, 0);
    await root.focus();
    const first = lane.locator('.task-card').first();
    await expect(first).toBeInViewport({ ratio: 1 });
    const resting = await edgePixels(first);
    await page.keyboard.press('j');
    await expect(first).toHaveClass(/tn-task-focused/);
    await expect.poll(async () => {
      const focused = await edgePixels(first);
      return Object.keys(resting).filter(edge => focused[edge] === resting[edge]);
    }, { message: 'Edges unchanged by keyboard focus' }).toEqual([]);
  } finally {
    try {
      await page.evaluate(async folder => {
        const vault = (window as any).app.vault;
        const fixture = vault.getAbstractFileByPath(folder);
        if (fixture) await vault.delete(fixture, true);
      }, folder);
    } finally {
      await closeObsidian(instance);
    }
  }
});

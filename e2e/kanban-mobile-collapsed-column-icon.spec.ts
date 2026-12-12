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

const showBase = (path: string) => instance.page.evaluate(async path => {
  const app = (window as any).app;
  if (app.workspace.getActiveFile()?.path !== path) await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
}, path);
const header = (key: string) => instance.page.locator(`${activeBoard} .kanban-view__column-header-cell[data-column-key="${key}"]`);
const collapseButton = (key: string) => header(key).locator('.kanban-view__column-collapse-button');
const toggleAndWaitForRender = async (key: string, toggle: () => Promise<void>) => {
  const beforeRender = await collapseButton(key).elementHandle();
  await toggle();
  // The saved collapse state re-renders the board; a click on the old header is lost.
  await instance.page.waitForFunction(button => !button?.isConnected, beforeRender);
};
const setColumnCollapsed = async (key: string, collapsed: boolean) => {
  if (await collapseButton(key).getAttribute('aria-expanded') !== String(!collapsed)) {
    await toggleAndWaitForRender(key, () => collapseButton(key).click());
  }
};
const collapseColumn = async (key: string) => {
  await setColumnCollapsed(key, true);
  await expect(header(key)).toHaveClass(/kanban-view__column--collapsed/);
  await expect(header(key)).toHaveCSS('width', '48px');
};
const expandColumn = async (key: string) => {
  await setColumnCollapsed(key, false);
  await expect(header(key)).not.toHaveClass(/kanban-view__column--collapsed/);
};

test('on phones, a collapsed column shows its whole status icon', async () => {
  await showBase(basePath);
  await collapseColumn('open');
  await expect.poll(() => header('open').evaluate(cell => {
    if (!cell.isConnected) return Infinity;
    const box = cell.getBoundingClientRect();
    const icon = cell.querySelector('.kanban-view__column-icon')!.getBoundingClientRect();
    return Math.round(Math.max(box.left - icon.left, icon.right - box.right));
  }), { message: 'px of the status icon outside the collapsed column' }).toBeLessThanOrEqual(0);
});

test('on phones, a collapsed column with a status icon expands from a tap anywhere on its header', async () => {
  await showBase(basePath);
  await collapseColumn('open');
  await expect.poll(() => header('open').evaluate(cell => {
    const box = cell.getBoundingClientRect();
    const misses: string[] = [];
    for (const x of [box.left + 2, box.left + box.width / 2, box.right - 2]) {
      for (const y of [box.top + 2, box.top + box.height / 2, box.bottom - 2]) {
        const hit = document.elementFromPoint(x, y);
        if (!hit?.closest('.kanban-view__column-collapse-button')) misses.push(`${Math.round(x - box.left)},${Math.round(y - box.top)}: ${hit?.getAttribute('class') ?? hit?.tagName}`);
      }
    }
    return misses;
  }), { message: 'points on the collapsed header that miss the collapse button' }).toEqual([]);
  let iconCentre = { x: 0, y: 0 };
  await expect(async () => {
    const icon = await header('open').locator('.kanban-view__column-icon').boundingBox();
    const cell = await header('open').boundingBox();
    expect(icon && cell, 'the collapsed header and its status icon on screen').toBeTruthy();
    iconCentre = { x: icon!.x - cell!.x + icon!.width / 2, y: icon!.y - cell!.y + icon!.height / 2 };
  }).toPass();
  for (const position of [{ x: 2, y: 2 }, iconCentre]) {
    await collapseColumn('open');
    await toggleAndWaitForRender('open', () => header('open').click({ position }));
    await expect(header('open')).not.toHaveClass(/kanban-view__column--collapsed/);
  }
});

test('on phones, an open column with a status icon keeps its full-size collapse button', async () => {
  await showBase(basePath);
  await expandColumn('open');
  await expect.poll(() => collapseButton('open').evaluate(button => button.getBoundingClientRect().width), {
    message: 'open column collapse button touch width (px)',
  }).toBeGreaterThanOrEqual(40);
});

test('on phones, a tap on an open column header away from its collapse button does not reach the button', async () => {
  await showBase(basePath);
  await expandColumn('open');
  await expect.poll(() => header('open').evaluate(cell => {
    const button = cell.querySelector('.kanban-view__column-collapse-button')!.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    const hit = document.elementFromPoint((box.left + button.left) / 2, box.top + box.height / 2);
    return { insideHeader: !!hit && cell.contains(hit), onButton: !!hit?.closest('.kanban-view__column-collapse-button') };
  }), { message: 'where a point left of the collapse button lands' }).toEqual({ insideHeader: true, onButton: false });
});

test('on phones, a collapsed column with no status icon keeps its full-size collapse button', async () => {
  const lanesPath = `${folder}/Lanes.base`;
  await instance.page.evaluate(async ({ lanesPath, content }) => {
    const app = (window as any).app;
    if (!app.vault.getAbstractFileByPath(lanesPath)) await app.vault.create(lanesPath, content);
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
  await showBase(lanesPath);
  await collapseColumn('Today');
  await expect(header('Today').locator('.kanban-view__column-icon')).toHaveCount(0);
  await expect.poll(() => collapseButton('Today').evaluate(button => button.getBoundingClientRect().width),
    { message: 'collapse button touch width (px)' }).toBeGreaterThanOrEqual(40);
});

test.describe('in the phone app', () => {
  // Switching the phone app on or off reloads Obsidian into a new page.
  const setPhoneApp = async (on: boolean) => {
    const isOn = await instance.page.evaluate(() => document.body.classList.contains('emulate-mobile')).catch(() => null);
    if (isOn !== on) await instance.page.evaluate(on => (window as any).app.emulateMobile(on), on).catch(() => undefined);
    await expect.poll(async () => {
      const page = instance.page.context().pages().find(candidate => !candidate.isClosed() && candidate.url().startsWith('app://'));
      if (!page) return null;
      instance.page = page;
      return page.evaluate(() => [
        document.body.classList.contains('emulate-mobile'),
        (window as any).app?.plugins?.plugins?.tasknotes?.initializationComplete === true,
      ]).catch(() => null);
    }, { timeout: 60000 }).toEqual([on, true]);
  };

  test.beforeAll(async () => {
    await setPhoneApp(true);
    await setObsidianViewport(instance.page, { width: 700, height: 800 });
  });

  test.afterAll(async () => {
    await setPhoneApp(false);
    await instance.page.evaluate(() => document.body.classList.add('is-mobile'));
  });

  test('a long press on a collapsed column\'s header picks the column up to move it', async () => {
    await showBase(basePath);
    await collapseColumn('open');
    const order = () => instance.page.locator(`${activeBoard} .kanban-view__column-header-cell`).evaluateAll(cells => cells.map(cell => (cell as HTMLElement).dataset.columnKey));
    expect((await order()).indexOf('open'), 'the collapsed column starts left of "done"').toBeLessThan((await order()).indexOf('done'));
    const press = (await header('open').locator('.kanban-view__column-icon').boundingBox())!;
    const target = (await header('done').boundingBox())!;
    const cdp = await instance.page.context().newCDPSession(instance.page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    try {
      const start = { x: press.x + press.width / 2, y: press.y + press.height / 2, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      await instance.page.waitForTimeout(600);
      for (let step = 1; step <= 8; step++) {
        const x = start.x + ((target.x + target.width * 0.75 - start.x) * step) / 8;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...start, x }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await cdp.detach();
    }
    await expect.poll(async () => {
      const columns = await order();
      return columns.indexOf('open') > columns.indexOf('done');
    }, { message: 'the collapsed column moved past "done"' }).toBe(true);
  });
});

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
  const positions: { x: number; y: number }[] = [];
  await expect(async () => {
    const icon = await header('open').locator('.kanban-view__column-icon').boundingBox();
    const cell = await header('open').boundingBox();
    expect(icon && cell, 'the collapsed header and its status icon on screen').toBeTruthy();
    positions.splice(0, positions.length,
      { x: 2, y: 2 },
      { x: cell!.width - 2, y: cell!.height - 2 },
      { x: icon!.x - cell!.x + icon!.width / 2, y: icon!.y - cell!.y + icon!.height / 2 });
  }).toPass();
  for (const position of positions) {
    await collapseColumn('open');
    await toggleAndWaitForRender('open', () => header('open').click({ position }));
    await expect(header('open'), `tapped at ${Math.round(position.x)},${Math.round(position.y)}`).not.toHaveClass(/kanban-view__column--collapsed/);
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

  // The phone app picks its phone or tablet layout from the window size as it starts.
  test.beforeAll(async () => {
    await setObsidianViewport(instance.page, { width: 420, height: 800 });
    await setPhoneApp(true);
    await setObsidianViewport(instance.page, { width: 420, height: 800 });
    await expect(instance.page.locator('body')).toHaveClass(/\bis-phone\b/);
  });

  test.afterAll(async () => {
    await setPhoneApp(false);
    await instance.page.evaluate(() => document.body.classList.add('is-mobile'));
  });

  const withTouch = async (drive: (touch: (type: string, point?: { x: number; y: number }) => Promise<void>) => Promise<void>) => {
    const cdp = await instance.page.context().newCDPSession(instance.page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    try {
      await drive(async (type, point) => {
        await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ ...point, id: 1 }] : [] });
      });
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await cdp.detach();
    }
  };
  const iconCentre = async (key: string) => {
    const iconEl = header(key).locator('.kanban-view__column-icon');
    await iconEl.scrollIntoViewIfNeeded();
    const icon = (await iconEl.boundingBox())!;
    return { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 };
  };
  const pickedUp = (key: string) => expect(header(key)).toHaveClass(/kanban-view__touch-drag-source/);

  test('a long press on a collapsed column\'s header picks the column up to move it', async () => {
    await showBase(basePath);
    await collapseColumn('open');
    const order = () => instance.page.locator(`${activeBoard} .kanban-view__column-header-cell`).evaluateAll(cells => cells.map(cell => (cell as HTMLElement).dataset.columnKey));
    const before = await order();
    const neighbour = before[before.indexOf('open') + 1];
    expect(neighbour, 'a column to the right of the collapsed one').toBeTruthy();
    const start = await iconCentre('open');
    const target = (await header(neighbour).boundingBox())!;
    await withTouch(async touch => {
      await touch('touchStart', start);
      await pickedUp('open');
      for (let step = 1; step <= 8; step++) {
        await touch('touchMove', { ...start, x: start.x + ((target.x + target.width * 0.75 - start.x) * step) / 8 });
      }
      await touch('touchEnd');
    });
    await expect.poll(async () => {
      const columns = await order();
      return columns.indexOf('open') > columns.indexOf(neighbour);
    }, { message: 'the collapsed column moved past its right-hand neighbour' }).toBe(true);
  });

  test('a long press on a collapsed column\'s header let go without moving leaves the column collapsed', async () => {
    await showBase(basePath);
    await collapseColumn('open');
    const start = await iconCentre('open');
    await withTouch(async touch => {
      await touch('touchStart', start);
      await pickedUp('open');
      await touch('touchEnd');
    });
    await expect(header('open')).not.toHaveClass(/kanban-view__touch-drag-source/);
    await instance.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(collapseButton('open')).toHaveAttribute('aria-expanded', 'false');
    await expect(header('open')).toHaveClass(/kanban-view__column--collapsed/);
  });
});

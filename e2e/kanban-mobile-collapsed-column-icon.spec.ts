import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `MobileCollapsedIcon-${Date.now()}`;
const basePath = `${folder}/Board.base`;
const activeBoard = '.workspace-leaf.mod-active .kanban-view__board';
const phoneViewport = { width: 700, height: 800 };
let instance: ObsidianApp;

test.beforeAll(async () => {
  instance = await launchObsidian();
  await setObsidianViewport(instance.page, phoneViewport);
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
  if (!beforeRender) throw new Error("Missing column collapse button");
  try {
    await toggle();
    // The saved collapse state re-renders the board. A click on the old header is lost.
    await expect.poll(() => beforeRender.evaluate(button => button.isConnected)).toBe(false);
  } finally {
    await beforeRender.dispose();
  }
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

const expectWholeStatusIcon = async () => {
  await expect.poll(() => header('open').evaluate(cell => {
    if (!cell.isConnected) return Infinity;
    const box = cell.getBoundingClientRect();
    const icon = cell.querySelector('.kanban-view__column-icon')!.getBoundingClientRect();
    return Math.round(Math.max(box.left - icon.left, icon.right - box.right));
  }), { message: 'px of the status icon outside the collapsed column' }).toBeLessThanOrEqual(0);
};

test('tablet column controls and status icons fit without hovering', async () => {
  const { page } = instance;
  await setObsidianViewport(page, { width: 1280, height: 800 });
  await page.evaluate(() => document.body.classList.add('is-tablet'));
  try {
    await page.mouse.move(0, 0);
    const toggle = collapseButton('open');
    const add = header('open').locator('.kanban-view__add-task-button');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveCSS('opacity', '1');
    await expect(toggle.locator('svg')).toBeVisible();
    await expect(add).toHaveCSS('opacity', '1');
    await expect(add.locator('svg')).toBeVisible();
    await collapseColumn('open');
    await expect(toggle.locator('svg')).toBeVisible();
    await expectWholeStatusIcon();
    await expandColumn('open');
  } finally {
    await page.evaluate(() => document.body.classList.remove('is-tablet'));
    await setObsidianViewport(page, phoneViewport);
  }
});

test('on phones, a collapsed column shows its whole status icon', async () => {
  await showBase(basePath);
  await collapseColumn('open');
  await expectWholeStatusIcon();
});

test('on phones, a collapsed column with a status icon expands from a tap anywhere on its header', async () => {
  await showBase(basePath);
  await collapseColumn('open');
  const cell = (await header('open').boundingBox())!;
  const icon = (await header('open').locator('.kanban-view__column-icon').boundingBox())!;
  const taps = {
    'top-left corner': { x: 2, y: 2 },
    'bottom-right corner': { x: cell.width - 2, y: cell.height - 2 },
    'status icon': { x: icon.x - cell.x + icon.width / 2, y: icon.y - cell.y + icon.height / 2 },
  };
  for (const [where, position] of Object.entries(taps)) {
    await collapseColumn('open');
    await toggleAndWaitForRender('open', () => header('open').click({ position }));
    await expect(header('open'), `tapped at its ${where}`).not.toHaveClass(/kanban-view__column--collapsed/);
  }
});

test('on phones, an open column with a status icon keeps its full-size collapse button', async () => {
  await showBase(basePath);
  await expandColumn('open');
  await expect.poll(() => collapseButton('open').evaluate(button => button.getBoundingClientRect().width), {
    message: 'open column collapse button touch width (px)',
  }).toBeGreaterThanOrEqual(40);
});

const nextFrames = () => instance.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test('on phones, a tap on an open column header away from its collapse button leaves the column open', async () => {
  await showBase(basePath);
  await expandColumn('open');
  await header('open').click({ position: { x: 2, y: 2 } });
  await nextFrames();
  await expect(collapseButton('open')).toHaveAttribute('aria-expanded', 'true');
  await expect(header('open')).not.toHaveClass(/kanban-view__column--collapsed/);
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
    test.setTimeout(180000);
    await setObsidianViewport(instance.page, { width: 420, height: 800 });
    await setPhoneApp(true);
    await setObsidianViewport(instance.page, { width: 420, height: 800 });
    await expect(instance.page.locator('body')).toHaveClass(/\bis-phone\b/);
  });

  test.afterAll(async () => {
    test.setTimeout(180000);
    await setPhoneApp(false);
  });

  type Touch = (...event: ['touchStart' | 'touchMove', { x: number; y: number }] | ['touchEnd']) => Promise<void>;
  const withTouch = async (drive: (touch: Touch) => Promise<void>) => {
    const cdp = await instance.page.context().newCDPSession(instance.page);
    try {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await drive(async (...[type, point]) => {
        await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ ...point, id: 1 }] : [] });
      });
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }).finally(() => cdp.detach());
    }
  };
  const iconCentre = async (key: string) => {
    const iconEl = header(key).locator('.kanban-view__column-icon');
    await iconEl.scrollIntoViewIfNeeded();
    const icon = (await iconEl.boundingBox())!;
    return { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 };
  };
  const pickedUp = (key: string) => expect(header(key)).toHaveClass(/kanban-view__touch-drag-source/);

  test('should expand a collapsed column on a short tap on its status icon', async () => {
    await showBase(basePath);
    await collapseColumn('open');
    const start = await iconCentre('open');
    await toggleAndWaitForRender('open', () => withTouch(async touch => {
      await touch('touchStart', start);
      await touch('touchEnd');
    }));
    await expect(collapseButton('open')).toHaveAttribute('aria-expanded', 'true');
  });

  test('a long press on a collapsed column\'s header picks the column up to move it', async () => {
    await showBase(basePath);
    await collapseColumn('open');
    const order = () => instance.page.locator(`${activeBoard} .kanban-view__column-header-cell`).evaluateAll(cells => cells.map(cell => (cell as HTMLElement).dataset.columnKey));
    const before = await order();
    const neighbour = before[before.indexOf('open') + 1];
    if (!neighbour) throw new Error('Expected a column to the right of the collapsed one');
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
    await expect.poll(
      async () => (await order()).filter(key => key === neighbour || key === 'open'),
      { message: 'the collapsed column moved past its right-hand neighbour' },
    ).toEqual([neighbour, 'open']);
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
    await nextFrames();
    await expect(collapseButton('open')).toHaveAttribute('aria-expanded', 'false');
    await expect(header('open')).toHaveClass(/kanban-view__column--collapsed/);
  });
});

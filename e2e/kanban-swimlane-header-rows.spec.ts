import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `SwimlaneHeaderRows-${Date.now()}`;
const basePath = `${folder}/Board.base`;
const longLane = 'Waiting on the quarterly release review with the finance team and the external auditors';
let instance: ObsidianApp;

const activeBoard = '.workspace-leaf.mod-active .kanban-view__board';

test.beforeAll(async () => {
  instance = await launchObsidian();
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  await instance.page.evaluate(async ({ folder, basePath, content, longLane }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const status = plugin.fieldMapper.toUserField('status');
    await app.vault.createFolder(folder);
    const note = (name: string, state: string, lane: string) =>
      app.vault.create(`${folder}/${name}.md`, `---\n${status}: ${state}\nlane: ${lane}\ntags: [${plugin.settings.taskTag}]\n---\n`);
    for (let i = 0; i < 24; i++) await note(`Busy ${i}`, 'open', 'Busy');
    await note('Long one', 'in-progress', longLane);
    await note('Done one', 'done', 'Quiet');
    await app.vault.create(basePath, content);
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(basePath));
  }, {
    folder,
    basePath,
    longLane,
    content: stringify({
      views: [{
        type: 'tasknotesKanban',
        name: 'Board',
        filters: { and: [`file.inFolder("${folder}")`, 'file.ext == "md"'] },
        groupBy: { property: 'status', direction: 'ASC' },
        swimLane: 'note.lane',
        columnWidth: 420,
      }],
    }),
  });
  await expect(instance.page.locator(`${activeBoard} .kanban-view__swimlane-label[data-swimlane-key]`)).toHaveCount(3);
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

test.afterEach(async () => {
  await scrollBoard({ top: 0, left: 0 });
});

const bar = (lane: string) => `${activeBoard} .kanban-view__swimlane-label[data-swimlane-key="${lane}"]`;
const board = () => instance.page.locator(activeBoard);
const scrollBoard = async (position: { top?: number; left?: number }) => {
  await board().evaluate((el, position) => el.scrollTo(position), position);
  await instance.page.evaluate(() => new Promise(requestAnimationFrame));
};
const nameBox = async () => (await instance.page.locator(`${bar('Busy')} .kanban-view__swimlane-label-content`).boundingBox())!;
const barGapBelowHeader = async () => {
  const header = (await instance.page.locator(`${activeBoard} .kanban-view__swimlane-row--header`).boundingBox())!;
  const laneBar = (await instance.page.locator(bar('Busy')).boundingBox())!;
  return Math.abs(laneBar.y - (header.y + header.height));
};

const total = (lane = 'Busy') => instance.page.locator(`${bar(lane)} .kanban-view__swimlane-count`);
const expectFullName = async (wraps: boolean) => {
  const title = instance.page.locator(`${bar(longLane)} .kanban-view__swimlane-title`);
  await expect(title).toHaveAttribute('aria-label', longLane);
  await expect.poll(() => title.evaluate(el => {
    const board = el.closest<HTMLElement>('.kanban-view__board')!;
    const rect = el.getBoundingClientRect();
    return {
      fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      withinBoard: rect.right <= board.getBoundingClientRect().left + board.clientWidth + 1,
      wraps: rect.height > 1.5 * parseFloat(getComputedStyle(el).lineHeight),
    };
  })).toEqual({ fits: true, withinBoard: true, wraps });
};

const expectTotalsBelowNames = async () => {
  await expect(total()).toHaveText('24 tasks');
  await expect(total('Quiet')).toHaveText('1 task');
  await expect.poll(() => board().evaluate(el => Array.from(el.querySelectorAll('.kanban-view__swimlane-label'))
    .filter(label => {
      const name = label.querySelector('.kanban-view__swimlane-title')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(label.querySelector('.kanban-view__swimlane-count')!);
      const count = range.getBoundingClientRect();
      return count.top < name.bottom || Math.abs(name.left - count.left) > 1;
    }).map(label => label.textContent))).toEqual([]);
};

test('should place every task total on a second line aligned with the name', expectTotalsBelowNames);

test('should use one line for a name that fits across the board', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  await expectFullName(false);
});

test('should wrap the full name at the visible width in a narrow pane', async () => {
  await setObsidianViewport(instance.page, { width: 560, height: 700 });
  await expectFullName(true);
  await expectTotalsBelowNames();
});

test('should show the total and cards below a name taller than the lane height limit', async () => {
  await setObsidianViewport(instance.page, { width: 560, height: 700 });
  const renameLane = (name: string) => instance.page.evaluate(async ({ path, name }) => {
    const app = (window as any).app;
    await app.fileManager.processFrontMatter(app.vault.getAbstractFileByPath(path), (fields: any) => { fields.lane = name; });
  }, { path: `${folder}/Long one.md`, name });
  const name = longLane.repeat(26);
  try {
    await renameLane(name);
    await expect(total(name)).toHaveText('1 task');
    const bounds = await total(name).evaluate(el => {
      const row = el.closest('.kanban-view__swimlane-row')!;
      const title = row.querySelector('.kanban-view__swimlane-title')!;
      const card = row.querySelector('.kanban-view__card-wrapper')!;
      return {
        tallerThanLimit: title.getBoundingClientRect().height > parseFloat(getComputedStyle(row).maxHeight),
        totalFits: el.getBoundingClientRect().bottom <= row.getBoundingClientRect().bottom,
        cardBelowTotal: card.getBoundingClientRect().top >= el.getBoundingClientRect().bottom,
      };
    });
    expect(bounds).toEqual({ tallerThanLimit: true, totalFits: true, cardBelowTotal: true });
  } finally {
    await renameLane(longLane);
    await expect(total(longLane)).toHaveText('1 task');
  }
});

test('the lane cells are not cut off below the name bar', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  await expect.poll(() => instance.page.locator(`${activeBoard} .kanban-view__swimlane-row`).evaluateAll(rows => {
    const cells = rows.flatMap(row => Array.from(row.querySelectorAll<HTMLElement>(':scope > .kanban-view__swimlane-column'))
      .map(cell => ({ cell, rowBottom: row.getBoundingClientRect().bottom })));
    if (cells.length === 0) return ['no lane cells on the board'];
    const busyReachesItsCap = rows.some(row => row.querySelector('[data-swimlane="Busy"]')
      && row.getBoundingClientRect().height >= parseFloat(getComputedStyle(row).maxHeight) - 1);
    if (!busyReachesItsCap) return ['the Busy lane does not reach its height cap'];
    return cells.filter(({ cell, rowBottom }) => cell.getBoundingClientRect().bottom > rowBottom + 1)
      .map(({ cell }) => cell.dataset.swimlane);
  })).toEqual([]);
});

test('the name stays at the left while the board scrolls sideways', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  const before = (await nameBox()).x;
  await scrollBoard({ left: 500 });
  expect(await board().evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(async () => Math.abs((await nameBox()).x - before), 'px the name moved').toBeLessThan(1);
  await expect(instance.page.locator(`${bar('Busy')} .kanban-view__swimlane-title`)).toBeInViewport();
});

test('the name stays at the right while a right-to-left board scrolls sideways', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  await instance.page.evaluate(() => {
    document.body.dir = 'rtl';
    document.body.classList.add('mod-rtl');
  });
  try {
    const before = await nameBox();
    const count = (await total().boundingBox())!;
    await scrollBoard({ left: -500 });
    expect((await total().boundingBox())!.x).toBeCloseTo(count.x, 0);
    expect(await board().evaluate(el => el.scrollLeft)).toBeLessThan(0);
    await expect.poll(async () => { const after = await nameBox(); return Math.abs(after.x + after.width - (before.x + before.width)); }, 'px the name moved').toBeLessThan(1);
    await expect(instance.page.locator(`${bar('Busy')} .kanban-view__swimlane-title`)).toBeInViewport();
  } finally {
    await instance.page.evaluate(() => {
      document.body.dir = '';
      document.body.classList.remove('mod-rtl');
    });
  }
});

test('the drag grip shown on hover does not cover the swimlane count', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  await instance.page.locator(bar('Busy')).hover();
  await expect.poll(() => instance.page.locator(`${bar('Busy')} .kanban-view__swimlane-count`).evaluate(count => {
    const box = count.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit === count ? null : hit?.className ?? 'nothing';
  }), { message: 'what covers the swimlane count' }).toBeNull();
});

const expandedColumns = () => board().evaluate(el => Array.from(el.querySelectorAll<HTMLElement>('.kanban-view__column-header-cell:not(.kanban-view__column--collapsed)')).map(cell => cell.dataset.columnKey!));

const barSlot = (lane: string, column: string) => instance.page.locator(`${bar(lane)} .kanban-view__swimlane-label-slot[data-bar-column="${column}"]`);
const barAdd = (lane: string, column: string) => barSlot(lane, column).locator('.kanban-view__add-task-button');

test('hovering a column of the name bar away from its add button shows that button for the swimlane', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  const [, column] = await expandedColumns();
  const add = barAdd('Busy', column);
  await instance.page.mouse.move(1, 1);
  await expect(add).toHaveCSS('opacity', '0');
  const slot = barSlot('Busy', column);
  await slot.hover({ position: { x: 24, y: (await slot.boundingBox())!.height - 8 } });
  await expect(add).toHaveCSS('opacity', '1');
  await expect(add).toHaveAttribute('aria-label', / \/ Busy$/);
});

const expectBarAddButtonsUnderTheHeaderOnes = async () => {
  const offsets = await board().evaluate(boardEl => Array.from(boardEl.querySelectorAll<HTMLElement>('.kanban-view__swimlane-label[data-swimlane-key="Busy"] .kanban-view__swimlane-label-slot:not(.kanban-view__column--collapsed)')).map(slot => {
    const column = slot.dataset.barColumn;
    const centre = (el: Element | null) => { const box = el!.getBoundingClientRect(); return box.left + box.width / 2; };
    const add = slot.querySelector('.kanban-view__add-task-button')!;
    const header = boardEl.querySelector(`.kanban-view__column-header-cell[data-column-key="${column}"] .kanban-view__add-task-button`)!;
    return { column, offset: Math.round(centre(add) - centre(header)), width: add.clientWidth - header.clientWidth };
  }));
  expect(offsets.length).toBeGreaterThan(1);
  expect(offsets.filter(({ offset, width }) => Math.abs(offset) > 1 || width !== 0)).toEqual([]);
};

test('each add button in a name bar sits right under its column header\'s add button', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  await expect(expectBarAddButtonsUnderTheHeaderOnes).toPass({ timeout: 5000 });
});

test('a short swimlane name leaves the first expanded column\'s add button uncovered', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 700 });
  const [firstColumn] = await expandedColumns();
  const add = barAdd('Busy', firstColumn);
  const box = (await add.boundingBox())!;
  const onTop = await instance.page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.kanban-view__add-task-button') != null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(onTop, 'the add button is the topmost element at its centre').toBe(true);
});

test('the name stays below the column headers while its lane scrolls up', async () => {
  await setObsidianViewport(instance.page, { width: 1100, height: 520 });
  await scrollBoard({ top: 200 });
  expect(await board().evaluate(el => el.scrollTop)).toBeGreaterThan(100);
  await expect.poll(() => barGapBelowHeader()).toBeLessThanOrEqual(2);
});

for (const width of [1100, 600]) {
  test(`the name bar lines up with the swimlane's columns at rest and scrolled sideways (${width}px wide)`, async () => {
    await setObsidianViewport(instance.page, { width, height: 700 });
    const edges = () => board().evaluate(el => {
      const row = el.querySelector<HTMLElement>('.kanban-view__swimlane-label[data-swimlane-key="Busy"]')!.parentElement!;
      const visible = (box: DOMRect) => {
        const view = el.getBoundingClientRect();
        return [Math.round(Math.max(box.left, view.left)), Math.round(Math.min(box.right, view.right))];
      };
      const cells = Array.from(row.querySelectorAll(':scope > .kanban-view__swimlane-column')).map(cell => cell.getBoundingClientRect());
      const columns = new DOMRect(cells[0].left, 0, cells[cells.length - 1].right - cells[0].left, 1);
      return { bar: visible(row.querySelector('.kanban-view__swimlane-label')!.getBoundingClientRect()), columns: visible(columns) };
    });
    for (const left of [0, 200, 100000]) {
      await scrollBoard({ left });
      const { bar, columns } = await edges();
      expect(bar, `scrolled to ${left}`).toEqual(columns);
    }
  });
}

const columnCount = (lane: string, column: string) =>
  barSlot(lane, column).locator('.kanban-view__swimlane-column-count');

const expectAlignedCounts = async () => {
  const columns = await expandedColumns();
  expect(columns).toContain('open');
  for (const column of columns) {
    const count = columnCount('Busy', column);
    await expect(count).toHaveText(column === 'open' ? '24' : '0');
    const heading = instance.page.locator(`${activeBoard} .kanban-view__column-header-cell[data-column-key="${column}"] .kanban-view__column-count`);
    await expect.poll(async () => {
      const pill = (await count.boundingBox())!;
      const header = (await heading.boundingBox())!;
      return Math.abs(pill.x + pill.width / 2 - header.x - header.width / 2);
    }).toBeLessThanOrEqual(2);
  }
};

test('should show the count when the first column starts collapsed', async () => {
  const first = columnCount('Busy', 'none');
  await expect(first).toHaveText('0');
  await expect.poll(() => first.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === el;
  })).toBe(true);
});

test('should line up the task counts with the column totals', expectAlignedCounts);

test.describe('with a column collapsed', () => {
  const toggleCollapsed = async (column: string) => {
    const headers = instance.page.locator(`${activeBoard} .kanban-view__swimlane-row--header`);
    const before = await headers.elementHandle();
    await headers.locator(`.kanban-view__column-header-cell[data-column-key="${column}"] .kanban-view__column-collapse-button`)
      .evaluate(button => (button as HTMLElement).click());
    await instance.page.waitForFunction(header => !header?.isConnected, before);
  };

  test.beforeAll(async () => {
    await setObsidianViewport(instance.page, { width: 900, height: 520 });
    await toggleCollapsed('done');
    await expect(instance.page.locator(`${activeBoard} .kanban-view__column-header-cell[data-column-key="done"]`)).toHaveClass(/kanban-view__column--collapsed/);
  });

  test.afterAll(async () => {
    await toggleCollapsed('done');
    await expect(barAdd('Busy', 'done')).toBeVisible();
  });

  test('should use the visible width for names even with every column collapsed', async () => {
    const columns = await expandedColumns();
    const width = (await nameBox()).width;
    try {
      for (const column of columns) await toggleCollapsed(column);
      await expect.poll(async () => (await nameBox()).width).toBeCloseTo(width, 0);
      await expect(total()).toBeInViewport();
      const counts = instance.page.locator(`${bar('Busy')} .kanban-view__swimlane-column-count`);
      const rightEdge = await counts.evaluateAll(els => Math.max(...els.map(el => el.getBoundingClientRect().right)));
      expect((await total().boundingBox())!.x).toBeGreaterThan(rightEdge);
    } finally {
      for (const column of columns) await toggleCollapsed(column);
    }
  });

  test('should let the collapsed counts scroll clear of the pinned total in a narrow pane', async () => {
    const columns = await expandedColumns();
    try {
      for (const column of columns) await toggleCollapsed(column);
      await board().evaluate(el => { el.style.width = '260px'; });
      await expect.poll(() => board().evaluate(el => parseFloat(el.style.getPropertyValue('--kanban-swimlane-board-width')))).toBeLessThanOrEqual(260);
      const pills = instance.page.locator(`${bar('Busy')} .kanban-view__swimlane-column-count`);
      const covered = () => pills.evaluateAll(els => els.filter(el => {
        const box = el.getBoundingClientRect();
        return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) !== el;
      }).map(el => el.parentElement!.dataset.barColumn));
      const before = await covered();
      await scrollBoard({ left: 1000 });
      await expect.poll(async () => (await covered()).filter(key => before.includes(key))).toEqual([]);
      await expect(total()).toBeInViewport();
    } finally {
      await board().evaluate(el => el.style.removeProperty('width'));
      for (const column of columns) await toggleCollapsed(column);
    }
  });

  test('should leave every leading collapsed column count uncovered', async () => {
    await toggleCollapsed('open');
    try {
      await expect.poll(() => columnCount('Busy', 'open').evaluate(el => {
        const rect = el.getBoundingClientRect();
        return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === el;
      })).toBe(true);
    } finally {
      await toggleCollapsed('open');
    }
  });

  test('should centre counts in a collapsed column', async () => {
    const count = columnCount('Quiet', 'done');
    await expect(count).toHaveText('1');
    const pill = (await count.boundingBox())!;
    const column = (await barSlot('Quiet', 'done').boundingBox())!;
    expect(pill.x + pill.width / 2).toBeCloseTo(column.x + column.width / 2, 0);
  });

  test('should hide only the collapsed column’s add button', async () => {
    await expect(barAdd('Busy', 'done')).toBeAttached();
    await expect(barAdd('Busy', 'done')).toBeHidden();
    await expect(barAdd('Busy', 'open')).toBeVisible();
  });

  test('the name still stays at the left while the board scrolls sideways', async () => {
    const before = (await nameBox()).x;
    await scrollBoard({ left: 400 });
    expect(await board().evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    expect((await nameBox()).x).toBeCloseTo(before, 0);
  });

  test('the name still stays below the column headers while its lane scrolls up', async () => {
    await scrollBoard({ top: 200 });
    expect(await board().evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    await expect.poll(() => barGapBelowHeader()).toBeLessThanOrEqual(2);
  });
});

const expectPinnedTotal = async () => {
  const before = (await total().boundingBox())!;
  const slot = barSlot('Busy', (await expandedColumns())[0]);
  const initial = (await slot.boundingBox())!;
  const name = await nameBox();
  await scrollBoard({ left: 460 });
  await expect.poll(async () => (await slot.boundingBox())!.x).toBeLessThan(initial.x - 100);
  expect((await nameBox()).x).toBeCloseTo(name.x, 0);
  expect((await total().boundingBox())!.x).toBeCloseTo(before.x, 0);
  await expect(total()).toBeInViewport();
};

test('should keep the name and total pinned as columns slide underneath', expectPinnedTotal);

test('should keep the configured column width on tablets', async () => {
  await setObsidianViewport(instance.page, { width: 1024, height: 800 });
  await instance.page.evaluate(() => document.body.classList.add('is-mobile', 'is-tablet'));
  try {
    await expect.poll(async () => (await barSlot('Busy', 'open').boundingBox())!.width).toBe(420);
  } finally {
    await instance.page.evaluate(() => document.body.classList.remove('is-mobile', 'is-tablet'));
  }
});

test.describe('on phones', () => {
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
    await instance.page.evaluate(async path => {
      const app = (window as any).app;
      if (app.workspace.getActiveFile()?.path !== path) {
        await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
      }
    }, basePath);
    await expect(board()).toBeVisible();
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

  test('should truncate long names on one line above the task totals', async () => {
    const title = instance.page.locator(`${bar(longLane)} .kanban-view__swimlane-title`);
    await expect(title).toHaveAttribute('aria-label', longLane);
    await expect(title).toHaveCSS('white-space', 'nowrap');
    await expect(title).toHaveCSS('overflow-x', 'hidden');
    await expect(title).toHaveCSS('text-overflow', 'ellipsis');
    await expect.poll(() => title.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    await expectTotalsBelowNames();
  });

  test('should line up counts on a phone', expectAlignedCounts);

  test('should show aligned 40px add buttons without hover', async () => {
    await instance.page.mouse.move(1, 1);
    await expect.poll(async () => (await barSlot('Busy', 'open').boundingBox())!.width).toBeCloseTo(420 * 0.64, 0);
    await expect(expectBarAddButtonsUnderTheHeaderOnes).toPass({ timeout: 5000 });
    for (const column of await expandedColumns()) {
      const add = barAdd('Busy', column);
      await expect(add).toHaveCSS('opacity', '1');
      await expect(add).toHaveCSS('width', '40px');
      await expect(add).toHaveCSS('height', '40px');
    }
  });

  test('should pin both rows during horizontal and vertical scrolling', async () => {
    await expectPinnedTotal();
    await scrollBoard({ top: 200 });
    expect(await board().evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    await expect.poll(() => barGapBelowHeader()).toBeLessThanOrEqual(2);
  });
});

test('should reorder swimlanes by dragging the grip', async () => {
  await setObsidianViewport(instance.page, { width: 1400, height: 900 });
  const lanes = () => board().locator('.kanban-view__swimlane-label').evaluateAll(labels =>
    labels.map(label => (label as HTMLElement).dataset.swimlaneKey));
  const before = await lanes();
  const grip = (lane: string) => instance.page.locator(`${bar(lane)} .kanban-view__swimlane-drag-handle`);
  await grip('Quiet').dragTo(grip('Busy'));
  await expect.poll(lanes).toEqual(['Quiet', 'Busy', longLane]);
  await grip('Busy').dragTo(grip('Quiet'));
  await expect.poll(lanes).toEqual(before);
});

test.describe('with a swimlane collapsed', () => {
  const quietRow = `${activeBoard} .kanban-view__swimlane-row:has(> .kanban-view__swimlane-label[data-swimlane-key="Quiet"])`;

  test.beforeAll(async () => {
    await setObsidianViewport(instance.page, { width: 1400, height: 700 });
    await instance.page.locator(`${bar('Quiet')} .kanban-view__swimlane-toggle`).click();
    await expect(instance.page.locator(quietRow)).toHaveClass(/is-collapsed/);
  });

  test.afterAll(async () => {
    await instance.page.locator(`${bar('Quiet')} .kanban-view__swimlane-toggle`).click();
    await expect(instance.page.locator(quietRow)).not.toHaveClass(/is-collapsed/);
  });

  test('the collapsed swimlane is only its name bar', async () => {
    const row = (await instance.page.locator(quietRow).boundingBox())!;
    const laneBar = (await instance.page.locator(bar('Quiet')).boundingBox())!;
    expect(row.y + row.height - (laneBar.y + laneBar.height), 'space below the bar, including the 1px lane separator').toBeLessThanOrEqual(1);
  });

  test('the collapsed swimlane still offers each column\'s add button for that swimlane', async () => {
    const columns = await expandedColumns();
    expect(columns.length).toBeGreaterThan(1);
    for (const column of columns) {
      await barAdd('Quiet', column).hover();
      await expect(barAdd('Quiet', column), column).toHaveCSS('opacity', '1');
      await expect(barAdd('Quiet', column)).toHaveAttribute('aria-label', / \/ Quiet$/);
    }
  });

  const dropOnQuietBar = async (sourcePath: string, at: 'open' | 'total') => {
    const { page } = instance;
    await expect(page.locator(`${activeBoard} .kanban-view__card-wrapper[data-task-path="${sourcePath}"]`)).toBeAttached();
    await page.locator(bar('Quiet')).scrollIntoViewIfNeeded();
    await page.locator(activeBoard).evaluate((boardEl, { at, sourcePath }) => {
      const source = boardEl.querySelector<HTMLElement>(`.kanban-view__card-wrapper[data-task-path="${sourcePath}"]`)!;
      const fire = (el: Element, type: string, point = { x: 0, y: 0 }) => el.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer: new DataTransfer(),
      }));
      fire(source, 'dragstart');
      try {
        const bar = boardEl.querySelector('.kanban-view__swimlane-label[data-swimlane-key="Quiet"]')!;
        const box = bar.querySelector(at === 'open' ? '[data-bar-column="open"]' : '.kanban-view__swimlane-count')!.getBoundingClientRect();
        const point = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        const target = document.elementFromPoint(point.x, point.y);
        if (!target) throw new Error(`nothing at ${point.x},${point.y} in a ${innerWidth}x${innerHeight} window`);
        const accepted = !fire(target, 'dragover', point);
        if (accepted) fire(target, 'drop', point);
        if (!accepted) throw new Error(`the bar refused the drag over ${target.className}`);
      } finally {
        fire(source, 'dragend');
      }
    }, { at, sourcePath });
  };

  const busyCard = async (name: string, state: string) => {
    const path = `${folder}/${name}.md`;
    await instance.page.evaluate(async ({ path, state }) => {
      const app = (window as any).app;
      const plugin = app.plugins.plugins.tasknotes;
      await app.vault.create(path, `---\n${plugin.fieldMapper.toUserField('status')}: ${state}\nlane: Busy\ntags: [${plugin.settings.taskTag}]\n---\n`);
    }, { path, state });
    return path;
  };

  const statusAndLane = (path: string) => instance.page.evaluate(path => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const fm = app.metadataCache.getCache(path)?.frontmatter ?? {};
    return `${fm[plugin.fieldMapper.toUserField('status')]} / ${fm.lane}`;
  }, path);

  test('a card dropped on a column of the collapsed bar moves into that swimlane and column', async () => {
    const card = await busyCard('Dropped on a column', 'in-progress');
    await dropOnQuietBar(card, 'open');
    await expect.poll(() => statusAndLane(card)).toBe('open / Quiet');
    await expect(columnCount('Quiet', 'open')).toHaveText('1');
    await expect(columnCount('Busy', 'in-progress')).toHaveText('0');
  });

  test('a card dropped on the collapsed bar\'s count moves into the column under the count', async () => {
    const column = await instance.page.locator(activeBoard).evaluate(board => {
      const count = board.querySelector('.kanban-view__swimlane-label[data-swimlane-key="Quiet"] .kanban-view__swimlane-count')!.getBoundingClientRect();
      const x = count.left + count.width / 2;
      return Array.from(board.querySelectorAll<HTMLElement>('.kanban-view__column-header-cell'))
        .find(cell => cell.getBoundingClientRect().left <= x && x < cell.getBoundingClientRect().right)?.dataset.columnKey;
    });
    expect(column, 'column under the count, which must differ from the card\'s own').toMatch(/^(?!in-progress$)./);
    const card = await busyCard('Dropped on a count', 'in-progress');
    await dropOnQuietBar(card, 'total');
    await expect.poll(() => statusAndLane(card)).toBe(`${column} / Quiet`);
  });
});

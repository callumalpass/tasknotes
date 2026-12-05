/**
 * Issue #2771: Layout problems when the subtask chevron is set to the left and
 * when Kanban hides card status icons with "Show status icon in column header only".
 *
 * 1. Task List: `.task-card__chevron` overlapped `.task-card__drag-handle`.
 * 2. Kanban: `.task-card__chevron` rendered outside the task card.
 * 3. Kanban with `consolidateStatusIcon: true`: cards kept an empty left gap
 *    where the status icon would be whenever priority was also visible.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2771
 */
import { test, expect, type Page } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

const folder = `Issue2771-${Date.now()}`;
const parentPath = `${folder}/Parent project task.md`;
const childPath = `${folder}/Subtask item.md`;
const siblingPath = `${folder}/Standalone task.md`;
const listBasePath = `${folder}/Tasks.base`;
const kanbanBasePath = `${folder}/Board.base`;

let instance: ObsidianApp;
let page: Page;
let originalChevronPosition: 'left' | 'right' | undefined;

test.setTimeout(120000);

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };

function rectsOverlap(a: Box, b: Box, tolerance = 0.5): boolean {
  return (
    a.left < b.right - tolerance &&
    a.right > b.left + tolerance &&
    a.top < b.bottom - tolerance &&
    a.bottom > b.top + tolerance
  );
}

async function setChevronPosition(position: 'left' | 'right') {
  await page.evaluate(async (pos) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    plugin.settings.subtaskChevronPosition = pos;
    await plugin.saveSettings();
  }, position);
}

async function openBase(path: string, content: string) {
  await page.evaluate(async ({ path, content, fallback }) => {
    const app = (window as any).app;
    const existing = app.vault.getAbstractFileByPath(path);
    if (existing) {
      await app.vault.modify(existing, content);
    } else {
      await app.vault.create(path, content);
    }
    const leaf = app.workspace.getMostRecentLeaf();
    await leaf.openFile(app.vault.getAbstractFileByPath(fallback));
    await leaf.openFile(app.vault.getAbstractFileByPath(path));
  }, { path, content, fallback: siblingPath });
}

async function waitForAnimationFrames() {
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  ));
}

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  await setObsidianViewport(page, { width: 1200, height: 860 });

  originalChevronPosition = await page.evaluate(async ({ folder, parentPath, childPath, siblingPath }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const original = plugin.settings.subtaskChevronPosition;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    await app.vault.createFolder(folder);
    await app.vault.create(
      parentPath,
      '---\ntags: [task]\ntitle: Parent project task\nstatus: open\npriority: high\ndue: 2027-03-10\n---\nSome task details.\n'
    );
    await app.vault.create(
      childPath,
      `---\ntags: [task]\ntitle: Subtask item\nstatus: open\npriority: normal\nprojects:\n  - "[[${parentPath}|Parent project task]]"\n---\n`
    );
    await app.vault.create(
      siblingPath,
      '---\ntags: [task]\ntitle: Standalone task\nstatus: open\npriority: high\ndue: 2027-03-12\n---\n'
    );
    return original;
  }, { folder, parentPath, childPath, siblingPath });
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    if (page && !page.isClosed()) {
      await page.evaluate(async ({ folder, originalChevronPosition }) => {
        const app = (window as any).app;
        const plugin = app.plugins.plugins.tasknotes;
        if (originalChevronPosition !== undefined) {
          plugin.settings.subtaskChevronPosition = originalChevronPosition;
          await plugin.saveSettings();
        }
        const fixture = app.vault.getAbstractFileByPath(folder);
        if (fixture) await app.vault.delete(fixture, true);
      }, { folder, originalChevronPosition });
    }
  } finally {
    await closeObsidian(instance);
  }
});

test('Task List: left chevron does not overlap drag handle in wide, narrow, and compact rows', async () => {
  await setChevronPosition('left');

  for (const [label, layout, viewportWidth] of [
    ['wide', 'default', 1200],
    ['narrow', 'default', 560],
    ['compact-wide', 'compact', 1200],
  ] as const) {
    await setObsidianViewport(page, { width: viewportWidth, height: 860 });
    const base = stringify({
      filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
      views: [{
        type: 'tasknotesTaskList',
        name: 'Tasks',
        cardLayout: layout,
        order: ['note.status', 'note.priority', 'note.due'],
      }],
    });
    await openBase(listBasePath, base);

    const parentCard = page.locator(`.workspace-leaf.mod-active .tn-tasknotesTaskList .task-card[data-task-path="${parentPath}"]`);
    const siblingCard = page.locator(`.workspace-leaf.mod-active .tn-tasknotesTaskList .task-card[data-task-path="${siblingPath}"]`);
    await expect(parentCard).toBeVisible({ timeout: 15000 });
    await expect(parentCard.locator('.task-card__chevron')).toBeVisible({ timeout: 15000 });
    await expect(parentCard.locator('.task-card__drag-handle')).toHaveCount(1);
    await waitForAnimationFrames();

    await parentCard.hover();
    await waitForAnimationFrames();
    await page.screenshot({ path: `test-results/issue-2771-list-${label}.png` });

    const metrics = await parentCard.evaluate((card) => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      return {
        card: box(card)!,
        chevron: box(card.querySelector('.task-card__chevron'))!,
        dragHandle: box(card.querySelector('.task-card__drag-handle'))!,
        status: box(card.querySelector('.task-card__status-dot'))!,
        title: box(card.querySelector('.task-card__title-text'))!,
        paddingLeft: parseFloat(getComputedStyle(card).paddingLeft),
      };
    });

    const siblingMetrics = await siblingCard.evaluate((card) => {
      const r = card.querySelector('.task-card__title-text')!.getBoundingClientRect();
      return { titleLeft: r.left, cardLeft: card.getBoundingClientRect().left };
    });

    expect(rectsOverlap(metrics.dragHandle, metrics.chevron), `${label}: drag handle overlaps chevron`).toBe(false);
    expect(metrics.dragHandle.left, `${label}: drag handle inside card`).toBeGreaterThanOrEqual(metrics.card.left - 0.5);
    expect(metrics.chevron.left, `${label}: chevron inside card`).toBeGreaterThanOrEqual(metrics.card.left - 0.5);
    expect(metrics.chevron.right, `${label}: chevron clear of status dot`).toBeLessThanOrEqual(metrics.status.left + 0.5);
    expect(Math.abs(metrics.title.left - siblingMetrics.titleLeft), `${label}: sibling title aligns`).toBeLessThanOrEqual(1);
  }

  // Control: right-chevron mode keeps standard reorderable padding without extra chevron gutter.
  await setChevronPosition('right');
  await setObsidianViewport(page, { width: 1200, height: 860 });
  await openBase(listBasePath, stringify({
    filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
    views: [{
      type: 'tasknotesTaskList',
      name: 'Tasks',
      order: ['note.status', 'note.priority', 'note.due'],
    }],
  }));
  const rightCard = page.locator(`.workspace-leaf.mod-active .tn-tasknotesTaskList .task-card[data-task-path="${parentPath}"]`);
  await expect(rightCard).toBeVisible({ timeout: 15000 });
  await expect(rightCard.locator('.task-card__chevron')).toBeVisible({ timeout: 15000 });
  const rightMetrics = await rightCard.evaluate((card) => {
    const drag = card.querySelector('.task-card__drag-handle')!.getBoundingClientRect();
    const chevron = card.querySelector('.task-card__chevron')!.getBoundingClientRect();
    return {
      paddingLeft: parseFloat(getComputedStyle(card).paddingLeft),
      dragRight: drag.right,
      chevronLeft: chevron.left,
    };
  });
  expect(rightMetrics.paddingLeft).toBeLessThanOrEqual(32);
  expect(rightMetrics.chevronLeft).toBeGreaterThan(rightMetrics.dragRight);
});

test('Kanban: left chevron stays inside card and consolidated status leaves no empty left gap', async () => {
  await setObsidianViewport(page, { width: 1200, height: 860 });

  for (const [label, chevronPos, consolidate, layout] of [
    ['left-with-status', 'left', false, 'default'],
    ['left-consolidated', 'left', true, 'default'],
    ['right-consolidated', 'right', true, 'default'],
    ['left-consolidated-compact', 'left', true, 'compact'],
  ] as const) {
    await setChevronPosition(chevronPos);
    const base = stringify({
      filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
      views: [{
        type: 'tasknotesKanban',
        name: 'Board',
        groupBy: { property: 'status', direction: 'ASC' },
        consolidateStatusIcon: consolidate,
        cardLayout: layout,
        order: ['note.status', 'note.priority', 'note.due'],
      }],
    });
    await openBase(kanbanBasePath, base);

    const parentCard = page.locator(`.workspace-leaf.mod-active .kanban-view__card-wrapper > .task-card[data-task-path="${parentPath}"]`);
    const siblingCard = page.locator(`.workspace-leaf.mod-active .kanban-view__card-wrapper > .task-card[data-task-path="${siblingPath}"]`);
    await expect(parentCard).toBeVisible({ timeout: 15000 });
    await expect(parentCard.locator('.task-card__chevron')).toBeVisible({ timeout: 15000 });
    await expect(siblingCard).toBeVisible({ timeout: 15000 });
    await waitForAnimationFrames();

    await page.screenshot({ path: `test-results/issue-2771-kanban-${label}.png` });

    const parentMetrics = await parentCard.evaluate((card) => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      return {
        card: box(card)!,
        chevron: box(card.querySelector('.task-card__chevron'))!,
        status: box(card.querySelector('.task-card__status-dot')),
        priority: box(card.querySelector('.task-card__priority-dot')),
        title: box(card.querySelector('.task-card__title-text'))!,
        classes: card.className,
        paddingLeft: parseFloat(getComputedStyle(card).paddingLeft),
      };
    });

    const siblingMetrics = await siblingCard.evaluate((card) => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      return {
        card: box(card)!,
        status: box(card.querySelector('.task-card__status-dot')),
        priority: box(card.querySelector('.task-card__priority-dot')),
        title: box(card.querySelector('.task-card__title-text'))!,
        classes: card.className,
        paddingLeft: parseFloat(getComputedStyle(card).paddingLeft),
      };
    });

    // Chevron must stay completely inside the card.
    expect(parentMetrics.chevron.left, `${label}: chevron inside card left edge`).toBeGreaterThanOrEqual(parentMetrics.card.left + 2);
    expect(parentMetrics.chevron.right, `${label}: chevron inside card right edge`).toBeLessThanOrEqual(parentMetrics.card.right);

    if (chevronPos === 'left') {
      if (parentMetrics.status) {
        expect(parentMetrics.chevron.right, `${label}: chevron clear of status dot`).toBeLessThanOrEqual(parentMetrics.status.left + 0.5);
      } else {
        expect(parentMetrics.chevron.right, `${label}: chevron clear of title`).toBeLessThanOrEqual(parentMetrics.title.left + 0.5);
      }
    }

    if (consolidate) {
      // Status icon is hidden; priority icon still sits on the right.
      expect(parentMetrics.status, `${label}: status dot hidden on parent`).toBeNull();
      expect(siblingMetrics.status, `${label}: status dot hidden on sibling`).toBeNull();
      expect(siblingMetrics.priority, `${label}: priority dot still shown`).not.toBeNull();

      // Sibling (no subtasks) must not keep an empty 28px+ status column on the left.
      const siblingLeftGap = siblingMetrics.title.left - siblingMetrics.card.left;
      expect(siblingLeftGap, `${label}: no empty left gap on sibling card`).toBeLessThanOrEqual(14);

      if (chevronPos === 'left') {
        // Parent with left chevron must not ALSO keep an empty 28px status column between chevron and title.
        const chevronToTitleGap = parentMetrics.title.left - parentMetrics.chevron.right;
        expect(chevronToTitleGap, `${label}: no empty status gap after left chevron`).toBeLessThanOrEqual(8);
      }
    } else {
      expect(siblingMetrics.status, `${label}: status dot shown`).not.toBeNull();
    }
  }
});

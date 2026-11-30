import { test, expect, type Page } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

// Issue #2754: Kanban "Column Width" slider wrote `columnWidth` to the .base file,
// but rendered column widths never changed (flat or swimlanes), even after reload.
let instance: ObsidianApp;
let page: Page;
let originalSettings: Record<string, unknown>;
const folder = `Issue2754-${Date.now()}`;
const statuses = ['open', 'in-progress', 'review', 'done'];

function makeBoardContent(columnWidth: number, swimlanes: boolean): string {
  return stringify({
    filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
    views: [
      {
        type: 'tasknotesKanban',
        name: 'Board',
        groupBy: { property: 'status', direction: 'ASC' },
        ...(swimlanes ? { swimLane: 'note.priority' } : {}),
        columnWidth,
      },
    ],
  });
}

async function openBoard(path: string, content: string): Promise<void> {
  await page.evaluate(
    async ({ path, content }) => {
      const app = (window as any).app;
      const existing = app.vault.getAbstractFileByPath(path);
      const file = existing
        ? (await app.vault.modify(existing, content), existing)
        : await app.vault.create(path, content);
      const leaf = app.workspace.getLeaf(false);
      await leaf.setViewState({ type: 'empty' });
      await leaf.openFile(file);
    },
    { path, content }
  );
}

async function openColumnsWidths(swimlanes: boolean): Promise<number[]> {
  const selector = swimlanes
    ? '.workspace-leaf.mod-active .kanban-view__swimlane-column[data-swimlane="normal"][data-column]'
    : '.workspace-leaf.mod-active .kanban-view__column[data-group]';
  return page.locator(selector).evaluateAll((elements) =>
    elements.map((el) => Math.round(el.getBoundingClientRect().width))
  );
}

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  await setObsidianViewport(page, { width: 1180, height: 800 });
  originalSettings = await page.evaluate(
    async ({ folder, statuses }) => {
      const app = (window as any).app;
      app.workspace.leftSplit.collapse();
      app.workspace.rightSplit.collapse();
      const plugin = app.plugins.plugins.tasknotes;
      const original = {
        customStatuses: plugin.settings.customStatuses,
        taskIdentificationMethod: plugin.settings.taskIdentificationMethod,
        taskTag: plugin.settings.taskTag,
      };
      plugin.settings.customStatuses = statuses.map((value, order) => ({
        id: value,
        value,
        label: value,
        color: '#7c3aed',
        isCompleted: value === 'done',
        order,
        autoArchive: false,
        autoArchiveDelay: 0,
      }));
      plugin.statusManager.updateStatuses(plugin.settings.customStatuses);
      plugin.settings.taskIdentificationMethod = 'tag';
      plugin.settings.taskTag = 'task';
      await plugin.saveSettingsDataOnly();
      await app.vault.createFolder(folder);
      const statusField = plugin.fieldMapper.toUserField('status');
      const priorityField = plugin.fieldMapper.toUserField('priority');
      for (const status of statuses) {
        await app.vault.create(
          `${folder}/${status}.md`,
          `---\ntitle: Task ${status}\ntags: [task]\n${statusField}: ${status}\n${priorityField}: normal\n---\n`
        );
      }
      return original;
    },
    { folder, statuses }
  );
  await expect
    .poll(() =>
      page.evaluate(
        async ({ folder, statuses }) => {
          const plugin = (window as any).app.plugins.plugins.tasknotes;
          const tasks = await Promise.all(
            statuses.map((status) => plugin.cacheManager.getTaskInfo(`${folder}/${status}.md`))
          );
          return tasks.filter(Boolean).length;
        },
        { folder, statuses }
      )
    )
    .toBe(statuses.length);
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    if (page && !page.isClosed()) {
      await page.evaluate(
        async ({ folder, originalSettings }) => {
          const app = (window as any).app;
          const plugin = app.plugins.plugins.tasknotes;
          if (originalSettings) {
            Object.assign(plugin.settings, originalSettings);
            plugin.statusManager.updateStatuses(plugin.settings.customStatuses);
            await plugin.saveSettingsDataOnly();
          }
          const fixture = app.vault.getAbstractFileByPath(folder);
          if (fixture) await app.vault.delete(fixture, true);
        },
        { folder, originalSettings }
      );
    }
  } finally {
    await closeObsidian(instance);
  }
});

for (const swimlanes of [false, true]) {
  test(`updates rendered column width live and across reload (${swimlanes ? 'swimlanes' : 'flat'})`, async () => {
    const basePath = `${folder}/${swimlanes ? 'Swimlanes' : 'Flat'}.base`;
    await openBoard(basePath, makeBoardContent(280, swimlanes));

    await expect.poll(() => openColumnsWidths(swimlanes)).toEqual([280, 280, 280, 280]);

    // Update via Bases view config (the same path the Column Width slider uses).
    for (const width of [220, 440]) {
      await page.evaluate((nextWidth) => {
        const view = (window as any).app.workspace.activeLeaf.view.controller.view;
        view.config.set('columnWidth', nextWidth);
        view.onDataUpdated();
      }, width);
      await expect.poll(() => openColumnsWidths(swimlanes)).toEqual([width, width, width, width]);
    }

    // Reopen the .base file to verify the saved width also renders on reload.
    await openBoard(basePath, makeBoardContent(440, swimlanes));
    await expect.poll(() => openColumnsWidths(swimlanes)).toEqual([440, 440, 440, 440]);

    // Responsive/user CSS overrides of --kanban-column-width continue to apply.
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'issue-2754-override';
      style.textContent =
        '.workspace-leaf.mod-active .kanban-view__board { --kanban-column-width: 310px !important; }';
      document.head.appendChild(style);
    });
    try {
      await expect.poll(() => openColumnsWidths(swimlanes)).toEqual([310, 310, 310, 310]);
    } finally {
      await page.evaluate(() => document.getElementById('issue-2754-override')?.remove());
    }
  });
}

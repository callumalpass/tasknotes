/**
 * Issue #2764: Task Link Overlay collapses column width inside table cells (Dataview TABLE and Markdown tables).
 *
 * A standalone task link overlay sets `container-type: inline-size` on the widget (and on
 * `.tasknotes-inline-widget-host` lines). Inline-size containment reports zero intrinsic content
 * width, so table layout shrinks the column to a narrow sliver and wraps the title a few
 * characters per line.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2764
 */
import { test, expect, type Page } from '@playwright/test';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

const note = `Issue2764-${Date.now()}.md`;
const body = [
  '| Task | Contact | Due | Planned | Priority |',
  '| --- | --- | --- | --- | --- |',
  '| [[Buy groceries]] | Alice Henderson | 2026-12-10 | 2026-12-08 | high |',
  '',
  '| Task | Contact | Due | Planned | Priority |',
  '| --- | --- | --- | --- | --- |',
  '| Buy groceries | Alice Henderson | 2026-12-10 | 2026-12-08 | high |',
  '',
  '| Task | Priority |',
  '| --- | --- |',
  '| [[Deploy authentication update]] | high |',
  '',
  '| [[Plan vacation]] | Notes |',
  '| --- | --- |',
  '| Next: [[Fix login bug]] | Details |',
  '',
  '[[Buy groceries]]',
  '',
].join('\n');

let instance: ObsidianApp;
let page: Page;

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  await setObsidianViewport(page, { width: 1180, height: 800 });
  await page.evaluate(async ({ note, body }) => {
    await (window as any).app.vault.create(note, body);
  }, { note, body });
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    await page.evaluate(async note => {
      document.getElementById('issue-2764-dv-style')?.remove();
      const app = (window as any).app;
      const file = app.vault.getAbstractFileByPath(note);
      if (file) await app.vault.delete(file);
    }, note);
  } finally {
    await closeObsidian(instance);
  }
});

for (const [label, mode, view] of [
  ['Reading View', 'preview', 'markdown-reading-view'],
  ['Live Preview', 'source', 'markdown-source-view'],
] as const) {
  test(`task link overlay takes natural width in Markdown table cells (${label})`, async ({}, testInfo) => {
    await page.evaluate(async ({ note, mode }) => {
      const app = (window as any).app;
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getAbstractFileByPath(note), { state: { mode, source: false } });
      if (mode === 'source') leaf.view.editor.setCursor(leaf.view.editor.lastLine(), 0);
    }, { note, mode });

    const root = page.locator(`.workspace-leaf.mod-active .${view}`);
    await expect(root.locator('table').first().locator('.task-card__title-text')).toHaveText('Buy groceries');
    await expect(root.locator('table').nth(2).locator('.task-card__title-text')).toHaveText('Deploy authentication update');

    await page.screenshot({ path: testInfo.outputPath(`table-${mode}.png`) });

    const result = await root.evaluate(scope => {
      const measure = (cell: HTMLElement) => {
        const widgetEl = cell.querySelector<HTMLElement>('.tasknotes-inline-widget')!;
        const card = widgetEl.querySelector<HTMLElement>('.task-card--layout-inline')!;
        const title = card.querySelector<HTMLElement>('.task-card__title-text')!;
        const titleRange = document.createRange();
        titleRange.selectNodeContents(title);
        const distinctLines = new Set([...titleRange.getClientRects()].map(r => Math.round(r.top))).size;
        return {
          cellWidth: Math.round(cell.getBoundingClientRect().width),
          widgetWidth: Math.round(widgetEl.getBoundingClientRect().width),
          cardWidth: Math.round(card.getBoundingClientRect().width),
          visibleTitleWidth: title.clientWidth,
          textWidth: title.scrollWidth,
          textLines: distinctLines,
          widgetContainerType: getComputedStyle(widgetEl).containerType,
          isSentence: widgetEl.classList.contains('tasknotes-inline-widget--sentence'),
        };
      };

      const tables = [...scope.querySelectorAll('table')];
      const taskTd = tables[0].querySelector<HTMLElement>('tbody tr td')!;
      const controlTd = tables[1].querySelector<HTMLElement>('tbody tr td')!;
      const longTaskTd = tables[2].querySelector<HTMLElement>('tbody tr td')!;
      const headerTh = tables[3].querySelector<HTMLElement>('thead tr th')!;
      const sentenceTd = tables[3].querySelector<HTMLElement>('tbody tr td')!;

      // Control: standalone task link outside a table keeps inline-size containment (on widget or host line).
      const outsideWidget = [...scope.querySelectorAll<HTMLElement>('.tasknotes-inline-widget')]
        .find(el => !el.closest('table'))!;
      const outsideHost = outsideWidget.closest<HTMLElement>('.tasknotes-inline-widget-host');

      return {
        task: measure(taskTd),
        controlTdWidth: Math.round(controlTd.getBoundingClientRect().width),
        longTask: measure(longTaskTd),
        header: measure(headerTh),
        sentence: measure(sentenceTd),
        outsideContainerType: getComputedStyle(outsideHost ?? outsideWidget).containerType,
      };
    });

    // 5-column table: task cell does not collapse below plain-text control and keeps title on 1 line
    expect(result.task.widgetContainerType, JSON.stringify(result.task)).toBe('normal');
    expect(result.task.isSentence).toBe(false);
    expect(result.task.textLines, JSON.stringify(result.task)).toBe(1);
    expect(result.task.cellWidth, JSON.stringify(result)).toBeGreaterThanOrEqual(result.controlTdWidth);
    expect(result.task.visibleTitleWidth).toBeGreaterThan(0);
    expect(result.task.visibleTitleWidth + 1, JSON.stringify(result.task)).toBeGreaterThanOrEqual(result.task.textWidth);

    // 2-column table with longer task title
    expect(result.longTask.widgetContainerType).toBe('normal');
    expect(result.longTask.textLines).toBe(1);
    expect(result.longTask.visibleTitleWidth + 1).toBeGreaterThanOrEqual(result.longTask.textWidth);

    // Header cell (th) and sentence-embedded link inside td
    expect(result.header.widgetContainerType).toBe('normal');
    expect(result.header.textLines).toBe(1);
    expect(result.header.visibleTitleWidth + 1).toBeGreaterThanOrEqual(result.header.textWidth);
    expect(result.sentence.isSentence).toBe(true);
    expect(result.sentence.textLines).toBe(1);

    // Standalone task link outside tables retains container-type: inline-size
    expect(result.outsideContainerType).toBe('inline-size');
  });
}

test('task link overlay keeps natural width in a Dataview-shaped full-width table cell', async ({}, testInfo) => {
  await page.evaluate(async note => {
    const app = (window as any).app;
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(app.vault.getAbstractFileByPath(note), { state: { mode: 'preview' } });
  }, note);

  const root = page.locator('.workspace-leaf.mod-active .markdown-reading-view');
  await expect(root.locator('table').first().locator('.task-card__title-text')).toHaveText('Buy groceries');

  // Mirror Dataview 0.5.68 TABLE output: table.dataview.table-view-table (width: 100%)
  // with an intermediate <span> between <td> and the ReadingModeTaskLinkProcessor widget.
  await root.evaluate(scope => {
    document.getElementById('issue-2764-dv-style')?.remove();
    const style = document.createElement('style');
    style.id = 'issue-2764-dv-style';
    style.textContent = `
      .table-view-table { width: 100%; }
      .table-view-table > thead > tr > th,
      .table-view-table > tbody > tr > td { text-align: left; max-width: 100%; }
    `;
    document.head.appendChild(style);

    const table = scope.querySelector('table')!;
    table.classList.add('dataview', 'table-view-table');
    const td = table.querySelector('tbody tr td')!;
    const widget = td.querySelector('.tasknotes-inline-widget')!;
    const wrapperSpan = document.createElement('span');
    td.appendChild(wrapperSpan);
    wrapperSpan.appendChild(widget);
  });

  await page.screenshot({ path: testInfo.outputPath('dataview-table.png') });

  const layout = await root.evaluate(scope => {
    const tables = [...scope.querySelectorAll('table')];
    const taskTd = tables[0].querySelector<HTMLElement>('tbody tr td')!;
    const controlTd = tables[1].querySelector<HTMLElement>('tbody tr td')!;
    const widgetEl = taskTd.querySelector<HTMLElement>('.tasknotes-inline-widget')!;
    const card = widgetEl.querySelector<HTMLElement>('.task-card--layout-inline')!;
    const title = card.querySelector<HTMLElement>('.task-card__title-text')!;
    const titleRange = document.createRange();
    titleRange.selectNodeContents(title);
    const distinctLines = new Set([...titleRange.getClientRects()].map(r => Math.round(r.top))).size;
    return {
      tdWidth: Math.round(taskTd.getBoundingClientRect().width),
      controlTdWidth: Math.round(controlTd.getBoundingClientRect().width),
      visibleTitleWidth: title.clientWidth,
      textWidth: title.scrollWidth,
      textLines: distinctLines,
      widgetContainerType: getComputedStyle(widgetEl).containerType,
    };
  });

  expect(layout.widgetContainerType, JSON.stringify(layout)).toBe('normal');
  expect(layout.textLines, JSON.stringify(layout)).toBe(1);
  expect(layout.tdWidth, JSON.stringify(layout)).toBeGreaterThanOrEqual(layout.controlTdWidth);
  expect(layout.visibleTitleWidth).toBeGreaterThan(0);
  expect(layout.visibleTitleWidth + 1, JSON.stringify(layout)).toBeGreaterThanOrEqual(layout.textWidth);
});

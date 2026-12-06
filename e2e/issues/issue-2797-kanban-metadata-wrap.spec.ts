import { expect, test, type Locator } from '@playwright/test';
import { closeObsidian, launchObsidian, setObsidianViewport } from '../obsidian';

const folder = `Issue2797-${Date.now()}`;
const project = 'Dummy project';
const task = 'Task with checklist';
const blocker = 'Some other task';

const files = {
  [`${project}.md`]: `---
tags: [task]
status: in-progress
---
`,
  [`${blocker}.md`]: `---
tags: [task]
status: open
scheduled: 2026-12-06
due: 2026-12-07
---
`,
  [`${task}.md`]: `---
status: in-progress
priority: normal
timeEstimate: 30
scheduled: 2026-12-06
due: 2026-12-07
projects: ["[[${project}]]"]
contexts: [computer, home]
tags: [task, a/tag/that/is/longer, some/tag]
blockedBy:
  - uid: "[[${blocker}]]"
    reltype: FINISHTOSTART
---

- [ ] First item
- [ ] Second item
- [ ] Third item
`,
  'Board.base': `filters:
  and:
    - file.inFolder("${folder}")
    - file.hasTag("task")
views:
  - type: tasknotesKanban
    name: Board
    groupBy:
      property: status
      direction: ASC
    columnWidth: 280
    order:
      - note.status
      - note.scheduled
      - note.due
      - note.projects
      - note.contexts
      - file.tags
      - note.blockedBy
      - file.tasks
`,
};

function measureCard(card: HTMLElement) {
  const rect = card.getBoundingClientRect();
  const metadata = card.querySelector<HTMLElement>('.task-card__metadata')!;
  const metadataRect = metadata.getBoundingClientRect();
  const values = metadata.querySelector<HTMLElement>('.task-card__metadata-values')!;
  const valuesRect = values.getBoundingClientRect();
  const elements = Array.from(metadata.querySelectorAll<HTMLElement>(
    '.task-card__date-slot:not([hidden]), .task-card__project-link, .context-tag, .tag, ' +
    '.task-card__metadata-pill--blocked, .task-card__progress, .task-card__progress-label'
  )).filter(element => !element.closest('[hidden]'));
  const overflow = elements.flatMap(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left < metadataRect.left - 1 || bounds.right > metadataRect.right + 1
      ? [element.textContent?.trim() || element.className]
      : [];
  });
  const wrapped = elements.flatMap(element => {
    if (!element.matches('.task-card__project-link, .context-tag, .tag, .task-card__progress-label')) return [];
    const range = document.createRange();
    range.selectNodeContents(element);
    const lineTops = new Set(Array.from(range.getClientRects(), box => Math.round(box.top)));
    return lineTops.size > 1 ? [element.textContent?.trim()] : [];
  });
  const column = card.closest<HTMLElement>('.kanban-view__cards')!;
  const columnRect = column.getBoundingClientRect();
  return {
    cardWidth: Math.round(rect.width),
    cardHeight: Math.round(rect.height),
    metadataWidth: Math.round(metadataRect.width),
    valuesWidth: Math.round(valuesRect.width),
    sideGapDifference: Math.round(columnRect.right - rect.right - (rect.left - columnRect.left)),
    scrolling: column.scrollHeight > column.clientHeight,
    overflow,
    wrapped,
  };
}

async function expectReadableCard(card: Locator, checklistVisible: boolean) {
  const metadata = card.locator(':scope > .task-card__main-row .task-card__metadata');
  await expect(metadata.locator('.task-card__date-slot:not([hidden])')).toHaveCount(2);
  for (const value of [project, '@computer', '@home', '#a/tag/that/is/longer', '#some/tag']) {
    await expect(metadata.getByText(value, { exact: true })).toBeVisible();
  }
  await expect(metadata.locator('.task-card__metadata-pill--blocked')).toBeVisible();
  if (checklistVisible) await expect(metadata.locator('.task-card__progress-label')).toHaveText('0/3');
  const metrics = await card.evaluate(measureCard);
  expect.soft(metrics.valuesWidth, 'values have the whole metadata row').toBe(metrics.metadataWidth);
  expect.soft(metrics.overflow, 'metadata stays inside its row').toEqual([]);
  expect.soft(metrics.wrapped, 'values that fit the row stay on one line').toEqual([]);
  return metrics;
}

test('Kanban wraps metadata across cards and expanded subtasks without overflow', async () => {
  const instance = await launchObsidian();
  const { page } = instance;
  try {
    await setObsidianViewport(page, { width: 1200, height: 900 });
    await page.evaluate(async ({ folder, files }) => {
      const app = (window as any).app;
      app.workspace.leftSplit.collapse();
      app.workspace.rightSplit.collapse();
      await app.vault.createFolder(folder);
      for (const [name, content] of Object.entries(files)) {
        await app.vault.create(`${folder}/${name}`, content);
      }
      await app.workspace.getMostRecentLeaf().openFile(app.vault.getAbstractFileByPath(`${folder}/Board.base`));
    }, { folder, files });

    const board = page.locator('.workspace-leaf.mod-active .tn-tasknotesKanban');
    const topLevelCard = (name: string) =>
      board.locator(`.kanban-view__card-wrapper > .task-card[data-task-path="${folder}/${name}.md"]`);
    const control = topLevelCard(blocker);
    await expect(control.locator('.task-card__date-slot:not([hidden])')).toHaveCount(2);
    expect((await control.evaluate(measureCard)).overflow).toEqual([]);

    const topLevel = await expectReadableCard(topLevelCard(task), true);
    expect.soft(topLevel.scrolling).toBe(false);
    expect.soft(Math.abs(topLevel.sideGapDifference), 'non-scrolling column has balanced side padding').toBeLessThanOrEqual(1);

    const parent = topLevelCard(project);
    await parent.locator('.task-card__chevron').click();
    const subtask = parent.locator(`.task-card__subtasks .task-card[data-task-path="${folder}/${task}.md"]`);
    // Expanded subtasks use the default card properties, which omit checklist progress.
    await expectReadableCard(subtask, false);

    // Reduce the pane until only the column with the expanded project needs a scrollbar.
    await setObsidianViewport(page, { width: 1200, height: 400 });
    const taskCard = topLevelCard(task);
    await expect.poll(async () => (await taskCard.evaluate(measureCard)).scrolling).toBe(true);
    const beforeDrag = await taskCard.evaluate(measureCard);
    const controlBeforeDrag = await control.evaluate(measureCard);
    expect(controlBeforeDrag.scrolling).toBe(false);

    const wrapper = taskCard.locator('..');
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await wrapper.dispatchEvent('dragstart', { dataTransfer });
    try {
      await expect(board.locator('.kanban-view__board--task-dragging')).toBeVisible();
      expect((await taskCard.evaluate(measureCard)).cardWidth).toBe(beforeDrag.cardWidth);
      expect((await control.evaluate(measureCard)).cardWidth).toBe(controlBeforeDrag.cardWidth);
    } finally {
      await wrapper.dispatchEvent('dragend', { dataTransfer });
      await dataTransfer.dispose();
    }
  } finally {
    try {
      await page.evaluate(async folder => {
        const app = (window as any).app;
        const fixture = app.vault.getAbstractFileByPath(folder);
        if (fixture) await app.vault.delete(fixture, true);
      }, folder);
    } finally {
      await closeObsidian(instance);
    }
  }
});

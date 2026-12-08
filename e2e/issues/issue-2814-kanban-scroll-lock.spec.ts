import { expect, test, type Locator, type Page } from '@playwright/test';
import { stringify } from 'yaml';
import { closeObsidian, launchObsidian, type ObsidianApp } from '../obsidian';

const folder = `Kanban2814-${Date.now()}`;
const basePath = `${folder}/Scroll.base`;
let instance: ObsidianApp;
let page: Page;
let column: Locator;

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  const base = stringify({
    filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
    views: [{
      name: 'Board',
      type: 'tasknotesKanban',
      groupBy: { property: 'note.status', direction: 'ASC' },
      order: ['note.priority'],
      sort: [{ property: 'file.name', direction: 'ASC' }],
    }],
  });
  await page.evaluate(async ({ folder, basePath, base }) => {
    const app = (window as any).app;
    await app.vault.createFolder(folder);
    for (let index = 0; index < 80; index++) {
      const title = `Card ${String(index).padStart(2, '0')}`;
      await app.vault.create(
        `${folder}/${title}.md`,
        `---\ntitle: ${title}\ntags: [task]\nstatus: open\npriority: normal\n---\n`,
      );
    }
    const file = await app.vault.create(basePath, base);
    await app.workspace.getLeaf(false).openFile(file);
  }, { folder, basePath, base });
  column = page.locator('.kanban-view__column[data-group="open"] .kanban-view__cards');
  await expect(column.locator('.task-card').first()).toBeVisible();
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    if (!page.isClosed()) await page.evaluate(async folder => {
      const app = (window as any).app;
      const fixture = app.vault.getAbstractFileByPath(folder);
      if (fixture) await app.vault.delete(fixture, true);
    }, folder);
  } finally {
    await closeObsidian(instance);
  }
});

function card(title: string): Locator {
  return column.locator('.task-card').filter({ has: page.getByText(title, { exact: true }) });
}

async function startInMiddle(title: string): Promise<void> {
  await column.evaluate(element => { element.scrollTop = 1500; });
  await expect(card(title)).toBeInViewport();
}

async function expectFreeScrolling(editedCard: Locator): Promise<void> {
  await expect(editedCard).toBeAttached();
  await column.hover({ position: { x: 20, y: 60 } });
  // Check settled positions across multiple virtual-render frames so a transient
  // scroll before the snap-back cannot satisfy the assertion.
  const staysAtEdge = (edge: 'top' | 'bottom') => column.evaluate(async (element, edge) => {
    for (let frame = 0; frame < 8; frame++) {
      await new Promise(requestAnimationFrame);
      const fraction = element.scrollTop / (element.scrollHeight - element.clientHeight);
      if (edge === 'top' ? fraction > 0.05 : fraction < 0.85) return false;
    }
    return true;
  }, edge);

  await page.mouse.wheel(0, -5000);
  await expect.poll(() => staysAtEdge('top')).toBe(true);
  await expect(editedCard).toHaveCount(0);
  await page.mouse.wheel(0, 5000);
  await expect.poll(() => staysAtEdge('bottom')).toBe(true);
  await expect(editedCard).toHaveCount(0);
}

test('wheel scrolling can leave a card after an inline priority edit', async () => {
  await startInMiddle('Card 36');
  const editedCard = card('Card 36');
  await editedCard.locator('.task-card__priority-dot').click();
  await page.locator('.tn-picker__row[data-picker-id="high"]').click();
  await expect(editedCard.locator('.task-card__priority-dot')).toHaveAttribute('aria-label', 'Priority: High');
  await expectFreeScrolling(editedCard);
});

test('wheel scrolling can leave a card after saving the edit modal', async () => {
  await startInMiddle('Card 38');
  await card('Card 38').getByText('Card 38', { exact: true }).click();
  const modal = page.locator('.modal.mod-tasknotes').last();
  await modal.locator('.title-input[contenteditable="true"]').fill('Card 38 edited');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(modal).toBeHidden();
  await expectFreeScrolling(card('Card 38 edited'));
});

import { test, expect, type Page } from '@playwright/test';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

let instance: ObsidianApp;
let page: Page;
const run = `ModalLayout-${Date.now()}`;
const taskPath = `${run}/Layout.md`;
const pillsPath = `${run}/Pills.md`;
const foldingPath = `${run}/Folding.md`;
const urgentPath = `${run}/Urgent.md`;
const storageKey = 'tasknotes-task-modal-details-pane';
const modal = () => page.locator('.modal.mod-tasknotes');
const layout = () => page.locator('.modal-container.minimalist-task-modal');
const pane = () => modal().locator('.modal-split-right');
const toggle = () => modal().locator('.tn-task-modal__details-toggle-pane');
const resizer = () => modal().locator('.tn-task-modal__details-resizer');
const details = () => modal().locator('.tn-task-modal__markdown-editor--details');
const field = (id: string) => modal().locator(`.tn-task-modal__field[data-field-id="${id}"]`);

async function openEdit(path = taskPath): Promise<void> {
  await page.evaluate(async path => {
    const plugin = (window as any).app.plugins.plugins.tasknotes;
    await plugin.openTaskEditModal(await plugin.cacheManager.getTaskInfo(path));
  }, path);
  await expect(modal()).toBeVisible();
}

async function closeModal(): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(modal()).toHaveCount(0);
}

function storedContexts(path: string): Promise<unknown> {
  return page.evaluate(path => {
    const app = (window as any).app;
    return app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(path))?.frontmatter?.contexts;
  }, path);
}

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  await setObsidianViewport(page, { width: 1280, height: 860 });
  await page.evaluate(async ({ run, foldingPath, urgentPath, paths }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    plugin.settings.enableModalSplitLayout = true;
    await app.vault.createFolder(run);
    for (const [title, path] of paths) {
      await app.vault.create(path, `---\ntags: [task]\ntitle: ${title}\nstatus: ${plugin.settings.defaultTaskStatus}\npriority: ${plugin.settings.defaultTaskPriority}\ncontexts: [home, office, errands, phone, computer, waiting]\n---\n\nnotes\n`);
    }
    await app.vault.create(foldingPath, `---\ntags: [task]\ntitle: Folding\nstatus: ${plugin.settings.defaultTaskStatus}\nprojects: ["[[Layout]]"]\n---\n`);
    await app.vault.create(urgentPath, `---\ntags: [task]\ntitle: Urgent\nstatus: ${plugin.settings.defaultTaskStatus}\npriority: high\nprojects: ["[[Layout]]"]\n---\n`);
  }, { run, foldingPath, urgentPath, paths: [['Layout', taskPath], ['Pills', pillsPath]] });
  for (const path of [taskPath, pillsPath, foldingPath, urgentPath]) {
    await expect.poll(() => page.evaluate(async path => Boolean(await (window as any).app.plugins.plugins.tasknotes.cacheManager.getTaskInfo(path)), path)).toBe(true);
  }
});

test.beforeEach(async () => {
  await page.evaluate(key => (window as any).app.saveLocalStorage(key, null), storageKey);
});

test.afterAll(async () => {
  try {
    if (page) await page.evaluate(async ({ run, storageKey }) => {
      const app = (window as any).app;
      app.saveLocalStorage(storageKey, null);
      const folder = app.vault.getAbstractFileByPath(run);
      if (folder) await app.vault.delete(folder, true);
    }, { run, storageKey });
  } finally { if (instance) await closeObsidian(instance); }
});

test('labels sit above their fields, and multi-value fields take a full row', async () => {
  await openEdit();
  const contexts = field('contexts');
  const label = await contexts.locator('.setting-item-name').boundingBox();
  const control = await contexts.locator('.setting-item-control').boundingBox();
  expect(label!.y + label!.height).toBeLessThanOrEqual(control!.y + 1);

  const group = await contexts.locator('xpath=..').boundingBox();
  const row = await contexts.boundingBox();
  expect(Math.abs(row!.width - group!.width)).toBeLessThanOrEqual(1);
  const estimate = await field('time-estimate').boundingBox();
  expect(estimate!.width).toBeLessThan(group!.width);
  await closeModal();
});

test('list sections put their add buttons on the same line as their title', async () => {
  await openEdit();
  for (const title of ['Projects', 'Subtasks', 'Blocked by', 'Blocking', 'Attachments']) {
    const header = modal().locator('.tn-task-modal__list-header').filter({ has: page.locator('.setting-item-name', { hasText: title }) });
    const label = (await header.locator('.setting-item-name').boundingBox())!;
    const buttons = await header.locator('.setting-item-control').getByRole('button').all();
    expect(buttons, title).toHaveLength(title === 'Attachments' ? 2 : 1);
    for (const button of buttons) {
      const box = (await button.boundingBox())!;
      expect(Math.abs(box.y + box.height / 2 - (label.y + label.height / 2)), title).toBeLessThanOrEqual(2);
    }
  }
  await closeModal();
});

test("a subtask's priority shows as a bar along its row", async () => {
  await openEdit();
  await modal().getByRole('button', { name: 'More fields', exact: true }).click();
  const bar = (title: string) => field('subtasks').locator('.task-card', { hasText: title }).evaluate(card => {
    const after = getComputedStyle(card, '::after');
    return { content: after.content, background: after.backgroundColor };
  });

  const urgent = await bar('Urgent');
  expect(urgent.content).not.toBe('none');
  expect(urgent.background).not.toBe('rgba(0, 0, 0, 0)');
  expect((await bar('Folding')).content).toBe('none');
  await closeModal();
});

test('a list folds from its header and shows how many items it holds', async () => {
  await openEdit(foldingPath);
  await modal().getByRole('button', { name: 'More fields', exact: true }).click();
  const header = field('projects').locator('.setting-item-name');
  const items = field('projects').locator('.task-project-item');
  await expect(header.locator('.tn-task-modal__list-count')).toHaveText('1');
  await expect(header).toHaveAttribute('aria-expanded', 'true');

  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(items).toBeHidden();

  await header.press('Enter');
  await expect(items).toBeVisible();
  await closeModal();
});

test('an empty list shows its title without a count or a fold control', async () => {
  await openEdit(foldingPath);
  await modal().getByRole('button', { name: 'More fields', exact: true }).click();
  const header = field('blocking').locator('.setting-item-name');
  await expect(header).toBeVisible();
  await expect(field('blocking').locator('.task-project-item')).toHaveCount(0);

  await expect(header).not.toHaveAttribute('role', 'button');
  await expect(header.locator('.tn-task-modal__list-count')).toHaveText('');
  await closeModal();
});

test('contexts added and removed as pills are saved to the task', async () => {
  await openEdit(pillsPath);
  const chips = field('contexts').locator('.tn-list-chips__label');
  await expect(chips).toHaveText(['home', 'office', 'errands', 'phone', 'computer', 'waiting']);

  const input = field('contexts').locator('input.tn-list-chips__input');
  await input.click();
  await page.keyboard.type('calls,');
  await expect(chips).toHaveText(['home', 'office', 'errands', 'phone', 'computer', 'waiting', 'calls']);
  await expect(input).toHaveValue('');

  await field('contexts').getByRole('button', { name: 'Remove phone' }).click();
  await expect(chips).toHaveText(['home', 'office', 'errands', 'computer', 'waiting', 'calls']);

  await modal().getByRole('button', { name: 'Save', exact: true }).click();
  await expect(modal()).toHaveCount(0);
  // Saving reorders contexts, so only the set is checked.
  await expect.poll(() => storedContexts(pillsPath)).toEqual(expect.arrayContaining(['home', 'office', 'errands', 'computer', 'waiting', 'calls']));
  expect(await storedContexts(pillsPath)).toHaveLength(6);
});

test('the details drawer collapses to a rail and stays collapsed on the next open', async () => {
  await openEdit();
  await expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  const expanded = (await pane().boundingBox())!.width;

  await toggle().click();
  await expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  await expect(details()).toBeHidden();
  expect((await pane().boundingBox())!.width).toBeLessThan(expanded / 4);
  await closeModal();

  await openEdit();
  await expect(layout()).toHaveClass(/tn-task-modal--details-collapsed/);
  await modal().locator('.tn-task-modal__markdown-editor--title .cm-content').click();
  await page.keyboard.press('Tab');
  await expect(modal().locator('.action-icon').first()).toBeFocused();
  await toggle().click();
  await expect(details()).toBeVisible();
  await closeModal();
});

test('dragging the divider resizes the drawer, and double-clicking it restores the default', async () => {
  await openEdit();
  const before = (await pane().boundingBox())!.width;
  const handle = (await resizer().boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await pane().boundingBox())!.width).toBeGreaterThan(before + 100);
  expect(await page.evaluate(key => (window as any).app.loadLocalStorage(key)?.width, storageKey)).toBeGreaterThan(before + 100);

  await resizer().dblclick();
  await expect.poll(async () => Math.round((await pane().boundingBox())!.width)).toBe(Math.round(before));
  await closeModal();
});

test('a narrow window stacks the details above the fields and folds them with a chevron', async () => {
  await setObsidianViewport(page, { width: 420, height: 800 });
  try {
    await openEdit();
    await expect(resizer()).toBeHidden();
    const detailsBox = (await details().boundingBox())!;
    const contextsBox = (await field('contexts').boundingBox())!;
    expect(detailsBox.y).toBeLessThan(contextsBox.y);
    await toggle().click();
    await expect(details()).toBeHidden();
    await toggle().click();
    await expect(details()).toBeVisible();
    await closeModal();
  } finally {
    await setObsidianViewport(page, { width: 1280, height: 860 });
  }
});

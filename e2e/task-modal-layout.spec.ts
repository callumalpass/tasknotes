import { test, expect, type Page } from '@playwright/test';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

let instance: ObsidianApp;
let page: Page;
const run = `ModalLayout-${Date.now()}`;
const taskPath = `${run}/Layout.md`;
const storageKey = 'tasknotes-task-modal-details-pane';
const modal = () => page.locator('.modal.mod-tasknotes');
const layout = () => page.locator('.modal-container.minimalist-task-modal');
const pane = () => modal().locator('.modal-split-right');
const toggle = () => modal().locator('.tn-task-modal__details-toggle-pane');
const resizer = () => modal().locator('.tn-task-modal__details-resizer');
const details = () => modal().locator('.tn-task-modal__markdown-editor--details');
const field = (id: string) => modal().locator(`.tn-task-modal__field[data-field-id="${id}"]`);

async function openEdit(): Promise<void> {
  await page.evaluate(async taskPath => {
    const plugin = (window as any).app.plugins.plugins.tasknotes;
    await plugin.openTaskEditModal(await plugin.cacheManager.getTaskInfo(taskPath));
  }, taskPath);
  await expect(modal()).toBeVisible();
}

async function closeModal(): Promise<void> {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click({ timeout: 1000 }).catch(() => {});
  await expect(modal()).toHaveCount(0);
}

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  await setObsidianViewport(page, { width: 1280, height: 860 });
  await page.evaluate(async ({ run, taskPath, storageKey }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    plugin.settings.enableModalSplitLayout = true;
    app.saveLocalStorage(storageKey, null);
    await app.vault.createFolder(run);
    await app.vault.create(taskPath, `---\ntags: [task]\ntitle: Layout\nstatus: ${plugin.settings.defaultTaskStatus}\npriority: ${plugin.settings.defaultTaskPriority}\ncontexts: [home, office, errands, phone, computer, waiting]\n---\n\nnotes\n`);
  }, { run, taskPath, storageKey });
  await expect.poll(() => page.evaluate(async taskPath => Boolean(await (window as any).app.plugins.plugins.tasknotes.cacheManager.getTaskInfo(taskPath)), taskPath)).toBe(true);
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

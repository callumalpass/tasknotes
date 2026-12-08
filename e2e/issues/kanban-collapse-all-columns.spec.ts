import { test, expect, type CDPSession, type Page } from '@playwright/test';
import { stringify, parse } from 'yaml';
import { launchObsidian, closeObsidian, type ObsidianApp } from '../obsidian';

let instance: ObsidianApp;
let page: Page;
let cdp: CDPSession;
const folder = `CollapseAll-${Date.now()}`;
const basePath = `${folder}/Board.base`;
const statuses = ['open', 'in-progress', 'done'];
const toggle = (key: string) =>
  page.locator(`.kanban-view__column[data-group="${key}"] .kanban-view__column-collapse-button`);
const menuItem = (title: string) => page.locator('.menu .menu-item', { hasText: title });
const expanded = () =>
  Promise.all(statuses.map(key => toggle(key).getAttribute('aria-expanded')));

const readCollapsed = async () => {
  const yaml = await page.evaluate(async path => {
    const app = (window as any).app;
    return app.vault.read(app.vault.getAbstractFileByPath(path));
  }, basePath);
  const saved = JSON.parse(parse(yaml).views[0].collapsedColumns ?? '{}');
  return [...(saved['note.status'] ?? [])].sort();
};

async function holdTouch(key: string, ms: number) {
  const box = (await toggle(key).boundingBox())!;
  const point = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  cdp = await page.context().newCDPSession(page);
  const content = stringify({
    filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
    views: [{
      type: 'tasknotesKanban',
      name: 'Board',
      groupBy: { property: 'status', direction: 'ASC' },
      hideEmptyColumns: true,
    }],
  });
  await page.evaluate(async ({ folder, basePath, content, statuses }) => {
    const app = (window as any).app;
    await app.vault.createFolder(folder);
    for (const status of statuses) {
      await app.vault.create(`${folder}/${status}.md`, `---\ntags: [task]\nstatus: ${status}\n---\n`);
    }
    await app.vault.create(basePath, content);
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(basePath));
  }, { folder, basePath, content, statuses });
  await expect(page.locator('.kanban-view__card-wrapper')).toHaveCount(statuses.length);
});

test.afterAll(async () => {
  try {
    if (page && !page.isClosed()) await page.evaluate(async folder => {
      const app = (window as any).app;
      const fixture = app.vault.getAbstractFileByPath(folder);
      if (fixture) await app.vault.delete(fixture, true);
    }, folder);
  } finally { if (instance) await closeObsidian(instance); }
});

test('the collapse button menu collapses, expands and isolates columns', async () => {
  await toggle('in-progress').click({ button: 'right' });
  await menuItem('Collapse all columns').click();
  await expect.poll(expanded).toEqual(['false', 'false', 'false']);
  await expect.poll(readCollapsed).toEqual([...statuses].sort());

  await toggle('open').click({ button: 'right' });
  await menuItem('Expand all columns').click();
  await expect.poll(expanded).toEqual(['true', 'true', 'true']);
  await expect.poll(readCollapsed).toEqual([]);

  await toggle('done').click({ button: 'right' });
  await menuItem('Collapse other columns').click();
  await expect.poll(expanded).toEqual(['false', 'false', 'true']);
  await expect.poll(readCollapsed).toEqual(['in-progress', 'open']);
});

test('holding the collapse button on a touch screen opens the menu without toggling', async () => {
  const beforeRender = await toggle('open').elementHandle();
  await toggle('open').click({ button: 'right' });
  await menuItem('Expand all columns').click();
  // The saved config re-renders the board; a hold that starts on the old button is lost.
  await page.waitForFunction(button => !button.isConnected, beforeRender);
  await expect.poll(expanded).toEqual(['true', 'true', 'true']);

  await holdTouch('open', 600);
  await expect(menuItem('Collapse all columns')).toBeVisible();
  expect(await expanded()).toEqual(['true', 'true', 'true']);
  await page.keyboard.press('Escape');

  await holdTouch('open', 50);
  await expect.poll(expanded).toEqual(['false', 'true', 'true']);
});

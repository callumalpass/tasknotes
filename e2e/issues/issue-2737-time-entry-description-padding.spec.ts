import { test, expect } from '@playwright/test';
import { launchObsidian, closeObsidian, ObsidianApp } from '../obsidian';

// #2737: Obsidian's `.markdown-source-view.mod-cm6 .cm-content { padding: 0 }`
// outranked the modal's padding, so the description text sat on the border.
let obsidian: ObsidianApp;
const folder = `e2e-2737-${Date.now()}`;
const notePath = `${folder}/Padding task.md`;

test.beforeAll(async () => {
  obsidian = await launchObsidian();
  await obsidian.page.evaluate(async ({ folder, notePath }) => {
    const app = (window as any).app;
    await app.vault.createFolder(folder);
    await app.vault.create(notePath, `---
title: Padding task
tags: [task]
status: open
priority: normal
timeEntries:
  - startTime: '2026-11-01T01:00:00.000Z'
    endTime: '2026-11-01T02:00:00.000Z'
---
`);
  }, { folder, notePath });
});

test.afterAll(async () => {
  if (!obsidian) return;
  try {
    await obsidian.page.evaluate(async (path) => {
      const app = (window as any).app;
      const fixture = app.vault.getAbstractFileByPath(path);
      if (fixture) await app.vault.delete(fixture, true);
    }, folder);
  } finally {
    await closeObsidian(obsidian);
  }
});

test('time entry description editor keeps horizontal padding', async () => {
  const page = obsidian.page;
  await expect.poll(() => page.evaluate(async (path) => {
    const plugin = (window as any).app.plugins.plugins.tasknotes;
    return Boolean(await plugin.cacheManager.getTaskInfo(path));
  }, notePath)).toBe(true);
  await page.evaluate(async (path) => {
    const plugin = (window as any).app.plugins.plugins.tasknotes;
    plugin.openTimeEntryEditor(await plugin.cacheManager.getTaskInfo(path));
  }, notePath);

  // The CodeMirror editor is created when the fallback textarea is focused.
  await page.locator('.time-entry-editor-modal__description-editor-fallback').first().focus();
  const content = page.locator('.time-entry-editor-modal__description-editor .cm-content').first();
  await expect(content).toBeVisible();
  const padding = await content.evaluate((el) => {
    const style = getComputedStyle(el);
    return { left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) };
  });
  expect(padding.left).toBeGreaterThan(0);
  expect(padding.right).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
});

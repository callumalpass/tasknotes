import { test, expect } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  launchObsidian,
  closeObsidian,
  closeObsidianSettings,
  nativeSettingRow,
  revealTaskNotesSetting,
  type ObsidianApp,
} from '../obsidian';

// Page scripts can't require('obsidian'); only plugin code can. This fixture plugin
// hands the shared Platform object to the page so the test can emulate a phone.
const pluginId = 'e2e-issue-2778-platform';
const vaultDir = resolve(process.env.TASKNOTES_E2E_VAULT_DIR ?? 'tasknotes-e2e-vault');
const pluginDir = resolve(vaultDir, '.obsidian/plugins', pluginId);

let app: ObsidianApp;

test.beforeAll(async () => {
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(resolve(pluginDir, 'manifest.json'), JSON.stringify({
    id: pluginId, name: 'E2E Platform access', version: '1.0.0', minAppVersion: '1.0.0',
  }));
  writeFileSync(resolve(pluginDir, 'main.js'), `const { Plugin, Platform } = require("obsidian");
module.exports = class extends Plugin {
  onload() { window.__tnE2EPlatform = Platform; }
  onunload() { delete window.__tnE2EPlatform; }
};`);
  app = await launchObsidian();
  await app.page.evaluate(async (id) => {
    const obsidian = (window as any).app;
    await obsidian.plugins.loadManifests();
    await obsidian.plugins.enablePlugin(id);
  }, pluginId);
});
test.afterAll(async () => {
  try {
    if (app) {
      try {
        await app.page.evaluate((id) => (window as any).app.plugins.disablePlugin(id), pluginId);
      } finally {
        await closeObsidian(app);
      }
    }
  } finally {
    rmSync(pluginDir, { recursive: true, force: true });
  }
});

test('Disable automatic export on mobile stops scheduled exports on mobile only', async () => {
  const page = app.page;
  const original = await page.evaluate(() => {
    const plugin = (window as any).app.plugins.plugins.tasknotes;
    return { ...plugin.settings.icsIntegration };
  });

  try {
    await page.evaluate(async () => {
      const plugin = (window as any).app.plugins.plugins.tasknotes;
      plugin.settings.icsIntegration.enableAutoExport = true;
      plugin.settings.icsIntegration.disableAutoExportOnMobile = false;
      await plugin.saveSettings();
      plugin.autoExportService.start();
    });

    const settingsPage = await revealTaskNotesSetting(page, 'icsIntegration.disableAutoExportOnMobile');
    const row = nativeSettingRow(settingsPage, 'Disable automatic export on mobile');
    await expect(row).toBeVisible();
    await expect(row.locator('.setting-item-description')).toContainText('Skip scheduled ICS exports on Obsidian mobile');
    const toggle = row.locator('.checkbox-container');
    await expect(toggle).not.toHaveClass(/is-enabled/);

    // Emulate a phone for the service's Platform check; the toggle applies without a reload.
    const state = () => page.evaluate(() => {
      const plugin = (window as any).app.plugins.plugins.tasknotes;
      return {
        saved: plugin.settings.icsIntegration.disableAutoExportOnMobile,
        scheduled: plugin.autoExportService.getNextExportTime() !== null,
      };
    });
    await page.evaluate(() => { (window as any).__tnE2EPlatform.isMobile = true; });
    expect(await state()).toEqual({ saved: false, scheduled: true });

    await toggle.click();
    await expect(toggle).toHaveClass(/is-enabled/);
    await expect.poll(state).toEqual({ saved: true, scheduled: false });

    await expect.poll(() => page.evaluate(async () => {
      const plugin = (window as any).app.plugins.plugins.tasknotes;
      const data = await plugin.loadData();
      return data?.icsIntegration?.disableAutoExportOnMobile;
    })).toBe(true);

    // Desktop keeps exporting with the opt-out on.
    await page.evaluate(() => {
      (window as any).__tnE2EPlatform.isMobile = false;
      (window as any).app.plugins.plugins.tasknotes.autoExportService.start();
    });
    expect(await state()).toEqual({ saved: true, scheduled: true });

    await closeObsidianSettings(page, settingsPage);
  } finally {
    await page.evaluate(async (ics) => {
      const w = window as any;
      w.__tnE2EPlatform.isMobile = false;
      const plugin = w.app.plugins.plugins.tasknotes;
      plugin.settings.icsIntegration = ics;
      await plugin.saveSettings();
      plugin.autoExportService.start();
    }, original);
  }
});

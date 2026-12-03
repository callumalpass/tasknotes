import { test, expect } from '@playwright/test';
import {
  launchObsidian,
  closeObsidian,
  closeObsidianSettings,
  nativeSettingRow,
  revealTaskNotesSetting,
  type ObsidianApp,
} from '../obsidian';

let app: ObsidianApp;

test.beforeAll(async () => { app = await launchObsidian(); });
test.afterAll(async () => { if (app) await closeObsidian(app); });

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
    await page.evaluate(() => { (window as any).require('obsidian').Platform.isMobile = true; });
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
      (window as any).require('obsidian').Platform.isMobile = false;
      (window as any).app.plugins.plugins.tasknotes.autoExportService.start();
    });
    expect(await state()).toEqual({ saved: true, scheduled: true });

    await closeObsidianSettings(page, settingsPage);
  } finally {
    await page.evaluate(async (ics) => {
      const w = window as any;
      w.require('obsidian').Platform.isMobile = false;
      const plugin = w.app.plugins.plugins.tasknotes;
      plugin.settings.icsIntegration = ics;
      await plugin.saveSettings();
      plugin.autoExportService.start();
    }, original);
  }
});

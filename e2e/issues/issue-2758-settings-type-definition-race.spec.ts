import { test, expect } from '@playwright/test';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import {
  closeObsidian,
  closeObsidianSettings,
  launchObsidian,
  nativeSettingRow,
  revealTaskNotesSetting,
} from '../obsidian';

const vault = resolve(process.env.TASKNOTES_E2E_VAULT_DIR ?? 'tasknotes-e2e-vault');
const settingsPath = resolve(vault, '.obsidian/plugins/tasknotes/data.json');
const typePath = resolve(vault, '_mdbase/types/task.md');
const generatedMetadata = ['mdbase.yaml', '_mdbase', '.tasknotes', '_settings'];

test('switching task identification to property stays editable when type definitions are enabled (#2758)', async ({}, info) => {
  test.setTimeout(120_000);
  const archive = info.outputPath('metadata-before');
  mkdirSync(archive, { recursive: true });
  const existed = generatedMetadata.filter(name => existsSync(resolve(vault, name)));
  for (const name of existed) {
    mkdirSync(dirname(resolve(archive, name)), { recursive: true });
    cpSync(resolve(vault, name), resolve(archive, name), { recursive: true });
  }
  const instance = await launchObsidian();
  const workspace = instance.page;
  const original = JSON.parse(readFileSync(settingsPath, 'utf8'));
  try {
    await workspace.evaluate(async () => {
      const plugin = (window as any).app.plugins.plugins.tasknotes;
      plugin.settings.enableMdbaseSpec = true;
      plugin.settings.taskIdentificationMethod = 'tag';
      plugin.settings.taskTag = 'task';
      plugin.settings.taskPropertyName = '';
      plugin.settings.taskPropertyValue = '';
      await plugin.saveSettings();
    });
    await expect.poll(() => existsSync(typePath)).toBe(true);
    const initialTypeContent = readFileSync(typePath, 'utf8');

    const panel = await revealTaskNotesSetting(workspace, 'taskIdentificationMethod');
    const methodSelect = nativeSettingRow(panel, 'Identify tasks by').locator('select:not(.is-measuring)');
    const propertyNameInput = nativeSettingRow(panel, 'Task property name').locator('input');
    const propertyValueInput = nativeSettingRow(panel, 'Task property value').locator('input');
    const warning = panel.locator('.settings-view__identification-warning');

    await methodSelect.selectOption('property');
    await workspace.waitForFunction(
      () => !(window as any).app.plugins.plugins.tasknotes.settingsLifecycleService.saveSettingsPromise
    );

    await expect(methodSelect).toHaveValue('property');
    await expect(propertyNameInput).toBeEnabled();
    await expect(propertyValueInput).toBeEnabled();
    await expect(warning).toBeVisible();
    expect(readFileSync(typePath, 'utf8')).toBe(initialTypeContent);

    await propertyNameInput.fill('category');
    await propertyValueInput.fill('task');
    await panel.keyboard.press('Tab');
    await workspace.waitForFunction(
      () => !(window as any).app.plugins.plugins.tasknotes.settingsLifecycleService.saveSettingsPromise
    );

    await expect(warning).toBeHidden();
    await expect.poll(() => {
      const frontmatter = parse(readFileSync(typePath, 'utf8').split('---')[1]);
      return frontmatter.match;
    }).toEqual({ where: { category: { eq: 'task' } } });

    await closeObsidianSettings(workspace, panel);
  } finally {
    try {
      await workspace.evaluate(settings => {
        const plugin = (window as any).app.plugins.plugins.tasknotes;
        plugin.settings = settings;
        void plugin.saveSettings();
      }, original);
      await workspace.waitForFunction(
        () => !(window as any).app.plugins.plugins.tasknotes.settingsLifecycleService.saveSettingsPromise,
        undefined,
        { timeout: 5000 }
      );
    } finally {
      await closeObsidian(instance);
      for (const name of generatedMetadata) rmSync(resolve(vault, name), { recursive: true, force: true });
      for (const name of existed) cpSync(resolve(archive, name), resolve(vault, name), { recursive: true });
    }
  }
});

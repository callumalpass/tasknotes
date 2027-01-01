import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { closeObsidian, launchObsidian, type ObsidianApp } from '../obsidian';

const comments = '# Preserve this comment\n# Imported task\n';
const body = '\nSynthetic task body\n\n[[Project alpha]]\n[Fixture attachment](check.txt)\n\n---\n';
const fields = {
  tags: ['task'],
  status: 'open',
  importance: 'normal',
  scheduled: '2027-01-04',
  due: '2027-01-05',
  recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO',
  experiment: 'lab-03',
  legacy: '0017',
  'unknown-nested': { kept: true, sequence: ['echo', 'delta'] },
  dateCreated: '2026-12-30T12:00:00.000Z',
};

function note(title: string, eol: string, bom = '') {
  // Stringify only the fields so the fixture retains its leading YAML comments.
  const yaml = stringify({ title, ...fields, dateModified: fields.dateCreated });
  return bom + (`---\n${comments}${yaml}---\n${body}`).replaceAll('\n', eol);
}

async function openLivePreview(page: Page, path: string) {
  await page.evaluate(async path => {
    const { workspace } = (window as any).app;
    await workspace.getLeaf(false).setViewState({
      type: 'markdown',
      state: { file: path, mode: 'source', source: false },
    }, { focus: true });
  }, path);
  await expect(page.locator('.workspace-leaf.mod-active .is-live-preview')).toBeVisible();
}

function priorityDot(page: Page) {
  return page.locator('.workspace-leaf.mod-active .task-card__priority-dot').first();
}

async function holdPropertySnapshot(page: Page, path: string, focusExplorer: boolean) {
  await page.evaluate(({ path, focusExplorer }) => {
    const { vault, workspace } = (window as any).app;
    const adapter = vault.adapter;
    const view = workspace.activeLeaf.view;
    const read = adapter.read;
    const process = adapter.process;
    const unload = view.onUnloadFile;
    let releaseRead!: () => void;
    let releaseUnload!: () => void;
    const heldRead = new Promise<void>(resolve => { releaseRead = resolve; });
    const heldUnload = new Promise<void>(resolve => { releaseUnload = resolve; });
    const gate = {
      queued: false,
      unloading: false,
      unloaded: false,
      releaseRead,
      restore() {
        adapter.read = read;
        adapter.process = process;
        view.onUnloadFile = unload;
        releaseRead();
        releaseUnload();
      },
    };
    let reads = 0;
    adapter.read = function (filePath: string) {
      // The picker reads the note for undo before VaultMutationService reads
      // the raw snapshot. Hold the latter in the actual adapter queue.
      if (filePath === path && ++reads === 2) {
        void this.queue(() => heldRead);
        gate.queued = true;
        if (!focusExplorer) return read.call(this, filePath);
        return read.call(this, filePath).then((snapshot: string) => {
          // Keep the focus transition deterministic while the old view is
          // still mounted. Obsidian otherwise refocuses the Markdown leaf.
          workspace.setActiveLeaf(workspace.getLeavesOfType('file-explorer')[0]);
          return snapshot;
        });
      }
      return read.call(this, filePath);
    };
    adapter.process = function (filePath: string, ...args: unknown[]) {
      const result = process.call(this, filePath, ...args);
      // Resume the native unload only after the property write has queued.
      if (filePath === path) releaseUnload();
      return result;
    };
    view.onUnloadFile = async function (file: { path: string }) {
      if (file.path === path) {
        gate.unloading = true;
        // Exercise both the focus change before a save and a save already in progress.
        if (focusExplorer) await heldUnload;
      }
      await unload.call(this, file);
      if (file.path === path) gate.unloaded = true;
    };
    (window as any).prioritySnapshotGate = gate;
  }, { path, focusExplorer });
}

test('priority survives leaving BOM, CRLF and LF task notes and restarting Obsidian', async () => {
  const folder = `Priority switch ${Date.now()}`;
  const sibling = `${folder}/Other-task.md`;
  const siblingContent = note('Other-task', '\n');
  const link = `${folder}/Project alpha.md`;
  const linkContent = 'Linked note\n';
  const attachment = `${folder}/check.txt`;
  const attachmentContent = 'Fixture attachment\n';
  const cases = [
    { name: 'BOM CRLF rapid', eol: '\r\n', timing: 'explorer', bom: '\uFEFF' },
    { name: 'CRLF rapid', eol: '\r\n', timing: 'explorer' },
    { name: 'LF rapid', eol: '\n', timing: 'explorer' },
    { name: 'CRLF unloading', eol: '\r\n', timing: 'unloading' },
    { name: 'LF unloading', eol: '\n', timing: 'unloading' },
    { name: 'BOM CRLF settled', eol: '\r\n', timing: 'settled', bom: '\uFEFF' },
    { name: 'CRLF settled', eol: '\r\n', timing: 'settled' },
  ];
  const pathFor = (name: string) => `${folder}/${name}.md`;
  let instance: ObsidianApp | undefined;
  let previousSettings: { fieldMapping: Record<string, string>; showTaskCardInNote: boolean } | undefined;
  try {
    instance = await launchObsidian();
    const { page } = instance;
    const root: string = await page.evaluate(() => (window as any).app.vault.adapter.basePath);
    const read = (path: string) => readFileSync(join(root, path), 'utf8');
    const fixtures = [
      ...cases.map(({ name, eol, bom }) => [pathFor(name), note(name, eol, bom)]),
      [sibling, siblingContent],
      [attachment, attachmentContent],
      [link, linkContent],
    ];
    previousSettings = await page.evaluate(async ({ folder, fixtures }) => {
      const { vault, workspace, plugins } = (window as any).app;
      const plugin = plugins.plugins.tasknotes;
      const previous = {
        fieldMapping: { ...plugin.settings.fieldMapping },
        showTaskCardInNote: plugin.settings.showTaskCardInNote,
      };
      plugin.settings.fieldMapping = { ...plugin.settings.fieldMapping, priority: 'importance' };
      plugin.settings.showTaskCardInNote = true;
      await plugin.saveSettings();
      workspace.leftSplit.expand();
      await vault.createFolder(folder);
      for (const [path, content] of fixtures) await vault.create(path, content);
      return previous;
    }, { folder, fixtures });
    const folderRow = page.locator(`.nav-folder-title[data-path="${folder}"]`);
    await expect(folderRow).toBeVisible();
    if (await folderRow.evaluate(row => row.parentElement?.classList.contains('is-collapsed'))) {
      await folderRow.click();
    }

    const expectPersisted = (name: string) => {
      const updated = read(pathFor(name)).replaceAll('\r\n', '\n');
      expect.soft(updated.startsWith(`---\n${comments}`), `${name} leading comments`).toBe(true);
      const closingFence = updated.indexOf('\n---\n', 4);
      expect(closingFence, `${name} closing frontmatter fence`).toBeGreaterThan(4);
      const { dateModified, ...updatedFields } = parse(updated.slice(4, closingFence));
      expect.soft(dateModified, `${name} modification date`).toEqual(expect.any(String));
      expect.soft(dateModified, `${name} updated modification date`).not.toBe(fields.dateCreated);
      expect.soft(updatedFields, `${name} persisted fields`).toEqual({
        title: name, ...fields, importance: 'high',
      });
      expect.soft(updated.slice(closingFence + '\n---\n'.length), `${name} body`).toBe(body);
      expect.soft(read(sibling), 'sibling bytes').toBe(siblingContent);
      expect.soft(read(link), 'linked note bytes').toBe(linkContent);
      expect.soft(read(attachment), 'attachment bytes').toBe(attachmentContent);
    };

    for (const { name, eol, timing, bom } of cases) {
      await test.step(name, async () => {
        const path = pathFor(name);
        await openLivePreview(page, path);
        await expect(priorityDot(page)).toHaveAttribute('aria-label', 'Priority: Normal');
        const other = page.locator(`.nav-file-title[data-path="${sibling}"]`);
        await expect(other).toBeVisible();
        await priorityDot(page).click();
        const high = page.locator('.tn-picker__row[data-picker-id="high"]');
        await expect(high).toBeVisible();
        expect(read(path)).toBe(note(name, eol, bom));

        const update = await page.evaluateHandle(path => {
          const emitter = (window as any).app.plugins.plugins.tasknotes.emitter;
          const update = { finished: false, stop: () => emitter.offref(ref) };
          const ref = emitter.on('task-updated', (event: { path: string }) => {
            if (event.path === path) update.finished = true;
          });
          return update;
        }, path);
        const waitForUpdate = () => page.waitForFunction(update => update.finished, update);
        try {
          if (timing !== 'settled') {
            await holdPropertySnapshot(page, path, timing === 'explorer');
            try {
              await high.click();
              await page.waitForFunction(() => (window as any).prioritySnapshotGate.queued);
              await other.click();
              await page.waitForFunction(() => (window as any).prioritySnapshotGate.unloading);
              expect(read(path)).toBe(note(name, eol, bom));
              await page.evaluate(() => (window as any).prioritySnapshotGate.releaseRead());
              await page.waitForFunction(() => (window as any).prioritySnapshotGate.unloaded);
            } finally {
              await page.evaluate(() => (window as any).prioritySnapshotGate.restore());
            }
          } else {
            await high.click();
            await waitForUpdate();
            await expect(priorityDot(page)).toHaveAttribute('aria-label', 'Priority: High');
            await other.click();
          }
          await waitForUpdate();
        } finally {
          await update.evaluate(update => update.stop());
          await update.dispose();
        }

        await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getActiveFile()?.path))
          .toBe(sibling);
        expectPersisted(name);
        await expect(priorityDot(page)).toHaveAttribute('aria-label', 'Priority: Normal');
        await openLivePreview(page, path);
        await expect.soft(priorityDot(page)).toHaveAttribute('aria-label', 'Priority: High');
        expectPersisted(name);
      });
    }

    await closeObsidian(instance);
    instance = undefined;
    const restarted = await launchObsidian();
    instance = restarted;
    for (const { name } of cases) {
      await test.step(`${name} after restart`, async () => {
        await openLivePreview(restarted.page, pathFor(name));
        await expect.soft(priorityDot(restarted.page)).toHaveAttribute('aria-label', 'Priority: High');
        expectPersisted(name);
      });
    }
  } finally {
    if (instance) {
      try {
        if (previousSettings) {
          await instance.page.evaluate(async ({ folder, previous }) => {
            const { vault, plugins } = (window as any).app;
            const plugin = plugins.plugins.tasknotes;
            Object.assign(plugin.settings, previous);
            await plugin.saveSettings();
            const fixtures = vault.getAbstractFileByPath(folder);
            if (fixtures) await vault.delete(fixtures, true);
          }, { folder, previous: previousSettings });
        }
      } finally {
        await closeObsidian(instance);
      }
    }
  }
});

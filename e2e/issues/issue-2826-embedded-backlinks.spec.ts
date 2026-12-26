import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian } from '../obsidian';

test('keeps native backlinks below the note body and TaskNotes widgets', async () => {
  test.setTimeout(90_000);
  const instance = await launchObsidian();
  const { page } = instance;
  const folder = `Issue2826-${Date.now()}`;
  let original: { backlinksEnabled: boolean; settings: Record<string, unknown> } | undefined;

  try {
    original = await page.evaluate(async () => {
      const app = (window as any).app;
      const backlinks = app.internalPlugins.getPluginById('backlink');
      const settings = app.plugins.plugins.tasknotes.settings;
      return {
        backlinksEnabled: backlinks.enabled,
        settings: {
          taskIdentificationMethod: settings.taskIdentificationMethod,
          taskTag: settings.taskTag,
          showTaskCardInNote: settings.showTaskCardInNote,
          showRelationships: settings.showRelationships,
          relationshipsPosition: settings.relationshipsPosition,
        },
      };
    });
    await page.evaluate(async ({ folder, backlinksEnabled }) => {
      const app = (window as any).app;
      if (!backlinksEnabled) await app.internalPlugins.getPluginById('backlink').enable();
      const settings = app.plugins.plugins.tasknotes.settings;
      settings.taskIdentificationMethod = 'tag';
      settings.taskTag = 'task';
      const body = '\n\nFirst body paragraph.\n\nLast body paragraph.\n';
      await app.vault.createFolder(folder);
      await app.vault.create(`${folder}/Task.md`, `---\ntags: [task]\nstatus: open\n---${body}`);
      await app.vault.create(`${folder}/Plain.md`, `---\nstatus: open\n---${body}`);
      await app.vault.create(`${folder}/Reference.md`, `[[${folder}/Task]] and [[${folder}/Plain]].\n`);
    }, { folder, backlinksEnabled: original!.backlinksEnabled });

    await expect.poll(() => page.evaluate(folder => {
      const links = (window as any).app.metadataCache.resolvedLinks[`${folder}/Reference.md`];
      return [links?.[`${folder}/Task.md`], links?.[`${folder}/Plain.md`]];
    }, folder)).toEqual([1, 1]);

    const layouts = [
      { note: 'Plain', card: true, relationships: 'bottom' },
      ...[false, true].flatMap(card => ['off', 'top', 'bottom'].map(relationships => ({
        note: 'Task', card, relationships,
      }))),
    ];

    for (const { note, card, relationships } of layouts) {
      await page.evaluate(async ({ path, card, relationships }) => {
        const app = (window as any).app;
        Object.assign(app.plugins.plugins.tasknotes.settings, {
          showTaskCardInNote: card,
          showRelationships: relationships !== 'off',
          relationshipsPosition: relationships === 'top' ? 'top' : 'bottom',
        });
        const leaf = app.workspace.getLeaf(false);
        await leaf.setViewState({ type: 'empty' });
        await leaf.openFile(app.vault.getAbstractFileByPath(path), {
          state: { mode: 'source', source: false, backlinks: true },
        });
        app.workspace.setActiveLeaf(leaf, { focus: true });
      }, { path: `${folder}/${note}.md`, card, relationships });

      for (const mode of ['source', 'preview']) {
        const label = `${note}, card ${card ? 'on' : 'off'}, Relationships ${relationships}, ${mode === 'source' ? 'Live Preview' : 'Reading view'}`;
        await test.step(label, async () => {
          await page.evaluate(async mode => {
            const leaf = (window as any).app.workspace.getMostRecentLeaf();
            const state = leaf.getViewState();
            await leaf.setViewState({ ...state, state: { ...state.state, mode, source: false, backlinks: true } });
          }, mode);

          const active = page.locator('.workspace-leaf.mod-active .workspace-leaf-content[data-type="markdown"]');
          const view = active.locator(mode === 'source' ? '.markdown-source-view.is-live-preview:visible' : '.markdown-preview-view:visible');
          const cardWidget = view.locator('.tasknotes-task-card-note-widget');
          const relationshipsWidget = view.locator('.tasknotes-relationships-widget');
          const backlinks = view.locator('.embedded-backlinks');
          const showsCard = note === 'Task' && card;
          const showsRelationships = note === 'Task' && relationships !== 'off';

          await expect(backlinks.getByText('Reference', { exact: true })).toBeVisible();
          await expect(cardWidget).toHaveCount(showsCard ? 1 : 0);
          await expect(relationshipsWidget).toHaveCount(showsRelationships ? 1 : 0);

          const firstParagraph = await view.getByText('First body paragraph.').boundingBox();
          const lastParagraph = await view.getByText('Last body paragraph.').boundingBox();
          const backlinksBox = await backlinks.boundingBox();
          if (!firstParagraph || !lastParagraph || !backlinksBox) {
            throw new Error('Expected visible note body and native backlinks');
          }

          expect.soft(backlinksBox.y, 'Backlinks follow the note body').toBeGreaterThanOrEqual(lastParagraph.y + lastParagraph.height - 1);
          if (showsCard) {
            const box = (await cardWidget.boundingBox())!;
            expect.soft(box.y + box.height, 'Task card precedes the note body').toBeLessThanOrEqual(firstParagraph.y + 1);
          }
          if (showsRelationships) {
            const box = (await relationshipsWidget.boundingBox())!;
            if (relationships === 'top') {
              expect.soft(box.y + box.height, 'Top Relationships precedes the note body').toBeLessThanOrEqual(firstParagraph.y + 1);
            } else {
              expect.soft(box.y, 'Bottom Relationships follows the note body').toBeGreaterThanOrEqual(lastParagraph.y + lastParagraph.height - 1);
            }
            expect.soft(backlinksBox.y, 'Backlinks follow Relationships').toBeGreaterThanOrEqual(box.y + box.height - 1);
          }
        });
      }
    }
  } finally {
    try {
      if (original) {
        await page.evaluate(async ({ folder, original }) => {
          const app = (window as any).app;
          Object.assign(app.plugins.plugins.tasknotes.settings, original.settings);
          const fixture = app.vault.getAbstractFileByPath(folder);
          if (fixture) await app.vault.delete(fixture, true);
          if (!original.backlinksEnabled) await app.internalPlugins.getPluginById('backlink').disable();
        }, { folder, original });
      }
    } finally {
      await closeObsidian(instance);
    }
  }
});

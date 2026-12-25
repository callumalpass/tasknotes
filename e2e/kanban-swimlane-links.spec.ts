import { expect, test } from '@playwright/test';
import { stringify } from 'yaml';
import { closeObsidian, launchObsidian } from './obsidian';

test('a bold swimlane link opens its note and the task total stays faint', async () => {
  const instance = await launchObsidian();
  const { page } = instance;
  const folder = `SwimlaneLinks-${Date.now()}`;
  const project = `${folder}/Project.md`;
  try {
    await page.evaluate(async ({ folder, project, content }) => {
      const { app } = window as any;
      const plugin = app.plugins.plugins.tasknotes;
      await app.vault.createFolder(folder);
      await app.vault.create(project, 'Project brief');
      await app.vault.create(`${folder}/Review.md`,
        `---\ntags: [${plugin.settings.taskTag}]\n${plugin.fieldMapper.toUserField('status')}: open\narea: "[[${folder}/Project]]"\n---\n`);
      const board = await app.vault.create(`${folder}/Board.base`, content);
      await app.workspace.getLeaf(false).openFile(board);
    }, {
      folder, project,
      content: stringify({
        views: [{
          type: 'tasknotesKanban',
          name: 'Board',
          filters: { and: [`file.inFolder("${folder}")`, 'file.name == "Review"'] },
          groupBy: { property: 'status', direction: 'ASC' },
          swimLane: 'note.area',
        }],
      }),
    });

    await page.addStyleTag({ content: 'body { --text-faint: rgb(128, 128, 128); }' });
    const lane = page.locator('.workspace-leaf.mod-active .kanban-view__swimlane-label');
    const link = lane.getByRole('link', { name: 'Project' });
    const total = lane.locator('.kanban-view__swimlane-count');
    await expect.soft(link).toHaveCSS('font-weight', '700');
    await expect.soft(total).toHaveCSS('font-weight', '400');
    await expect.soft(total).toHaveCSS('color', 'rgb(128, 128, 128)');
    await link.click();
    await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getActiveFile()?.path)).toBe(project);
  } finally {
    try {
      await page.evaluate(async folder => {
        const { vault } = (window as any).app;
        const fixture = vault.getAbstractFileByPath(folder);
        if (fixture) await vault.delete(fixture, true);
      }, folder);
    } finally {
      await closeObsidian(instance);
    }
  }
});

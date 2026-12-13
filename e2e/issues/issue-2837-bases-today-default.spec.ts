import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian } from '../obsidian';

const expectSoft = expect.configure({ soft: true });

test('New in a filtered Task List fills Scheduled for today equality only', async () => {
  const instance = await launchObsidian();
  const { page } = instance;
  const folder = `Discussion-2837-${Date.now()}`;
  const cases = [
    { name: 'Today', filter: 'note.scheduled == today()', inherits: true },
    { name: 'Date today', filter: 'note.scheduled == date(today())', inherits: true },
    { name: 'Date property', filter: 'date(note.scheduled) == today()', inherits: true },
    { name: 'Onward', filter: 'note.scheduled >= today()', inherits: false },
  ];

  const previousDefault = await page.evaluate(async ({ folder, cases }) => {
    const app = (window as any).app;
    const defaults = app.plugins.plugins.tasknotes.settings.taskCreationDefaults;
    const previousDefault = defaults.defaultScheduledDate;
    defaults.defaultScheduledDate = 'none';
    await app.vault.createFolder(folder);
    for (const { name, filter } of cases) {
      await app.vault.create(`${folder}/${name}.base`, JSON.stringify({
        filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
        views: [{ type: 'tasknotesTaskList', name, filters: filter }],
      }));
    }
    return previousDefault;
  }, { folder, cases });

  try {
    for (const [index, { name, inherits }] of cases.entries()) {
      await test.step(name, async () => {
        const today = await page.evaluate(async path => {
          const app = (window as any).app;
          await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(path));
          document.querySelectorAll('.notice').forEach(notice => {
            if (notice.textContent?.includes('Secrets are stored without encryption')) notice.remove();
          });
          return new Intl.DateTimeFormat('sv-SE', {
            year: 'numeric', month: '2-digit', day: '2-digit',
          }).format(new Date());
        }, `${folder}/${name}.base`);

        await page.locator('.tn-bases-new-task-btn:visible')
          .getByRole('button', { name: 'New', exact: true }).click({ timeout: 5000 });
        const modal = page.locator('.modal-container').last();
        const scheduledName = inherits ? /^Scheduled:/ : 'Set scheduled date';
        await expectSoft(modal.getByRole('button', { name: scheduledName })).toBeVisible({ timeout: 2000 });
        const title = `Filter fixture ${index + 1}`;
        await modal.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
        await modal.getByRole('button', { name: 'Create task', exact: true }).click();
        await expect(modal).toBeHidden();

        await expectSoft.poll(() => page.evaluate(({ folder, title }) => {
          const app = (window as any).app;
          for (const file of app.vault.getMarkdownFiles()) {
            if (!file.path.startsWith(`${folder}/`)) continue;
            const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
            if (frontmatter && (frontmatter.title ?? file.basename) === title) {
              return { scheduled: frontmatter.scheduled ?? null };
            }
          }
          return null;
        }, { folder, title }), { timeout: 3000 }).toEqual({ scheduled: inherits ? today : null });
      });
    }
  } finally {
    try {
      await page.evaluate(async ({ folder, previousDefault }) => {
        const app = (window as any).app;
        app.plugins.plugins.tasknotes.settings.taskCreationDefaults.defaultScheduledDate = previousDefault;
        const fixture = app.vault.getAbstractFileByPath(folder);
        if (fixture) await app.vault.delete(fixture, true);
      }, { folder, previousDefault });
    } finally {
      await closeObsidian(instance);
    }
  }
});

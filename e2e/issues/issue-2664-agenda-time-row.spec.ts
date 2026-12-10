/**
 * Discussion #2664: a timed Agenda task's full range and badges need room
 * above its properties in a narrow sidebar.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { stringify } from 'yaml';
import { closeObsidian, launchObsidian, setObsidianViewport, type ObsidianApp } from '../obsidian';

const folder = `Issue2664-${Date.now()}`;
const attachment = `${folder}/Brief.md`;
let instance: ObsidianApp;
let page: Page;
let originalWrap: boolean;

test.beforeAll(async () => {
  instance = await launchObsidian();
  page = instance.page;
  await setObsidianViewport(page, { width: 1180, height: 800 });
  const content = stringify({
    filters: { and: [`file.inFolder("${folder}")`] },
    views: [{
      type: 'tasknotesCalendar', name: 'Agenda', calendarView: 'listWeek', timeFormat: '12',
      showScheduled: true, order: ['status', 'priority', 'attachments', 'note.client'],
    }],
  });
  originalWrap = await page.evaluate(async ({ folder, attachment, content }) => {
    const app = (window as any).app;
    const today = window.moment().format('YYYY-MM-DD');
    await app.vault.createFolder(folder);
    await app.vault.create(attachment, 'Meeting brief');
    const task = `tags: [task]\nstatus: open\npriority: normal\nattachments: ["[[${attachment}]]"]\nclient: North Studio\n`;
    await app.vault.create(`${folder}/Timed meeting.md`,
      `---\n${task}scheduled: "${today}T11:30"\ntimeEstimate: 120\nrecurrence: FREQ=DAILY\n---\n\nMeeting details.\n`);
    await app.vault.create(`${folder}/Date-only meeting.md`, `---\n${task}scheduled: ${today}\n---\n`);
    const base = await app.vault.create(`${folder}/Agenda.base`, content);
    const leaf = app.workspace.getRightLeaf(true);
    await leaf.openFile(base);
    await app.workspace.revealLeaf(leaf);
    app.workspace.leftSplit.collapse();
    return app.plugins.plugins.tasknotes.settings.wrapTaskCardProperties;
  }, { folder, attachment, content });
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    await page.evaluate(async ({ folder, originalWrap }) => {
      const app = (window as any).app;
      const plugin = app.plugins.plugins.tasknotes;
      plugin.settings.wrapTaskCardProperties = originalWrap;
      await plugin.saveSettings();
      const fixture = app.vault.getAbstractFileByPath(folder);
      if (fixture) await app.vault.delete(fixture, true);
    }, { folder, originalWrap });
  } finally {
    await closeObsidian(instance);
  }
});

function readLayout(card: Locator) {
  return card.evaluate(element => {
    const box = (selector: string) => element.querySelector(selector)?.getBoundingClientRect();
    const stamp = box('.tn-calendar-list-stamp')!;
    const time = box('.tn-calendar-list-time');
    const title = box('.task-card__title-text')!;
    const badges = ['.task-card__recurring-indicator', '.task-card__details-indicator'].map(box);
    const properties = [box('.task-card__attachment-link'), box('.task-card__metadata-values')];
    return {
      stampBelowTitle: stamp.top >= title.bottom - 1,
      timeFits: time && time.right <= stamp.right + 1,
      badgesBesideStamp: badges.every(badge => badge && badge.right > badge.left &&
        badge.top < stamp.bottom && badge.bottom > stamp.top && badge.left >= stamp.right - 1),
      propertiesBelowStamp: properties.every(property => property && property.width > 0 &&
        property.top >= stamp.bottom - 1),
      attachmentBesideStamp: properties[0] && properties[0].width > 0 &&
        properties[0].top < stamp.bottom && properties[0].bottom > stamp.top,
    };
  });
}

async function resizeSidebar(width: number) {
  await page.evaluate(width => (window as any).app.workspace.rightSplit.setSize(width), width);
}

for (const wrap of [true, false]) {
  test(`timed Agenda cards separate the time from properties in a narrow sidebar (wrap=${wrap})`, async () => {
    await page.evaluate(async wrap => {
      const plugin = (window as any).app.plugins.plugins.tasknotes;
      plugin.settings.wrapTaskCardProperties = wrap;
      await plugin.saveSettings();
    }, wrap);

    const cards = page.locator('.mod-right-split .tnc-item--list .task-card');
    const timed = cards.filter({ has: page.getByText('Timed meeting', { exact: true }) }).first();
    const dateOnly = cards.filter({ has: page.getByText('Date-only meeting', { exact: true }) });

    await resizeSidebar(520);
    await expect(timed.locator('.task-card__metadata')).toHaveClass(
      wrap ? /task-card__metadata--wrap/ : /^(?!.*task-card__metadata--wrap)/,
    );
    await expect(timed.locator('.tn-calendar-list-time')).toHaveText(/11:30\s*AM\s*[-–]\s*1:30\s*PM/i);
    await expect.poll(() => readLayout(timed)).toMatchObject({ attachmentBesideStamp: true });

    await resizeSidebar(300);
    await expect(timed.getByText('North Studio', { exact: true })).toBeVisible();
    await expect.poll(() => readLayout(timed)).toMatchObject({
      stampBelowTitle: true,
      timeFits: true,
      badgesBesideStamp: true,
      propertiesBelowStamp: true,
    });
    await expect(dateOnly.locator('.tn-calendar-list-time')).toHaveCount(0);
    await expect.poll(() => readLayout(dateOnly)).toMatchObject({ attachmentBesideStamp: true });

    await resizeSidebar(520);
    await expect.poll(() => readLayout(timed)).toMatchObject({ attachmentBesideStamp: true });
  });
}

test('attachment still opens from a narrow timed Agenda card', async () => {
  await resizeSidebar(300);
  const card = page.locator('.mod-right-split .tnc-item--list .task-card')
    .filter({ has: page.getByText('Timed meeting', { exact: true }) }).first();
  await card.locator('.task-card__attachment-link').click();
  await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getActiveFile()?.path))
    .toBe(attachment);
});

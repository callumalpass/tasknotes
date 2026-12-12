import { test, expect } from '@playwright/test';
import { stringify } from 'yaml';
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from './obsidian';

const folder = `KanbanCountPills-${Date.now()}`;
const activeBoard = '.workspace-leaf.mod-active .kanban-view__board';
let instance: ObsidianApp;
let originalTheme = '';

const board = (name: string, extra: Record<string, unknown> = {}) => ({
  type: 'tasknotesKanban',
  name,
  filters: { and: [`file.inFolder("${folder}")`, 'file.ext == "md"'] },
  groupBy: { property: 'status', direction: 'ASC' },
  wipLimits: { 'in-progress': 1 },
  ...extra,
});

const showView = (name: string) => instance.page.evaluate(async path => {
  const app = (window as any).app;
  await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
}, `${folder}/${name}.base`);

const pills = (selector: string) => instance.page.locator(`${activeBoard} ${selector}`).evaluateAll(counts => counts.filter(count => count.checkVisibility({ visibilityProperty: true })).map(count => {
  const style = getComputedStyle(count);
  const box = count.getBoundingClientRect();
  return {
    text: count.textContent ?? '',
    filled: style.backgroundColor !== 'rgba(0, 0, 0, 0)',
    rounded: parseFloat(style.borderTopLeftRadius) >= box.height / 2 - 1,
    background: style.backgroundColor,
    color: style.color,
  };
}));

type Pill = Awaited<ReturnType<typeof pills>>[number];
const notPills = (counts: Pill[]) => counts.filter(count => !count.filled || !count.rounded || /[()]/.test(count.text));

test.beforeAll(async () => {
  instance = await launchObsidian();
  await setObsidianViewport(instance.page, { width: 1200, height: 700 });
  originalTheme = await instance.page.evaluate(() => document.body.classList.contains('theme-dark') ? 'theme-dark' : 'theme-light');
  await instance.page.evaluate(async ({ folder, bases }) => {
    const app = (window as any).app;
    const plugin = app.plugins.plugins.tasknotes;
    const status = plugin.fieldMapper.toUserField('status');
    await app.vault.createFolder(folder);
    const note = (name: string, state: string, lane: string) =>
      app.vault.create(`${folder}/${name}.md`, `---\n${status}: ${state}\nlane: ${lane}\ntags: [${plugin.settings.taskTag}]\n---\n`);
    await note('Open one', 'open', 'Busy');
    await note('Open two', 'open', 'Quiet');
    await note('Started one', 'in-progress', 'Busy');
    await note('Started two', 'in-progress', 'Busy');
    for (const [name, content] of Object.entries(bases)) await app.vault.create(`${folder}/${name}.base`, content);
  }, {
    folder,
    bases: {
      Columns: stringify({ views: [board('Columns')] }),
      Lanes: stringify({ views: [board('Lanes', { swimLane: 'note.lane' })] }),
    },
  });
});

test.afterAll(async () => {
  if (!instance) return;
  try {
    await instance.page.evaluate(async ({ folder, originalTheme }) => {
      document.body.classList.remove('theme-dark', 'theme-light');
      if (originalTheme) document.body.classList.add(originalTheme);
      const app = (window as any).app;
      const fixture = app.vault.getAbstractFileByPath(folder);
      if (fixture) await app.vault.delete(fixture, true);
    }, { folder, originalTheme });
  } finally {
    await closeObsidian(instance);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test.describe(`in the ${theme} theme`, () => {
    test.beforeAll(async () => {
      await instance.page.evaluate(theme => {
        document.body.classList.toggle('theme-dark', theme === 'dark');
        document.body.classList.toggle('theme-light', theme === 'light');
      }, theme);
    });

    test('column counts show as pills with the bare number and any limit', async () => {
      await showView('Columns');
      await expect(async () => {
        const counts = await pills('.kanban-view__column-count');
        expect(counts.map(count => count.text)).toEqual(expect.arrayContaining(['2', '2/1']));
        expect(notPills(counts)).toEqual([]);
      }).toPass();
    });

    test('a count over its column limit shows in the error color, unlike the other pills', async () => {
      await showView('Columns');
      const errorColor = await instance.page.locator(activeBoard).evaluate(board => {
        const probe = board.createSpan({ attr: { style: 'color: var(--tn-danger-text)' } });
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      });
      await expect(async () => {
        const counts = await pills('.kanban-view__column-count');
        const over = counts.find(count => count.text === '2/1');
        const plain = counts.find(count => count.text === '2');
        expect(over, 'the over-limit pill').toBeDefined();
        expect(plain, 'a pill within its limit').toBeDefined();
        expect(over!.color).toBe(errorColor);
        expect(over!.background).not.toBe(plain!.background);
        expect(plain!.color).not.toBe(errorColor);
      }).toPass();
    });

    test('swimlane column counts show as pills below the task totals', async () => {
      await showView('Lanes');
      await expect(async () => {
        const totals = await pills('.kanban-view__swimlane-column-count');
        const plainColumn = (await pills('.kanban-view__column-count')).find(count => count.text === '2');
        expect(plainColumn, 'a column pill within its limit').toBeDefined();
        await expect(instance.page.locator(`${activeBoard} .kanban-view__swimlane-count`)).toHaveText(['3 tasks', '1 task']);
        expect(totals.reduce((sum, count) => sum + Number(count.text), 0)).toBe(4);
        expect(notPills(totals)).toEqual([]);
        expect(new Set(totals.map(count => count.background))).toEqual(new Set([plainColumn!.background]));
      }).toPass();
    });
  });
}

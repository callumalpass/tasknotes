import { test, expect } from '@playwright/test';
import { launchObsidian, closeObsidian, ObsidianApp } from '../obsidian';

/**
 * Issue #2782: in a wide Task List whose view shows scheduled and due dates, a task with
 * neither date still kept two empty date columns at the end of its row. The fixed-width gap
 * squeezed the task's other properties, so projects wrapped onto several lines. Empty date
 * columns are kept only on rows that show a date, where they keep the dates lined up (#2756).
 * The relationships widget at the bottom of a task note uses the same rows, and there the gap
 * squeezed the project's title down to a few letters.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2782
 */

let app: ObsidianApp;
const DIR = 'E2E 2782';
const BASE_PATH = `${DIR}/Spacing 2782.base`;
const TASKS: Array<[string, string]> = [
	['Undated task', ''],
	['Scheduled task', 'scheduled: 2026-12-06\n'],
];
let originalWrap: boolean | undefined;

test.beforeAll(async () => {
	app = await launchObsidian();
	await expect
		.poll(() => app.page.evaluate(() => !!(window as any).app.plugins.plugins.tasknotes?.cacheManager), {
			timeout: 15000,
		})
		.toBe(true);
	originalWrap = await app.page.evaluate(async ({ dir, basePath, tasks }) => {
		const w = window as any;
		const plugin = w.app.plugins.plugins.tasknotes;
		const before = plugin.settings.wrapTaskCardProperties;
		// The reporter's projects wrap instead of going behind +N.
		plugin.settings.wrapTaskCardProperties = true;
		await plugin.saveSettings();
		const existing = w.app.vault.getAbstractFileByPath(dir);
		if (existing) await w.app.vault.delete(existing, true);
		await w.app.vault.createFolder(dir);
		for (const [title, dates] of tasks) {
			await w.app.vault.create(
				`${dir}/${title}.md`,
				`---\ntitle: ${title}\nstatus: open\npriority: normal\n${dates}projects:\n  - "[[Hobbies and pastimes]]"\n  - "[[General household admin]]"\ntags:\n  - task\n---\n`
			);
		}
		await w.app.vault.create(
			`${dir}/Child 2782.md`,
			'---\ntitle: Child 2782\nstatus: open\npriority: normal\nprojects:\n  - "[[Personal admin and everything]]"\ntags:\n  - task\n---\nbody\n'
		);
		await w.app.vault.create(
			`${dir}/Personal admin and everything.md`,
			'---\ntitle: Personal admin and everything\nstatus: open\npriority: normal\ntags:\n  - task\n  - GTD/project\n---\n'
		);
		await w.app.vault.create(
			basePath,
			`filters:\n  and:\n    - file.folder == "${dir}"\n    - file.ext == "md"\n    - file.name.startsWith("Child") == false\n    - file.name.startsWith("Personal") == false\nviews:\n  - type: tasknotesTaskList\n    name: Spacing\n    order:\n      - file.name\n      - note.projects\n      - note.scheduled\n      - note.due\n    sort:\n      - property: file.name\n        direction: DESC\n`
		);
		return before;
	}, { dir: DIR, basePath: BASE_PATH, tasks: TASKS });
});

test.afterAll(async () => {
	if (app) {
		await app.page
			.evaluate(async ({ dir, originalWrap }) => {
				const w = window as any;
				const plugin = w.app.plugins.plugins.tasknotes;
				plugin.settings.wrapTaskCardProperties = originalWrap;
				await plugin.saveSettings();
				const folder = w.app.vault.getAbstractFileByPath(dir);
				if (folder) await w.app.vault.delete(folder, true);
			}, { dir: DIR, originalWrap })
			.catch(() => undefined);
		await closeObsidian(app);
	}
});

test('a task without dates keeps no empty date columns in a wide Task List', async () => {
	const { page } = app;
	await page.evaluate(async (basePath) => {
		const w = window as any;
		const leaf = w.app.workspace.getLeaf('tab');
		await leaf.openFile(w.app.vault.getAbstractFileByPath(basePath));
		w.app.workspace.setActiveLeaf(leaf, { focus: true });
	}, BASE_PATH);

	const list = page.locator('.workspace-leaf.mod-active .tn-tasknotesTaskList');
	for (const [title] of TASKS) {
		await expect(list.locator('.task-card__title-text', { hasText: title })).toBeVisible({ timeout: 10000 });
	}
	// The reporter's pane was about 930px wide.
	await list.evaluate((root) => {
		(root as HTMLElement).style.width = '930px';
	});
	await page.waitForTimeout(300);

	const layout = await list.evaluate((root) => {
		const read = (title: string) => {
			const card = [...root.querySelectorAll<HTMLElement>('.task-card')].find((c) =>
				c.querySelector('.task-card__title-text')?.textContent?.includes(title)
			)!;
			const line = card.querySelector<HTMLElement>('.task-card__metadata')!;
			const values = line.querySelector<HTMLElement>('.task-card__metadata-values')!;
			const projects = [...values.querySelectorAll<HTMLElement>('.task-card__project-link')];
			const lineRect = line.getBoundingClientRect();
			const valuesRect = values.getBoundingClientRect();
			const paddingEnd = parseFloat(getComputedStyle(line).paddingInlineEnd);
			const tops = new Set(projects.map((p) => Math.round(p.getBoundingClientRect().top)));
			return {
				gapAfterValues: Math.round(lineRect.right - paddingEnd - valuesRect.right),
				projectLines: tops.size,
				projectsShown: projects.filter((p) => !p.hidden).length,
				scheduledLeft: Math.round(
					card.querySelector('.task-card__date-slot--scheduled')?.getBoundingClientRect().left ?? -1
				),
			};
		};
		return {
			width: Math.round(root.getBoundingClientRect().width),
			undated: read('Undated task'),
			scheduled: read('Scheduled task'),
		};
	});

	expect(layout.width).toBeGreaterThan(700);
	// Both projects show, on one line, and nothing is reserved after them.
	expect(layout.undated.projectsShown).toBe(2);
	expect(layout.undated.projectLines).toBe(1);
	expect(layout.undated.gapAfterValues).toBeLessThanOrEqual(2);
	// A dated row still keeps the due column after its scheduled date (#2756).
	expect(layout.scheduled.scheduledLeft).toBeGreaterThan(0);
	expect(layout.scheduled.gapAfterValues).toBeGreaterThan(50);
});

test('the relationships widget gives a task title its room', async () => {
	const { page } = app;
	await page.evaluate(async (dir) => {
		const w = window as any;
		const leaf = w.app.workspace.getLeaf('tab');
		await leaf.openFile(w.app.vault.getAbstractFileByPath(`${dir}/Child 2782.md`), {
			state: { mode: 'source', source: false },
		});
		w.app.workspace.setActiveLeaf(leaf, { focus: true });
	}, DIR);
	const widget = page.locator('.workspace-leaf.mod-active .tasknotes-relationships-widget');
	const title = widget.locator('.task-card__title-text', { hasText: 'Personal admin and everything' });
	await expect(title).toBeVisible({ timeout: 15000 });
	// Wide enough for the one-line Task List layout, as in the reporter's note.
	await widget.evaluate((el) => {
		(el as HTMLElement).style.width = '900px';
	});
	await page.waitForTimeout(300);
	const layout = await widget.evaluate((el) => {
		const card = el.querySelector<HTMLElement>('.task-card')!;
		const titleText = card.querySelector<HTMLElement>('.task-card__title-text')!;
		const range = document.createRange();
		range.selectNodeContents(titleText);
		const lineTops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
		return {
			width: Math.round(el.querySelector('.tn-tasknotesTaskList')!.getBoundingClientRect().width),
			titleLines: lineTops.size,
			dateSlots: card.querySelectorAll('.task-card__date-slot').length,
		};
	});
	expect(layout.width).toBeGreaterThan(640);
	// The title stays on one line instead of wrapping into a few letters per line.
	expect(layout.titleLines).toBe(1);
	expect(layout.dateSlots).toBe(0);
});

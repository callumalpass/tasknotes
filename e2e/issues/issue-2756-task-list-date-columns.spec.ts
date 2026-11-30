import { test, expect } from '@playwright/test';
import { launchObsidian, closeObsidian, ObsidianApp } from '../obsidian';

/**
 * Issue #2756: in a wide Task List showing scheduled and due dates, a task with only a
 * scheduled date showed it in the column other rows use for the due date, so the two dates
 * could only be told apart by the flag icon. Each date keeps its own column.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2756
 */

let app: ObsidianApp;
const DIR = 'E2E 2756';
const BASE_PATH = `${DIR}/Dates 2756.base`;
const TASKS: Array<[string, string]> = [
	['Both dates', 'scheduled: 2026-12-05\ndue: 2026-12-10\n'],
	['Scheduled only', 'scheduled: 2026-12-06\n'],
	['Due only', 'due: 2026-12-11\n'],
];

test.beforeAll(async () => {
	app = await launchObsidian();
	await expect
		.poll(() => app.page.evaluate(() => !!(window as any).app.plugins.plugins.tasknotes?.cacheManager), {
			timeout: 15000,
		})
		.toBe(true);
	await app.page.evaluate(async ({ dir, basePath, tasks }) => {
		const w = window as any;
		const existing = w.app.vault.getAbstractFileByPath(dir);
		if (existing) await w.app.vault.delete(existing, true);
		await w.app.vault.createFolder(dir);
		for (const [title, dates] of tasks) {
			await w.app.vault.create(
				`${dir}/${title}.md`,
				`---\ntitle: ${title}\nstatus: open\npriority: normal\n${dates}tags:\n  - task\n---\n`
			);
		}
		await w.app.vault.create(
			basePath,
			`filters:\n  and:\n    - file.folder == "${dir}"\nviews:\n  - type: tasknotesTaskList\n    name: Dates\n    order:\n      - file.name\n      - note.scheduled\n      - note.due\n    sort:\n      - property: file.name\n        direction: ASC\n`
		);
	}, { dir: DIR, basePath: BASE_PATH, tasks: TASKS });
});

test.afterAll(async () => {
	if (app) {
		await app.page
			.evaluate(async (dir) => {
				const w = window as any;
				const folder = w.app.vault.getAbstractFileByPath(dir);
				if (folder) await w.app.vault.delete(folder, true);
			}, DIR)
			.catch(() => undefined);
		await closeObsidian(app);
	}
});

test('each date keeps its own column in a wide Task List', async () => {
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

	const positions = await list.evaluate((root) => {
		const read = (title: string, field: 'scheduled' | 'due') => {
			const card = [...root.querySelectorAll<HTMLElement>('.task-card')].find((c) =>
				c.querySelector('.task-card__title-text')?.textContent?.includes(title)
			);
			const slot = card?.querySelector<HTMLElement>(`.task-card__date-slot--${field}`);
			if (!slot || !slot.querySelector('.task-card__metadata-date')) return null;
			const rect = slot.getBoundingClientRect();
			return { left: Math.round(rect.left), right: Math.round(rect.right) };
		};
		return {
			width: Math.round(root.getBoundingClientRect().width),
			bothScheduled: read('Both dates', 'scheduled'),
			bothDue: read('Both dates', 'due'),
			scheduledOnly: read('Scheduled only', 'scheduled'),
			dueOnly: read('Due only', 'due'),
		};
	});

	// The dates sit in columns only in the wide layout.
	expect(positions.width).toBeGreaterThan(700);
	expect(positions.bothScheduled).not.toBeNull();
	expect(positions.bothDue).not.toBeNull();
	expect(positions.bothScheduled!.right).toBeLessThanOrEqual(positions.bothDue!.left);
	expect(Math.abs(positions.scheduledOnly!.left - positions.bothScheduled!.left)).toBeLessThanOrEqual(1);
	expect(Math.abs(positions.dueOnly!.left - positions.bothDue!.left)).toBeLessThanOrEqual(1);
});

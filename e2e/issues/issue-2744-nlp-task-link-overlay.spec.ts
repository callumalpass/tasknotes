import { test, expect } from '@playwright/test';
import { launchObsidian, closeObsidian, ObsidianApp, runCommand } from '../obsidian';

/**
 * Issue #2744: with the task link overlay on, picking a `+` project whose note is
 * itself a task in the Create task dialog drew the full inline task widget inside
 * the single-line natural language input, with its status circle below the line
 * and a wide gap after the name. The modal's single-line inputs keep task links
 * as plain links; notes still draw the widget.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2744
 */

let app: ObsidianApp;
const PROJECT_PATH = 'E2E 2744 project.md';
const NOTE_PATH = 'e2e-issue-2744-note.md';
let original: { nlp: boolean; overlay: boolean } | undefined;

test.beforeAll(async () => {
	app = await launchObsidian();
	await expect
		.poll(() => app.page.evaluate(() => !!(window as any).app.plugins.plugins.tasknotes?.cacheManager), {
			timeout: 15000,
		})
		.toBe(true);
	original = await app.page.evaluate(async ({ projectPath, notePath }) => {
		const w = window as any;
		const plugin = w.app.plugins.plugins.tasknotes;
		const before = {
			nlp: plugin.settings.enableNaturalLanguageInput,
			overlay: plugin.settings.enableTaskLinkOverlay,
		};
		plugin.settings.enableNaturalLanguageInput = true;
		plugin.settings.enableTaskLinkOverlay = true;
		await plugin.saveSettings();
		for (const path of [projectPath, notePath]) {
			const existing = w.app.vault.getAbstractFileByPath(path);
			if (existing) await w.app.vault.delete(existing);
		}
		await w.app.vault.create(
			projectPath,
			'---\ntitle: E2E 2744 project\nstatus: open\npriority: normal\ntags:\n  - task\n  - project\n---\n'
		);
		await w.app.vault.create(notePath, 'Meeting about [[E2E 2744 project]] tomorrow\n\nend\n');
		return before;
	}, { projectPath: PROJECT_PATH, notePath: NOTE_PATH });
	await expect
		.poll(
			() =>
				app.page.evaluate(
					(path) => !!(window as any).app.plugins.plugins.tasknotes.cacheManager.getCachedTaskInfoSync(path),
					PROJECT_PATH
				),
			{ timeout: 10000 }
		)
		.toBe(true);
});

test.afterAll(async () => {
	if (app) {
		await app.page
			.evaluate(async ({ projectPath, notePath, original }) => {
				const w = window as any;
				const plugin = w.app.plugins.plugins.tasknotes;
				if (original) {
					plugin.settings.enableNaturalLanguageInput = original.nlp;
					plugin.settings.enableTaskLinkOverlay = original.overlay;
					await plugin.saveSettings();
				}
				for (const path of [projectPath, notePath]) {
					const file = w.app.vault.getAbstractFileByPath(path);
					if (file) await w.app.vault.delete(file);
				}
			}, { projectPath: PROJECT_PATH, notePath: NOTE_PATH, original })
			.catch(() => undefined);
		await closeObsidian(app);
	}
});

test('a task project link stays a plain link in the Create task input', async () => {
	const { page } = app;
	// A Live Preview note behind the dialog is what let the overlay resolve the link.
	await page.evaluate(async (notePath) => {
		const w = window as any;
		const leaf = w.app.workspace.getLeaf(false);
		await leaf.openFile(w.app.vault.getAbstractFileByPath(notePath), {
			state: { mode: 'source', source: false },
		});
		w.app.workspace.setActiveLeaf(leaf, { focus: true });
		leaf.view.editor.setCursor({ line: 2, ch: 3 });
	}, NOTE_PATH);
	// Control: the note itself still draws the task widget.
	await expect(
		page.locator('.workspace-leaf.mod-active .cm-content .tasknotes-inline-widget')
	).toHaveCount(1, { timeout: 5000 });

	await runCommand(page, 'TaskNotes: Create new task');
	const modal = page.locator('.modal-container .modal').last();
	const nlpInput = modal.locator('.nlp-editor .cm-content');
	await expect(nlpInput).toBeVisible({ timeout: 5000 });
	await nlpInput.click();
	await page.keyboard.insertText('Some task +[[E2E 2744 project]] tomorrow');

	await expect(nlpInput).toContainText('E2E 2744 project');
	// Give the overlay time to decorate before checking that it did not.
	await page.waitForTimeout(500);
	await expect(modal.locator('.tasknotes-inline-widget')).toHaveCount(0);
	const lines = await nlpInput.locator('.cm-line').count();
	expect(lines).toBe(1);
	await page.keyboard.press('Escape');
});

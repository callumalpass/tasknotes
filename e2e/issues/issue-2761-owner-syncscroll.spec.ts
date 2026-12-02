import { test, expect, type Page } from "@playwright/test";
import { launchObsidian, closeObsidian, type ObsidianApp } from "../obsidian";

/**
 * Issue #2761: On Obsidian 1.15.x, ScrollableMarkdownEditor.handleScroll() calls
 * `this.owner.syncScroll()` instead of `this.owner.onMarkdownScroll()`. Because
 * EmbeddableMarkdownEditor's minimal owner did not define `syncScroll`, scrolling
 * any embedded modal editor threw `TypeError: this.owner.syncScroll is not a function`.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2761
 */

let instance: ObsidianApp;
let page: Page;
const run = `Issue2761-${Date.now()}`;
const projectPath = `${run}/AlphaProject.md`;
const taskPath = `${run}/SeedTask.md`;
let originalSettings:
	| { enableNaturalLanguageInput: boolean; nlpEnterToSubmit: boolean }
	| undefined;

const modal = () => page.locator(".modal.mod-tasknotes");
const nlpEditor = () => modal().locator(".tn-task-modal__markdown-editor--nlp");
const titleEditor = () => modal().locator(".tn-task-modal__markdown-editor--title");
const detailsEditor = () => modal().locator(".tn-task-modal__markdown-editor--details");

async function closeModal(): Promise<void> {
	for (let i = 0; i < 4 && (await page.locator(".modal-container").count()) > 0; i++) {
		const discard = page.getByRole("button", { name: "Discard changes", exact: true });
		if (await discard.isVisible().catch(() => false)) {
			await discard.click();
			continue;
		}
		const cancel = page.locator(".modal-container").last().getByRole("button", { name: "Cancel", exact: true });
		if (await cancel.isVisible().catch(() => false)) {
			await cancel.click();
			continue;
		}
		await page.keyboard.press("Escape");
		await page.waitForTimeout(100);
	}
	await expect(page.locator(".modal-container")).toHaveCount(0);
}

test.beforeAll(async () => {
	instance = await launchObsidian();
	page = instance.page;
	originalSettings = await page.evaluate(async ({ run, projectPath, taskPath }) => {
		const app = (window as any).app;
		const plugin = app.plugins.plugins.tasknotes;
		const before = {
			enableNaturalLanguageInput: plugin.settings.enableNaturalLanguageInput,
			nlpEnterToSubmit: plugin.settings.nlpEnterToSubmit,
		};
		plugin.settings.enableNaturalLanguageInput = true;
		plugin.settings.nlpEnterToSubmit = false;
		await plugin.saveSettings();
		await app.vault.createFolder(run);
		await app.vault.create(projectPath, "# AlphaProject\n");
		await app.vault.create(
			taskPath,
			`---\ntags: [task]\ntitle: Seed task\nstatus: ${plugin.settings.defaultTaskStatus}\npriority: ${plugin.settings.defaultTaskPriority}\ncontexts:\n  - work\nprojects:\n  - "[[AlphaProject]]"\ntimeEntries:\n  - startTime: "2026-01-01T10:00:00.000Z"\n    endTime: "2026-01-01T10:30:00.000Z"\n    description: "Initial work"\n---\n\nDetails body\n`
		);
		return before;
	}, { run, projectPath, taskPath });

	await expect
		.poll(() =>
			page.evaluate(
				async (path) => Boolean(await (window as any).app.plugins.plugins.tasknotes.cacheManager.getTaskInfo(path)),
				taskPath
			)
		)
		.toBe(true);
});

test.afterEach(async () => {
	await closeModal();
});

test.afterAll(async () => {
	try {
		if (page) {
			await page.evaluate(async ({ run, originalSettings }) => {
				const app = (window as any).app;
				const plugin = app.plugins.plugins.tasknotes;
				if (originalSettings) {
					plugin.settings.enableNaturalLanguageInput = originalSettings.enableNaturalLanguageInput;
					plugin.settings.nlpEnterToSubmit = originalSettings.nlpEnterToSubmit;
					await plugin.saveSettings();
				}
				const folder = app.vault.getAbstractFileByPath(run);
				if (folder) await app.vault.delete(folder, true);
			}, { run, originalSettings });
		}
	} finally {
		if (instance) await closeObsidian(instance);
	}
});

test("NLP editor typing, scrolling, and +, @, * suggesters throw no errors", async () => {
	const pageErrors: Error[] = [];
	const onError = (err: Error) => pageErrors.push(err);
	page.on("pageerror", onError);
	try {
		await page.evaluate(() => (window as any).app.plugins.plugins.tasknotes.openTaskCreationModal());
		const content = nlpEditor().locator(".cm-content");
		const scroller = nlpEditor().locator(".cm-scroller");
		await expect(content).toBeVisible();
		await content.click();

		// Type multiple lines to force the scroller to scroll as well as dispatch scroll directly
		await page.keyboard.type("Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6 ", { delay: 10 });
		await scroller.evaluate((el) => {
			el.scrollTop = Math.max(10, el.scrollHeight);
			el.dispatchEvent(new Event("scroll"));
		});
		await page.waitForTimeout(100);

		// Verify + project suggester opens and can be accepted
		await page.keyboard.type("+Alpha", { delay: 30 });
		await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
		await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("AlphaProject");
		await page.waitForTimeout(100);
		await page.keyboard.press("Enter");
		await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);

		// Verify @ context suggester opens and can be accepted
		await page.keyboard.type(" @wo", { delay: 30 });
		await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
		await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("work");
		await page.waitForTimeout(100);
		await page.keyboard.press("Enter");
		await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);

		// Verify * status suggester opens and can be accepted
		await page.keyboard.type(" *op", { delay: 30 });
		await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
		await page.waitForTimeout(100);
		await page.keyboard.press("Enter");
		await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);

		expect(pageErrors.map((e) => e.message)).toEqual([]);
	} finally {
		page.off("pageerror", onError);
	}
});

test("title, details, and time-entry embedded editors scroll without owner errors", async () => {
	const pageErrors: Error[] = [];
	const onError = (err: Error) => pageErrors.push(err);
	page.on("pageerror", onError);
	try {
		// Open Edit Task modal (has both title and details EmbeddableMarkdownEditor instances)
		await page.evaluate(async (path) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const task = await plugin.cacheManager.getTaskInfo(path);
			await plugin.openTaskEditModal(task);
		}, taskPath);

		await expect(titleEditor().locator(".cm-content")).toBeVisible();
		await expect(detailsEditor().locator(".cm-content")).toBeVisible();

		await titleEditor().locator(".cm-scroller").evaluate((el) => {
			el.dispatchEvent(new Event("scroll"));
		});
		await detailsEditor().locator(".cm-content").click();
		await page.keyboard.type("\n".repeat(12) + "bottom line");
		await detailsEditor().locator(".cm-scroller").evaluate((el) => {
			el.scrollTop = el.scrollHeight;
			el.dispatchEvent(new Event("scroll"));
		});
		await page.waitForTimeout(100);
		await closeModal();

		// Open TimeEntryEditorModal and hydrate its description EmbeddableMarkdownEditor
		await page.evaluate(async (path) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const task = await plugin.cacheManager.getTaskInfo(path);
			plugin.openTimeEntryEditor(task);
		}, taskPath);

		const timeEntryTextarea = page.locator(".time-entry-editor-modal textarea").first();
		await expect(timeEntryTextarea).toBeVisible();
		await timeEntryTextarea.focus();
		const descScroller = page.locator(".time-entry-editor-modal__description-editor .cm-scroller").first();
		await expect(descScroller).toBeVisible();
		await descScroller.evaluate((el) => {
			el.dispatchEvent(new Event("scroll"));
		});
		await page.waitForTimeout(100);

		expect(pageErrors.map((e) => e.message)).toEqual([]);
	} finally {
		page.off("pageerror", onError);
	}
});

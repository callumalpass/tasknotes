import { test, expect, type Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { launchObsidian, closeObsidian, type ObsidianApp } from "../obsidian";

/**
 * Issue #2785: Plugins that register a global CodeMirror `tooltips({ position, tooltipSpace })`
 * extension scoped to `view.dom.getBoundingClientRect()` (such as LanguageTool Integration)
 * caused CodeMirror to hide TaskNotes' Create Task NLP autocomplete popups (`+`, `@`, `*`)
 * off-screen at `top: -10000px` because the compact single-line NLP input is shorter than
 * `defaultLineHeight` below the cursor.
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2785
 */

let instance: ObsidianApp;
let page: Page;
const run = `Issue2785-${Date.now()}`;
const projectPath = `${run}/Elternzug.md`;
const taskPath = `${run}/SeedTask.md`;
const pluginId = "e2e-issue-2785-tooltip-space";
const pluginDir = path.resolve(__dirname, "../../tasknotes-e2e-vault/.obsidian/plugins", pluginId);
let originalSettings:
	| { enableNaturalLanguageInput: boolean; nlpEnterToSubmit: boolean }
	| undefined;

const modal = () => page.locator(".modal.mod-tasknotes");
const nlpContent = () => modal().locator(".tn-task-modal__markdown-editor--nlp .cm-content");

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

async function expectAutocompleteOnScreen(expectedText: string): Promise<void> {
	const tooltip = page.locator(".cm-tooltip-autocomplete");
	await expect(tooltip).toBeVisible();
	await expect(tooltip).toContainText(expectedText);

	await expect
		.poll(() =>
			page.evaluate(() => {
				const el = document.querySelector(".cm-tooltip-autocomplete") as HTMLElement | null;
				if (!el) return null;
				const rect = el.getBoundingClientRect();
				const hit = document.elementFromPoint(
					rect.left + Math.min(10, rect.width / 2),
					rect.top + Math.min(10, rect.height / 2)
				);
				return {
					onScreen:
						rect.width > 0 &&
						rect.height > 0 &&
						rect.top >= 0 &&
						rect.bottom <= window.innerHeight,
					notOffscreenTop: el.style.top !== "-10000px",
					hitIsTooltip: Boolean(hit && el.contains(hit)),
				};
			})
		)
		.toEqual({ onScreen: true, notOffscreenTop: true, hitIsTooltip: true });
}

test.beforeAll(async () => {
	fs.mkdirSync(pluginDir, { recursive: true });
	fs.writeFileSync(
		path.join(pluginDir, "manifest.json"),
		JSON.stringify({
			id: pluginId,
			name: "E2E Issue 2785 Tooltip Space Conflict",
			version: "1.0.0",
			minAppVersion: "1.0.0",
		})
	);
	fs.writeFileSync(
		path.join(pluginDir, "main.js"),
		`const { Plugin } = require("obsidian");
const { tooltips } = require("@codemirror/view");
module.exports = class extends Plugin {
  onload() {
    this.registerEditorExtension(tooltips({
      position: "absolute",
      tooltipSpace: (view) => {
        const rect = view.dom.getBoundingClientRect();
        return { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right };
      }
    }));
  }
};`
	);

	instance = await launchObsidian();
	page = instance.page;
	originalSettings = await page.evaluate(
		async ({ run, projectPath, taskPath, pluginId }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins.tasknotes;
			await app.plugins.loadManifests();
			await app.plugins.enablePlugin(pluginId);

			const before = {
				enableNaturalLanguageInput: plugin.settings.enableNaturalLanguageInput,
				nlpEnterToSubmit: plugin.settings.nlpEnterToSubmit,
			};
			plugin.settings.enableNaturalLanguageInput = true;
			plugin.settings.nlpEnterToSubmit = false;
			await plugin.saveSettings();

			await app.vault.createFolder(run);
			await app.vault.create(projectPath, "# Elternzug\n");
			await app.vault.create(
				taskPath,
				`---\ntags: [task]\ntitle: Seed task\nstatus: ${plugin.settings.defaultTaskStatus}\npriority: ${plugin.settings.defaultTaskPriority}\ncontexts:\n  - work\n---\n`
			);
			return before;
		},
		{ run, projectPath, taskPath, pluginId }
	);

	await expect
		.poll(() =>
			page.evaluate(
				async (path) =>
					Boolean(
						await (window as any).app.plugins.plugins.tasknotes.cacheManager.getTaskInfo(
							path
						)
					),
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
			await page
				.evaluate(
					async ({ run, originalSettings, pluginId }) => {
						const app = (window as any).app;
						const plugin = app.plugins.plugins.tasknotes;
						await app.plugins.disablePlugin(pluginId).catch(() => {});
						if (originalSettings) {
							plugin.settings.enableNaturalLanguageInput =
								originalSettings.enableNaturalLanguageInput;
							plugin.settings.nlpEnterToSubmit = originalSettings.nlpEnterToSubmit;
							await plugin.saveSettings();
						}
						const folder = app.vault.getAbstractFileByPath(run);
						if (folder) await app.vault.delete(folder, true);
					},
					{ run, originalSettings, pluginId }
				)
				.catch(() => {});
		}
	} finally {
		if (instance) await closeObsidian(instance);
		fs.rmSync(pluginDir, { recursive: true, force: true });
	}
});

test("NLP +, @, and * autocomplete popups render on-screen even when another plugin overrides tooltipSpace", async () => {
	const pageErrors: Error[] = [];
	const onError = (err: Error) => pageErrors.push(err);
	page.on("pageerror", onError);

	try {
		await page.evaluate(() =>
			(window as any).app.plugins.plugins.tasknotes.openTaskCreationModal()
		);
		await expect(nlpContent()).toBeVisible();
		await nlpContent().click();

		const activeValue = () =>
			page.evaluate(() => (window as any).app.workspace.activeEditor?.editor?.getValue?.() ?? "");

		// + project trigger
		await page.keyboard.type("test +Elter", { delay: 30 });
		await expectAutocompleteOnScreen("Elternzug");
		await page.waitForTimeout(100);
		await page.keyboard.press("Enter");
		await expect.poll(activeValue).toMatch(/\+\[\[[^\]]*Elternzug\]\]/);

		// @ context trigger
		await page.keyboard.type("@wo", { delay: 30 });
		await expectAutocompleteOnScreen("work");
		await page.waitForTimeout(100);
		await page.keyboard.press("Enter");
		await expect.poll(activeValue).toContain("@work");

		// * status trigger (even when autoPairMarkdown inserts **)
		await page.keyboard.type("*op", { delay: 30 });
		await expectAutocompleteOnScreen("Open");
		await page.waitForTimeout(100);
		await page.keyboard.press("Enter");
		await expect.poll(activeValue).toContain("*open");
		await expect.poll(activeValue).not.toContain("*open*");

		expect(pageErrors.map((e) => e.message)).toEqual([]);
	} finally {
		page.off("pageerror", onError);
	}
});

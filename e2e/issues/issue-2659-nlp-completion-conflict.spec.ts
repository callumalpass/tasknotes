import { expect, test } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { closeObsidian, launchObsidian, type ObsidianApp } from "../obsidian";

const pluginId = "e2e-issue-2659-completion-override";
const vaultDir = resolve(process.env.TASKNOTES_E2E_VAULT_DIR ?? "tasknotes-e2e-vault");
const pluginDir = resolve(vaultDir, ".obsidian/plugins", pluginId);

test("keeps compact task capture and its suggestions when a plugin overrides autocomplete", async () => {
	let instance: ObsidianApp | undefined;
	const title = `Issue 2659 ${Date.now()}`;
	const registrationErrors: string[] = [];
	mkdirSync(pluginDir, { recursive: true });
	try {
		writeFileSync(
			resolve(pluginDir, "manifest.json"),
			JSON.stringify({
				id: pluginId,
				name: "E2E completion override",
				version: "1.0.0",
				minAppVersion: "1.0.0",
			})
		);
		writeFileSync(
			resolve(pluginDir, "main.js"),
			`const { Plugin } = require("obsidian");
const { autocompletion } = require("@codemirror/autocomplete");
const { EditorView } = require("@codemirror/view");
module.exports = class extends Plugin {
  onload() {
    this.registerEditorExtension([
      autocompletion({ override: [() => null] }),
      EditorView.contentAttributes.of({ "data-issue-2659": "registered" })
    ]);
  }
};`
		);

		instance = await launchObsidian();
		const { page } = instance;
		page.on("console", (message) => {
			if (message.text().includes("Failed to create NLP markdown editor")) {
				registrationErrors.push(message.text());
			}
		});
		await page.evaluate(async (id) => {
			const app = (window as any).app;
			await app.plugins.loadManifests();
			await app.plugins.enablePlugin(id);
			const note = app.vault.getAbstractFileByPath("Welcome.md");
			await app.workspace.getLeaf(false).openFile(note, { state: { mode: "source" } });
		}, pluginId);
		// A regular note receives the fixture plugin's registered extension.
		await expect(
			page.locator('.workspace-leaf.mod-active [data-issue-2659="registered"]')
		).toBeVisible();

		const tomorrow = await page.evaluate(() => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins.tasknotes;
			plugin.settings.enableNaturalLanguageInput = true;
			plugin.settings.userFields = [
				...plugin.settings.userFields,
				{ id: "shopping", key: "shopping", displayName: "Shopping", type: "text" },
			];
			plugin.settings.nlpTriggers = {
				...plugin.settings.nlpTriggers,
				triggers: [
					...plugin.settings.nlpTriggers.triggers,
					{ propertyId: "shopping", trigger: "$:", enabled: true },
				],
			};
			app.commands.executeCommandById("tasknotes:create-new-task");
			const date = new Date();
			date.setDate(date.getDate() + 1);
			return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
				.map((part) => String(part).padStart(2, "0"))
				.join("-");
		});

		const modal = page.locator(".modal.mod-tasknotes");
		await expect(modal).toBeVisible();
		expect(registrationErrors).toEqual([]);
		const input = modal.locator(".tn-task-modal__markdown-editor--nlp .cm-content");
		await expect(input).toBeVisible();
		await expect(modal.locator("..")).not.toHaveClass(/\bexpanded\b/);
		await input.click();
		await page.keyboard.insertText(`${title} due tomorrow $:groceries *op`);
		await page.getByRole("option", { name: "Open", exact: true }).click();
		await expect(input).toContainText("*open");
		await page.getByRole("button", { name: "Create task", exact: true }).click();
		await expect(modal).toHaveCount(0);
		await expect
			.poll(() =>
				page.evaluate((name) => {
					const app = (window as any).app;
					const note = app.vault
						.getMarkdownFiles()
						.find((file: { basename: string }) => file.basename === name);
					return note && app.metadataCache.getFileCache(note)?.frontmatter;
				}, title)
			)
			.toMatchObject({ due: tomorrow, shopping: "groceries" });
	} finally {
		try {
			if (instance) {
				try {
					await instance.page.evaluate(
						async ({ id, title }) => {
							const app = (window as any).app;
							await app.plugins.disablePlugin(id);
							const note = app.vault
								.getMarkdownFiles()
								.find((file: { basename: string }) => file.basename === title);
							if (note) await app.vault.delete(note, true);
						},
						{ id: pluginId, title }
					);
				} finally {
					await closeObsidian(instance);
				}
			}
		} finally {
			rmSync(pluginDir, { recursive: true, force: true });
		}
	}
});

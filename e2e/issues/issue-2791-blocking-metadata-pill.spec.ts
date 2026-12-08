import { expect, test } from "@playwright/test";
import { stringify } from "yaml";
import { closeObsidian, launchObsidian, type ObsidianApp } from "../obsidian";

let instance: ObsidianApp;
let originalSingleClickAction: string;
const folder = `Issue2791-${Date.now()}`;
const blockerPath = `${folder}/Task A.md`;
const dependentPath = `${folder}/Task B.md`;

test.beforeAll(async () => {
	instance = await launchObsidian();
	originalSingleClickAction = await instance.page.evaluate(
		async ({ folder, blockerPath, dependentPath }) => {
			const app = (window as any).app;
			const settings = app.plugins.plugins.tasknotes.settings;
			const original = settings.singleClickAction;
			settings.singleClickAction = "edit";
			app.workspace.leftSplit.collapse();
			app.workspace.rightSplit.collapse();
			await app.vault.createFolder(folder);
			await app.vault.create(blockerPath, "---\ntags: [task]\nstatus: open\n---\n");
			await app.vault.create(
				dependentPath,
				'---\ntags: [task]\nstatus: open\nblockedBy:\n  - uid: "[[Task A]]"\n    reltype: FINISHTOSTART\n---\n'
			);
			return original;
		},
		{ folder, blockerPath, dependentPath }
	);
});

test.afterAll(async () => {
	if (!instance) return;
	try {
		await instance.page.evaluate(
			async ({ folder, originalSingleClickAction }) => {
				const app = (window as any).app;
				app.plugins.plugins.tasknotes.settings.singleClickAction =
					originalSingleClickAction;
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			},
			{ folder, originalSingleClickAction }
		);
	} finally {
		await closeObsidian(instance);
	}
});

for (const [name, type] of [
	["Task List", "tasknotesTaskList"],
	["Kanban", "tasknotesKanban"],
]) {
	test(`${name}: the Blocking pill and git-branch badge toggle the same list`, async () => {
		const { page } = instance;
		const content = stringify({
			filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
			views: [
				{
					type,
					name,
					order: ["status", "file.name", "blocked", "blocking"],
					...(type === "tasknotesKanban" && {
						groupBy: { property: "status", direction: "ASC" },
						hideEmptyColumns: true,
					}),
				},
			],
		});
		await page.evaluate(
			async ({ path, content }) => {
				const app = (window as any).app;
				const file = await app.vault.create(path, content);
				await app.workspace.getLeaf(false).openFile(file);
			},
			{ path: `${folder}/${name}.base`, content }
		);

		const view = page.locator(".workspace-leaf.mod-active");
		const blocker = view.locator(`.task-card[data-task-path="${blockerPath}"]`);
		const dependent = view.locator(`.task-card[data-task-path="${dependentPath}"]`);
		const pill = blocker.locator(".task-card__metadata-pill--blocking");
		const badge = blocker.locator(".task-card__blocking-toggle");
		const list = blocker.locator(":scope > .task-card__blocking");
		const modal = page.locator(".modal-container");

		const blockedPill = dependent.locator(".task-card__metadata-pill--blocked");
		const blockedList = dependent.locator(":scope > .task-card__blocked-by");
		await blockedPill.click();
		await expect(blockedList.getByText("Task A", { exact: true })).toBeVisible();
		await blockedPill.click();
		await expect(blockedList).toHaveCount(0);

		await badge.click();
		await expect(list.getByText("Task B", { exact: true })).toBeVisible();
		await badge.click();
		await expect(list).toHaveCount(0);

		await pill.click();
		await expect(list.or(modal)).toBeVisible();
		await expect(modal, "clicking Blocking must not open the task editor").toHaveCount(0);
		await expect(list.getByText("Task B", { exact: true })).toBeVisible();
		await expect(pill).toHaveAttribute("aria-expanded", "true");
		await expect(badge).toHaveAttribute("aria-expanded", "true");
		await expect(badge).toHaveClass(/task-card__blocking-toggle--expanded/);

		await badge.click();
		await expect(list).toHaveCount(0);
		await expect(pill).toHaveAttribute("aria-expanded", "false");
		await expect(badge).toHaveAttribute("aria-expanded", "false");
		await expect(badge).not.toHaveClass(/task-card__blocking-toggle--expanded/);

		await pill.press("Enter");
		await expect(list.getByText("Task B", { exact: true })).toBeVisible();
		await expect(modal).toHaveCount(0);
	});
}

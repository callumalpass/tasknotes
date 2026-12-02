import { test, expect, type Page } from "@playwright/test";
import { launchObsidian, closeObsidian, setObsidianViewport, type ObsidianApp } from "../obsidian";

// #2766: The task modal's `.details-container .setting-item-control :is(input:not([type="checkbox"]), textarea)`
// rule overrode Obsidian's desktop `input[type="date"]` start padding with 8px, causing the native
// calendar picker indicator to overlap the date value.
let obsidian: ObsidianApp;
let page: Page;

const folder = `Issue2766-${Date.now()}`;
const taskPath = `${folder}/ThresholdTask.md`;

const customFields = [
	{ id: "fld_threshold", displayName: "Threshold", key: "threshold_date", type: "date" as const },
	{ id: "fld_effort", displayName: "Effort", key: "effort_score", type: "number" as const },
	{ id: "fld_owner", displayName: "Owner", key: "owner_name", type: "text" as const },
	{ id: "fld_areas", displayName: "Areas", key: "area_list", type: "list" as const },
	{ id: "fld_reviewed", displayName: "Reviewed", key: "is_reviewed", type: "boolean" as const },
];

type FieldMetrics = {
	type: string | null;
	paddingLeft: number;
	paddingRight: number;
	fontSize: number;
	hasToggle: boolean;
};

async function measureCustomFields(): Promise<Record<string, FieldMetrics>> {
	return page.evaluate(() => {
		const modals = document.querySelectorAll(".modal.mod-tasknotes");
		const modal = modals[modals.length - 1];
		if (!modal) return {};
		const rows = Array.from(modal.querySelectorAll(".details-container .setting-item"));
		const metrics: Record<string, FieldMetrics> = {};
		for (const row of rows) {
			const name = row.querySelector(".setting-item-name")?.textContent?.trim();
			if (!name || !["Threshold", "Effort", "Owner", "Areas", "Reviewed"].includes(name)) continue;
			const input = row.querySelector("input") as HTMLInputElement | null;
			const style = input ? getComputedStyle(input) : null;
			metrics[name] = {
				type: input?.type ?? null,
				paddingLeft: style ? parseFloat(style.paddingLeft) : 0,
				paddingRight: style ? parseFloat(style.paddingRight) : 0,
				fontSize: style ? parseFloat(style.fontSize) : 0,
				hasToggle: Boolean(row.querySelector(".checkbox-container")),
			};
		}
		return metrics;
	});
}

test.beforeAll(async () => {
	obsidian = await launchObsidian();
	page = obsidian.page;
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setObsidianViewport(page, { width: 1180, height: 800 });

	await page.evaluate(
		async ({ folder, taskPath, customFields }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins.tasknotes;
			(window as any).__issue2766Backup = {
				userFields: structuredClone(plugin.settings.userFields ?? []),
				modalFieldsConfig: structuredClone(plugin.settings.modalFieldsConfig),
			};

			plugin.settings.userFields = [...(plugin.settings.userFields ?? []), ...customFields];
			const existingFields = plugin.settings.modalFieldsConfig?.fields ?? [];
			const nextOrderBase = existingFields.length;
			for (const [index, field] of customFields.entries()) {
				if (!existingFields.some((entry: any) => entry.id === field.id)) {
					existingFields.push({
						id: field.id,
						fieldType: "user",
						group: "custom",
						displayName: field.displayName,
						visibleInCreation: true,
						visibleInEdit: true,
						order: nextOrderBase + index,
						enabled: true,
					});
				}
			}

			await app.vault.createFolder(folder);
			await app.vault.create(
				taskPath,
				[
					"---",
					"tags: [task]",
					"title: Issue 2766 custom date test",
					"status: open",
					"priority: normal",
					"due: 2026-12-20",
					"scheduled: 2026-12-10",
					"threshold_date: 2026-12-15",
					"effort_score: 42",
					"owner_name: Ada Lovelace",
					"area_list: [alpha, beta]",
					"is_reviewed: true",
					"---",
					"",
				].join("\n")
			);
		},
		{ folder, taskPath, customFields }
	);

	await expect
		.poll(() =>
			page.evaluate(
				async (path) =>
					Boolean(await (window as any).app.plugins.plugins.tasknotes.cacheManager.getTaskInfo(path)),
				taskPath
			)
		)
		.toBe(true);
});

test.afterEach(async () => {
	await page.evaluate(() => {
		const app = (window as any).app;
		document.body.classList.remove("mod-rtl", "is-ios", "is-android", "theme-dark");
		document.body.style.removeProperty("--font-text-size");
		for (const modal of [...(app.modalStack ?? [])].reverse()) modal.close();
	});
});

test.afterAll(async () => {
	try {
		if (page && !page.isClosed()) {
			await page.evaluate(async (folder) => {
				const app = (window as any).app;
				const plugin = app.plugins.plugins.tasknotes;
				const backup = (window as any).__issue2766Backup;
				if (backup) {
					plugin.settings.userFields = backup.userFields;
					plugin.settings.modalFieldsConfig = backup.modalFieldsConfig;
				}
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			}, folder);
		}
	} finally {
		if (obsidian) await closeObsidian(obsidian);
	}
});

test("custom date field clears its picker icon in Edit Task modal and scales in RTL / large font", async () => {
	await page.evaluate(async (path) => {
		const plugin = (window as any).app.plugins.plugins.tasknotes;
		const task = await plugin.cacheManager.getTaskInfo(path);
		await plugin.openTaskEditModal(task);
	}, taskPath);

	const modal = page.locator(".modal.mod-tasknotes").last();
	await expect(modal).toBeVisible();
	const dateInput = modal.locator('.details-container input[type="date"]').first();
	await expect(dateInput).toBeVisible();
	await expect(dateInput).toHaveValue("2026-12-15");

	// Scroll custom fields fully into view to verify all 5 types.
	await modal.locator(".details-container .setting-item").last().scrollIntoViewIfNeeded();
	const ltr = await measureCustomFields();
	// 8px leading inset + ~1.25em native icon + 4px gap.
	expect(ltr.Threshold.paddingLeft).toBeGreaterThanOrEqual(ltr.Threshold.fontSize * 1.25 + 11);
	expect(ltr.Threshold.paddingRight).toBe(8);
	expect(ltr.Effort.paddingLeft).toBe(8);
	expect(ltr.Owner.paddingLeft).toBe(8);
	expect(ltr.Areas.paddingLeft).toBe(8);
	expect(ltr.Reviewed.hasToggle).toBe(true);

	// Larger font size: start padding scales with the larger calendar indicator.
	await page.evaluate(() => {
		document.body.style.setProperty("--font-text-size", "22px");
	});
	const large = await measureCustomFields();
	expect(large.Threshold.paddingLeft).toBeGreaterThan(ltr.Threshold.paddingLeft);
	expect(large.Threshold.paddingLeft).toBeGreaterThanOrEqual(large.Threshold.fontSize * 1.25 + 11);

	// RTL: indicator moves to the right edge and padding-inline-start follows it.
	await page.evaluate(() => {
		document.body.style.removeProperty("--font-text-size");
		document.body.classList.add("mod-rtl");
	});
	const rtl = await measureCustomFields();
	expect(rtl.Threshold.paddingRight).toBeGreaterThanOrEqual(rtl.Threshold.fontSize * 1.25 + 11);
	expect(rtl.Threshold.paddingLeft).toBe(8);

	// Mobile (iOS/Android): no desktop picker indicator, so date input keeps normal 8px start padding.
	await page.evaluate(() => {
		document.body.classList.remove("mod-rtl");
		document.body.classList.add("is-ios");
	});
	const mobile = await measureCustomFields();
	expect(mobile.Threshold.paddingLeft).toBe(8);
	expect(mobile.Threshold.paddingRight).toBe(8);
});

test("custom date field clears its picker icon in Create Task modal", async () => {
	await page.evaluate(() => {
		const plugin = (window as any).app.plugins.plugins.tasknotes;
		plugin.openTaskCreationModal();
	});

	const modal = page.locator(".modal.mod-tasknotes").last();
	await expect(modal).toBeVisible();
	const toggle = modal.locator(".tn-task-modal__details-toggle");
	if ((await toggle.getAttribute("aria-expanded")) !== "true") {
		await toggle.click();
	}

	const dateInput = modal.locator('.details-container input[type="date"]').first();
	await expect(dateInput).toBeVisible();
	await dateInput.fill("2026-12-15");
	await expect(dateInput).toHaveValue("2026-12-15");

	const metrics = await measureCustomFields();
	expect(metrics.Threshold.paddingLeft).toBeGreaterThanOrEqual(metrics.Threshold.fontSize * 1.25 + 11);
	expect(metrics.Threshold.paddingRight).toBe(8);
	expect(metrics.Effort.paddingLeft).toBe(8);
	expect(metrics.Owner.paddingLeft).toBe(8);
	expect(metrics.Areas.paddingLeft).toBe(8);
	expect(metrics.Reviewed.hasToggle).toBe(true);
});

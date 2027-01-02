import { expect, test } from "@playwright/test";
import { closeObsidian, launchObsidian } from "../obsidian";

test("metadata suggestions open on focus or click only when there are matches", async () => {
	const obsidian = await launchObsidian();
	const { page } = obsidian;
	try {
		const context = "tn2895-context";
		const tag = "tn2895-tag";
		const noMatch = "tn2895-no-matching-value";
		await page.evaluate(async ({ context, tag }) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			await plugin.i18n.setLocale("en");
			await plugin.taskService.createTask({
				title: `Metadata suggestions fixture ${Date.now()}`,
				contexts: [context],
				tags: [tag],
			});
		}, { context, tag });

		await page.locator(".workspace-ribbon .clickable-icon").filter({
			has: page.locator("svg.tasknotes-simple"),
		}).click();
		const modal = page.locator(".modal.mod-tasknotes");
		await modal.getByRole("button", { name: "More fields", exact: true }).click();
		const contexts = modal.getByPlaceholder("Add contexts");
		const tags = modal.getByPlaceholder("Add tags");
		const popup = page.locator(".suggestion-container");
		const option = (value: string) => popup.getByText(value, { exact: true });

		await tags.fill(tag);
		await expect(option(tag)).toBeVisible();
		await contexts.fill(context);
		await expect(option(context)).toBeVisible();
		await contexts.fill(noMatch);
		await expect(popup).toHaveCount(0);
		await contexts.click();
		await expect(popup).toHaveCount(0);
		await page.keyboard.press("Tab");
		await expect(tags).toBeFocused();
		await expect(option(tag)).toBeVisible();
		await page.keyboard.press("Shift+Tab");
		await expect(contexts).toBeFocused();
		await expect(popup).toHaveCount(0);

		await contexts.fill(context);
		await expect(option(context)).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(contexts).toHaveValue(`${context}, `);

		await page.keyboard.press("Tab");
		await expect(tags).toBeFocused();
		await tags.fill(noMatch);
		await expect(popup).toHaveCount(0);
		await tags.click();
		await expect(popup).toHaveCount(0);
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		await expect(tags).toBeFocused();
		await expect(popup).toHaveCount(0);

		await tags.fill(tag);
		await expect(option(tag)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(popup).toHaveCount(0);
		await expect(tags).toBeFocused();
		await tags.click();
		await expect(option(tag)).toBeVisible();
		await option(tag).click();
		await expect(tags).toHaveValue(`${tag}, `);
	} finally {
		await closeObsidian(obsidian);
	}
});

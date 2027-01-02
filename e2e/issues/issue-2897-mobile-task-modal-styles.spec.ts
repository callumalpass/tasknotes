import { expect, test, type Locator, type Page } from "@playwright/test";
import { closeObsidian, launchObsidian, setObsidianViewport, type ObsidianApp } from "../obsidian";

let instance: ObsidianApp;
const modal = (page: Page) => page.locator(".modal.mod-tasknotes").last();

test.beforeAll(async () => {
	instance = await launchObsidian();
	await instance.page.evaluate(() => {
		const plugin = (window as any).app.plugins.plugins.tasknotes;
		plugin.settings.enableNaturalLanguageInput = false;
		plugin.settings.openTaskAfterCreation = "none";
		plugin.i18n.setLocale("en");
	});
});

test.afterAll(async () => {
	if (instance) await closeObsidian(instance);
});

async function openEdit(page: Page, title: string, fields: Record<string, unknown> = {}): Promise<void> {
	await page.evaluate(async ({ title, fields }) => {
		const plugin = (window as any).app.plugins.plugins.tasknotes;
		const { taskInfo } = await plugin.taskService.createTask({ title, ...fields });
		await plugin.openTaskEditModal(taskInfo);
	}, { title, fields });
	await expect(modal(page).locator(".title-input")).toHaveText(title);
}

async function buttonColors(button: Locator) {
	return button.evaluate(element => {
		const style = getComputedStyle(element);
		const swatch = element.createSpan();
		swatch.style.backgroundColor = "var(--interactive-accent)";
		swatch.style.color = "var(--text-on-accent)";
		const accent = getComputedStyle(swatch);
		const result = {
			actual: [style.backgroundColor, style.color],
			expected: [accent.backgroundColor, accent.color],
		};
		swatch.remove();
		return result;
	});
}

test("Create and Save keep their accent when the theme styles native primary buttons", async () => {
	const page = instance.page;
	// Model a community theme's primary-button override without downloading a theme in CI.
	const theme = await page.addStyleTag({ content: `
		button.mod-cta:not(.clickable-icon) { background-color: rgb(128, 128, 128); }
	` });
	try {
		await page.evaluate(() => (window as any).app.plugins.plugins.tasknotes.openTaskCreationModal());
		await modal(page).locator(".title-input").fill("Theme regression create");
		const create = modal(page).getByRole("button", { name: /^Create task/ });
		await expect(create).toBeEnabled();
		const createColors = await buttonColors(create);
		expect.soft(createColors.actual, "Create button colors").toEqual(createColors.expected);
		await create.click();
		await expect(modal(page)).toHaveCount(0);
		await page.mouse.move(0, 0);

		await openEdit(page, `Theme regression edit ${Date.now()}`);
		await modal(page).locator(".title-input").fill("Theme regression updated");
		const save = modal(page).getByRole("button", { name: /^Save/ });
		await expect(save).toBeEnabled();
		const saveColors = await buttonColors(save);
		expect(saveColors.actual, "Save button colors").toEqual(saveColors.expected);
		await save.click();
		await expect(modal(page)).toHaveCount(0);
	} finally {
		await theme.evaluate(element => element.remove());
	}
});

test("scrolling property pills stay hidden across the phone's More fields gutter", async () => {
	const page = instance.page;
	const viewport = { width: 393, height: 852 };
	await setObsidianViewport(page, viewport);
	// Exercise the responsive CSS in native desktop Obsidian at phone width.
	await page.evaluate(() => document.body.classList.add("is-mobile", "is-phone"));
	try {
		await openEdit(page, `Scrollable properties ${Date.now()}`, {
			due: "2027-01-05T16:45",
			scheduled: "2027-01-04T08:00",
			priority: "high",
			contexts: ["Long mobile context"],
			tags: ["task", "example"],
			timeEstimate: 135,
		});
		const bar = modal(page).locator(".tn-task-modal__action-bar");
		const toggle = bar.getByRole("button", { name: "More fields" });
		if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
		const clip = await bar.evaluate(bar => {
			const toggle = bar.querySelector(".tn-task-modal__details-toggle")!;
			const pills = Array.from(bar.querySelectorAll(".tn-chip--property[data-type]"));
			const edge = Math.floor(bar.getBoundingClientRect().right);
			const maxScroll = bar.scrollWidth - bar.clientWidth;
			for (let offset = 8; offset < maxScroll - 8; offset += 2) {
				bar.scrollLeft = offset;
				const button = toggle.getBoundingClientRect();
				const x = Math.ceil(button.right);
				if (pills.some(pill => {
					const bounds = pill.getBoundingClientRect();
					return bounds.left < x - 6 && bounds.right > edge - 2;
				})) {
					return { x, y: Math.ceil(button.top), width: edge - x, height: Math.floor(button.height) };
				}
			}
			throw new Error("No scroll position put a property pill underneath the gutter");
		});
		expect(clip.width).toBeGreaterThan(0);
		await expect(toggle).toBeInViewport();
		// Compare the pixels with and without the pills, using the same layout and gutter.
		const renderedGutter = async () => {
			await page.evaluate(() => new Promise<void>(resolve =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			));
			return page.screenshot({ clip });
		};
		const withPills = await renderedGutter();
		const hidePills = await page.addStyleTag({
			content: ".tn-task-modal__action-bar > .tn-chip--property[data-type] { visibility: hidden; }",
		});
		const withoutPills = await renderedGutter();
		await hidePills.evaluate(element => element.remove());
		const hideToggle = await page.addStyleTag({
			content: ".tn-task-modal__action-bar > .tn-task-modal__details-toggle { visibility: hidden; }",
		});
		const withoutMask = await renderedGutter();
		await hideToggle.evaluate(element => element.remove());
		expect(withoutMask.equals(withoutPills), "The fixture paints a pill in the gutter without the cover").toBe(false);
		expect(withPills.equals(withoutPills), "The cover hides the pill in the gutter").toBe(true);
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
	} finally {
		await page.evaluate(() => document.body.classList.remove("is-mobile", "is-phone"));
	}
});

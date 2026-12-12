import { expect, test } from "@playwright/test";
import { stringify } from "yaml";
import { closeObsidian, launchObsidian } from "../obsidian";

test("a long Kanban column stays in place after scrolling and rescheduling", async () => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Kanban2237-${Date.now()}`;
	try {
		const dates = await page.evaluate(() => {
			const date = new Date();
			const format = (value: Date) => {
				const month = String(value.getMonth() + 1).padStart(2, "0");
				const day = String(value.getDate()).padStart(2, "0");
				return `${value.getFullYear()}-${month}-${day}`;
			};
			const today = format(date);
			date.setDate(date.getDate() + 1);
			return { today, tomorrow: format(date) };
		});
		const base = stringify({
			filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
			views: [{
				type: "tasknotesKanban",
				name: "Scheduled board",
				filters: { and: ['scheduled >= date(today())', 'scheduled < date(today() + "7 day")'] },
				groupBy: { property: "scheduled", direction: "ASC" },
				order: ["status", "priority", "projects", "scheduled"],
				sort: [{ property: "priority", direction: "ASC" }],
				columnWidth: 280,
			}],
		});
		await page.evaluate(async ({ folder, base, dates }) => {
			const app = (window as any).app;
			await app.vault.createFolder(folder);
			for (let index = 0; index < 53; index++) {
				const name = `Card ${String(index).padStart(2, "0")}`;
				const tall = index >= 5 && index < 40;
				const title = tall ? `${name} with a longer title that wraps in this column` : name;
				const projects = tall
					? 'projects: ["[[One project with a long descriptive title]]", "[[Another project with a long title]]"]\n'
					: "";
				const priority = index < 5 ? "high" : index < 30 ? "low" : "normal";
				const scheduled = index < 48 ? dates.today : dates.tomorrow;
				await app.vault.create(
					`${folder}/${name}.md`,
					`---\ntitle: ${title}\ntags: [task]\nstatus: open\npriority: ${priority}\nscheduled: ${scheduled}\n${projects}---\n`,
				);
			}
			const file = await app.vault.create(`${folder}/Scroll.base`, base);
			await app.workspace.getLeaf(false).openFile(file);
		}, { folder, base, dates });

		const column = (date: string) => page.locator(`.kanban-view__column[data-group="${date}"]`);
		const today = column(dates.today).locator(".kanban-view__cards--virtual");
		const wrapper = (name: string) => `[data-task-path="${folder}/${name}.md"].kanban-view__card-wrapper`;
		await expect(today.locator(wrapper("Card 00"))).toBeInViewport();
		await test.step("measuring newly mounted cards does not shift the viewport", async () => {
			const displacement = await today.evaluate(async (element) => {
				const viewportTop = () => element.getBoundingClientRect().top;
				const firstVisible = () => Array.from(element.querySelectorAll<HTMLElement>("[data-virtual-index]"))
					.find(card => card.getBoundingClientRect().bottom > viewportTop());
				for (let frame = 0; frame < 8; frame++) await new Promise(requestAnimationFrame);
				const anchor = await new Promise<{ path: string | undefined; top: number }>(resolve => {
					element.addEventListener("scroll", () => requestAnimationFrame(() => {
						const card = firstVisible();
						resolve({ path: card?.dataset.taskPath, top: card?.getBoundingClientRect().top ?? NaN });
					}), { once: true });
					// Land beyond the previously measured cards.
					element.scrollTop = 2850;
				});
				let maxDisplacement = 0;
				for (const scrollDelta of [0, 10]) {
					element.scrollTop += scrollDelta;
					for (let frame = 0; frame < 8; frame++) {
						await new Promise(requestAnimationFrame);
						const card = Array.from(element.querySelectorAll<HTMLElement>("[data-virtual-index]"))
							.find(row => row.dataset.taskPath === anchor.path);
						if (!card || !anchor.path) return Infinity;
						const displacement = card.getBoundingClientRect().top - anchor.top + scrollDelta;
						maxDisplacement = Math.max(maxDisplacement, Math.abs(displacement));
					}
				}
				return maxDisplacement;
			});
			expect(displacement).toBeLessThanOrEqual(2);
		});
		await today.evaluate(async (element) => {
			// Scroll through mixed-height cards so the first part of the column is measured.
			for (let top = 300; top <= 2400; top += 300) {
				element.scrollTop = top;
				for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
			}
		});

		const anchor = today.locator(wrapper("Card 19"));
		const anchorOffset = () => anchor.evaluate(element =>
			element.getBoundingClientRect().top - element.closest(".kanban-view__cards")!.getBoundingClientRect().top,
		);
		await expect(anchor).toBeInViewport();
		const initialOffset = await anchorOffset();
		const edited = today.locator(wrapper("Card 21"));
		await expect(edited).toBeInViewport();
		await edited.locator(".task-card__metadata-date--scheduled").click();
		await page.getByRole("option", { name: "+1 day", exact: true }).click();

		await expect(column(dates.tomorrow).locator(wrapper("Card 21"))).toBeVisible();
		await expect(today.locator(wrapper("Card 21"))).toHaveCount(0);
		await today.evaluate(async () => {
			for (let frame = 0; frame < 8; frame++) await new Promise(requestAnimationFrame);
		});
		await expect(anchor).toBeInViewport();
		expect(Math.abs(await anchorOffset() - initialOffset)).toBeLessThanOrEqual(2);
	} finally {
		try {
			await page.evaluate(async folder => {
				const app = (window as any).app;
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			}, folder);
		} finally {
			await closeObsidian(instance);
		}
	}
});

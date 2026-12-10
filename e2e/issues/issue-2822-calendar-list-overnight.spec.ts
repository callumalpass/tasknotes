import { expect, test } from "@playwright/test";
import { closeObsidian, launchObsidian } from "../obsidian";

test("calendar list labels timed continuations by day", async ({}, info) => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Issue2822-${Date.now()}`;
	try {
		await page.evaluate(async (folder) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins.tasknotes;
			plugin.i18n.setLocale("en");
			plugin.settings.calendarViewSettings.timeFormat = "24";
			const subscriptionId = "issue-2822";
			plugin.icsSubscriptionService.getSubscriptions = () => [
				{ id: subscriptionId, name: "Shifts", enabled: true, color: "#3788d8" },
			];
			plugin.icsSubscriptionService.getAllEvents = () => [
				{
					id: "night-shift",
					subscriptionId,
					title: "Night shift",
					allDay: false,
					start: "2026-12-07T20:00:00",
					end: "2026-12-08T08:30:00",
				},
				{
					id: "long-shift",
					subscriptionId,
					title: "Long shift",
					allDay: false,
					start: "2026-12-07T20:00:00",
					end: "2026-12-09T08:30:00",
				},
				{
					id: "day-shift",
					subscriptionId,
					title: "Day shift",
					allDay: false,
					start: "2026-12-08T09:00:00",
					end: "2026-12-08T17:00:00",
				},
			];
			await app.vault.createFolder(folder);
			await app.vault.create(
				`${folder}/Overnight task.md`,
				"---\ntags: [task]\nstatus: open\nscheduled: 2026-12-07T20:00\ndue: 2026-12-08T08:30\ntimeEstimate: 750\n---\n"
			);
			const base = await app.vault.create(
				`${folder}/Shifts.base`,
				JSON.stringify({
					filters: { and: [`file.inFolder("${folder}")`, 'file.hasTag("task")'] },
					views: [
						{
							type: "tasknotesCalendar",
							name: "List",
							calendarView: "listWeek",
							initialDate: "2026-12-07",
							listDayCount: 7,
							showAgendaStrip: false,
							showScheduled: true,
							showDue: true,
							showScheduledToDueSpan: true,
						},
					],
				})
			);
			await app.workspace.getLeaf("tab").openFile(base);
		}, folder);

		const row = (date: string, title: string) =>
			page
				.locator(`.tnc-list-section[data-date="${date}"] .tnc-item`)
				.filter({
					has: page.locator(".task-card__title-text").getByText(title, { exact: true }),
				});
		const monday = "2026-12-07";
		const tuesday = "2026-12-08";
		const wednesday = "2026-12-09";
		const nightShiftEnd = row(tuesday, "Night shift");
		const taskLabel = row(wednesday, "Overnight task").locator(".tn-calendar-list-time");
		await expect(nightShiftEnd).toHaveClass(/is-cont-start/);
		await expect(taskLabel).toBeVisible();
		await page.screenshot({ path: info.outputPath("calendar-list.png") });
		await expect
			.soft(row(monday, "Night shift").locator(".ics-card__time"))
			.toHaveText("20:00 – 08:30");
		await expect
			.soft(nightShiftEnd.locator(".ics-card__time"))
			.toHaveText("Until 08:30", { timeout: 1500 });
		await expect
			.soft(row(tuesday, "Long shift").locator(".ics-card__time"))
			.toHaveText("All day", { timeout: 1500 });
		await expect
			.soft(row(wednesday, "Long shift").locator(".ics-card__time"))
			.toHaveText("Until 08:30", { timeout: 1500 });
		await expect
			.soft(row(tuesday, "Day shift").locator(".ics-card__time"))
			.toHaveText("09:00 – 17:00");
		await expect.soft(taskLabel).toHaveText("Until 08:30", { timeout: 1500 });
	} finally {
		try {
			await page.evaluate(async (folder) => {
				const app = (window as any).app;
				for (const leaf of app.workspace.getLeavesOfType("bases")) {
					if (leaf.view.file?.path.startsWith(`${folder}/`)) leaf.detach();
				}
				const fixture = app.vault.getAbstractFileByPath(folder);
				if (fixture) await app.vault.delete(fixture, true);
			}, folder);
		} finally {
			await closeObsidian(instance);
		}
	}
});

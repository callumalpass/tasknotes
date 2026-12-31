import { test, expect } from "@playwright/test";
import { launchObsidian, closeObsidian } from "../obsidian";

test("large ICS feeds keep each override with its own series (#1225)", async () => {
	const app = await launchObsidian();
	try {
		const result = await app.page.evaluate(() => {
			const service = (window as any).app.plugins.plugins.tasknotes.icsSubscriptionService;
			const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
			const lines = ["BEGIN:VCALENDAR", "VERSION:2.0"];
			for (let i = 0; i < 1000; i++) {
				lines.push(
					"BEGIN:VEVENT", `UID:${i}`, `DTSTART:${day}T100000Z`,
					"RRULE:FREQ=WEEKLY;COUNT=2", "SUMMARY:Original", "END:VEVENT",
					"BEGIN:VEVENT", `UID:${i}`, `RECURRENCE-ID:${day}T100000Z`,
					`DTSTART:${day}T110000Z`, `SUMMARY:Moved ${i}`, "END:VEVENT"
				);
			}
			const feed = [...lines, "END:VCALENDAR"].join("\r\n");
			const start = performance.now();
			const events = service.parseICS(feed, "large");
			const elapsed = performance.now() - start;
			const moved = events.filter((event: { title: string; recurringEventId: string }) =>
				event.title === `Moved ${event.recurringEventId.slice("large-".length)}`
			);
			return { elapsed, total: events.length, moved: moved.length };
		});
		console.log(`Parsed 1000 series with 1000 overrides in ${result.elapsed.toFixed(1)} ms`);
		expect(result).toMatchObject({ total: 2000, moved: 1000 });
	} finally {
		await closeObsidian(app);
	}
});

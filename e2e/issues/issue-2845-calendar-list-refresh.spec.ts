import { expect, test } from "@playwright/test";
import { closeObsidian, launchObsidian } from "../obsidian";

test("filtered calendar list keeps its place and reuses unchanged task and note rows", async ({}, info) => {
	const instance = await launchObsidian();
	const { page } = instance;
	const folder = `Issue2845-${Date.now()}`;
	try {
		await page.evaluate(async (folder) => {
			const app = (window as any).app;
			await app.vault.createFolder(folder);
			const start = Date.UTC(2030, 0, 7);
			for (let day = 0; day < 14; day++) {
				const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
				for (let task = 1; task <= 3; task++) {
					await app.vault.create(
						`${folder}/Day ${day + 1} task ${task}.md`,
						`---\ntags: [task]\nstatus: open\nscheduled: ${date}\n---\n`
					);
				}
			}
			await app.vault.create(
				`${folder}/Excluded task.md`,
				"---\ntags: [task]\nstatus: done\nscheduled: 2030-01-07\n---\n"
			);
			const base = await app.vault.create(
				`${folder}/Agenda.base`,
				JSON.stringify({
					filters: {
						and: [`file.inFolder("${folder}")`, 'file.hasTag("task")', 'status != "done"', "scheduled"],
					},
					views: [{
						type: "tasknotesCalendar",
						name: "List",
						order: ["status", "scheduled"],
						calendarView: "listWeek",
						initialDate: "2030-01-07",
						listDayCount: 14,
					}],
				})
			);
			await app.workspace.getLeaf("tab").openFile(base);
		}, folder);

		const scroller = page.locator(".tnc-list-scroll");
		const row = (title: string) => scroller.locator(".tnc-item").filter({
			has: page.locator(".task-card__title-text").getByText(title, { exact: true }),
		});
		const rows = scroller.locator(".tnc-item");
		const anchor = row("Day 7 task 2");
		const edited = row("Day 1 task 1");
		const position = () => anchor.evaluate((el) => {
			const scroll = el.closest(".tnc-list-scroll")!;
			const bounds = scroll.getBoundingClientRect();
			return {
				top: el.getBoundingClientRect().top - bounds.top,
				scrollTop: scroll.scrollTop,
				viewportHeight: bounds.height,
			};
		});
		const editFrontmatter = (name: string, changes: Record<string, string>) =>
			page.evaluate(async ({ folder, name, changes }) => {
				const app = (window as any).app;
				const file = app.vault.getFileByPath(`${folder}/${name}.md`);
				await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => Object.assign(fm, changes));
			}, { folder, name, changes });

		// A TaskNotes edit to an excluded task requests a calendar refresh.
		const editExcludedTask = (priority: string) => page.evaluate(async ({ folder, priority }) => {
			const plugin = (window as any).app.plugins.plugins.tasknotes;
			const task = await plugin.cacheManager.getTaskInfo(`${folder}/Excluded task.md`);
			await plugin.taskService.updateTask(task, { priority });
		}, { folder, priority });

		await expect(rows).toHaveCount(42);
		const editedHeight = await edited.evaluate(el => el.getBoundingClientRect().height);
		await anchor.evaluate(el => {
			const scroll = el.closest(".tnc-list-scroll")!;
			scroll.scrollTop += el.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 50;
		});
		const before = await position();
		expect(before.scrollTop).toBeGreaterThan(0);
		expect(before.top).toBeGreaterThan(0);
		expect(before.top).toBeLessThan(before.viewportHeight);

		const observeCalendarUpdates = (baseName: string) => page.evaluate(({ folder, baseName }) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("bases")
				.find((leaf: any) => leaf.view.file?.path === `${folder}/${baseName}.base`).view.controller.view;
			const calendar = view.calendar;
			const setItems = calendar.setItems.bind(calendar);
			(window as any).calendarItemUpdates = 0;
			calendar.setItems = (items: unknown) => {
				setItems(items);
				(window as any).calendarItemUpdates++;
			};
		}, { folder, baseName });
		const getCalendarUpdates = () => page.evaluate(() => (window as any).calendarItemUpdates);
		const waitForCalendarUpdate = async (previousUpdates: number) => {
			await expect.poll(getCalendarUpdates).toBeGreaterThan(previousUpdates);
			await page.evaluate(() => new Promise<void>(resolve =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			));
		};
		await observeCalendarUpdates("Agenda");

		await editFrontmatter("Day 1 task 1", { status: "done" });
		await expect(edited).toHaveCount(0);
		await expect(rows).toHaveCount(41);
		const completed = await position();

		await editFrontmatter("Day 1 task 1", { status: "open" });
		await expect(edited).toHaveCount(1);
		await expect(rows).toHaveCount(42);
		const reopened = await position();

		const savedRows = await rows.elementHandles();
		const updatesBefore = await getCalendarUpdates();
		await editExcludedTask("high");
		await waitForCalendarUpdate(updatesBefore);
		await expect.poll(() => page.evaluate(path => {
			const app = (window as any).app;
			return app.metadataCache.getCache(path)?.frontmatter?.priority;
		}, `${folder}/Excluded task.md`)).toBe("high");
		await expect(row("Excluded task")).toHaveCount(0);
		const retainedAfterUnrelatedEdit = await page.evaluate(
			(nodes) => nodes.filter(node => node.isConnected).length,
			savedRows
		);

		const rowsBeforeVisibleEdit = await rows.elementHandles();
		await editFrontmatter("Day 7 task 2", { title: "Renamed visible task" });
		await expect(row("Renamed visible task")).toHaveCount(1);
		await expect(rows).toHaveCount(42);
		const retainedAfterVisibleEdit = await page.evaluate(
			(nodes) => nodes.filter(node => node.isConnected).length,
			rowsBeforeVisibleEdit
		);
		const measurements = {
			editedHeight,
			before,
			completed,
			reopened,
			rebuiltAfterUnrelatedEdit: 42 - retainedAfterUnrelatedEdit,
			rebuiltAfterVisibleEdit: 42 - retainedAfterVisibleEdit,
		};
		await info.attach("measurements", { body: JSON.stringify(measurements, null, 2), contentType: "application/json" });
		console.log(JSON.stringify(measurements, null, 2));
		expect.soft(Math.abs(completed.top - before.top)).toBeLessThanOrEqual(1);
		expect.soft(Math.abs(reopened.top - completed.top)).toBeLessThanOrEqual(1);
		expect.soft(retainedAfterUnrelatedEdit).toBe(42);
		expect.soft(retainedAfterVisibleEdit).toBe(41);

		await test.step("refresh a displayed Bases formula when its source changes", async () => {
			await page.evaluate(async (folder) => {
				const app = (window as any).app;
				const base = await app.vault.create(
					`${folder}/Formula.base`,
					JSON.stringify({
						filters: `file.path == "${folder}/Day 7 task 2.md"`,
						formulas: { sourcePriority: `link("${folder}/Excluded task.md").asFile().properties.priority` },
						views: [{
							type: "tasknotesCalendar",
							name: "List",
							order: ["formula.sourcePriority"],
							calendarView: "listWeek",
							initialDate: "2030-01-13",
							listDayCount: 14,
						}],
					})
				);
				await app.workspace.getMostRecentLeaf().openFile(base);
			}, folder);
			const formulaRow = row("Renamed visible task");
			await expect(formulaRow.getByText("high", { exact: true })).toBeVisible();
			await editExcludedTask("low");
			await expect.poll(() => page.evaluate(path => {
				return (window as any).app.metadataCache.getCache(path)?.frontmatter?.priority;
			}, `${folder}/Excluded task.md`)).toBe("low");
			// Invalidate Bases' cross-note formula cache without changing the visible task's frontmatter or mtime.
			await page.evaluate(async path => {
				const app = (window as any).app;
				const file = app.vault.getFileByPath(path);
				await app.vault.process(file, (content: string) => `${content}\n`, { mtime: file.stat.mtime });
			}, `${folder}/Day 7 task 2.md`);
			await expect(formulaRow.getByText("low", { exact: true })).toBeVisible();
		});
		await test.step("reuse unchanged note rows when the mixed list refreshes", async () => {
			await page.evaluate(async folder => {
				const app = (window as any).app;
				const start = Date.UTC(2030, 0, 7);
				for (let day = 0; day < 14; day++) {
					const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
					for (let note = 1; note <= 3; note++) {
						await app.vault.create(
							`${folder}/Day ${day + 1} note ${note}.md`,
							`---\neventDate: ${date}\nlocation: Library\n---\n`
						);
					}
				}
				const base = await app.vault.create(`${folder}/Mixed.base`, JSON.stringify({
					filters: { and: [`file.inFolder("${folder}")`, 'status != "done"', "scheduled || eventDate"] },
					views: [{
						type: "tasknotesCalendar",
						name: "List",
						order: ["status", "scheduled", "location"],
						calendarView: "listWeek",
						initialDate: "2030-01-07",
						listDayCount: 14,
						showPropertyBasedEvents: true,
						startDateProperty: "note.eventDate",
					}],
				}));
				await app.workspace.getMostRecentLeaf().openFile(base);
			}, folder);

			const taskRows = scroller.locator(".tnc-item[data-task-path]");
			const noteRows = scroller.locator('.tnc-item[data-event-type="property-based"]');
			await expect(taskRows).toHaveCount(42);
			await expect(noteRows).toHaveCount(42);
			await expect(rows).toHaveCount(84);
			await observeCalendarUpdates("Mixed");

			const measureEdit = async (edit: () => Promise<void>) => {
				const tasks = await taskRows.elementHandles();
				const notes = await noteRows.elementHandles();
				const previousUpdates = await getCalendarUpdates();
				await edit();
				await waitForCalendarUpdate(previousUpdates);
				return page.evaluate(({ tasks, notes }) => ({
					tasks: tasks.filter(node => !node.isConnected).length,
					notes: notes.filter(node => !node.isConnected).length,
				}), { tasks, notes });
			};

			const unrelatedEdit = await measureEdit(() => editExcludedTask("normal"));
			await expect(row("Excluded task")).toHaveCount(0);
			const note = row("Day 7 note 2");
			await expect(note.getByText("Library", { exact: true })).toHaveCount(1);
			const propertyEdit = await measureEdit(async () => {
				await editFrontmatter("Day 7 note 2", { location: "Studio" });
				await expect(note.getByText("Studio", { exact: true })).toHaveCount(1);
			});
			await expect(note.getByText("Library", { exact: true })).toHaveCount(0);
			const dateEdit = await measureEdit(async () => {
				await editFrontmatter("Day 7 note 2", { eventDate: "2030-01-15" });
				await expect.poll(() => note.evaluate(el =>
					el.closest(".tnc-list-section")?.getAttribute("data-date")
				)).toBe("2030-01-15");
			});
			await expect(taskRows).toHaveCount(42);
			await expect(noteRows).toHaveCount(42);

			const mixedMeasurements = { unrelatedEdit, propertyEdit, dateEdit };
			await info.attach("mixed-list-measurements", {
				body: JSON.stringify(mixedMeasurements, null, 2),
				contentType: "application/json",
			});
			console.log(JSON.stringify(mixedMeasurements, null, 2));
			expect.soft(unrelatedEdit).toEqual({ tasks: 0, notes: 0 });
			expect.soft(propertyEdit).toEqual({ tasks: 0, notes: 1 });
			expect(dateEdit).toEqual({ tasks: 0, notes: 1 });
		});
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

// COUNT and UNTIL bounds need the real rule engine, not the shared rrule mock.
jest.mock("rrule", () => jest.requireActual("rrule/dist/es5/rrule.js"));

import { serialize, deserialize } from "node:v8";
import type { App, TFile } from "obsidian";
import { App as MockApp, MockObsidian } from "../../helpers/obsidian-runtime";
import { PluginFactory } from "../../helpers/mock-factories";
import { FieldMapper } from "../../../src/core/FieldMapper";
import type { AutoArchiveService } from "../../../src/services/AutoArchiveService";
import { StatusManager } from "../../../src/services/StatusManager";
import { TaskService } from "../../../src/services/TaskService";
import { DEFAULT_SETTINGS } from "../../../src/settings/defaults";
import type { TaskInfo } from "../../../src/types";
import { changeTaskProperty, type TaskUndoFeedback } from "../../../src/ui/taskPropertyPickers";
import { TaskManager } from "../../../src/utils/TaskManager";

const PARENT = "Tasks/Parent.md";
const OCCURRENCE = "Tasks/Occurrence.md";
const COUNT_TWO = "DTSTART:20260601;FREQ=DAILY;COUNT=2";
const COUNT_FIVE = "DTSTART:20260601;FREQ=DAILY;COUNT=5";
const FIRST_COMPLETE = "complete_instances: [2026-06-01]";
const BOTH_COMPLETE = "complete_instances: [2026-06-01, 2026-06-02]";

function setup(
	parentFields: string[],
	{ recurrence = COUNT_TWO, occurrenceStatus = "open", nextStatus = "" } = {}
) {
	const app = new MockApp() as unknown as App;
	const settings = {
		...DEFAULT_SETTINGS,
		taskIdentificationMethod: "tag" as const,
		taskTag: "task",
		excludedFolders: "",
		storeTitleInFilename: false,
		customStatuses: DEFAULT_SETTINGS.customStatuses.map((status) =>
			status.value === "done"
				? { ...status, autoArchive: true, ...(nextStatus && { nextStatus }) }
				: status
		),
	};
	const note = (lines: string[]) => `---\n${["tags: [task]", ...lines].join("\n")}\n---\n`;
	MockObsidian.createTestFile(
		PARENT,
		note([
			"title: Parent",
			"scheduled: 2026-06-02",
			`recurrence: ${recurrence}`,
			...parentFields,
		])
	);
	MockObsidian.createTestFile(
		OCCURRENCE,
		note([
			"title: Occurrence",
			`status: ${occurrenceStatus}`,
			"scheduled: 2026-06-02",
			"recurrence_parent: '[[Tasks/Parent]]'",
			"occurrence_date: 2026-06-02",
		])
	);

	const fieldMapper = new FieldMapper(settings.fieldMapping);
	const cacheManager = new TaskManager(app, settings, fieldMapper);
	const plugin = PluginFactory.createMockPlugin({});
	Object.assign(plugin, {
		app,
		settings,
		fieldMapper,
		cacheManager,
		statusManager: new StatusManager(settings.customStatuses, settings.defaultTaskStatus),
		taskCalendarSyncService: undefined,
		getActiveTimeSession: () => null,
	});
	const taskService = new TaskService(plugin);
	const autoArchive = { scheduleAutoArchive: jest.fn(), cancelAutoArchive: jest.fn() };
	taskService.setAutoArchiveService(autoArchive as unknown as AutoArchiveService);
	plugin.taskService = taskService;
	plugin.updateTaskProperty = taskService.updateProperty.bind(taskService);

	return {
		plugin,
		taskService,
		autoArchive,
		parent: async () => (await cacheManager.getTaskInfo(PARENT)) as TaskInfo,
		occurrence: async () => (await cacheManager.getTaskInfo(OCCURRENCE)) as TaskInfo,
		parentContent: () => app.vault.read(app.vault.getAbstractFileByPath(PARENT) as TFile),
	};
}

describe("Issue #2675: a bounded series changed through its occurrence note", () => {
	beforeEach(() => {
		MockObsidian.reset();
		globalThis.structuredClone = (value) => deserialize(serialize(value));
	});

	it.each([
		["COUNT", COUNT_TWO, "", "open"],
		["UNTIL", "DTSTART:20260601;FREQ=DAILY;UNTIL=20260602", "", "open"],
		["COUNT with a Next status", COUNT_TWO, "in-progress", "in-progress"],
	])("reopens an ended %s series", async (_name, recurrence, nextStatus, expected) => {
		const { taskService, autoArchive, parent, occurrence } = setup(
			["status: done", BOTH_COMPLETE],
			{ recurrence, nextStatus, occurrenceStatus: "done" }
		);

		await taskService.updateProperty(await occurrence(), "status", "open");

		expect(await parent()).toMatchObject({
			status: expected,
			complete_instances: ["2026-06-01"],
		});
		expect(autoArchive.cancelAutoArchive).toHaveBeenCalledWith(PARENT);
	});

	it("completes the task and queues its auto-archive with the last occurrence", async () => {
		const { taskService, autoArchive, parent, occurrence } = setup([
			"status: open",
			FIRST_COMPLETE,
		]);

		await taskService.updateProperty(await occurrence(), "status", "done");

		expect((await parent()).status).toBe("done");
		expect(autoArchive.scheduleAutoArchive).toHaveBeenCalledWith(
			expect.objectContaining({ path: PARENT }),
			expect.objectContaining({ value: "done" })
		);
	});

	it("completes the task when the last occurrence is skipped and reopens it on unskip", async () => {
		const { taskService, parent, occurrence } = setup(["status: open", FIRST_COMPLETE]);

		await taskService.skipMaterializedOccurrence(await occurrence(), "cancelled");
		expect(await parent()).toMatchObject({
			status: "done",
			skipped_instances: ["2026-06-02"],
		});

		await taskService.unskipMaterializedOccurrence(await occurrence());
		expect((await parent()).status).toBe("open");
		expect((await occurrence()).status).toBe("open");
	});

	it.each([
		["a bounded series with occurrences left", COUNT_FIVE],
		["an open-ended series", "DTSTART:20260601;FREQ=DAILY"],
	])("keeps the status of %s", async (_name, recurrence) => {
		const { taskService, parent, occurrence } = setup(["status: in-progress", FIRST_COMPLETE], {
			recurrence,
		});

		await taskService.updateProperty(await occurrence(), "status", "done");
		expect(await parent()).toMatchObject({
			status: "in-progress",
			complete_instances: ["2026-06-01", "2026-06-02"],
		});

		await taskService.updateProperty(await occurrence(), "status", "open");
		expect((await parent()).status).toBe("in-progress");
	});

	it.each([
		["ending", ["status: open", FIRST_COMPLETE], "open", "done"],
		["ending, with no status in the note", [FIRST_COMPLETE], "open", "done"],
		["reopening", ["status: done", BOTH_COMPLETE], "done", "open"],
	])("undoes %s the series", async (_name, parentFields, from, to) => {
		const { plugin, parent, occurrence, parentContent } = setup(parentFields, {
			occurrenceStatus: from,
		});
		const before = await parent();
		const feedback: TaskUndoFeedback = { undo: [], failed: false };

		await changeTaskProperty(plugin, [await occurrence()], "status", to, feedback);
		expect((await parent()).status).toBe(to);
		await feedback.undo[0]();

		expect(await parent()).toMatchObject({
			status: from,
			complete_instances: before.complete_instances,
		});
		expect((await occurrence()).status).toBe(from);
		expect(/^status:/m.test(await parentContent())).toBe(
			parentFields.some((field) => field.startsWith("status:"))
		);
	});

	const addStatus = (content: string) => content.replace(/^---\n/, "---\nstatus: open\n");
	const removeStatus = (content: string) => content.replace(/^status:.*\n/m, "");

	it.each([
		["added while completing", [FIRST_COMPLETE], COUNT_FIVE, "open", "done", addStatus],
		[
			"removed while completing",
			["status: open", FIRST_COMPLETE],
			COUNT_FIVE,
			"open",
			"done",
			removeStatus,
		],
		[
			"removed while reopening the series",
			["status: done", BOTH_COMPLETE],
			COUNT_TWO,
			"done",
			"open",
			removeStatus,
		],
	])(
		"refuses undo when another edit changed the parent's status: %s",
		async (_name, parentFields, recurrence, from, to, edit) => {
			const { plugin, taskService, occurrence, parentContent } = setup(parentFields, {
				recurrence,
				occurrenceStatus: from,
			});
			plugin.updateTaskProperty = (async (
				...args: Parameters<TaskService["updateProperty"]>
			) => {
				const updated = await taskService.updateProperty(...args);
				const file = plugin.app.vault.getAbstractFileByPath(PARENT) as TFile;
				const content = await parentContent();
				expect(edit(content)).not.toBe(content);
				await plugin.app.vault.modify(file, edit(content));
				return updated;
			}) as typeof plugin.updateTaskProperty;
			const feedback: TaskUndoFeedback = { undo: [], failed: false };

			await changeTaskProperty(plugin, [await occurrence()], "status", to, feedback);
			const edited = await parentContent();
			await expect(feedback.undo[0]()).rejects.toThrow("Task changed during update");

			expect(await parentContent()).toBe(edited);
			expect((await occurrence()).status).toBe(to);
		}
	);
});

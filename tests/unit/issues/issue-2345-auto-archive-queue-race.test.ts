import { describe, expect, it, jest } from "@jest/globals";

import type TaskNotesPlugin from "../../../src/main";
import { AutoArchiveService } from "../../../src/services/AutoArchiveService";
import type { PendingAutoArchive, StatusConfig } from "../../../src/types";
import { TaskFactory } from "../../helpers/mock-factories";

const doneStatus: StatusConfig = {
	id: "done",
	value: "done",
	label: "Done",
	color: "#22c55e",
	isCompleted: true,
	order: 2,
	autoArchive: true,
	autoArchiveDelay: 5,
};

function queueItem(taskPath: string, archiveAfterTimestamp: number): PendingAutoArchive {
	return {
		taskPath,
		statusChangeTimestamp: 0,
		archiveAfterTimestamp,
		statusValue: doneStatus.value,
	};
}

function setup(initialQueue: PendingAutoArchive[] = []) {
	type PluginData = { autoArchiveQueue: PendingAutoArchive[]; otherSetting: string };
	let serialized = JSON.stringify({ autoArchiveQueue: initialQueue, otherSetting: "keep me" });
	const loadData = async (): Promise<PluginData> => JSON.parse(serialized);
	const plugin = {
		settings: {},
		loadData,
		loadPluginDataForSafeWrite: loadData,
		saveData: async (updated: PluginData) => {
			serialized = JSON.stringify(updated);
		},
		cacheManager: {
			getTaskByPath: jest.fn<TaskNotesPlugin["cacheManager"]["getTaskByPath"]>(),
		},
	};
	return {
		plugin,
		service: new AutoArchiveService(plugin as unknown as TaskNotesPlugin),
	};
}

describe("Issue #2345: concurrent auto-archive queue changes", () => {
	it("keeps both entries when two tasks are completed together", async () => {
		const { plugin, service } = setup();
		const first = TaskFactory.createTask({ path: "Tasks/first.md", status: "done" });
		const second = TaskFactory.createTask({ path: "Tasks/second.md", status: "done" });

		await Promise.all([
			service.scheduleAutoArchive(first, doneStatus),
			service.scheduleAutoArchive(second, doneStatus),
		]);

		const data = await plugin.loadData();
		expect(data.autoArchiveQueue.map((item) => item.taskPath).sort()).toEqual([
			first.path,
			second.path,
		]);
		expect(data.otherSetting).toBe("keep me");
	});

	it("keeps both cancellations when two tasks are reopened together", async () => {
		const first = "Tasks/first.md";
		const second = "Tasks/second.md";
		const { service } = setup([queueItem(first, 0), queueItem(second, 0)]);

		await Promise.all([service.cancelAutoArchive(first), service.cancelAutoArchive(second)]);

		expect(await service.getQueueStatus()).toEqual({ count: 0, items: [] });
	});

	it("preserves schedules, reschedules, and cancellations made during processing", async () => {
		const now = 10_000;
		jest.spyOn(Date, "now").mockReturnValue(now);
		const due = "Tasks/deleted.md";
		const cancelled = "Tasks/reopened.md";
		const scheduled = TaskFactory.createTask({ path: "Tasks/new.md", status: "done" });
		const rescheduled = TaskFactory.createTask({
			path: "Tasks/rescheduled.md",
			status: "done",
		});
		const { plugin, service } = setup([
			queueItem(due, 0),
			queueItem(rescheduled.path, 0),
			queueItem(cancelled, now + 300_000),
		]);

		plugin.cacheManager.getTaskByPath
			.mockResolvedValue(null)
			.mockImplementationOnce(async () => {
				await service.cancelAutoArchive(cancelled);
				await service.scheduleAutoArchive(scheduled, doneStatus);
				await service.scheduleAutoArchive(rescheduled, doneStatus);
				return null;
			});

		try {
			await service.start();
			const { items } = await service.getQueueStatus();
			expect(items.map((item) => item.taskPath).sort()).toEqual([
				scheduled.path,
				rescheduled.path,
			]);
			expect(
				items.find((item) => item.taskPath === rescheduled.path)?.archiveAfterTimestamp
			).toBe(now + 300_000);
		} finally {
			service.stop();
		}
	});
});

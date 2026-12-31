import { describe, it, expect, jest } from "@jest/globals";

import { TaskCalendarSyncService } from "../../../src/services/TaskCalendarSyncService";
import { EventNotFoundError } from "../../../src/services/errors";
import { PluginFactory, TaskFactory } from "../../helpers/mock-factories";

const createPlugin = (pluginData: Record<string, any> = {}, calendarSettings = {}) => {
	const connectionId = "google-connection-a";
	for (const key of ["googleCalendarDeletionQueue", "googleCalendarEventIndex"]) {
		for (const item of pluginData[key] ?? []) {
			if (!("connectionId" in item)) item.connectionId = connectionId;
		}
	}
	const basePlugin = PluginFactory.createMockPlugin();
	const plugin = PluginFactory.createMockPlugin({
		settings: {
			...basePlugin.settings,
			googleCalendarExport: {
				enabled: true,
				targetCalendarId: "primary",
				syncOnTaskCreate: true,
				syncOnTaskUpdate: true,
				syncOnTaskComplete: true,
				syncOnTaskDelete: true,
				eventTitleTemplate: "{{title}}",
				includeDescription: false,
				eventColorId: null,
				syncTrigger: "scheduled",
				createAsAllDay: true,
				defaultEventDuration: 60,
				includeObsidianLink: false,
				defaultReminderMinutes: null,
				...calendarSettings,
			},
		},
	});

	plugin.loadData = jest.fn().mockImplementation(async () => pluginData);
	plugin.loadPluginDataForSafeWrite = jest.fn().mockImplementation(async () => pluginData);
	plugin.saveData = jest.fn().mockImplementation(async (data: Record<string, any>) => {
		const nextData = { ...data };
		for (const key of Object.keys(pluginData)) {
			delete pluginData[key];
		}
		Object.assign(pluginData, nextData);
	});
	plugin.statusManager = {
		...plugin.statusManager,
		getStatusConfig: jest.fn().mockReturnValue(null),
	};
	plugin.priorityManager = {
		...plugin.priorityManager,
		getPriorityConfig: jest.fn().mockReturnValue(null),
	};
	plugin.oauthService = {
		...plugin.oauthService,
		getConnection: jest.fn().mockResolvedValue({ connectionId }),
	};

	return plugin;
};

const createGoogleCalendarService = (overrides: Record<string, any> = {}) => ({
	getAvailableCalendars: jest.fn().mockReturnValue([{ id: "primary", name: "Primary" }]),
	createEvent: jest.fn(),
	updateEvent: jest.fn(),
	deleteEvent: jest.fn().mockResolvedValue(undefined),
	...overrides,
});

describe("Google Calendar deletion retry queue", () => {
	it("dedupes failed task-file cleanup by event id while preserving retry metadata", async () => {
		const pluginData: Record<string, any> = {};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService({
			deleteEvent: jest
				.fn()
				.mockRejectedValueOnce(Object.assign(new Error("first failure"), { status: 500 }))
				.mockRejectedValueOnce(Object.assign(new Error("second failure"), { status: 500 })),
		});
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.deleteTaskFromCalendarByPath("TaskNotes/Tasks/a.md", "event-1");
		await syncService.deleteTaskFromCalendarByPath("TaskNotes/Tasks/a.md", "event-1");

		expect(pluginData.googleCalendarDeletionQueue).toHaveLength(1);
		expect(pluginData.googleCalendarDeletionQueue[0]).toEqual(
			expect.objectContaining({
				taskPath: "TaskNotes/Tasks/a.md",
				calendarId: "primary",
				eventId: "event-1",
				attempts: 2,
				lastError: "second failure",
			})
		);
	});

	it("retries persisted cleanup and clears the queue after a later successful deletion", async () => {
		const pluginData = {
			googleCalendarDeletionQueue: [
				{
					taskPath: "TaskNotes/Tasks/delete-me.md",
					calendarId: "primary",
					eventId: "event-1",
					createdAt: 1,
					attempts: 1,
					lastAttemptAt: 1,
					lastError: "temporary Google failure",
				},
			],
		};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 1, failed: 0, remaining: 0 });
		expect(googleCalendarService.deleteEvent).toHaveBeenCalledWith(
			"primary",
			"event-1",
			expect.any(Number)
		);
		expect(pluginData.googleCalendarDeletionQueue).toEqual([]);
	});

	it("clears recurring exception metadata after its queued deletion succeeds", async () => {
		const taskPath = "TaskNotes/Tasks/recurring-exception.md";
		const pluginData = {
			googleCalendarDeletionQueue: [
				{
					taskPath,
					calendarId: "primary",
					eventId: "exception-event",
					createdAt: 1,
					attempts: 1,
					lastAttemptAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(
			TaskFactory.createTask({
				path: taskPath,
				googleCalendarEventId: "primary-event",
				googleCalendarExceptionEventId: "exception-event",
				googleCalendarExceptionOriginalScheduled: "2026-08-05",
			})
		);
		const syncService = new TaskCalendarSyncService(
			plugin,
			createGoogleCalendarService() as any
		);
		const saveExceptionMetadata = jest
			.spyOn(syncService as any, "saveTaskExceptionMetadata")
			.mockResolvedValue(undefined);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 1, failed: 0, remaining: 0 });
		expect(saveExceptionMetadata).toHaveBeenCalledWith(
			taskPath,
			{
				googleCalendarExceptionEventId: undefined,
				googleCalendarExceptionOriginalScheduled: undefined,
			},
			"primary",
			expect.any(Number)
		);
	});

	it("treats already-deleted Google events as successful cleanup", async () => {
		const pluginData = {
			googleCalendarDeletionQueue: [
				{
					taskPath: "TaskNotes/Tasks/delete-me.md",
					calendarId: "primary",
					eventId: "missing-event",
					createdAt: 1,
					attempts: 1,
					lastAttemptAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService({
			deleteEvent: jest.fn().mockRejectedValue(new EventNotFoundError("missing-event")),
		});
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 1, failed: 0, remaining: 0 });
		expect(pluginData.googleCalendarDeletionQueue).toEqual([]);
	});

	it("retains queued cleanup when it belongs to a different Google connection", async () => {
		const pluginData = {
			googleCalendarDeletionQueue: [
				{
					taskPath: "TaskNotes/Tasks/account-a.md",
					calendarId: "primary",
					eventId: "account-a-event",
					connectionId: "google-connection-a",
					createdAt: 1,
					attempts: 0,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.oauthService.getConnection = jest
			.fn()
			.mockResolvedValue({ connectionId: "google-connection-b" });
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 0, failed: 1, remaining: 1 });
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
		expect(pluginData.googleCalendarDeletionQueue).toEqual([
			expect.objectContaining({
				connectionId: "google-connection-a",
				lastError: "Queued Google Calendar deletion belongs to a different connection",
			}),
		]);
	});

	it("binds a legacy queued cleanup to the current Google connection once", async () => {
		const pluginData = {
			googleCalendarDeletionQueue: [
				{
					taskPath: "TaskNotes/Tasks/legacy.md",
					calendarId: "primary",
					eventId: "legacy-event",
					connectionId: undefined,
					createdAt: 1,
					attempts: 0,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 1, failed: 0, remaining: 0 });
		expect(googleCalendarService.deleteEvent).toHaveBeenCalledWith(
			"primary",
			"legacy-event",
			expect.any(Number)
		);
		expect(pluginData.googleCalendarDeletionQueue).toEqual([]);
	});

	it("queues primary and recurring exception event ids together when sync is not ready", async () => {
		const pluginData: Record<string, any> = {};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService({
			getAvailableCalendars: jest.fn().mockReturnValue([]),
		});
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const deleted = await syncService.deleteTaskFromCalendarByPath(
			"TaskNotes/Tasks/recurring.md",
			"primary-event-id",
			"exception-event-id"
		);

		expect(deleted).toBe(false);
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
		expect(pluginData.googleCalendarDeletionQueue).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					eventId: "primary-event-id",
					calendarId: "primary",
					attempts: 0,
					lastError: "Google Calendar sync is not ready",
				}),
				expect.objectContaining({
					eventId: "exception-event-id",
					calendarId: "primary",
					attempts: 0,
					lastError: "Google Calendar sync is not ready",
				}),
			])
		);
	});

	it("recovers cleanup for indexed task events whose files were deleted while Obsidian was closed", async () => {
		const pluginData = {
			googleCalendarEventIndex: [
				{
					taskPath: "TaskNotes/Tasks/deleted-while-closed.md",
					calendarId: "primary",
					eventId: "event-from-index",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue([]);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(null);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.recoverDeletedTaskEventsFromIndex();

		expect(pluginData.googleCalendarDeletionQueue).toEqual([
			expect.objectContaining({
				taskPath: "TaskNotes/Tasks/deleted-while-closed.md",
				calendarId: "primary",
				eventId: "event-from-index",
				lastError: "Indexed task file no longer exists",
			}),
		]);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 1, failed: 0, remaining: 0 });
		expect(googleCalendarService.deleteEvent).toHaveBeenCalledWith(
			"primary",
			"event-from-index",
			expect.any(Number)
		);
		expect(pluginData.googleCalendarDeletionQueue).toEqual([]);
		expect(pluginData.googleCalendarEventIndex).toEqual([]);
	});

	it("recovers indexed deleted task events during normal recovery queue processing", async () => {
		const pluginData = {
			googleCalendarEventIndex: [
				{
					taskPath: "TaskNotes/Tasks/deleted-before-retry.md",
					calendarId: "primary",
					eventId: "event-from-index",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue([]);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(null);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.processRecoveryQueues();

		expect(googleCalendarService.deleteEvent).toHaveBeenCalledWith(
			"primary",
			"event-from-index",
			expect.any(Number)
		);
		expect(pluginData.googleCalendarDeletionQueue).toEqual([]);
		expect(pluginData.googleCalendarEventIndex).toEqual([]);
	});

	it("updates the event index instead of deleting events when an indexed task moved while Obsidian was closed", async () => {
		const pluginData = {
			googleCalendarEventIndex: [
				{
					taskPath: "TaskNotes/Tasks/old-path.md",
					calendarId: "primary",
					eventId: "moved-event",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue([
			TaskFactory.createTask({
				path: "TaskNotes/Tasks/new-path.md",
				scheduled: "2026-04-29",
				googleCalendarEventId: "moved-event",
			}),
		]);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.recoverDeletedTaskEventsFromIndex();

		expect(pluginData.googleCalendarDeletionQueue).toBeUndefined();
		expect(pluginData.googleCalendarEventIndex).toEqual([
			expect.objectContaining({
				taskPath: "TaskNotes/Tasks/new-path.md",
				calendarId: "primary",
				eventId: "moved-event",
			}),
		]);
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
	});

	it("does not rewrite unchanged event index entries during recovery", async () => {
		const taskPath = "TaskNotes/Tasks/still-indexed.md";
		const pluginData = {
			googleCalendarEventIndex: [
				{
					taskPath,
					calendarId: "primary",
					eventId: "stable-event",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue([
			TaskFactory.createTask({
				path: taskPath,
				scheduled: "2026-04-29",
				googleCalendarEventId: "stable-event",
			}),
		]);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.recoverDeletedTaskEventsFromIndex();

		expect(plugin.saveData).not.toHaveBeenCalled();
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
		expect(pluginData.googleCalendarEventIndex).toEqual([
			expect.objectContaining({
				taskPath,
				calendarId: "primary",
				eventId: "stable-event",
				updatedAt: 1,
			}),
		]);
	});

	it("bulk-loads the event index once during recovery for many linked tasks", async () => {
		const tasks = Array.from({ length: 1000 }, (_value, index) =>
			TaskFactory.createTask({
				path: `TaskNotes/Tasks/linked-${index}.md`,
				scheduled: "2026-04-29",
				googleCalendarEventId: `event-${index}`,
			})
		);
		const pluginData = {
			googleCalendarEventIndex: tasks.map((task, index) => ({
				taskPath: task.path,
				calendarId: "primary",
				eventId: `event-${index}`,
				updatedAt: 1,
			})),
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue(tasks);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.recoverDeletedTaskEventsFromIndex();

		expect(plugin.loadData).toHaveBeenCalledTimes(1);
		expect(plugin.saveData).not.toHaveBeenCalled();
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
		expect(pluginData.googleCalendarEventIndex).toHaveLength(1000);
	});

	it("does not run full event-index recovery on every recovery queue tick", async () => {
		const taskPath = "TaskNotes/Tasks/still-indexed.md";
		const pluginData = {
			googleCalendarEventIndex: [
				{
					taskPath,
					calendarId: "primary",
					eventId: "stable-event",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue([
			TaskFactory.createTask({
				path: taskPath,
				scheduled: "2026-04-29",
				googleCalendarEventId: "stable-event",
			}),
		]);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		await syncService.processStartupRecovery();
		await syncService.processRecoveryQueues();

		expect(plugin.cacheManager.getAllTasks).toHaveBeenCalledTimes(1);
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
	});

	it("cleans up an older indexed event when the same task receives a replacement event id", async () => {
		const pluginData = {
			googleCalendarEventIndex: [
				{
					taskPath: "TaskNotes/Tasks/status-race.md",
					calendarId: "primary",
					eventId: "old-event",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService({
			createEvent: jest.fn().mockResolvedValue({ id: "google-primary-new-event" }),
		});
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const synced = await syncService.syncTaskToCalendar(
			TaskFactory.createTask({
				path: "TaskNotes/Tasks/status-race.md",
				scheduled: "2026-04-29",
			})
		);

		expect(synced).toBe(true);
		expect(googleCalendarService.deleteEvent).toHaveBeenCalledWith(
			"primary",
			"old-event",
			expect.any(Number)
		);
		expect(pluginData.googleCalendarDeletionQueue).toBeUndefined();
		expect(pluginData.googleCalendarEventIndex).toEqual([
			expect.objectContaining({
				taskPath: "TaskNotes/Tasks/status-race.md",
				calendarId: "primary",
				eventId: "new-event",
			}),
		]);
	});

	it("drops queued cleanup without deleting Google events when the task still exists and remains calendar-eligible", async () => {
		const pluginData = {
			googleCalendarDeletionQueue: [
				{
					taskPath: "TaskNotes/Tasks/still-active.md",
					calendarId: "primary",
					eventId: "active-event",
					createdAt: 1,
					attempts: 1,
					lastAttemptAt: 1,
					lastError: "previous delete failure",
				},
			],
			googleCalendarEventIndex: [
				{
					taskPath: "TaskNotes/Tasks/still-active.md",
					calendarId: "primary",
					eventId: "active-event",
					updatedAt: 1,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(
			TaskFactory.createTask({
				path: "TaskNotes/Tasks/still-active.md",
				scheduled: "2026-04-29",
				googleCalendarEventId: "active-event",
			})
		);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processDeletionQueue();

		expect(result).toEqual({ deleted: 0, failed: 0, remaining: 0 });
		expect(googleCalendarService.deleteEvent).not.toHaveBeenCalled();
		expect(pluginData.googleCalendarDeletionQueue).toEqual([]);
		expect(pluginData.googleCalendarEventIndex).toEqual([
			expect.objectContaining({
				taskPath: "TaskNotes/Tasks/still-active.md",
				eventId: "active-event",
			}),
		]);
	});

	it("queues eligible task sync when Google Calendar is not connected", async () => {
		const pluginData: Record<string, any> = {};
		const plugin = createPlugin(pluginData);
		const googleCalendarService = createGoogleCalendarService({
			getAvailableCalendars: jest.fn().mockReturnValue([]),
		});
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);
		const taskPath = "TaskNotes/Tasks/offline-scheduled.md";

		const synced = await syncService.syncTaskToCalendar(
			TaskFactory.createTask({
				path: taskPath,
				scheduled: "2026-04-29",
			})
		);

		expect(synced).toBe(false);
		expect(googleCalendarService.createEvent).not.toHaveBeenCalled();
		expect(pluginData.googleCalendarSyncQueue).toEqual([
			expect.objectContaining({
				taskPath,
				attempts: 0,
				lastError: "Google Calendar sync is not ready",
			}),
		]);
	});

	it("replays queued task sync by creating the current task event after reconnect", async () => {
		const pluginData = {
			googleCalendarSyncQueue: [
				{
					taskPath: "TaskNotes/Tasks/replay-create.md",
					requestedAt: 1,
					attempts: 0,
					lastError: "Google Calendar sync is not ready",
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(
			TaskFactory.createTask({
				path: "TaskNotes/Tasks/replay-create.md",
				scheduled: "2026-04-29",
			})
		);
		const googleCalendarService = createGoogleCalendarService({
			createEvent: jest.fn().mockResolvedValue({ id: "google-primary-created-event-id" }),
		});
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processPendingSyncQueue();

		expect(result).toEqual({ synced: 1, failed: 0, deleted: 0, dropped: 0, remaining: 0 });
		expect(googleCalendarService.createEvent).toHaveBeenCalledWith(
			"primary",
			expect.objectContaining({
				start: { date: "2026-04-29" },
			}),
			expect.any(Number)
		);
		expect(pluginData.googleCalendarSyncQueue).toEqual([]);
		expect(pluginData.googleCalendarEventIndex).toEqual([
			expect.objectContaining({
				taskPath: "TaskNotes/Tasks/replay-create.md",
				calendarId: "primary",
				eventId: "created-event-id",
			}),
		]);
	});

	it("replays queued task sync by updating the current task event after reconnect", async () => {
		const pluginData = {
			googleCalendarSyncQueue: [
				{
					taskPath: "TaskNotes/Tasks/replay-update.md",
					requestedAt: 1,
					attempts: 0,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(
			TaskFactory.createTask({
				path: "TaskNotes/Tasks/replay-update.md",
				scheduled: "2026-05-02",
				googleCalendarEventId: "existing-event-id",
			})
		);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processPendingSyncQueue();

		expect(result).toEqual({ synced: 1, failed: 0, deleted: 0, dropped: 0, remaining: 0 });
		expect(googleCalendarService.updateEvent).toHaveBeenCalledWith(
			"primary",
			"existing-event-id",
			expect.objectContaining({
				start: { date: "2026-05-02" },
			}),
			expect.any(Number)
		);
		expect(pluginData.googleCalendarSyncQueue).toEqual([]);
	});

	it("replays queued task sync by deleting the event when the task no longer has the configured date", async () => {
		const pluginData = {
			googleCalendarSyncQueue: [
				{
					taskPath: "TaskNotes/Tasks/replay-delete.md",
					requestedAt: 1,
					attempts: 0,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(
			TaskFactory.createTask({
				path: "TaskNotes/Tasks/replay-delete.md",
				scheduled: undefined,
				googleCalendarEventId: "event-to-delete",
			})
		);
		const googleCalendarService = createGoogleCalendarService();
		const syncService = new TaskCalendarSyncService(plugin, googleCalendarService as any);

		const result = await syncService.processPendingSyncQueue();

		expect(result).toEqual({ synced: 0, failed: 0, deleted: 1, dropped: 0, remaining: 0 });
		expect(googleCalendarService.deleteEvent).toHaveBeenCalledWith(
			"primary",
			"event-to-delete",
			expect.any(Number)
		);
		expect(pluginData.googleCalendarSyncQueue).toEqual([]);
	});
});

describe("Legacy Google Calendar event index cleanup", () => {
	const entry = {
		taskPath: "Tasks/legacy.md",
		calendarId: "primary",
		eventId: "legacy-event",
		updatedAt: 1,
	};
	const activeConnectionId = "google-connection-a";

	function setupStartupRecovery(
		index: (typeof entry & { connectionId?: string })[],
		tasks: ReturnType<typeof TaskFactory.createTask>[] = []
	) {
		let stored = JSON.stringify({ googleCalendarEventIndex: index });
		const load = () => JSON.parse(stored);
		const google = createGoogleCalendarService();

		return {
			google,
			load,
			async start() {
				const plugin = createPlugin();
				plugin.loadData = jest.fn(async () => load());
				plugin.loadPluginDataForSafeWrite = jest.fn(async () => load());
				plugin.saveData = jest.fn(async (data: unknown) => {
					stored = JSON.stringify(data);
				});
				plugin.cacheManager.getAllTasks = jest.fn().mockResolvedValue(tasks);
				plugin.cacheManager.getTaskInfo = jest
					.fn()
					.mockImplementation(async (path) => tasks.find((task) => task.path === path) ?? null);
				const sync = new TaskCalendarSyncService(plugin, google as any);
				try {
					await sync.processStartupRecovery();
				} finally {
					sync.destroy();
				}
			},
		};
	}

	it.each([undefined, new EventNotFoundError(entry.eventId)])(
		"stops replaying a confirmed deletion on the next startup (%p)",
		async (error) => {
			const { google, load, start } = setupStartupRecovery([entry]);
			if (error) google.deleteEvent.mockRejectedValue(error);

			await start();

			expect(google.deleteEvent).toHaveBeenCalledTimes(1);
			expect(google.deleteEvent).toHaveBeenCalledWith(
				entry.calendarId,
				entry.eventId,
				expect.any(Number)
			);
			expect(load()).toMatchObject({ googleCalendarDeletionQueue: [] });

			await start();

			expect(google.deleteEvent).toHaveBeenCalledTimes(1);
			expect(load()).toMatchObject({
				googleCalendarEventIndex: [],
				googleCalendarDeletionQueue: [],
			});
		}
	);

	it("retains the legacy index entry and deletion queue after provider failure", async () => {
		const { google, load, start } = setupStartupRecovery([entry]);
		const error = Object.assign(new Error("Synthetic provider failure"), { status: 500 });
		google.deleteEvent.mockRejectedValue(error);

		for (const calls of [1, 2]) {
			await start();

			expect(google.deleteEvent).toHaveBeenCalledTimes(calls);
			expect(load().googleCalendarEventIndex).toEqual([entry]);
			expect(load().googleCalendarDeletionQueue).toEqual([
				expect.objectContaining({
					eventId: entry.eventId,
					connectionId: activeConnectionId,
					lastError: error.message,
				}),
			]);
		}
	});

	it("leaves eligible task events and entries owned by another connection alone", async () => {
		const foreignEntry = {
			...entry,
			taskPath: "Tasks/another-account.md",
			eventId: "another-account-event",
			connectionId: "google-connection-b",
		};
		const task = TaskFactory.createTask({
			path: entry.taskPath,
			scheduled: "2026-04-29",
			googleCalendarEventId: entry.eventId,
		});
		const { google, load, start } = setupStartupRecovery([entry, foreignEntry], [task]);

		for (let pass = 0; pass < 2; pass++) {
			await start();

			expect(google.deleteEvent).not.toHaveBeenCalled();
			expect(load().googleCalendarEventIndex).toEqual([entry, foreignEntry]);
			expect(load().googleCalendarDeletionQueue).toEqual([
				expect.objectContaining({
					eventId: foreignEntry.eventId,
					connectionId: foreignEntry.connectionId,
				}),
			]);
		}
	});

	it("preserves index rows belonging to another connection or task when draining a deletion", async () => {
		const legacyEntry = { ...entry, connectionId: undefined };
		const foreignEntry = { ...entry, connectionId: "google-connection-b" };
		const otherTaskEntry = { ...legacyEntry, taskPath: "Tasks/another-task.md" };
		const pluginData = {
			googleCalendarEventIndex: [legacyEntry, foreignEntry, otherTaskEntry],
			googleCalendarDeletionQueue: [
				{
					taskPath: entry.taskPath,
					calendarId: entry.calendarId,
					eventId: entry.eventId,
					connectionId: activeConnectionId,
					createdAt: 1,
					attempts: 0,
				},
			],
		};
		const plugin = createPlugin(pluginData);
		plugin.cacheManager.getTaskInfo = jest.fn().mockResolvedValue(null);
		const google = createGoogleCalendarService();
		const sync = new TaskCalendarSyncService(plugin, google as any);

		expect(await sync.processDeletionQueue()).toEqual({ deleted: 1, failed: 0, remaining: 0 });
		expect(pluginData.googleCalendarEventIndex).toEqual([foreignEntry, otherTaskEntry]);
	});
});

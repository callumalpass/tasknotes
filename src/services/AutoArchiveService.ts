import { withPluginDataWriteLock } from "../utils/pluginDataWriteLock";
import { PendingAutoArchive, TaskInfo, StatusConfig } from "../types";
import TaskNotesPlugin from "../main";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { hasRecurringSeriesEnded } from "../core/recurrence";

const tasknotesLogger = createTaskNotesLogger({ tag: "Services/AutoArchiveService" });

function queueEntryKey(item: PendingAutoArchive): string {
	return JSON.stringify([
		item.taskPath,
		item.statusChangeTimestamp,
		item.archiveAfterTimestamp,
		item.statusValue,
	]);
}

/**
 * Service for automatically archiving tasks based on status configuration.
 * Uses a persistent queue that survives plugin restarts.
 */
export class AutoArchiveService {
	private plugin: TaskNotesPlugin;
	private processorTimer: number | null = null;
	private isRunning = false;
	private readonly PROCESSOR_INTERVAL_MS = 60000; // Check every 60 seconds

	constructor(plugin: TaskNotesPlugin) {
		this.plugin = plugin;
	}

	private hasGoogleCalendarLink(task: TaskInfo): boolean {
		return !!task.googleCalendarEventId;
	}

	private normalizeStatusValue(value: unknown): string {
		return typeof value === "boolean" ? (value ? "true" : "false") : String(value);
	}

	private getCalendarCleanupState(): "ready" | "retry" | "skip" {
		const googleCalendarExport = this.plugin.settings.googleCalendarExport;

		if (!googleCalendarExport?.enabled || !googleCalendarExport?.syncOnTaskDelete) {
			return "skip";
		}

		if (!this.plugin.taskCalendarSyncService) {
			return "retry";
		}

		return this.plugin.taskCalendarSyncService.isEnabled() ? "ready" : "retry";
	}

	/**
	 * Start the auto-archive service and begin periodic processing
	 */
	async start(): Promise<void> {
		this.stop();
		this.isRunning = true;

		// Process any missed archives from when plugin was offline
		await this.processQueue();

		this.scheduleNextProcess();
	}

	/**
	 * Stop the auto-archive service
	 */
	stop(): void {
		this.isRunning = false;
		if (this.processorTimer !== null) {
			window.clearTimeout(this.processorTimer);
			this.processorTimer = null;
		}
	}

	private scheduleNextProcess(): void {
		if (!this.isRunning) {
			return;
		}

		this.processorTimer = window.setTimeout(() => {
			this.processorTimer = null;
			this.processQueue()
				.catch((error) => {
					tasknotesLogger.error("Error processing auto-archive queue:", {
						category: "persistence",
						operation: "processing-auto-archive-queue",
						error: error,
					});
				})
				.finally(() => {
					if (this.isRunning) {
						this.scheduleNextProcess();
					}
				});
		}, this.PROCESSOR_INTERVAL_MS);
	}

	/**
	 * Schedule a task for auto-archiving based on its status
	 */
	async scheduleAutoArchive(task: TaskInfo, statusConfig: StatusConfig): Promise<void> {
		if (!statusConfig.autoArchive) {
			return;
		}

		// A running series is a live template; only a COUNT or UNTIL series that
		// has ended is finished like a regular task.
		if (task.recurrence && !hasRecurringSeriesEnded(task)) {
			await this.cancelAutoArchive(task.path);
			return;
		}

		const now = Date.now();
		const archiveAfter = now + statusConfig.autoArchiveDelay * 60 * 1000; // Convert minutes to ms

		const pendingArchive: PendingAutoArchive = {
			taskPath: task.path,
			statusChangeTimestamp: now,
			archiveAfterTimestamp: archiveAfter,
			statusValue: statusConfig.value,
		};

		await this.updateQueue((queue) => [
			...queue.filter((item) => item.taskPath !== task.path),
			pendingArchive,
		]);
	}

	/**
	 * Cancel auto-archiving for a specific task
	 */
	async cancelAutoArchive(taskPath: string): Promise<void> {
		await this.updateQueue((queue) => {
			const filteredQueue = queue.filter((item) => item.taskPath !== taskPath);
			return filteredQueue.length === queue.length ? undefined : filteredQueue;
		});
	}

	/**
	 * Process the queue and archive tasks that are due
	 */
	private async processQueue(): Promise<void> {
		const queue = await this.getQueue();
		const now = Date.now();
		const due = queue.filter((item) => now >= item.archiveAfterTimestamp);
		if (due.length === 0) return;

		// Calendar cleanup can write plugin data too, so process outside the lock.
		const results = new Map<string, PendingAutoArchive | null>();
		for (const item of due) {
			const retry = { ...item };
			try {
				const processed = await this.processItem(retry);
				results.set(queueEntryKey(item), processed ? null : retry);
			} catch (error) {
				tasknotesLogger.error(`Error processing auto-archive for ${item.taskPath}:`, {
					category: "persistence",
					operation: "processing-auto-archive",
					error: error,
				});
				// Keep item for retry on next cycle
				results.set(queueEntryKey(item), retry);
			}
		}

		// Apply results only to entries that still match what was processed.
		await this.updateQueue((currentQueue) => {
			let matched = false;
			const updatedQueue = currentQueue.flatMap((item) => {
				const retry = results.get(queueEntryKey(item));
				if (retry === undefined) return [item];

				matched = true;
				return retry ? [retry] : [];
			});
			return matched ? updatedQueue : undefined;
		});
	}

	/**
	 * Process a single auto-archive item
	 * @returns true if successfully processed, false if should be retried
	 */
	private async processItem(item: PendingAutoArchive): Promise<boolean> {
		// Get current task to verify it still exists and has the expected status
		const currentTask = await this.plugin.cacheManager.getTaskByPath(item.taskPath);

		if (!currentTask) {
			// Task no longer exists, consider processed
			return true;
		}

		if (
			this.normalizeStatusValue(currentTask.status) !==
			this.normalizeStatusValue(item.statusValue)
		) {
			// Task status changed since scheduling, consider processed
			return true;
		}

		if (currentTask.recurrence && !hasRecurringSeriesEnded(currentTask)) {
			// The series was extended or reopened since scheduling
			return true;
		}

		if (currentTask.archived) {
			if (this.hasGoogleCalendarLink(currentTask)) {
				const calendarCleanupState = this.getCalendarCleanupState();
				if (calendarCleanupState === "skip") {
					return true;
				}

				if (calendarCleanupState === "retry") {
					tasknotesLogger.warn(
						`Auto-archive Google cleanup deferred until calendar sync is ready for ${item.taskPath}`,
						{
							category: "provider",
							operation:
								"auto-archive-google-cleanup-deferred-until-calendar-sync-ready",
						}
					);
					return false;
				}

				const deleted =
					await this.plugin.taskCalendarSyncService.deleteTaskFromCalendar(currentTask);
				if (!deleted) {
					tasknotesLogger.warn(
						`Auto-archive Google cleanup still pending for ${item.taskPath}`,
						{
							category: "provider",
							operation: "auto-archive-google-cleanup-still-pending",
						}
					);
				}
				return deleted;
			}

			// Task already archived, consider processed
			return true;
		}

		// Archive the task
		try {
			const archivedTask = await this.plugin.taskService.toggleArchive(currentTask);
			if (archivedTask.archived && this.hasGoogleCalendarLink(archivedTask)) {
				item.taskPath = archivedTask.path;
				const calendarCleanupState = this.getCalendarCleanupState();
				if (calendarCleanupState === "skip") {
					return true;
				}

				if (calendarCleanupState === "retry") {
					tasknotesLogger.warn(
						`Auto-archive Google cleanup deferred until calendar sync is ready for ${item.taskPath}`,
						{
							category: "provider",
							operation:
								"auto-archive-google-cleanup-deferred-until-calendar-sync-ready",
						}
					);
				}
				return false;
			}
			return true;
		} catch (error) {
			tasknotesLogger.error(`Failed to archive task ${item.taskPath}:`, {
				category: "persistence",
				operation: "archive-task",
				error: error,
			});
			return false; // Retry later
		}
	}

	/**
	 * Get the current auto-archive queue from plugin data
	 */
	private async getQueue(): Promise<PendingAutoArchive[]> {
		const data = (await this.plugin.loadData()) as {
			autoArchiveQueue?: PendingAutoArchive[];
		} | null;
		return data?.autoArchiveQueue || [];
	}

	/**
	 * Apply a queue update to the latest plugin data while holding the write lock.
	 */
	private async updateQueue(
		update: (queue: PendingAutoArchive[]) => PendingAutoArchive[] | undefined
	): Promise<void> {
		await withPluginDataWriteLock(this.plugin, async () => {
			const data = await this.plugin.loadPluginDataForSafeWrite("save-auto-archive-queue");
			if (!data) return;
			const queue = update((data.autoArchiveQueue as PendingAutoArchive[] | undefined) ?? []);
			if (!queue) return;
			data.autoArchiveQueue = queue;
			await this.plugin.saveData(data);
		});
	}

	/**
	 * Clear all pending auto-archives (for testing or emergency reset)
	 */
	async clearQueue(): Promise<void> {
		await this.updateQueue(() => []);
	}

	/**
	 * Get current queue status for debugging
	 */
	async getQueueStatus(): Promise<{ count: number; items: PendingAutoArchive[] }> {
		const queue = await this.getQueue();
		return {
			count: queue.length,
			items: queue,
		};
	}
}

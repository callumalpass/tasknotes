import { TFile, getFrontMatterInfo, parseYaml, stringifyYaml, type Vault } from "obsidian";
import { AutoArchiveService } from "../AutoArchiveService";
import { EVENT_TASK_UPDATED, IWebhookNotifier, StatusConfig, TaskInfo } from "../../types";
import type { TaskNotesSettings } from "../../types/settings";
import {
	generateUniqueFilename,
	isTitleRepresentedByFilename,
	sanitizeForFilename,
} from "../../utils/filenameGenerator";
import { getCurrentDateString, getCurrentTimestamp } from "../../utils/dateUtils";
import { statusChangeAffectsDependents } from "../../utils/dependencyUtils";
import {
	applyTaskUpdateFrontmatterChange,
	buildTaskUpdateRecurrenceUpdates,
	buildUpdatedTaskFromPlan,
	normalizeTaskUpdateDetails,
	normalizeTaskUpdateInput,
	type TaskUpdateFieldMapper,
} from "./taskUpdatePlanning";
import { createTaskNotesLogger } from "../../utils/tasknotesLogger";
import { processVaultFile, processVaultFrontMatter } from "../VaultMutationService";
import {
	attachEventMutationContext,
	resolveMutationContextForPaths,
} from "../../api/mutationContext";

const tasknotesLogger = createTaskNotesLogger({ tag: "Services/TaskService/TaskUpdateService" });

interface TaskUpdateFileManager {
	processFrontMatter(
		file: TFile,
		fn: (frontmatter: Record<string, unknown>) => void
	): Promise<void>;
	renameFile(file: TFile, newPath: string): Promise<void>;
}

interface TaskUpdateStatusManager {
	isCompletedStatus(status: string): boolean;
	isStarted(status: string): boolean;
	getStatusConfig(status: string): StatusConfig | undefined;
}

interface TaskUpdateCacheManager {
	waitForFreshTaskData?: (file: TFile) => Promise<void>;
	updateTaskInfoInCache(path: string, task: TaskInfo): void;
	clearCacheEntry(path: string): void;
	getDependentTaskPaths?: (path: string) => string[];
	getTaskInfo?: (path: string) => Promise<TaskInfo | null | undefined>;
}

interface TaskUpdateEmitter {
	trigger(event: typeof EVENT_TASK_UPDATED, payload: unknown): void;
}

interface TaskUpdateCalendarSyncService {
	isEnabled(): boolean;
	completeTaskInCalendar(task: TaskInfo): Promise<void>;
	updateTaskInCalendar(updatedTask: TaskInfo, originalTask: TaskInfo): Promise<void>;
}

interface TaskUpdateRenameIndexes {
	expandedProjectsService: {
		renamePath(oldPath: string, newPath: string): void;
	};
	projectSubtasksService: {
		invalidateIndex(): void;
	};
}

type TaskUpdateSettings = Pick<
	TaskNotesSettings,
	| "storeTitleInFilename"
	| "maintainDueDateOffsetInRecurring"
	| "taskIdentificationMethod"
	| "taskTag"
	| "taskPropertyName"
	| "taskPropertyValue"
>;

export interface TaskUpdateRuntime extends TaskUpdateRenameIndexes {
	app: {
		vault: Vault;
		fileManager: TaskUpdateFileManager;
	};
	settings: TaskUpdateSettings;
	fieldMapper: TaskUpdateFieldMapper;
	statusManager: TaskUpdateStatusManager;
	cacheManager: TaskUpdateCacheManager;
	emitter: TaskUpdateEmitter;
	taskCalendarSyncService?: TaskUpdateCalendarSyncService;
}

export interface TaskUpdateServiceDependencies {
	runtime: TaskUpdateRuntime;
	webhookNotifier?: IWebhookNotifier;
	autoArchiveService?: AutoArchiveService;
	updateCompletedDateInFrontmatter(
		frontmatter: Record<string, unknown>,
		newStatus: string,
		isRecurring: boolean
	): void;
}

export class TaskUpdateService {
	constructor(private deps: TaskUpdateServiceDependencies) {}

	setWebhookNotifier(webhookNotifier?: IWebhookNotifier): void {
		this.deps.webhookNotifier = webhookNotifier;
	}

	setAutoArchiveService(autoArchiveService?: AutoArchiveService): void {
		this.deps.autoArchiveService = autoArchiveService;
	}

	async updateTask(
		originalTask: TaskInfo,
		updates: Partial<TaskInfo> & { details?: string }
	): Promise<TaskInfo> {
		const { runtime } = this.deps;

		try {
			const taskUpdates = normalizeTaskUpdateInput(updates);
			const file = runtime.app.vault.getAbstractFileByPath(originalTask.path);
			if (!(file instanceof TFile)) {
				throw new Error(`Cannot find task file: ${originalTask.path}`);
			}

			const isRenameNeeded =
				runtime.settings.storeTitleInFilename &&
				taskUpdates.title &&
				taskUpdates.title !== originalTask.title;
			let newPath = originalTask.path;

			if (isRenameNeeded && taskUpdates.title) {
				const parentPath = file.parent ? file.parent.path : "";
				const newFilename = await generateUniqueFilename(
					taskUpdates.title,
					parentPath,
					runtime.app.vault
				);
				newPath = parentPath ? `${parentPath}/${newFilename}.md` : `${newFilename}.md`;
			}

			// Rename before changing frontmatter so a failed rename leaves the old
			// title (and all other fields) untouched.
			if (isRenameNeeded) {
				await runtime.app.fileManager.renameFile(file, newPath);
			}

			let recurrenceUpdates: Partial<TaskInfo> = {};
			const normalizedDetails = normalizeTaskUpdateDetails(taskUpdates);
			let finalTags: string[] | undefined;
			const dateModified = getCurrentTimestamp();
			const currentDateString =
				taskUpdates.status !== undefined ? getCurrentDateString() : "";

			const updateFrontmatter = (frontmatter: Record<string, unknown>) => {
				// Rebase the caller's named changes on the bytes Obsidian is about
				// to modify. A modal's TaskInfo can predate an external completion.
				const current = runtime.fieldMapper.mapFromFrontmatter(
					frontmatter,
					originalTask.path,
					runtime.settings.storeTitleInFilename
				);
				originalTask = {
					// Retain derived view/body context; persisted fields come from the fresh mapping.
					id: originalTask.id,
					basesData: originalTask.basesData,
					details: originalTask.details,
					blocking: originalTask.blocking,
					isBlocked: originalTask.isBlocked,
					isBlocking: originalTask.isBlocking,
					startBlocked: originalTask.startBlocked,
					finishBlocked: originalTask.finishBlocked,
					isBlockingStart: originalTask.isBlockingStart,
					isBlockingFinish: originalTask.isBlockingFinish,
					hasSubtasks: originalTask.hasSubtasks,
					path: originalTask.path,
					title: originalTask.title,
					status: originalTask.status,
					priority: originalTask.priority,
					archived: false,
					...current,
				};
				recurrenceUpdates = buildTaskUpdateRecurrenceUpdates({
					originalTask,
					updates: taskUpdates,
					maintainDueDateOffsetInRecurring:
						runtime.settings.maintainDueDateOffsetInRecurring,
				});
				const frontmatterResult = applyTaskUpdateFrontmatterChange({
					frontmatter,
					originalTask,
					updates: taskUpdates,
					recurrenceUpdates,
					dateModified,
					fieldMapper: runtime.fieldMapper,
					taskIdentification: {
						method: runtime.settings.taskIdentificationMethod,
						tag: runtime.settings.taskTag,
						propertyName: runtime.settings.taskPropertyName,
						propertyValue: runtime.settings.taskPropertyValue,
					},
					storeTitleInFilename: runtime.settings.storeTitleInFilename,
					titleIsRepresentedByFilename:
						taskUpdates.title !== undefined &&
						isTitleRepresentedByFilename(
							taskUpdates.title,
							sanitizeForFilename(taskUpdates.title),
							file.basename
						),
					updateCompletedDateInFrontmatter: (targetFrontmatter, newStatus, isRecurring) =>
						this.deps.updateCompletedDateInFrontmatter(
							targetFrontmatter,
							newStatus,
							isRecurring
						),
				});
				finalTags = frontmatterResult.finalTags;
			};

			if (normalizedDetails !== null) {
				// Commit fields and body together. A failed body write must not leave
				// attachment links behind when the modal rolls back imported files.
				await processVaultFile(runtime.app, file, (currentContent) => {
					const info = getFrontMatterInfo(currentContent);
					const parsed: unknown = info.exists ? parseYaml(info.frontmatter) : {};
					const frontmatter = parsed ?? {};
					if (typeof frontmatter !== "object" || Array.isArray(frontmatter)) {
						throw new Error("Task frontmatter must be a mapping");
					}
					updateFrontmatter(frontmatter as Record<string, unknown>);
					const bodyContent = normalizedDetails.trimEnd();
					const finalBody = bodyContent.length > 0 ? `${bodyContent}\n` : "";
					return `---\n${stringifyYaml(frontmatter)}---\n\n${finalBody}`;
				});
			} else {
				await processVaultFrontMatter(runtime.app, file, updateFrontmatter);
			}

			const updatedTask = buildUpdatedTaskFromPlan({
				originalTask,
				updates: taskUpdates,
				recurrenceUpdates,
				newPath,
				dateModified,
				currentDateString,
				normalizedDetails,
				finalTags,
				isCompletedStatus: (status) => runtime.statusManager.isCompletedStatus(status),
			});

			if (isRenameNeeded) {
				runtime.cacheManager.clearCacheEntry(originalTask.path);
				runtime.expandedProjectsService.renamePath(originalTask.path, newPath);
				runtime.projectSubtasksService.invalidateIndex();
			}
			try {
				const finalFile = runtime.app.vault.getAbstractFileByPath(newPath);
				if (finalFile instanceof TFile && runtime.cacheManager.waitForFreshTaskData) {
					const keyChanges: Partial<TaskInfo> = {};
					if (taskUpdates.title !== undefined) keyChanges.title = taskUpdates.title;
					if (taskUpdates.status !== undefined) keyChanges.status = taskUpdates.status;
					if (taskUpdates.priority !== undefined)
						keyChanges.priority = taskUpdates.priority;
					if (Object.keys(keyChanges).length > 0) {
						await runtime.cacheManager.waitForFreshTaskData(finalFile);
					}
				}
				runtime.cacheManager.updateTaskInfoInCache(newPath, updatedTask);
			} catch (cacheError) {
				tasknotesLogger.error("Error updating task cache:", {
					category: "stale-data",
					operation: "updating-task-cache",
					details: { taskPath: newPath },
					error: cacheError instanceof Error ? cacheError.message : String(cacheError),
				});
			}

			try {
				runtime.emitter.trigger(EVENT_TASK_UPDATED, {
					path: newPath,
					originalTask,
					updatedTask,
				});

				if (
					statusChangeAffectsDependents(
						runtime.statusManager,
						originalTask.status,
						updatedTask.status
					) &&
					runtime.cacheManager.getDependentTaskPaths &&
					runtime.cacheManager.getTaskInfo
				) {
					const originatingMutationContext = resolveMutationContextForPaths(
						runtime.emitter,
						[originalTask.path, newPath]
					);
					const dependentTaskPaths = new Set([
						...runtime.cacheManager.getDependentTaskPaths(originalTask.path),
						...runtime.cacheManager.getDependentTaskPaths(newPath),
					]);
					for (const dependentPath of dependentTaskPaths) {
						try {
							const dependentTask =
								await runtime.cacheManager.getTaskInfo(dependentPath);
							if (dependentTask) {
								runtime.emitter.trigger(
									EVENT_TASK_UPDATED,
									attachEventMutationContext(
										{
											path: dependentPath,
											originalTask: dependentTask,
											updatedTask: dependentTask,
										},
										originatingMutationContext
									)
								);
							}
						} catch (dependentError) {
							tasknotesLogger.error(
								`Error triggering update for dependent task ${dependentPath}:`,
								{
									category: "validation",
									operation: "triggering-update-dependent-task",
									error: dependentError,
								}
							);
						}
					}
				}
			} catch (eventError) {
				tasknotesLogger.error("Error emitting task update event:", {
					category: "validation",
					operation: "emitting-task-update-event",
					details: { taskPath: newPath },
					error: eventError instanceof Error ? eventError.message : String(eventError),
				});
			}

			if (this.deps.webhookNotifier) {
				try {
					const wasCompleted = runtime.statusManager.isCompletedStatus(
						originalTask.status
					);
					const isCompleted = runtime.statusManager.isCompletedStatus(updatedTask.status);

					if (!wasCompleted && isCompleted) {
						await this.deps.webhookNotifier.triggerWebhook("task.completed", {
							task: updatedTask,
						});
					} else {
						await this.deps.webhookNotifier.triggerWebhook("task.updated", {
							task: updatedTask,
							previous: originalTask,
						});
					}
				} catch (error) {
					tasknotesLogger.warn("Failed to trigger webhook for task update:", {
						category: "provider",
						operation: "trigger-webhook-task-update",
						error: error,
					});
				}
			}

			if (runtime.taskCalendarSyncService?.isEnabled()) {
				const wasCompleted = runtime.statusManager.isCompletedStatus(originalTask.status);
				const isCompleted = runtime.statusManager.isCompletedStatus(updatedTask.status);

				const syncPromise =
					!wasCompleted && isCompleted
						? runtime.taskCalendarSyncService.completeTaskInCalendar(updatedTask)
						: runtime.taskCalendarSyncService.updateTaskInCalendar(
								updatedTask,
								originalTask
							);

				syncPromise.catch((error) => {
					tasknotesLogger.warn("Failed to sync task update to Google Calendar:", {
						category: "provider",
						operation: "sync-task-update-google-calendar",
						error: error,
					});
				});
			}

			await this.handleAutoArchive(originalTask, updatedTask, taskUpdates.status);
			return updatedTask;
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			tasknotesLogger.error("Error updating task:", {
				category: "validation",
				operation: "updating-task",
				details: {
					stack: error instanceof Error ? error.stack : undefined,
					taskPath: originalTask.path,
					updates,
				},
				error: errorMessage,
			});
			throw new Error(`Failed to update task: ${errorMessage}`);
		}
	}

	private async handleAutoArchive(
		originalTask: TaskInfo,
		updatedTask: TaskInfo,
		newStatus: string | undefined
	): Promise<void> {
		if (
			!this.deps.autoArchiveService ||
			newStatus === undefined ||
			newStatus === originalTask.status
		) {
			return;
		}

		try {
			const statusConfig = this.deps.runtime.statusManager.getStatusConfig(
				updatedTask.status
			);
			if (!statusConfig) {
				return;
			}

			if (statusConfig.autoArchive) {
				await this.deps.autoArchiveService.scheduleAutoArchive(updatedTask, statusConfig);
			} else {
				await this.deps.autoArchiveService.cancelAutoArchive(updatedTask.path);
			}
		} catch (error) {
			tasknotesLogger.warn("Failed to handle auto-archive for status change:", {
				category: "validation",
				operation: "handle-auto-archive-status-change",
				error: error,
			});
		}
	}
}

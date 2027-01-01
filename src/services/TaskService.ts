import { vaultDate } from "../utils/vaultTime";
import { displayError } from "../i18n/runtime";
import { uiText } from "../i18n/runtime";
import { msg } from "@lingui/core/macro";
import {
	EVENT_TASK_DELETED,
	EVENT_TASK_UPDATED,
	TaskCreationData,
	TaskDependency,
	RecurringCompletionOptions,
	TaskInfo,
	IWebhookNotifier,
} from "../types";
import {
	buildMaterializeOccurrencePlan,
	buildMaterializedOccurrenceCompletePlan,
	buildMaterializedOccurrenceSkipPlan,
	buildMaterializedOccurrenceUncompletePlan,
	buildMaterializedOccurrenceUnskipPlan,
	findMaterializedOccurrence,
	isMaterializedOccurrenceTask,
	taskInfoToSpecFields,
	taskInfoUpdatesToFrontmatterPatch,
	type MaterializedOccurrenceStatusPlan,
} from "@tasknotes/model/operations";
import { planCalendarEdit, type CalendarEntry, type CalendarChange } from "@tasknotes/model/calendar";
import { AutoArchiveService } from "./AutoArchiveService";
import { TFile, normalizePath } from "obsidian";
import { TemplateData, processTemplate } from "../utils/templateProcessor";
import type { ProcessedTemplate } from "../utils/templateProcessor";
import {
	ensureFolderExists,
	splitFrontmatterAndBody,
	resetMarkdownCheckboxes,
} from "../utils/helpers";
import { formatDependencyLink, resolveDependencyEntry } from "../utils/dependencyUtils";
import { getProjectDisplayName, parseLinkToPath } from "../utils/linkUtils";
import {
	formatDateForStorage,
	getCurrentDateString,
	getCurrentTimestamp,
	getDatePart,
} from "../utils/dateUtils";
import {
	addDTSTARTToRecurrenceRule,
	getFiniteRecurringInstanceCount,
	getNextUncompletedOccurrence,
	updateToNextScheduledOccurrence,
} from "../core/recurrence";
import { processFolderTemplate, TaskTemplateData, FolderTemplateOptions } from "../utils/folderTemplateProcessor";

import TaskNotesPlugin from "../main";
import type { InterpolationValues, MessageDescriptor } from "../i18n";
import { TaskCreationService } from "./task-service/TaskCreationService";
import { publishUserNotice } from "../core/userNotices";
import { TaskUpdateService } from "./task-service/TaskUpdateService";
import { applyTaskCreationDefaults as applyTaskCreationDefaultsToData } from "./task-service/taskCreationDefaults";
import {
	sanitizeTaskTitleForFilename,
	sanitizeTaskTitleForStorage,
} from "./task-service/taskTitleSanitizer";
import { runTaskPropertyChangeSideEffects } from "./task-service/taskPropertyChangeSideEffects";
import {
	applyTaskPropertyFrontmatterChange,
	buildTaskPropertyUpdatePlan,
	updateCompletedDateFrontmatter,
} from "./task-service/taskPropertyUpdate";
import {
	applyTaskArchiveFrontmatterChange,
	buildTaskArchiveMovePlan,
	buildTaskArchiveState,
} from "./task-service/taskArchivePlanning";
import {
	applyDeleteTimeEntryFrontmatterChange,
	applyStartTimeTrackingFrontmatterChange,
	applyStopTimeTrackingFrontmatterChange,
	buildDeleteTimeEntryPlan,
	buildStartTimeTrackingPlan,
	buildStopTimeTrackingPlan,
} from "./task-service/taskTimeTrackingPlanning";
import {
	applyRecurringTaskCompleteFrontmatterChange,
	applyRecurringTaskSkippedFrontmatterChange,
	applySeriesEndStatus,
	buildRecurringTaskCompletePlan,
	buildRecurringTaskSkippedPlan,
	getRecurringTaskActionDate,
	type RecurringSeriesEndStatuses,
	resolveRecurringInstanceDate,
} from "./task-service/taskRecurringPlanning";
import {
	applyGoogleCalendarRecurringExceptionCleanup,
	applyGoogleCalendarRecurringExceptionForScheduledChange,
} from "./task-service/googleCalendarRecurringExceptions";
import {
	applyRecurringMoveForScheduledChange,
	clearRecurringMoveAfterSeriesChange,
	getRecurringMoveOriginalDate,
	resolveRecurringMoveAfterAction,
	resolveRecurringMoveDate,
} from "./task-service/recurringMoveIdentity";
import {
	buildBlockedByTaskUpdate,
	buildBlockingRelationshipPathChanges,
	computeBlockedByUpdate,
} from "./task-service/taskBlockingRelationships";
import { resolveTaskPropertyFrontmatterField } from "./task-service/taskPropertyFrontmatterField";
import { processVaultFile, processVaultFrontMatter } from "./VaultMutationService";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { applyPropertyTaskIdentifier } from "../utils/taskIdentificationFrontmatter";

const tasknotesLogger = createTaskNotesLogger({ tag: "Services/TaskService" });

interface OccurrenceTemplateResolution {
	configured: boolean;
	templateTask?: Partial<TaskInfo>;
	customFrontmatter?: Record<string, unknown>;
}

export class TaskService {
	private webhookNotifier?: IWebhookNotifier;
	private autoArchiveService?: AutoArchiveService;
	private readonly taskCreationService: TaskCreationService;
	private readonly taskUpdateService: TaskUpdateService;
	private readonly occurrenceMaterializations = new Map<string, Promise<TaskInfo>>();

	constructor(private plugin: TaskNotesPlugin) {
		this.taskCreationService = new TaskCreationService({
			runtime: this.plugin,
			webhookNotifier: this.webhookNotifier,
			applyTaskCreationDefaults: (taskData) =>
				Promise.resolve(applyTaskCreationDefaultsToData(taskData, this.plugin.settings)),
			applyTemplate: (taskData) => this.applyTemplate(taskData),
			processFolderTemplate: (folderTemplate, taskData, date) => {
				if (!/\{\{currentNote(?:Path|Title)\}\}/.test(folderTemplate)) {
					return this.processFolderTemplate(folderTemplate, taskData, date);
				}
				const currentFile = this.plugin.app.workspace.getActiveFile();
				return this.processFolderTemplate(folderTemplate, taskData, date, {
					path: currentFile?.parent?.path || "",
					title: currentFile?.basename || "",
				});
			},
			sanitizeTitleForFilename: sanitizeTaskTitleForFilename,
			sanitizeTitleForStorage: sanitizeTaskTitleForStorage,
		});
		this.taskUpdateService = new TaskUpdateService({
			runtime: this.plugin,
			webhookNotifier: this.webhookNotifier,
			autoArchiveService: this.autoArchiveService,
			updateCompletedDateInFrontmatter: (frontmatter, newStatus, isRecurring) =>
				this.updateCompletedDateInFrontmatter(frontmatter, newStatus, isRecurring),
		});
	}

	private hasGoogleCalendarLinks(task: TaskInfo): boolean {
		return Boolean(task.googleCalendarEventId || task.googleCalendarExceptionEventId);
	}

	private createArchiveCalendarDeletionTask(task: TaskInfo, updatedTask: TaskInfo): TaskInfo {
		return {
			...updatedTask,
			googleCalendarEventId: task.googleCalendarEventId,
			googleCalendarExceptionEventId: task.googleCalendarExceptionEventId,
			googleCalendarExceptionOriginalScheduled: task.googleCalendarExceptionOriginalScheduled,
			googleCalendarMovedOriginalDates: task.googleCalendarMovedOriginalDates
				? [...task.googleCalendarMovedOriginalDates]
				: undefined,
		};
	}

	private clearGoogleCalendarMetadata(task: TaskInfo): void {
		task.googleCalendarEventId = undefined;
		task.googleCalendarExceptionEventId = undefined;
		task.googleCalendarExceptionOriginalScheduled = undefined;
		task.googleCalendarMovedOriginalDates = undefined;
	}

	private writeOptionalFrontmatterField(
		frontmatter: Record<string, unknown>,
		fieldName: string,
		value: unknown
	): void {
		if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) {
			delete frontmatter[fieldName];
			return;
		}

		frontmatter[fieldName] = value;
	}

	private async deleteArchivedTaskFromCalendar(task: TaskInfo): Promise<boolean> {
		if (!this.plugin.taskCalendarSyncService) {
			return true;
		}

		const deleted = await this.plugin.taskCalendarSyncService.deleteTaskFromCalendar(task);
		if (deleted) {
			return true;
		}

		tasknotesLogger.warn(
			"Failed to delete archived task from Google Calendar during archive:",
			{
				category: "provider",
				operation: "delete-archived-task-google-calendar-archive",
				details: { taskPath: task.path, eventId: task.googleCalendarEventId },
			}
		);
		return false;
	}

	private translate(key: MessageDescriptor, variables?: InterpolationValues): string {
		return this.plugin.i18n.translate(key, variables);
	}

	/**
	 * Set webhook notifier for triggering webhook events
	 * Called after HTTPAPIService is initialized to avoid circular dependencies
	 */
	setWebhookNotifier(notifier: IWebhookNotifier): void {
		this.webhookNotifier = notifier;
		this.taskCreationService.setWebhookNotifier(notifier);
		this.taskUpdateService.setWebhookNotifier(notifier);
	}

	/**
	 * Set auto-archive service for handling automatic archiving
	 */
	setAutoArchiveService(service: AutoArchiveService): void {
		this.autoArchiveService = service;
		this.taskUpdateService.setAutoArchiveService(service);
	}

	private normalizeStatusValue(value: unknown): string {
		if (typeof value === "boolean") return value ? "true" : "false";
		if (typeof value === "string") return value;
		if (typeof value === "number") return String(value);
		return "";
	}

	private getCompletionDateForTask(task: TaskInfo): string {
		// Record the real completion date, matching non-recurring task behavior.
		// Which occurrence was fulfilled is tracked separately on the parent's
		// complete_instances (see buildMaterializedOccurrenceCompletePlan). #2125
		return getCurrentDateString();
	}

	/**
	 * Process a folder path template with task and date variables
	 *
	 * This method enables dynamic folder creation by replacing template variables
	 * with actual values from the task data and current date.
	 *
	 * Supported task variables:
	 * - {{context}} - First context from the task's contexts array
	 * - {{project}} - First project from the task's projects array
	 * - {{contexts}} - All contexts joined by `/`
	 * - {{projects}} - All projects joined by `/`
	 * - {{priority}} - Task priority (e.g., "high", "medium", "low")
	 * - {{status}} - Task status (e.g., "todo", "in-progress", "done")
	 * - {{title}} - Task title (sanitized for folder names)
	 *
	 * Supported date variables:
	 * - {{year}} - Current year (e.g., "2025")
	 * - {{month}} - Current month with leading zero (e.g., "08")
	 * - {{day}} - Current day with leading zero (e.g., "15")
	 * - {{date}} - Full current date (e.g., "2025-08-15")
	 *
	 * @param folderTemplate - The template string with variables to process
	 * @param taskData - Optional task data for variable substitution
	 * @param date - Date to use for date variables (defaults to current date)
	 * @returns Processed folder path with variables replaced
	 *
	 * @example
	 * processFolderTemplate("Tasks/{{year}}/{{month}}", taskData)
	 * // Returns: "Tasks/2025/08"
	 *
	 * @example
	 * processFolderTemplate("{{project}}/{{priority}}", taskData)
	 * // Returns: "ProjectName/high"
	 */
	private processFolderTemplate(
		folderTemplate: string,
		taskData?: TaskCreationData,
		date: Date = vaultDate(),
		currentNote?: FolderTemplateOptions["currentNote"]
	): string {
		// Convert TaskCreationData to TaskTemplateData
		const templateData: TaskTemplateData | undefined = taskData
			? {
					title: taskData.title,
					priority: taskData.priority,
					status: taskData.status,
					contexts: taskData.contexts,
					projects: taskData.projects,
					due: taskData.due,
					scheduled: taskData.scheduled,
				}
			: undefined;

		// Use the shared folder template processor utility
		return processFolderTemplate(folderTemplate, {
			date,
			taskData: templateData,
			currentNote,
			extractProjectBasename: (project) => this.extractProjectBasename(project),
			extractProjectFilePath: (project) => this.extractProjectFilePath(project),
		});
	}

	/**
	 * Create a new task file with all the necessary setup
	 * This is the central method for task creation used by all components
	 *
	 * @param taskData - The task data to create
	 * @param options - Optional settings for task creation
	 * @param options.applyDefaults - Whether to apply task creation defaults. Set to false for imports (e.g., ICS events) that shouldn't have defaults applied. Defaults to true.
	 */
	async createTask(
		taskData: TaskCreationData,
		options: { applyDefaults?: boolean; applyTemplate?: boolean; targetFolder?: string } = {}
	): Promise<{ file: TFile; taskInfo: TaskInfo }> {
		const result = await this.taskCreationService.createTask(taskData, options);
		await this.seedInitialOccurrence(result.taskInfo);
		return result;
	}

	/**
	 * Apply template to task (both frontmatter and body) if enabled in settings
	 */
	private async applyTemplate(
		taskData: TaskCreationData
	): Promise<{ frontmatter: Record<string, unknown>; body: string }> {
		const defaults = this.plugin.settings.taskCreationDefaults;

		// Check if body template is enabled and configured
		if (!defaults.useBodyTemplate || !defaults.bodyTemplate?.trim()) {
			// No template configured, return empty frontmatter and details as body
			return {
				frontmatter: {},
				body: taskData.details?.trim() || "",
			};
		}

		try {
			// Normalize the template path and ensure it has .md extension
			let templatePath = normalizePath(defaults.bodyTemplate.trim());
			if (!templatePath.endsWith(".md")) {
				templatePath += ".md";
			}

			// Try to load the template file
			const templateFile = this.plugin.app.vault.getAbstractFileByPath(templatePath);
			if (templateFile instanceof TFile) {
				const templateContent = await this.plugin.app.vault.read(templateFile);

				// Prepare task data for template variables (with all final values)
				const templateTaskData: TemplateData = {
					title: taskData.title || "",
					priority: taskData.priority || "",
					status: taskData.status || "",
					contexts: Array.isArray(taskData.contexts) ? taskData.contexts : [],
					tags: Array.isArray(taskData.tags) ? taskData.tags : [],
					timeEstimate: taskData.timeEstimate || 0,
					dueDate: taskData.due || "",
					scheduledDate: taskData.scheduled || "",
					details: taskData.details || "",
					parentNote: taskData.parentNote || "",
				};

				// Process the complete template (frontmatter + body)
				return processTemplate(templateContent, templateTaskData);
			} else {
				// Template file not found, log error and return details as-is

				tasknotesLogger.warn(`Task body template not found: ${templatePath}`, {
					category: "persistence",
					operation: "task-body-template-not-found",
				});
				publishUserNotice(
					this.plugin.emitter,
					this.translate(msg({ message: "Task body template not found: {path}", context: "services.task.notices.templateNotFound" }), { path: templatePath })
				);
				return {
					frontmatter: {},
					body: taskData.details?.trim() || "",
				};
			}
		} catch (error) {
			// Error reading template, log error and return details as-is
			tasknotesLogger.error("Error reading task body template:", {
				category: "persistence",
				operation: "reading-task-body-template",
				error: error,
			});
			publishUserNotice(
				this.plugin.emitter,
				this.translate(msg({ message: "Error reading task body template: {template}", context: "services.task.notices.templateReadError" }), {
					template: defaults.bodyTemplate,
				})
			);
			return {
				frontmatter: {},
				body: taskData.details?.trim() || "",
			};
		}
	}

	private getOccurrenceTemplateReference(parentTask: TaskInfo): string | null {
		const parentTemplate = parentTask.occurrence_template?.trim();
		if (parentTemplate) {
			return parentTemplate;
		}

		const defaults = this.plugin.settings.taskCreationDefaults;
		if (
			defaults.useOccurrenceBodyTemplate &&
			defaults.occurrenceBodyTemplate?.trim()
		) {
			return defaults.occurrenceBodyTemplate.trim();
		}

		return null;
	}

	private resolveTemplateFile(templateReference: string, sourcePath: string) {
		const linkPath = parseLinkToPath(templateReference).trim();
		if (!linkPath) {
			return null;
		}

		const resolvedFile =
			this.plugin.app.metadataCache.getFirstLinkpathDest?.(linkPath, sourcePath) ??
			this.plugin.app.metadataCache.getFirstLinkpathDest?.(
				linkPath.replace(/\.md$/i, ""),
				sourcePath
			) ??
			this.plugin.app.metadataCache.getFirstLinkpathDest?.(linkPath, "");
		if (resolvedFile instanceof TFile) {
			return resolvedFile;
		}

		const normalizedPath = normalizePath(linkPath);
		const candidatePaths = /\.md$/i.test(normalizedPath)
			? [normalizedPath]
			: [`${normalizedPath}.md`, normalizedPath];

		for (const candidatePath of candidatePaths) {
			const file = this.plugin.app.vault.getAbstractFileByPath(candidatePath);
			if (file instanceof TFile) {
				return file;
			}
		}

		return null;
	}

	private buildOccurrenceTemplateData(
		occurrenceTask: TaskInfo,
		parentTask: TaskInfo
	): TemplateData {
		return {
			title: occurrenceTask.title || parentTask.title || "",
			priority: occurrenceTask.priority || parentTask.priority || "",
			status: occurrenceTask.status || "",
			contexts: Array.isArray(occurrenceTask.contexts) ? occurrenceTask.contexts : [],
			tags: Array.isArray(occurrenceTask.tags) ? occurrenceTask.tags : [],
			timeEstimate: occurrenceTask.timeEstimate || 0,
			dueDate: occurrenceTask.due || "",
			scheduledDate: occurrenceTask.scheduled || "",
			details: occurrenceTask.details || "",
			parentNote: this.buildOccurrenceParentReference(parentTask),
		};
	}

	private extractTemplateCustomFrontmatter(
		frontmatter: Record<string, unknown>
	): Record<string, unknown> | undefined {
		const userFieldKeys = new Set(
			this.plugin.fieldMapper.getUserFields().map((field) => field.key)
		);
		const customFrontmatter: Record<string, unknown> = {};

		for (const [key, value] of Object.entries(frontmatter)) {
			if (
				key === "tags" ||
				userFieldKeys.has(key) ||
				this.plugin.fieldMapper.lookupMappingKey(key)
			) {
				continue;
			}
			customFrontmatter[key] = value;
		}

		return Object.keys(customFrontmatter).length > 0 ? customFrontmatter : undefined;
	}

	private buildOccurrenceTemplateTask(
		processedTemplate: ProcessedTemplate
	): {
		templateTask: Partial<TaskInfo>;
		customFrontmatter?: Record<string, unknown>;
	} {
		const mappedFrontmatter = this.plugin.fieldMapper.mapFromFrontmatter(
			processedTemplate.frontmatter,
			"",
			false
		);
		const body = processedTemplate.body.replace(/\r\n/g, "\n").trimEnd();
		const templateTask: Partial<TaskInfo> = { ...mappedFrontmatter };

		if (body.trim().length > 0) {
			templateTask.details = body;
		}

		return {
			templateTask,
			customFrontmatter: this.extractTemplateCustomFrontmatter(
				processedTemplate.frontmatter
			),
		};
	}

	private async resolveOccurrenceTemplate(
		parentTask: TaskInfo,
		baseOccurrenceTask: TaskInfo
	): Promise<OccurrenceTemplateResolution> {
		const templateReference = this.getOccurrenceTemplateReference(parentTask);
		if (!templateReference) {
			return { configured: false };
		}

		const templateFile = this.resolveTemplateFile(templateReference, parentTask.path);
		if (!templateFile) {
			tasknotesLogger.warn(`Occurrence note template not found: ${templateReference}`, {
				category: "persistence",
				operation: "occurrence-template-not-found",
			});
			publishUserNotice(
				this.plugin.emitter,
				this.translate(msg({ message: "Occurrence note template not found: {path}", context: "services.task.notices.occurrenceTemplateNotFound" }), {
					path: templateReference,
				})
			);
			return { configured: true };
		}

		try {
			const templateContent = await this.plugin.app.vault.read(templateFile);
			const processedTemplate = processTemplate(
				templateContent,
				this.buildOccurrenceTemplateData(baseOccurrenceTask, parentTask)
			);

			return {
				configured: true,
				...this.buildOccurrenceTemplateTask(processedTemplate),
			};
		} catch (error) {
			tasknotesLogger.error("Error reading occurrence note template:", {
				category: "persistence",
				operation: "reading-occurrence-template",
				error,
			});
			publishUserNotice(
				this.plugin.emitter,
				this.translate(msg({ message: "Error reading occurrence note template: {template}", context: "services.task.notices.occurrenceTemplateReadError" }), {
					template: templateReference,
				})
			);
			return { configured: true };
		}
	}

	/**
	 * Toggle the status of a task between completed and open
	 */
	async toggleStatus(
		task: TaskInfo,
		onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void
	): Promise<TaskInfo> {
		try {
			// Determine new status
			const isCurrentlyCompleted = this.plugin.statusManager.isCompletedStatus(task.status);
			const newStatus = isCurrentlyCompleted
				? this.plugin.settings.defaultTaskStatus // Revert to default open status
				: this.plugin.statusManager.getCompletedStatuses()[0] || "done"; // Set to first completed status

			return onRecurringParentUpdated
				? await this.updateProperty(task, "status", newStatus, { onRecurringParentUpdated })
				: await this.updateProperty(task, "status", newStatus);
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			tasknotesLogger.error("Error toggling task status:", {
				category: "persistence",
				operation: "toggling-task-status",
				details: {
					stack: error instanceof Error ? error.stack : undefined,
					taskPath: task.path,
					currentStatus: task.status,
				},
				error: errorMessage,
			});

			throw new Error(`Failed to toggle task status: ${errorMessage}`);
		}
	}

	/** Apply a calendar plan once, without generic recurrence advancement or duplicate clearing. */
	async applyCalendarEdit(
		task: TaskInfo,
		entry: CalendarEntry,
		change: CalendarChange,
		timezone: string,
		options: {
			now?: string;
			resizeFromStart?: boolean;
			confirmClearInstances?: (cleared: { complete: string[]; skipped: string[] }) => Promise<boolean>;
		} = {}
	): Promise<TaskInfo | null> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) throw new Error(`Cannot find task file: ${task.path}`);
		const freshTask = await this.plugin.cacheManager.getTaskInfo(task.path);
		if (!freshTask) throw new Error(`Cannot read task: ${task.path}`);
		const input = {
			task: freshTask, entry, change, timezone,
			now: options.now ?? getCurrentTimestamp(),
			fieldMapping: this.plugin.fieldMapper.getMapping(),
		};
		// Reuse the model's scheduling rules and duration rules in one note write.
		// Time entries already save both timestamps in their resize plan.
		const move = options.resizeFromStart && entry.type !== "timeEntry"
			? planCalendarEdit({ ...input, change: { ...change, kind: "drop" } })
			: null;
		const plan = planCalendarEdit({ ...input, task: move?.updatedTask ?? freshTask });
		const cleared = move?.clearedInstances ?? plan.clearedInstances;
		if ((cleared.complete.length || cleared.skipped.length)
			&& options.confirmClearInstances
			&& !await options.confirmClearInstances(cleared)) return null;
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			for (const operation of [...(move?.frontmatterPatch ?? []), ...plan.frontmatterPatch]) {
				if (operation.op === "delete") delete frontmatter[operation.field];
				else frontmatter[operation.field] = operation.value;
			}
		});
		// Calendar gestures never change status or materialize occurrences. Reuse the
		// cache/event/webhook/provider effects, but not recurrence activation/seeding.
		await runTaskPropertyChangeSideEffects({
			cacheManager: this.plugin.cacheManager,
			emitter: this.plugin.emitter,
			statusManager: this.plugin.statusManager,
			taskCalendarSyncService: this.plugin.taskCalendarSyncService,
			webhookNotifier: this.webhookNotifier,
			normalizeStatusValue: value => this.normalizeStatusValue(value),
		}, {
			file, originalTask: freshTask, updatedTask: plan.updatedTask,
			property: "dateModified", oldValue: freshTask.dateModified, newValue: plan.dateModified,
		});
		return plan.updatedTask;
	}

	/** Update one property through the normal task mutation flow. */
	async updateProperty(
		task: TaskInfo,
		property: keyof TaskInfo,
		value: unknown,
		options: {
			silent?: boolean;
			completionDate?: string;
			onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void;
			confirmClearInstances?: (cleared: {
				complete: string[];
				skipped: string[];
			}) => Promise<boolean>;
		} = {}
	): Promise<TaskInfo> {
		try {
			const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
			if (!(file instanceof TFile)) {
				throw new Error(`Cannot find task file: ${task.path}`);
			}

			// Get fresh task data to prevent overwrites
			const freshTask = (await this.plugin.cacheManager.getTaskInfo(task.path)) || task;

			// Only affects non-recurring status completions (the frontmatter write is
			// guarded by `property === "status" && !recurring`).
			const completionDateString =
				options.completionDate ?? this.getCompletionDateForTask(freshTask);

			// Step 1: Construct new state in memory using fresh data
			const updatePlan = buildTaskPropertyUpdatePlan({
				freshTask,
				property,
				value,
				currentTimestamp: getCurrentTimestamp(),
				currentDateString: completionDateString,
				normalizeStatusValue: (candidate) => this.normalizeStatusValue(candidate),
				isCompletedStatus: (status) => this.plugin.statusManager.isCompletedStatus(status),
			});

			if (property === "scheduled") {
				applyRecurringMoveForScheduledChange(freshTask, updatePlan.updatedTask);
				applyGoogleCalendarRecurringExceptionForScheduledChange(
					freshTask,
					updatePlan.normalizedValue,
					updatePlan.updatedTask
				);
			}
			if (property === "recurrence" || property === "recurrence_anchor") {
				applyGoogleCalendarRecurringExceptionCleanup(updatePlan.updatedTask);
				clearRecurringMoveAfterSeriesChange(freshTask, updatePlan.updatedTask);
			}

			// Completion-anchored moves re-anchor the timeline and clear recorded instances
			// on or after the new date (YYYY-MM-DD lexicographic order is chronological).
			// Scheduled-anchored moves preserve other occurrences' history when the moved
			// occurrence keeps its rule identity in `recurrence_original_date`; only an
			// unmarked occurrence (such as a Google-synced or legacy off-pattern note)
			// clears a recorded landing day.
			let rescheduleClearedOccurrence = false;
			if (
				property === "scheduled" &&
				freshTask.recurrence &&
				typeof freshTask.scheduled === "string" &&
				typeof updatePlan.normalizedValue === "string" &&
				updatePlan.normalizedValue.length > 0
			) {
				const previousScheduledDateStr = getDatePart(freshTask.scheduled);
				const scheduledDateStr = getDatePart(updatePlan.normalizedValue);
				const scheduledDateChanged = previousScheduledDateStr !== scheduledDateStr;
				const isCompletionAnchored =
					(freshTask.recurrence_anchor || "scheduled") === "completion";
				const hasMoveIdentity = Boolean(
					updatePlan.updatedTask.recurrence_original_date ||
						getRecurringMoveOriginalDate(freshTask) === scheduledDateStr
				);
				const shouldClear = isCompletionAnchored
					? (d: string) => d >= scheduledDateStr
					: !hasMoveIdentity
						? (d: string) => d === scheduledDateStr
						: null;
				if (scheduledDateChanged && shouldClear) {
					const completeInstances = freshTask.complete_instances ?? [];
					const skippedInstances = freshTask.skipped_instances ?? [];
					const removedComplete = completeInstances.filter(shouldClear);
					const removedSkipped = skippedInstances.filter(shouldClear);
					if (removedComplete.length > 0 || removedSkipped.length > 0) {
						// Give the caller a chance to confirm the destructive clear before
						// anything is written; a false result aborts the whole reschedule.
						if (options.confirmClearInstances) {
							const proceed = await options.confirmClearInstances({
								complete: removedComplete,
								skipped: removedSkipped,
							});
							if (!proceed) {
								return freshTask;
							}
						}
						rescheduleClearedOccurrence = true;
						updatePlan.updatedTask.complete_instances = completeInstances.filter(
							(d) => !shouldClear(d)
						);
						updatePlan.updatedTask.skipped_instances = skippedInstances.filter(
							(d) => !shouldClear(d)
						);
					}
				}
			}

			// Step 2: Persist to file
			await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
				// Use field mapper to get the correct frontmatter property name
				const fieldName = resolveTaskPropertyFrontmatterField(
					this.plugin.fieldMapper,
					property
				);
				const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
				const completedDateField = this.plugin.fieldMapper.toUserField("completedDate");
				applyTaskPropertyFrontmatterChange({
					frontmatter,
					property,
					fieldName,
					rawValue: value,
					normalizedValue: updatePlan.normalizedValue,
					dateModified: updatePlan.dateModified,
					dateModifiedField,
					completedDateField,
					isRecurring: !!freshTask.recurrence,
					normalizeStatusValue: (candidate) => this.normalizeStatusValue(candidate),
					isCompletedStatus: (status) =>
						this.plugin.statusManager.isCompletedStatus(status),
					currentDateString: completionDateString,
				});
				// Clearing a field can remove the identifying property (for example `due` with
				// presence identification), which would stop the note being a task.
				if (this.plugin.settings.taskIdentificationMethod === "property") {
					applyPropertyTaskIdentifier(
						frontmatter,
						this.plugin.settings.taskPropertyName,
						this.plugin.settings.taskPropertyValue
					);
				}

				this.writeOptionalFrontmatterField(
					frontmatter,
					this.plugin.fieldMapper.toUserField("recurrenceOriginalDate"),
					updatePlan.updatedTask.recurrence_original_date
				);
				if (
					property === "scheduled" &&
					freshTask.recurrence !== updatePlan.updatedTask.recurrence
				) {
					frontmatter[this.plugin.fieldMapper.toUserField("recurrence")] =
						updatePlan.updatedTask.recurrence;
				}
				this.writeOptionalFrontmatterField(
					frontmatter,
					this.plugin.fieldMapper.toUserField("googleCalendarExceptionOriginalScheduled"),
					updatePlan.updatedTask.googleCalendarExceptionOriginalScheduled
				);
				this.writeOptionalFrontmatterField(
					frontmatter,
					this.plugin.fieldMapper.toUserField("googleCalendarMovedOriginalDates"),
					updatePlan.updatedTask.googleCalendarMovedOriginalDates
				);

				if (rescheduleClearedOccurrence) {
					this.writeOptionalFrontmatterField(
						frontmatter,
						this.plugin.fieldMapper.toUserField("completeInstances"),
						updatePlan.updatedTask.complete_instances
					);
					this.writeOptionalFrontmatterField(
						frontmatter,
						this.plugin.fieldMapper.toUserField("skippedInstances"),
						updatePlan.updatedTask.skipped_instances
					);
				}
			});

			// Step 3: Run post-write side effects (cache, events, webhooks, calendar, auto-archive)
			await this.applyPropertyChangeSideEffects(
				file,
				freshTask,
				updatePlan.updatedTask,
				property,
				freshTask[property],
				updatePlan.normalizedValue,
				options.onRecurringParentUpdated
			);

			// Step 4: Return authoritative data
			return updatePlan.updatedTask;
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);

			tasknotesLogger.error("Error updating task property:", {
				category: "persistence",
				operation: "updating-task-property",
				details: {
					stack: error instanceof Error ? error.stack : undefined,
					taskPath: task.path,
					property,
					value,
				},
				error: errorMessage,
			});

			throw new Error(`Failed to update task property: ${errorMessage}`);
		}
	}

	/**
	 * Run all post-write side effects for a property change WITHOUT performing a
	 * frontmatter write. This includes: cache update, EVENT_TASK_UPDATED,
	 * dependent-task UI refresh, webhooks, Google Calendar sync, auto-archive,
	 * and materialized occurrence parent reconciliation.
	 *
	 * Callers are responsible for having already persisted the change to frontmatter.
	 */
	async applyPropertyChangeSideEffects(
		file: TFile,
		originalTask: TaskInfo,
		updatedTask: TaskInfo,
		property: keyof TaskInfo,
		oldValue: unknown,
		newValue: unknown,
		onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void,
		restoringReceipt = false
	): Promise<void> {
		await runTaskPropertyChangeSideEffects(
			{
				cacheManager: this.plugin.cacheManager,
				emitter: this.plugin.emitter,
				statusManager: this.plugin.statusManager,
				taskCalendarSyncService: this.plugin.taskCalendarSyncService,
				webhookNotifier: this.webhookNotifier,
				autoArchiveService: this.autoArchiveService,
				normalizeStatusValue: (value) => this.normalizeStatusValue(value),
			},
			{
				file,
				originalTask,
				updatedTask,
				property,
				oldValue,
				newValue,
				cacheAlreadyUpdated: restoringReceipt,
			}
		);

		if (restoringReceipt) return;
		await this.seedInitialOccurrence(updatedTask, originalTask);

		// Direct file edits and bulk property writes must reconcile occurrence
		// parents just like updateProperty, without repeating the occurrence write.
		await this.reconcileMaterializedOccurrenceStatusChange(
			originalTask,
			updatedTask,
			property,
			oldValue,
			newValue,
			onRecurringParentUpdated
		);
	}

	/** Seed only on activation; never backfill history or restart an exhausted series. */
	private async seedInitialOccurrence(task: TaskInfo, previous?: TaskInfo): Promise<void> {
		if (
			!task.recurrence || task.recurrence_parent || task.archived ||
			task.occurrence_materialization !== "on_completion" ||
			(previous?.recurrence && previous.occurrence_materialization === "on_completion")
		) {
			return;
		}
		const next = getNextUncompletedOccurrence(task);
		if (next) {
			try {
				await this.materializeOccurrence(task, next);
			} catch (error) {
				// The parent is already saved. Do not report its creation as failed,
				// which could cause callers to create a second parent on retry.
				tasknotesLogger.warn("Failed to create first occurrence:", {
					category: "persistence",
					operation: "seed-initial-occurrence",
					error,
				});
				publishUserNotice(this.plugin.emitter, uiText(msg({ message: "Task saved, but its first occurrence could not be created. Use Create occurrence to retry.", context: "services/TaskService: TaskService.seedInitialOccurrence display" })));
			}
		}
	}

	async materializeOccurrence(
		parentTask: TaskInfo,
		targetDate: string | Date,
		overrides: Partial<TaskInfo> = {}
	): Promise<TaskInfo> {
		const freshParent =
			(await this.plugin.cacheManager.getTaskInfo(parentTask.path)) || parentTask;
		const requested =
			typeof targetDate === "string"
				? targetDate.slice(0, 10)
				: formatDateForStorage(targetDate);
		const date = resolveRecurringMoveDate(freshParent, requested);
		const key = JSON.stringify([freshParent.path, date]);
		const pending = this.occurrenceMaterializations.get(key);
		if (pending) return pending;
		const operation = this.materializeOccurrenceUnlocked(freshParent, date, overrides);
		this.occurrenceMaterializations.set(key, operation);
		try {
			return await operation;
		} finally {
			this.occurrenceMaterializations.delete(key);
		}
	}

	private async materializeOccurrenceUnlocked(
		parentTask: TaskInfo,
		targetDate: string | Date,
		overrides: Partial<TaskInfo> = {}
	): Promise<TaskInfo> {
		const freshParent =
			(await this.plugin.cacheManager.getTaskInfo(parentTask.path)) || parentTask;
		if (!freshParent.recurrence) {
			throw new Error("Task is not recurring");
		}

		const existingOccurrences = await this.plugin.cacheManager.getAllTasks();
		const occurrenceDate =
			typeof targetDate === "string"
				? targetDate.slice(0, 10)
				: formatDateForStorage(targetDate);
		const movedOverrides =
			getRecurringMoveOriginalDate(freshParent) === occurrenceDate
				? { scheduled: freshParent.scheduled, due: freshParent.due, ...overrides }
				: overrides;
		const basePlanInput = {
			parentTask: freshParent,
			targetDate,
			currentTimestamp: getCurrentTimestamp(),
			existingOccurrences,
			parentLink: this.buildOccurrenceParentReference(freshParent),
			defaultStatus: this.plugin.settings.defaultTaskStatus,
			defaultPriority: this.plugin.settings.defaultTaskPriority,
			overrides: movedOverrides,
		};
		const basePlan = buildMaterializeOccurrencePlan(basePlanInput);

		if (!basePlan.created && basePlan.existingOccurrence) {
			return basePlan.existingOccurrence;
		}

		const occurrenceTemplate = await this.resolveOccurrenceTemplate(
			freshParent,
			basePlan.occurrenceTask as TaskInfo
		);
		const plan =
			occurrenceTemplate.templateTask || occurrenceTemplate.customFrontmatter
				? buildMaterializeOccurrencePlan({
						...basePlanInput,
						templateTask: occurrenceTemplate.templateTask,
					})
				: basePlan;

		const taskData: TaskCreationData = {
			...(plan.occurrenceTask as Partial<TaskInfo>),
			creationContext: "api",
			customFrontmatter: occurrenceTemplate.customFrontmatter,
			occurrenceFilenameTemplate: this.resolveOccurrenceFilenameTemplate(freshParent),
		};
		const { taskInfo } = await this.createTask(taskData, {
			applyDefaults: false,
			applyTemplate: !occurrenceTemplate.configured,
		});
		return taskInfo;
	}

	/**
	 * Resolves the filename template for a materialized occurrence (#2126):
	 * the parent's frontmatter override property wins over the global setting.
	 * Returns undefined when no non-empty template applies (legacy naming).
	 */
	private resolveOccurrenceFilenameTemplate(parentTask: TaskInfo): string | undefined {
		try {
			const propertyName =
				this.plugin.settings.occurrenceFilenameTemplateProperty?.trim() ||
				"occurrenceFilenameTemplate";
			const parentFile = this.plugin.app.vault.getAbstractFileByPath(parentTask.path);
			const frontmatter = parentFile instanceof TFile
				? this.plugin.app.metadataCache.getFileCache(parentFile)?.frontmatter
				: undefined;
			const override = frontmatter?.[propertyName];
			const template =
				typeof override === "string" && override.trim()
					? override
					: this.plugin.settings.occurrenceFilenameTemplate;
			return typeof template === "string" && template.trim() ? template : undefined;
		} catch (error) {
			tasknotesLogger.warn("Failed to resolve occurrence filename template:", {
				category: "persistence",
				operation: "resolving-occurrence-filename-template",
				error,
			});
			return this.plugin.settings.occurrenceFilenameTemplate?.trim() || undefined;
		}
	}

	async findMaterializedOccurrence(
		parentTask: TaskInfo,
		targetDate: string | Date
	): Promise<TaskInfo | undefined> {
		const freshParent =
			(await this.plugin.cacheManager.getTaskInfo(parentTask.path)) || parentTask;
		if (!freshParent.recurrence) {
			return undefined;
		}

		const dateStr = resolveRecurringMoveDate(
			freshParent,
			typeof targetDate === "string"
				? targetDate.slice(0, 10)
				: formatDateForStorage(targetDate)
		);
		const existingOccurrences = await this.plugin.cacheManager.getAllTasks();
		return findMaterializedOccurrence(
			existingOccurrences,
			freshParent,
			dateStr,
			this.buildOccurrenceParentReference(freshParent)
		);
	}

	async toggleRecurringTaskCompleteWithOccurrenceNotes(
		task: TaskInfo,
		date?: Date,
		onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void,
		options: RecurringCompletionOptions = {}
	): Promise<TaskInfo> {
		const freshTask = (await this.plugin.cacheManager.getTaskInfo(task.path)) || task;
		if (!freshTask.recurrence) {
			throw new Error("Task is not recurring");
		}
		if (options.onlyIf && !options.onlyIf(freshTask)) {
			return freshTask;
		}

		const targetDate = this.getRecurringTaskActionDate(freshTask, date);
		const dateStr = formatDateForStorage(targetDate);
		const existingOccurrence = await this.findMaterializedOccurrence(freshTask, targetDate);
		if (existingOccurrence) {
			if (
				options.onlyIf &&
				this.plugin.statusManager.isCompletedStatus(existingOccurrence.status)
			) {
				return existingOccurrence;
			}
			return onRecurringParentUpdated
				? this.toggleStatus(existingOccurrence, onRecurringParentUpdated)
				: this.toggleStatus(existingOccurrence);
		}

		if (!this.hasRecurringInstanceAt(freshTask, targetDate)) {
			return freshTask;
		}

		const completeInstances = Array.isArray(freshTask.complete_instances)
			? freshTask.complete_instances.filter(
					(entry): entry is string => typeof entry === "string"
				)
			: [];
		if (
			freshTask.occurrence_materialization === "on_completion" &&
			!completeInstances.includes(dateStr)
		) {
			const occurrence = await this.materializeOccurrence(freshTask, targetDate);
			return onRecurringParentUpdated
				? this.toggleStatus(occurrence, onRecurringParentUpdated)
				: this.toggleStatus(occurrence);
		}

		return this.toggleRecurringTaskComplete(freshTask, targetDate, options);
	}

	async getMaterializedOccurrenceParent(occurrenceTask: TaskInfo): Promise<TaskInfo | null> {
		const freshOccurrence =
			(await this.plugin.cacheManager.getTaskInfo(occurrenceTask.path)) || occurrenceTask;
		return this.resolveOccurrenceParentTask(freshOccurrence);
	}

	async skipMaterializedOccurrence(
		occurrenceTask: TaskInfo,
		skippedStatus = this.getDefaultSkippedOccurrenceStatus()
	): Promise<TaskInfo> {
		const freshOccurrence =
			(await this.plugin.cacheManager.getTaskInfo(occurrenceTask.path)) || occurrenceTask;
		const parentTask = await this.resolveOccurrenceParentTask(freshOccurrence);
		if (!parentTask) {
			throw new Error("Cannot resolve occurrence parent");
		}

		const plan = buildMaterializedOccurrenceSkipPlan({
			occurrenceTask: freshOccurrence,
			parentTask: this.withRecurrenceStart(parentTask),
			skippedStatus,
			currentTimestamp: getCurrentTimestamp(),
			maintainDueDateOffsetInRecurring: this.plugin.settings.maintainDueDateOffsetInRecurring,
		});

		const updatedOccurrence = await this.persistTaskInfoUpdates(
			freshOccurrence,
			plan.occurrenceUpdates,
			"skip-materialized-occurrence"
		);
		const updatedParent = await this.persistOccurrenceParentUpdates(
			parentTask,
			plan.parentUpdates,
			"reconcile-skipped-materialized-occurrence-parent"
		);

		if (plan.materializeNextDate) {
			try {
				await this.materializeOccurrence(updatedParent, plan.materializeNextDate);
			} catch (materializeError) {
				tasknotesLogger.warn("Failed to materialize next occurrence after skip:", {
					category: "persistence",
					operation: "materialize-next-occurrence-after-skip",
					details: {
						parentPath: updatedParent.path,
						nextDate: plan.materializeNextDate,
					},
					error: materializeError,
				});
			}
		}

		return updatedOccurrence;
	}

	async unskipMaterializedOccurrence(occurrenceTask: TaskInfo): Promise<TaskInfo> {
		const freshOccurrence =
			(await this.plugin.cacheManager.getTaskInfo(occurrenceTask.path)) || occurrenceTask;
		const parentTask = await this.resolveOccurrenceParentTask(freshOccurrence);
		if (!parentTask) {
			throw new Error("Cannot resolve occurrence parent");
		}

		const plan = buildMaterializedOccurrenceUnskipPlan({
			occurrenceTask: freshOccurrence,
			parentTask: this.withRecurrenceStart(parentTask),
			activeStatus: this.plugin.settings.defaultTaskStatus,
			currentTimestamp: getCurrentTimestamp(),
		});

		const updatedOccurrence = await this.persistTaskInfoUpdates(
			freshOccurrence,
			plan.occurrenceUpdates,
			"unskip-materialized-occurrence"
		);
		await this.persistOccurrenceParentUpdates(
			parentTask,
			plan.parentUpdates,
			"reconcile-unskipped-materialized-occurrence-parent"
		);
		return updatedOccurrence;
	}

	private getDefaultSkippedOccurrenceStatus(): string | undefined {
		return this.plugin.settings.customStatuses.find((status) => status.isSkipped)?.value;
	}

	private async reconcileMaterializedOccurrenceStatusChange(
		originalOccurrence: TaskInfo,
		updatedOccurrence: TaskInfo,
		property: keyof TaskInfo,
		oldValue: unknown,
		newValue: unknown,
		onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void
	): Promise<void> {
		if (property !== "status" || !isMaterializedOccurrenceTask(updatedOccurrence)) {
			return;
		}

		const wasCompleted = this.plugin.statusManager.isCompletedStatus(
			this.normalizeStatusValue(oldValue)
		);
		const isCompleted = this.plugin.statusManager.isCompletedStatus(
			this.normalizeStatusValue(newValue)
		);
		if (wasCompleted === isCompleted) {
			return;
		}

		const parentTask = await this.resolveOccurrenceParentTask(updatedOccurrence);
		if (!parentTask) {
			tasknotesLogger.warn("Could not resolve materialized occurrence parent:", {
				category: "persistence",
				operation: "resolve-materialized-occurrence-parent",
				details: {
					taskPath: updatedOccurrence.path,
					parent: updatedOccurrence.recurrence_parent,
				},
			});
			return;
		}

		const currentTimestamp = getCurrentTimestamp();
		let plan = isCompleted
			? buildMaterializedOccurrenceCompletePlan({
					occurrenceTask: updatedOccurrence,
					parentTask: this.withRecurrenceStart(parentTask),
					completedStatus: this.normalizeStatusValue(newValue),
					currentTimestamp,
					completionDate:
						updatedOccurrence.completedDate || getCurrentDateString(),
					maintainDueDateOffsetInRecurring:
						this.plugin.settings.maintainDueDateOffsetInRecurring,
				})
			: buildMaterializedOccurrenceUncompletePlan({
					occurrenceTask: originalOccurrence,
					parentTask: this.withRecurrenceStart(parentTask),
					activeStatus: this.normalizeStatusValue(newValue),
					currentTimestamp,
				});

		if (isCompleted) {
			plan = this.adjustRescheduledOccurrenceCompletionProgression(
				plan,
				updatedOccurrence,
				parentTask,
				currentTimestamp
			);
		}

		const updatedParent = await this.persistOccurrenceParentUpdates(
			parentTask,
			plan.parentUpdates,
			"reconcile-materialized-occurrence-parent",
			onRecurringParentUpdated
		);

		if (isCompleted && this.webhookNotifier) {
			try {
				await this.webhookNotifier.triggerWebhook("recurring.instance.completed", {
					task: updatedParent,
					occurrence: updatedOccurrence,
					date: plan.targetDate,
				});
			} catch (webhookError) {
				tasknotesLogger.warn("Failed to trigger materialized occurrence webhook:", {
					category: "provider",
					operation: "trigger-materialized-occurrence-webhook",
					error: webhookError,
				});
			}
		}

		if (isCompleted && plan.materializeNextDate) {
			try {
				await this.materializeOccurrence(updatedParent, plan.materializeNextDate);
			} catch (materializeError) {
				tasknotesLogger.warn("Failed to materialize next occurrence after completion:", {
					category: "persistence",
					operation: "materialize-next-occurrence-after-completion",
					details: {
						parentPath: updatedParent.path,
						nextDate: plan.materializeNextDate,
					},
					error: materializeError,
				});
			}
		}
	}

	private adjustRescheduledOccurrenceCompletionProgression(
		plan: MaterializedOccurrenceStatusPlan,
		occurrenceTask: TaskInfo,
		parentTask: TaskInfo,
		currentTimestamp: string
	): MaterializedOccurrenceStatusPlan {
		const progressionDate = this.getRescheduledOccurrenceProgressionDate(occurrenceTask);
		if (!progressionDate || typeof parentTask.recurrence !== "string") {
			return plan;
		}

		const recurrence =
			typeof plan.updatedParentTask.recurrence === "string"
				? plan.updatedParentTask.recurrence
				: parentTask.recurrence;
		const recurrenceAnchor = plan.updatedParentTask.recurrence_anchor || "scheduled";
		if (recurrenceAnchor === "completion") {
			return plan;
		}

		const nextDates = updateToNextScheduledOccurrence(
			{
				...plan.updatedParentTask,
				recurrence,
				scheduled: occurrenceTask.scheduled || progressionDate,
				due: occurrenceTask.due ?? parentTask.due,
			},
			this.plugin.settings.maintainDueDateOffsetInRecurring,
			{ minOccurrenceDate: progressionDate }
		);

		const parentUpdates: Partial<TaskInfo> = {
			...plan.parentUpdates,
			recurrence,
			dateModified: currentTimestamp,
		};
		if (nextDates.scheduled) {
			parentUpdates.scheduled = nextDates.scheduled;
		} else {
			delete parentUpdates.scheduled;
		}
		if (nextDates.due) {
			parentUpdates.due = nextDates.due;
		} else {
			delete parentUpdates.due;
		}

		const updatedParentTask: TaskInfo = { ...parentTask, ...parentUpdates };
		const materializeNextDate = plan.materializeNextDate
			? getDatePart(updatedParentTask.scheduled || "")
			: undefined;

		return {
			...plan,
			updatedParentTask,
			parentUpdates,
			parentFields: taskInfoToSpecFields(parentUpdates),
			materializeNextDate: materializeNextDate || undefined,
			changed: true,
		};
	}

	/**
	 * The model's occurrence plans add DTSTART themselves with a strict parser that rejects
	 * minute-precision times ("2025-12-30T09:00"), so add it here through the app's
	 * normalizing wrapper first. Only the recurrence changes; scheduled keeps its format. #2328
	 */
	private withRecurrenceStart(task: TaskInfo): TaskInfo {
		if (typeof task.recurrence !== "string" || !task.recurrence || task.recurrence.includes("DTSTART:")) {
			return task;
		}
		const recurrence = addDTSTARTToRecurrenceRule(task);
		return recurrence ? { ...task, recurrence } : task;
	}

	private getRescheduledOccurrenceProgressionDate(occurrenceTask: TaskInfo): string | null {
		const occurrenceDate = this.getSafeDatePart(occurrenceTask.occurrence_date);
		const scheduledDate = this.getSafeDatePart(occurrenceTask.scheduled);
		if (!occurrenceDate || !scheduledDate || scheduledDate <= occurrenceDate) {
			return null;
		}

		return scheduledDate;
	}

	private getSafeDatePart(value: string | undefined): string {
		if (!value) {
			return "";
		}

		try {
			return getDatePart(value);
		} catch {
			return "";
		}
	}

	private async resolveOccurrenceParentTask(occurrenceTask: TaskInfo): Promise<TaskInfo | null> {
		if (!occurrenceTask.recurrence_parent) {
			return null;
		}

		const linkPath = parseLinkToPath(occurrenceTask.recurrence_parent);
		const candidates = new Set<string>([linkPath]);
		if (linkPath && !linkPath.endsWith(".md")) {
			candidates.add(`${linkPath}.md`);
		}

		for (const candidate of candidates) {
			const task = await this.plugin.cacheManager.getTaskInfo(candidate);
			if (task) {
				return task;
			}
		}

		const resolved = this.plugin.app.metadataCache.getFirstLinkpathDest?.(
			linkPath,
			occurrenceTask.path
		);
		if (resolved instanceof TFile) {
			return await this.plugin.cacheManager.getTaskInfo(resolved.path);
		}

		return null;
	}

	private buildOccurrenceParentReference(parentTask: TaskInfo): string {
		// Occurrences may be created in any folder. Shortest links generated before
		// creation can become ambiguous when the occurrence shares its parent's name.
		if (this.plugin.settings.useFrontmatterMarkdownLinks) {
			return `[${parentTask.title}](<${encodeURI(parentTask.path).replace(/\(/g, "%28").replace(/\)/g, "%29")}>)`;
		}
		return `[[${parentTask.path.replace(/\.md$/i, "")}]]`;
	}

	private applyModelTaskUpdatesToFrontmatter(
		frontmatter: Record<string, unknown>,
		updates: Partial<TaskInfo>
	): void {
		const patch = taskInfoUpdatesToFrontmatterPatch(
			updates,
			this.plugin.fieldMapper.getMapping()
		);
		for (const operation of patch) {
			if (operation.op === "delete") {
				delete frontmatter[operation.field];
			} else {
				frontmatter[operation.field] = operation.value;
			}
		}
		// The shared model's patch mapper predates this optional app field.
		if (Object.prototype.hasOwnProperty.call(updates, "recurrence_original_date")) {
			this.writeOptionalFrontmatterField(
				frontmatter,
				this.plugin.fieldMapper.toUserField("recurrenceOriginalDate"),
				updates.recurrence_original_date
			);
		}
	}

	/** Save an occurrence's change to its parent, which may end or reopen a bounded series. */
	private async persistOccurrenceParentUpdates(
		parentTask: TaskInfo,
		parentUpdates: Partial<TaskInfo>,
		operation: string,
		onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void
	): Promise<TaskInfo> {
		const plannedParent: TaskInfo = { ...parentTask, ...parentUpdates };
		applySeriesEndStatus(plannedParent, parentTask, this.getSeriesEndStatuses(parentTask));
		const updatedParent = await this.persistTaskInfoUpdates(
			parentTask,
			plannedParent.status === parentTask.status
				? parentUpdates
				: { ...parentUpdates, status: plannedParent.status },
			operation
		);
		// Capture the exact transition before asynchronous auto-archive/webhooks/
		// materialization can allow unrelated parent edits to reach the live cache.
		onRecurringParentUpdated?.(parentTask, updatedParent);
		await this.applySeriesEndAutoArchive(parentTask, updatedParent);
		return updatedParent;
	}

	private async persistTaskInfoUpdates(
		task: TaskInfo,
		updates: Partial<TaskInfo>,
		operation: string
	): Promise<TaskInfo> {
		if (Object.keys(updates).length === 0) {
			return task;
		}

		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		const persistedUpdates = { ...updates };
		const updatedTask: TaskInfo = { ...task, ...updates };
		const pendingOriginal = getRecurringMoveOriginalDate(task);
		if (pendingOriginal && (updates.complete_instances || updates.skipped_instances)) {
			const processed =
				updatedTask.complete_instances?.includes(pendingOriginal) ||
				updatedTask.skipped_instances?.includes(pendingOriginal);
			if (processed) {
				resolveRecurringMoveAfterAction(task, updatedTask, Boolean(updates.scheduled));
			} else {
				// Completing a different projected occurrence must not abandon the
				// pending moved commitment, even if their placement dates coincide.
				updatedTask.scheduled = task.scheduled;
				updatedTask.due = task.due;
				if ("scheduled" in updates) persistedUpdates.scheduled = task.scheduled;
				if ("due" in updates) persistedUpdates.due = task.due;
			}
			persistedUpdates.recurrence_original_date = updatedTask.recurrence_original_date;
		}
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			this.applyModelTaskUpdatesToFrontmatter(frontmatter, persistedUpdates);
		});

		try {
			if (this.plugin.cacheManager.waitForFreshTaskData) {
				await this.plugin.cacheManager.waitForFreshTaskData(file);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(task.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for model task updates:", {
				category: "stale-data",
				operation: "persist-model-task-updates-cache",
				details: { taskPath: task.path, sourceOperation: operation },
				error: cacheError,
			});
		}

		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: task.path,
			originalTask: task,
			updatedTask,
		});

		if (this.plugin.taskCalendarSyncService?.isEnabled()) {
			this.plugin.taskCalendarSyncService
				.updateTaskInCalendar(updatedTask, task)
				.catch((error) => {
					tasknotesLogger.warn("Failed to sync model task update to Google Calendar:", {
						category: "provider",
						operation: "sync-model-task-update-google-calendar",
						details: { taskPath: task.path, sourceOperation: operation },
						error,
					});
				});
		}

		return updatedTask;
	}

	/**
	 * Toggle the archive status of a task
	 */
	async toggleArchive(task: TaskInfo): Promise<TaskInfo> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		const archiveTag = this.plugin.fieldMapper.getMapping().archiveTag;
		const archivePlan = buildTaskArchiveState(task, archiveTag, getCurrentTimestamp());
		const { updatedTask, isCurrentlyArchived, dateModified } = archivePlan;

		// Step 2: Persist to file
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
			applyTaskArchiveFrontmatterChange({
				frontmatter,
				archiveTag,
				isCurrentlyArchived,
				dateModified,
				dateModifiedField,
			});
		});

		// Step 2.5: Move file based on archive operation and settings
		let movedFile = file;
		const movePlan = buildTaskArchiveMovePlan({
			isCurrentlyArchived,
			moveArchivedTasks: this.plugin.settings.moveArchivedTasks,
			archiveFolderTemplate: this.plugin.settings.archiveFolder,
			tasksFolderTemplate: this.plugin.settings.tasksFolder,
			fileName: file.name,
			taskData: {
				title: updatedTask.title || "",
				priority: updatedTask.priority,
				status: updatedTask.status,
				contexts: updatedTask.contexts,
				projects: updatedTask.projects,
			},
			processFolderTemplate: (folderTemplate, taskData) =>
				this.processFolderTemplate(folderTemplate, taskData),
		});
		if (movePlan) {
			try {
				await ensureFolderExists(this.plugin.app.vault, movePlan.destinationFolder);

				const existingFile = this.plugin.app.vault.getAbstractFileByPath(movePlan.newPath);
				if (existingFile) {
					throw new Error(
						`A file named "${file.name}" already exists in the ${movePlan.destinationKind} folder "${movePlan.destinationFolder}". Cannot move task to avoid overwriting existing file.`
					);
				}

				await this.plugin.app.fileManager.renameFile(file, movePlan.newPath);

				const resolvedMovedFile = this.plugin.app.vault.getAbstractFileByPath(
					movePlan.newPath
				);
				if (!(resolvedMovedFile instanceof TFile)) {
					throw new Error(`Failed to resolve moved task file: ${movePlan.newPath}`);
				}
				movedFile = resolvedMovedFile;
				updatedTask.path = movePlan.newPath;

				this.plugin.cacheManager.clearCacheEntry(task.path);
			} catch (moveError) {
				// If moving fails, show error but don't break the archive operation
				const errorMessage =
					moveError instanceof Error ? moveError.message : String(moveError);
				const operation = movePlan.operation;
				tasknotesLogger.error(`Error moving ${operation} task:`, {
					category: "persistence",
					operation: "moving",
					details: { value: errorMessage },
				});
				publishUserNotice(
					this.plugin.emitter,
					this.translate(msg({ message: "{operation, select, archiving {Failed to move archived task: {error}} unarchiving {Failed to move restored task: {error}} other {Failed to move task: {error}}}", context: "task archive move failure" }), {
						operation,
						error: displayError(errorMessage),
					})
				);
				// Continue with archive operation without moving the file
			}
		}

		let archiveCalendarCleanupComplete = true;
		if (this.plugin.taskCalendarSyncService?.isEnabled() && updatedTask.archived) {
			if (this.hasGoogleCalendarLinks(task)) {
				const archiveCalendarTask = this.createArchiveCalendarDeletionTask(
					task,
					updatedTask
				);
				archiveCalendarCleanupComplete =
					await this.deleteArchivedTaskFromCalendar(archiveCalendarTask);
				if (archiveCalendarCleanupComplete) {
					this.clearGoogleCalendarMetadata(updatedTask);
				}
			}
		}

		// Step 3: Wait for fresh data and update cache
		try {
			// Wait for the metadata cache to have the updated data
			if (movedFile instanceof TFile && this.plugin.cacheManager.waitForFreshTaskData) {
				await this.plugin.cacheManager.waitForFreshTaskData(movedFile);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(updatedTask.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for archived task:", {
				category: "stale-data",
				operation: "updating-cache-archived-task",
				error: cacheError,
			});
		}

		// Step 4: Notify system of change
		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: updatedTask.path,
			originalTask: task,
			updatedTask: updatedTask,
		});

		// Trigger webhook for archive/unarchive
		if (this.webhookNotifier) {
			try {
				if (updatedTask.archived) {
					await this.webhookNotifier.triggerWebhook("task.archived", {
						task: updatedTask,
					});
				} else {
					await this.webhookNotifier.triggerWebhook("task.unarchived", {
						task: updatedTask,
					});
				}
			} catch (error) {
				tasknotesLogger.warn("Failed to trigger webhook for task archive/unarchive:", {
					category: "provider",
					operation: "trigger-webhook-task-archive-unarchive",
					error: error,
				});
			}
		}

		// Sync to Google Calendar if enabled
		// Archiving removes from calendar (archived tasks aren't synced)
		// Unarchiving may re-add to calendar
		if (this.plugin.taskCalendarSyncService?.isEnabled()) {
			if (!updatedTask.archived) {
				// Task is being unarchived - sync it back if eligible
				this.plugin.taskCalendarSyncService
					.updateTaskInCalendar(updatedTask, task)
					.catch((error) => {
						tasknotesLogger.warn("Failed to sync unarchived task to Google Calendar:", {
							category: "provider",
							operation: "sync-unarchived-task-google-calendar",
							error: error,
						});
					});
			} else if (
				!archiveCalendarCleanupComplete &&
				this.hasGoogleCalendarLinks(updatedTask)
			) {
				tasknotesLogger.warn(
					"Archived task still has Google Calendar links and will need retry cleanup:",
					{
						category: "provider",
						operation:
							"archived-task-still-has-google-calendar-links-and-will-need-retry-cleanup",
						details: { value: updatedTask.path },
					}
				);
			}
		}

		// Step 5: Return authoritative data
		return updatedTask;
	}

	/**
	 * Start time tracking for a task
	 */
	private timeTrackingTransactions = new Map<string, Promise<unknown>>();

	private async withTimeTrackingLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
		const previous = this.timeTrackingTransactions.get(path) ?? Promise.resolve();
		const pending = previous.catch(() => {}).then(operation);
		this.timeTrackingTransactions.set(path, pending);
		try {
			return await pending;
		} finally {
			if (this.timeTrackingTransactions.get(path) === pending) {
				this.timeTrackingTransactions.delete(path);
			}
		}
	}

	async startTimeTracking(task: TaskInfo): Promise<TaskInfo> {
		return this.withTimeTrackingLock(task.path, () => this.startTimeTrackingLocked(task));
	}

	private async startTimeTrackingLocked(task: TaskInfo): Promise<TaskInfo> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		let updatedTask!: TaskInfo;
		// Validate and plan inside the vault's existing file lock, without nesting it.
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			const persistedTask = this.plugin.fieldMapper.mapFromFrontmatter(
				frontmatter,
				task.path,
				this.plugin.settings.storeTitleInFilename
			) as TaskInfo;
			if (persistedTask.timeEntries?.some((entry) => !entry.endTime)) {
				throw new Error("Time tracking is already active for this task");
			}
			const timeTrackingPlan = buildStartTimeTrackingPlan(
				persistedTask, getCurrentTimestamp(), new Date().toISOString()
			);
			const { newEntry } = timeTrackingPlan;
			const timeEntriesField = this.plugin.fieldMapper.toUserField("timeEntries");
			const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
			applyStartTimeTrackingFrontmatterChange({
				frontmatter,
				timeEntriesField,
				dateModifiedField,
				newEntry,
				dateModified: timeTrackingPlan.dateModified,
			});
			updatedTask = this.plugin.fieldMapper.mapFromFrontmatter(
				frontmatter,
				task.path,
				this.plugin.settings.storeTitleInFilename
			) as TaskInfo;
		});

		// Step 3: Wait for fresh data and update cache
		try {
			// Wait for the metadata cache to have the updated time entries
			if (this.plugin.cacheManager.waitForFreshTaskData) {
				await this.plugin.cacheManager.waitForFreshTaskData(file);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(task.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for time tracking start:", {
				category: "stale-data",
				operation: "updating-cache-time-tracking-start",
				error: cacheError,
			});
		}

		// Step 4: Notify system of change
		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: task.path,
			originalTask: task,
			updatedTask: updatedTask,
		});

		// Trigger webhook for time tracking start
		if (this.webhookNotifier) {
			try {
				await this.webhookNotifier.triggerWebhook("time.started", {
					task: updatedTask,
					session: updatedTask.timeEntries?.[updatedTask.timeEntries.length - 1],
				});
			} catch (error) {
				tasknotesLogger.warn("Failed to trigger webhook for time tracking start:", {
					category: "provider",
					operation: "trigger-webhook-time-tracking-start",
					error: error,
				});
			}
		}

		// Step 5: Return authoritative data
		return updatedTask;
	}

	/**
	 * Stop time tracking for a task
	 */
	async stopTimeTracking(task: TaskInfo, stopTime?: string, expectedStartTime?: string): Promise<TaskInfo> {
		return this.withTimeTrackingLock(task.path, () =>
			this.stopTimeTrackingLocked(task, stopTime, expectedStartTime)
		);
	}

	private async stopTimeTrackingLocked(task: TaskInfo, stopTime?: string, expectedStartTime?: string): Promise<TaskInfo> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		let updatedTask!: TaskInfo;
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			const persistedTask = this.plugin.fieldMapper.mapFromFrontmatter(
				frontmatter,
				task.path,
				this.plugin.settings.storeTitleInFilename
			) as TaskInfo;
			const activeSession = persistedTask.timeEntries?.find((entry) => !entry.endTime);
			if (!activeSession) {
				throw new Error("No active time tracking session for this task");
			}
			if (expectedStartTime !== undefined && activeSession.startTime !== expectedStartTime) {
				throw new Error("Active time tracking session has changed");
			}
			if (stopTime !== undefined && (
				!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(stopTime) ||
				!Number.isFinite(new Date(stopTime.slice(0, 10)).getTime()) ||
				new Date(stopTime.slice(0, 10)).toISOString().slice(0, 10) !== stopTime.slice(0, 10) ||
				!Number.isFinite(new Date(stopTime).getTime()) ||
				new Date(stopTime).getTime() < new Date(activeSession.startTime).getTime() ||
				new Date(stopTime).getTime() > Date.now()
			)) {
				throw new Error("Invalid time tracking stop timestamp");
			}
			const timeTrackingPlan = buildStopTimeTrackingPlan(
				persistedTask, activeSession, getCurrentTimestamp(), stopTime ?? new Date().toISOString()
			);
			const timeEntriesField = this.plugin.fieldMapper.toUserField("timeEntries");
			const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
			applyStopTimeTrackingFrontmatterChange({
				frontmatter,
				timeEntriesField,
				dateModifiedField,
				activeSession,
				stopTimestamp: timeTrackingPlan.stopTimestamp,
				dateModified: timeTrackingPlan.dateModified,
			});
			updatedTask = this.plugin.fieldMapper.mapFromFrontmatter(
				frontmatter,
				task.path,
				this.plugin.settings.storeTitleInFilename
			) as TaskInfo;
		});

		// Step 3: Wait for fresh data and update cache
		try {
			// Wait for the metadata cache to have the updated time entries
			if (this.plugin.cacheManager.waitForFreshTaskData) {
				await this.plugin.cacheManager.waitForFreshTaskData(file);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(task.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for time tracking stop:", {
				category: "stale-data",
				operation: "updating-cache-time-tracking-stop",
				error: cacheError,
			});
		}

		// Step 4: Notify system of change
		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: task.path,
			originalTask: task,
			updatedTask: updatedTask,
		});

		// Trigger webhook for time tracking stop
		if (this.webhookNotifier) {
			try {
				await this.webhookNotifier.triggerWebhook("time.stopped", {
					task: updatedTask,
					session: updatedTask.timeEntries?.[updatedTask.timeEntries.length - 1],
				});
			} catch (error) {
				tasknotesLogger.warn("Failed to trigger webhook for time tracking stop:", {
					category: "provider",
					operation: "trigger-webhook-time-tracking-stop",
					error: error,
				});
			}
		}

		// Step 5: Return authoritative data
		return updatedTask;
	}

	/**
	 * Update a task with multiple property changes following the deterministic data flow pattern
	 * This is the centralized method for bulk task updates used by the TaskEditModal
	 */
	async updateTask(
		originalTask: TaskInfo,
		updates: Partial<TaskInfo> & { details?: string }
	): Promise<TaskInfo> {
		const updatedTask = await this.taskUpdateService.updateTask(originalTask, updates);
		await this.seedInitialOccurrence(updatedTask, originalTask);
		return updatedTask;
	}

	async updateBlockingRelationships(
		currentTask: TaskInfo,
		addedBlockedTaskPaths: string[],
		removedBlockedTaskPaths: string[],
		rawEntries: Record<string, TaskDependency | string> = {},
		updateBlockedTask: (task: TaskInfo, updates: Partial<TaskInfo>) => Promise<unknown> =
			(task, updates) => this.updateTask(task, updates)
	): Promise<void> {
		// This method is called when the current task's "blocking" list is updated in the UI.
		// The current task is the one blocking other tasks.
		// We need to update the blockedBy field of the tasks that this task is blocking.

		const { uniqueAdditions, uniqueRemovals } = buildBlockingRelationshipPathChanges(
			addedBlockedTaskPaths,
			removedBlockedTaskPaths
		);

		// Remove current task from the blockedBy field of tasks it's no longer blocking
		for (const blockedTaskPath of uniqueRemovals) {
			const blockedTask = await this.plugin.cacheManager.getTaskInfo(blockedTaskPath);
			if (!blockedTask) {
				continue;
			}

			const updates = buildBlockedByTaskUpdate(
				this.computeBlockedByUpdate(blockedTask, currentTask.path, "remove")
			);
			if (!updates) {
				continue;
			}

			await updateBlockedTask(blockedTask, updates);
		}

		// Add current task to the blockedBy field of tasks it's now blocking
		for (const blockedTaskPath of uniqueAdditions) {
			const blockedTask = await this.plugin.cacheManager.getTaskInfo(blockedTaskPath);
			if (!blockedTask) {
				continue;
			}

			// Don't use the raw entry from the UI since it was created relative to the current task's path
			// Instead, always generate a new link from the blocked task's perspective
			const updates = buildBlockedByTaskUpdate(
				this.computeBlockedByUpdate(
					blockedTask,
					currentTask.path,
					"add",
					rawEntries[blockedTaskPath]
				)
			);
			if (!updates) {
				continue;
			}

			await updateBlockedTask(blockedTask, updates);
		}
	}

	private computeBlockedByUpdate(
		blockedTask: TaskInfo,
		blockingTaskPath: string,
		action: "add" | "remove",
		rawEntry?: TaskDependency | string
	): TaskDependency[] | null {
		return computeBlockedByUpdate({
			blockedTask,
			blockingTaskPath,
			action,
			rawEntry,
			useFrontmatterMarkdownLinks: this.plugin.settings.useFrontmatterMarkdownLinks,
			resolveDependencyPath: (sourcePath, entry) =>
				resolveDependencyEntry(this.plugin.app, sourcePath, entry)?.path ?? null,
			formatDependencyLink: (sourcePath, targetPath, useMarkdownLinks) =>
				formatDependencyLink(this.plugin.app, sourcePath, targetPath, useMarkdownLinks),
		});
	}

	/**
	 * Delete a task file and remove it from all caches and indexes
	 */
	async deleteTask(task: TaskInfo): Promise<void> {
		try {
			const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
			if (!(file instanceof TFile)) {
				throw new Error(`Cannot find task file: ${task.path}`);
			}

			// Delete from Google Calendar first (before file deletion, so we have the event ID)
			if (this.plugin.taskCalendarSyncService && this.hasGoogleCalendarLinks(task)) {
				try {
					await this.plugin.taskCalendarSyncService.deleteTaskFromCalendarByPath(
						task.path,
						task.googleCalendarEventId,
						task.googleCalendarExceptionEventId
					);
				} catch (error) {
					tasknotesLogger.warn("Failed to delete task from Google Calendar:", {
						category: "provider",
						operation: "delete-task-google-calendar",
						error: error,
					});
				}
			}

			// Step 1: Delete the file from the vault
			await this.plugin.app.fileManager.trashFile(file);

			// Step 2: Remove from cache and indexes (this will be done by the file delete event)
			// But we'll also do it proactively to ensure immediate UI updates
			this.plugin.cacheManager.clearCacheEntry(task.path);

			// Step 3: Emit task deleted event
			this.plugin.emitter.trigger(EVENT_TASK_DELETED, {
				path: task.path,
				deletedTask: task,
			});

			// Trigger webhook for task deletion
			if (this.webhookNotifier) {
				try {
					await this.webhookNotifier.triggerWebhook("task.deleted", { task });
				} catch (error) {
					tasknotesLogger.warn("Failed to trigger webhook for task deletion:", {
						category: "provider",
						operation: "trigger-webhook-task-deletion",
						error: error,
					});
				}
			}
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);

			tasknotesLogger.error("Error deleting task:", {
				category: "persistence",
				operation: "deleting-task",
				details: {
					stack: error instanceof Error ? error.stack : undefined,
					taskPath: task.path,
				},
				error: errorMessage,
			});

			throw new Error(`Failed to delete task: ${errorMessage}`);
		}
	}

	/**
	 * Toggle completion status for recurring tasks on a specific date
	 */
	async resolveRecurringTaskActionDate(task: TaskInfo, date?: Date): Promise<Date> {
		const freshTask = (await this.plugin.cacheManager.getTaskInfo(task.path)) || task;
		return this.getRecurringTaskActionDate(freshTask, date);
	}

	private getStatusAfterOccurrence(task: TaskInfo): string | undefined {
		const { statusManager, settings } = this.plugin;
		return !settings.resetRecurringStatusAfterOccurrence ||
			statusManager.isCompletedStatus(task.status)
			? undefined
			: statusManager.getConfiguredStatusAfterCompletion();
	}

	/** Only a COUNT or UNTIL series can end. */
	private getSeriesEndStatuses(task: TaskInfo): RecurringSeriesEndStatuses | undefined {
		if (getFiniteRecurringInstanceCount(task) === null) return undefined;
		const { statusManager, settings } = this.plugin;
		const completedStatus = statusManager.getCompletedStatuses()[0];
		if (!completedStatus) return undefined;
		return {
			completedStatus,
			reopenedStatus:
				statusManager.getConfiguredStatusAfterCompletion() ??
				settings.defaultTaskStatus ??
				"open",
			isCompletedStatus: (status) => statusManager.isCompletedStatus(status ?? ""),
		};
	}

	/** A bounded series that ends or reopens changes status; apply that status's auto-archive. */
	private async applySeriesEndAutoArchive(original: TaskInfo, updated: TaskInfo): Promise<void> {
		if (!this.autoArchiveService || updated.status === original.status) return;
		try {
			const statusConfig = this.plugin.statusManager.getStatusConfig(updated.status ?? "");
			if (statusConfig?.autoArchive) {
				await this.autoArchiveService.scheduleAutoArchive(updated, statusConfig);
			} else {
				await this.autoArchiveService.cancelAutoArchive(updated.path);
			}
		} catch (error) {
			tasknotesLogger.warn("Failed to handle auto-archive for ended recurring series:", {
				category: "validation",
				operation: "handle-auto-archive-ended-recurring-series",
				error: error,
			});
		}
	}

	private getRecurringTaskActionDate(task: TaskInfo, date?: Date): Date {
		return getRecurringTaskActionDate(task, date);
	}

	/**
	 * Completing or skipping records a date in the series. When the rule has no
	 * occurrence for the requested date (for example after the series has ended),
	 * tell the user instead of recording a date outside the rule.
	 */
	private hasRecurringInstanceAt(task: TaskInfo, targetDate: Date): boolean {
		if (resolveRecurringInstanceDate(task, targetDate) !== null) {
			return true;
		}
		publishUserNotice(
			this.plugin.emitter,
			this.translate(
				msg({
					message: "This recurring task has no occurrence to update on that date",
					context: "services.task.notices.noRecurringOccurrence",
				})
			)
		);
		return false;
	}

	/**
	 * Reset checkboxes against the latest serialized file contents, preserving
	 * frontmatter changes and body edits made while the operation was queued.
	 */
	private async resetTaskBodyCheckboxes(file: TFile): Promise<string | null> {
		let resetDetails: string | null = null;
		await processVaultFile(this.plugin.app, file, (currentContent) => {
			const { frontmatter: frontmatterText, body } = splitFrontmatterAndBody(currentContent);
			const { content: resetBody, changed } = resetMarkdownCheckboxes(body);
			if (!changed) {
				return currentContent;
			}

			const frontmatterBlock =
				frontmatterText !== null ? `---\n${frontmatterText}\n---\n\n` : "";
			const finalBody = resetBody.trimEnd();
			resetDetails = resetBody.replace(/\r\n/g, "\n").trimEnd();
			return finalBody.length > 0 ? `${frontmatterBlock}${finalBody}\n` : frontmatterBlock;
		});
		return resetDetails;
	}

	/**
	 * Repeat only after the caller has obtained confirmation. Steps are kept if
	 * a later step fails; archive moves retain toggleArchive's best-effort policy.
	 */
	async repeatTask(task: TaskInfo): Promise<TaskInfo> {
		const freshTask = (await this.plugin.cacheManager.getTaskInfo(task.path)) || task;
		if (freshTask.recurrence || isMaterializedOccurrenceTask(freshTask)) {
			throw new Error("Task is recurring");
		}
		if (!this.plugin.statusManager.isCompletedStatus(freshTask.status)) {
			throw new Error("Task is not completed");
		}

		// Unarchiving can move the note: subsequent writes must use its new path.
		const activeTask = freshTask.archived ? await this.toggleArchive(freshTask) : freshTask;
		const updates: Partial<TaskInfo> = { status: this.plugin.settings.defaultTaskStatus };
		const completedDate = this.getSafeDatePart(activeTask.completedDate);
		const completeInstances = Array.isArray(activeTask.complete_instances)
			? activeTask.complete_instances
			: [];
		if (completedDate && !completeInstances.includes(completedDate)) {
			updates.complete_instances = [...completeInstances, completedDate];
		}

		const updatedTask = await this.updateTask(activeTask, updates);
		if (this.plugin.settings.resetCheckboxesOnRecurrence) {
			const file = this.plugin.app.vault.getAbstractFileByPath(updatedTask.path);
			if (!(file instanceof TFile)) {
				throw new Error(`Cannot find task file: ${updatedTask.path}`);
			}
			const resetDetails = await this.resetTaskBodyCheckboxes(file);
			if (resetDetails !== null) {
				updatedTask.details = resetDetails;
			}
		}
		return updatedTask;
	}

	async toggleRecurringTaskComplete(
		task: TaskInfo,
		date?: Date,
		options: RecurringCompletionOptions = {}
	): Promise<TaskInfo> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		// Get fresh task data to ensure we have the latest completion state
		const freshTask = (await this.plugin.cacheManager.getTaskInfo(task.path)) || task;

		if (!freshTask.recurrence) {
			throw new Error("Task is not recurring");
		}

		const actionDate = this.getRecurringTaskActionDate(freshTask, date);
		if (!this.hasRecurringInstanceAt(freshTask, actionDate)) {
			return freshTask;
		}

		const recurringPlan = buildRecurringTaskCompletePlan({
			freshTask,
			targetDate: actionDate,
			currentTimestamp: getCurrentTimestamp(),
			maintainDueDateOffsetInRecurring: this.plugin.settings.maintainDueDateOffsetInRecurring,
			statusAfterOccurrence: this.getStatusAfterOccurrence(freshTask),
			seriesEndStatuses: this.getSeriesEndStatuses(freshTask),
		});
		const { updatedTask, dateStr, newComplete, targetDate } = recurringPlan;

		// Decide on the same read that sets the direction of the toggle, so nothing
		// landing after the caller's own check can be reversed or overwritten.
		if (options.onlyIf && (!newComplete || !options.onlyIf(freshTask))) {
			return freshTask;
		}

		// Step 2: Persist to file
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			const completeInstancesField = this.plugin.fieldMapper.toUserField("completeInstances");
			const skippedInstancesField = this.plugin.fieldMapper.toUserField("skippedInstances");
			const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
			const scheduledField = this.plugin.fieldMapper.toUserField("scheduled");
			const dueField = this.plugin.fieldMapper.toUserField("due");
			const recurrenceField = this.plugin.fieldMapper.toUserField("recurrence");
			const googleCalendarExceptionOriginalScheduledField =
				this.plugin.fieldMapper.toUserField("googleCalendarExceptionOriginalScheduled");
			const googleCalendarMovedOriginalDatesField = this.plugin.fieldMapper.toUserField(
				"googleCalendarMovedOriginalDates"
			);

			applyRecurringTaskCompleteFrontmatterChange({
				frontmatter,
				completeInstancesField,
				skippedInstancesField,
				dateModifiedField,
				scheduledField,
				dueField,
				recurrenceField,
				recurrenceOriginalDateField:
					this.plugin.fieldMapper.toUserField("recurrenceOriginalDate"),
				statusField: this.plugin.fieldMapper.toUserField("status"),
				googleCalendarExceptionOriginalScheduledField,
				googleCalendarMovedOriginalDatesField,
				plan: recurringPlan,
			});
		});

		// Step 2b: Reset checkboxes in task body when completing (if setting enabled)
		if (newComplete && this.plugin.settings.resetCheckboxesOnRecurrence) {
			const resetDetails = await this.resetTaskBodyCheckboxes(file);

			if (resetDetails !== null) {
				updatedTask.details = resetDetails;
			}
		}

		// Step 3: Wait for fresh data and update cache
		try {
			// Wait for the metadata cache to have the updated data
			if (this.plugin.cacheManager.waitForFreshTaskData) {
				const expectedChanges: Partial<TaskInfo> = {
					complete_instances: updatedTask.complete_instances,
				};
				if (updatedTask.scheduled !== freshTask.scheduled) {
					expectedChanges.scheduled = updatedTask.scheduled;
				}
				if (updatedTask.due !== freshTask.due) {
					expectedChanges.due = updatedTask.due;
				}
				await this.plugin.cacheManager.waitForFreshTaskData(file);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(freshTask.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for recurring task:", {
				category: "stale-data",
				operation: "updating-cache-recurring-task",
				error: cacheError,
			});
		}

		// Step 4: Notify system of change
		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: freshTask.path,
			originalTask: freshTask,
			updatedTask: updatedTask,
		});

		await this.applySeriesEndAutoArchive(freshTask, updatedTask);

		// Step 5: Trigger webhook for recurring task completion
		if (newComplete && this.webhookNotifier) {
			try {
				await this.webhookNotifier.triggerWebhook("recurring.instance.completed", {
					task: updatedTask,
					date: dateStr,
					targetDate: targetDate,
				});
			} catch (webhookError) {
				tasknotesLogger.error("Error triggering recurring task completion webhook:", {
					category: "provider",
					operation: "triggering-recurring-task-completion-webhook",
					error: webhookError,
				});
			}
		}

		// Step 6: Sync to Google Calendar if enabled (scheduled date changed)
		if (this.plugin.taskCalendarSyncService?.isEnabled()) {
			// Recurring task completion updates the scheduled date to next occurrence
			this.plugin.taskCalendarSyncService
				.updateTaskInCalendar(updatedTask, freshTask)
				.catch((error) => {
					tasknotesLogger.warn(
						"Failed to sync recurring task update to Google Calendar:",
						{
							category: "provider",
							operation: "sync-recurring-task-update-google-calendar",
							error: error,
						}
					);
				});
		}

		// Step 7: Return authoritative data
		return updatedTask;
	}

	/**
	 * Toggle a recurring task instance as skipped for a specific date
	 * Similar to toggleRecurringTaskComplete but uses skipped_instances array
	 *
	 * When skipping:
	 * - Adds date to skipped_instances
	 * - Removes date from complete_instances (if present)
	 * - Updates scheduled date to next uncompleted occurrence
	 *
	 * When unskipping:
	 * - Removes date from skipped_instances
	 * - Updates scheduled date back to this date (since it's now incomplete)
	 */
	async toggleRecurringTaskSkipped(task: TaskInfo, date?: Date): Promise<TaskInfo> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		// Get fresh task data to avoid stale data issues
		const freshTask = (await this.plugin.cacheManager.getTaskInfo(task.path)) || task;

		if (!freshTask.recurrence) {
			throw new Error("Task is not recurring");
		}

		const actionDate = this.getRecurringTaskActionDate(freshTask, date);
		if (!this.hasRecurringInstanceAt(freshTask, actionDate)) {
			return freshTask;
		}

		const recurringPlan = buildRecurringTaskSkippedPlan({
			freshTask,
			targetDate: actionDate,
			currentTimestamp: getCurrentTimestamp(),
			maintainDueDateOffsetInRecurring: this.plugin.settings.maintainDueDateOffsetInRecurring,
			statusAfterOccurrence: this.getStatusAfterOccurrence(freshTask),
			seriesEndStatuses: this.getSeriesEndStatuses(freshTask),
		});
		const { updatedTask, dateStr, newSkipped, targetDate } = recurringPlan;

		// Step 3: Persist to file
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			const skippedField = this.plugin.fieldMapper.toUserField("skippedInstances");
			const completeField = this.plugin.fieldMapper.toUserField("completeInstances");
			const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
			const scheduledField = this.plugin.fieldMapper.toUserField("scheduled");
			const dueField = this.plugin.fieldMapper.toUserField("due");
			const googleCalendarExceptionOriginalScheduledField =
				this.plugin.fieldMapper.toUserField("googleCalendarExceptionOriginalScheduled");
			const googleCalendarMovedOriginalDatesField = this.plugin.fieldMapper.toUserField(
				"googleCalendarMovedOriginalDates"
			);

			applyRecurringTaskSkippedFrontmatterChange({
				frontmatter,
				skippedField,
				completeField,
				dateModifiedField,
				scheduledField,
				dueField,
				recurrenceOriginalDateField:
					this.plugin.fieldMapper.toUserField("recurrenceOriginalDate"),
				statusField: this.plugin.fieldMapper.toUserField("status"),
				googleCalendarExceptionOriginalScheduledField,
				googleCalendarMovedOriginalDatesField,
				plan: recurringPlan,
			});
		});

		// Step 4: Wait for fresh data and update cache
		try {
			if (this.plugin.cacheManager.waitForFreshTaskData) {
				await this.plugin.cacheManager.waitForFreshTaskData(file);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(freshTask.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for skipped recurring task:", {
				category: "stale-data",
				operation: "updating-cache-skipped-recurring-task",
				error: cacheError,
			});
		}

		// Step 5: Notify system of change
		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: freshTask.path,
			originalTask: freshTask,
			updatedTask: updatedTask,
		});

		await this.applySeriesEndAutoArchive(freshTask, updatedTask);

		// Step 6: Trigger webhook for skipped instance
		if (newSkipped && this.webhookNotifier) {
			try {
				await this.webhookNotifier.triggerWebhook("recurring.instance.skipped", {
					task: updatedTask,
					date: dateStr,
					targetDate: targetDate,
				});
			} catch (webhookError) {
				tasknotesLogger.error("Error triggering recurring task skip webhook:", {
					category: "provider",
					operation: "triggering-recurring-task-skip-webhook",
					error: webhookError,
				});
			}
		}

		// Step 7: Sync to Google Calendar if enabled (scheduled date changed)
		if (this.plugin.taskCalendarSyncService?.isEnabled()) {
			// Skipping a recurring task updates the scheduled date to next occurrence
			this.plugin.taskCalendarSyncService
				.updateTaskInCalendar(updatedTask, freshTask)
				.catch((error) => {
					tasknotesLogger.warn("Failed to sync recurring task skip to Google Calendar:", {
						category: "provider",
						operation: "sync-recurring-task-skip-google-calendar",
						error: error,
					});
				});
		}

		// Step 8: Return authoritative data
		return updatedTask;
	}

	/**
	 * Delete a specific time entry from a task
	 */
	async deleteTimeEntry(task: TaskInfo, timeEntryIndex: number): Promise<TaskInfo> {
		const file = this.plugin.app.vault.getAbstractFileByPath(task.path);
		if (!(file instanceof TFile)) {
			throw new Error(`Cannot find task file: ${task.path}`);
		}

		// Step 1: Construct new state in memory
		const deletePlan = buildDeleteTimeEntryPlan(task, timeEntryIndex, getCurrentTimestamp());
		const { updatedTask } = deletePlan;

		// Step 2: Persist to file
		await processVaultFrontMatter(this.plugin.app, file, (frontmatter) => {
			const timeEntriesField = this.plugin.fieldMapper.toUserField("timeEntries");
			const dateModifiedField = this.plugin.fieldMapper.toUserField("dateModified");
			applyDeleteTimeEntryFrontmatterChange({
				frontmatter,
				timeEntriesField,
				dateModifiedField,
				timeEntryIndex: deletePlan.timeEntryIndex,
				dateModified: deletePlan.dateModified,
			});
		});

		// Step 3: Wait for fresh data and update cache
		try {
			// Wait for the metadata cache to have the updated time entries
			if (this.plugin.cacheManager.waitForFreshTaskData) {
				await this.plugin.cacheManager.waitForFreshTaskData(file);
			}
			this.plugin.cacheManager.updateTaskInfoInCache(task.path, updatedTask);
		} catch (cacheError) {
			tasknotesLogger.error("Error updating cache for time entry deletion:", {
				category: "stale-data",
				operation: "updating-cache-time-entry-deletion",
				error: cacheError,
			});
		}

		// Step 4: Notify system of change
		this.plugin.emitter.trigger(EVENT_TASK_UPDATED, {
			path: task.path,
			originalTask: task,
			updatedTask: updatedTask,
		});

		// Step 5: Return authoritative data
		return updatedTask;
	}

	/**
	 * Update the completedDate field in frontmatter based on the task's status.
	 * For non-recurring tasks:
	 * - Sets completedDate to current date when status becomes completed
	 * - Removes completedDate when status becomes incomplete
	 * For recurring tasks, this method does nothing (they don't use completedDate).
	 *
	 * @param frontmatter - The frontmatter object to modify
	 * @param newStatus - The new status value
	 * @param isRecurring - Whether the task is recurring
	 */
	updateCompletedDateInFrontmatter(
		frontmatter: Record<string, unknown>,
		newStatus: string,
		isRecurring: boolean
	): void {
		if (isRecurring) {
			return; // Recurring tasks don't use completedDate
		}

		const completedDateField = this.plugin.fieldMapper.toUserField("completedDate");
		updateCompletedDateFrontmatter(
			frontmatter,
			newStatus,
			isRecurring,
			completedDateField,
			(status) => this.plugin.statusManager.isCompletedStatus(status),
			getCurrentDateString()
		);
	}

	/**
	 * Extract the basename from a project string, handling wikilink format
	 * Examples:
	 * - "[[projects/testContext/testProject/testProject Root]]" -> "testProject Root"
	 * - "[[path|display text]]" -> "display text"
	 * - "simple string" -> "simple string"
	 */
	private extractProjectBasename(project: string): string {
		return getProjectDisplayName(project, this.plugin.app);
	}

	private extractProjectFilePath(project: string): string {
		const linkPath = parseLinkToPath(project);
		const resolved = this.plugin.app.metadataCache.getFirstLinkpathDest?.(linkPath, "");
		return (resolved?.path ?? linkPath).replace(/\.md$/i, "");
	}
}

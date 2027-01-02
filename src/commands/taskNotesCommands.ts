import { msg } from "@lingui/core/macro";
import { Notice, type Editor } from "obsidian";
import type TaskNotesPlugin from "../main";
import type { TranslatedCommandDefinition } from "./types";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { showConfirmationModal } from "../modals/ConfirmationModal";
import { CheckCollectionModal } from "../modals/CheckCollectionModal";
import { openTaskNotesAppSettings } from "../settings/TaskNotesSettingTab";

const tasknotesLogger = createTaskNotesLogger({ tag: "Commands/TaskNotesCommands" });

async function syncCurrentTask(plugin: TaskNotesPlugin): Promise<void> {
	const file = plugin.app.workspace.getActiveFile();
	if (!file || !plugin.taskCalendarSyncService?.isEnabled()) return;
	const task = await plugin.cacheManager.getTaskInfo(file.path);
	if (!task) return;
	if (!plugin.taskCalendarSyncService.shouldSyncTask(task)) {
		new Notice(plugin.i18n.translate(msg({ message: "Task has no scheduled or due date to sync", context: "settings.integrations.googleCalendarExport.notices.noDateToSync" })));
		return;
	}
	await plugin.taskCalendarSyncService.syncTaskToCalendar(task);
	new Notice(plugin.i18n.translate(msg({ message: "Task synced to Google Calendar", context: "settings.integrations.googleCalendarExport.notices.taskSynced" })));
}

export function createTaskNotesCommandDefinitions(
	plugin: TaskNotesPlugin
): TranslatedCommandDefinition[] {
	return [
		{
			id: "check-collection",
			icon: "clipboard-check",
			nameKey: msg({ message: "Check collection", context: "collectionCheck.title" }),
			callback: (ctx) => { new CheckCollectionModal(ctx).open(); },
		},
		{
			id: "open-calendar-view",
			icon: "calendar-days",
			nameKey: msg({ message: "Open mini calendar view", context: "commands.openCalendarView" }),
			callback: async (ctx) => {
				await ctx.activateCalendarView();
			},
		},
		{
			id: "open-advanced-calendar-view",
			icon: "calendar",
			nameKey: msg({ message: "Open calendar view", context: "commands.openAdvancedCalendarView" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("open-advanced-calendar-view");
			},
		},
		{
			id: "open-tasks-view",
			icon: "square-check-big",
			nameKey: msg({ message: "Open tasks view", context: "commands.openTasksView" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("open-tasks-view");
			},
		},
		{
			id: "open-today",
			icon: "calendar-check",
			nameKey: msg({ message: "Open today", context: "commands.openToday" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("open-tasks-view", "Today");
			},
		},
		{
			id: "open-inbox",
			icon: "inbox",
			nameKey: msg({ message: "Open inbox", context: "commands.openInbox" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("open-tasks-view", "Inbox");
			},
		},
		{
			id: "open-agenda-view",
			icon: "list",
			nameKey: msg({ message: "Open agenda view", context: "commands.openAgendaView" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("open-agenda-view");
			},
		},
		{
			id: "open-pomodoro-stats",
			icon: "chart-column",
			nameKey: msg({ message: "Open Pomodoro statistics", context: "commands.openPomodoroStats" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("pomodoro-stats-base");
			},
		},
		{
			id: "open-pomodoro-view",
			icon: "timer",
			nameKey: msg({ message: "Open Pomodoro timer", context: "commands.openPomodoroView" }),
			callback: async (ctx) => {
				await ctx.activatePomodoroView();
			},
		},
		{
			id: "open-kanban-view",
			icon: "columns-3",
			nameKey: msg({ message: "Open Kanban board", context: "commands.openKanbanView" }),
			callback: async (ctx) => {
				await ctx.openBasesFileForCommand("open-kanban-view");
			},
		},
		{
			id: "update-default-base-files",
			icon: "files",
			nameKey: msg({ message: "Update default base files", context: "commands.updateDefaultBaseFiles" }),
			callback: async (ctx) => {
				const confirmed = await showConfirmationModal(ctx.app, {
					title: ctx.i18n.translate(
						msg({ message: "Update default base files", context: "settings.integrations.basesIntegration.updateDefaultFiles.confirmTitle" })
					),
					message: ctx.i18n.translate(
						msg({ message: "This will overwrite the configured default .base files with freshly generated templates. Any manual edits in those files will be replaced.", context: "settings.integrations.basesIntegration.updateDefaultFiles.confirmMessage" })
					),
					confirmText: ctx.i18n.translate(
						msg({ message: "Update files", context: "settings.integrations.basesIntegration.updateDefaultFiles.confirmText" })
					),
					isDestructive: false,
				});

				if (!confirmed) {
					return;
				}

				await ctx.createDefaultBasesFiles({ overwriteExisting: true });
			},
		},
		{
			id: "create-new-task",
			icon: "circle-plus",
			nameKey: msg({ message: "Create new task", context: "commands.createNewTask" }),
			callback: (ctx) => {
				ctx.openTaskCreationModal();
			},
		},
		{
			id: "open-start-here-guide",
			icon: "book-open",
			nameKey: msg({ message: "Open the Start Here guide", context: "commands.openStartHereGuide" }),
			callback: async (ctx) => {
				await ctx.openStarterNote();
			},
		},
		{
			id: "convert-current-note-to-task",
			icon: "file-check",
			nameKey: msg({ message: "Convert current note to task", context: "commands.convertCurrentNoteToTask.name" }),
			callback: async (ctx) => {
				await ctx.convertCurrentNoteToTask();
			},
		},
		{
			id: "convert-to-tasknote",
			icon: "list-checks",
			nameKey: msg({ message: "Convert checkbox task to TaskNote", context: "commands.convertToTaskNote" }),
			editorCallback: async (ctx, editor: Editor) => {
				await ctx.convertTaskToTaskNote(editor);
			},
		},
		{
			id: "batch-convert-all-tasks",
			icon: "list-todo",
			nameKey: msg({ message: "Convert all tasks in note", context: "commands.convertAllTasksInNote" }),
			editorCallback: async (ctx, editor: Editor) => {
				await ctx.batchConvertAllTasks(editor);
			},
		},
		{
			id: "insert-tasknote-link",
			icon: "lucide-link",
			nameKey: msg({ message: "Insert tasknote link", context: "commands.insertTaskNoteLink" }),
			editorCallback: (ctx, editor: Editor) => {
				void ctx.insertTaskNoteLink(editor);
			},
		},
		{
			id: "create-inline-task",
			icon: "list-plus",
			nameKey: msg({ message: "Create new inline task", context: "commands.createInlineTask" }),
			editorCallback: async (ctx, editor: Editor) => {
				await ctx.createInlineTask(editor);
			},
		},
		{
			id: "quick-actions-current-task",
			icon: "zap",
			nameKey: msg({ message: "Quick actions for current task", context: "commands.quickActionsCurrentTask" }),
			callback: async (ctx) => {
				await ctx.openQuickActionsForCurrentTask();
			},
		},
		{
			id: "quick-actions-task-under-cursor",
			icon: "zap",
			nameKey: msg({ message: "Quick actions for task under cursor", context: "commands.quickActionsTaskUnderCursor" }),
			editorCallback: async (ctx, editor: Editor, view) => {
				await ctx.openQuickActionsForTaskUnderCursor(editor, view.file);
			},
		},
		{
			id: "edit-current-task",
			icon: "square-pen",
			nameKey: msg({ message: "Edit current task", context: "commands.editCurrentTask" }),
			callback: async (ctx) => {
				await ctx.openTaskEditModalForCurrentTask();
			},
		},
		{
			id: "repeat-current-task",
			icon: "repeat",
			nameKey: msg({ message: "Repeat current task", context: "commands.repeatCurrentTask" }),
			callback: async (ctx) => {
				await ctx.repeatCurrentTask();
			},
		},
		{
			id: "cycle-current-task-status",
			icon: "circle-check",
			nameKey: msg({ message: "Cycle current task status", context: "commands.cycleCurrentTaskStatus" }),
			callback: async (ctx) => {
				await ctx.cycleCurrentTaskStatus();
			},
		},
		{
			id: "cycle-current-task-priority",
			icon: "flag",
			nameKey: msg({ message: "Cycle current task priority", context: "commands.cycleCurrentTaskPriority" }),
			callback: async (ctx) => {
				await ctx.cycleCurrentTaskPriority();
			},
		},
		{
			id: "add-project-to-current-task",
			icon: "folder-plus",
			nameKey: msg({ message: "Add project to current task", context: "commands.addProjectToCurrentTask" }),
			callback: async (ctx) => {
				await ctx.addProjectToCurrentTask();
			},
		},
		{
			id: "add-subtask-to-current-note",
			icon: "list-tree",
			nameKey: msg({ message: "Add subtask to current note", context: "commands.addSubtaskToCurrentNote" }),
			callback: async (ctx) => {
				await ctx.addSubtaskToCurrentNote();
			},
		},
		{
			id: "go-to-today",
			icon: "calendar-arrow-up",
			nameKey: msg({ message: "Go to today''s note", context: "commands.goToTodayNote" }),
			callback: async (ctx) => {
				await ctx.navigateToCurrentDailyNote();
			},
		},
		{
			id: "start-pomodoro",
			icon: "play",
			nameKey: msg({ message: "Start Pomodoro timer", context: "commands.startPomodoro" }),
			callback: async (ctx) => {
				const state = ctx.pomodoroService.getState();
				if (state.currentSession && !state.isRunning) {
					await ctx.pomodoroService.resumePomodoro();
					return;
				}

				if (state.nextSessionType === "short-break") {
					await ctx.pomodoroService.startBreak(false);
				} else if (state.nextSessionType === "long-break") {
					await ctx.pomodoroService.startBreak(true);
				} else {
					await ctx.pomodoroService.startPomodoroWithLastSelectedTask();
				}
			},
		},
		{
			id: "stop-pomodoro",
			icon: "square",
			nameKey: msg({ message: "Stop Pomodoro timer", context: "commands.stopPomodoro" }),
			callback: async (ctx) => {
				await ctx.pomodoroService.stopPomodoro();
			},
		},
		{
			id: "pause-pomodoro",
			icon: "pause",
			nameKey: msg({ message: "Pause/resume Pomodoro timer", context: "commands.pauseResumePomodoro" }),
			callback: async (ctx) => {
				const state = ctx.pomodoroService.getState();
				if (state.isRunning) {
					await ctx.pomodoroService.pausePomodoro();
				} else if (state.currentSession) {
					await ctx.pomodoroService.resumePomodoro();
				}
			},
		},
		{
			id: "refresh-cache",
			icon: "refresh-cw",
			nameKey: msg({ message: "Refresh cache", context: "commands.refreshCache" }),
			callback: async (ctx) => {
				await ctx.refreshCache();
			},
		},
		{
			id: "export-all-tasks-ics",
			icon: "download",
			nameKey: msg({ message: "Export all tasks as ICS file", context: "commands.exportAllTasksIcs" }),
			callback: async (ctx) => {
				try {
					const allTasks = await ctx.cacheManager.getAllTasks();
					const { downloadAllTasksICSFile } = await import(
						"../ui/calendarExportActions"
					);
					downloadAllTasksICSFile(
						allTasks,
						ctx.i18n.translate.bind(ctx.i18n),
						{
							useDurationForExport:
								ctx.settings.icsIntegration.useDurationForExport ?? false,
							excludeArchived:
								ctx.settings.icsIntegration.excludeArchivedFromExport ?? false,
							excludeCompleted:
								ctx.settings.icsIntegration.excludeCompletedFromExport ?? false,
							completedStatuses: ctx.statusManager.getCompletedStatuses(),
							requireDueDate:
								ctx.settings.icsIntegration.requireDueDateForExport ?? false,
							requireScheduledDate:
								ctx.settings.icsIntegration.requireScheduledDateForExport ?? false,
							includeObsidianLink: true,
							vaultName: ctx.app.vault.getName(),
						}
					);
				} catch (error) {
					tasknotesLogger.error("Error exporting all tasks as ICS:", {
						category: "provider",
						operation: "exporting-all-tasks-as-ics",
						error: error,
					});
					new Notice(ctx.i18n.translate(msg({ message: "Failed to export tasks as ICS file", context: "notices.exportTasksFailed" })));
				}
			},
		},
		{
			id: "sync-all-tasks-google-calendar",
			icon: "calendar-sync",
			nameKey: msg({ message: "Sync all tasks to Google Calendar", context: "commands.syncAllTasksGoogleCalendar" }),
			checkCallback: (checking) => {
				if (!plugin.taskCalendarSyncService?.isEnabled()) return false;
				if (!checking) void plugin.taskCalendarSyncService.syncAllTasks();
				return true;
			},
			callback: async (ctx) => {
				if (!ctx.taskCalendarSyncService?.isEnabled()) {
					new Notice(
						ctx.i18n.translate(
							msg({ message: "Google Calendar export is not enabled. Configure it in Settings > Integrations.", context: "settings.integrations.googleCalendarExport.notices.notEnabled" })
						)
					);
					return;
				}

				await ctx.taskCalendarSyncService.syncAllTasks();
			},
		},
		{
			id: "sync-current-task-google-calendar",
			icon: "calendar-sync",
			nameKey: msg({ message: "Sync current task to Google Calendar", context: "commands.syncCurrentTaskGoogleCalendar" }),
			checkCallback: (checking) => {
				if (!plugin.taskCalendarSyncService?.isEnabled()) return false;
				const file = plugin.app.workspace.getActiveFile();
				const frontmatter = file && plugin.app.metadataCache.getFileCache(file)?.frontmatter;
				if (!frontmatter || !plugin.cacheManager.isTaskFile(frontmatter)) return false;
				if (!checking) void syncCurrentTask(plugin);
				return true;
			},
		},
		{
			id: "set-up-tasknotes-app",
			icon: "settings",
			nameKey: msg({ message: "Set up TaskNotes App", context: "commands.setUpTaskNotesApp" }),
			callback: (ctx) => {
				openTaskNotesAppSettings(ctx);
			},
		},
		{
			id: "view-release-notes",
			icon: "newspaper",
			nameKey: msg({ message: "View release notes", context: "commands.viewReleaseNotes" }),
			callback: async (ctx) => {
				await ctx.activateReleaseNotesView();
			},
		},
		{
			id: "start-time-tracking-current-task",
			icon: "timer",
			nameKey: msg({ message: "Start time tracking for current task", context: "commands.startTimeTrackingCurrentTask" }),
			callback: async (ctx) => {
				await ctx.setCurrentTaskTimeTracking("start");
			},
		},
		{
			id: "stop-time-tracking-current-task",
			icon: "timer-off",
			nameKey: msg({ message: "Stop time tracking for current task", context: "commands.stopTimeTrackingCurrentTask" }),
			callback: async (ctx) => {
				await ctx.setCurrentTaskTimeTracking("stop");
			},
		},
		{
			id: "stop-active-time-tracking",
			icon: "timer-off",
			nameKey: msg({ message: "Stop active time tracking", context: "commands.stopActiveTimeTracking" }),
			callback: async (ctx) => {
				await ctx.stopActiveTimeTracking();
			},
		},
		{
			id: "start-time-tracking-with-selector",
			icon: "timer",
			nameKey: msg({ message: "Start time tracking (select task)", context: "commands.startTimeTrackingWithSelector" }),
			callback: async (ctx) => {
				await ctx.openTaskSelectorForTimeTracking();
			},
		},
		{
			id: "edit-time-entries",
			icon: "clock",
			nameKey: msg({ message: "Edit time entries (select task)", context: "commands.editTimeEntries" }),
			callback: async (ctx) => {
				await ctx.openTaskSelectorForTimeEntryEditor();
			},
		},
		{
			id: "create-or-open-task",
			icon: "search",
			nameKey: msg({ message: "Create or open task", context: "commands.createOrOpenTask" }),
			callback: async (ctx) => {
				await ctx.openTaskSelectorWithCreate();
			},
		},
		{
			id: "create-or-open-task-with-time-tracking",
			icon: "timer",
			nameKey: msg({ message: "Create or open task and start time tracking", context: "commands.createOrOpenTaskWithTracking" }),
			callback: async (ctx) => {
				await ctx.openTaskSelectorWithCreateAndStartTracking();
			},
		},
		{
			id: "rollover-overdue-scheduled-tasks",
			icon: "calendar-clock",
			nameKey: msg({ message: "Postpone overdue scheduled tasks to today", context: "commands.rolloverOverdueScheduledTasks" }),
			callback: async (ctx) => {
				await ctx.rolloverOverdueScheduledTasks();
			},
		},
	];
}

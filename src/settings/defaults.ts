import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { uiData } from "../i18n/dataText";
import { FieldMapping, StatusCategory, StatusConfig, PriorityConfig } from "../types";
import {
	TaskNotesSettings,
	TaskCreationDefaults,
	CalendarViewSettings,
	ICSIntegrationSettings,
	ProjectAutosuggestSettings,
	NLPTriggersConfig,
	GoogleCalendarExportSettings,
} from "../types/settings";
import { DEFAULT_FIELD_MAPPING } from "../core/defaultFieldMapping";
export { DEFAULT_FIELD_MAPPING } from "../core/defaultFieldMapping";

/**
 * Internal field names for default visible properties.
 * These are FieldMapping keys that will be converted to user-configured property names.
 */
export const DEFAULT_INTERNAL_VISIBLE_PROPERTIES: (keyof FieldMapping)[] = [
	"status",
	"priority",
	"due",
	"scheduled",
	"projects",
	"contexts",
];

// Default status configuration matches current hardcoded behavior
export const DEFAULT_STATUSES: StatusConfig[] = [
	{
		id: "none",
		value: "none",
		label: uiData("None", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#cccccc",
		isCompleted: false,
		category: "planned",
		excludeFromCycle: false,
		order: 0,
		autoArchive: false,
		autoArchiveDelay: 5,
	},
	{
		id: "open",
		value: "open",
		label: uiData("Open", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#808080",
		isCompleted: false,
		category: "planned",
		excludeFromCycle: false,
		order: 1,
		autoArchive: false,
		autoArchiveDelay: 5,
	},
	{
		id: "in-progress",
		value: "in-progress",
		label: uiData("In progress", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#0066cc",
		isCompleted: false,
		category: "in-progress",
		excludeFromCycle: false,
		order: 2,
		autoArchive: false,
		autoArchiveDelay: 5,
	},
	{
		id: "done",
		value: "done",
		label: uiData("Done", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#00aa00",
		isCompleted: true,
		category: "completed",
		excludeFromCycle: false,
		// Reopening a task, or finishing a recurring occurrence, starts again at Open.
		nextStatus: "open",
		order: 3,
		autoArchive: false,
		autoArchiveDelay: 5,
	},
];

/**
 * Reconciles `isCompleted` with `category`; a status with neither signal defaults to `planned`.
 * Idempotent: an already-normalized status is returned as the same object.
 */
export function normalizeStatusCategories(statuses: StatusConfig[]): StatusConfig[] {
	return statuses.map((status) => {
		if (status.isCompleted || status.category === "completed") {
			if (status.isCompleted && status.category === "completed") {
				return status;
			}
			return { ...status, isCompleted: true, category: "completed" };
		}
		if (status.category === "planned" || status.category === "in-progress") {
			return status;
		}
		return { ...status, category: "planned" };
	});
}

export function countStatusCategories(statuses: StatusConfig[]): Record<StatusCategory, number> {
	const counts: Record<StatusCategory, number> = { planned: 0, "in-progress": 0, completed: 0 };
	for (const status of normalizeStatusCategories(statuses)) {
		counts[status.category ?? "planned"]++;
	}
	return counts;
}

export const STATUS_CATEGORY_LABELS: Record<StatusCategory, MessageDescriptor> = {
	planned: msg({ message: "Not started", context: "settings.taskProperties.taskStatuses.categories.planned" }),
	"in-progress": msg({ message: "Started", context: "settings.taskProperties.taskStatuses.categories.inProgress" }),
	completed: msg({ message: "Completed", context: "settings.taskProperties.taskStatuses.categories.completed" }),
};

const START_CATEGORIES: readonly StatusCategory[] = ["planned", "in-progress"];

/** The start categories (Not started, Started) that no status carries, in that order. */
export function findMissingStartCategories(statuses: StatusConfig[]): StatusCategory[] {
	const counts = countStatusCategories(statuses);
	return START_CATEGORIES.filter((category) => counts[category] === 0);
}

/** One whole sentence per case, so no translation has to join category names. `missing` must be non-empty. */
export function describeMissingStartCategories(missing: StatusCategory[]): MessageDescriptor {
	if (!missing.includes("planned"))
		return msg({ message: "No status is categorized as Started.", context: "settings.taskProperties.dependencies.readiness.missing.started" });
	if (!missing.includes("in-progress"))
		return msg({ message: "No status is categorized as Not started.", context: "settings.taskProperties.dependencies.readiness.missing.notStarted" });
	return msg({ message: "No status is categorized as Not started or Started.", context: "settings.taskProperties.dependencies.readiness.missing.both" });
}

/** Without a Not started status every remaining status counts as started, so the gap releases early, not late. */
export function describeMissingStartConsequence(missing: StatusCategory[]): MessageDescriptor {
	return missing.includes("planned")
		? msg({ message: "Every status already counts as started, so start-to-start and start-to-finish dependencies will release immediately instead of holding the task until the predecessor starts.", context: "settings.taskProperties.dependencies.readiness.consequence.releasesImmediately" })
		: msg({ message: "Start-to-start and start-to-finish dependencies will release only when the predecessor completes, not when it starts.", context: "settings.taskProperties.dependencies.readiness.consequence.releasesOnCompletion" });
}

// Default priority configuration matches current hardcoded behavior
export const DEFAULT_PRIORITIES: PriorityConfig[] = [
	{
		id: "none",
		value: "none",
		label: uiData("None", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#cccccc",
		weight: 0,
	},
	{
		id: "low",
		value: "low",
		label: uiData("Low", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#00aa00",
		weight: 1,
	},
	{
		id: "normal",
		value: "normal",
		label: uiData("Normal", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#ffaa00",
		weight: 2,
	},
	{
		id: "high",
		value: "high",
		label: uiData("High", "Writable persisted default label; localized only by configLabel at display boundaries"),
		color: "#ff0000",
		weight: 3,
	},
];

export const DEFAULT_TASK_CREATION_DEFAULTS: TaskCreationDefaults = {
	defaultContexts: "",
	defaultTags: "",
	defaultProjects: "",
	defaultProjectsOnlyWhenEmpty: false,
	useParentNoteForTaskCreation: false,
	useParentNoteAsProject: false,
	useParentHeaderAsProject: false,
	inheritParentTaskProperties: false,
	defaultTimeEstimate: 0,
	defaultRecurrence: "none",
	defaultDueDate: "none",
	defaultDueTime: "none",
	defaultScheduledDate: "today",
	defaultScheduledTime: "none",
	bodyTemplate: "",
	useBodyTemplate: false,
	occurrenceBodyTemplate: "",
	useOccurrenceBodyTemplate: false,
	defaultReminders: [],
};

export const DEFAULT_CALENDAR_VIEW_SETTINGS: CalendarViewSettings = {
	// Default view
	defaultView: "dayGridMonth",
	// Custom multi-day view settings
	customDayCount: 3, // Default to 3 days as requested in issue #282
	// Time settings
	slotDuration: "00:30:00", // 30-minute slots
	slotHeight: 24, // Height of one slot in px; 15-minute slots therefore take half the height of an hour
	slotMinTime: "00:00:00", // Start at midnight
	slotMaxTime: "24:00:00", // End at midnight next day
	scrollTime: "08:00:00", // Scroll to 8 AM
	// Week settings
	firstDay: 1, // Monday
	// Display preferences
	timeFormat: "24", // 24-hour format
	showWeekends: true,
	// Locale settings
	locale: "", // Empty string means auto-detect from browser
	// Default event type visibility
	defaultShowScheduled: true,
	defaultShowDue: true,
	defaultShowTimeEntries: false,
	defaultShowRecurring: true,
	// Timeblocking settings
	enableTimeblocking: false, // Disabled by default - toggleable feature
	defaultShowTimeblocks: true,
	defaultTimeblockColor: "#6366f1",
	timeblockAttachmentSearchOrder: "name-asc",
	// Calendar behavior
	nowIndicator: true,
	selectMirror: true,
	weekNumbers: false,
	// Today highlighting
	showTodayHighlight: true,
	// Event display
	eventMinHeight: 15, // FullCalendar default
};

export const DEFAULT_ICS_INTEGRATION_SETTINGS: ICSIntegrationSettings = {
	defaultNoteTemplate: "",
	defaultNoteFolder: "",
	icsNoteFilenameFormat: "title", // Default to using the event title for ICS notes
	customICSNoteFilenameTemplate: "{title}", // Simple title template for ICS notes
	// Automatic export defaults
	enableAutoExport: false,
	disableAutoExportOnMobile: false,
	autoExportPath: "tasknotes-calendar.ics",
	autoExportInterval: 60, // 60 minutes by default
	useDurationForExport: false, // Preserve existing behavior: use due date as DTEND
	excludeArchivedFromExport: false, // Preserve existing behavior: include archived tasks
	excludeCompletedFromExport: false, // Preserve existing behavior: include completed tasks
	requireDueDateForExport: false, // Preserve existing behavior: include tasks without due dates
	requireScheduledDateForExport: false, // Preserve existing behavior: include tasks without scheduled dates
	// Task creation defaults
	useICSEndAsDue: false, // Preserve existing behavior: don't set due date from ICS events
	recurringEventRelatedNotesMode: "series", // Preserve existing behavior: link recurring event notes across the series
};

export const DEFAULT_GOOGLE_CALENDAR_EXPORT: GoogleCalendarExportSettings = {
	enabled: false, // Disabled by default - user must opt-in
	targetCalendarId: "", // Empty = user must select a calendar
	syncOnTaskCreate: true,
	syncOnTaskUpdate: true,
	syncOnTaskComplete: true,
	syncOnTaskDelete: true,
	eventTitleTemplate: "{{title}}", // Simple title by default
	includeDescription: true,
	syncTrigger: "scheduled", // Default to scheduled date
	createAsAllDay: true, // All-day events by default
	showAllDayAsFree: false, // Preserve Busy availability unless explicitly enabled
	defaultEventDuration: 60, // 1 hour if timed events
	includeObsidianLink: true, // Include link back to Obsidian
	defaultReminderMinutes: null, // No reminder override by default (user opts in)
	syncTimeblocks: false, // Timeblock sync is opt-in
	timeblockTargetCalendarId: "", // Empty = use the task target calendar
	timeblockEventTitleTemplate: "{{title}}",
};

export const DEFAULT_PROJECT_AUTOSUGGEST: ProjectAutosuggestSettings = {
	rows: ["{title|n(Title)}", "{aliases|n(Aliases)}", "{file.path|n(Path)}"],
	requiredTags: [],
	includeFolders: [],
	propertyKey: "",
	propertyValue: "",
};

// Default NLP triggers configuration
export const DEFAULT_NLP_TRIGGERS: NLPTriggersConfig = {
	triggers: [
		{
			propertyId: "tags",
			trigger: "#",
			enabled: true,
		},
		{
			propertyId: "contexts",
			trigger: "@",
			enabled: true,
		},
		{
			propertyId: "projects",
			trigger: "+",
			enabled: true,
		},
		{
			propertyId: "status",
			trigger: "*",
			enabled: true,
		},
		{
			propertyId: "priority",
			trigger: "!",
			enabled: false, // Disabled by default - priority uses keyword matching
		},
	],
};

export const DEFAULT_SETTINGS: TaskNotesSettings = {
	vaultTimeZone: "",
	dateDisplayFormat: "default",
	tasksFolder: "TaskNotes/Tasks",
	moveArchivedTasks: false,
	archiveFolder: "TaskNotes/Archive",
	taskTag: "task",
	taskIdentificationMethod: "tag", // Default to tag-based identification
	hideIdentifyingTagsInCards: true, // The identifying tag is on every task, so cards hide it by default
	hideIdentifyingTagsMode: "all", // Default to existing exact + hierarchical hiding behavior
	taskPropertyName: "",
	taskPropertyValue: "",
	excludedFolders: "", // Default to no excluded folders
	defaultTaskPriority: "normal",
	defaultTaskStatus: "open",
	// Task filename defaults
	taskFilenameFormat: "zettel", // Keep existing behavior as default
	storeTitleInFilename: true,
	customFilenameTemplate: "{{title}}", // Simple title template
	occurrenceFilenameTemplate: "",
	occurrenceFilenameTemplateProperty: "occurrenceFilenameTemplate",
	// Task creation defaults
	taskCreationDefaults: DEFAULT_TASK_CREATION_DEFAULTS,
	openTaskAfterCreation: "none",
	// Calendar view defaults
	calendarViewSettings: DEFAULT_CALENDAR_VIEW_SETTINGS,
	// Pomodoro defaults
	pomodoroWorkDuration: 25,
	pomodoroShortBreakDuration: 5,
	pomodoroLongBreakDuration: 15,
	pomodoroLongBreakInterval: 4,
	pomodoroAutoStartBreaks: true,
	pomodoroAutoStartWork: false,
	pomodoroNotifications: true,
	pomodoroSoundEnabled: true,
	pomodoroSoundVolume: 50,
	// New installs keep history in daily notes. Existing settings keep their saved value.
	pomodoroStorageLocation: "daily-notes",
	pomodoroMobileSidebar: "tab",
	showPomodoroInStatusBar: true,
	// Editor defaults
	enableTaskLinkOverlay: true,
	disableOverlayOnAlias: false,
	enableInstantTaskConvert: true,
	useDefaultsOnInstantConvert: true,
	preserveCheckboxOnConvert: false,
	taskModalTabMovesFocus: true,
	enableNaturalLanguageInput: true,
	nlpDefaultToScheduled: true,
	nlpEnterToSubmit: false,
	nlpLanguage: "en", // Default to English
	uiLanguage: "system",
	// NLP triggers
	nlpTriggers: DEFAULT_NLP_TRIGGERS,

	singleClickAction: "edit",
	doubleClickAction: "openNote",
	// Autosuggest project card defaults
	projectAutosuggest: DEFAULT_PROJECT_AUTOSUGGEST,

	// Inline task conversion defaults
	inlineTaskConvertFolder: "{{currentNotePath}}",
	// Suggestion performance defaults
	suggestionDebounceMs: 0,
	// Customization defaults
	fieldMapping: DEFAULT_FIELD_MAPPING,
	customStatuses: DEFAULT_STATUSES,
	customPriorities: DEFAULT_PRIORITIES,
	// Release notes defaults
	lastSeenVersion: undefined,
	showReleaseNotesOnUpdate: true,
	checkForUpdatesOnStartup: true,
	lastNotifiedReleaseVersion: undefined,
	// Status bar defaults
	showTrackedTasksInStatusBar: false,
	// Time tracking defaults
	autoStopTimeTrackingOnComplete: true,
	autoStopTimeTrackingNotification: false,
	// Relationships widget defaults (unified subtasks, projects, and dependencies)
	showRelationships: true,
	relationshipsPosition: "bottom",
	enableAdvancedDependencyTypes: false,
	// Task card in note defaults
	showTaskCardInNote: true,
	showCompletedTaskStrikethrough: true,
	completionMenuAsSubmenu: true,
	wrapTaskCardProperties: true,
	wrapInlineTaskProperties: false,
	// Task card expandable subtasks defaults
	showExpandableSubtasks: true,
	expandSubtasksByDefault: false,
	// Subtask chevron position default
	subtaskChevronPosition: "right",
	// Overdue behavior defaults
	hideCompletedFromOverdue: true,
	// ICS integration defaults
	icsIntegration: DEFAULT_ICS_INTEGRATION_SETTINGS,
	// Notification defaults
	enableNotifications: true,
	notificationType: "system",
	notificationSoundEnabled: false,
	notificationSoundVolume: 50,
	// HTTP API defaults
	enableAPI: false,
	apiPort: 8080,
	apiAuthToken: "",
	enableMCP: false,
	// Webhook defaults
	webhooks: [],
	// User Fields defaults (multiple)
	userFields: [],
	// Modal Fields Configuration defaults
	modalFieldsConfig: undefined, // Initialized on first use via migration
	// Split layout for task modals on wide screens
	enableModalSplitLayout: true, // Enabled by default
	// Default visible properties for task cards
	defaultVisibleProperties: [
		"status", // Status dot
		"priority", // Priority dot
		"due", // Due date
		"scheduled", // Scheduled date
		"projects", // Projects
		"contexts", // Contexts
		"tags", // Tags
		"blocked", // Blocked indicator
		"blocking", // Blocking indicator
	],
	// Default visible properties for inline task cards (more compact by default)
	inlineVisibleProperties: ["status", "priority", "due", "scheduled", "recurrence"],
	// Bases integration defaults
	enableMdbaseSpec: true,
	hideMdbaseFolders: true,
	autoCreateDefaultBasesFiles: true, // Auto-create missing default Base files on startup
	// Command-to-file mappings for view commands (v4)
	commandFileMapping: {
		"open-calendar-view": "TaskNotes/Views/mini-calendar-default.base",
		"open-kanban-view": "TaskNotes/Views/kanban-default.base",
		"open-tasks-view": "TaskNotes/Views/tasks-default.base",
		"open-advanced-calendar-view": "TaskNotes/Views/calendar-default.base",
		"open-agenda-view": "TaskNotes/Views/agenda-default.base",
		relationships: "TaskNotes/Views/relationships.base",
		"pomodoro-stats-base": "TaskNotes/Views/pomodoro-stats.base",
	},
	// Recurring task behavior defaults
	maintainDueDateOffsetInRecurring: false,
	resetCheckboxesOnRecurrence: false, // Off by default - user opts in
	// On for new setups; settings saved before it existed load with it off (#2521).
	resetRecurringStatusAfterOccurrence: true,
	// Frontmatter link format defaults
	useFrontmatterMarkdownLinks: false, // Default to wikilinks for compatibility
	// OAuth Calendar Integration defaults
	// OAuth client credentials and account tokens are stored in Obsidian SecretStorage.
	disableCalendarOnMobile: false,
	// Google Calendar selection (empty = show all calendars)
	enabledGoogleCalendars: [],
	// Google Calendar sync tokens (for incremental sync)
	googleCalendarSyncTokens: {},
	// Microsoft Calendar selection (empty = show all calendars)
	enabledMicrosoftCalendars: [],
	// Microsoft Calendar sync tokens (delta links for incremental sync)
	microsoftCalendarSyncTokens: {},
	// Google Calendar task export settings
	googleCalendarExport: DEFAULT_GOOGLE_CALENDAR_EXPORT,
	// Debug logging
	enableDebugLogging: false,
};

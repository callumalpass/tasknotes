import { uiData } from "./i18n/dataText";
import { dismissTooltips } from "./ui/kit/popover";
import { registerUndoKeyboard } from "./ui/kit/toast";
import { displayError } from "./i18n/runtime";
import { configLabel } from "./i18n/configLabels";
import { uiText } from "./i18n/runtime";
import { msg } from "@lingui/core/macro";
import {
	Notice,
	Plugin,
	WorkspaceLeaf,
	Editor,
	Menu,
	TAbstractFile,
	TFile,
	getLanguage,
} from "obsidian";

type Nullable<T> = T | null;

import { completeRecurringTaskWithUndo } from "./services/task-service/recurringCompletionUndo";
import { recurringCompletionMessage, showRecurringCompletionNotice } from "./ui/recurringCompletionNotice";
import { showTaskUndo, updateTaskProjectsWithUndo } from "./ui/taskPropertyPickers";
import { captureTaskUndo } from "./ui/taskMutationUndo";
import { showToast } from "./ui/kit/toast";
import {
	createDailyNote,
	getDailyNote,
	getAllDailyNotes,
	appHasDailyNotesPluginLoaded,
} from "obsidian-daily-notes-interface";
import { TaskNotesSettings } from "./types/settings";
import { generateBasesFileTemplate } from "./templates/defaultBasesFiles";
import {
	MINI_CALENDAR_VIEW_TYPE,
	RecurringCompletionOptions,
	TaskInfo,
	EVENT_DATA_CHANGED,
	EVENT_TASK_UPDATED,
	EVENT_DATE_CHANGED,
} from "./types";

import { TaskCreationModal } from "./modals/TaskCreationModal";
import { TaskEditModal } from "./modals/TaskEditModal";
import { openTaskSelector } from "./modals/TaskSelectorWithCreateModal";
import { ProjectSelectModal } from "./modals/ProjectSelectModal";
import { PomodoroService } from "./services/PomodoroService";
import { formatTime, getActiveTimeEntry } from "./utils/helpers";
import { convertUTCToLocalCalendarDate } from "./utils/dateUtils";
import { TaskManager } from "./utils/TaskManager";
import { DependencyCache } from "./utils/DependencyCache";
import { RequestDeduplicator, PredictivePrefetcher } from "./utils/RequestDeduplicator";
import { DOMReconciler, UIStateManager } from "./utils/DOMReconciler";
import { FieldMapper } from "./services/FieldMapper";
import { StatusManager } from "./services/StatusManager";
import { PriorityManager } from "./services/PriorityManager";
import { TaskService } from "./services/TaskService";
import { isMaterializedOccurrenceTask } from "@tasknotes/model/operations";
import { FilterService } from "./services/FilterService";
import { TaskStatsService } from "./services/TaskStatsService";
import type { ViewPerformanceService } from "./services/ViewPerformanceService";
import { AutoArchiveService } from "./services/AutoArchiveService";
import { DragDropManager } from "./utils/DragDropManager";
import { formatDateForStorage, getTodayLocal } from "./utils/dateUtils";
import { ICSSubscriptionService } from "./services/ICSSubscriptionService";
import { ICSNoteService } from "./services/ICSNoteService";
import { StatusBarService } from "./ui/StatusBarService";
import { ProjectSubtasksService } from "./services/ProjectSubtasksService";
import { ExpandedProjectsService } from "./services/ExpandedProjectsService";
import { NotificationService } from "./ui/NotificationService";
import { AutoExportService } from "./services/AutoExportService";
// Type-only import for HTTPAPIService (actual import is dynamic on desktop only)
import type { HTTPAPIService } from "./services/HTTPAPIService";
import { createI18nService, I18nService } from "./i18n";
import { languagePackConfig } from "./i18n/languagePackConfig";
import type { LanguagePackController } from "./i18n/LanguagePackController";
import { createLanguagePackController } from "./bootstrap/languagePacks";
import { OAuthService } from "./services/OAuthService";
import { OAuthSecretStore } from "./services/OAuthSecretStore";
import { migrateLegacyOAuthData, stripLegacyOAuthData } from "./services/oauthSecretMigration";
import {
	loadDeviceLocalSettings,
	persistDeviceLocalSettings,
	stripDeviceLocalSettings,
	type DeviceLocalSettings,
} from "./settings/deviceLocalSettings";
import { GoogleCalendarService } from "./services/GoogleCalendarService";
import { MicrosoftCalendarService } from "./services/MicrosoftCalendarService";
import { CalendarProviderRegistry, type GoogleCalendarSource } from "./services/CalendarProvider";
import type { HostedGoogleCalendarService } from "./services/HostedGoogleCalendarService";
import { TaskCalendarSyncService } from "./services/TaskCalendarSyncService";
import { addTaskToProject, assignTaskAsSubtask } from "./services/taskRelationshipActions";
import {
	initializeAfterLayoutReady,
	registerBasesIntegration,
} from "./bootstrap/pluginBootstrap";
import { cleanupPluginRuntime, initializePluginRuntime } from "./bootstrap/pluginRuntime";
import {
	ensureDefaultBasesViewFiles,
	type DefaultBasesFileResult,
} from "./bootstrap/defaultBasesFiles";
import { openStarterNote as openStarterNoteFile } from "./bootstrap/starterNote";
import {
	getAvailableTaskNotesReleaseVersion,
	shouldNotifyForRelease,
	TASKNOTES_COMMUNITY_PLUGIN_URL,
} from "./api/releaseCheck";
import { buildCurrentNoteConversionTaskInfo } from "./services/task-service/currentNoteConversion";
import {
	applyParentNoteProjectDefault,
	shouldApplyParentNoteProjectDefault,
} from "./utils/taskCreationPrepopulation";
import type { ParentNoteProjectDefaultContext } from "./utils/taskCreationPrepopulation";
import { applySearchQueryToView, buildPropertySearchQuery } from "./utils/obsidianSearchView";
import { TaskContextMenu } from "./components/TaskContextMenu";
import {
	LoadedSettingsData,
	buildSettingsDataForSave,
	buildSavedSettingsSnapshot,
	buildSettingsFromLoadedData,
	loadPluginSettingsDataWithRetry,
	pluginDataFileExists,
} from "./settings/settingsPersistence";
import { startDateChangeDetection, type DateChangeDetectionControls } from "./bootstrap/dateChangeDetection";
import { VaultTimeZoneService } from "./services/VaultTimeZoneService";
import { createTaskNotesLogger } from "./utils/tasknotesLogger";
import { sanitizeLinkAliasText } from "./utils/linkAliasUtils";
import { generateLink } from "./utils/linkUtils";
import { withPluginDataWriteLock } from "./utils/pluginDataWriteLock";
import { TASKNOTES_RUNTIME_LIFECYCLE_RAW_EVENTS } from "./api/runtime-api";
import {
	createTaskNotesPerformanceProfiler,
	TaskNotesPerformanceProfiler,
} from "./utils/PerformanceProfiler";

const tasknotesLogger = createTaskNotesLogger({ tag: "Main" });

type DailyNoteMoment = Parameters<typeof getDailyNote>[0];
type TaskLinkDetectionServiceInstance =
	import("./services/TaskLinkDetectionService").TaskLinkDetectionService;
type TaskLinkMatch = ReturnType<TaskLinkDetectionServiceInstance["findWikilinks"]>[number];
type SubmenuMenuItem = {
	setSubmenu(): Menu;
};

function getSubmenu(item: unknown): Menu {
	return (item as SubmenuMenuItem).setSubmenu();
}

export default class TaskNotesPlugin extends Plugin {
	settings: TaskNotesSettings;
	/** Settings as saved before this session's load-time migrations (mdbase legacy recognition only). */
	savedSettingsSnapshot: TaskNotesSettings | null = null;
	i18n: I18nService;
	private languagePackController?: LanguagePackController;
	private settingsLoadCompromised = false;
	private settingsDataSavePromise: Promise<void> | null = null;
	private settingsDataSaveRequested = false;

	// Ready promise to signal when initialization is complete
	private readyPromise: Promise<void>;
	private resolveReady: () => void;

	// Task manager for just-in-time task lookups (also handles events)
	cacheManager: TaskManager;
	emitter: TaskManager;

	// Dependency cache for relationships that need indexing
	dependencyCache: DependencyCache;

	// Performance optimization utilities
	requestDeduplicator: RequestDeduplicator;
	predictivePrefetcher: PredictivePrefetcher;
	domReconciler: DOMReconciler;
	uiStateManager: UIStateManager;
	performanceProfiler: TaskNotesPerformanceProfiler;

	// Pomodoro service
	pomodoroService: PomodoroService;

	// Customization services
	fieldMapper: FieldMapper;
	statusManager: StatusManager;
	priorityManager: PriorityManager;

	// Business logic services
	taskService: TaskService;
	filterService: FilterService;
	taskStatsService: TaskStatsService;
	projectSubtasksService: ProjectSubtasksService;
	expandedProjectsService: ExpandedProjectsService;
	autoArchiveService: AutoArchiveService;
	viewPerformanceService: ViewPerformanceService;

	// Task selection service for batch operations
	taskSelectionService: import("./services/TaskSelectionService").TaskSelectionService;
	workspaceNavigationService: import("./ui/WorkspaceNavigationService").WorkspaceNavigationService;
	taskActionCoordinator: import("./ui/TaskActionCoordinator").TaskActionCoordinator;
	settingsLifecycleService: import("./services/SettingsLifecycleService").SettingsLifecycleService;
	commandRegistry: import("./commands/TranslatedCommandRegistry").TranslatedCommandRegistry;

	// Editor services
	taskLinkDetectionService?: import("./services/TaskLinkDetectionService").TaskLinkDetectionService;
	instantTaskConvertService?: import("./services/InstantTaskConvertService").InstantTaskConvertService;

	// Drag and drop manager
	dragDropManager: DragDropManager;

	// ICS subscription service
	icsSubscriptionService: ICSSubscriptionService;

	// ICS note service for creating notes/tasks from ICS events
	icsNoteService: ICSNoteService;

	// Auto export service for continuous ICS export
	autoExportService: AutoExportService;

	// Status bar service
	statusBarService: StatusBarService;

	// Notification service
	notificationService: NotificationService;

	// HTTP API service
	apiService?: HTTPAPIService;

	// Public JavaScript API for in-vault scripts
	api: import("./api/TaskNotesAPI").TaskNotesPublicAPI;

	// OAuth services
	oauthService: OAuthService;
	oauthSecretStore: OAuthSecretStore;
	private oauthSecretStorageReady = false;
	private deviceLocalStorageReady = false;

	// Google Calendar: the one source the views read. It is the TaskNotes
	// calendar service while this device is signed in to it, and otherwise the
	// person's own Google application.
	googleCalendarService: GoogleCalendarSource;
	ownGoogleCalendarService: GoogleCalendarService;
	hostedGoogleCalendarService: HostedGoogleCalendarService;

	// Microsoft Calendar service
	microsoftCalendarService: MicrosoftCalendarService;

	// Calendar provider registry for abstraction
	calendarProviderRegistry: CalendarProviderRegistry;

	// Task-to-Google Calendar sync service
	taskCalendarSyncService: TaskCalendarSyncService;
	taskFileLifecycleReconciliationService?: import("./services/TaskFileLifecycleReconciliationService").TaskFileLifecycleReconciliationService;

	vaultTimeZoneService: VaultTimeZoneService;
	private dateChangeDetection?: DateChangeDetectionControls;

	// mdbase-spec generation service
	mdbaseSpecService: import("./services/MdbaseSpecService").MdbaseSpecService;

	// Event listener cleanup
	taskUpdateListenerForEditor: unknown = null;
	relationshipsReadingModeCleanup: (() => void) | null = null;
	taskCardReadingModeCleanup: (() => void) | null = null;

	// Initialization guard to prevent duplicate initialization
	initializationComplete = false;

	// Migration state management
	private newInstall = false;
	get isNewInstall(): boolean {
		return this.newInstall;
	}

	// Bases registration state management
	basesRegistered = false;
	basesRegistrationRetryIntervalId: number | null = null;

	/**
	 * Get the system UI locale with proper priority order for TaskNotes plugin.
	 *
	 * Priority order for "System default" language setting:
	 * 1. Obsidian's configured language (what users expect for plugin behavior)
	 * 2. Browser/system locale (fallback if Obsidian language unavailable)
	 * 3. English (ultimate fallback)
	 *
	 * This ensures that when users select "System default", TaskNotes respects
	 * their Obsidian language setting first, which is the most intuitive behavior
	 * for an Obsidian plugin.
	 */
	private getSystemUILocale(): string {
		// Priority 1: Get Obsidian's configured language (this is what users expect!)
		try {
			const obsidianLanguage = getLanguage();
			if (obsidianLanguage) {
				return obsidianLanguage;
			}
		} catch {
			// Silently continue to next attempt if getLanguage() fails
		}

		// Priority 2: Fall back to browser/system locale
		if (typeof navigator !== "undefined" && navigator.language) {
			return navigator.language;
		}

		// Priority 3: Ultimate fallback
		return "en";
	}

	private refreshLocalizedViews(): void {
		// Views source their labels via getDisplayText; they'll pick up translations on next refresh.
		// For now we don't force-refresh to avoid disrupting the workspace layout.
	}

	async setUILanguage(locale: string): Promise<boolean> {
		if (!this.languagePackController) {
			this.i18n.setLocale(locale);
			return true;
		}
		try {
			return await this.languagePackController.setLocale(locale);
		} catch (error) {
			tasknotesLogger.warn("Could not load interface language pack", {
				category: "provider",
				operation: "load-language-pack",
				details: { locale, error: String(error) },
			});
			new Notice(
				this.i18n.translate(msg({ message: "Could not load {language}. The current language is unchanged. Retry in the interface language settings.", context: "notices.languagePackDownloadFailed" }), {
					language: this.i18n.getNativeLanguageName(this.i18n.getPreferredLocale(locale)),
				})
			);
			return false;
		}
	}

	async onload() {
		const pluginDocument = activeDocument;
		const undoDocuments = new Set<Document>([pluginDocument]);
		this.app.workspace.iterateAllLeaves(leaf => undoDocuments.add(leaf.view.containerEl.ownerDocument));
		for (const doc of undoDocuments) this.register(registerUndoKeyboard(doc.body, this.app.vault));
		this.registerEvent(this.app.workspace.on("window-open", (_workspaceWindow, win) => {
			this.register(registerUndoKeyboard(win.document.body, this.app.vault));
		}));
		this.registerDomEvent(pluginDocument, "keydown", () => dismissTooltips(pluginDocument), true);
		this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
			dismissTooltips(activeDocument);
		}));
		// Create the promise and store its resolver
		this.readyPromise = new Promise((resolve) => {
			this.resolveReady = resolve;
		});

		await this.loadSettings();
		this.vaultTimeZoneService = new VaultTimeZoneService(this.app.vault, () => this.settings.vaultTimeZone, () => {
			if (this.dateChangeDetection && !this.dateChangeDetection.checkDateChange()) {
				this.emitter.trigger(EVENT_DATE_CHANGED);
			}
			this.dateChangeDetection?.scheduleNextMidnightCheck();
			this.notificationService?.refreshForTimeZoneChange();
			void this.icsSubscriptionService?.refreshAllSubscriptions();
			if (this.cacheManager) this.notifyDataChanged();
		});
		await this.vaultTimeZoneService.initialize((ref) => this.registerEvent(ref));
		this.performanceProfiler = createTaskNotesPerformanceProfiler({
			isEnabled: () => this.settings?.enableDebugLogging === true,
			logger: createTaskNotesLogger({
				tag: "PerformanceProfiler",
				isDebugEnabled: () => this.settings?.enableDebugLogging === true,
			}),
		});

		this.i18n = createI18nService({
			initialLocale: this.settings.uiLanguage ?? "system",
			getSystemLocale: () => this.getSystemUILocale(),
		});

		this.i18n.on("locale-changed", ({ current }) => {
			// A cached/downloaded locale may arrive during startup, after commands register.
			this.commandRegistry?.refreshTranslations();
			if (!this.initializationComplete) {
				return;
			}
			const languageLabel = this.i18n.getNativeLanguageName(current);
			new Notice(this.i18n.translate(msg({ message: "Language changed to {language}.", context: "notices.languageChanged" }), { language: languageLabel }));
			this.refreshLocalizedViews();
		});

		if (languagePackConfig) {
			this.languagePackController = createLanguagePackController(
				this.app,
				this.manifest,
				this.i18n,
				languagePackConfig
			);
			// Startup uses bundled English immediately; never wait for the network.
			void this.setUILanguage(this.settings.uiLanguage ?? "system");
		}

		await initializePluginRuntime(this);
		this.registerTaskNotesFileMenuActions();

		// Not awaited: if Bases has not loaded yet this schedules a retry timer,
		// and initializeAfterLayoutReady attempts registration again.
		void registerBasesIntegration(this);

		// Defer expensive initialization until layout is ready
		this.app.workspace.onLayoutReady(() => {
			void this.initializeAfterLayoutReady();
		});

		// At the very end of onload, resolve the promise to signal readiness
		this.resolveReady();
		this.emitter.trigger(TASKNOTES_RUNTIME_LIFECYCLE_RAW_EVENTS.ready, {
			timestamp: new Date().toISOString(),
		});
	}

	private registerTaskNotesFileMenuActions(): void {
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file, source) => {
				this.addTaskNotesFileMenuActions(menu, file, source);
			})
		);
	}

	addTaskNotesFileMenuActions(menu: Menu, file: TAbstractFile, source?: string): void {
		if (source === "tasknotes-context-menu") {
			return;
		}

		if (!(file instanceof TFile)) {
			return;
		}

		const metadata = this.app.metadataCache.getFileCache(file);
		if (!metadata?.frontmatter || !this.cacheManager.isTaskFile(metadata.frontmatter)) {
			return;
		}

		menu.addSeparator();
		menu.addItem((item) => {
			item.setTitle(this.i18n.translate(msg({ message: "Edit task", context: "modals.taskEdit.title" })));
			item.setIcon("pencil");
			item.setSection("tasknotes");
			item.onClick(() => {
				void this.openTaskEditModalForFile(file);
			});
		});

		const task = this.cacheManager.getCachedTaskInfoSync(file.path);
		if (!task) {
			return;
		}

		menu.addItem((item) => {
			item.setTitle(this.i18n.translate(msg({ message: "TaskNotes", context: "common.appName" })));
			item.setIcon("list-checks");
			item.setSection("tasknotes");
			const submenu = getSubmenu(item);
			TaskContextMenu.addToMenu(submenu, {
				task,
				plugin: this,
				targetDate: getTodayLocal(),
				onUpdate: () => {
					this.app.workspace.trigger("tasknotes:refresh-views");
				},
			});
		});
	}

	/**
	 * Initialize HTTP API service (desktop only)
	 */
	async initializeAfterLayoutReady(): Promise<void> {
		await initializeAfterLayoutReady(this);
	}

	/**
	 * Initialize heavy services lazily in the background
	 */
	initializeServicesLazily(): void {
		void import("./bootstrap/pluginBootstrap").then(({ initializeServicesLazily }) => {
			initializeServicesLazily(this);
		});
	}

	/**
	 * Warm up TaskManager indexes for better performance
	 */
	async warmupProjectIndexes(): Promise<void> {
		try {
			// Simple approach: just trigger the lazy index building once
			// This is much more efficient than processing individual files
			// Trigger index building with a single call - this will process all files internally
			this.cacheManager.getTasksForDate(new Date().toISOString().split("T")[0]);
		} catch (error) {
			tasknotesLogger.error("[TaskNotes] Error during project index warmup:", {
				category: "internal",
				operation: "project-index-warmup",
				error: error,
			});
		}
	}

	/**
	 * Public method for views to wait for readiness
	 */
	async onReady(): Promise<void> {
		await this.readyPromise;
	}

	/**
	 * Set up event listeners for status bar updates
	 */
	setupStatusBarEventListeners(): void {
		if (!this.statusBarService) {
			return;
		}

		// Listen for task updates that might affect time tracking
		this.registerEvent(
			this.emitter.on(EVENT_TASK_UPDATED, () => {
				// Small delay to ensure task state changes are fully propagated
				window.setTimeout(() => {
					this.statusBarService.requestUpdate();
				}, 100);
			})
		);

		// Listen for general data changes
		this.registerEvent(
			this.emitter.on(EVENT_DATA_CHANGED, () => {
				// Small delay to ensure data changes are fully propagated
				window.setTimeout(() => {
					this.statusBarService.requestUpdate();
				}, 100);
			})
		);

		// Listen for Pomodoro events if Pomodoro service is available
		if (this.pomodoroService) {
			// Listen for Pomodoro start events
			this.registerEvent(
				this.emitter.on("pomodoro-start", () => {
					window.setTimeout(() => {
						this.statusBarService.requestUpdate();
					}, 100);
				})
			);

			// Listen for Pomodoro stop events
			this.registerEvent(
				this.emitter.on("pomodoro-stop", () => {
					window.setTimeout(() => {
						this.statusBarService.requestUpdate();
					}, 100);
				})
			);

			// Listen for Pomodoro state changes
			this.registerEvent(
				this.emitter.on("pomodoro-state-changed", () => {
					window.setTimeout(() => {
						this.statusBarService.requestUpdate();
					}, 100);
				})
			);
		}
	}

	setupTimeTrackingEventListeners(): void {
		this.settingsLifecycleService.setupTimeTrackingEventListeners();
	}

	/**
	 * Check for version updates and show release notes if needed
	 */
	async checkForVersionUpdate(): Promise<void> {
		try {
			const currentVersion = this.manifest.version;
			const lastSeenVersion = this.settings.lastSeenVersion;

			// If this is a new install or version has changed, show release notes (if enabled)
			if (lastSeenVersion && lastSeenVersion !== currentVersion) {
				const showReleaseNotes = this.settings.showReleaseNotesOnUpdate ?? true;
				if (showReleaseNotes) {
					// Show release notes after a delay to ensure UI is ready
					window.setTimeout(() => {
						void (async () => {
							await this.activateReleaseNotesView();
							// Update lastSeenVersion immediately after showing the release notes
							// This ensures they only show once per version
							this.settings.lastSeenVersion = currentVersion;
							await this.saveSettings();
						})();
					}, 1500); // Slightly longer delay than migration to avoid conflicts
				} else {
					// Still update lastSeenVersion even if not showing release notes
					this.settings.lastSeenVersion = currentVersion;
					await this.saveSettings();
				}
			}

			// Update lastSeenVersion if it hasn't been set yet (new install)
			if (!lastSeenVersion) {
				this.settings.lastSeenVersion = currentVersion;
				await this.saveSettings();
			}
		} catch (error) {
			tasknotesLogger.error("Error checking for version update:", {
				category: "configuration",
				operation: "checking-version-update",
				error: error,
			});
		}
	}

	async checkForNewReleaseOnStartup(): Promise<void> {
		if (this.settings.checkForUpdatesOnStartup === false) {
			return;
		}

		try {
			const availableVersion = await getAvailableTaskNotesReleaseVersion();
			if (
				!shouldNotifyForRelease(
					this.manifest.version,
					availableVersion,
					this.settings.lastNotifiedReleaseVersion
				)
			) {
				return;
			}

			this.settings.lastNotifiedReleaseVersion = availableVersion;
			await this.saveSettingsDataOnly();
			new Notice(this.createReleaseAvailableNotice(availableVersion), 15000);
		} catch (error) {
			tasknotesLogger.debug("Release check failed", {
				category: "provider",
				operation: "check-release",
				error,
			});
		}
	}

	private createReleaseAvailableNotice(version: string): DocumentFragment {
		const fragment = activeWindow.createFragment();
		fragment.appendText(
			this.i18n.translate(msg({ message: "TaskNotes {version} is available.", context: "notices.releaseAvailable.message" }), {
				version,
			})
		);
		fragment.appendText(" ");

		const link = activeWindow.createEl("a");
		link.textContent = this.i18n.translate(msg({ message: "Open in community plugins", context: "notices.releaseAvailable.action" }));
		link.href = TASKNOTES_COMMUNITY_PLUGIN_URL;
		link.addEventListener("click", (event) => {
			event.preventDefault();
			window.open(TASKNOTES_COMMUNITY_PLUGIN_URL, "_blank");
		});

		fragment.appendChild(link);
		return fragment;
	}

	// Methods for updating shared state and emitting events

	/**
	 * Notify views that data has changed and views should refresh
	 * @param filePath Optional path of the file that changed (for targeted cache invalidation)
	 * @param force Whether to force a full cache rebuild
	 * @param triggerRefresh Whether to trigger a full UI refresh (default true)
	 */
	notifyDataChanged(filePath?: string, force = false, triggerRefresh = true): void {
		// Clear cache entries for native cache manager
		if (filePath) {
			this.cacheManager.clearCacheEntry(filePath);

			// Clear task link detection cache for this file
			if (this.taskLinkDetectionService) {
				this.taskLinkDetectionService.clearCacheForFile(filePath);
			}
		} else if (force) {
			// Full cache clear if forcing
			void this.cacheManager.clearAllCaches();

			// Clear task link detection cache completely
			if (this.taskLinkDetectionService) {
				this.taskLinkDetectionService.clearCache();
			}
		}

		// Only emit refresh event if triggerRefresh is true
		if (triggerRefresh) {
			// Use requestAnimationFrame for better UI timing instead of setTimeout
			window.requestAnimationFrame(() => {
				this.emitter.trigger(EVENT_DATA_CHANGED);
				this.emitter.trigger(TASKNOTES_RUNTIME_LIFECYCLE_RAW_EVENTS["cache.changed"], {
					filePath,
					force,
					timestamp: new Date().toISOString(),
				});
			});
		}
	}

	/**
	 * Set up date change detection to refresh task states when the date rolls over
	 */
	setupDateChangeDetection(): void {
		this.dateChangeDetection = startDateChangeDetection({
			registerTimer: (timerId) => this.registerInterval(timerId),
			emitDateChanged: () => this.emitter.trigger(EVENT_DATE_CHANGED),
		});
	}

	onunload() {
		this.vaultTimeZoneService?.dispose();
		this.languagePackController?.dispose();
		this.emitter?.trigger(TASKNOTES_RUNTIME_LIFECYCLE_RAW_EVENTS.unloading, {
			timestamp: new Date().toISOString(),
		});
		void (this.api as import("./api/TaskNotesAPI").TaskNotesAPI | undefined)?.dispose();
		void cleanupPluginRuntime(this);
	}

	private async pluginDataFileExists(): Promise<boolean> {
		return pluginDataFileExists(this);
	}

	async loadPluginDataForSafeWrite(operation: string): Promise<Record<string, unknown> | null> {
		const loadedData = (await this.loadData()) as Record<string, unknown> | null | undefined;
		if (
			loadedData === undefined ||
			(loadedData === null && (await this.pluginDataFileExists()))
		) {
			this.settingsLoadCompromised = true;
			tasknotesLogger.warn(
				"[TaskNotes] Skipping plugin data save because data.json could not be read.",
				{
					category: "configuration",
					operation: "load-plugin-data-for-safe-write",
					details: {
						requestedOperation: operation,
						settingsSavesBlocked: true,
					},
				}
			);
			return null;
		}

		if (loadedData === null) {
			return {};
		}

		if (typeof loadedData === "object" && !Array.isArray(loadedData)) {
			return loadedData;
		}

		tasknotesLogger.warn(
			"[TaskNotes] Skipping plugin data save because loaded plugin data was not an object.",
			{
				category: "configuration",
				operation: "load-plugin-data-for-safe-write",
				details: {
					requestedOperation: operation,
					dataType: Array.isArray(loadedData) ? "array" : typeof loadedData,
				},
			}
		);
		return null;
	}

	private async loadSettingsData(): Promise<LoadedSettingsData | null> {
		this.settingsLoadCompromised = false;

		const result = await loadPluginSettingsDataWithRetry(this);
		this.settingsLoadCompromised = result.compromised;
		if (result.compromised) {
			tasknotesLogger.error("Settings data could not be read safely", {
				category: "internal",
				operation: "load-settings-data",
				details: {
					...result.failure,
					settingsSavesBlocked: true,
				},
			});
			this.showUnreadableSettingsNotice();
			throw new Error(
				"TaskNotes settings are unreadable; restore settings before loading the plugin."
			);
		}
		return result.data;
	}

	/**
	 * Obsidian reports only "Failed to load" when onload throws. Say why, and that
	 * reinstalling deletes the settings file this guard is protecting (#2559).
	 */
	private showUnreadableSettingsNotice(): void {
		const i18n = createI18nService({
			initialLocale: "system",
			getSystemLocale: () => this.getSystemUILocale(),
		});
		new Notice(
			i18n.translate(
				msg({
					message:
						"TaskNotes did not start because its settings file could not be read. Your settings have not been changed. Restart Obsidian to try again. Reinstalling TaskNotes deletes its settings.",
					context: "notices.settingsUnreadable",
				})
			),
			0
		);
	}


	/**
	 * @param fromExternalChange data.json changed on disk, usually through sync. It is
	 * migrated in memory but not written back: a device still on v4 adds the stripped
	 * keys again on its next load, so writing would never settle. The next save on this
	 * device stores the migrated settings.
	 */
	async loadSettings(fromExternalChange = false) {
		let loadedData = await this.loadSettingsData();
		this.oauthSecretStore ??= new OAuthSecretStore(this.app.secretStorage);
		this.oauthSecretStorageReady = false;
		this.deviceLocalStorageReady = false;
		let deviceLocal: DeviceLocalSettings | null = null;

		if (!this.settingsLoadCompromised) {
			const migration = migrateLegacyOAuthData(loadedData, this.oauthSecretStore);
			// Copy values from earlier versions to device storage before data.json drops them.
			deviceLocal = loadDeviceLocalSettings(this.app, migration.data);
			const sanitized = migration.data && stripDeviceLocalSettings(migration.data);
			if (!fromExternalChange && (migration.changed || sanitized !== migration.data) && sanitized) {
				await super.saveData(sanitized);
			}
			loadedData = sanitized;
			this.oauthSecretStorageReady = true;
			this.deviceLocalStorageReady = true;
		}

		this.savedSettingsSnapshot = buildSavedSettingsSnapshot(loadedData);
		const { settings, shouldPersistMigratedSettings } = buildSettingsFromLoadedData(loadedData);
		if (deviceLocal) Object.assign(settings, deviceLocal);
		this.settings = settings;
		this.newInstall = !loadedData && !settings.lastSeenVersion;

		if (shouldPersistMigratedSettings && !fromExternalChange) {
			// Save the migrated settings to include new field mappings (non-blocking)
			window.setTimeout(() => {
				void (async () => {
					try {
						await this.saveSettingsDataOnly();
					} catch (error) {
						tasknotesLogger.error("Failed to save migrated settings:", {
							category: "configuration",
							operation: "save-migrated-settings",
							error: error,
						});
					}
				})();
			}, 100);
		}

		// Cache setting migration is no longer needed (native cache only)
	}

	async saveData(data: unknown): Promise<void> {
		let sanitizedData = data;
		if (typeof data === "object" && data !== null && !Array.isArray(data)) {
			let record = data as Record<string, unknown>;
			if (this.deviceLocalStorageReady) {
				record = persistDeviceLocalSettings(this.app, record);
			}
			if (this.oauthSecretStorageReady) {
				record = stripLegacyOAuthData(record);
			}
			sanitizedData = record;
		}
		await super.saveData(sanitizedData);
	}

	async saveSettings() {
		await this.settingsLifecycleService.saveSettings();
	}

	/**
	 * Persist settings to disk without triggering runtime side-effects.
	 * Intended for background/internal updates (e.g., sync token writes).
	 */
	async saveSettingsDataOnly(): Promise<void> {
		this.settingsDataSaveRequested = true;
		if (!this.settingsDataSavePromise) {
			this.settingsDataSavePromise = this.drainSettingsDataSaves();
		}

		await this.settingsDataSavePromise;
	}

	private async drainSettingsDataSaves(): Promise<void> {
		try {
			while (this.settingsDataSaveRequested) {
				this.settingsDataSaveRequested = false;
				await this.writeSettingsDataOnlyOnce();
			}
		} finally {
			this.settingsDataSavePromise = null;
			if (this.settingsDataSaveRequested) {
				await this.saveSettingsDataOnly();
			}
		}
	}

	private async writeSettingsDataOnlyOnce(): Promise<void> {
		if (this.settingsLoadCompromised) {
			tasknotesLogger.warn(
				"[TaskNotes] Skipping settings save because settings data could not be read safely during startup.",
				{
					category: "configuration",
					operation: "skipping-settings-save-because-settings-data-read-safely-startup",
				}
			);
			return;
		}

		await withPluginDataWriteLock(this, async () => {
			const data = await this.loadPluginDataForSafeWrite("save-settings-data-only");
			if (!data) {
				return;
			}

			await this.saveData(buildSettingsDataForSave(data, this.settings));
		});
	}

	async onExternalSettingsChange(): Promise<void> {
		await this.settingsLifecycleService.onExternalSettingsChange();
	}

	// Helper method to create or activate a view of specific type
	private async revealLeafReady(leaf: WorkspaceLeaf): Promise<void> {
		await this.workspaceNavigationService.revealLeafReady(leaf);
	}

	// Helper method to create or activate a view of specific type
	async activateView(viewType: string) {
		return this.workspaceNavigationService.activateView(viewType);
	}

	async activateCalendarView() {
		return this.workspaceNavigationService.activateCalendarView();
	}

	async activateAgendaView() {
		return this.workspaceNavigationService.activateAgendaView();
	}

	async activatePomodoroView() {
		return this.workspaceNavigationService.activatePomodoroView();
	}

	async activateReleaseNotesView() {
		return this.workspaceNavigationService.activateReleaseNotesView();
	}

	async openBasesFileForCommand(commandId: string, preferredView?: string): Promise<void> {
		await this.workspaceNavigationService.openBasesFileForCommand(commandId, preferredView);
	}

	/**
	 * Create default .base files in TaskNotes/Views/ directory
	 * Called from settings UI
	 */
	async createDefaultBasesFiles(options: { overwriteExisting?: boolean } = {}): Promise<void> {
		const { created, updated, skipped } = await this.ensureBasesViewFiles(options);

		if (created.length > 0) {
			new Notice(
				this.i18n.translate(msg({ message: "Created default Bases files ({count}):\n{files}", context: "notices.commands.basesCreated" }), {
					count: created.length,
					files: created.join("\n"),
				}),
				8000
			);
		}

		if (updated.length > 0) {
			new Notice(
				this.i18n.translate(msg({ message: "Updated default Bases files ({count}):\n{files}", context: "notices.commands.basesUpdated" }), {
					count: updated.length,
					files: updated.join("\n"),
				}),
				8000
			);
		}

		if (skipped.length > 0 && created.length === 0 && updated.length === 0) {
			new Notice(
				this.i18n.translate(msg({ message: "Default Bases files already exist:\n{files}", context: "notices.commands.basesExist" }), { files: skipped.join("\n") }),
				8000
			);
		}
	}

	async updateDefaultBasesFiles(): Promise<DefaultBasesFileResult> {
		return this.ensureBasesViewFiles({ overwriteExisting: true });
	}

	async ensureBasesViewFiles(
		options: { overwriteExisting?: boolean } = {}
	): Promise<{ created: string[]; updated: string[]; skipped: string[] }> {
		const result = await ensureDefaultBasesViewFiles(
			{
				app: this.app,
				settings: this.settings,
				generateTemplate: (commandId) => generateBasesFileTemplate(commandId, this),
				warn: (message, error) => {
					if (error === undefined) {
						tasknotesLogger.warn(message, {
							category: "configuration",
							operation: "ensure-bases-view-files",
						});
					} else {
						tasknotesLogger.warn(message, {
							category: "configuration",
							operation: "ensure-bases-view-files",
							error: error,
						});
					}
				},
			},
			options
		);
		await this.workspaceNavigationService.repairOpenBasesLeaves(result.updated);
		return result;
	}

	/** Opens the Start Here guide, creating it if needed. */
	async openStarterNote(): Promise<void> {
		await openStarterNoteFile({
			app: this.app,
			warn: (message, error) => {
				tasknotesLogger.warn(message, {
					category: "configuration",
					operation: "open-starter-note",
					...(error === undefined ? {} : { error }),
				});
			},
		});
	}


	/**
	 * Open and activate the search pane with a search query.
	 */
	async openSearchPane(searchQuery: string): Promise<boolean> {
		const { workspace } = this.app;

		try {
			// Try to find existing search view first
			let searchLeaf = workspace.getLeavesOfType("search").first();

			if (!searchLeaf) {
				// Try to create/activate the search view in left sidebar
				const leftLeaf = workspace.getLeftLeaf(false);

				if (!leftLeaf) {
					tasknotesLogger.warn("Could not get left leaf for search pane", {
						category: "configuration",
						operation: "get-left-leaf-search-pane",
					});
					return false;
				}

				try {
					await leftLeaf.setViewState({
						type: "search",
						active: true,
					});
					searchLeaf = leftLeaf;
				} catch (error) {
					tasknotesLogger.warn("Failed to create search view:", {
						category: "persistence",
						operation: "create-search-view",
						error: error,
					});
					return false;
				}
			}

			if (!searchLeaf) {
				tasknotesLogger.warn("No search leaf available", {
					category: "configuration",
					operation: "no-search-leaf",
				});
				return false;
			}

			await this.revealLeafReady(searchLeaf);

			if (!applySearchQueryToView(searchLeaf.view, searchQuery)) {
				tasknotesLogger.warn("[TaskNotes] Could not find method to set search query", {
					category: "stale-data",
					operation: "find-method-set-search-query",
				});
				new Notice(
					this.i18n.translate(
						msg({
							message: "Search pane opened but could not set search query",
							context: "notices.commands.searchQueryFailed",
						})
					)
				);
				return false;
			}

			return true;
		} catch (error) {
			tasknotesLogger.error("[TaskNotes] Error opening search pane:", {
				category: "internal",
				operation: "opening-search-pane",
				error: error,
			});
			new Notice(
				this.i18n.translate(
					msg({
						message: "Failed to open search pane for query: {query}",
						context: "notices.commands.searchPaneFailed",
					}),
					{ query: uiData(searchQuery, "Obsidian search query syntax; preserve verbatim") }
				)
			);
			return false;
		}
	}

	/**
	 * Open and activate the search pane with a tag query
	 * (Renamed from openSearchPaneWithTag for cleaner API)
	 */
	async openTagsPane(tag: string): Promise<boolean> {
		return this.openSearchPane(`tag:${tag}`);
	}

	/**
	 * Open and activate the search pane with a frontmatter property query.
	 */
	async openPropertySearch(field: string, value: string): Promise<boolean> {
		return this.openSearchPane(buildPropertySearchQuery(field, value));
	}

	getLeafOfType(viewType: string): unknown {
		return this.workspaceNavigationService.getLeafOfType(viewType);
	}

	getCalendarLeaf(): unknown {
		return this.getLeafOfType(MINI_CALENDAR_VIEW_TYPE);
	}

	async navigateToCurrentDailyNote() {
		// Fix for issue #1223: Use getTodayLocal() to get the correct local calendar date
		// instead of new Date() which would be incorrectly converted by convertUTCToLocalCalendarDate()
		const date = getTodayLocal();
		await this.navigateToDailyNote(date, { isAlreadyLocal: true });
	}

	async navigateToDailyNote(date: Date, options?: { isAlreadyLocal?: boolean }) {
		try {
			// Check if Daily Notes plugin is enabled
			if (!appHasDailyNotesPluginLoaded()) {
				new Notice(this.i18n.translate(msg({ message: "Daily notes core plugin is not enabled. Please enable it in settings > core plugins.", context: "notices.commands.dailyNotesDisabled" })));
				return;
			}

			// Convert date to moment for the API
			// Fix for issue #857: Convert UTC-anchored date to local calendar date
			// before passing to moment() to ensure correct day is used
			// Fix for issue #1223: Skip conversion if the date is already local (e.g., from getTodayLocal())
			const localDate = options?.isAlreadyLocal ? date : convertUTCToLocalCalendarDate(date);
			const moment = (window as Window & { moment: (date: Date) => DailyNoteMoment }).moment(
				localDate
			);

			// Get all daily notes to check if one exists for this date
			const allDailyNotes = getAllDailyNotes();
			let dailyNote = getDailyNote(moment, allDailyNotes);
			let noteWasCreated = false;

			// If no daily note exists for this date, create one
			if (!dailyNote) {
				try {
					dailyNote = await createDailyNote(moment);
					noteWasCreated = true;
				} catch (error) {
					const errorMessage = error instanceof Error ? error.message : String(error);
					tasknotesLogger.error("Failed to create daily note:", {
						category: "persistence",
						operation: "create-daily-note",
						error: error,
					});
					new Notice(
						this.i18n.translate(msg({ message: "Failed to create daily note: {message}", context: "notices.commands.dailyNoteCreateFailed" }), {
							message: displayError(errorMessage),
						})
					);
					return;
				}
			}

			// Open the daily note
			if (dailyNote) {
				await this.app.workspace.getLeaf(false).openFile(dailyNote);

				// If we created a new daily note, refresh the cache to ensure it shows up in views
				if (noteWasCreated) {
					// Note: Cache rebuilding happens automatically on data change notification

					// Notify views that data has changed to trigger a UI refresh
					this.notifyDataChanged(dailyNote.path, false, true);
				}
			}
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			tasknotesLogger.error("Failed to navigate to daily note:", {
				category: "persistence",
				operation: "navigate-daily-note",
				error: error,
			});
			new Notice(
				this.i18n.translate(msg({ message: "Failed to navigate to daily note: {message}", context: "notices.commands.dailyNoteOpenFailed" }), {
					message: displayError(errorMessage),
				})
			);
		}
	}

	/**
	 * Apply dynamic CSS variables for custom statuses and priorities.
	 */
	injectCustomStyles(): void {
		// Remove the style element used by TaskNotes 4.12.0 and earlier.
		activeDocument.getElementById("tasknotes-custom-styles")?.remove();

		const rootStyle = activeDocument.documentElement.style;
		for (let index = rootStyle.length - 1; index >= 0; index -= 1) {
			const propertyName = rootStyle.item(index);
			if (propertyName.startsWith("--status-") || propertyName.startsWith("--priority-")) {
				rootStyle.removeProperty(propertyName);
			}
		}

		for (const [propertyName, value] of [
			...this.statusManager.getStatusColorVariables(),
			...this.priorityManager.getPriorityColorVariables(),
		]) {
			rootStyle.setProperty(propertyName, value);
		}
	}

	async updateTaskProperty(
		task: TaskInfo,
		property: keyof TaskInfo,
		value: TaskInfo[keyof TaskInfo],
		options: {
			silent?: boolean;
			suppressNotice?: boolean;
			completionDate?: string;
			onRecurringParentUpdated?: (original: TaskInfo, updated: TaskInfo) => void;
			confirmClearInstances?: (cleared: {
				complete: string[];
				skipped: string[];
			}) => Promise<boolean>;
		} = {}
	): Promise<TaskInfo> {
		try {
			// A declined clear-confirmation aborts the reschedule, so the success notice is suppressed below.
			let cancelledByUser = false;
			const confirmClearInstances =
				options.confirmClearInstances ??
				(options.silent
					? undefined
					: async (cleared: { complete: string[]; skipped: string[] }) => {
							const proceed = await this.confirmClearRescheduledInstances(cleared);
							if (!proceed) {
								cancelledByUser = true;
							}
							return proceed;
						});

			const updatedTask = await this.taskService.updateProperty(task, property, value, {
				...options,
				confirmClearInstances,
			});

			if (!options.silent && !options.suppressNotice && !cancelledByUser) {
				if (property === "status") {
					const statusValue = typeof value === "string" ? value : String(value);
					const statusConfig = this.statusManager.getStatusConfig(statusValue);
					new Notice(
						this.i18n.translate(msg({ message: "Task marked as ''{status}''", context: "notices.commands.statusChanged" }), {
							status: uiData(configLabel(statusConfig) || statusValue, "User-configured status label/value; never rewrite stored metadata"),
						})
					);
				} else {
					new Notice(this.i18n.translate(msg({ message: "Task updated", context: "notices.commands.taskUpdated" })));
				}
			}

			return updatedTask;
		} catch (error) {
			tasknotesLogger.error(`Failed to update task ${property}:`, {
				category: "validation",
				operation: "update-task",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to update task", context: "notices.commands.taskUpdateFailed" })));
			throw error;
		}
	}

	/**
	 * Ask the user to confirm clearing recorded completed/skipped instances that a
	 * reschedule would remove (the landing day for unmarked scheduled-anchored
	 * moves, or instances on or after the new date for completion-anchored tasks).
	 */
	private async confirmClearRescheduledInstances(cleared: {
		complete: string[];
		skipped: string[];
	}): Promise<boolean> {
		const { showConfirmationModal } = await import("./modals/ConfirmationModal");
		const dates = Array.from(new Set([...cleared.complete, ...cleared.skipped])).sort();
		return showConfirmationModal(this.app, {
			title: this.i18n.translate(msg({ message: "Clear recorded instances?", context: "contextMenus.task.completion.clearInstancesConfirmTitle" })),
			message: this.i18n.translate(
				msg({ message: "Rescheduling will clear these recorded completed/skipped instances on or after the new date: {dates}. They will no longer be marked complete or skipped. Continue?", context: "contextMenus.task.completion.clearInstancesConfirmMessage" }),
				{ dates: dates.join(", ") }
			),
			confirmText: this.i18n.translate(
				msg({ message: "Reschedule and clear", context: "contextMenus.task.completion.clearInstancesConfirmButton" })
			),
		});
	}

	/**
	 * Toggles a recurring task's completion status for the selected date
	 */
	async toggleRecurringTaskComplete(
		task: TaskInfo,
		date?: Date,
		options?: RecurringCompletionOptions & { onUndo?: (undo: () => Promise<boolean>, message?: string) => void }
	): Promise<TaskInfo> {
		try {
			const targetDate = await this.taskService.resolveRecurringTaskActionDate(task, date);
			const { updatedTask, occurrenceDate, completed, changed, undo } = await completeRecurringTaskWithUndo(
				this,
				task,
				targetDate,
				options
			);
			if (changed) {
				if (options?.onUndo) options.onUndo(undo, recurringCompletionMessage(this, updatedTask, occurrenceDate, completed));
				else showRecurringCompletionNotice(
					this,
					updatedTask,
					occurrenceDate,
					completed,
					undo
				);
			}
			return updatedTask;
		} catch (error) {
			tasknotesLogger.error("Failed to toggle recurring task completion:", {
				category: "persistence",
				operation: "toggle-recurring-task-completion",
				error: error,
			});
			if (!options?.onUndo) showToast({ message: this.i18n.translate(msg({ message: "Failed to update recurring task", context: "notices.commands.recurringUpdateFailed" })) });
			throw error;
		}
	}

	async toggleTaskArchive(task: TaskInfo): Promise<TaskInfo> {
		try {
			const receipt = await captureTaskUndo(this, task, () => this.taskService.toggleArchive(task));
			if (!receipt.task) throw new Error(`Missing archived task: ${task.path}`);
			const updatedTask = receipt.task;
			showTaskUndo(receipt.undo ? [receipt.undo] : [], false, 1, this.app.vault,
				`${task.title} · ${this.i18n.translate(
					updatedTask.archived
						? msg({ message: "Task archived", context: "notices.commands.archived" })
						: msg({ message: "Task unarchived", context: "notices.commands.unarchived" })
				)}`
			);
			return updatedTask;
		} catch (error) {
			tasknotesLogger.error("Failed to toggle task archive:", {
				category: "persistence",
				operation: "toggle-task-archive",
				error: error,
			});
			showTaskUndo([], true, 0, this.app.vault, task.title);
			throw error;
		}
	}

	async toggleTaskStatus(task: TaskInfo): Promise<TaskInfo> {
		try {
			const receipt = await captureTaskUndo(this, task, () => this.taskService.toggleStatus(task));
			if (!receipt.task) throw new Error(`Missing updated task: ${task.path}`);
			const updatedTask = receipt.task;
			const statusConfig = this.statusManager.getStatusConfig(updatedTask.status);
			showTaskUndo(receipt.undo ? [receipt.undo] : [], false, 1, this.app.vault,
				this.i18n.translate(msg({ message: "Task marked as ''{status}''", context: "notices.commands.statusChanged" }), {
					status: uiData(configLabel(statusConfig) || updatedTask.status, "User-configured status label/value; never rewrite stored metadata"),
				})
			);
			return updatedTask;
		} catch (error) {
			tasknotesLogger.error("Failed to toggle task status:", {
				category: "persistence",
				operation: "toggle-task-status",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to update task status", context: "notices.commands.statusFailed" })));
			throw error;
		}
	}

	openTaskCreationModal(prePopulatedValues?: Partial<TaskInfo>) {
		new TaskCreationModal(this.app, this, {
			prePopulatedValues: this.applyParentNoteProjectDefault(
				prePopulatedValues,
				"task-creation"
			),
		}).open();
	}

	private applyParentNoteProjectDefault(
		prePopulatedValues: Partial<TaskInfo> | undefined,
		context: ParentNoteProjectDefaultContext
	): Partial<TaskInfo> | undefined {
		if (!shouldApplyParentNoteProjectDefault(this.settings.taskCreationDefaults, context)) {
			return prePopulatedValues;
		}

		const currentFile = this.app.workspace.getActiveFile();
		const parentNote = currentFile
			? generateLink(this.app, currentFile, currentFile.path, "", "", this.settings.useFrontmatterMarkdownLinks)
			: undefined;

		return applyParentNoteProjectDefault(prePopulatedValues, parentNote);
	}

	/**
	 * Convert the current note to a task by adding required task frontmatter.
	 * Opens the task edit modal pre-populated with the note's existing data.
	 */
	async convertCurrentNoteToTask(): Promise<void> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) {
			new Notice(this.i18n.translate(msg({ message: "No active file to convert", context: "commands.convertCurrentNoteToTask.noActiveFile" })));
			return;
		}
		await this.convertNoteToTask(activeFile);
	}

	/**
	 * Convert a note to a task by adding required task frontmatter.
	 * Opens the task edit modal pre-populated with the note's existing data.
	 */
	async convertNoteToTask(activeFile: TFile): Promise<void> {
		// Check if this note is already a task
		const existingTask = await this.cacheManager.getTaskInfo(activeFile.path);
		if (existingTask) {
			new Notice(this.i18n.translate(msg({ message: "This note is already a task", context: "commands.convertCurrentNoteToTask.alreadyTask" })));
			return;
		}

		// Read existing frontmatter and body from the file
		const metadata = this.app.metadataCache.getFileCache(activeFile);
		const frontmatter: Record<string, unknown> = metadata?.frontmatter || {};
		const content = await this.app.vault.read(activeFile);

		const taskInfo = buildCurrentNoteConversionTaskInfo({
			path: activeFile.path,
			basename: activeFile.basename,
			content,
			frontmatter,
			settings: this.settings,
			fieldMapper: this.fieldMapper,
		});

		// Open the task edit modal with the constructed TaskInfo
		new TaskEditModal(this.app, this, {
			task: taskInfo,
			onTaskUpdated: (updatedTask) => {
				new Notice(
					this.i18n.translate(msg({ message: "Converted ''{title}'' to a task", context: "commands.convertCurrentNoteToTask.success" }), {
						title: updatedTask.title,
					})
				);
			},
		}).open();
	}

	/**
	 * Open the task selector with create modal.
	 * This modal allows users to either select an existing task or create a new one via NLP.
	 */
	async openTaskSelectorWithCreate(): Promise<void> {
		await this.taskActionCoordinator.openTaskSelectorWithCreate();
	}

	async openTaskSelectorWithCreateAndStartTracking(): Promise<void> {
		await this.taskActionCoordinator.openTaskSelectorWithCreateAndStartTracking();
	}

	async rolloverOverdueScheduledTasks(): Promise<void> {
		await this.taskActionCoordinator.rolloverOverdueScheduledTasks();
	}

	/**
	 * Starts a time tracking session for a task
	 */
	async startTimeTracking(task: TaskInfo, description?: string): Promise<TaskInfo> {
		return this.taskActionCoordinator.startTimeTracking(task, description);
	}

	/**
	 * Stops the active time tracking session for a task
	 */
	async stopTimeTracking(task: TaskInfo): Promise<TaskInfo> {
		return this.taskActionCoordinator.stopTimeTracking(task);
	}

	async stopActiveTimeTracking(): Promise<void> {
		await this.taskActionCoordinator.stopActiveTimeTracking();
	}

	/**
	 * Gets the active time tracking session for a task
	 */
	getActiveTimeSession(task: TaskInfo) {
		return getActiveTimeEntry(task.timeEntries || []);
	}

	/**
	 * Check if a recurring task is completed for a specific date
	 */
	isRecurringTaskCompleteForDate(task: TaskInfo, date: Date): boolean {
		if (!task.recurrence) return false;
		const dateStr = formatDateForStorage(date);
		const completeInstances = Array.isArray(task.complete_instances)
			? task.complete_instances
			: [];
		return completeInstances.includes(dateStr);
	}

	/**
	 * Formats time in minutes to a readable string
	 */
	formatTime(minutes: number): string {
		return formatTime(minutes);
	}

	/**
	 * Opens the task edit modal for a specific task
	 */
	async openTaskEditModal(task: TaskInfo, onTaskUpdated?: (task: TaskInfo) => void) {
		// With native cache, task data is always current - no need to refetch
		new TaskEditModal(this.app, this, { task, onTaskUpdated }).open();
	}

	/**
	 * Opens a date/time picker modal for the given task date field.
	 */
	async openDueDateModal(task: TaskInfo) {
		void this.openTaskDatePicker(task, "due");
	}

	async openScheduledDateModal(task: TaskInfo) {
		void this.openTaskDatePicker(task, "scheduled");
	}

	private async openTaskDatePicker(task: TaskInfo, field: "due" | "scheduled") {
		try {
			const { DateTimePickerModal } = await import("./modals/DateTimePickerModal");
			const { getDatePart, getTimePart, combineDateAndTime } = await import(
				"./utils/dateUtils"
			);
			const currentValue = (field === "due" ? task.due : task.scheduled) || "";
			const modal = new DateTimePickerModal(this.app, {
				currentDate: getDatePart(currentValue) || null,
				currentTime: getTimePart(currentValue) || null,
				dateRole: field,
				plugin: this,
				onSelect: (date, time) => {
					void (async () => {
						const value =
							date && time ? combineDateAndTime(date, time) : date || undefined;
						await this.taskService.updateProperty(task, field, value, {
							confirmClearInstances: (cleared) =>
								this.confirmClearRescheduledInstances(cleared),
						});
					})();
				},
			});
			modal.open();
		} catch (error) {
			tasknotesLogger.error("Error loading DateTimePickerModal:", {
				category: "validation",
				operation: "loading-datetimepickermodal",
				error: error,
			});
		}
	}

	/**
	 * Refreshes the TaskNotes cache by clearing all cached data and re-initializing
	 */
	async refreshCache(): Promise<void> {
		try {
			// Show loading notice
			const loadingNotice = new Notice(
				this.i18n.translate(msg({ message: "Refreshing TaskNotes cache...", context: "notices.commands.cacheRefreshing" })),
				0
			);

			// Clear all caches
			await this.cacheManager.clearAllCaches();

			// Notify all views to refresh
			this.notifyDataChanged(undefined, true, true);
			this.emitter.trigger(TASKNOTES_RUNTIME_LIFECYCLE_RAW_EVENTS["cache.rebuilt"], {
				force: true,
				timestamp: new Date().toISOString(),
			});

			// Hide loading notice and show success
			loadingNotice.hide();
			new Notice(this.i18n.translate(msg({ message: "TaskNotes cache refreshed successfully", context: "notices.commands.cacheRefreshed" })));
		} catch (error) {
			tasknotesLogger.error("Error refreshing cache:", {
				category: "stale-data",
				operation: "refreshing-cache",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to refresh cache. Please try again.", context: "notices.commands.cacheFailed" })));
		}
	}

	/**
	 * Convert any checkbox task on current line to TaskNotes task
	 * Supports multi-line selection where additional lines become task details
	 */
	async convertTaskToTaskNote(editor: Editor): Promise<void> {
		try {
			// The selection's head may be at ch:0 of the next, unselected line.
			const cursor = editor.getCursor("from");

			// Check if instant convert service is available
			if (!this.instantTaskConvertService) {
				new Notice(this.i18n.translate(msg({ message: "Task conversion service not available. Please try again.", context: "notices.commands.conversionUnavailable" })));
				return;
			}

			// Use the instant convert service for immediate conversion without modal
			await this.instantTaskConvertService.instantConvertTask(editor, cursor.line);
		} catch (error) {
			tasknotesLogger.error("Error converting task:", {
				category: "validation",
				operation: "converting-task",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to convert task. Please try again.", context: "services.instantTaskConvert.notices.conversionFailed" })));
		}
	}

	/**
	 * Batch convert all checkbox tasks in the current note to TaskNotes
	 */
	async batchConvertAllTasks(editor: Editor): Promise<void> {
		try {
			// Check if instant convert service is available
			if (!this.instantTaskConvertService) {
				new Notice(this.i18n.translate(msg({ message: "Task conversion service not available. Please try again.", context: "notices.commands.conversionUnavailable" })));
				return;
			}

			// Use the instant convert service for batch conversion
			await this.instantTaskConvertService.batchConvertAllTasks(editor);
		} catch (error) {
			tasknotesLogger.error("Error batch converting tasks:", {
				category: "validation",
				operation: "batch-converting-tasks",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to batch convert tasks. Please try again.", context: "notices.commands.batchConversionFailed" })));
		}
	}

	/**
	 * Insert a wikilink to a selected tasknote at the current cursor position
	 */
	async insertTaskNoteLink(editor: Editor): Promise<void> {
		try {
			// Get all tasks
			const allTasks = await this.cacheManager.getAllTasks();
			const unarchivedTasks = allTasks.filter((task) => !task.archived);

			// Open task selector modal
			openTaskSelector(this, unarchivedTasks, (selectedTask) => {
				if (selectedTask) {
					// Create link using Obsidian's generateMarkdownLink (respects user's link format settings)
					const file = this.app.vault.getAbstractFileByPath(selectedTask.path);
					if (file instanceof TFile) {
						const currentFile = this.app.workspace.getActiveFile();
						const sourcePath = currentFile?.path || "";
						const properLink = this.app.fileManager.generateMarkdownLink(
							file,
							sourcePath,
							"",
							selectedTask.title // Use task title as alias
						);

						// Insert at cursor position
						const cursor = editor.getCursor();
						editor.replaceRange(properLink, cursor);

						// Move cursor to end of inserted text
						const newCursor = {
							line: cursor.line,
							ch: cursor.ch + properLink.length,
						};
						editor.setCursor(newCursor);
					} else {
						new Notice(this.i18n.translate(msg({ message: "Failed to create link - file not found", context: "notices.commands.linkFileMissing" })));
					}
				}
			});
		} catch (error) {
			tasknotesLogger.error("Error inserting tasknote link:", {
				category: "persistence",
				operation: "inserting-tasknote-link",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to insert task link", context: "notices.commands.linkInsertFailed" })));
		}
	}

	/**
	 * Open task selector to start time tracking for a task
	 */
	async openTaskSelectorForTimeTracking(): Promise<void> {
		await this.taskActionCoordinator.openTaskSelectorForTimeTracking();
	}

	/**
	 * Open task selector to edit time entries for a task
	 */
	async openTaskSelectorForTimeEntryEditor(): Promise<void> {
		await this.taskActionCoordinator.openTaskSelectorForTimeEntryEditor();
	}

	/**
	 * Open time entry editor modal for a specific task
	 */
	openTimeEntryEditor(task: TaskInfo, onSave?: () => void, focusedEntryIndex?: number): void {
		this.taskActionCoordinator.openTimeEntryEditor(task, onSave, focusedEntryIndex);
	}

	/**
	 * Extract selection information for command usage
	 */
	private extractSelectionInfoForCommand(
		editor: Editor,
		lineNumber: number
	): {
		taskLine: string;
		details: string;
		startLine: number;
		endLine: number;
		originalContent: string[];
	} {
		const selection = editor.getSelection();

		// If there's a selection, use it; otherwise just use the current line
		if (selection && selection.trim()) {
			const selectionRange = editor.listSelections()[0];
			const startLine = Math.min(selectionRange.anchor.line, selectionRange.head.line);
			const endLine = Math.max(selectionRange.anchor.line, selectionRange.head.line);

			// Extract all lines in the selection
			const selectedLines: string[] = [];
			for (let i = startLine; i <= endLine; i++) {
				selectedLines.push(editor.getLine(i));
			}

			// First line should be the task, rest become details
			const taskLine = selectedLines[0];
			const detailLines = selectedLines.slice(1);
			// Join without trimming to preserve indentation, but remove trailing whitespace only
			const details = detailLines.join("\n").trimEnd();

			return {
				taskLine,
				details,
				startLine,
				endLine,
				originalContent: selectedLines,
			};
		} else {
			// No selection, just use the current line
			const taskLine = editor.getLine(lineNumber);
			return {
				taskLine,
				details: "",
				startLine: lineNumber,
				endLine: lineNumber,
				originalContent: [taskLine],
			};
		}
	}

	/**
	 * Open Quick Actions for the currently active TaskNote
	 */
	async openQuickActionsForCurrentTask(): Promise<void> {
		try {
			// Get currently active file
			const activeFile = this.app.workspace.getActiveFile();
			if (!activeFile) {
				new Notice(this.i18n.translate(msg({ message: "No file is currently open", context: "notices.commands.noOpenFile" })));
				return;
			}

			await this.openQuickActionsForTaskFile(activeFile, uiText(msg({ message: "Current file is not a tasknote", context: "main: TaskNotesPlugin.openQuickActionsForCurrentTask display" })));
		} catch (error) {
			tasknotesLogger.error("Error opening quick actions:", {
				category: "internal",
				operation: "opening-quick-actions",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to open quick actions", context: "notices.commands.quickActionsFailed" })));
		}
	}

	async openQuickActionsForTaskUnderCursor(
		editor: Editor,
		sourceFile?: Nullable<TFile>
	): Promise<void> {
		try {
			const activeFile = sourceFile ?? this.app.workspace.getActiveFile();
			if (!activeFile) {
				new Notice(this.i18n.translate(msg({ message: "No file is currently open", context: "notices.commands.noOpenFile" })));
				return;
			}

			const detectionService = await this.getTaskLinkDetectionService();
			const link = this.getTaskLinkAtCursor(editor, detectionService);
			if (!link) {
				new Notice(this.i18n.translate(msg({ message: "No task link found", context: "notices.commands.noTaskLink" })));
				return;
			}

			const detected = await detectionService.detectTaskLink(
				link.match,
				activeFile.path,
				link.type
			);
			if (!detected.isValidTaskLink || !detected.taskInfo) {
				new Notice(this.i18n.translate(msg({ message: "No task link found", context: "notices.commands.noTaskLink" })));
				return;
			}

			await this.openQuickActionsForTaskInfo(detected.taskInfo);
		} catch (error) {
			tasknotesLogger.error("Error opening quick actions for task under cursor:", {
				category: "persistence",
				operation: "opening-quick-actions-task-under-cursor",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to open quick actions", context: "notices.commands.quickActionsFailed" })));
		}
	}

	async openTaskEditModalForCurrentTask(): Promise<void> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) {
			new Notice(this.i18n.translate(msg({ message: "No file is currently open", context: "notices.commands.noOpenFile" })));
			return;
		}

		await this.openTaskEditModalForFile(activeFile, uiText(msg({ message: "Current file is not a tasknote", context: "main: TaskNotesPlugin.openTaskEditModalForCurrentTask display" })));
	}

	private currentTaskTimeTrackingPending = false;

	async setCurrentTaskTimeTracking(action: "start" | "stop"): Promise<void> {
		if (this.currentTaskTimeTrackingPending) {
			return;
		}
		this.currentTaskTimeTrackingPending = true;
		try {
			const task = await this.getCurrentTaskForCommand();
			if (!task) {
				return;
			}

			try {
				if (action === "start") {
					await this.startTimeTracking(task);
				} else {
					await this.stopTimeTracking(task);
				}
			} catch {
				// The coordinator already logs the failure and shows a specific notice.
			}
		} catch (error) {
			tasknotesLogger.error("Failed to resolve current task for time tracking:", {
				category: "persistence",
				operation: "current-task-time-tracking",
				error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to load current task", context: "notices.commands.taskLoadFailed" })));
		} finally {
			this.currentTaskTimeTrackingPending = false;
		}
	}

	async cycleCurrentTaskStatus(): Promise<void> {
		try {
			const taskInfo = await this.getCurrentTaskForCommand();
			if (!taskInfo) {
				return;
			}

			const nextStatus = this.statusManager.getNextStatus(taskInfo.status);
			const { changeTaskProperty } = await import("./ui/taskPropertyPickers");
			await changeTaskProperty(this, [taskInfo], "status", nextStatus);
		} catch (error) {
			tasknotesLogger.error("Failed to cycle current task status:", {
				category: "persistence",
				operation: "cycle-current-task-status",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to cycle task status", context: "notices.commands.statusCycleFailed" })));
		}
	}

	async repeatCurrentTask(): Promise<void> {
		try {
			const taskInfo = await this.getCurrentTaskForCommand();
			if (!taskInfo) {
				return;
			}
			if (taskInfo.recurrence) {
				new Notice(this.i18n.translate(msg({ message: "Recurring tasks already track each occurrence", context: "notices.commands.repeatRecurring" })));
				return;
			}
			if (isMaterializedOccurrenceTask(taskInfo)) {
				new Notice(this.i18n.translate(msg({ message: "This task is an occurrence of a recurring task", context: "notices.commands.repeatOccurrence" })));
				return;
			}
			if (!this.statusManager.isCompletedStatus(taskInfo.status)) {
				new Notice(this.i18n.translate(msg({ message: "Current task is not completed", context: "notices.commands.repeatNotCompleted" })));
				return;
			}

			const { showConfirmationModal } = await import("./modals/ConfirmationModal");
			const confirmed = await showConfirmationModal(this.app, {
				title: this.i18n.translate(msg({ message: "Repeat current task", context: "commands.repeatCurrentTask" })),
				message: this.i18n.translate(msg({ message: "Reopen this task, save its completion date and unarchive it? Body checkboxes will reset if enabled. You can edit dates afterwards; cancelling that editor will not undo these changes.", context: "commands.repeatCurrentTask.confirm" })),
			});
			if (!confirmed) {
				return;
			}

			const repeatedTask = await this.taskService.repeatTask(taskInfo);
			await this.openTaskEditModal(repeatedTask);
		} catch (error) {
			tasknotesLogger.error("Failed to repeat current task:", {
				category: "persistence",
				operation: "repeat-current-task",
				error,
			});
			new Notice(this.i18n.translate(msg({ message: "Could not finish repeating task. Earlier changes were kept; check the task before trying again.", context: "notices.commands.repeatFailed" })));
		}
	}

	async cycleCurrentTaskPriority(): Promise<void> {
		try {
			const taskInfo = await this.getCurrentTaskForCommand();
			if (!taskInfo) {
				return;
			}

			const currentPriority = taskInfo.priority || this.settings.defaultTaskPriority;
			const nextPriority = this.priorityManager.getNextPriority(currentPriority);
			const { changeTaskProperty } = await import("./ui/taskPropertyPickers");
			await changeTaskProperty(this, [taskInfo], "priority", nextPriority);
		} catch (error) {
			tasknotesLogger.error("Failed to cycle current task priority:", {
				category: "persistence",
				operation: "cycle-current-task-priority",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to cycle task priority", context: "notices.commands.priorityCycleFailed" })));
		}
	}

	private async getCurrentTaskForCommand(
		notTaskNotice = uiText(msg({ message: "Current file is not a task", context: "main: TaskNotesPlugin.getCurrentTaskForCommand display" }))
	): Promise<TaskInfo | null> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) {
			new Notice(this.i18n.translate(msg({ message: "No file is currently open", context: "notices.commands.noOpenFile" })));
			return null;
		}

		const taskInfo = await this.cacheManager.getTaskInfo(activeFile.path);
		if (!taskInfo) {
			new Notice(notTaskNotice);
			return null;
		}

		return taskInfo;
	}

	private async getTaskLinkDetectionService(): Promise<TaskLinkDetectionServiceInstance> {
		if (!this.taskLinkDetectionService) {
			const { TaskLinkDetectionService } = await import(
				"./services/TaskLinkDetectionService"
			);
			this.taskLinkDetectionService = new TaskLinkDetectionService(this);
		}

		return this.taskLinkDetectionService;
	}

	private getTaskLinkAtCursor(
		editor: Editor,
		detectionService: TaskLinkDetectionServiceInstance
	): TaskLinkMatch | null {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		const links = detectionService.findWikilinks(line);

		return (
			links.find(
				(link) =>
					cursor.ch >= link.start &&
					cursor.ch <= link.end &&
					(link.type === "wikilink" || link.type === "markdown")
			) ?? null
		);
	}

	private async openTaskEditModalForFile(file: TFile, notTaskNotice?: string): Promise<void> {
		try {
			const taskInfo = await this.cacheManager.getTaskInfo(file.path);
			if (!taskInfo) {
				new Notice(
					notTaskNotice ??
						this.i18n.translate(msg({ message: "Could not find task file: {path}", context: "modals.taskEdit.notices.fileMissing" }), {
							path: file.path,
						})
				);
				return;
			}

			await this.openTaskEditModal(taskInfo);
		} catch (error) {
			tasknotesLogger.error("Error opening task edit modal from file menu:", {
				category: "persistence",
				operation: "opening-task-edit-modal-file-menu",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to open task note", context: "modals.taskEdit.notices.openNoteFailure" })));
		}
	}

	private async openQuickActionsForTaskFile(
		file: TFile,
		notTaskNotice = uiText(msg({ message: "Selected file is not a tasknote", context: "main: TaskNotesPlugin.openQuickActionsForTaskFile display" }))
	): Promise<void> {
		const taskInfo = await this.cacheManager.getTaskInfo(file.path);
		if (!taskInfo) {
			new Notice(notTaskNotice);
			return;
		}

		await this.openQuickActionsForTaskInfo(taskInfo);
	}

	private async openQuickActionsForTaskInfo(taskInfo: TaskInfo): Promise<void> {
		const { TaskActionPaletteModal } = await import("./modals/TaskActionPaletteModal");
		// Use fresh UTC-anchored "today" for recurring task handling
		const now = new Date();
		const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
		const modal = new TaskActionPaletteModal(this.app, taskInfo, this, today);
		modal.open();
	}

	async addProjectToCurrentTask(): Promise<void> {
		try {
			const activeFile = this.app.workspace.getActiveFile();
			if (!activeFile) {
				showToast({ message: this.i18n.translate(msg({ message: "No file is currently open", context: "notices.commands.noOpenFile" })) });
				return;
			}

			const taskInfo = await this.cacheManager.getTaskInfo(activeFile.path);
			if (!taskInfo) {
				showToast({ message: this.i18n.translate(
						msg({ message: "Current file is not a task", context: "settings.integrations.googleCalendarExport.notices.notATask" })
					) });
				return;
			}

			const selector = new ProjectSelectModal(this.app, this, (projectFile) => {
				if (!(projectFile instanceof TFile)) {
					showToast({ message: this.i18n.translate(
							msg({ message: "Failed to open project selector", context: "contextMenus.task.organization.notices.projectSelectFailed" })
						) });
					return;
				}
				void this.addSelectedProjectToTask(taskInfo, projectFile);
			});
			selector.open();
		} catch (error) {
			tasknotesLogger.error("Failed to add project to current task:", {
				category: "persistence",
				operation: "add-project-current-task",
				error: error,
			});
			showToast({ message: this.i18n.translate(msg({ message: "Failed to add task to project", context: "contextMenus.task.organization.notices.addToProjectFailed" })) });
		}
	}

	async addSubtaskToCurrentNote(): Promise<void> {
		try {
			const activeFile = this.app.workspace.getActiveFile();
			if (!activeFile) {
				showToast({ message: this.i18n.translate(msg({ message: "No file is currently open", context: "notices.commands.noOpenFile" })) });
				return;
			}

			const allTasks = await this.cacheManager.getAllTasks();
			const candidates = allTasks.filter((candidate) => candidate.path !== activeFile.path);
			if (candidates.length === 0) {
				showToast({ message: this.i18n.translate(msg({ message: "No eligible tasks available to assign as subtasks", context: "contextMenus.task.organization.notices.noEligibleSubtasks" })) });
				return;
			}

			openTaskSelector(this, candidates, (subtask) => {
				if (!subtask) return;
				void this.assignSelectedSubtaskToCurrentNote(activeFile, subtask);
			});
		} catch (error) {
			tasknotesLogger.error("Failed to add subtask to current note:", {
				category: "persistence",
				operation: "add-subtask-current-note",
				error: error,
			});
			showToast({ message: this.i18n.translate(msg({ message: "Failed to open subtask selector", context: "contextMenus.task.organization.notices.subtaskSelectFailed" })) });
		}
	}

	private async addSelectedProjectToTask(task: TaskInfo, projectFile: TFile): Promise<void> {
		try {
			await addTaskToProject(this, task, projectFile, updateTaskProjectsWithUndo(this), message => { showToast({ message }); });
		} catch (error) {
			tasknotesLogger.error("Failed to add selected project to task:", {
				category: "persistence",
				operation: "add-selected-project-task",
				error: error,
			});
			showToast({ message: this.i18n.translate(msg({ message: "Failed to add task to project", context: "contextMenus.task.organization.notices.addToProjectFailed" })) });
		}
	}

	private async assignSelectedSubtaskToCurrentNote(
		parentFile: TFile,
		subtask: TaskInfo
	): Promise<void> {
		try {
			await assignTaskAsSubtask(this, parentFile, subtask, updateTaskProjectsWithUndo(this), message => { showToast({ message }); });
		} catch (error) {
			tasknotesLogger.error("Failed to assign selected subtask to current note:", {
				category: "persistence",
				operation: "assign-selected-subtask-current-note",
				error: error,
			});
			showToast({ message: this.i18n.translate(msg({ message: "Failed to add task as subtask", context: "contextMenus.task.organization.notices.addAsSubtaskFailed" })) });
		}
	}

	/**
	 * Create a new inline task at cursor position
	 * Opens the task creation modal, then inserts a link to the created task
	 * Handles two scenarios:
	 * 1. Cursor on blank line: add new inline task
	 * 2. Cursor anywhere else: start new line then create inline task
	 */
	async createInlineTask(editor: Editor): Promise<void> {
		try {
			const cursor = editor.getCursor();
			const currentLine = editor.getLine(cursor.line);
			const lineContent = currentLine.trim();

			// Determine insertion point
			let insertionPoint: { line: number; ch: number };

			// Scenario 1: Cursor on blank line
			if (lineContent === "") {
				insertionPoint = { line: cursor.line, ch: cursor.ch };
			}
			// Scenario 2: Cursor anywhere else - create new line
			else {
				// Insert a new line and position cursor there
				const endOfLine = { line: cursor.line, ch: currentLine.length };
				editor.replaceRange("\n", endOfLine);
				insertionPoint = { line: cursor.line + 1, ch: 0 };
			}

			// Store the insertion context for the callback
			const insertionContext = {
				editor,
				insertionPoint,
			};

			const prePopulatedValues = this.applyParentNoteProjectDefault(
				undefined,
				"inline-creation"
			);

			// Open task creation modal with callback to insert link
			// Use modal-inline-creation context for inline folder behavior (Issue #1424)
			const modal = new TaskCreationModal(this.app, this, {
				prePopulatedValues,
				onTaskCreated: (task: TaskInfo) => {
					this.handleInlineTaskCreated(task, insertionContext);
				},
				creationContext: "modal-inline-creation",
			});

			modal.open();
		} catch (error) {
			tasknotesLogger.error("Error creating inline task:", {
				category: "persistence",
				operation: "creating-inline-task",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to create inline task", context: "notices.commands.inlineCreateFailed" })));
		}
	}

	/**
	 * Handle task creation completion - insert link at the determined position
	 */
	private handleInlineTaskCreated(
		task: TaskInfo,
		context: {
			editor: Editor;
			insertionPoint: { line: number; ch: number };
		}
	): void {
		try {
			const { editor, insertionPoint } = context;

			// Create link using Obsidian's generateMarkdownLink
			const file = this.app.vault.getAbstractFileByPath(task.path);
			if (!(file instanceof TFile)) {
				new Notice(this.i18n.translate(msg({ message: "Failed to create link - file not found", context: "notices.commands.linkFileMissing" })));
				return;
			}

			const currentFile = this.app.workspace.getActiveFile();
			const sourcePath = currentFile?.path || "";
			const properLink = this.app.fileManager.generateMarkdownLink(
				file,
				sourcePath,
				"",
				sanitizeLinkAliasText(task.title)
			);

			// Insert the link at the determined insertion point
			editor.replaceRange(properLink, insertionPoint);

			// Position cursor at end of inserted link
			const newCursor = {
				line: insertionPoint.line,
				ch: insertionPoint.ch + properLink.length,
			};
			editor.setCursor(newCursor);

			new Notice(
				this.i18n.translate(msg({ message: "Inline task \"{title}\" created and linked successfully", context: "notices.commands.inlineCreated" }), { title: task.title })
			);
		} catch (error) {
			tasknotesLogger.error("Error handling inline task creation:", {
				category: "persistence",
				operation: "handling-inline-task-creation",
				error: error,
			});
			new Notice(this.i18n.translate(msg({ message: "Failed to insert task link", context: "notices.commands.linkInsertFailed" })));
		}
	}
}

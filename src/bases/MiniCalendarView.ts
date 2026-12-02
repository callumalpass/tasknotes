import { getConfiguredVaultTimeZone, parseVaultDateOption, vaultDate } from "../utils/vaultTime";
import { applyModalShell } from "../ui/kit/modal";
import { resolveShortcutKey } from "../ui/kit/keyHint";
import { displayError } from "../i18n/runtime";
import { uiNumber, formatUIDate } from "../i18n/formatters";
import { uiText } from "../i18n/runtime";
import { msg } from "@lingui/core/macro";
import {
	TFile,
	FuzzySuggestModal,
	FuzzyMatch,
	setTooltip,
	setIcon,
	Notice,
	App,
	moment as obsidianMoment,
	Menu,
} from "obsidian";
import type { BasesEntry, BasesPropertyId, BasesView, BasesViewFactory } from "obsidian";
import TaskNotesPlugin from "../main";
import { BasesViewBase } from "./BasesViewBase";
import { readBasesViewConfigValue } from "./basesViewConfig";
import { ICSEvent, TaskInfo } from "../types";
import { createRankedPriorityGlyph, createStatusGlyph } from "../ui/taskGlyphs";
import {
	formatDateLabel,
	formatDateForStorage,
	getTodayLocal,
	createUTCDateFromLocalCalendarDate,
	convertUTCToLocalCalendarDate,
	createSafeUTCDate,
	getDatePart,
	formatTime,
} from "../utils/dateUtils";
import { stringifyUnknown } from "../utils/stringUtils";
import { isSameDay } from "../utils/helpers";
import {
	getAllDailyNotes,
	getDailyNote,
	appHasDailyNotesPluginLoaded,
	createDailyNote,
	getAllWeeklyNotes,
	getWeeklyNote,
	appHasWeeklyNotesPluginLoaded,
	createWeeklyNote,
} from "obsidian-daily-notes-interface";
import { ICSEventInfoModal } from "../modals/ICSEventInfoModal";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { createElementInDocument } from "../utils/documentDom";
import { findProviderCalendar } from "../services/CalendarProvider";
import { buildLinkedGoogleEventPredicate, setProviderCalendarToggle } from "./calendarExternalEvents";
import { createTaskInfoFromBasesData } from "./helpers";

const tasknotesLogger = createTaskNotesLogger({ tag: "Bases/MiniCalendarView" });

interface NoteEntry {
	kind: "note" | "external";
	file?: TFile;
	title: string;
	path: string;
	dateValue: string; // The date string from the property
	minute?: number;
	basesEntry?: BasesEntry; // Reference to Bases entry for additional data
	externalEvent?: ICSEvent;
	sourceName?: string;
	color?: string;
}

type DataAdapterWithView = {
	basesView?: MiniCalendarView;
};

type PeriodicNoteMoment = Parameters<typeof getDailyNote>[0];

export const DEFAULT_MINI_CALENDAR_HEAT_MAP_MAX_COUNT = 6;

type MiniCalendarHeatMapIntensity = "none" | "low" | "medium" | "high" | "very-high";

export function normalizeMiniCalendarHeatMapMaxCount(value: unknown): number {
	if (
		value === undefined ||
		value === null ||
		(typeof value === "string" && value.trim() === "")
	) {
		return DEFAULT_MINI_CALENDAR_HEAT_MAP_MAX_COUNT;
	}

	const numericValue =
		typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;

	if (!Number.isFinite(numericValue)) {
		return DEFAULT_MINI_CALENDAR_HEAT_MAP_MAX_COUNT;
	}

	return Math.max(1, Math.round(numericValue));
}

export function getMiniCalendarHeatMapIntensity(
	noteCount: number,
	maxCount: number = DEFAULT_MINI_CALENDAR_HEAT_MAP_MAX_COUNT
): MiniCalendarHeatMapIntensity {
	const count = Math.max(0, Math.floor(noteCount));

	if (count === 0) return "none";

	const normalizedMaxCount = normalizeMiniCalendarHeatMapMaxCount(maxCount);

	if (count >= normalizedMaxCount) return "very-high";

	const ratio = count / normalizedMaxCount;

	if (ratio <= 1 / DEFAULT_MINI_CALENDAR_HEAT_MAP_MAX_COUNT) return "low";
	if (ratio <= 0.5) return "medium";
	return "high";
}

function getPeriodicNoteMoment(date: Date): PeriodicNoteMoment {
	return (obsidianMoment as unknown as (input: Date) => PeriodicNoteMoment)(date);
}

export class MiniCalendarView extends BasesViewBase {
	type = "tasknotesMiniCalendar";
	private calendarEl: HTMLElement | null = null;

	// View options
	private dateProperty: string | null = null; // e.g., "note.dueDate", "file.ctime", "note.scheduled"
	private titleProperty: string | null = null; // e.g., "file.name", "note.title"
	private heatMapMaxCount = DEFAULT_MINI_CALENDAR_HEAT_MAP_MAX_COUNT;
	private icsCalendarToggles: Map<string, boolean> = new Map();
	private googleCalendarToggles: Map<string, boolean> = new Map();
	private microsoftCalendarToggles: Map<string, boolean> = new Map();
	private displayedMonth: number;
	private displayedYear: number;
	private selectedDate: Date; // UTC-anchored
	private hasDateSelection = true;
	private configLoaded = false; // Track if we've successfully loaded config
	private isInitialRender = true; // Track if this is the first render
	private shouldRestoreFocus = false; // Track if focus should be restored after render

	// Multi-select mode
	private multiSelectMode = false;
	private selectedDates: Set<string> = new Set();

	// Data
	private notesByDate: Map<string, NoteEntry[]> = new Map();
	private monthCalculationCache: Map<
		string,
		{ actualMonth: number; dateObj: Date; dateKey: string }
	> = new Map();

	// Keyboard navigation
	private keyboardHandler: ((e: KeyboardEvent) => void) | null = null;

	constructor(controller: unknown, containerEl: HTMLElement, plugin: TaskNotesPlugin) {
		super(controller, containerEl, plugin);
		// BasesView now provides this.data, this.config, and this.app directly
		(this.dataAdapter as unknown as DataAdapterWithView).basesView = this;

		// Initialize with today
		const todayLocal = getTodayLocal();
		const todayUTC = createUTCDateFromLocalCalendarDate(todayLocal);
		this.selectedDate = todayUTC;
		this.displayedMonth = todayUTC.getUTCMonth();
		this.displayedYear = todayUTC.getUTCFullYear();
		// Note: Don't read config here - this.config is not set until after construction
		// readViewOptions() will be called in onload()
	}

	/**
	 * Component lifecycle: Called when view is first loaded.
	 * Override from Component base class.
	 */
	onload(): void {
		// Read view options now that config is available
		this.readViewOptions();
		// Call parent onload which sets up container and listeners
		super.onload();
		for (const provider of [
			this.plugin.icsSubscriptionService,
			this.plugin.googleCalendarService,
			this.plugin.microsoftCalendarService,
		]) {
			if (!provider) continue;
			this.register(provider.on("data-changed", () => {
				if (this.rootElement?.isConnected) void this.render();
			}));
		}
	}

	/**
	 * Read view configuration options from BasesViewConfig.
	 */
	private readViewOptions(): void {
		// Guard: config may not be set yet if called too early
		if (!this.config || typeof this.config.get !== "function") {
			return;
		}

		try {
			const get = (key: string): unknown => readBasesViewConfigValue(this.config, key);
			this.dateProperty = (get("dateProperty") as string) || "file.ctime";
			this.titleProperty = (get("titleProperty") as string) || "file.name";
			this.heatMapMaxCount = normalizeMiniCalendarHeatMapMaxCount(get("heatMapMaxCount"));
			this.readCalendarToggles();
			this.configLoaded = true;
		} catch (e) {
			tasknotesLogger.error("[TaskNotes][MiniCalendarView] Error reading view options:", {
				category: "provider",
				operation: "reading-view-options",
				error: e,
			});
		}
	}

	private readCalendarToggles(): void {
		this.icsCalendarToggles.clear();
		this.googleCalendarToggles.clear();
		this.microsoftCalendarToggles.clear();

		if (!this.config || typeof this.config.get !== "function") {
			return;
		}

		const getToggleValue = (key: string): boolean =>
			readBasesViewConfigValue(this.config, key) !== false;

		if (this.plugin.icsSubscriptionService) {
			for (const subscription of this.plugin.icsSubscriptionService.getSubscriptions()) {
				this.icsCalendarToggles.set(
					subscription.id,
					getToggleValue(`showICS_${subscription.id}`)
				);
			}
		}

		if (this.plugin.googleCalendarService) {
			for (const calendar of this.plugin.googleCalendarService.getAvailableCalendars()) {
				setProviderCalendarToggle(
					this.googleCalendarToggles,
					calendar,
					getToggleValue(`showGoogleCalendar_${calendar.id}`)
				);
			}
		}

		if (this.plugin.microsoftCalendarService) {
			for (const calendar of this.plugin.microsoftCalendarService.getAvailableCalendars()) {
				this.microsoftCalendarToggles.set(
					calendar.id,
					getToggleValue(`showMicrosoftCalendar_${calendar.id}`)
				);
			}
		}
	}

	async render(): Promise<void> {
		if (!this.calendarEl || !this.rootElement) return;
		if (!this.data?.data) return;

		// Always re-read view options to catch config changes when switching views
		if (this.config) {
			this.readViewOptions();
		}

		try {
			// Check if the grid currently has focus before clearing
			// Use correct document for pop-out window support
			const doc = this.containerEl.ownerDocument;
			const gridHadFocus =
				this.calendarEl.querySelector(".mini-calendar-view__grid") === doc.activeElement;
			const focusedEntry = (doc.activeElement as HTMLElement | null)?.closest<HTMLElement>(".mini-calendar-view__entry")?.dataset.entryPath;

			// Clear calendar
			this.calendarEl.empty();

			// Use raw Bases data (has getValue() method)
			const basesEntries = this.data.data;

			// Index notes by date
			this.indexNotesByDate(basesEntries);

			// Render calendar grid
			this.renderCalendarControls();
			this.renderCalendarGrid();
			this.renderSelectedEntries();
			if (focusedEntry) {
				Array.from(this.calendarEl.querySelectorAll<HTMLButtonElement>(".mini-calendar-view__entry"))
					.find((entry) => entry.dataset.entryPath === focusedEntry)?.focus({ preventScroll: true });
			}

			// Focus strategy:
			// 1. Initial render: auto-focus to enable keyboard navigation
			// 2. User-initiated re-renders (navigation, interactions): restore focus
			// 3. Data update re-renders: only restore if it had focus before
			const shouldFocus = this.isInitialRender || this.shouldRestoreFocus || gridHadFocus;

			if (shouldFocus) {
				if (this.isInitialRender) {
					this.isInitialRender = false;
				}
				this.shouldRestoreFocus = false;

				// Focus the grid after rendering (with slight delay to ensure DOM is ready)
				window.setTimeout(() => {
					const grid = this.calendarEl?.querySelector(
						".mini-calendar-view__grid"
					) as HTMLElement;
					if (grid) {
						grid.focus();
					}
				}, 10);
			}
		} catch (error: unknown) {
			tasknotesLogger.error("[TaskNotes][MiniCalendarView] Error rendering:", {
				category: "provider",
				operation: "rendering",
				error: error,
			});
			this.renderError(error instanceof Error ? error : new Error(String(error)));
		}
	}

	private indexNotesByDate(dataItems: BasesEntry[]): void {
		this.notesByDate.clear();

		if (!this.dateProperty) {
			this.indexExternalCalendarEvents();
			return;
		}

		for (const item of dataItems) {
			try {
				const file = item.file;
				if (!file) continue;

				// Get date value from the configured property
				const dateValue = this.getDateValueFromProperty(item, this.dateProperty);
				if (!dateValue) continue;

				// Extract date part (handles both date-only and datetime strings)
				const dateKey = getDatePart(dateValue);
				if (!dateKey) continue;

				// Get title from configured property
				const task = this.plugin.cacheManager.getCachedTaskInfoSync(file.path);
				let title = task ? task.title?.trim() || file.path : file.basename || file.name;
				if (!task && this.titleProperty) {
					try {
						// Try using getValue directly on the Bases item (preferred method)
						const titleValue = item.getValue?.(this.titleProperty as BasesPropertyId);

						if (titleValue !== null && titleValue !== undefined) {
							// Bases values have a toString() method
							if (typeof titleValue === "object" && titleValue.toString) {
								const stringValue = titleValue.toString();
								// Only use if toString() returns a non-null, non-empty value
								if (stringValue && stringValue !== "null" && stringValue !== "") {
									title = stringValue;
								}
							} else if (typeof titleValue === "string") {
								title = titleValue;
							} else {
								const stringValue = stringifyUnknown(titleValue);
								if (stringValue && stringValue !== "null" && stringValue !== "") {
									title = stringValue;
								}
							}
						} else {
							// Fallback to dataAdapter
							const adapterValue = this.dataAdapter.getPropertyValue(
								item,
								this.titleProperty
							);
							if (adapterValue !== null && adapterValue !== undefined) {
								if (typeof adapterValue === "object") {
									const stringValue = stringifyUnknown(adapterValue);
									if (
										stringValue &&
										stringValue !== "null" &&
										stringValue !== ""
									) {
										title = stringValue;
									}
								} else if (typeof adapterValue === "string") {
									title = adapterValue;
								} else {
									const stringValue = stringifyUnknown(adapterValue);
									if (
										stringValue &&
										stringValue !== "null" &&
										stringValue !== ""
									) {
										title = stringValue;
									}
								}
							}
						}
					} catch (error) {
						tasknotesLogger.warn(
							"[TaskNotes][MiniCalendarView] Error getting title property:",
							{
								category: "provider",
								operation: "getting-title-property",
								error: error,
							}
						);
					}
				}

				// The frontmatter text says whether the date has a time; Bases turns a plain date into
				// midnight. A property id without a prefix is a note property, like "note.".
				const nativeDate = this.dataAdapter.getPropertyValue(item, this.dateProperty);
				const frontmatterKey = this.dateProperty.startsWith("note.")
					? this.dateProperty.slice(5)
					: /^(file|formula)\./.test(this.dateProperty) ? null : this.dateProperty;
				const sourceDate = frontmatterKey
					? this.plugin.app.metadataCache.getFileCache(file)?.frontmatter?.[frontmatterKey] ?? nativeDate
					: nativeDate;
				// Create note entry
				const noteEntry: NoteEntry = {
					kind: "note",
					file: file,
					title: title,
					path: file.path,
					dateValue: dateValue,
					minute: calendarMinute(sourceDate),
					basesEntry: item,
				};

				// Add to map
				if (!this.notesByDate.has(dateKey)) {
					this.notesByDate.set(dateKey, []);
				}
				const notes = this.notesByDate.get(dateKey);
				if (notes) {
					notes.push(noteEntry);
				}
			} catch (error) {
				tasknotesLogger.warn("[TaskNotes][MiniCalendarView] Error indexing note:", {
					category: "provider",
					operation: "indexing-note",
					error: error,
				});
			}
		}

		this.indexExternalCalendarEvents();
	}

	private addEntryToDate(dateKey: string, entry: NoteEntry): void {
		if (!this.notesByDate.has(dateKey)) {
			this.notesByDate.set(dateKey, []);
		}

		this.notesByDate.get(dateKey)?.push(entry);
	}

	private indexExternalCalendarEvents(): void {
		this.indexICSEvents();
		this.indexGoogleCalendarEvents();
		this.indexMicrosoftCalendarEvents();
	}

	private indexICSEvents(): void {
		if (!this.plugin.icsSubscriptionService) {
			return;
		}

		const subscriptions = new Map(
			this.plugin.icsSubscriptionService
				.getSubscriptions()
				.map((subscription) => [subscription.id, subscription])
		);

		for (const icsEvent of this.plugin.icsSubscriptionService.getAllEvents()) {
			if (this.icsCalendarToggles.get(icsEvent.subscriptionId) === false) continue;

			const subscription = subscriptions.get(icsEvent.subscriptionId);
			if (subscription && !subscription.enabled) continue;

			this.indexExternalEvent(
				icsEvent,
				subscription?.name || uiText(msg({ message: "Calendar subscription", context: "bases/MiniCalendarView: MiniCalendarView.indexICSEvents display" })),
				icsEvent.color || subscription?.color
			);
		}
	}

	private indexGoogleCalendarEvents(): void {
		if (!this.plugin.googleCalendarService) {
			return;
		}

		const calendars = this.plugin.googleCalendarService.getAvailableCalendars();
		const tasksByPath = new Map(this.dataAdapter.extractDataItems().flatMap(item => {
			const task = createTaskInfoFromBasesData(item, this.plugin);
			return task ? [[task.path, task] as const] : [];
		}));
		const isLinked = buildLinkedGoogleEventPredicate(
			Array.from(this.notesByDate).flatMap(([date, entries]) =>
				entries.flatMap(entry => {
					const task = entry.kind === "note" ? tasksByPath.get(entry.path) : undefined;
					return task ? [{ task, date }] : [];
				})
			),
			this.plugin
		);

		for (const icsEvent of this.plugin.googleCalendarService.getAllEvents()) {
			const calendarId = icsEvent.subscriptionId.replace("google-", "");
			if (this.googleCalendarToggles.get(calendarId) === false) continue;
			if (isLinked(icsEvent)) continue;

			const calendar = findProviderCalendar(calendars, calendarId);
			this.indexExternalEvent(
				icsEvent,
				calendar?.summary || uiText(msg({ message: "Google Calendar", context: "bases/MiniCalendarView: MiniCalendarView.indexGoogleCalendarEvents display" })),
				icsEvent.color || "#4285F4"
			);
		}
	}

	private indexMicrosoftCalendarEvents(): void {
		if (!this.plugin.microsoftCalendarService) {
			return;
		}

		const calendars = new Map(
			this.plugin.microsoftCalendarService
				.getAvailableCalendars()
				.map((calendar) => [calendar.id, calendar])
		);

		for (const icsEvent of this.plugin.microsoftCalendarService.getAllEvents()) {
			const calendarId = icsEvent.subscriptionId.replace("microsoft-", "");
			if (this.microsoftCalendarToggles.get(calendarId) === false) continue;

			const calendar = calendars.get(calendarId);
			this.indexExternalEvent(
				icsEvent,
				calendar?.summary || uiText(msg({ message: "Microsoft Calendar", context: "bases/MiniCalendarView: MiniCalendarView.indexMicrosoftCalendarEvents display" })),
				icsEvent.color || "#0078D4"
			);
		}
	}

	private indexExternalEvent(icsEvent: ICSEvent, sourceName: string, color?: string): void {
		for (const dateKey of this.getDateKeysForExternalEvent(icsEvent)) {
			this.addEntryToDate(dateKey, {
				kind: "external",
				title: icsEvent.title,
				path: sourceName,
				dateValue: icsEvent.start,
				externalEvent: icsEvent,
				sourceName,
				color,
			});
		}
	}

	private getDateKeysForExternalEvent(icsEvent: ICSEvent): string[] {
		const startKey = this.extractDateFromString(icsEvent.start);
		if (!startKey) {
			return [];
		}

		const endKey = this.extractDateFromString(icsEvent.end || "");
		if (!endKey || endKey === startKey) {
			return [startKey];
		}

		const startDate = this.createUTCDateFromDateKey(startKey);
		const endDate = this.createUTCDateFromDateKey(endKey);
		if (!startDate || !endDate) {
			return [startKey];
		}

		if (icsEvent.allDay) {
			endDate.setUTCDate(endDate.getUTCDate() - 1);
		}

		if (endDate < startDate) {
			return [startKey];
		}

		const keys: string[] = [];
		const cursor = new Date(startDate.getTime());

		for (let i = 0; cursor <= endDate && i < 370; i++) {
			keys.push(formatDateForStorage(cursor));
			cursor.setUTCDate(cursor.getUTCDate() + 1);
		}

		return keys.length > 0 ? keys : [startKey];
	}

	private createUTCDateFromDateKey(dateKey: string): Date | null {
		const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		if (!match) {
			return null;
		}

		const [, year, month, day] = match;
		return createSafeUTCDate(Number(year), Number(month) - 1, Number(day));
	}

	private getDateValueFromProperty(item: BasesEntry, propertyId: string): string | null {
		try {
			// Use BasesDataAdapter to get the property value (handles all Bases Value types)
			const value = this.dataAdapter.getPropertyValue(item, propertyId);

			if (!value) {
				return null;
			}

			// Normalize based on the native JavaScript value shape
			if (typeof value === "string") {
				return this.extractDateFromString(value);
			}

			if (typeof value === "number") {
				return this.toAnchoredDateString(vaultDate(value));
			}

			if (value instanceof Date) {
				return this.toAnchoredDateString(value);
			}

			if (typeof value === "object") {
				const maybeDate = (value as { date?: Date }).date;
				if (maybeDate instanceof Date) {
					return this.toAnchoredDateString(maybeDate);
				}

				const toISOString = (value as { toISOString?: () => string }).toISOString;
				if (typeof toISOString === "function") {
					return this.extractDateFromString(toISOString.call(value));
				}
			}

			return null;
		} catch (error) {
			tasknotesLogger.warn("[TaskNotes][MiniCalendarView] Error getting date value:", {
				category: "provider",
				operation: "getting-date-value",
				error: error,
			});
			return null;
		}
	}

	private extractDateFromString(rawValue: string): string | null {
		const trimmed = rawValue?.trim();
		if (!trimmed) {
			return null;
		}

		// YYYY-MM-DD already normalized (UTC anchor ready)
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
			return this.validateCalendarDate(trimmed);
		}

		// Handle ISO / timezone-aware or space-separated datetime strings
		if (
			trimmed.includes("T") ||
			/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(trimmed) ||
			/[+-]\d{2}:\d{2}$/.test(trimmed)
		) {
			const sanitized =
				trimmed.includes(" ") && !trimmed.includes("T")
					? trimmed.replace(" ", "T")
					: trimmed;
			const parsed = parseVaultDateOption(sanitized);
			if (!isNaN(parsed.getTime())) {
				return this.toAnchoredDateString(parsed);
			}
		}

		// Support common alternate separators like YYYY/MM/DD or YYYY.MM.DD
		const alternateSeparatorMatch = trimmed.match(/^(\d{4})[/.](\d{2})[/.](\d{2})$/);
		if (alternateSeparatorMatch) {
			const [, year, month, day] = alternateSeparatorMatch;
			return this.validateCalendarDate(`${year}-${month}-${day}`);
		}

		// As a last resort, pull the first YYYY-MM-DD from the string (e.g., filenames)
		const embeddedMatch = trimmed.match(/(\d{4}-\d{2}-\d{2})/);
		if (embeddedMatch) {
			return this.validateCalendarDate(embeddedMatch[1]);
		}

		return null;
	}

	private toAnchoredDateString(date: Date): string | null {
		if (!(date instanceof Date) || isNaN(date.getTime())) {
			return null;
		}

		const anchored = createUTCDateFromLocalCalendarDate(getConfiguredVaultTimeZone() ? vaultDate(date) : date);
		return formatDateForStorage(anchored);
	}

	private validateCalendarDate(value: string | null | undefined): string | null {
		if (!value) {
			return null;
		}

		const trimmed = value.trim();
		const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		if (!match) {
			return null;
		}

		const [, yearStr, monthStr, dayStr] = match;
		const year = Number(yearStr);
		const monthIndex = Number(monthStr) - 1;
		const day = Number(dayStr);

		if (Number.isNaN(year) || Number.isNaN(monthIndex) || Number.isNaN(day)) {
			return null;
		}

		const safe = createSafeUTCDate(year, monthIndex, day);
		if (
			safe.getUTCFullYear() !== year ||
			safe.getUTCMonth() !== monthIndex ||
			safe.getUTCDate() !== day
		) {
			return null;
		}

		return formatDateForStorage(safe);
	}

	private renderCalendarControls(): void {
		if (!this.calendarEl) return;
		const controlsContainer = this.calendarEl.createDiv({
			cls: "mini-calendar-view__controls",
		});
		const headerContainer = controlsContainer.createDiv({ cls: "mini-calendar-view__header" });

		// Navigation section
		const navSection = headerContainer.createDiv({ cls: "mini-calendar-view__navigation" });

		// Previous month button
		const prevButton = navSection.createEl("button", {
			cls: "mini-calendar-view__nav-button mini-calendar-view__nav-button--prev tn-btn tn-btn--icon tn-btn--ghost",
			attr: {
				"aria-label": this.plugin.i18n.translate(msg({ message: "Previous month", context: "modals.taskEdit.previousMonth" })),
			},
		});
		setIcon(prevButton, "chevron-left");
		prevButton.addEventListener("click", () => this.navigateToPreviousMonth());

		// Current month display
		navSection.createDiv({
			cls: "mini-calendar-view__month-display",
			text: this.formatMonthLabel(this.selectedDate),
		});

		// Next month button
		const nextButton = navSection.createEl("button", {
			cls: "mini-calendar-view__nav-button mini-calendar-view__nav-button--next tn-btn tn-btn--icon tn-btn--ghost",
			attr: {
				"aria-label": this.plugin.i18n.translate(msg({ message: "Next month", context: "components.dateContextMenu.nextMonth" })),
			},
		});
		setIcon(nextButton, "chevron-right");
		nextButton.addEventListener("click", () => this.navigateToNextMonth());

		// Today button
		const todayButton = headerContainer.createEl("button", {
			text: this.plugin.i18n.translate(msg({ message: "Today", context: "views.basesCalendar.today" })),
			cls: "mini-calendar-view__today-button tn-btn tn-btn--ghost tn-btn--sm",
			attr: {
				"aria-label": this.plugin.i18n.translate(msg({ message: "Go to today", context: "views.basesCalendar.hints.today" })),
			},
		});
		todayButton.addEventListener("click", () => this.navigateToToday());
	}

	private renderCalendarGrid(): void {
		if (!this.calendarEl) return;
		const gridContainer = this.calendarEl.createDiv({
			cls: "mini-calendar-view__grid-container",
		});

		// Get current month/year from displayed date
		const currentMonth = this.displayedMonth;
		const currentYear = this.displayedYear;

		// Get first and last day of month
		const firstDayOfMonth = new Date(Date.UTC(currentYear, currentMonth, 1));
		const lastDayOfMonth = new Date(Date.UTC(currentYear, currentMonth + 1, 0));

		const firstDaySetting = this.plugin.settings.calendarViewSettings.firstDay || 0;
		const firstDayOfWeek = (firstDayOfMonth.getUTCDay() - firstDaySetting + 7) % 7;

		// Create calendar grid
		const calendarGrid = gridContainer.createDiv({
			cls: "mini-calendar-view__grid",
			attr: {
				role: "grid",
				"aria-label": `${this.plugin.i18n.translate(msg({ message: "Mini calendar", context: "views.miniCalendar.title" }))}: ${this.formatMonthLabel(firstDayOfMonth)}`,
				tabindex: "0",
			},
		});

		// Set up keyboard navigation for the grid
		this.setupKeyboardNavigation(calendarGrid);

		// Make grid focusable and auto-focus when calendar is interacted with
		calendarGrid.addEventListener("click", () => {
			calendarGrid.focus();
		});

		// Day names header
		const calendarHeader = calendarGrid.createDiv({
			cls: "mini-calendar-view__grid-header",
			attr: { role: "row" },
		});

		// Add empty cell for week number column
		calendarHeader.createDiv({
			text: "",
			cls: "mini-calendar-view__week-header",
			attr: { role: "columnheader" },
		});

		const dayNames = Array.from({ length: 7 }, (_, day) =>
			new Intl.DateTimeFormat(this.plugin.i18n.getCurrentLocale(), {
				weekday: "short",
				timeZone: "UTC",
			}).format(new Date(Date.UTC(2026, 9, 18 + day)))
		);
		const reorderedDayNames = [
			...dayNames.slice(firstDaySetting),
			...dayNames.slice(0, firstDaySetting),
		];

		reorderedDayNames.forEach((dayName) => {
			calendarHeader.createDiv({
				text: dayName,
				cls: "mini-calendar-view__day-header",
				attr: { role: "columnheader", "aria-label": dayName },
			});
		});

		// Calculate grid layout
		const daysFromPrevMonth = firstDayOfWeek;
		const totalCells = 42; // 6 rows of 7 days
		const daysThisMonth = lastDayOfMonth.getUTCDate();
		const daysFromNextMonth = totalCells - daysThisMonth - daysFromPrevMonth;
		const lastDayOfPrevMonth = new Date(Date.UTC(currentYear, currentMonth, 0)).getUTCDate();

		// Render days - collect week data first
		const weeks: Date[][] = [];
		let currentWeekDays: Date[] = [];

		// Previous month days
		for (let i = 0; i < daysFromPrevMonth; i++) {
			const dayNum = lastDayOfPrevMonth - daysFromPrevMonth + i + 1;
			const dayDate = new Date(Date.UTC(currentYear, currentMonth - 1, dayNum));
			currentWeekDays.push(dayDate);
		}

		// Current month days
		for (let i = 1; i <= daysThisMonth; i++) {
			if (currentWeekDays.length === 7) {
				weeks.push(currentWeekDays);
				currentWeekDays = [];
			}

			const dayDate = new Date(Date.UTC(currentYear, currentMonth, i));
			currentWeekDays.push(dayDate);
		}

		// Next month days
		for (let i = 1; i <= daysFromNextMonth; i++) {
			if (currentWeekDays.length === 7) {
				weeks.push(currentWeekDays);
				currentWeekDays = [];
			}

			const dayDate = new Date(Date.UTC(currentYear, currentMonth + 1, i));
			currentWeekDays.push(dayDate);
		}

		// Push the last week if it has days
		if (currentWeekDays.length > 0) {
			weeks.push(currentWeekDays);
		}

		// Render each week row with week number
		weeks.forEach((weekDays) => {
			this.renderWeekRow(calendarGrid, weekDays);
		});
	}

	private renderWeekRow(calendarGrid: HTMLElement, weekDays: Date[]): void {
		const weekRow = calendarGrid.createDiv({
			cls: "mini-calendar-view__week",
			attr: { role: "row" },
		});

		// Add week number cell
		const weekNum = this.getWeekNumber(weekDays[0]);
		const weekCell = weekRow.createDiv({
			cls: "mini-calendar-week-number",
			text: new Intl.NumberFormat(this.plugin.i18n.getCurrentLocale()).format(weekNum),
		});

		weekCell.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.selectWeek(weekDays);

			// Return focus to the grid after handling the click
			const grid = this.calendarEl?.querySelector(".mini-calendar-view__grid") as HTMLElement;
			if (grid) {
				grid.focus();
			}
		});
		weekCell.addEventListener("contextmenu", (e: MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			this.showWeekContextMenu(e, weekDays[0]);
		});

		// Render day cells
		weekDays.forEach((dayDate, index) => {
			const currentMonth = this.displayedMonth;
			const currentYear = this.displayedYear;
			const isOutsideMonth =
				dayDate.getUTCMonth() !== currentMonth || dayDate.getUTCFullYear() !== currentYear;
			const dayNum = dayDate.getUTCDate();
			this.renderDay(weekRow, dayDate, dayNum, isOutsideMonth);
		});
	}

	private renderDay(
		weekRow: HTMLElement,
		dayDate: Date,
		dayNum: number,
		isOutsideMonth: boolean
	): void {
		const todayLocal = getTodayLocal();
		const today = createUTCDateFromLocalCalendarDate(todayLocal);

		const isToday = isSameDay(dayDate, today);
		const isSelected = this.hasDateSelection && isSameDay(dayDate, this.selectedDate);

		let classNames = "mini-calendar-view__day";
		if (isToday) classNames += " mini-calendar-view__day--today";
		if (isSelected) classNames += " mini-calendar-view__day--selected";
		if (isOutsideMonth) classNames += " mini-calendar-view__day--outside-month";

		const dayEl = weekRow.createDiv({
			cls: classNames,
			attr: {
				role: "gridcell",
				"aria-label":
					formatDateLabel(convertUTCToLocalCalendarDate(dayDate), this.plugin.settings, "EEEE, MMMM d, yyyy") +
					(isToday
						? ` (${this.plugin.i18n.translate(msg({ message: "Today", context: "views.basesCalendar.today" }))})`
						: ""),
				"aria-selected": isSelected ? "true" : "false",
				"aria-current": isToday ? "date" : null,
			},
		});
		dayEl.createSpan({ cls: "mini-calendar-view__number", text: uiNumber(dayNum) });

		// Add heatmap styling and tooltips if notes exist for this date
		const dateKey = formatDateForStorage(dayDate);
		const notesForDay = this.notesByDate.get(dateKey);

		if (notesForDay && notesForDay.length > 0) {
			// Add heat map intensity class
			const intensity = this.getHeatMapIntensity(notesForDay.length);
			dayEl.addClass(`mini-calendar-view__day--intensity-${intensity}`);

			// Add hover preview tooltip using Obsidian's built-in tooltip
			const tooltipText = this.createNotePreviewText(notesForDay);
			const dateLabel = dayEl.getAttribute("aria-label") || "";
			const dateName = dayEl.createSpan({
				text: dateLabel,
				attr: { id: `mini-calendar-date-${crypto.randomUUID()}`, hidden: "" },
			});
			setTooltip(dayEl, `${dateLabel}\n${tooltipText}`, { placement: "top" });
			dayEl.setAttribute("aria-labelledby", dateName.id);
			dayEl.setAttribute("aria-description", tooltipText);

			this.renderExternalEventIndicators(dayEl, notesForDay);
		}

		dayEl.addEventListener("click", (e: MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			void this.handleDayClick(dayDate, e);

			// Return focus to the grid after handling the click
			const grid = this.calendarEl?.querySelector(".mini-calendar-view__grid") as HTMLElement;
			if (grid) {
				grid.focus();
			}
		});
		dayEl.addEventListener("contextmenu", (e: MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			this.showDayContextMenu(e, dayDate);
		});
	}

	private async handleDayClick(date: Date, event?: MouseEvent): Promise<void> {
		this.hasDateSelection = true;
		// Update selected date
		this.selectedDate = date;
		if (date.getUTCMonth() !== this.displayedMonth || date.getUTCFullYear() !== this.displayedYear) {
			this.displayedMonth = date.getUTCMonth();
			this.displayedYear = date.getUTCFullYear();
			this.monthCalculationCache.clear();
		}
		this.refresh();

		// Check for ctrl/cmd click to open daily note
		if (event && (event.ctrlKey || event.metaKey)) {
			await this.openDailyNoteForDate(date);
			return;
		}
	}

	private renderSelectedEntries(): void {
		if (!this.calendarEl || !this.hasDateSelection) return;
		const entries = this.notesByDate.get(formatDateForStorage(this.selectedDate)) ?? [];
		const section = this.calendarEl.createEl("section", { cls: "mini-calendar-view__selected-day" });
		section.addEventListener("keydown", (event) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			this.clearDateSelection();
		});
		const heading = new Intl.DateTimeFormat(this.plugin.i18n.getCurrentLocale(), { dateStyle: "full", timeZone: "UTC" }).format(this.selectedDate);
		section.createEl("h3", { cls: "mini-calendar-view__selected-heading", text: heading });
		if (!entries.length) {
			section.createDiv({ cls: "tn-picker__empty", text: this.plugin.i18n.translate(msg({ message: "Nothing scheduled for this day.", context: "mini calendar empty day" })) });
			return;
		}
		for (const entry of [...entries].sort((first, second) => calendarEntryMinute(first) - calendarEntryMinute(second) || first.title.localeCompare(second.title))) {
			const button = section.createEl("button", { cls: "mini-calendar-view__entry tn-btn tn-btn--ghost", attr: { type: "button" } });
			button.dataset.entryPath = entry.path;
			renderCalendarEntry(button, entry, this.plugin, "mini-calendar-view__entry-content");
			button.addEventListener("click", () => this.openCalendarEntry(entry));
		}
	}

	private clearDateSelection(): void {
		this.multiSelectMode = false;
		this.selectedDates.clear();
		this.hasDateSelection = false;
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	private renderExternalEventIndicators(dayEl: HTMLElement, entries: NoteEntry[]): void {
		const externalEntries = entries.filter((entry) => entry.kind === "external");
		if (externalEntries.length === 0) {
			return;
		}

		const indicators = dayEl.createDiv({
			cls: "mini-calendar-view__external-event-indicators",
		});

		for (const entry of externalEntries) {
			const dot = indicators.createSpan({
				cls: "mini-calendar-view__external-event-dot",
				attr: {
					"aria-label": `${entry.title} (${entry.sourceName || this.plugin.i18n.translate(msg({ message: "Calendar", context: "ui.icsCard.calendarFallback" }))})`,
				},
			});

			if (entry.color) {
				dot.style.backgroundColor = entry.color;
			}
		}
	}

	private openCalendarEntry(entry: NoteEntry): void {
		if (entry.file) {
			void this.plugin.app.workspace.getLeaf(false).openFile(entry.file);
			return;
		}

		if (entry.externalEvent) {
			new ICSEventInfoModal(
				this.plugin.app,
				this.plugin,
				entry.externalEvent,
				entry.sourceName
			).open();
		}
	}

	private showDayContextMenu(event: MouseEvent, date: Date): void {
		const menu = new Menu();
		menu.addItem((item) => {
			item.setTitle(
				this.plugin.i18n.translate(msg({ message: "Open daily note", context: "views.miniCalendar.contextMenu.openDailyNote" }))
			);
			item.setIcon("calendar-days");
			item.onClick(() => {
				void this.openDailyNoteForDate(date);
			});
		});
		menu.showAtMouseEvent(event);
	}

	private showWeekContextMenu(event: MouseEvent, dateInWeek: Date): void {
		const menu = new Menu();
		menu.addItem((item) => {
			item.setTitle(
				this.plugin.i18n.translate(msg({ message: "Open weekly note", context: "views.miniCalendar.contextMenu.openWeeklyNote" }))
			);
			item.setIcon("calendar-range");
			item.onClick(() => {
				void this.openWeeklyNoteForDate(dateInWeek);
			});
		});
		menu.showAtMouseEvent(event);
	}

	private formatMonthLabel(date: Date): string {
		return formatUIDate(convertUTCToLocalCalendarDate(date), this.plugin.settings.dateDisplayFormat === "iso" ? "yyyy-MM" : "MMMM yyyy");
	}

	private async openDailyNoteForDate(date: Date): Promise<void> {
		// Check if daily notes plugin is enabled
		if (!appHasDailyNotesPluginLoaded()) {
			new Notice(this.plugin.i18n.translate(msg({ message: "Daily notes core plugin is not enabled. Please enable it in settings > core plugins.", context: "notices.commands.dailyNotesDisabled" })));
			return;
		}

		// Convert date to moment for the API
		const localAnchor = convertUTCToLocalCalendarDate(date);
		const jsDate = new Date(
			localAnchor.getFullYear(),
			localAnchor.getMonth(),
			localAnchor.getDate(),
			12,
			0,
			0,
			0
		);
		const dailyNoteMoment = getPeriodicNoteMoment(jsDate);

		// Get all daily notes to check if one exists for this date
		const allDailyNotes = getAllDailyNotes();
		let dailyNote = getDailyNote(dailyNoteMoment, allDailyNotes);

		if (!dailyNote) {
			// Daily note doesn't exist, create it
			try {
				dailyNote = await createDailyNote(dailyNoteMoment);
			} catch (error) {
				const errorMessage = error instanceof Error ? error.message : String(error);
				tasknotesLogger.error("Failed to create daily note:", {
					category: "provider",
					operation: "create-daily-note",
					error: error,
				});
				new Notice(
					this.plugin.i18n.translate(msg({ message: "Failed to create daily note: {message}", context: "notices.commands.dailyNoteCreateFailed" }), {
						message: displayError(errorMessage),
					})
				);
				return;
			}
		}

		// Open the daily note
		if (dailyNote) {
			await this.plugin.app.workspace.getLeaf(false).openFile(dailyNote);
		}
	}

	private async openWeeklyNoteForDate(date: Date): Promise<void> {
		if (!appHasWeeklyNotesPluginLoaded()) {
			new Notice(this.plugin.i18n.translate(msg({ message: "Weekly notes plugin is not enabled. Enable it in settings.", context: "notices.audit.weeklyDisabled" })));
			return;
		}

		const localAnchor = convertUTCToLocalCalendarDate(date);
		const jsDate = new Date(
			localAnchor.getFullYear(),
			localAnchor.getMonth(),
			localAnchor.getDate(),
			12,
			0,
			0,
			0
		);
		const weeklyNoteMoment = getPeriodicNoteMoment(jsDate);

		const allWeeklyNotes = getAllWeeklyNotes();
		let weeklyNote = getWeeklyNote(weeklyNoteMoment, allWeeklyNotes);

		if (!weeklyNote) {
			try {
				weeklyNote = await createWeeklyNote(weeklyNoteMoment);
			} catch (error) {
				const errorMessage = error instanceof Error ? error.message : String(error);
				tasknotesLogger.error("Failed to create weekly note:", {
					category: "provider",
					operation: "create-weekly-note",
					error: error,
				});
				new Notice(
					this.plugin.i18n.translate(msg({ message: "Failed to create weekly note: {message}", context: "notices.audit.weeklyFailed" }), {
						message: displayError(errorMessage),
					})
				);
				return;
			}
		}

		if (weeklyNote) {
			await this.plugin.app.workspace.getLeaf(false).openFile(weeklyNote);
		}
	}

	private navigateToPreviousMonth(): void {
		const newDate = new Date(this.selectedDate.getTime());
		newDate.setUTCMonth(this.selectedDate.getUTCMonth() - 1);
		this.selectedDate = newDate;
		this.hasDateSelection = true;
		this.displayedMonth = newDate.getUTCMonth();
		this.displayedYear = newDate.getUTCFullYear();
		this.monthCalculationCache.clear();
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	private navigateToNextMonth(): void {
		const newDate = new Date(this.selectedDate.getTime());
		newDate.setUTCMonth(this.selectedDate.getUTCMonth() + 1);
		this.selectedDate = newDate;
		this.hasDateSelection = true;
		this.displayedMonth = newDate.getUTCMonth();
		this.displayedYear = newDate.getUTCFullYear();
		this.monthCalculationCache.clear();
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	private navigateToToday(): void {
		const todayLocal = getTodayLocal();
		const todayUTC = createUTCDateFromLocalCalendarDate(todayLocal);
		this.selectedDate = todayUTC;
		this.hasDateSelection = true;
		this.displayedMonth = todayUTC.getUTCMonth();
		this.displayedYear = todayUTC.getUTCFullYear();
		this.monthCalculationCache.clear();
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	/**
	 * Set up keyboard navigation for the calendar grid.
	 */
	private setupKeyboardNavigation(calendarGrid: HTMLElement): void {
		// Remove previous handler if it exists
		if (this.keyboardHandler) {
			calendarGrid.removeEventListener("keydown", this.keyboardHandler);
		}

		// Create new handler
		this.keyboardHandler = (e: KeyboardEvent) => {
			void (async () => {
				// Arrow keys - navigate between days
				if (
					e.key === "ArrowLeft" ||
					e.key === "ArrowRight" ||
					e.key === "ArrowUp" ||
					e.key === "ArrowDown"
				) {
					e.preventDefault();
					this.navigateByArrowKey(e.key);
					return;
				}

				// Page Up/Down - navigate months
				if (e.key === "PageUp") {
					e.preventDefault();
					if (e.shiftKey) {
						// Shift+PageUp - previous year
						this.navigateToYear(-1);
					} else {
						this.navigateToPreviousMonth();
					}
					return;
				}

				if (e.key === "PageDown") {
					e.preventDefault();
					if (e.shiftKey) {
						// Shift+PageDown - next year
						this.navigateToYear(1);
					} else {
						this.navigateToNextMonth();
					}
					return;
				}

				// Home/End - navigate to start/end of week or month
				if (e.key === "Home") {
					e.preventDefault();
					if (e.ctrlKey || e.metaKey) {
						// Ctrl+Home - first day of month
						this.navigateToStartOfMonth();
					} else {
						// Home - start of week
						this.navigateToStartOfWeek();
					}
					return;
				}

				if (e.key === "End") {
					e.preventDefault();
					if (e.ctrlKey || e.metaKey) {
						// Ctrl+End - last day of month
						this.navigateToEndOfMonth();
					} else {
						// End - end of week
						this.navigateToEndOfWeek();
					}
					return;
				}

				// T - jump to today
				if (!e.ctrlKey && !e.metaKey && !e.altKey && resolveShortcutKey(e) === "t") {
					e.preventDefault();
					this.navigateToToday();
					return;
				}

				// Escape - clear multi-select mode
				if (e.key === "Escape") {
					if (this.multiSelectMode || this.hasDateSelection) {
						e.preventDefault();
						e.stopPropagation();
						this.clearDateSelection();
					}
					return;
				}

				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					if (e.ctrlKey || e.metaKey) {
						await this.openDailyNoteForDate(this.selectedDate);
					} else {
						await this.handleDayClick(this.selectedDate);
					}
					return;
				}
			})();
		};

		calendarGrid.addEventListener("keydown", this.keyboardHandler);
	}

	/**
	 * Navigate by arrow key.
	 */
	private navigateByArrowKey(key: string): void {
		const newDate = new Date(this.selectedDate.getTime());

		switch (key) {
			case "ArrowLeft":
				newDate.setUTCDate(newDate.getUTCDate() - 1);
				break;
			case "ArrowRight":
				newDate.setUTCDate(newDate.getUTCDate() + 1);
				break;
			case "ArrowUp":
				newDate.setUTCDate(newDate.getUTCDate() - 7);
				break;
			case "ArrowDown":
				newDate.setUTCDate(newDate.getUTCDate() + 7);
				break;
		}

		this.selectedDate = newDate;
		this.hasDateSelection = true;

		// Update displayed month if we moved to a different month
		if (
			newDate.getUTCMonth() !== this.displayedMonth ||
			newDate.getUTCFullYear() !== this.displayedYear
		) {
			this.displayedMonth = newDate.getUTCMonth();
			this.displayedYear = newDate.getUTCFullYear();
			this.monthCalculationCache.clear();
		}

		this.shouldRestoreFocus = true;
		this.refresh();
	}

	/**
	 * Navigate to start of current week.
	 */
	private navigateToStartOfWeek(): void {
		const firstDaySetting = this.plugin.settings.calendarViewSettings.firstDay || 0;
		const currentDay = this.selectedDate.getUTCDay();
		const daysToSubtract = (currentDay - firstDaySetting + 7) % 7;

		const newDate = new Date(this.selectedDate.getTime());
		newDate.setUTCDate(newDate.getUTCDate() - daysToSubtract);

		this.selectedDate = newDate;
		this.hasDateSelection = true;

		// Update displayed month if needed
		if (
			newDate.getUTCMonth() !== this.displayedMonth ||
			newDate.getUTCFullYear() !== this.displayedYear
		) {
			this.displayedMonth = newDate.getUTCMonth();
			this.displayedYear = newDate.getUTCFullYear();
			this.monthCalculationCache.clear();
		}

		this.shouldRestoreFocus = true;
		this.refresh();
	}

	/**
	 * Navigate to end of current week.
	 */
	private navigateToEndOfWeek(): void {
		const firstDaySetting = this.plugin.settings.calendarViewSettings.firstDay || 0;
		const currentDay = this.selectedDate.getUTCDay();
		const lastDayOfWeek = (firstDaySetting + 6) % 7;
		const daysToAdd = (lastDayOfWeek - currentDay + 7) % 7;

		const newDate = new Date(this.selectedDate.getTime());
		newDate.setUTCDate(newDate.getUTCDate() + daysToAdd);

		this.selectedDate = newDate;
		this.hasDateSelection = true;

		// Update displayed month if needed
		if (
			newDate.getUTCMonth() !== this.displayedMonth ||
			newDate.getUTCFullYear() !== this.displayedYear
		) {
			this.displayedMonth = newDate.getUTCMonth();
			this.displayedYear = newDate.getUTCFullYear();
			this.monthCalculationCache.clear();
		}

		this.shouldRestoreFocus = true;
		this.refresh();
	}

	/**
	 * Navigate to first day of current month.
	 */
	private navigateToStartOfMonth(): void {
		const newDate = new Date(
			Date.UTC(this.selectedDate.getUTCFullYear(), this.selectedDate.getUTCMonth(), 1)
		);

		this.selectedDate = newDate;
		this.hasDateSelection = true;
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	/**
	 * Navigate to last day of current month.
	 */
	private navigateToEndOfMonth(): void {
		const newDate = new Date(
			Date.UTC(this.selectedDate.getUTCFullYear(), this.selectedDate.getUTCMonth() + 1, 0)
		);

		this.selectedDate = newDate;
		this.hasDateSelection = true;
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	/**
	 * Navigate by year offset.
	 */
	private navigateToYear(yearOffset: number): void {
		const newDate = new Date(this.selectedDate.getTime());
		newDate.setUTCFullYear(newDate.getUTCFullYear() + yearOffset);

		this.selectedDate = newDate;
		this.hasDateSelection = true;
		this.displayedMonth = newDate.getUTCMonth();
		this.displayedYear = newDate.getUTCFullYear();
		this.monthCalculationCache.clear();
		this.shouldRestoreFocus = true;
		this.refresh();
	}

	private getWeekNumber(date: Date): number {
		// ISO week number calculation
		const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
		const dayNum = d.getUTCDay() || 7;
		d.setUTCDate(d.getUTCDate() + 4 - dayNum);
		const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
		return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
	}

	private selectWeek(weekDays: Date[]): void {
		this.multiSelectMode = true;
		this.selectedDates.clear();

		weekDays.forEach((day) => {
			this.selectedDates.add(formatDateForStorage(day));
		});

		this.shouldRestoreFocus = true;
		this.refresh();
		this.showCombinedNotes();
	}

	private showCombinedNotes(): void {
		// Collect all notes from selected dates
		const allNotes: NoteEntry[] = [];
		this.selectedDates.forEach((dateKey) => {
			const notes = this.notesByDate.get(dateKey);
			if (notes) {
				allNotes.push(...notes);
			}
		});

		if (allNotes.length > 0) {
			// Show fuzzy selector with all combined notes
			const modal = new NoteSelectionModal(
				this.plugin.app,
				this.plugin,
				allNotes,
				(selectedNote) => {
					if (selectedNote) {
						this.openCalendarEntry(selectedNote);
					}
				},
				undefined,
				() => this.containerEl.querySelector<HTMLElement>(".mini-calendar-view__grid")?.focus({ preventScroll: true })
			);
			modal.open();
		} else {
			new Notice(this.plugin.i18n.translate(msg({ message: "Nothing scheduled for the selected dates.", context: "mini calendar empty selection" })));
		}
	}

	/**
	 * Create a simple text tooltip showing note titles.
	 */
	private createNotePreviewText(notes: NoteEntry[]): string {
		const lines: string[] = [];
		const noteCount = notes.filter((note) => note.kind === "note").length;
		const eventCount = notes.length - noteCount;

		// Header
		if (noteCount > 0 && eventCount > 0) {
			lines.push(
				uiText(msg({ message: "{noteCount, plural, one {{eventCount, plural, one {{noteCount, number} note, {eventCount, number} event} other {{noteCount, number} note, {eventCount, number} events}}} other {{eventCount, plural, one {{noteCount, number} notes, {eventCount, number} event} other {{noteCount, number} notes, {eventCount, number} events}}}}", context: "bases/MiniCalendarView: MiniCalendarView.createNotePreviewText display" }), { noteCount: noteCount, eventCount: eventCount })
			);
		} else if (eventCount > 0) {
			lines.push(uiText(msg({ message: "{eventCount, plural, one {{eventCount, number} event} other {{eventCount, number} events}}", context: "bases/MiniCalendarView: MiniCalendarView.createNotePreviewText display" }), { eventCount: eventCount }));
		} else {
			lines.push(uiText(msg({ message: "{noteCount, plural, one {{noteCount, number} note} other {{noteCount, number} notes}}", context: "bases/MiniCalendarView: MiniCalendarView.createNotePreviewText display" }), { noteCount: noteCount }));
		}
		lines.push(""); // Empty line for spacing

		// List up to 5 notes
		notes.slice(0, 5).forEach((note) => {
			let line = `• ${note.title}`;

			if (note.kind === "external") {
				if (note.sourceName) {
					line += ` (${note.sourceName})`;
				}
				lines.push(line);
				return;
			}

			// Add note type if available from basesEntry
			const noteTypeValue = note.basesEntry?.getValue?.("note.type");
			if (noteTypeValue) {
				let noteType: string | null = null;
				if (typeof noteTypeValue === "object" && noteTypeValue.toString) {
					const stringValue = noteTypeValue.toString();
					if (stringValue && stringValue !== "null" && stringValue !== "") {
						noteType = stringValue;
					}
				} else if (typeof noteTypeValue === "string") {
					noteType = noteTypeValue;
				}

				if (noteType) {
					line += ` (${noteType})`;
				}
			}

			lines.push(line);
		});

		// Add "more" indicator if needed
		if (notes.length > 5) {
			lines.push(uiText(msg({ message: "{value1, plural, one {+ {value1, number} more...} other {+ {value1, number} more...}}", context: "bases/MiniCalendarView: MiniCalendarView.createNotePreviewText display" }), { value1: notes.length - 5 }));
		}

		return lines.join("\n");
	}

	private getHeatMapIntensity(noteCount: number): string {
		return getMiniCalendarHeatMapIntensity(noteCount, this.heatMapMaxCount);
	}

	protected setupContainer(): void {
		super.setupContainer();

		// Use correct document for pop-out window support
		const doc = this.containerEl.ownerDocument;
		const calendar = createElementInDocument(doc, "div");
		calendar.className = "mini-calendar-bases-view";
		this.rootElement?.appendChild(calendar);
		this.calendarEl = calendar;
	}

	protected async handleTaskUpdate(task: TaskInfo): Promise<void> {
		// For mini calendar, refresh on any data change
		this.debouncedRefresh();
	}

	renderError(error: Error): void {
		if (!this.calendarEl) return;

		// Use correct document for pop-out window support
		const doc = this.calendarEl.ownerDocument;
		const errorEl = createElementInDocument(doc, "div");
		errorEl.className = "tn-bases-error";
		errorEl.classList.remove(
			"tn-static-border-radius-4px-c290c56e",
			"tn-static-border-radius-6px-0dc8408c",
			"tn-static-color-var-color-accent-d2cad743",
			"tn-static-color-var-text-accent-65b47ee3",
			"tn-static-color-var-text-muted-5872de20",
			"tn-static-color-var-text-on-accent-f3e1679d",
			"tn-static-color-var-text-warning-783d5f03",
			"tn-static-color-var-tn-text-muted-a90fb6f3",
			"tn-static-color-white-0a43e56a",
			"tn-static-cursor-pointer-2723efcc",
			"tn-static-font-size-12px-65574819",
			"tn-static-font-weight-bold-0fe8c30d",
			"tn-static-font-weight-bold-e0b452bd",
			"tn-static-margin-0-11696618",
			"tn-static-margin-0-auto-266e9b04",
			"tn-static-margin-0-db0d5f36",
			"tn-static-margin-0-var-size-4-2-77f7dc08",
			"tn-static-margin-2px-0-edce9b14",
			"tn-static-margin-8px-0-0-0-a2eb8382",
			"tn-static-padding-0-16px-16px-16px-f1aa998c",
			"tn-static-padding-0-41d7d7e2",
			"tn-static-padding-12px-43bef435",
			"tn-static-padding-16px-287f770e",
			"tn-static-padding-20px-769fed37",
			"tn-static-padding-20px-7a035d95",
			"tn-static-padding-2px-8px-c8eea84a",
			"tn-static-padding-2rem-42aa6d9c"
		);
		errorEl.classList.add("tn-static-padding-20px-ebe8e48c");
		errorEl.textContent = uiText(msg({ message: "Error loading mini calendar: {message}", context: "bases/MiniCalendarView: MiniCalendarView.renderError display" }), { message: displayError(error.message || "Unknown error") });
		this.calendarEl.appendChild(errorEl);
	}

	onunload(): void {
		// Component.register() calls will be automatically cleaned up
		// Obsidian's setTooltip handles its own cleanup automatically
		this.calendarEl = null;
		this.notesByDate.clear();
		this.monthCalculationCache.clear();
		this.keyboardHandler = null;
	}
}

// Fuzzy selector modal for notes
class NoteSelectionModal extends FuzzySuggestModal<NoteEntry> {
	private notes: NoteEntry[];
	private onChooseNote: (note: NoteEntry | null) => void;
	private plugin: TaskNotesPlugin;
	private chosen = false;

	constructor(
		app: App,
		plugin: TaskNotesPlugin,
		notes: NoteEntry[],
		onChooseNote: (note: NoteEntry | null) => void,
		dateLabel?: string,
		private readonly onDismiss?: () => void
	) {
		super(app);
		applyModalShell(this);
		this.modalEl.addClass("tn-note-picker");
		this.containerEl.addClass("tasknotes-plugin");
		this.plugin = plugin;
		this.notes = notes;
		this.onChooseNote = onChooseNote;
		if (dateLabel) {
			this.setTitle(dateLabel);
			this.modalEl.prepend(this.titleEl);
		}

		this.setPlaceholder(this.plugin.i18n.translate(msg({ message: "Select an item to open", context: "ui.audit.selectNote" })));
		this.setInstructions([
			{ command: "↑↓", purpose: uiText(msg({ message: "Navigate", context: "bases/MiniCalendarView: NoteSelectionModal purpose" })) },
			{ command: "↵", purpose: uiText(msg({ message: "Open item", context: "bases/MiniCalendarView: NoteSelectionModal purpose" })) },
			{ command: "esc", purpose: uiText(msg({ message: "Dismiss", context: "bases/MiniCalendarView: NoteSelectionModal purpose" })) },
		]);
	}

	getItems(): NoteEntry[] {
		// Sort by title
		return this.notes.sort((a, b) => a.title.localeCompare(b.title));
	}

	getItemText(note: NoteEntry): string {
		return note.title;
	}

	renderSuggestion(item: FuzzyMatch<NoteEntry>, el: HTMLElement): void {
		renderCalendarEntry(el, item.item, this.plugin);
	}

	onChooseItem(item: NoteEntry, evt: MouseEvent | KeyboardEvent): void {
		this.chosen = true;
		this.onChooseNote(item);
	}

	onClose(): void {
		super.onClose();
		if (!this.chosen) queueMicrotask(() => this.onDismiss?.());
	}
}

function renderCalendarEntry(host: HTMLElement, note: NoteEntry, plugin: TaskNotesPlugin, className = "note-selector-modal__suggestion"): void {
	const container = host.createDiv({ cls: `${className} tn-picker__row` });
	const title = container.createDiv({ cls: "note-selector-modal__title tn-picker__label" });
	const task = note.kind === "note" ? plugin.cacheManager.getCachedTaskInfoSync(note.path) : null;
	// Like a task row: status before the title, priority after it, and no mark for a task without one.
	if (task) title.append(createStatusGlyph(host.ownerDocument, task, plugin));
	title.createSpan({ cls: "tn-calendar-entry-title", text: note.title });
	const priority = task ? createRankedPriorityGlyph(host.ownerDocument, task, plugin) : null;
	if (priority) title.append(priority);
	if (className === "mini-calendar-view__entry-content" && calendarEntryMinute(note) >= 0) {
		container.createSpan({ cls: "mini-calendar-view__entry-time", text: formatTime(new Date(2000, 0, 1, 0, calendarEntryMinute(note)), plugin.settings.calendarViewSettings.timeFormat === "12" ? "12" : "24") });
	}
	const subtitle = note.kind === "external" ? note.sourceName || note.path : note.path;
	if (subtitle !== note.title) {
		const identity = className === "mini-calendar-view__entry-content" && note.kind === "note"
			? note.path.split("/").pop()?.replace(/\.md$/, "") || subtitle
			: subtitle;
		if (identity !== note.title) container.createDiv({ cls: "note-selector-modal__path tn-picker__detail", text: identity });
	}
}

function calendarEntryMinute(entry: NoteEntry): number {
	if (entry.externalEvent?.allDay) return -1;
	return entry.minute ?? calendarMinute(entry.dateValue);
}

function calendarMinute(value: unknown): number {
	if (!(value instanceof Date) && typeof value !== "number" && !(typeof value === "string" && /[T ]\d\d:\d\d/.test(value))) return -1;
	const date = typeof value === "string" ? parseVaultDateOption(value) : vaultDate(value);
	return Number.isNaN(date.getTime()) ? -1 : date.getHours() * 60 + date.getMinutes();
}

// Factory function
/**
 * Factory function for Bases registration.
 * Returns an actual MiniCalendarView instance adapted to the BasesView factory type.
 */
export function buildMiniCalendarViewFactory(plugin: TaskNotesPlugin): BasesViewFactory {
	return function (controller: unknown, containerEl: HTMLElement): BasesView {
		if (!containerEl) {
			tasknotesLogger.error("[TaskNotes][MiniCalendarView] No containerEl provided", {
				category: "provider",
				operation: "no-containerel-provided",
			});
			throw new Error("MiniCalendarView requires a containerEl");
		}

		// Create and return the view instance directly; Bases assigns runtime view fields.
		return new MiniCalendarView(controller, containerEl, plugin) as unknown as BasesView;
	};
}

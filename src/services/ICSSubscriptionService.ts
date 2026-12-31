import { getVaultTimeZone } from "../utils/vaultTime";
import { withPluginDataWriteLock } from "../utils/pluginDataWriteLock";
import { uiData } from "../i18n/dataText";
import { displayError } from "../i18n/runtime";
import { msg } from "@lingui/core/macro";
/* eslint-disable @typescript-eslint/no-non-null-assertion -- ICS parsing normalizes optional event fields before use. */
import { requestUrl, TFile } from "obsidian";
import ICAL from "ical.js";
import { getICSCalendarOwnerEmail, getICSOwnerDeclined } from "../utils/icsAttendeeFiltering";
import { ICSSubscription, ICSEvent, ICSCache } from "../types";
import { EventEmitter } from "../utils/EventEmitter";
import TaskNotesPlugin from "../main";
import type { InterpolationValues, MessageDescriptor } from "../i18n";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { publishUserNotice } from "../core/userNotices";
import { resolveTzidToIANA, wallTimeInZoneToUtcIso } from "../utils/icsTimezoneFallback";
import { ICSSecretStore } from "./ICSSecretStore";

const tasknotesLogger = createTaskNotesLogger({ tag: "Services/ICSSubscriptionService" });

const ICS_RECURRENCE_EXPANSION_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;
const ICS_RECURRENCE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_RECURRING_ICS_VISIBLE_INSTANCES = 3000;
const MAX_RECURRING_ICS_ITERATIONS = 10000;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type VaultAdapterWithBasePath = {
	getBasePath?: () => string;
};

function getVTimezoneTzid(vtimezone: ICAL.Component): string | null {
	const value = vtimezone.getFirstPropertyValue("tzid");
	return typeof value === "string" ? value.trim() : null;
}

function getVTimezoneAliases(tzid: string): string[] {
	const alias = tzid.replace(/\s+\([^)]+\)$/u, "").trim();
	return alias && alias !== tzid ? [alias] : [];
}

function findVTimezone(calendar: ICAL.Component, tzid: string): ICAL.Component | null {
	return (
		calendar
			.getAllSubcomponents("vtimezone")
			.find((vtimezone) => getVTimezoneTzid(vtimezone) === tzid) ?? null
	);
}

function cloneVTimezoneWithTzid(vtimezone: ICAL.Component, tzid: string): ICAL.Component {
	const aliasVTimezone = new ICAL.Component(
		JSON.parse(JSON.stringify(vtimezone.toJSON())) as unknown[]
	);
	aliasVTimezone.updatePropertyWithValue("tzid", tzid);
	return aliasVTimezone;
}

function registerCalendarVTimezones(calendar: ICAL.Component): void {
	const vtimezones = calendar.getAllSubcomponents("vtimezone");

	vtimezones.forEach((vtimezone) => {
		const tzid = getVTimezoneTzid(vtimezone);
		ICAL.TimezoneService.register(vtimezone);

		if (!tzid) {
			return;
		}

		getVTimezoneAliases(tzid).forEach((alias) => {
			const existingAliasVTimezone = findVTimezone(calendar, alias);
			const aliasVTimezone =
				existingAliasVTimezone ?? cloneVTimezoneWithTzid(vtimezone, alias);
			const timezone = new ICAL.Timezone({
				component: aliasVTimezone,
				tzid: alias,
			});

			if (!existingAliasVTimezone) {
				calendar.addSubcomponent(aliasVTimezone);
			}

			ICAL.TimezoneService.register(timezone);
		});
	});
}

const ICS_REQUEST_HEADERS: Readonly<Record<string, string>> = {
	Accept: "text/calendar,*/*;q=0.1",
	"Accept-Language": "en-US,en;q=0.9",
	"User-Agent":
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
};

/** Raised before any request is made, so credentials are never sent over plain HTTP. */
export class ICSInsecureAuthError extends Error {
	constructor() {
		super("Authenticated calendar subscriptions require an https:// URL");
		this.name = "ICSInsecureAuthError";
	}
}

export class ICSMissingPasswordError extends Error {
	constructor() {
		super("No password is saved for this authenticated calendar subscription");
		this.name = "ICSMissingPasswordError";
	}
}

/** Base64-encodes `username:password` as UTF-8, which `btoa` alone cannot do. */
export function encodeBasicAuthCredentials(username: string, password: string): string {
	const bytes = new TextEncoder().encode(`${username}:${password}`);
	let binary = "";
	bytes.forEach((byte) => {
		binary += String.fromCharCode(byte);
	});
	return btoa(binary);
}

export function isHttpsUrl(url: string): boolean {
	try {
		return new URL(url).protocol === "https:";
	} catch {
		return false;
	}
}

/**
 * Builds request headers for a remote subscription. With Basic auth the URL
 * must be HTTPS and a password must be supplied.
 */
export function buildICSRequestHeaders(
	subscription: Pick<ICSSubscription, "url" | "authType" | "username">,
	password: string | null
): Record<string, string> {
	const headers: Record<string, string> = { ...ICS_REQUEST_HEADERS };
	if (subscription.authType !== "basic") {
		return headers;
	}
	if (!subscription.url || !isHttpsUrl(subscription.url)) {
		throw new ICSInsecureAuthError();
	}
	if (!password) {
		throw new ICSMissingPasswordError();
	}
	headers.Authorization = `Basic ${encodeBasicAuthCredentials(subscription.username ?? "", password)}`;
	return headers;
}

function getRequestErrorStatus(error: unknown): number | undefined {
	if (typeof error === "object" && error !== null && "status" in error) {
		const status = (error as { status?: unknown }).status;
		if (typeof status === "number") return status;
	}
	const match = error instanceof Error ? /\bstatus (\d{3})\b/.exec(error.message) : null;
	return match ? Number(match[1]) : undefined;
}

function dateOnlyToUtcMs(dateString: string): number | null {
	if (!DATE_ONLY_PATTERN.test(dateString)) {
		return null;
	}

	const [year, month, day] = dateString.split("-").map(Number);
	return Date.UTC(year, month - 1, day);
}

function formatUtcDateOnly(date: Date): string {
	const year = date.getUTCFullYear().toString().padStart(4, "0");
	const month = (date.getUTCMonth() + 1).toString().padStart(2, "0");
	const day = date.getUTCDate().toString().padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function getDateOnlyDurationDays(startDate: string, endDate: string): number | null {
	const startMs = dateOnlyToUtcMs(startDate);
	const endMs = dateOnlyToUtcMs(endDate);

	if (startMs === null || endMs === null || endMs <= startMs) {
		return null;
	}

	return Math.round((endMs - startMs) / MS_PER_DAY);
}

function addDaysToDateOnly(dateString: string, days: number): string {
	const dateMs = dateOnlyToUtcMs(dateString);

	if (dateMs === null) {
		return dateString;
	}

	return formatUtcDateOnly(new Date(dateMs + days * MS_PER_DAY));
}

export class ICSSubscriptionService extends EventEmitter {
	private plugin: TaskNotesPlugin;
	private subscriptions: ICSSubscription[] = [];
	private cache: Map<string, ICSCache> = new Map();
	private refreshTimers: Map<string, number> = new Map();
	private fileWatchers: Map<string, () => void> = new Map(); // For local file change tracking
	private pendingRefreshes: Set<string> = new Set(); // Track in-progress refreshes to avoid duplicates
	private lastFetched: Map<string, string> = new Map(); // In-memory storage for last fetch timestamps (ISO strings)
	private lastError: Map<string, string> = new Map(); // In-memory storage for last error messages
	private destroyed = false;
	private readonly secretStore: ICSSecretStore;

	// Grace period after cache expiration to show stale data while refreshing (5 minutes)
	private readonly CACHE_GRACE_PERIOD = 5 * 60 * 1000;

	private translate(key: MessageDescriptor, variables?: InterpolationValues): string {
		return this.plugin.i18n.translate(key, variables);
	}

	/**
	 * Converts an ICAL.Time object to an ISO string with proper timezone handling.
	 *
	 * For timed events, uses toUnixTime() which correctly handles all timezones.
	 * For all-day events, preserves the date without time conversion.
	 *
	 * When ical.js can't resolve a TZID (no matching VTIMEZONE in the feed and
	 * no IANA tzdata in ical.js itself), it demotes the time to "floating",
	 * and `toUnixTime()` then misinterprets the wall clock as UTC. To recover,
	 * the caller can pass the raw TZID parameter from the source property; if
	 * it maps to a known IANA zone (directly or via the Windows TZID alias
	 * table), Intl.DateTimeFormat is used to compute the correct UTC instant.
	 * Timed values with no TZID are floating wall times, so they are resolved
	 * against the user's local runtime timezone before storing as UTC.
	 *
	 * This fixes issues with:
	 * - Outlook/Exchange feeds that reference Windows TZIDs without
	 *   inlining a VTIMEZONE block for every referenced zone.
	 * - Events with IANA TZIDs that have no accompanying VTIMEZONE.
	 * - Non-IANA timezones (e.g., TZID=Zurich without VTIMEZONE).
	 * - Floating timed events with no TZID.
	 * - All-day events (date-only output, no zone math).
	 */
	private icalTimeToISOString(icalTime: ICAL.Time, rawTzid?: string | null): string {
		// For all-day events, return date-only string (YYYY-MM-DD)
		// This preserves the calendar date semantics without timezone ambiguity
		// per iCalendar RFC 5545 specification for VALUE=DATE events
		if (icalTime.isDate) {
			const year = icalTime.year.toString().padStart(4, "0");
			const month = icalTime.month.toString().padStart(2, "0");
			const day = icalTime.day.toString().padStart(2, "0");
			return `${year}-${month}-${day}`;
		}

		// Fallback path: when ical.js fell back to floating but the source
		// property had a TZID that resolves to a known IANA zone, compute
		// the UTC instant from the wall clock using Intl tzdata.
		const zoneTzid = icalTime.zone?.tzid;
		if (zoneTzid === "floating" || zoneTzid === undefined) {
			const iana = resolveTzidToIANA(rawTzid);
			if (iana) {
				return wallTimeInZoneToUtcIso(icalTime, iana);
			}

			const hasExplicitTzid = typeof rawTzid === "string" && rawTzid.trim().length > 0;
			if (!hasExplicitTzid) {
				const localTimeZone = this.getTimeZoneForFloatingTime();
				if (localTimeZone) {
					return wallTimeInZoneToUtcIso(icalTime, localTimeZone);
				}
			}
		}

		// Normal path: ical.js has a registered timezone for this Time
		// (either from a VTIMEZONE in the feed or because the time is UTC),
		// so toUnixTime() gives the correct instant.
		const unixTime = icalTime.toUnixTime();
		return new Date(unixTime * 1000).toISOString();
	}

	private getTimeZoneForFloatingTime(): string | null {
		try {
			return resolveTzidToIANA(getVaultTimeZone());
		} catch {
			return null;
		}
	}

	/**
	 * Extract the raw TZID parameter from a property (e.g. DTSTART, DTEND).
	 * Returns null when the property is missing or has no TZID parameter
	 * (which means the value is either UTC, date-only, or a floating wall time).
	 */
	private rawTzidOf(vevent: ICAL.Component, propName: string): string | null {
		const prop = vevent.getFirstProperty(propName);
		if (!prop) return null;
		const tzid = prop.getParameter("tzid");
		return typeof tzid === "string" ? tzid : null;
	}

	private getRecurringInstanceEnd(
		instanceStart: string,
		startISO: string,
		endISO: string | undefined,
		isAllDay: boolean
	): string | undefined {
		if (!endISO) {
			return undefined;
		}

		if (isAllDay) {
			const durationDays = getDateOnlyDurationDays(startISO, endISO);
			return durationDays === null ? endISO : addDaysToDateOnly(instanceStart, durationDays);
		}

		const durationMs = new Date(endISO).getTime() - new Date(startISO).getTime();
		return new Date(new Date(instanceStart).getTime() + durationMs).toISOString();
	}

	constructor(plugin: TaskNotesPlugin, secretStore?: ICSSecretStore) {
		super();
		this.plugin = plugin;
		this.secretStore = secretStore ?? new ICSSecretStore(plugin.app?.secretStorage);
	}

	isPasswordStorageAvailable(): boolean {
		return this.secretStore.isAvailable();
	}

	hasPassword(id: string): boolean {
		return this.secretStore.getPassword(id) !== null;
	}

	/**
	 * Saves a subscription's password in SecretStorage. Throws
	 * ICSSecretStorageUnavailableError rather than falling back to data.json.
	 */
	async setPassword(id: string, password: string): Promise<void> {
		if (!this.subscriptions.some((sub) => sub.id === id)) {
			throw new Error("Subscription not found");
		}
		this.secretStore.setPassword(id, password);
		this.cache.delete(id);
		await this.fetchSubscription(id);
	}

	private clearPasswordSafely(id: string): void {
		try {
			this.secretStore.clearPassword(id);
		} catch (error) {
			tasknotesLogger.warn("Failed to clear ICS subscription password", {
				category: "configuration",
				operation: "clear-ics-subscription-password",
				error: error,
			});
		}
	}

	async initialize(): Promise<void> {
		this.destroyed = false;
		// Load subscriptions from plugin data
		await this.loadSubscriptions();

		// Start refresh timers and file watchers for enabled subscriptions
		// Also immediately fetch subscriptions that don't have valid cache
		const fetchPromises: Promise<void>[] = [];
		this.subscriptions.forEach((subscription) => {
			if (subscription.enabled) {
				if (subscription.type === "remote") {
					this.startRefreshTimer(subscription);
				} else if (subscription.type === "local") {
					this.startFileWatcher(subscription);
				}

				// Immediately fetch if no cache or cache is expired
				const cache = this.cache.get(subscription.id);
				if (!cache || new Date(cache.expires) <= new Date()) {
					fetchPromises.push(this.fetchSubscription(subscription.id));
				}
			}
		});

		// Wait for initial fetches to complete
		await Promise.allSettled(fetchPromises);

		// Emit initial data load
		this.emit("data-changed");
	}

	private async loadSubscriptions(): Promise<void> {
		try {
			const data = (await this.plugin.loadData()) as {
				icsSubscriptions?: ICSSubscription[];
			} | null;
			this.subscriptions = data?.icsSubscriptions || [];
		} catch (error) {
			tasknotesLogger.error("Failed to load ICS subscriptions:", {
				category: "provider",
				operation: "load-ics-subscriptions",
				error: error,
			});
			this.subscriptions = [];
		}
	}

	private async saveSubscriptions(): Promise<void> {
		try {
			await withPluginDataWriteLock(this.plugin, async () => {
				const data = await this.plugin.loadPluginDataForSafeWrite("save-ics-subscriptions");
				if (!data) return;
				data.icsSubscriptions = this.subscriptions;
				await this.plugin.saveData(data);
			});
		} catch (error) {
			tasknotesLogger.error("Failed to save ICS subscriptions:", {
				category: "provider",
				operation: "save-ics-subscriptions",
				error: error,
			});
			throw error;
		}
	}

	getSubscriptions(): ICSSubscription[] {
		return [...this.subscriptions];
	}

	getLastFetched(id: string): string | undefined {
		return this.lastFetched.get(id);
	}

	getLastError(id: string): string | undefined {
		return this.lastError.get(id);
	}

	async addSubscription(subscription: Omit<ICSSubscription, "id">): Promise<ICSSubscription> {
		const newSubscription: ICSSubscription = {
			...subscription,
			filePath:
				subscription.type === "local" && subscription.filePath
					? this.normalizeLocalICSFilePathIfPossible(subscription.filePath)
					: subscription.filePath,
			id: this.generateId(),
		};

		this.subscriptions.push(newSubscription);
		await this.saveSubscriptions();

		if (newSubscription.enabled) {
			if (newSubscription.type === "remote") {
				this.startRefreshTimer(newSubscription);
				// Immediately fetch the subscription
				await this.fetchSubscription(newSubscription.id);
			} else if (newSubscription.type === "local") {
				this.startFileWatcher(newSubscription);
				// Immediately read the local file
				await this.fetchSubscription(newSubscription.id);
			}
		}

		this.emit("data-changed");
		return newSubscription;
	}

	async updateSubscription(id: string, updates: Partial<ICSSubscription>): Promise<void> {
		const index = this.subscriptions.findIndex((sub) => sub.id === id);
		if (index === -1) {
			throw new Error("Subscription not found");
		}

		const oldSubscription = this.subscriptions[index];
		const normalizedUpdates: Partial<ICSSubscription> = { ...updates };
		if (typeof updates.filePath === "string") {
			normalizedUpdates.filePath = this.normalizeLocalICSFilePathIfPossible(updates.filePath);
		}

		const updatedSubscription = { ...oldSubscription, ...normalizedUpdates };
		this.subscriptions[index] = updatedSubscription;

		await this.saveSubscriptions();

		if (updates.authType === "none" && oldSubscription.authType === "basic") {
			this.clearPasswordSafely(id);
		}

		// Update refresh timer or file watcher
		this.stopRefreshTimer(id);
		this.stopFileWatcher(id);
		if (updatedSubscription.enabled) {
			if (updatedSubscription.type === "remote") {
				this.startRefreshTimer(updatedSubscription);
			} else if (updatedSubscription.type === "local") {
				this.startFileWatcher(updatedSubscription);
			}
		}

		// Clear cache if URL or file path changed
		if (
			(updates.url && updates.url !== oldSubscription.url) ||
			(updates.filePath && updates.filePath !== oldSubscription.filePath) ||
			(updates.authType !== undefined && updates.authType !== oldSubscription.authType) ||
			(updates.username !== undefined && updates.username !== oldSubscription.username)
		) {
			this.cache.delete(id);
		}

		this.emit("data-changed");
	}

	async removeSubscription(id: string): Promise<void> {
		const index = this.subscriptions.findIndex((sub) => sub.id === id);
		if (index === -1) {
			throw new Error("Subscription not found");
		}

		this.subscriptions.splice(index, 1);
		await this.saveSubscriptions();

		// Clean up
		this.stopRefreshTimer(id);
		this.stopFileWatcher(id);
		this.cache.delete(id);
		this.lastFetched.delete(id);
		this.lastError.delete(id);
		this.clearPasswordSafely(id);

		this.emit("data-changed");
	}

	async fetchSubscription(id: string): Promise<void> {
		const subscription = this.subscriptions.find((sub) => sub.id === id);
		if (!subscription || !subscription.enabled) {
			return;
		}

		try {
			let icsData: string;

			if (subscription.type === "remote") {
				if (!subscription.url) {
					throw new Error("Remote subscription missing URL");
				}

				const headers = buildICSRequestHeaders(
					subscription,
					subscription.authType === "basic"
						? this.secretStore.getPassword(subscription.id)
						: null
				);
				const response = await requestUrl({
					url: subscription.url,
					method: "GET",
					headers,
				});

				icsData = response.text;
			} else if (subscription.type === "local") {
				if (!subscription.filePath) {
					throw new Error("Local subscription missing file path");
				}

				const normalizedFilePath = this.normalizeLocalICSFilePath(subscription.filePath);
				icsData = await this.readLocalICSFile(normalizedFilePath);
				if (subscription.filePath !== normalizedFilePath) {
					subscription.filePath = normalizedFilePath;
					await this.saveSubscriptions();
				}
			} else {
				throw new Error("Unknown subscription type");
			}

			const events = this.parseICS(icsData, subscription.id);

			// Update cache
			const cache: ICSCache = {
				subscriptionId: id,
				events,
				lastUpdated: new Date().toISOString(),
				expires: new Date(
					Date.now() + subscription.refreshInterval * 60 * 1000
				).toISOString(),
			};
			this.cache.set(id, cache);

			// Update in-memory metadata
			this.lastFetched.set(id, new Date().toISOString());
			this.lastError.delete(id);

			this.emit("data-changed");
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);

			// Update in-memory error
			this.lastError.set(id, errorMessage);

			// Show user notification for errors with more helpful message
			const status = getRequestErrorStatus(error);
			if (subscription.type === "remote") {
				if (error instanceof ICSInsecureAuthError) {
					publishUserNotice(this.plugin.emitter,
						this.translate(msg({ message: "Calendar \"{name}\" uses a username and password, so its URL must start with https://. The credentials were not sent.", context: "services.icsSubscription.notices.authRequiresHttps" }), {
							name: subscription.name,
						})
					);
				} else if (error instanceof ICSMissingPasswordError) {
					publishUserNotice(this.plugin.emitter,
						this.translate(msg({ message: "Calendar \"{name}\" needs a password. Enter it in the calendar subscription settings.", context: "services.icsSubscription.notices.authPasswordMissing" }), {
							name: subscription.name,
						})
					);
				} else if (subscription.authType === "basic" && (status === 401 || status === 403)) {
					publishUserNotice(this.plugin.emitter,
						this.translate(msg({ message: "Authentication failed for calendar \"{name}\". Check the username and password.", context: "services.icsSubscription.notices.authenticationFailed" }), {
							name: subscription.name,
						})
					);
				} else if (errorMessage.includes("404")) {
					publishUserNotice(this.plugin.emitter,
						this.translate(msg({ message: "Calendar \"{name}\" not found (404). Please check the ICS URL is correct and the calendar is publicly accessible.", context: "services.icsSubscription.notices.calendarNotFound" }), {
							name: subscription.name,
						})
					);
				} else if (
					errorMessage.includes("500") ||
					errorMessage.includes("OwaBasicUnsupportedException")
				) {
					publishUserNotice(this.plugin.emitter,
						this.translate(msg({ message: "Calendar \"{name}\" access denied (500). This may be due to Microsoft Outlook server restrictions. Try regenerating the ICS URL from your calendar settings.", context: "services.icsSubscription.notices.calendarAccessDenied" }), {
							name: subscription.name,
						})
					);
				} else {
					publishUserNotice(this.plugin.emitter,
						this.translate(msg({ message: "Failed to fetch remote calendar \"{name}\": {error}", context: "services.icsSubscription.notices.fetchRemoteFailed" }), {
							name: subscription.name,
							error: displayError(errorMessage),
						})
					);
				}
			} else {
				publishUserNotice(this.plugin.emitter,
					this.translate(msg({ message: "Failed to read local calendar \"{name}\": {error}", context: "services.icsSubscription.notices.readLocalFailed" }), {
						name: subscription.name,
						error: displayError(errorMessage),
					})
				);
			}
		}
	}

	private parseICS(icsData: string, subscriptionId: string): ICSEvent[] {
		try {
			const jcalData = ICAL.parse(icsData);
			const comp = new ICAL.Component(jcalData);

			// Register VTIMEZONE components before processing events.
			registerCalendarVTimezones(comp);

			const ownerEmail = getICSCalendarOwnerEmail(comp);
			const vevents = comp.getAllSubcomponents("vevent");
			const events: ICSEvent[] = [];

			// Maps to track recurring event exceptions
			const modifiedInstances = new Map<string, Map<string, ICAL.Event>>(); // uid -> Map of recurrence-id to Event
			const seriesUids = new Set<string>(); // uids with a VEVENT that is not an exception

			// Index exceptions by UID once. Pass an empty list in both passes so
			// ical.js skips scanning all sibling VEVENTs for every event.
			vevents.forEach((vevent: ICAL.Component) => {
				const event = new ICAL.Event(vevent, { exceptions: [] });
				const uid = event.uid;

				if (!uid) return;

				// Check if this is a modified instance (has RECURRENCE-ID)
				const recurrenceId = vevent.getFirstPropertyValue("recurrence-id");
				if (recurrenceId instanceof ICAL.Time) {
					if (!modifiedInstances.has(uid)) {
						modifiedInstances.set(uid, new Map());
					}
					// Use the same ICAL.Time representation as iterator occurrences,
					// not JSON serialization of the time's internal fields.
					const recurrenceIdStr = recurrenceId.toString();
					modifiedInstances.get(uid)!.set(recurrenceIdStr, event);
				} else {
					seriesUids.add(uid);
				}
			});

			// Second pass: process events
			vevents.forEach((vevent: ICAL.Component) => {
				try {
					const event = new ICAL.Event(vevent, { exceptions: [] });

					// Skip if this is a modified instance (will be handled as part of the recurring series).
					// Free/busy feeds and invitations to one occurrence contain instances
					// without their series. Those are kept as events of their own.
					const recurrenceId = vevent.getFirstPropertyValue("recurrence-id");
					if (recurrenceId && seriesUids.has(event.uid)) {
						return;
					}

					// Skip cancelled events (STATUS:CANCELLED)
					const status = vevent.getFirstPropertyValue("status");
					if (typeof status === "string" && status.toUpperCase() === "CANCELLED") {
						return;
					}

					// Another guest declining is not evidence that the owner declined.
					// Keep events visible when the feed does not identify the owner.
					const ownerDeclined = getICSOwnerDeclined(vevent, ownerEmail) ?? false;
					if (ownerDeclined && !event.isRecurring()) {
						return;
					}

					// Extract basic properties
					const summary = event.summary || uiData("Untitled Event", "Persisted/cache provider fallback title; preserve English data seed");
					const description = event.description || undefined;
					const location = event.location || undefined;

					// Handle start and end times
					const startDate = event.startDate;
					const endDate = event.endDate;

					if (!startDate) {
						return; // Skip events without start date
					}

					// Capture the raw TZID parameters so icalTimeToISOString can
					// fall back to Intl-based resolution for floating times whose
					// TZID was a Windows (Outlook) zone name or any other IANA
					// name not present in the calendar's VTIMEZONE blocks.
					const startTzidRaw = this.rawTzidOf(vevent, "dtstart");
					const endTzidRaw = this.rawTzidOf(vevent, "dtend");

					const isAllDay = startDate.isDate;
					const startISO = this.icalTimeToISOString(startDate, startTzidRaw);
					const endISO = endDate
						? this.icalTimeToISOString(endDate, endTzidRaw ?? startTzidRaw)
						: undefined;

					// Generate unique ID
					const uid = event.uid || `${subscriptionId}-${events.length}`;
					const eventId = `${subscriptionId}-${uid}`;

					const icsEvent: ICSEvent = {
						id: eventId,
						subscriptionId: subscriptionId,
						title: summary,
						description: description,
						start: startISO,
						end: endISO,
						allDay: isAllDay,
						location: location,
						url: event.url || undefined,
					};
					if (recurrenceId instanceof ICAL.Time) {
						icsEvent.id = `${eventId}-${recurrenceId.toString()}`;
						icsEvent.recurringEventId = eventId;
					}

					// Handle recurring events
					if (event.isRecurring()) {
						// Parse EXDATE (exception dates) - dates to exclude from the recurrence
						const exdates = new Set<string>();
						const exdateProp = vevent.getAllProperties("exdate");
						exdateProp.forEach((prop) => {
							const exdateValue = prop.getFirstValue();
							if (exdateValue) {
								// Handle both single dates and arrays of dates
								const dates = Array.isArray(exdateValue)
									? exdateValue
									: [exdateValue];
								dates.forEach((date) => {
									if (date && typeof date.toString === "function") {
										exdates.add(date.toString());
									}
								});
							}
						});

						// Get modified instances for this UID
						const modifiedForThisEvent = modifiedInstances.get(uid) || new Map();

						// Retain only the display window. Plain fixed-step rules can be
						// advanced without traversing years of discarded history.
						const minDate = new Date(Date.now() - ICS_RECURRENCE_LOOKBACK_MS);
						const iterator = modifiedForThisEvent.size > 0
							? event.iterator(startDate)
							: this.createWindowedIterator(event, vevent, startDate, minDate);
						const maxDate = new ICAL.Time();
						maxDate.fromJSDate(
							new Date(Date.now() + ICS_RECURRENCE_EXPANSION_WINDOW_MS)
						); // One year from now

						let occurrence;
						let occurrenceCount = 0;
						let visibleInstanceCount = 0;

						while (
							(occurrence = iterator.next()) &&
							occurrenceCount < MAX_RECURRING_ICS_ITERATIONS &&
							visibleInstanceCount < MAX_RECURRING_ICS_VISIBLE_INSTANCES
						) {
							occurrenceCount++;

							if (occurrence.compare(maxDate) > 0) {
								break;
							}

							const occurrenceStr = occurrence.toString();

							// Skip if this date is in EXDATE
							if (exdates.has(occurrenceStr)) {
								continue;
							}

							const modifiedStartInWindow = modifiedForThisEvent.get(occurrenceStr)?.startDate;
							const effectiveStart = modifiedStartInWindow || occurrence;
							const effectiveDate = new Date(this.icalTimeToISOString(effectiveStart, startTzidRaw));
							if (effectiveDate < minDate || effectiveDate.getTime() > Date.now() + ICS_RECURRENCE_EXPANSION_WINDOW_MS) continue;

							const instanceId = `${eventId}-${occurrenceStr}`;

							// Check if this instance has been modified
							const modifiedEvent = modifiedForThisEvent.get(occurrenceStr);
							if (modifiedEvent) {
								const modifiedStatus = modifiedEvent.component.getFirstPropertyValue("status");
								if (typeof modifiedStatus === "string" && modifiedStatus.toUpperCase() === "CANCELLED") {
									continue;
								}
								if (getICSOwnerDeclined(modifiedEvent.component, ownerEmail) ?? ownerDeclined) {
									continue;
								}
								// Use the modified event instead
								const modifiedStart = modifiedEvent.startDate;
								const modifiedEnd = modifiedEvent.endDate;
								const modifiedVevent: ICAL.Component | undefined =
									(modifiedEvent as { component?: ICAL.Component }).component;
								const modStartTzidRaw = modifiedVevent
									? this.rawTzidOf(modifiedVevent, "dtstart")
									: null;
								const modEndTzidRaw = modifiedVevent
									? this.rawTzidOf(modifiedVevent, "dtend")
									: null;

								if (modifiedStart) {
									events.push({
										id: instanceId,
										subscriptionId: subscriptionId,
										title: modifiedEvent.summary || summary,
										description: modifiedEvent.description || description,
										start: this.icalTimeToISOString(
											modifiedStart,
											modStartTzidRaw
										),
										end: modifiedEnd
											? this.icalTimeToISOString(
													modifiedEnd,
													modEndTzidRaw ?? modStartTzidRaw
												)
											: undefined,
										allDay: modifiedStart.isDate,
										location: modifiedEvent.location || location,
										url: modifiedEvent.url || icsEvent.url,
										recurringEventId: eventId,
									});
									visibleInstanceCount++;
								}
							} else {
								if (ownerDeclined) continue;
								// Use the original recurring event instance.
								// The iterator emits ICAL.Time values that share the
								// startDate's TZID, so pass startTzidRaw for fallback.
								const instanceStart = this.icalTimeToISOString(
									occurrence,
									startTzidRaw
								);
								// Derive duration from the already-resolved ISO
								// strings so the fallback path stays consistent
								// across the start and end of an instance.
								const instanceEnd = this.getRecurringInstanceEnd(
									instanceStart,
									startISO,
									endISO,
									isAllDay
								);

								events.push({
									...icsEvent,
									id: instanceId,
									start: instanceStart,
									end: instanceEnd,
									recurringEventId: eventId,
								});
								visibleInstanceCount++;
							}
						}
					} else {
						events.push(icsEvent);
					}
				} catch (eventError) {
					tasknotesLogger.warn("Failed to parse individual event:", {
						category: "provider",
						operation: "parse-individual-event",
						error: eventError,
					});
				}
			});

			return events;
		} catch (error) {
			tasknotesLogger.error("Failed to parse ICS data:", {
				category: "provider",
				operation: "parse-ics-data",
				error: error,
			});
			throw new Error("Invalid ICS format");
		}
	}

	private createWindowedIterator(
		event: ICAL.Event, component: ICAL.Component, start: ICAL.Time, minimum: Date
	): ICAL.EventIterator {
		const rules = component.getAllProperties("rrule");
		const rule = component.getFirstPropertyValue("rrule") as {
			freq: string; interval: number; count?: number; parts: Record<string, unknown>;
		} | null;
		const stepDays = rule?.freq === "DAILY" ? 1 : rule?.freq === "WEEKLY" ? 7 : 0;
		// Changing DTSTART for BY* rules can change their phase/defaults. Leave
		// those to ical.js, as well as RDATE and detached override series.
		if (!rule || rules.length !== 1 || !stepDays || Object.keys(rule.parts).length > 0 ||
			component.getAllProperties("rdate").length > 0 ||
			component.getAllProperties("exrule").length > 0) return event.iterator(start);
		const startWall = Date.UTC(start.year, start.month - 1, start.day);
		const minWall = Date.UTC(minimum.getUTCFullYear(), minimum.getUTCMonth(), minimum.getUTCDate());
		const step = stepDays * (rule.interval || 1) * 86400000;
		// Keep one preceding occurrence to accommodate timezone offsets.
		const skipped = Math.max(0, Math.floor((minWall - startWall) / step) - 1);
		if (!skipped) return event.iterator(start);
		if (rule.count && skipped >= rule.count) return { next: () => null };
		const copy = new ICAL.Component(JSON.parse(JSON.stringify(component.toJSON())));
		const advanced = new ICAL.Time();
		const date = new Date(startWall + skipped * step);
		advanced.fromJSDate(date);
		advanced.year = date.getUTCFullYear();
		advanced.month = date.getUTCMonth() + 1;
		advanced.day = date.getUTCDate();
		advanced.hour = start.hour;
		advanced.minute = start.minute;
		advanced.second = start.second;
		advanced.isDate = start.isDate;
		advanced.zone = start.zone;
		copy.updatePropertyWithValue("dtstart", advanced);
		const copiedRule = copy.getFirstPropertyValue("rrule") as typeof rule;
		if (copiedRule.count) copiedRule.count -= skipped;
		return new ICAL.Event(copy).iterator(advanced);
	}

	getAllEvents(): ICSEvent[] {
		const allEvents: ICSEvent[] = [];
		const now = new Date();

		// Check all enabled subscriptions, not just those with cache
		this.subscriptions.forEach((subscription) => {
			if (!subscription.enabled) {
				return;
			}

			const cache = this.cache.get(subscription.id);

			if (!cache) {
				// No cache exists - trigger immediate fetch
				if (!this.pendingRefreshes.has(subscription.id)) {
					this.pendingRefreshes.add(subscription.id);
					void this.fetchSubscription(subscription.id).finally(() =>
						this.pendingRefreshes.delete(subscription.id)
					);
				}
				return;
			}

			const expiryDate = new Date(cache.expires);
			const gracePeriodEnd = new Date(expiryDate.getTime() + this.CACHE_GRACE_PERIOD);

			// Return events if within grace period
			if (now < gracePeriodEnd) {
				allEvents.push(...this.filterEvents(cache.events, subscription.filter));

				// Trigger refresh if cache expired but within grace period
				const isStale = now > expiryDate;
				if (isStale && !this.pendingRefreshes.has(subscription.id)) {
					this.pendingRefreshes.add(subscription.id);
					void this.fetchSubscription(subscription.id).finally(() =>
						this.pendingRefreshes.delete(subscription.id)
					);
				}
			} else {
				// Cache is expired beyond grace period - trigger fetch
				if (!this.pendingRefreshes.has(subscription.id)) {
					this.pendingRefreshes.add(subscription.id);
					void this.fetchSubscription(subscription.id).finally(() =>
						this.pendingRefreshes.delete(subscription.id)
					);
				}
			}
		});

		return allEvents;
	}

	getEventsForSubscription(subscriptionId: string): ICSEvent[] {
		const cache = this.cache.get(subscriptionId);
		if (!cache) {
			// No cache exists - trigger immediate fetch for enabled subscriptions
			const subscription = this.subscriptions.find((sub) => sub.id === subscriptionId);
			if (
				subscription &&
				subscription.enabled &&
				!this.pendingRefreshes.has(subscriptionId)
			) {
				this.pendingRefreshes.add(subscriptionId);
				void this.fetchSubscription(subscriptionId).finally(() =>
					this.pendingRefreshes.delete(subscriptionId)
				);
			}
			return [];
		}

		const now = new Date();
		const expiryDate = new Date(cache.expires);
		const gracePeriodEnd = new Date(expiryDate.getTime() + this.CACHE_GRACE_PERIOD);

		// Return events if within grace period
		if (now >= gracePeriodEnd) {
			// Cache expired beyond grace period - trigger fetch
			if (!this.pendingRefreshes.has(subscriptionId)) {
				this.pendingRefreshes.add(subscriptionId);
				void this.fetchSubscription(subscriptionId).finally(() =>
					this.pendingRefreshes.delete(subscriptionId)
				);
			}
			return [];
		}

		// Trigger refresh if cache expired but within grace period
		const isStale = now > expiryDate;
		if (isStale && !this.pendingRefreshes.has(subscriptionId)) {
			this.pendingRefreshes.add(subscriptionId);
			void this.fetchSubscription(subscriptionId).finally(() =>
				this.pendingRefreshes.delete(subscriptionId)
			);
		}

		const subscription = this.subscriptions.find((sub) => sub.id === subscriptionId);
		return this.filterEvents(cache.events, subscription?.filter);
	}

	private filterEvents(events: ICSEvent[], filter = ""): ICSEvent[] {
		// Filter normalized occurrences, not source VEVENTs: exceptions can have
		// their own titles, and the complete cache must survive edits/clearing.
		const titleContains = filter.trim().toLowerCase();
		return events.filter((event) => event.title.toLowerCase().includes(titleContains));
	}

	async refreshAllSubscriptions(): Promise<void> {
		const enabledSubscriptions = this.subscriptions.filter((sub) => sub.enabled);

		for (const subscription of enabledSubscriptions) {
			await this.fetchSubscription(subscription.id);
		}
	}

	private getVaultBasePath(): string | undefined {
		const adapter = this.plugin.app.vault.adapter as unknown as VaultAdapterWithBasePath;
		if (typeof adapter?.getBasePath !== "function") {
			return undefined;
		}

		try {
			const basePath = adapter.getBasePath();
			return typeof basePath === "string" && basePath.trim() ? basePath : undefined;
		} catch (error) {
			tasknotesLogger.warn("Failed to resolve vault base path for local ICS file:", {
				category: "provider",
				operation: "resolve-vault-base-path-local-ics-file",
				error: error,
			});
			return undefined;
		}
	}

	private normalizePathSeparators(filePath: string): string {
		return filePath
			.trim()
			.replace(/\\/g, "/")
			.replace(/^\.\/+/u, "");
	}

	private isAbsoluteFilePath(filePath: string): boolean {
		return filePath.startsWith("/") || /^[A-Za-z]:\//u.test(filePath);
	}

	private normalizeLocalICSFilePath(filePath: string): string {
		const normalizedPath = this.normalizePathSeparators(filePath);
		if (!this.isAbsoluteFilePath(normalizedPath)) {
			return normalizedPath;
		}

		const basePath = this.getVaultBasePath();
		if (basePath) {
			const normalizedBasePath = this.normalizePathSeparators(basePath).replace(/\/+$/u, "");
			if (normalizedPath.startsWith(`${normalizedBasePath}/`)) {
				return normalizedPath.slice(normalizedBasePath.length + 1);
			}
		}

		throw new Error(
			'Local ICS files must be inside the current Obsidian vault. Move the file into the vault or use a vault-relative path such as "Calendar.ics".'
		);
	}

	private normalizeLocalICSFilePathIfPossible(filePath: string): string {
		try {
			return this.normalizeLocalICSFilePath(filePath);
		} catch {
			return this.normalizePathSeparators(filePath);
		}
	}

	private async readLocalICSFile(filePath: string): Promise<string> {
		try {
			const normalizedFilePath = this.normalizeLocalICSFilePath(filePath);
			const file = this.plugin.app.vault.getAbstractFileByPath(normalizedFilePath);
			if (!file || !(file instanceof TFile)) {
				throw new Error(`File not found: ${normalizedFilePath}`);
			}

			if (file.extension !== "ics") {
				throw new Error(`File is not an ICS file: ${normalizedFilePath}`);
			}

			return await this.plugin.app.vault.cachedRead(file);
		} catch (error) {
			throw new Error(
				`Failed to read local ICS file "${filePath}": ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}

	private startFileWatcher(subscription: ICSSubscription): void {
		if (!subscription.filePath) {
			return;
		}

		this.stopFileWatcher(subscription.id);
		const watchedPath = this.normalizeLocalICSFilePathIfPossible(subscription.filePath);

		// Register file watcher with Obsidian's vault
		const watcherCallback = (file: TFile, oldPath?: string) => {
			if (file.path === watchedPath || oldPath === watchedPath) {
				// Debounce file changes to avoid excessive updates
				window.setTimeout(() => {
					void this.fetchSubscription(subscription.id);
				}, 1000);
			}
		};

		// Register event handlers for file modifications
		const modifyRef = this.plugin.app.vault.on("modify", watcherCallback);
		const renameRef = this.plugin.app.vault.on("rename", watcherCallback);
		const deleteRef = this.plugin.app.vault.on("delete", (file) => {
			if (file.path === watchedPath) {
				this.lastError.set(subscription.id, "Local ICS file was deleted");
			}
		});

		// Store cleanup function
		this.fileWatchers.set(subscription.id, () => {
			this.plugin.app.vault.offref(modifyRef);
			this.plugin.app.vault.offref(renameRef);
			this.plugin.app.vault.offref(deleteRef);
		});

		// Set up periodic refresh for local files (less frequent than remote)
		this.startFileRefreshTimer(subscription);
	}

	private stopFileWatcher(id: string): void {
		const cleanup = this.fileWatchers.get(id);
		if (cleanup) {
			cleanup();
			this.fileWatchers.delete(id);
		}
	}

	async refreshSubscription(id: string): Promise<void> {
		await this.fetchSubscription(id);
	}

	private startRefreshTimer(subscription: ICSSubscription): void {
		this.stopRefreshTimer(subscription.id);
		this.startRemoteRefreshTimer(subscription);
	}

	private startFileRefreshTimer(subscription: ICSSubscription): void {
		const intervalMs = subscription.refreshInterval * 60 * 1000; // Convert minutes to milliseconds
		const timer = window.setTimeout(() => {
			this.refreshTimers.delete(subscription.id);
			void this.fetchSubscription(subscription.id).finally(() => {
				if (this.shouldContinueRefresh(subscription.id)) {
					this.startFileRefreshTimer(subscription);
				}
			});
		}, intervalMs);

		this.refreshTimers.set(subscription.id, timer);
	}

	private startRemoteRefreshTimer(subscription: ICSSubscription): void {
		const intervalMs = subscription.refreshInterval * 60 * 1000;
		const timer = window.setTimeout(() => {
			this.refreshTimers.delete(subscription.id);
			void this.fetchSubscription(subscription.id).finally(() => {
				if (this.shouldContinueRefresh(subscription.id)) {
					this.startRemoteRefreshTimer(subscription);
				}
			});
		}, intervalMs);

		this.refreshTimers.set(subscription.id, timer);
	}

	private shouldContinueRefresh(id: string): boolean {
		return !this.destroyed && this.subscriptions.some((item) => item.id === id && item.enabled);
	}

	private stopRefreshTimer(id: string): void {
		const timer = this.refreshTimers.get(id);
		if (timer) {
			window.clearTimeout(timer);
			this.refreshTimers.delete(id);
		}
	}

	private generateId(): string {
		return "ics_" + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
	}

	destroy(): void {
		this.destroyed = true;
		// Clear all timers
		this.refreshTimers.forEach((timer) => window.clearTimeout(timer));
		this.refreshTimers.clear();

		// Clear all file watchers
		this.fileWatchers.forEach((cleanup) => cleanup());
		this.fileWatchers.clear();

		// Clear cache
		this.cache.clear();

		// Clear pending refreshes
		this.pendingRefreshes.clear();

		// Clear event listeners
		this.removeAllListeners();
	}

	// Helper method to suggest local ICS files
	getLocalICSFiles(): TFile[] {
		return this.plugin.app.vault
			.getFiles()
			.filter((file) => file.extension === "ics")
			.sort((a, b) => a.path.localeCompare(b.path));
	}
}

/* eslint-enable @typescript-eslint/no-non-null-assertion -- Re-enable after the subscription service implementation. */

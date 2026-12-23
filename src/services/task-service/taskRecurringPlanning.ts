import {
	addDTSTARTToRecurrenceRule,
	generateRecurringInstances,
	getNextUncompletedOccurrence,
	hasRecurringSeriesEnded,
	updateDTSTARTInRecurrenceRule,
	updateToNextScheduledOccurrence,
} from "../../core/recurrence";
import type { TaskInfo } from "../../types";
import {
	createUTCDateFromLocalCalendarDate,
	formatDateForStorage,
	getDatePart,
	getTodayLocal,
	getTodayString,
	parseDateToUTC,
} from "../../utils/dateUtils";
import {
	applyGoogleCalendarRecurringExceptionCleanup,
	resolveGoogleCalendarRecurringExceptionAfterCurrentInstanceAction,
} from "./googleCalendarRecurringExceptions";
import {
	getRecurringMoveOriginalDate,
	resolveRecurringMoveAfterAction,
	resolveRecurringMoveDate,
} from "./recurringMoveIdentity";

/** Statuses a bounded series moves to when it ends, and back to when it reopens. */
export interface RecurringSeriesEndStatuses {
	completedStatus: string;
	reopenedStatus: string;
	isCompletedStatus: (status: string | undefined) => boolean;
}

export interface BuildRecurringTaskCompletePlanInput {
	freshTask: TaskInfo;
	targetDate: Date;
	currentTimestamp: string;
	maintainDueDateOffsetInRecurring: boolean;
	statusAfterOccurrence?: string;
	seriesEndStatuses?: RecurringSeriesEndStatuses;
}

export interface BuildRecurringTaskSkippedPlanInput {
	freshTask: TaskInfo;
	targetDate: Date;
	currentTimestamp: string;
	maintainDueDateOffsetInRecurring: boolean;
	statusAfterOccurrence?: string;
	seriesEndStatuses?: RecurringSeriesEndStatuses;
}

export interface RecurringTaskCompletePlan {
	updatedTask: TaskInfo;
	targetDate: Date;
	dateStr: string;
	newComplete: boolean;
	dateModified: string;
	originalRecurrence: unknown;
	originalStatus: unknown;
}

export interface RecurringTaskSkippedPlan {
	updatedTask: TaskInfo;
	targetDate: Date;
	dateStr: string;
	newSkipped: boolean;
	dateModified: string;
	originalStatus: unknown;
}

export interface ApplyRecurringTaskCompleteFrontmatterInput {
	frontmatter: Record<string, unknown>;
	completeInstancesField: string;
	skippedInstancesField: string;
	dateModifiedField: string;
	scheduledField: string;
	dueField: string;
	recurrenceField: string;
	recurrenceOriginalDateField?: string;
	statusField?: string;
	googleCalendarExceptionOriginalScheduledField: string;
	googleCalendarMovedOriginalDatesField: string;
	plan: RecurringTaskCompletePlan;
}

export interface ApplyRecurringTaskSkippedFrontmatterInput {
	frontmatter: Record<string, unknown>;
	skippedField: string;
	completeField: string;
	dateModifiedField: string;
	scheduledField: string;
	dueField: string;
	recurrenceOriginalDateField?: string;
	statusField?: string;
	googleCalendarExceptionOriginalScheduledField: string;
	googleCalendarMovedOriginalDatesField: string;
	plan: RecurringTaskSkippedPlan;
}

/**
 * A series has one status, which describes its current occurrence. Once the
 * series advances, a status set for that occurrence must not carry over.
 */
function applyStatusAfterOccurrence(
	updatedTask: TaskInfo,
	freshTask: TaskInfo,
	statusAfterOccurrence: string | undefined
): void {
	if (statusAfterOccurrence && updatedTask.scheduled !== freshTask.scheduled) {
		updatedTask.status = statusAfterOccurrence;
	}
}

/**
 * Completing or skipping the last open occurrence of a COUNT or UNTIL series
 * finishes the task, so it takes a completed status (and with it the status's
 * auto-archive). Reopening an occurrence of an ended series reopens the task.
 */
export function applySeriesEndStatus(
	updatedTask: TaskInfo,
	freshTask: TaskInfo,
	statuses: RecurringSeriesEndStatuses | undefined
): void {
	if (!statuses) return;
	const wasEnded = hasRecurringSeriesEnded(freshTask);
	const isEnded = hasRecurringSeriesEnded(updatedTask);
	if (isEnded && !wasEnded && !statuses.isCompletedStatus(updatedTask.status)) {
		updatedTask.status = statuses.completedStatus;
	} else if (wasEnded && !isEnded && statuses.isCompletedStatus(updatedTask.status)) {
		updatedTask.status = statuses.reopenedStatus;
	}
}

function getStringArray(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === "string")
		: [];
}

function getRecurrenceSearchDays(recurrence: string): number {
	const intervalMatch = recurrence.match(/(?:^|;)INTERVAL=(\d+)(?:;|$)/);
	const interval = intervalMatch ? Number.parseInt(intervalMatch[1], 10) : 1;

	if (recurrence.includes("FREQ=DAILY")) return Math.max(30, interval * 2);
	if (recurrence.includes("FREQ=WEEKLY")) return Math.max(90, interval * 7 * 2);
	if (recurrence.includes("FREQ=MONTHLY")) return Math.max(400, interval * 31 * 2);
	if (recurrence.includes("FREQ=YEARLY")) return Math.max(800, interval * 366 * 2);
	return 365;
}

function findOwningRecurrenceDate(task: TaskInfo, targetDate: Date): Date | null {
	if (!task.recurrence) return null;

	// If targetDate is itself a recurrence occurrence, return it as-is.
	// This keeps toggle-off (un-complete) working correctly when an explicit
	// recurrence date is passed.
	const exactOccurrences = generateRecurringInstances(task, targetDate, targetDate);
	const targetDateStr = formatDateForStorage(targetDate);
	if (exactOccurrences.some((occ) => formatDateForStorage(occ) === targetDateStr)) {
		return targetDate;
	}

	// targetDate is a shifted scheduled date — find the recurrence occurrence it belongs to.
	const processedInstances = new Set([
		...(task.complete_instances || []),
		...(task.skipped_instances || []),
	]);

	// Prefer the most recent unprocessed occurrence at or before the target date.
	// Size the search window from the RRULE frequency and interval so multi-year
	// rules are covered without scanning the series' complete history.
	const searchDays = getRecurrenceSearchDays(task.recurrence);
	const lookBackStart = new Date(targetDate.getTime() - searchDays * 24 * 60 * 60 * 1000);
	const pastOccurrences = generateRecurringInstances(task, lookBackStart, targetDate);
	for (let i = pastOccurrences.length - 1; i >= 0; i--) {
		if (!processedInstances.has(formatDateForStorage(pastOccurrences[i]))) {
			return pastOccurrences[i];
		}
	}

	// If every earlier occurrence is processed, let the recurrence model perform
	// its frequency-aware forward search from the shifted date.
	return getNextUncompletedOccurrence(task, { minOccurrenceDate: targetDateStr });
}

function getOwningRecurrenceDate(task: TaskInfo, targetDate: Date): Date | null {
	const target = formatDateForStorage(targetDate);
	const identity = resolveRecurringMoveDate(task, target);
	if (identity !== target) return parseDateToUTC(identity);
	const recurrenceAnchor = task.recurrence_anchor || "scheduled";
	if (recurrenceAnchor === "completion" || task.googleCalendarExceptionOriginalScheduled) {
		return null;
	}

	return findOwningRecurrenceDate(task, targetDate);
}

/**
 * Resolve the series date that completing or skipping at `targetDate` records,
 * or null when the rule has no occurrence for it (for example after a COUNT or
 * UNTIL series has ended). Completion-anchored series and Google Calendar
 * exceptions record the action date itself. A date already recorded resolves to
 * itself, so entries written before this check existed can still be cleared.
 */
export function resolveRecurringInstanceDate(task: TaskInfo, targetDate: Date): string | null {
	if (!task.recurrence) return null;

	const owningRecurrenceDate = getOwningRecurrenceDate(task, targetDate);
	if (owningRecurrenceDate) {
		return formatDateForStorage(owningRecurrenceDate);
	}

	const dateStr = formatDateForStorage(targetDate);
	if (
		(task.recurrence_anchor || "scheduled") === "completion" ||
		task.googleCalendarExceptionOriginalScheduled
	) {
		return dateStr;
	}

	const recorded =
		getStringArray(task.complete_instances).includes(dateStr) ||
		getStringArray(task.skipped_instances).includes(dateStr);
	return recorded ? dateStr : null;
}

function moveScheduledDateToOccurrence(
	scheduled: string | undefined,
	occurrenceDate: Date
): string {
	const occurrenceDateStr = formatDateForStorage(occurrenceDate);
	if (!scheduled) {
		return occurrenceDateStr;
	}

	const scheduledDatePart = getDatePart(scheduled);
	return `${occurrenceDateStr}${scheduled.slice(scheduledDatePart.length)}`;
}

function withGoogleCalendarReplacedDatesProcessedForNextOccurrence(
	task: TaskInfo,
	originalTask: TaskInfo,
	actionDate: string
): TaskInfo {
	if ((originalTask.recurrence_anchor || "scheduled") !== "scheduled") {
		return task;
	}

	const replacedDates = new Set<string>();
	for (const date of originalTask.googleCalendarMovedOriginalDates || []) {
		const normalized = getDatePart(date);
		if (normalized) {
			replacedDates.add(normalized);
		}
	}

	const pendingOriginal = getDatePart(
		originalTask.googleCalendarExceptionOriginalScheduled || ""
	);
	const movedDate = getDatePart(originalTask.scheduled || "");
	if (pendingOriginal && pendingOriginal !== actionDate && movedDate === actionDate) {
		replacedDates.add(pendingOriginal);
	}

	// Moved occurrences replace their original series dates. Mark those dates as
	// processed only for this calculation; persisted state stays keyed to moved dates.
	const completeInstances = new Set(getStringArray(task.complete_instances));
	const skippedInstances = getStringArray(task.skipped_instances);
	const skippedInstanceSet = new Set(skippedInstances);
	const additionalSkippedInstances = Array.from(replacedDates)
		.filter((date) => !completeInstances.has(date) && !skippedInstanceSet.has(date))
		.sort();
	if (additionalSkippedInstances.length === 0) {
		return task;
	}

	return {
		...task,
		skipped_instances: [...skippedInstances, ...additionalSkippedInstances],
	};
}

export function getRecurringTaskActionDate(task: TaskInfo, date?: Date): Date {
	if (date) {
		const target = formatDateForStorage(date);
		const identity = resolveRecurringMoveDate(task, target);
		return identity === target ? date : parseDateToUTC(identity);
	}

	if (task.recurrence_anchor !== "completion" && task.scheduled) {
		return parseDateToUTC(getRecurringMoveOriginalDate(task) || getDatePart(task.scheduled));
	}

	const todayLocal = getTodayLocal();
	return createUTCDateFromLocalCalendarDate(todayLocal);
}

export function buildRecurringTaskCompletePlan({
	freshTask,
	targetDate,
	currentTimestamp,
	maintainDueDateOffsetInRecurring,
	statusAfterOccurrence,
	seriesEndStatuses,
}: BuildRecurringTaskCompletePlanInput): RecurringTaskCompletePlan {
	if (!freshTask.recurrence) {
		throw new Error("Task is not recurring");
	}

	const recurrenceAnchor = freshTask.recurrence_anchor || "scheduled";
	// For scheduled-anchor tasks, find the recurrence date that owns the target date.
	// The scheduled field may have been manually shifted forward from the actual recurrence
	// date; storing the recurrence date in complete_instances ensures the model's exact-match
	// check correctly marks this instance as done.
	// Skip this for Google Calendar moved exceptions: the exception's scheduled date is
	// distinct from the original series date and must be tracked as-is.
	const owningRecurrenceDate = getOwningRecurrenceDate(freshTask, targetDate);
	const instanceDate = owningRecurrenceDate ?? targetDate;
	const dateStr = formatDateForStorage(instanceDate);
	const completeInstances = getStringArray(freshTask.complete_instances);
	const currentComplete = completeInstances.includes(dateStr);
	const newComplete = !currentComplete;
	const updatedTask = {
		...freshTask,
		dateModified: currentTimestamp,
	};

	if (newComplete) {
		if (!completeInstances.includes(dateStr)) {
			updatedTask.complete_instances = [...completeInstances, dateStr];
		}

		const skippedInstances = getStringArray(freshTask.skipped_instances);
		updatedTask.skipped_instances = skippedInstances.filter((d) => d !== dateStr);
	} else {
		updatedTask.complete_instances = completeInstances.filter((d) => d !== dateStr);

		const skippedInstances = getStringArray(freshTask.skipped_instances);
		updatedTask.skipped_instances = skippedInstances.filter((d) => d !== dateStr);
	}

	if (newComplete && typeof updatedTask.recurrence === "string") {
		if (recurrenceAnchor === "completion") {
			const updatedRecurrence = updateDTSTARTInRecurrenceRule(
				updatedTask.recurrence,
				dateStr
			);
			if (updatedRecurrence) {
				// Instance completion selects a calendar day, not a new clock time.
				// Carry the existing anchor's clock components forward without a
				// local Date round trip (which could shift them across DST).
				const anchorTime = freshTask.recurrence.match(/DTSTART:\d{8}T(\d{6})Z?(?=;|$)/)?.[1];
				updatedTask.recurrence = anchorTime
					? updatedRecurrence.replace(/DTSTART:(\d{8})(?=;|$)/, `DTSTART:$1T${anchorTime}Z`)
					: updatedRecurrence;
			}
		} else if (!updatedTask.recurrence.includes("DTSTART:")) {
			const updatedRecurrence = addDTSTARTToRecurrenceRule(updatedTask);
			if (updatedRecurrence) {
				updatedTask.recurrence = updatedRecurrence;
			}
		}
	}

	// Legacy unmarked shifts calculate offsets from the inferred rule date.
	// A known native move already owns an execution span: keep both endpoints
	// together while the explicit floor below controls recurrence searching.
	// Pass max(today, instanceDate) as the floor so future-dated tasks advance past
	// the current cycle rather than jumping back to today's nearest occurrence.
	const taskForNextOccurrenceBase = owningRecurrenceDate && !getRecurringMoveOriginalDate(freshTask)
		? {
				...updatedTask,
				scheduled: moveScheduledDateToOccurrence(
					updatedTask.scheduled,
					owningRecurrenceDate
				),
			}
		: updatedTask;
	const taskForNextOccurrence = withGoogleCalendarReplacedDatesProcessedForNextOccurrence(
		taskForNextOccurrenceBase,
		freshTask,
		dateStr
	);
	const todayStr = getTodayString();
	const floorDate = dateStr > todayStr ? dateStr : todayStr;
	const nextDates = updateToNextScheduledOccurrence(
		taskForNextOccurrence,
		maintainDueDateOffsetInRecurring,
		{ minOccurrenceDate: floorDate }
	);
	const pendingOriginal = getRecurringMoveOriginalDate(freshTask);
	const reopeningMovedOccurrence =
		Boolean(pendingOriginal) && (!newComplete || pendingOriginal !== dateStr);
	if (!reopeningMovedOccurrence && nextDates.scheduled) {
		updatedTask.scheduled = nextDates.scheduled;
	}
	if (!reopeningMovedOccurrence && nextDates.due) {
		updatedTask.due = nextDates.due;
	}
	resolveGoogleCalendarRecurringExceptionAfterCurrentInstanceAction(
		freshTask,
		dateStr,
		updatedTask
	);
	applyGoogleCalendarRecurringExceptionCleanup(updatedTask);
	resolveRecurringMoveAfterAction(
		freshTask,
		updatedTask,
		!reopeningMovedOccurrence && Boolean(nextDates.scheduled)
	);
	if (newComplete) {
		applyStatusAfterOccurrence(updatedTask, freshTask, statusAfterOccurrence);
	}
	applySeriesEndStatus(updatedTask, freshTask, seriesEndStatuses);

	return {
		updatedTask,
		targetDate,
		dateStr,
		newComplete,
		dateModified: currentTimestamp,
		originalRecurrence: freshTask.recurrence,
		originalStatus: freshTask.status,
	};
}

export function applyRecurringTaskCompleteFrontmatterChange({
	frontmatter,
	completeInstancesField,
	skippedInstancesField,
	dateModifiedField,
	scheduledField,
	dueField,
	recurrenceField,
	recurrenceOriginalDateField = "recurrence_original_date",
	statusField = "status",
	googleCalendarExceptionOriginalScheduledField,
	googleCalendarMovedOriginalDatesField,
	plan,
}: ApplyRecurringTaskCompleteFrontmatterInput): void {
	if (!frontmatter[completeInstancesField]) {
		frontmatter[completeInstancesField] = [];
	}
	if (!frontmatter[skippedInstancesField]) {
		frontmatter[skippedInstancesField] = [];
	}

	const completeDates = getStringArray(frontmatter[completeInstancesField]);

	if (plan.newComplete) {
		if (!completeDates.includes(plan.dateStr)) {
			frontmatter[completeInstancesField] = [...completeDates, plan.dateStr];
		}
	} else {
		frontmatter[completeInstancesField] = completeDates.filter((d) => d !== plan.dateStr);
	}

	frontmatter[skippedInstancesField] = plan.updatedTask.skipped_instances || [];

	if (plan.updatedTask.recurrence !== plan.originalRecurrence) {
		frontmatter[recurrenceField] = plan.updatedTask.recurrence;
	}

	if (plan.updatedTask.status !== plan.originalStatus) {
		frontmatter[statusField] = plan.updatedTask.status;
	}

	if (plan.updatedTask.scheduled) {
		frontmatter[scheduledField] = plan.updatedTask.scheduled;
	}

	if (plan.updatedTask.due) {
		frontmatter[dueField] = plan.updatedTask.due;
	}

	writeOptionalFrontmatterField(
		frontmatter,
		googleCalendarExceptionOriginalScheduledField,
		plan.updatedTask.googleCalendarExceptionOriginalScheduled
	);
	writeOptionalFrontmatterField(
		frontmatter,
		googleCalendarMovedOriginalDatesField,
		plan.updatedTask.googleCalendarMovedOriginalDates
	);

	writeOptionalFrontmatterField(
		frontmatter,
		recurrenceOriginalDateField,
		plan.updatedTask.recurrence_original_date
	);
	frontmatter[dateModifiedField] = plan.dateModified;
}

export function buildRecurringTaskSkippedPlan({
	freshTask,
	targetDate,
	currentTimestamp,
	maintainDueDateOffsetInRecurring,
	statusAfterOccurrence,
	seriesEndStatuses,
}: BuildRecurringTaskSkippedPlanInput): RecurringTaskSkippedPlan {
	if (!freshTask.recurrence) {
		throw new Error("Task is not recurring");
	}

	const owningRecurrenceDate = getOwningRecurrenceDate(freshTask, targetDate);
	const instanceDate = owningRecurrenceDate ?? targetDate;
	const dateStr = formatDateForStorage(instanceDate);
	const skippedInstances = getStringArray(freshTask.skipped_instances);
	const currentlySkipped = skippedInstances.includes(dateStr);
	const newSkipped = !currentlySkipped;
	const updatedTask = {
		...freshTask,
		dateModified: currentTimestamp,
	};

	if (newSkipped) {
		if (!skippedInstances.includes(dateStr)) {
			updatedTask.skipped_instances = [...skippedInstances, dateStr];
		}

		const completeInstances = getStringArray(freshTask.complete_instances);
		updatedTask.complete_instances = completeInstances.filter((d) => d !== dateStr);
	} else {
		updatedTask.skipped_instances = skippedInstances.filter((d) => d !== dateStr);
	}

	const taskForNextOccurrenceBase = owningRecurrenceDate && !getRecurringMoveOriginalDate(freshTask)
		? {
				...updatedTask,
				scheduled: moveScheduledDateToOccurrence(
					updatedTask.scheduled,
					owningRecurrenceDate
				),
			}
		: updatedTask;
	const taskForNextOccurrence = withGoogleCalendarReplacedDatesProcessedForNextOccurrence(
		taskForNextOccurrenceBase,
		freshTask,
		dateStr
	);
	const todayStr = getTodayString();
	const floorDate = dateStr > todayStr ? dateStr : todayStr;
	const nextDates = updateToNextScheduledOccurrence(
		taskForNextOccurrence,
		maintainDueDateOffsetInRecurring,
		{ minOccurrenceDate: floorDate }
	);
	const pendingOriginal = getRecurringMoveOriginalDate(freshTask);
	const reopeningMovedOccurrence =
		Boolean(pendingOriginal) && (!newSkipped || pendingOriginal !== dateStr);
	if (!reopeningMovedOccurrence && nextDates.scheduled) {
		updatedTask.scheduled = nextDates.scheduled;
	}
	if (!reopeningMovedOccurrence && nextDates.due) {
		updatedTask.due = nextDates.due;
	}
	resolveGoogleCalendarRecurringExceptionAfterCurrentInstanceAction(
		freshTask,
		dateStr,
		updatedTask
	);
	applyGoogleCalendarRecurringExceptionCleanup(updatedTask);
	resolveRecurringMoveAfterAction(
		freshTask,
		updatedTask,
		!reopeningMovedOccurrence && Boolean(nextDates.scheduled)
	);
	if (newSkipped) {
		applyStatusAfterOccurrence(updatedTask, freshTask, statusAfterOccurrence);
	}
	applySeriesEndStatus(updatedTask, freshTask, seriesEndStatuses);

	return {
		updatedTask,
		targetDate,
		dateStr,
		newSkipped,
		dateModified: currentTimestamp,
		originalStatus: freshTask.status,
	};
}

export function applyRecurringTaskSkippedFrontmatterChange({
	frontmatter,
	skippedField,
	completeField,
	dateModifiedField,
	scheduledField,
	dueField,
	recurrenceOriginalDateField = "recurrence_original_date",
	statusField = "status",
	googleCalendarExceptionOriginalScheduledField,
	googleCalendarMovedOriginalDatesField,
	plan,
}: ApplyRecurringTaskSkippedFrontmatterInput): void {
	if (!frontmatter[skippedField]) {
		frontmatter[skippedField] = [];
	}
	frontmatter[skippedField] = plan.updatedTask.skipped_instances || [];

	if (plan.updatedTask.status !== plan.originalStatus) {
		frontmatter[statusField] = plan.updatedTask.status;
	}

	if (!frontmatter[completeField]) {
		frontmatter[completeField] = [];
	}
	frontmatter[completeField] = plan.updatedTask.complete_instances || [];

	if (plan.updatedTask.scheduled) {
		frontmatter[scheduledField] = plan.updatedTask.scheduled;
	}
	if (plan.updatedTask.due) {
		frontmatter[dueField] = plan.updatedTask.due;
	}

	writeOptionalFrontmatterField(
		frontmatter,
		googleCalendarExceptionOriginalScheduledField,
		plan.updatedTask.googleCalendarExceptionOriginalScheduled
	);
	writeOptionalFrontmatterField(
		frontmatter,
		googleCalendarMovedOriginalDatesField,
		plan.updatedTask.googleCalendarMovedOriginalDates
	);

	writeOptionalFrontmatterField(
		frontmatter,
		recurrenceOriginalDateField,
		plan.updatedTask.recurrence_original_date
	);
	frontmatter[dateModifiedField] = plan.dateModified;
}

function writeOptionalFrontmatterField(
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

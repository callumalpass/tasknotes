import {
	reconcileTaskNotesMdbaseTypeVocabulary,
	resolveTaskNotesModelConfigFromMdbaseType,
	taskNotesMdbaseTypeDisagreements,
	upgradeTaskNotesMdbaseTypeContract,
	type TaskNotesMdbaseResources,
} from "@tasknotes/model/mdbase";
import {
	resolveTaskNotesAppSettings,
	taskNotesAppSettingsFromLegacyBinding,
	taskNotesAppSettingsFromModelConfig,
	taskNotesStatusBehavior,
	type TaskNotesAppSettingsValues,
} from "@tasknotes/model/settings";
import { TASKNOTES_SPEC_VERSION as MODEL_CONTRACT_VERSION } from "@tasknotes/model";
import { TASKNOTES_TASK_CONTRACT_VERSION } from "./canonicalTaskNotesPack";
import YAML, { isSeq } from "yaml";
import { validateContractMapping, validateTaskBinding, validationIssues, compileRecordSchema } from "./mdbase/contractValidation";
import { preserveUnownedCanonicalSettings } from "./mdbase/preserveCanonical";
import { requireFrontmatter as splitFrontmatter } from "./mdbase/frontmatter";
import { resolveRetainedUserFields } from "./mdbase/resolveUserFields";

import { DEFAULT_SETTINGS } from "../settings/defaults";
import type { StatusCategory, StatusConfig } from "../types";
import type { TaskNotesSettings, UserMappedField } from "../types/settings";
import { hasUsablePropertyTaskIdentification } from "../utils/taskIdentification";

type UnknownRecord = Record<string, unknown>;
type DocumentPath = Array<string | number>;

export type ParsedMdbaseTaskType = {
	type: UnknownRecord;
	body: string;
};

export type CanonicalTypeValidationResult = { valid: true } | { valid: false; issues: string[] };

const MANAGED_OPTIONAL_PATHS: DocumentPath[] = [
	["schema", "value", "required"],
	["x-tasknotes-generator", "omitted_collection_paths"],
	["x-tasknotes-generator", "legacy_compatibility"],
];

const MANAGED_REPLACE_PATHS: DocumentPath[] = [["match"]];

export function parseMdbaseTaskTypeDocument(markdown: string): ParsedMdbaseTaskType {
	const parts = splitFrontmatter(markdown);
	const document = YAML.parseDocument(parts.frontmatter);
	if (document.errors.length > 0) {
		throw new Error(document.errors.map((error) => error.message).join("; "));
	}
	const value = document.toJS() as unknown;
	if (!isRecord(value)) {
		throw new Error("The mdbase task type frontmatter must be an object.");
	}
	return { type: value, body: parts.body };
}

const PREVIOUS_TASKNOTES_CONTRACT_VERSIONS: readonly string[] = [
	MODEL_CONTRACT_VERSION, "0.3.0-rc.5", "0.3.0-rc.4", "0.3.0-rc.3",
];

function withContractVersion(type: UnknownRecord, from: string, to: string): UnknownRecord {
	if (!Array.isArray(type.implements)) return type;
	return {
		...type,
		implements: type.implements.map((entry: unknown) =>
			isRecord(entry) && entry.contract === "tasknotes.task" && entry.version === from
				? { ...entry, version: to }
				: entry
		),
	};
}

/** The pinned model can still interpret the rc.7 binding, whose shape is unchanged from rc.6. */
function forModel(type: UnknownRecord): UnknownRecord {
	return withContractVersion(type, TASKNOTES_TASK_CONTRACT_VERSION, MODEL_CONTRACT_VERSION);
}

/** Lift a known earlier type for reading. Persisting the lift is a separate metadata transaction. */
export function withCurrentTaskNotesContract(type: UnknownRecord): {
	type: UnknownRecord;
	outdated: boolean;
	legacyBinding?: UnknownRecord;
	previousVersion?: string;
} {
	if (!Array.isArray(type.implements) || taskNotesImplementation(type)) {
		return { type, outdated: false };
	}
	const previous = type.implements.find(
		(value): value is UnknownRecord & { version: string } =>
			isRecord(value) &&
			value.contract === "tasknotes.task" &&
			typeof value.version === "string" &&
			PREVIOUS_TASKNOTES_CONTRACT_VERSIONS.includes(value.version)
	);
	if (!previous) return { type, outdated: false };
	const previousVersion = previous.version;
	const legacyBinding = previousVersion === MODEL_CONTRACT_VERSION
		? undefined
		: asRecord(cloneValue(previous.binding)) ?? undefined;
	// The catalog also retains rc.4. Its binding follows the same legacy settings layout as rc.5.
	const modelInput = withContractVersion(type, "0.3.0-rc.4", "0.3.0-rc.5");
	const upgraded = previousVersion === MODEL_CONTRACT_VERSION
		? type
		: upgradeTaskNotesMdbaseTypeContract(modelInput).type;
	return {
		type: withContractVersion(upgraded, MODEL_CONTRACT_VERSION, TASKNOTES_TASK_CONTRACT_VERSION),
		outdated: true,
		previousVersion,
		...(legacyBinding ? { legacyBinding } : {}),
	};
}

/** Whether an earlier binding holds any setting rc.6 moved to the settings record. */
export function hasLegacyAppSettings(binding: unknown): boolean {
	return Object.keys(taskNotesAppSettingsFromLegacyBinding(binding)).length > 0;
}

/**
 * The type with one list of statuses and priorities. A type states them in its
 * schema and again in its binding; after a hand edit, or a write by another
 * tool, the copies can differ. Nothing a task may hold is taken away: a value
 * either copy names is kept. A type whose copies agree, or cannot be made to,
 * is returned as it is.
 */
export function withAgreedVocabulary(type: UnknownRecord): UnknownRecord {
	try {
		const modelType = forModel(type);
		const reconciled = reconcileTaskNotesMdbaseTypeVocabulary(modelType);
		if (reconciled === modelType) return type;
		return taskNotesImplementation(type)
			? withContractVersion(reconciled, MODEL_CONTRACT_VERSION, TASKNOTES_TASK_CONTRACT_VERSION)
			: reconciled;
	} catch {
		return type;
	}
}

/**
 * Validates the type as TaskNotes reads it: with its vocabulary agreed (see
 * withAgreedVocabulary). The next write from settings stores that vocabulary.
 */
export function validateCanonicalTaskType(source: UnknownRecord): CanonicalTypeValidationResult {
	const type = withAgreedVocabulary(source);
	const issues: string[] = [];
	const implementation = taskNotesImplementation(type);
	const extension = asRecord(implementation?.binding);
	const schemaProperties = recordAt(type, ["schema", "value", "properties"]);
	const fieldRoles = asRecord(implementation?.fields);

	if (type.kind !== "mdbase.type") {
		issues.push("kind must be mdbase.type");
	}
	if (!implementation) {
		issues.push(
			`implements must contain tasknotes.task ${TASKNOTES_TASK_CONTRACT_VERSION}`
		);
	}
	if (!extension) {
		issues.push("the TaskNotes implementation binding must be an object");
	}
	if (!schemaProperties) {
		issues.push("schema.value.properties must be an object");
	}
	if (!fieldRoles || Object.keys(fieldRoles).length === 0) {
		issues.push("the TaskNotes implementation fields must map at least one contract field");
	} else if (schemaProperties) {
		for (const [role, field] of Object.entries(fieldRoles)) {
			if (typeof field !== "string" || !field.trim()) {
				issues.push(`field role ${role} must name a property`);
			} else if (!Object.prototype.hasOwnProperty.call(schemaProperties, field)) {
				issues.push(`field role ${role} refers to missing schema property ${field}`);
			}
		}
	}

	if (fieldRoles && schemaProperties) issues.push(...validateContractMapping(fieldRoles, schemaProperties));
	if (extension && !validateTaskBinding(extension)) {
		issues.push(...validationIssues(validateTaskBinding).map((issue) => `binding ${issue}`));
	}
	try {
		compileRecordSchema(recordAt(type, ["schema", "value"]));
	} catch (error) {
		issues.push(`schema.value is invalid: ${String(error)}`);
	}

	const status = asRecord(extension?.status);
	if (!status) {
		issues.push("the TaskNotes implementation binding.status must be an object");
	} else if (!Array.isArray(status.completed_values)) {
		issues.push("binding.status.completed_values must be an array");
	}

	validateTaskIdentification(type, issues);
	issues.push(...vocabularyMirrorIssues(type, fieldRoles));

	const statusField = fieldRoles?.status;
	const advertisedStatusValues = stringArray(extension?.status, "values");
	const statusValues =
		advertisedStatusValues.length > 0 || typeof statusField !== "string"
			? advertisedStatusValues
			: stringArrayAt(type, ["schema", "value", "properties", statusField, "enum"]);
	const completedValues = stringArray(extension?.status, "completed_values");
	for (const value of completedValues) {
		if (!statusValues.includes(value)) {
			issues.push(`completed status ${value} is not present in status.values`);
		}
	}
	validateUniqueStrings(completedValues, "completed status", issues);

	const skippedValues = stringArray(extension?.status, "skipped_values");
	for (const value of skippedValues) {
		if (!statusValues.includes(value)) {
			issues.push(`skipped status ${value} is not present in status.values`);
		}
		if (completedValues.includes(value)) {
			issues.push(`status ${value} cannot be both completed and skipped`);
		}
	}
	validateUniqueStrings(skippedValues, "skipped status", issues);

	const defaultSkipped = asRecord(extension?.status)?.default_skipped;
	if (
		defaultSkipped !== undefined &&
		(typeof defaultSkipped !== "string" || !skippedValues.includes(defaultSkipped))
	) {
		issues.push("status.default_skipped must be present in status.skipped_values");
	}

	return issues.length > 0 ? { valid: false, issues } : { valid: true };
}

export type CanonicalAppSettingsSources = {
	/** Frontmatter of the TaskNotes settings record, when it should be applied. */
	record?: UnknownRecord;
	/** The binding of an earlier (rc.3 to rc.5) type, before it was lifted. */
	legacyBinding?: UnknownRecord;
};

function reconcileEntries<T extends { id: string }>(current: T[], resolved: T[]): T[] {
	const byId = new Map(current.map((entry) => [entry.id, entry]));
	return resolved.map((entry) => {
		const existing = byId.get(entry.id);
		if (!existing) return { ...entry };
		for (const key of Object.keys(existing) as Array<keyof T>) {
			if (!Object.prototype.hasOwnProperty.call(entry, key)) delete existing[key];
		}
		return Object.assign(existing, entry);
	});
}

/** The canonical type carries no category: keep the one captured before reconciling, unless the completed flag now disagrees. */
function restoreStatusCategories(
	statuses: StatusConfig[],
	captured: Map<string, StatusCategory | undefined>
): void {
	for (const status of statuses) {
		if (status.isCompleted) status.category = "completed";
		else status.category = captured.get(status.value) === "in-progress" ? "in-progress" : "planned";
	}
}

/**
 * Apply a canonical type, and the app settings from the settings record, to the
 * plugin settings. With a `record` (empty when there is no record), each app
 * setting comes from it, then from an earlier binding, then takes its default.
 * Without one, the app settings stay as the plugin has them, apart from what an
 * earlier binding holds.
 */
export function applyCanonicalTaskTypeToSettings(
	settings: TaskNotesSettings,
	type: UnknownRecord,
	sources: CanonicalAppSettingsSources = {}
): void {
	const modelType = forModel(type);
	const modelConfig = resolveTaskNotesModelConfigFromMdbaseType(
		modelType,
		buildTaskNotesModelConfig(settings)
	);
	// Resolve all owned fields before mutating any settings. Unknown owned schemas
	// must stop import, rather than becoming deletions on an unrelated later save.
	modelConfig.userFields = resolveRetainedUserFields(type, settings.userFields ?? [], modelConfig.userFields, Object.values(modelConfig.fieldMapping));
	const extension = asRecord(taskNotesImplementation(modelType, MODEL_CONTRACT_VERSION)?.binding) ?? {};
	const title = asRecord(extension.title);
	const appSettings =
		sources.record || sources.legacyBinding
			? resolveTaskNotesAppSettings(sources.record, {
					legacyBinding: sources.legacyBinding,
					...(sources.record ? {} : { fallback: appSettingsFromPluginSettings(settings) }),
				}).values
			: null;
	const collectionPath = recordAt(type, ["collection", "path"]);

	const excludedFolders = asRecord(type["x-tasknotes-generator"])?.excluded_folders;
	if (Array.isArray(excludedFolders) && excludedFolders.every((folder) => typeof folder === "string")) {
		settings.excludedFolders = excludedFolders.join(", ");
	}
	Object.assign(settings.fieldMapping, modelConfig.fieldMapping);
	const statusCategories = new Map(
		settings.customStatuses.map((status) => [status.value, status.category])
	);
	settings.customStatuses = reconcileEntries(settings.customStatuses, modelConfig.statuses);
	restoreStatusCategories(settings.customStatuses, statusCategories);
	settings.customPriorities = reconcileEntries(settings.customPriorities, modelConfig.priorities);
	settings.defaultTaskStatus = modelConfig.defaults.status;
	settings.defaultTaskPriority = modelConfig.defaults.priority;
	settings.taskIdentificationMethod = modelConfig.taskIdentification.method;
	settings.taskTag = modelConfig.taskIdentification.tag || settings.taskTag;
	settings.taskPropertyName = modelConfig.taskIdentification.propertyName;
	settings.taskPropertyValue = modelConfig.taskIdentification.propertyValue;
	settings.storeTitleInFilename = modelConfig.storeTitleInFilename;
	const existingFields = settings.userFields ?? [];
	settings.userFields = reconcileEntries(
		existingFields,
		mergeResolvedUserFields(existingFields, modelConfig.userFields, recordAt(type, ["schema", "value", "properties"]) ?? {})
	);
	settings.maintainDueDateOffsetInRecurring = modelConfig.recurrence.maintainDueDateOffset;

	if (collectionPath && typeof collectionPath.folder === "string") {
		settings.tasksFolder = collectionPath.folder;
	}

	const filenameFormat = title?.filename_format;
	// Title filenames ignore the format, and the writer records "title" for them.
	// Keep the saved format so turning off title filenames restores it.
	if (
		isTaskFilenameFormat(filenameFormat) &&
		!(modelConfig.storeTitleInFilename && filenameFormat === "title")
	) {
		settings.taskFilenameFormat = filenameFormat;
	}
	settings.customFilenameTemplate =
		typeof title?.custom_filename_template === "string"
			? title.custom_filename_template
			: settings.customFilenameTemplate;
	if (appSettings) {
		applyAppSettingsToPluginSettings(settings, appSettings);
	}
}

/** The settings-record values the plugin settings describe. */
export function appSettingsFromPluginSettings(settings: TaskNotesSettings): TaskNotesAppSettingsValues {
	const creation = settings.taskCreationDefaults;
	return taskNotesAppSettingsFromModelConfig(buildTaskNotesModelConfig(settings), {
		templating: {
			enabled: creation?.useBodyTemplate === true,
			templatePath: creation?.bodyTemplate ?? "",
			occurrenceEnabled: creation?.useOccurrenceBodyTemplate === true,
			occurrenceTemplatePath: creation?.occurrenceBodyTemplate ?? "",
		},
		archive: { moveOnArchive: settings.moveArchivedTasks === true, folder: settings.archiveFolder ?? "" },
		links: { writeFormat: settings.useFrontmatterMarkdownLinks ? "markdown" : "wikilink" },
	});
}

/** Apply settings-record values to the plugin settings. */
export function applyAppSettingsToPluginSettings(
	settings: TaskNotesSettings,
	values: TaskNotesAppSettingsValues
): void {
	for (const status of settings.customStatuses) {
		const behavior = taskNotesStatusBehavior(values, status);
		status.excludeFromCycle = behavior.exclude_from_cycle;
		status.autoArchive = behavior.auto_archive;
		status.autoArchiveDelay = behavior.auto_archive_delay_minutes;
		if (behavior.next_status) status.nextStatus = behavior.next_status;
		else delete status.nextStatus;
	}
	settings.resetCheckboxesOnRecurrence = values.reset_body_checkboxes_on_recurrence;
	settings.autoStopTimeTrackingOnComplete = values.auto_stop_time_tracking_on_complete;
	if (values.nlp_triggers) {
		settings.nlpTriggers = {
			...settings.nlpTriggers,
			triggers: values.nlp_triggers.map((trigger) => ({
				propertyId: trigger.property_id,
				trigger: trigger.trigger,
				enabled: trigger.enabled,
			})),
		};
	}
	settings.useFrontmatterMarkdownLinks = values.link_write_format === "markdown";
	settings.moveArchivedTasks = values.move_on_archive;
	// An empty folder means the client's default.
	settings.archiveFolder = values.archive_folder || DEFAULT_SETTINGS.archiveFolder;
	Object.assign(settings.taskCreationDefaults, {
		useBodyTemplate: values.template_enabled,
		bodyTemplate: values.template_path,
		useOccurrenceBodyTemplate: values.occurrence_template_enabled,
		occurrenceBodyTemplate: values.occurrence_template_path,
	});
}

/** Fingerprint of the settings kept in the TaskNotes settings record. */
export function appSettingsFingerprint(settings: TaskNotesSettings): string {
	return JSON.stringify(appSettingsFromPluginSettings(settings));
}

export function buildTaskNotesModelConfig(settings: TaskNotesSettings) {
	return {
		fieldMapping: { ...settings.fieldMapping },
		statuses: settings.customStatuses.map((status) => ({ ...status })),
		priorities: settings.customPriorities.map((priority) => ({ ...priority })),
		defaults: {
			status: settings.defaultTaskStatus,
			priority: settings.defaultTaskPriority,
			taskTag: settings.taskTag || "task",
		},
		taskIdentification: {
			method: settings.taskIdentificationMethod,
			tag: settings.taskTag || "task",
			propertyName: settings.taskPropertyName || "",
			propertyValue: settings.taskPropertyValue || "",
			excludedFolders: settings.excludedFolders || "",
		},
		storeTitleInFilename: settings.storeTitleInFilename,
		userFields: (settings.userFields ?? []).map(({ autosuggestFilter: _filter, ...field }) => ({
			...field,
		})),
		recurrence: {
			maintainDueDateOffset: settings.maintainDueDateOffsetInRecurring === true,
			resetCheckboxesOnRecurrence: settings.resetCheckboxesOnRecurrence === true,
		},
		occurrences: {
			defaultMaterialization: "manual" as const,
			defaultNextTrigger: "completion" as const,
		},
		timeTracking: {
			autoStopOnComplete: settings.autoStopTimeTrackingOnComplete === true,
			autoStopNotification: false,
			defaultSessionDescription: "Work session",
		},
		nlp: {
			triggers: (settings.nlpTriggers?.triggers ?? []).map((trigger) => ({ ...trigger })),
		},
	};
}

/**
 * Whether portable settings needed to write a valid canonical task type are
 * incomplete (for example, property identification without a property name,
 * tag identification with an empty tag, or custom filename format without a
 * template). Canonical sync waits until these are filled in instead of writing
 * a fallback or failing mid-edit.
 */
export function hasIncompletePortableSettings(settings: TaskNotesSettings): boolean {
	if (settings.taskIdentificationMethod === "property") {
		if (!hasUsablePropertyTaskIdentification(settings)) return true;
	} else if (!settings.taskTag?.trim()) {
		return true;
	}
	if (
		!settings.storeTitleInFilename &&
		settings.taskFilenameFormat === "custom" &&
		!settings.customFilenameTemplate?.trim()
	) {
		return true;
	}
	return false;
}

/** Fingerprint of the settings kept in the canonical task type. */
export function portableSettingsFingerprint(settings: TaskNotesSettings): string {
	return JSON.stringify({
		tasksFolder: settings.tasksFolder,
		excludedFolders: settings.excludedFolders,
		taskTag: settings.taskTag,
		taskIdentificationMethod: settings.taskIdentificationMethod,
		taskPropertyName: settings.taskPropertyName,
		taskPropertyValue: settings.taskPropertyValue,
		defaultTaskPriority: settings.defaultTaskPriority,
		defaultTaskStatus: settings.defaultTaskStatus,
		taskFilenameFormat: settings.taskFilenameFormat,
		storeTitleInFilename: settings.storeTitleInFilename,
		customFilenameTemplate: settings.customFilenameTemplate,
		fieldMapping: settings.fieldMapping,
		// Per-status automation lives in the settings record (appSettingsFingerprint), the category only in plugin settings.
		customStatuses: settings.customStatuses.map(
			({ nextStatus: _next, excludeFromCycle: _exclude, autoArchive: _archive, autoArchiveDelay: _delay, category: _category, ...status }) => status
		),
		customPriorities: settings.customPriorities,
		userFields: (settings.userFields ?? []).map((field) => ({
			key: field.key,
			displayName: field.displayName,
			type: field.type,
			defaultValue: field.defaultValue,
		})),
		maintainDueDateOffsetInRecurring: settings.maintainDueDateOffsetInRecurring,
	});
}

export function mergeCanonicalTaskTypeDocument(
	existingMarkdown: string,
	generated: TaskNotesMdbaseResources
): string {
	const existingParts = splitFrontmatter(existingMarkdown);
	const generatedParts = splitFrontmatter(generated.typeDocument);
	const document = YAML.parseDocument(existingParts.frontmatter);
	if (document.errors.length > 0) {
		throw new Error(document.errors.map((error) => error.message).join("; "));
	}
	expandAliases(document);
	const existingValue = document.toJS() as unknown;
	if (!isRecord(existingValue)) {
		throw new Error("The existing mdbase type frontmatter must be an object.");
	}

	const previousIdField = asRecord(
		existingImplementationsFor(existingValue).find((entry) => entry.contract === "tasknotes.task")?.fields
	)?.id;
	const desired = preserveUnownedCanonicalSettings(existingValue, generated.type);
	const existingImplementations = Array.isArray(existingValue.implements)
		? existingValue.implements.filter(isRecord)
		: [];
	const desiredImplementation = taskNotesImplementation(desired)
		?? taskNotesImplementation(desired, MODEL_CONTRACT_VERSION);
	if (!desiredImplementation) {
		throw new Error("The generated mdbase type has no TaskNotes implementation.");
	}
	const mergedImplementations = existingImplementations.filter(
		(implementation) => implementation.contract !== "tasknotes.task"
	);
	mergedImplementations.push(cloneValue(desiredImplementation) as UnknownRecord);
	document.setIn(["implements"], mergedImplementations);

	deleteStaleManagedFields(document, existingValue, desired);
	// A renamed ID property keeps one generator: the one preserved under the new name.
	if (typeof previousIdField === "string" && previousIdField !== asRecord(desiredImplementation.fields)?.id) {
		document.deleteIn(["lifecycle", "on_create", "set", previousIdField]);
	}
	for (const path of MANAGED_OPTIONAL_PATHS) {
		if (!hasPath(desired, path)) {
			document.deleteIn(path);
		}
	}
	for (const path of MANAGED_REPLACE_PATHS) {
		if (hasPath(desired, path)) {
			document.setIn(path, document.createNode(cloneValue(valueAt(desired, path))));
		} else {
			document.deleteIn(path);
		}
	}
	const desiredWithoutImplementations = cloneValue(desired) as UnknownRecord;
	delete desiredWithoutImplementations.implements;
	syncDocumentValue(document, [], desiredWithoutImplementations);

	const body = isLegacyGeneratedBody(existingParts.body)
		? generatedParts.body
		: existingParts.body;
	return `---\n${document.toString({ lineWidth: 0 }).trimEnd()}\n---\n${body}`;
}

function validateTaskIdentification(type: UnknownRecord, issues: string[]): void {
	const where = recordAt(type, ["match", "where"]);
	if (!where) {
		issues.push("match.where must contain one TaskNotes identification rule");
		return;
	}
	const entries = Object.entries(where);
	if (entries.length !== 1) {
		issues.push("match.where must contain exactly one TaskNotes identification rule");
		return;
	}

	const [field, rawPredicate] = entries[0];
	const predicate = asRecord(rawPredicate);
	if (!predicate) {
		issues.push(`match.where.${field} must be an object`);
		return;
	}
	const validTagRule =
		field === "tags" &&
		typeof predicate.contains === "string" &&
		predicate.contains.trim().length > 0;
	const validPropertyRule =
		predicate.exists === true ||
		(typeof predicate.eq === "string" && predicate.eq.length > 0) ||
		typeof predicate.eq === "number" ||
		typeof predicate.eq === "boolean";
	if (!validTagRule && !validPropertyRule) {
		issues.push(`match.where.${field} is not a supported TaskNotes identification rule`);
	}
}

/** The copies of a status or priority list or default that still differ. */
function vocabularyMirrorIssues(type: UnknownRecord, fieldRoles: UnknownRecord | null): string[] {
	return taskNotesMdbaseTypeDisagreements(forModel(type)).flatMap(({ list, part }) => {
		const fieldName = typeof fieldRoles?.[list] === "string" ? fieldRoles[list] : list;
		if (part === "schema-enum") return [`${list}.values contradicts schema enum for ${fieldName}`];
		if (part === "schema-default") return [`${list}.default contradicts the schema default for ${fieldName}`];
		if (part === "read-default") return [`${list}.default contradicts collection.read_defaults for ${fieldName}`];
		// Earlier releases did not compare the other copies; keep accepting those types.
		return [];
	});
}

function validateUniqueStrings(values: string[], label: string, issues: string[]): void {
	if (new Set(values).size !== values.length) {
		issues.push(`${label} values must be unique`);
	}
}

function existingImplementationsFor(type: UnknownRecord): UnknownRecord[] {
	return Array.isArray(type.implements) ? type.implements.filter(isRecord) : [];
}

function deleteStaleManagedFields(
	document: YAML.Document,
	existing: UnknownRecord,
	desired: UnknownRecord
): void {
	const previous = stringArrayAt(existing, [
		"x-tasknotes-generator",
		"managed_fields",
	]);
	const next = new Set(
		stringArrayAt(desired, ["x-tasknotes-generator", "managed_fields"])
	);
	const stale = previous.filter((field) => !next.has(field));
	if (stale.length === 0) return;

	const staleSet = new Set(stale);
	const requiredNode = document.getIn(["schema", "value", "required"], true);
	if (isSeq(requiredNode)) {
		for (let index = requiredNode.items.length - 1; index >= 0; index--) {
			const entry = requiredNode.get(index);
			if (typeof entry === "string" && staleSet.has(entry)) {
				requiredNode.delete(index);
			}
		}
		if (requiredNode.items.length === 0) {
			document.deleteIn(["schema", "value", "required"]);
		}
	}

	const links = recordAt(existing, ["collection", "links"]) ?? {};
	for (const field of stale) {
		document.deleteIn(["schema", "value", "properties", field]);
		document.deleteIn(["collection", "read_defaults", field]);
		document.deleteIn(["lifecycle", "on_create", "set", field]);
		document.deleteIn(["lifecycle", "on_update", "set", field]);
		for (const linkPath of Object.keys(links)) {
			if (
				linkPath === field ||
				linkPath.startsWith(`${field}.`) ||
				linkPath.startsWith(`${field}[`)
			) {
				document.deleteIn(["collection", "links", linkPath]);
			}
		}
	}
}

function syncDocumentValue(document: YAML.Document, path: DocumentPath, value: unknown): void {
	if (isRecord(value)) {
		for (const [key, child] of Object.entries(value)) {
			syncDocumentValue(document, [...path, key], child);
		}
		return;
	}
	if (path.length > 0) {
		document.setIn(path, cloneValue(value));
	}
}

function isLegacyGeneratedBody(body: string): boolean {
	return (
		body.includes("automatically generated") && body.includes("should not be edited manually")
	);
}

function mergeResolvedUserFields(
	existing: UserMappedField[],
	resolved: Array<{
		id: string;
		displayName: string;
		key: string;
		type: UserMappedField["type"];
		defaultValue?: UserMappedField["defaultValue"];
	}>,
	properties: UnknownRecord
): UserMappedField[] {
	return resolved.map((field) => {
		// Saved keys may carry whitespace that settings load trims (or the type kept).
		const previous = existing.find((candidate) => candidate.key.trim() === field.key.trim());
		// The type carries the name every TaskNotes client shows; a type written
		// before names were stored there leaves this device's name in place.
		const title = asRecord(properties[field.key])?.title;
		return {
			...field,
			id: previous?.id ?? field.id,
			displayName:
				typeof title === "string" && title.trim()
					? title.trim()
					: (previous?.displayName ?? field.displayName),
			...(previous?.autosuggestFilter
				? { autosuggestFilter: previous.autosuggestFilter }
				: {}),
		};
	});
}

function isTaskFilenameFormat(value: unknown): value is TaskNotesSettings["taskFilenameFormat"] {
	return (
		value === "title" ||
		value === "zettel" ||
		value === "timestamp" ||
		value === "uuid" ||
		value === "custom"
	);
}

function taskNotesImplementation(type: UnknownRecord, version = TASKNOTES_TASK_CONTRACT_VERSION): UnknownRecord | null {
	if (!Array.isArray(type.implements)) return null;
	return (
		type.implements.find(
			(value) =>
				isRecord(value) &&
				value.contract === "tasknotes.task" &&
				value.version === version
		) ?? null
	);
}

function stringArray(value: unknown, key: string): string[] {
	return isRecord(value) && Array.isArray(value[key])
		? value[key].filter((entry): entry is string => typeof entry === "string")
		: [];
}

function stringArrayAt(value: unknown, path: DocumentPath): string[] {
	const candidate = valueAt(value, path);
	return Array.isArray(candidate)
		? candidate.filter((entry): entry is string => typeof entry === "string")
		: [];
}

function recordAt(value: unknown, path: DocumentPath): UnknownRecord | null {
	return asRecord(valueAt(value, path));
}

function valueAt(value: unknown, path: DocumentPath): unknown {
	let current = value;
	for (const segment of path) {
		if (!isRecord(current) && !Array.isArray(current)) return undefined;
		current = current[segment as never];
	}
	return current;
}

function hasPath(value: unknown, path: DocumentPath): boolean {
	return valueAt(value, path) !== undefined;
}

function asRecord(value: unknown): UnknownRecord | null {
	return isRecord(value) ? value : null;
}

function isRecord(value: unknown): value is UnknownRecord {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneValue(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(cloneValue);
	if (isRecord(value)) {
		return Object.fromEntries(
			Object.entries(value).map(([key, child]) => [key, cloneValue(child)])
		);
	}
	return value;
}

/**
 * Replace YAML aliases with copies of their anchored nodes, so each setting can
 * be edited on its own. Types written by the tasknotes.task pack share nodes
 * (for example `scheduled: *a1`).
 */
function expandAliases(document: YAML.Document): void {
	YAML.visit(document, {
		Alias(_key, alias) {
			const copy = (alias.resolve(document) as YAML.Node).clone() as YAML.Node;
			delete (copy as { anchor?: string }).anchor;
			return copy;
		},
	});
	YAML.visit(document, {
		Node(_key, node) {
			delete (node as { anchor?: string }).anchor;
		},
	});
}

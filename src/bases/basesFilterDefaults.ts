import { format } from "date-fns";
import type { FieldMappingKey } from "../types";
import { formatProjectEntryLinkExpression } from "../templates/defaultBasesFiles";
import type { UserMappedField } from "../types/settings";
import type {
	BasesCreateFileFrontmatter,
	TaskCreationFieldMapper,
} from "./basesTaskCreation";

type BasesFilterLike = {
	conjunction?: unknown;
	filters?: unknown;
	rule?: {
		text?: unknown;
	};
};

export type BasesFilterDefaultOptions = {
	config: unknown;
	fieldMapper: TaskCreationFieldMapper;
	taskTag: string;
	userFields?: readonly Pick<UserMappedField, "key">[];
	currentFileLink?: string | null | (() => string | null);
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function decodeQuotedValue(value: string): string {
	try {
		return JSON.parse(`"${value}"`) as string;
	} catch {
		return value;
	}
}

export function extractBasesFilterDefaults(
	options: BasesFilterDefaultOptions
): BasesCreateFileFrontmatter {
	const defaults: BasesCreateFileFrontmatter = {};
	const configRecord = isRecord(options.config) ? options.config : {};
	const query = isRecord(configRecord.query) ? configRecord.query : undefined;

	collectFilterDefaults(query?.filters, defaults, options);
	collectFilterDefaults(configRecord.filters, defaults, options);

	return defaults;
}

function collectFilterDefaults(
	filter: unknown,
	defaults: BasesCreateFileFrontmatter,
	options: BasesFilterDefaultOptions
): void {
	if (typeof filter === "string") {
		applyFilterRuleDefault(filter, defaults, options);
		return;
	}
	if (!isRecord(filter)) return;
	if (Array.isArray(filter.and)) {
		for (const child of filter.and) collectFilterDefaults(child, defaults, options);
		return;
	}

	const filterGroup = filter as BasesFilterLike;
	const children = Array.isArray(filterGroup.filters) ? filterGroup.filters : [];
	if (children.length > 0) {
		if (filterGroup.conjunction !== undefined && filterGroup.conjunction !== "and") {
			return;
		}

		for (const child of children) {
			collectFilterDefaults(child, defaults, options);
		}
		return;
	}

	const ruleText = isRecord(filterGroup.rule) ? filterGroup.rule.text : undefined;
	if (typeof ruleText === "string") {
		applyFilterRuleDefault(ruleText, defaults, options);
	}
}

export function inferBasesCreationFolder(config: unknown): string | undefined {
	const folders: string[] = [];
	const visit = (filter: unknown): void => {
		if (typeof filter === "string") {
			const match = filter.trim().match(/^file\.inFolder\("((?:\\.|[^"\\])*)"\)$/);
			if (match) folders.push(decodeQuotedValue(match[1]).replace(/^\/+|\/+$/g, ""));
			return;
		}
		if (!isRecord(filter)) return;
		if (Array.isArray(filter.and)) { filter.and.forEach(visit); return; }
		if (filter.conjunction !== undefined && filter.conjunction !== "and") return;
		if (Array.isArray(filter.filters)) filter.filters.forEach(visit);
		if (isRecord(filter.rule)) visit(filter.rule.text);
	};
	if (!isRecord(config)) return undefined;
	if (isRecord(config.query)) visit(config.query.filters);
	visit(config.filters);
	const deepest = folders.sort((first, second) => second.length - first.length)[0];
	if (deepest === undefined || deepest.split("/").some((part) => part === "." || part === "..")) return undefined;
	return folders.every((folder) => !folder || deepest === folder || deepest.startsWith(`${folder}/`)) ? deepest : undefined;
}

function applyFilterRuleDefault(
	ruleText: string,
	defaults: BasesCreateFileFrontmatter,
	options: BasesFilterDefaultOptions
): void {
	const trimmedRule = ruleText.trim();

	const tagMatch = trimmedRule.match(/^file\.hasTag\("((?:\\.|[^"\\])*)"\)$/);
	if (tagMatch) {
		const tag = decodeQuotedValue(tagMatch[1]);
		if (tag !== options.taskTag) {
			addFrontmatterDefault(defaults, "tags", tag, options.fieldMapper);
		}
		return;
	}

	const todayMatch = trimmedRule.match(
		/^([^()]+?|date\([^()]+\))\s*==\s*(?:today\(\s*\)|date\(\s*today\(\s*\)\s*\))$/
	);
	if (todayMatch) {
		const expression = todayMatch[1];
		const property = normalizeFilterProperty(
			expression.match(/^date\((.+)\)$/)?.[1] ?? expression,
			options
		);
		if (
			property === options.fieldMapper.toUserField("scheduled") ||
			property === options.fieldMapper.toUserField("due")
		) {
			// Bases evaluates today() in Obsidian's local timezone.
			addFrontmatterDefault(defaults, property, format(new Date(), "yyyy-MM-dd"), options.fieldMapper);
		}
		return;
	}

	const equalityMatch = trimmedRule.match(/^(.+?)\s*==\s*"((?:\\.|[^"\\])*)"$/);
	if (equalityMatch) {
		const property = normalizeFilterProperty(equalityMatch[1], options);
		if (property) {
			addFrontmatterDefault(
				defaults,
				property,
				decodeQuotedValue(equalityMatch[2]),
				options.fieldMapper
			);
		}
		return;
	}

	const containsMatch = trimmedRule.match(/^(.+?)\.contains\("((?:\\.|[^"\\])*)"\)$/);
	if (containsMatch) {
		const property = normalizeFilterProperty(containsMatch[1], options);
		if (property) {
			addFrontmatterDefault(
				defaults,
				property,
				decodeQuotedValue(containsMatch[2]),
				options.fieldMapper
			);
		}
		return;
	}

	const currentFileContainsMatch = trimmedRule.match(
		/^(.+?)\.contains\(this\.file\.asLink\(\)\)$/
	);
	if (currentFileContainsMatch) {
		let expression = currentFileContainsMatch[1].trim();
		// Only unwrap the link normalization we generate ourselves. Arbitrary
		// map/filter transformations do not imply a writable source default.
		const normalization = `.map(${formatProjectEntryLinkExpression("value")})`;
		if (expression.endsWith(normalization)) {
			expression = expression.slice(0, -normalization.length)
				.replace(/^file\.hasLink\(this\.file\)\s*&&\s*/, "");
		}
		const property = normalizeFilterProperty(expression, options);
		const currentFileLink = resolveCurrentFileLink(options.currentFileLink);
		if (property && currentFileLink) {
			addFrontmatterDefault(defaults, property, currentFileLink, options.fieldMapper);
		}
	}
}

function resolveCurrentFileLink(
	currentFileLink: BasesFilterDefaultOptions["currentFileLink"]
): string | null {
	return typeof currentFileLink === "function" ? currentFileLink() : currentFileLink ?? null;
}

function normalizeFilterProperty(
	propertyExpression: string,
	options: BasesFilterDefaultOptions
): string | null {
	let property = propertyExpression.trim();


	const listMatch = property.match(/^list\((.+)\)$/);
	if (listMatch) {
		property = listMatch[1].trim();
	}
	property = property.replace(/^(note|task)\./, "");

	if (property === "tags" || property === "file.tags") {
		return "tags";
	}

	for (const field of CORE_FILTER_DEFAULT_FIELDS) {
		const userField = options.fieldMapper.toUserField(field);
		if (property === field || property === userField) {
			return userField;
		}
	}

	if (options.userFields?.some((field) => field.key === property)) {
		return property;
	}

	return null;
}

const CORE_FILTER_DEFAULT_FIELDS = [
	"title",
	"status",
	"priority",
	"due",
	"scheduled",
	"contexts",
	"projects",
	"timeEstimate",
	"completedDate",
	"dateCreated",
	"recurrence",
	"blockedBy",
] as const satisfies readonly FieldMappingKey[];

function addFrontmatterDefault(
	defaults: BasesCreateFileFrontmatter,
	property: string,
	value: string,
	fieldMapper: TaskCreationFieldMapper
): void {
	const listFields = new Set([
		"tags",
		fieldMapper.toUserField("contexts"),
		fieldMapper.toUserField("projects"),
		fieldMapper.toUserField("blockedBy"),
	]);

	if (!listFields.has(property)) {
		if (defaults[property] === undefined) {
			defaults[property] = value;
		}
		return;
	}

	const existing = defaults[property];
	const values = Array.isArray(existing)
		? existing.filter((item): item is string => typeof item === "string")
		: typeof existing === "string"
			? [existing]
			: [];
	if (!values.includes(value)) {
		defaults[property] = [...values, value];
	}
}

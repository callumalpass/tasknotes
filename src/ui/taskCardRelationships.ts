import { TFile, type App } from "obsidian";
import type { TaskDependency, TaskInfo } from "../types";
import { normalizeDependencyEntry, resolveDependencyEntry } from "../utils/dependencyUtils";
import { stringifyUnknown } from "../utils/stringUtils";

export interface ActiveBlockedByContext {
	app?: App;
	dependencyCache?: {
		getActiveBlockingTaskPaths?: (taskPath: string) => string[];
	};
	fieldMapper?: {
		toUserField?: (field: "status") => string;
	};
	statusManager?: {
		isCompletedStatus?: (status: string) => boolean;
	};
	cacheManager?: {
		getCachedTaskInfoSync?: (path: string) => TaskInfo | null;
	};
}

export type ExpandedRelationshipFilterMode = "inherit" | "show-all";

export interface TaskCardRelationshipOptions {
	useRelationshipsSubtaskSort?: boolean;
	expandedRelationshipFilterMode?: ExpandedRelationshipFilterMode;
	resolveExpandedRelationshipFilterMode?: () => ExpandedRelationshipFilterMode;
	expandedRelationshipTaskPaths?: ReadonlySet<string>;
	expandedRelationshipTaskOrder?: ReadonlyMap<string, number>;
}

export function parseExpandedRelationshipFilterMode(
	value: unknown
): ExpandedRelationshipFilterMode {
	if (typeof value === "number") {
		return value === 1 ? "show-all" : "inherit";
	}

	const normalized = stringifyUnknown(value)
		.trim()
		.toLowerCase()
		.replace(/^['"]|['"]$/g, "")
		.replace(/[_\s]+/g, "-");

	if (normalized === "show-all" || normalized === "1") {
		return "show-all";
	}

	if (normalized === "inherit" || normalized === "0") {
		return "inherit";
	}

	return "inherit";
}

export function filterExpandedRelationshipTasks(
	tasks: TaskInfo[],
	options: TaskCardRelationshipOptions = {}
): TaskInfo[] {
	const filterMode = parseExpandedRelationshipFilterMode(
		options.resolveExpandedRelationshipFilterMode?.() ?? options.expandedRelationshipFilterMode
	);
	if (filterMode !== "inherit") {
		return tasks;
	}

	const allowedTaskPaths = options.expandedRelationshipTaskPaths;
	if (!allowedTaskPaths) {
		return tasks;
	}

	return tasks.filter((relatedTask) => allowedTaskPaths.has(relatedTask.path));
}

export function sortExpandedRelationshipTasks(
	tasks: TaskInfo[],
	options: TaskCardRelationshipOptions = {},
	sortTasks: (tasks: TaskInfo[]) => TaskInfo[]
): TaskInfo[] {
	const taskOrder = options.expandedRelationshipTaskOrder;
	if (!taskOrder || taskOrder.size === 0) {
		return sortTasks([...tasks]);
	}

	const ranked: TaskInfo[] = [];
	const unranked: TaskInfo[] = [];
	for (const task of tasks) {
		if (taskOrder.has(task.path)) {
			ranked.push(task);
		} else {
			unranked.push(task);
		}
	}

	ranked.sort((a, b) => {
		const aOrder = taskOrder.get(a.path);
		const bOrder = taskOrder.get(b.path);
		if (aOrder === undefined || bOrder === undefined) {
			return 0;
		}
		return aOrder - bOrder;
	});

	return [...ranked, ...sortTasks([...unranked])];
}

export function getBlockedByTaskPaths(task: TaskInfo, app: App): string[] {
	const entries = Array.isArray(task.blockedBy)
		? (task.blockedBy as Array<TaskDependency | string>)
		: [];
	const paths = new Set<string>();

	for (const entry of entries) {
		const normalized = normalizeDependencyEntry(entry);
		if (!normalized) continue;

		const resolved = resolveDependencyEntry(app, task.path, normalized);
		const path = resolved?.path || normalized.uid;
		if (path) {
			paths.add(path);
		}
	}

	return Array.from(paths);
}

function isBlockerTaskCompleted(path: string, context: ActiveBlockedByContext): boolean {
	if (typeof context.statusManager?.isCompletedStatus !== "function") {
		return false;
	}

	const file = context.app?.vault?.getAbstractFileByPath?.(path);
	if (file instanceof TFile) {
		const frontmatter = context.app?.metadataCache?.getFileCache?.(file)?.frontmatter;
		if (frontmatter && typeof frontmatter === "object") {
			const statusField = context.fieldMapper?.toUserField?.("status") || "status";
			const status = (frontmatter as Record<string, unknown>)[statusField];
			if (
				typeof status === "string" ||
				typeof status === "number" ||
				typeof status === "boolean"
			) {
				return context.statusManager.isCompletedStatus(String(status));
			}
		}
	}

	const cachedBlocker = context.cacheManager?.getCachedTaskInfoSync?.(path);
	if (cachedBlocker?.status) {
		return context.statusManager.isCompletedStatus(cachedBlocker.status);
	}

	return false;
}

export function getActiveBlockedByTaskPaths(
	task: TaskInfo,
	context: ActiveBlockedByContext
): string[] {
	if (task.isBlocked === false) {
		return [];
	}

	if (
		typeof context.dependencyCache?.getActiveBlockingTaskPaths === "function" &&
		task.path
	) {
		return context.dependencyCache.getActiveBlockingTaskPaths(task.path);
	}

	if (!Array.isArray(task.blockedBy) || task.blockedBy.length === 0) {
		return [];
	}

	if (!context.app?.metadataCache?.getFirstLinkpathDest) {
		const fallbackPaths = new Set<string>();
		for (const entry of task.blockedBy as Array<TaskDependency | string>) {
			const normalized = normalizeDependencyEntry(entry);
			if (normalized?.uid) {
				fallbackPaths.add(normalized.uid);
			}
		}
		return Array.from(fallbackPaths).filter((path) => !isBlockerTaskCompleted(path, context));
	}

	return getBlockedByTaskPaths(task, context.app).filter(
		(path) => !isBlockerTaskCompleted(path, context)
	);
}

export function hasUnresolvedBlockedBy(task: TaskInfo, app: App): boolean {
	const entries = Array.isArray(task.blockedBy) ? task.blockedBy : [];
	return entries.some((entry) => {
		const normalized = normalizeDependencyEntry(entry);
		return normalized !== null && !resolveDependencyEntry(app, task.path, normalized);
	});
}

export interface DependencyConstraintSource {
	getStartBlockingPredecessorPaths(taskPath: string): string[];
	getFinishBlockingPredecessorPaths(taskPath: string): string[];
}

export function getStartBlockingTaskPaths(
	task: TaskInfo,
	cache: DependencyConstraintSource | undefined
): string[] {
	return cache ? cache.getStartBlockingPredecessorPaths(task.path) : [];
}

export function getFinishBlockingTaskPaths(
	task: TaskInfo,
	cache: DependencyConstraintSource | undefined
): string[] {
	return cache ? cache.getFinishBlockingPredecessorPaths(task.path) : [];
}

export type BlockedConstraintState = "start" | "finish" | "released" | "none";

export interface BlockedConstraintInfo {
	state: BlockedConstraintState;
	count: number;
}

export interface BlockedConstraintContext extends ActiveBlockedByContext {
	app: App;
	dependencyCache?: DependencyConstraintSource &
		NonNullable<ActiveBlockedByContext["dependencyCache"]>;
}

/**
 * Start-blocked wins over finish-blocked. The count is the open predecessors holding that endpoint;
 * a given cache decides them over the task's own flags, which may predate a status change.
 * Released and unresolved-link states count every listed dependency.
 */
export function resolveBlockedConstraint(
	task: TaskInfo,
	context: BlockedConstraintContext
): BlockedConstraintInfo {
	const existence = getBlockedByTaskPaths(task, context.app);
	if (existence.length === 0) {
		return { state: "none", count: 0 };
	}
	const { dependencyCache } = context;
	if (dependencyCache) {
		const startConstraining = getStartBlockingTaskPaths(task, dependencyCache).length;
		if (startConstraining > 0) {
			return { state: "start", count: startConstraining };
		}
		const finishConstraining = getFinishBlockingTaskPaths(task, dependencyCache).length;
		if (finishConstraining > 0) {
			return { state: "finish", count: finishConstraining };
		}
	} else {
		const open = getActiveBlockedByTaskPaths(task, context).length;
		if (open > 0) {
			const state = task.finishBlocked && !task.startBlocked ? "finish" : "start";
			return { state, count: open };
		}
	}
	// A dependency whose link does not resolve cannot be confirmed released.
	if (hasUnresolvedBlockedBy(task, context.app)) {
		return { state: "start", count: existence.length };
	}
	return { state: "released", count: existence.length };
}

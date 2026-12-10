import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { App } from "obsidian";
import type TaskNotesPlugin from "../../src/main";
import { FieldMapper } from "../../src/core/FieldMapper";
import { StatusManager } from "../../src/services/StatusManager";
import { DEFAULT_FIELD_MAPPING, DEFAULT_SETTINGS } from "../../src/settings/defaults";
import type { StatusCategory, StatusConfig, TaskDependency } from "../../src/types";
import { renderTaskCardSecondaryBadges } from "../../src/ui/taskCardSecondaryBadges";
import { DependencyCache } from "../../src/utils/DependencyCache";
import { TaskManager } from "../../src/utils/TaskManager";
import { observeTranslation } from "../helpers/real-i18n";
import { App as MockApp, MockObsidian } from "../helpers/obsidian-runtime";

type Reltype = NonNullable<TaskDependency["reltype"]>;

interface BoardTask {
	title: string;
	status: string;
	blockedBy?: Array<{ title: string; reltype: Reltype }>;
}

const NOT_STARTED: StatusCategory = "planned";
const STARTED: StatusCategory = "in-progress";
const COMPLETED: StatusCategory = "completed";

function status(value: string, category: StatusCategory, order: number): StatusConfig {
	return {
		id: value,
		value,
		label: value,
		color: "#808080",
		isCompleted: category === "completed",
		category,
		order,
		autoArchive: false,
		autoArchiveDelay: 5,
	};
}

function frontmatterOf(task: BoardTask): string {
	const lines = ["---", `title: ${task.title}`, "tags: [task]", `status: ${task.status}`];
	if (task.blockedBy?.length) {
		lines.push("blockedBy:");
		for (const dependency of task.blockedBy) {
			lines.push(`  - uid: '[[${dependency.title}]]'`, `    reltype: ${dependency.reltype}`);
		}
	}
	return [...lines, "---", ""].join("\n");
}

function statuses(categories: Record<string, StatusCategory>): StatusConfig[] {
	return Object.entries(categories).map(([value, category], order) =>
		status(value, category, order)
	);
}

async function taskBoard(options: { statuses: StatusConfig[]; tasks: BoardTask[] }) {
	const app = new MockApp() as unknown as App;
	const pathOf = (title: string) => `Tasks/${title}.md`;
	for (const task of options.tasks) {
		MockObsidian.createTestFile(pathOf(task.title), frontmatterOf(task));
	}
	app.metadataCache.getFirstLinkpathDest = jest.fn((linkpath: string) =>
		app.vault.getAbstractFileByPath(pathOf(linkpath))
	) as never;

	const settings = {
		...DEFAULT_SETTINGS,
		customStatuses: options.statuses,
		taskIdentificationMethod: "tag" as const,
		taskTag: "task",
		excludedFolders: "",
		storeTitleInFilename: false,
	};
	const mapper = new FieldMapper(DEFAULT_FIELD_MAPPING);
	const statusManager = new StatusManager(options.statuses);
	const manager = new TaskManager(app, settings, mapper);
	const dependencyCache = new DependencyCache(app, {} as never, mapper, statusManager, (fm) =>
		manager.isTaskFile(fm)
	);
	manager.setDependencyCache(dependencyCache);

	const plugin = {
		settings: { showExpandableSubtasks: true, expandSubtasksByDefault: false },
		app,
		dependencyCache,
		i18n: { translate: observeTranslation("en") },
		projectSubtasksService: {
			isTaskUsedAsProjectSync: () => false,
			isTaskUsedAsProject: async () => false,
		},
		expandedProjectsService: { isExpanded: () => false, toggle: () => true },
	} as unknown as TaskNotesPlugin;

	return {
		async blockedBadgeOf(title: string): Promise<string | null> {
			const task = await manager.getTaskInfo(pathOf(title));
			if (!task) throw new Error(`no task note titled ${title}`);
			const card = document.body.createDiv({ cls: "task-card" });
			renderTaskCardSecondaryBadges({
				card,
				badgesContainer: card.createDiv({ cls: "task-card__badges" }),
				task,
				plugin,
				hasDetails: false,
				propertyOptions: {},
				handlers: {
					toggleSubtasks: async () => undefined,
					toggleBlockingTasks: async () => undefined,
					toggleBlockedByTasks: async () => undefined,
				},
			});
			return (
				card.querySelector(".task-card__blocked-toggle")?.getAttribute("aria-label") ?? null
			);
		},

		recategorise(statusValue: string, category: StatusCategory): void {
			settings.customStatuses = settings.customStatuses.map((existing) =>
				existing.value === statusValue
					? status(existing.value, category, existing.order)
					: existing
			);
			statusManager.updateStatuses(settings.customStatuses);
			dependencyCache.updateConfig(settings);
		},
	};
}

describe("blocking follows each dependency's relationship type", () => {
	beforeEach(() => {
		MockObsidian.reset();
		document.body.innerHTML = "";
	});

	it("shows Blocked · start on a start-to-start successor of a task that has not started", async () => {
		const board = await taskBoard({
			statuses: statuses({ todo: NOT_STARTED, doing: NOT_STARTED, done: COMPLETED }),
			tasks: [
				{ title: "Build", status: "doing" },
				{
					title: "Docs",
					status: "todo",
					blockedBy: [{ title: "Build", reltype: "STARTTOSTART" }],
				},
			],
		});

		expect(await board.blockedBadgeOf("Docs")).toBe("Blocked · start (1)");
	});

	it("releases the start-to-start successor once the predecessor's status counts as Started", async () => {
		const board = await taskBoard({
			statuses: statuses({ todo: NOT_STARTED, doing: NOT_STARTED, done: COMPLETED }),
			tasks: [
				{ title: "Build", status: "doing" },
				{
					title: "Docs",
					status: "todo",
					blockedBy: [{ title: "Build", reltype: "STARTTOSTART" }],
				},
			],
		});
		expect(await board.blockedBadgeOf("Docs")).toBe("Blocked · start (1)");

		board.recategorise("doing", STARTED);

		expect(await board.blockedBadgeOf("Docs")).toBe("Dependencies (1)");
	});

	it("shows Blocked · finish on a finish-to-finish successor of a started, unfinished task", async () => {
		const board = await taskBoard({
			statuses: statuses({ todo: NOT_STARTED, doing: STARTED, done: COMPLETED }),
			tasks: [
				{ title: "Review", status: "doing" },
				{
					title: "Publish",
					status: "todo",
					blockedBy: [{ title: "Review", reltype: "FINISHTOFINISH" }],
				},
			],
		});

		expect(await board.blockedBadgeOf("Publish")).toBe("Blocked · finish (1)");
	});
});

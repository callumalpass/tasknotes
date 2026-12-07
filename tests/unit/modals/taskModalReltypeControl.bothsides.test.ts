import type { App } from "obsidian";
import { Menu } from "obsidian";

const mockNotes = new Map<string, unknown>();
jest.mock("../../../src/ui/taskMutationUndo", () => ({
	captureTaskUndo: async (
		_plugin: unknown,
		task: { path: string },
		operation: () => Promise<unknown>
	) => {
		const before = mockNotes.get(task.path);
		return {
			task: await operation(),
			undo: async () => {
				mockNotes.set(task.path, before);
			},
		};
	},
}));
jest.mock("../../../src/ui/taskPropertyPickers", () => ({ showTaskUndo: jest.fn() }));
jest.mock("../../../src/modals/taskModalTaskSelector", () => ({
	openTaskModalTaskSelector: jest.fn(
		async (options: { onSelect: (task: { path: string }) => void }) =>
			options.onSelect({ path: "Tasks/Added.md" })
	),
}));
const mockLagDialogs: Array<{ current: unknown; onSave: (gap: string | undefined) => void }> = [];
jest.mock("../../../src/modals/DependencyLagModal", () => ({
	DependencyLagModal: jest.fn(
		(_app: unknown, _translate: unknown, current: unknown, onSave: (gap: string | undefined) => void) => ({
			open: () => mockLagDialogs.push({ current, onSave }),
		})
	),
}));

import { createI18nService } from "../../../src/i18n";
import { TaskEditModal } from "../../../src/modals/TaskEditModal";
import {
	type DependencyItem,
	type DependencyListSide,
	type DependencyReltypeControls,
	renderDependencyList,
} from "../../../src/modals/taskModalDependencies";
import { TaskService } from "../../../src/services/TaskService";
import type { TaskDependency, TaskDependencyRelType, TaskInfo } from "../../../src/types";
import { showTaskUndo } from "../../../src/ui/taskPropertyPickers";
import { MockObsidian } from "../../helpers/obsidian-runtime";
import { englishText } from "../../helpers/real-i18n";

interface MockMenuItem {
	setTitle: jest.Mock;
	setChecked: jest.Mock;
	setDisabled: jest.Mock;
	onClick: jest.Mock;
}

interface OpenedMenu {
	titles: string[];
	checked: string[];
	pick: (title: string) => void;
	lagItem: MockMenuItem;
}

function unresolvedRow(name: string, reltype: TaskDependencyRelType, gap?: string): DependencyItem {
	const uid = `[[${name}]]`;
	return { dependency: gap ? { uid, reltype, gap } : { uid, reltype }, name, unresolved: true };
}

async function renderRows(
	items: DependencyItem[],
	side?: DependencyListSide,
	handlers: Partial<DependencyReltypeControls> = {}
): Promise<HTMLElement> {
	const listEl = document.createElement("div");
	await renderDependencyList({
		plugin: {} as never,
		listEl,
		items,
		linkServices: {} as never,
		translate: englishText,
		onRemove: jest.fn(),
		reltypeControls: side
			? { side, onReltypeChange: jest.fn(), onGapChange: jest.fn(), ...handlers }
			: undefined,
	});
	return listEl;
}

function reltypeButtons(root: ParentNode): HTMLButtonElement[] {
	return Array.from(root.querySelectorAll<HTMLButtonElement>("button.task-dependency-reltype"));
}

function reltypeLabel(root: ParentNode, row = 0): string | null {
	const button = reltypeButtons(root)[row];
	if (!button) return null;
	const label = button.querySelector(".task-dependency-reltype__label")?.textContent ?? "";
	const lag = button.querySelector(".task-dependency-reltype__lag")?.textContent ?? "";
	return lag ? `${label} ${lag}` : label;
}

function openMenu(root: ParentNode, row = 0): OpenedMenu {
	reltypeButtons(root)[row].click();
	const menuMock = jest.mocked(Menu);
	const menu = menuMock.mock.results[menuMock.mock.results.length - 1].value as {
		items: Array<MockMenuItem | { type: "separator" }>;
	};
	const entries = menu.items.filter((item): item is MockMenuItem => !("type" in item));
	const reltypeItems = entries.slice(0, 4);
	const title = (item: MockMenuItem) => {
		const fragment = item.setTitle.mock.calls[0][0] as DocumentFragment;
		return Array.from(fragment.children, (line) => line.textContent).join(" · ");
	};
	return {
		titles: reltypeItems.map(title),
		checked: reltypeItems.filter((item) => item.setChecked.mock.calls[0][0]).map(title),
		pick: (wanted) => {
			const item = reltypeItems.find((candidate) => title(candidate) === wanted);
			if (!item) throw new Error(`No menu item titled ${wanted}`);
			(item.onClick.mock.calls[0][0] as () => void)();
		},
		lagItem: entries[4],
	};
}

function setLag(root: ParentNode, gap: string | undefined, row = 0): void {
	const { lagItem } = openMenu(root, row);
	(lagItem.onClick.mock.calls[0][0] as () => void)();
	mockLagDialogs[mockLagDialogs.length - 1].onSave(gap);
}

const BLOCKED_BY_TITLES = {
	FINISHTOSTART: "Finish-to-start · This can't start until that finishes",
	STARTTOSTART: "Start-to-start · This can't start until that starts",
	FINISHTOFINISH: "Finish-to-finish · This can't finish until that finishes",
	STARTTOFINISH: "Start-to-finish · This can't finish until that starts",
} as const;

const BLOCKING_TITLES = {
	FINISHTOSTART: "Finish-to-start · They can't start until this finishes",
	STARTTOSTART: "Start-to-start · They can't start until this starts",
	FINISHTOFINISH: "Finish-to-finish · They can't finish until this finishes",
	STARTTOFINISH: "Start-to-finish · They can't finish until this starts",
} as const;

function meaningOf(title: string): string {
	return title.split(" · ")[1];
}

beforeEach(() => {
	jest.mocked(Menu).mockClear();
	mockLagDialogs.length = 0;
});

describe("dependency row relationship control", () => {
	it("renders no relationship control when advanced dependency types are off", async () => {
		const listEl = await renderRows([unresolvedRow("Design", "STARTTOSTART", "P2D")]);

		expect(listEl.querySelectorAll(".task-project-item")).toHaveLength(1);
		expect(listEl.querySelector(".task-project-item--with-reltype")).toBeNull();
		expect(reltypeButtons(listEl)).toHaveLength(0);
		expect(listEl.querySelector("select, input")).toBeNull();
	});

	it("renders no form fields in the row itself", async () => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", "P2D")], "blocked-by");

		expect(listEl.querySelector("select, input")).toBeNull();
	});

	it("puts the relationship button between the task and its remove button", async () => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART")], "blocked-by");
		const item = listEl.querySelector(".task-project-item") as HTMLElement;

		expect(item.classList.contains("task-project-item--with-reltype")).toBe(true);
		expect(Array.from(item.children).map((child) => child.classList[0])).toEqual([
			"task-project-info",
			"task-dependency-reltype",
			"task-project-remove",
		]);
		expect(item.querySelector(".tn-task-modal__task-row-placeholder")).not.toBeNull();
	});

	it.each([
		["FINISHTOSTART", undefined, "Finish-to-start"],
		["STARTTOSTART", "P2D", "Start-to-start +2d"],
		["FINISHTOFINISH", "P1W", "Finish-to-finish +1w"],
		["STARTTOFINISH", "PT4H", "Start-to-finish +4h"],
		["FINISHTOSTART", "P1DT2H", "Finish-to-start P1DT2H"],
	] as const)("labels a %s row with lag %s as '%s'", async (reltype, gap, label) => {
		const listEl = await renderRows([unresolvedRow("Design", reltype, gap)], "blocked-by");

		expect(reltypeLabel(listEl)).toBe(label);
	});

	it.each([
		["blocked-by", BLOCKED_BY_TITLES],
		["blocking", BLOCKING_TITLES],
	] as const)("names the stored type's meaning for a %s row", async (side, titles) => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOFINISH")], side);

		expect(reltypeButtons(listEl)[0].getAttribute("aria-label")).toBe(meaningOf(titles.FINISHTOFINISH));
	});

	it.each([
		["blocked-by", BLOCKED_BY_TITLES],
		["blocking", BLOCKING_TITLES],
	] as const)("offers the four types for a %s row in a fixed order, checking the stored one", async (side, titles) => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOFINISH")], side);

		const menu = openMenu(listEl);

		expect(menu.titles).toEqual(Object.values(titles));
		expect(menu.checked).toEqual([titles.FINISHTOFINISH]);
	});

	it("reports the type picked on a row and relabels that row in place", async () => {
		const onReltypeChange = jest.fn();
		const listEl = await renderRows(
			[unresolvedRow("Design", "FINISHTOSTART"), unresolvedRow("Review", "FINISHTOSTART")],
			"blocked-by",
			{ onReltypeChange }
		);
		const button = reltypeButtons(listEl)[1];

		openMenu(listEl, 1).pick(BLOCKED_BY_TITLES.STARTTOFINISH);

		expect(onReltypeChange).toHaveBeenCalledWith(1, "STARTTOFINISH");
		expect(reltypeButtons(listEl)[1]).toBe(button);
		expect(reltypeLabel(listEl, 1)).toBe("Start-to-finish");
		expect(reltypeLabel(listEl, 0)).toBe("Finish-to-start");
	});

	it("reports nothing when the stored type is picked again", async () => {
		const onReltypeChange = jest.fn();
		const listEl = await renderRows([unresolvedRow("Design", "STARTTOSTART")], "blocked-by", {
			onReltypeChange,
		});

		openMenu(listEl).pick(BLOCKED_BY_TITLES.STARTTOSTART);

		expect(onReltypeChange).not.toHaveBeenCalled();
	});

	it.each([
		[undefined, null],
		["P2D", { value: 2, unit: "days" }],
		["P1W", { value: 1, unit: "weeks" }],
		["PT4H", { value: 4, unit: "hours" }],
	] as const)("opens the lag dialog on a lag of %s", async (gap, current) => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", gap)], "blocked-by");

		const { lagItem } = openMenu(listEl);
		(lagItem.onClick.mock.calls[0][0] as () => void)();

		expect(lagItem.setTitle).toHaveBeenCalledWith("Set lag…");
		expect(mockLagDialogs.map((dialog) => dialog.current)).toEqual([current]);
	});

	it("reports the lag saved in the dialog and shows it on the row", async () => {
		const onGapChange = jest.fn();
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", "P2D")], "blocked-by", {
			onGapChange,
		});

		setLag(listEl, "P3W");
		expect(reltypeLabel(listEl)).toBe("Finish-to-start +3w");
		setLag(listEl, undefined);

		expect(onGapChange.mock.calls).toEqual([
			[0, "P3W"],
			[0, undefined],
		]);
		expect(reltypeLabel(listEl)).toBe("Finish-to-start");
	});

	it("shows a lag it cannot compose as a disabled menu entry instead of the lag dialog", async () => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", "P1DT2H")], "blocked-by");

		const { lagItem } = openMenu(listEl);

		expect(lagItem.setTitle).toHaveBeenCalledWith("Custom offset: P1DT2H");
		expect(lagItem.setDisabled).toHaveBeenCalledWith(true);
		expect(lagItem.onClick).not.toHaveBeenCalled();
	});

	it("ignores a control on a row that a newer render is replacing", async () => {
		const onReltypeChange = jest.fn();
		let releaseLookup: (task: null) => void = () => undefined;
		const lookup = new Promise<null>((resolve) => {
			releaseLookup = resolve;
		});
		const listEl = document.createElement("div");
		const options = {
			plugin: { cacheManager: { getCachedTaskInfo: () => lookup } } as never,
			listEl,
			items: [unresolvedRow("Design", "FINISHTOSTART")],
			linkServices: {} as never,
			translate: englishText,
			onRemove: jest.fn(),
			reltypeControls: {
				side: "blocked-by" as const,
				onReltypeChange,
				onGapChange: jest.fn(),
			},
		};
		await renderDependencyList(options);
		const staleMenu = openMenu(listEl);

		const replacement = renderDependencyList({
			...options,
			items: [{ ...unresolvedRow("Review", "FINISHTOSTART"), path: "Review.md", unresolved: false }],
		});
		staleMenu.pick(BLOCKED_BY_TITLES.STARTTOSTART);
		releaseLookup(null);
		await replacement;

		expect(onReltypeChange).not.toHaveBeenCalled();
	});
});

describe("task edit dialog reltype and gap", () => {
	const editedPath = "Tasks/Write report.md";
	const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
	let app: App;

	function note(path: string, blockedBy?: TaskDependency[]): TaskInfo {
		const task: TaskInfo = {
			title: path.replace(/^Tasks\//, "").replace(/\.md$/, ""),
			status: "open",
			priority: "normal",
			path,
			archived: false,
			contexts: [],
			projects: [],
			tags: [],
			...(blockedBy ? { blockedBy } : {}),
		};
		MockObsidian.createTestFile(path, "");
		(app.metadataCache as unknown as { setCache: (path: string, cache: unknown) => void }).setCache(
			path,
			{ frontmatter: { title: task.title } }
		);
		mockNotes.set(path, task);
		return task;
	}

	function storedNote(path: string): TaskInfo {
		return mockNotes.get(path) as TaskInfo;
	}

	async function openDialog(task: TaskInfo, enableAdvancedDependencyTypes = true) {
		const plugin = {
			app,
			i18n: createI18nService(),
			settings: {
				taskIdentificationMethod: "property",
				taskTag: "task",
				userFields: [],
				useFrontmatterMarkdownLinks: false,
				enableAdvancedDependencyTypes,
			},
			cacheManager: {
				isTaskFile: () => true,
				getTaskInfo: jest.fn(async (path: string) => mockNotes.get(path) ?? null),
				getCachedTaskInfo: jest.fn(async () => null),
				getCachedTaskInfoSync: jest.fn((path: string) => mockNotes.get(path) ?? null),
			},
		} as Record<string, unknown>;
		const taskService = new TaskService(plugin as never);
		const updateTask = jest
			.spyOn(taskService, "updateTask")
			.mockImplementation(async (original, updates) => {
				const updated = { ...original, ...updates } as TaskInfo;
				mockNotes.set(original.path, updated);
				return updated;
			});
		plugin.taskService = taskService;

		const modal = new TaskEditModal(app, plugin as never, { task });
		const internals = modal as unknown as {
			initializeSubtasks: jest.Mock;
			blockedByItems: DependencyItem[];
			blockingItems: DependencyItem[];
			blockedByList: HTMLElement;
			blockingList: HTMLElement;
			renderDependencyLists: () => void;
			hasUnsavedChanges: () => boolean;
			openBlockedBySelector: () => Promise<void>;
			addBlockingTaskFromPath: (path: string) => void;
		};
		internals.initializeSubtasks = jest.fn().mockResolvedValue(undefined);
		await modal.initializeFormData();
		internals.blockedByList = document.body.createDiv();
		internals.blockingList = document.body.createDiv();
		internals.renderDependencyLists();
		await flush();
		return { modal, internals, updateTask };
	}

	beforeEach(() => {
		MockObsidian.reset();
		app = MockObsidian.createMockApp() as unknown as App;
		mockNotes.clear();
		document.body.empty();
		jest.mocked(showTaskUndo).mockClear();
	});

	it("shows no relationship control on either list when advanced dependency types are off", async () => {
		note("Tasks/Design.md");
		note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "STARTTOSTART", gap: "P2D" }]);
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOFINISH", gap: "P1W" }]);
		task.blocking = ["Tasks/Publish.md"];

		const { internals } = await openDialog(task, false);

		expect(document.querySelectorAll(".task-project-item")).toHaveLength(2);
		expect(reltypeButtons(document)).toHaveLength(0);
		expect(internals.blockedByList.querySelector("select, input")).toBeNull();
		expect(internals.blockingList.querySelector("select, input")).toBeNull();
	});

	it("shows a blocked-by row's stored type and lag", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOFINISH", gap: "P1W" }]);

		const { internals } = await openDialog(task);

		expect(reltypeLabel(internals.blockedByList)).toBe("Finish-to-finish +1w");
		expect(reltypeButtons(internals.blockedByList)[0].getAttribute("aria-label")).toBe(
			meaningOf(BLOCKED_BY_TITLES.FINISHTOFINISH)
		);
	});

	it("shows a blocking row's type and lag as stored on the blocked task", async () => {
		note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "STARTTOSTART", gap: "P2D" }]);
		const task = note(editedPath);
		task.blocking = ["Tasks/Publish.md"];

		const { internals } = await openDialog(task);

		expect(reltypeLabel(internals.blockingList)).toBe("Start-to-start +2d");
		expect(reltypeButtons(internals.blockingList)[0].getAttribute("aria-label")).toBe(
			meaningOf(BLOCKING_TITLES.STARTTOSTART)
		);
	});

	it("writes a changed blocked-by type to the edited task", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART", gap: "P2D" }]);
		const { modal, internals, updateTask } = await openDialog(task);

		openMenu(internals.blockedByList).pick(BLOCKED_BY_TITLES.STARTTOSTART);
		await flush();
		await modal.handleSave();

		expect(reltypeLabel(internals.blockedByList)).toBe("Start-to-start +2d");
		expect(updateTask).toHaveBeenCalledTimes(1);
		expect(updateTask.mock.calls[0][1].blockedBy).toEqual([
			{ uid: "Design", reltype: "STARTTOSTART", gap: "P2D" },
		]);
	});

	it("writes a changed blocking type to the blocked task, leaving the edited task alone", async () => {
		note("Tasks/Publish.md", [
			{ uid: "[[Write report]]", reltype: "FINISHTOSTART", gap: "P2D" },
			{ uid: "[[Other]]", reltype: "STARTTOSTART" },
		]);
		const task = note(editedPath);
		task.blocking = ["Tasks/Publish.md"];
		const { modal, internals, updateTask } = await openDialog(task);

		openMenu(internals.blockingList).pick(BLOCKING_TITLES.FINISHTOFINISH);
		await flush();
		await modal.handleSave();

		expect(updateTask).toHaveBeenCalledTimes(1);
		expect(updateTask.mock.calls[0][0].path).toBe("Tasks/Publish.md");
		expect(storedNote("Tasks/Publish.md").blockedBy).toEqual([
			{ uid: "Write report", reltype: "FINISHTOFINISH", gap: "P2D" },
			{ uid: "Other", reltype: "STARTTOSTART" },
		]);
	});

	it("restores the blocked task's previous entry when a blocking-side save is undone", async () => {
		const stored: TaskDependency[] = [
			{ uid: "[[Write report]]", reltype: "FINISHTOSTART", gap: "P2D" },
		];
		note("Tasks/Publish.md", stored);
		const task = note(editedPath);
		task.blocking = ["Tasks/Publish.md"];
		const { modal, internals } = await openDialog(task);

		openMenu(internals.blockingList).pick(BLOCKING_TITLES.STARTTOFINISH);
		await flush();
		setLag(internals.blockingList, undefined);
		await modal.handleSave();
		expect(storedNote("Tasks/Publish.md").blockedBy).toEqual([
			{ uid: "Write report", reltype: "STARTTOFINISH" },
		]);

		const undo = jest.mocked(showTaskUndo).mock.calls[0][0];
		expect(undo).toHaveLength(1);
		await undo[0]();

		expect(storedNote("Tasks/Publish.md").blockedBy).toEqual(stored);
	});

	async function openWithOneRowPerList() {
		note("Tasks/Design.md");
		note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "FINISHTOSTART" }]);
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART" }]);
		task.blocking = ["Tasks/Publish.md"];
		return (await openDialog(task)).internals;
	}

	it.each([
		["blockedBy", BLOCKED_BY_TITLES],
		["blocking", BLOCKING_TITLES],
	] as const)("keeps the %s relationship button in place and focused when its type is changed", async (side, titles) => {
		const internals = await openWithOneRowPerList();
		const button = reltypeButtons(internals[`${side}List`])[0];
		button.focus();

		openMenu(internals[`${side}List`]).pick(titles.STARTTOSTART);
		await flush();

		expect(reltypeButtons(internals[`${side}List`])[0]).toBe(button);
		expect(document.activeElement).toBe(button);
	});

	it.each([
		["blockedBy", BLOCKED_BY_TITLES],
		["blocking", BLOCKING_TITLES],
	] as const)("shows and stores the new type as soon as a %s row's type is changed", async (side, titles) => {
		const internals = await openWithOneRowPerList();
		const listEl = internals[`${side}List`];

		openMenu(listEl).pick(titles.STARTTOFINISH);

		expect(reltypeLabel(listEl)).toBe("Start-to-finish");
		expect(reltypeButtons(listEl)[0].getAttribute("aria-label")).toBe(meaningOf(titles.STARTTOFINISH));
		expect(internals[`${side}Items`][0].dependency.reltype).toBe("STARTTOFINISH");
	});

	it("keeps another row's lag when a row's type is changed", async () => {
		note("Tasks/Design.md");
		note("Tasks/Review.md");
		const task = note(editedPath, [
			{ uid: "[[Design]]", reltype: "FINISHTOSTART" },
			{ uid: "[[Review]]", reltype: "FINISHTOSTART" },
		]);
		const { internals } = await openDialog(task);

		setLag(internals.blockedByList, "P4D", 1);
		openMenu(internals.blockedByList, 0).pick(BLOCKED_BY_TITLES.STARTTOSTART);
		await flush();

		expect(reltypeLabel(internals.blockedByList, 1)).toBe("Finish-to-start +4d");
		expect(internals.blockedByItems.map((item) => item.dependency)).toEqual([
			{ uid: "Design", reltype: "STARTTOSTART" },
			{ uid: "Review", reltype: "FINISHTOSTART", gap: "P4D" },
		]);
	});

	it("counts a lag change alone as an unsaved change", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART" }]);
		const { modal, internals, updateTask } = await openDialog(task);
		expect(internals.hasUnsavedChanges()).toBe(false);

		setLag(internals.blockedByList, "P3D");
		await flush();

		expect(internals.hasUnsavedChanges()).toBe(true);
		await modal.handleSave();
		expect(updateTask.mock.calls[0][1].blockedBy).toEqual([
			{ uid: "Design", reltype: "FINISHTOSTART", gap: "P3D" },
		]);
	});

	it("removes the stored lag when the lag dialog saves none", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "STARTTOSTART", gap: "P2D" }]);
		const { modal, internals, updateTask } = await openDialog(task);

		setLag(internals.blockedByList, undefined);
		await modal.handleSave();

		expect(updateTask.mock.calls[0][1].blockedBy).toEqual([
			{ uid: "Design", reltype: "STARTTOSTART" },
		]);
	});

	it("keeps a lag it cannot compose when the row's type is changed and saved", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART", gap: "P1DT2H" }]);
		const { modal, internals, updateTask } = await openDialog(task);

		await modal.handleSave();
		expect(updateTask).not.toHaveBeenCalled();

		openMenu(internals.blockedByList).pick(BLOCKED_BY_TITLES.STARTTOSTART);
		await flush();
		await modal.handleSave();

		expect(updateTask.mock.calls[0][1].blockedBy).toEqual([
			{ uid: "Design", reltype: "STARTTOSTART", gap: "P1DT2H" },
		]);
	});

	it("gives a dependency added from the dialog the default type on both lists", async () => {
		note("Tasks/Added.md");
		note("Tasks/Publish.md");
		const task = note(editedPath);
		const { modal, internals, updateTask } = await openDialog(task);

		await internals.openBlockedBySelector();
		internals.addBlockingTaskFromPath("Tasks/Publish.md");
		await flush();

		expect(reltypeLabel(internals.blockedByList)).toBe("Finish-to-start");
		expect(reltypeLabel(internals.blockingList)).toBe("Finish-to-start");

		await modal.handleSave();

		expect(updateTask.mock.calls[0][1].blockedBy).toEqual([
			expect.objectContaining({ reltype: "FINISHTOSTART" }),
		]);
		expect(updateTask.mock.calls[0][1].blockedBy?.[0].gap).toBeUndefined();
		expect(storedNote("Tasks/Publish.md").blockedBy).toEqual([
			expect.objectContaining({ reltype: "FINISHTOSTART" }),
		]);
	});
});

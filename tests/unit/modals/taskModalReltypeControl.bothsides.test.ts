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
	type DependencyReltypeControls,
	renderDependencyList,
} from "../../../src/modals/taskModalDependencies";
import { TaskService } from "../../../src/services/TaskService";
import type { DependencyReltypeSide } from "../../../src/ui/dependencyReltypeOptions";
import type { TaskDependency, TaskDependencyRelType, TaskInfo } from "../../../src/types";
import { openTaskModalTaskSelector } from "../../../src/modals/taskModalTaskSelector";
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
	side?: DependencyReltypeSide,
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
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", "P2D")], "blockedBy");

		expect(listEl.querySelector("select, input")).toBeNull();
	});

	it("puts the relationship button between the task and its remove button", async () => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART")], "blockedBy");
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
		const listEl = await renderRows([unresolvedRow("Design", reltype, gap)], "blockedBy");

		expect(reltypeLabel(listEl)).toBe(label);
	});

	it.each([
		["blockedBy", BLOCKED_BY_TITLES],
		["blocking", BLOCKING_TITLES],
	] as const)("names the stored type's meaning for a %s row", async (side, titles) => {
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOFINISH")], side);

		expect(reltypeButtons(listEl)[0].getAttribute("aria-label")).toBe(meaningOf(titles.FINISHTOFINISH));
	});

	it.each([
		["blockedBy", BLOCKED_BY_TITLES],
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
			"blockedBy",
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
		const listEl = await renderRows([unresolvedRow("Design", "STARTTOSTART")], "blockedBy", {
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
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", gap)], "blockedBy");

		const { lagItem } = openMenu(listEl);
		(lagItem.onClick.mock.calls[0][0] as () => void)();

		expect(lagItem.setTitle).toHaveBeenCalledWith("Set lag…");
		expect(mockLagDialogs.map((dialog) => dialog.current)).toEqual([current]);
	});

	it("reports the lag saved in the dialog and shows it on the row", async () => {
		const onGapChange = jest.fn();
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", "P2D")], "blockedBy", {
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
		const listEl = await renderRows([unresolvedRow("Design", "FINISHTOSTART", "P1DT2H")], "blockedBy");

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
				side: "blockedBy" as const,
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

	function storedBlockedBy(path: string): TaskDependency[] | undefined {
		return (mockNotes.get(path) as TaskInfo).blockedBy;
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
				getDependentTaskPaths: jest.fn((path: string) =>
					Array.from(mockNotes.values())
						.filter((candidate) =>
							(candidate as TaskInfo).blockedBy?.some(
								(entry) => entry.uid.replace(/^\[\[|\]\]$/g, "") === path.replace(/^Tasks\/|\.md$/g, "")
							)
						)
						.map((candidate) => (candidate as TaskInfo).path)
				),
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
			blockedByList: HTMLElement;
			blockingList: HTMLElement;
			renderDependencyLists: () => void;
			hasUnsavedChanges: () => boolean;
			openBlockedBySelector: () => Promise<void>;
			openBlockingSelector: () => Promise<void>;
			addBlockingTaskFromPath: (path: string) => void;
		};
		internals.initializeSubtasks = jest.fn().mockResolvedValue(undefined);
		await modal.initializeFormData();
		internals.blockedByList = document.body.createDiv();
		internals.blockingList = document.body.createDiv();
		internals.renderDependencyLists();
		await flush();

		const side = (listEl: () => HTMLElement) => ({
			label: (row = 0) => reltypeLabel(listEl(), row),
			meaning: (row = 0) => reltypeButtons(listEl())[row]?.getAttribute("aria-label"),
			button: (row = 0) => reltypeButtons(listEl())[row],
			hasFormFields: () => listEl().querySelector("select, input") !== null,
			pickType: (title: string, row = 0) => {
				openMenu(listEl(), row).pick(title);
				return flush();
			},
			setLag: async (gap: string | undefined, row = 0) => {
				setLag(listEl(), gap, row);
				await flush();
			},
			remove: async (row = 0) => {
				listEl().querySelectorAll<HTMLButtonElement>("button.task-project-remove")[row].click();
				await flush();
			},
		});

		return {
			blockedBy: side(() => internals.blockedByList),
			blocking: side(() => internals.blockingList),
			hasUnsavedChanges: () => internals.hasUnsavedChanges(),
			addBlockedBy: () => internals.openBlockedBySelector(),
			blockingCandidates: async (allTasks: TaskInfo[]) => {
				const selector = jest.mocked(openTaskModalTaskSelector);
				selector.mockImplementationOnce(async () => undefined);
				await internals.openBlockingSelector();
				const { getCandidates } = selector.mock.calls[selector.mock.calls.length - 1][0];
				return getCandidates(allTasks).map((candidate) => candidate.path);
			},
			addBlocking: async (path: string) => {
				internals.addBlockingTaskFromPath(path);
				await flush();
			},
			save: () => modal.handleSave(),
			writtenNotes: () => updateTask.mock.calls.map(([original]) => original.path),
		};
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

		const dialog = await openDialog(task, false);

		expect(document.querySelectorAll(".task-project-item")).toHaveLength(2);
		expect(reltypeButtons(document)).toHaveLength(0);
		expect(dialog.blockedBy.hasFormFields()).toBe(false);
		expect(dialog.blocking.hasFormFields()).toBe(false);
	});

	it("shows a blocked-by row's stored type and lag", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOFINISH", gap: "P1W" }]);

		const dialog = await openDialog(task);

		expect(dialog.blockedBy.label()).toBe("Finish-to-finish +1w");
		expect(dialog.blockedBy.meaning()).toBe(meaningOf(BLOCKED_BY_TITLES.FINISHTOFINISH));
	});

	it("shows a blocking row's type and lag as stored on the blocked task", async () => {
		note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "STARTTOSTART", gap: "P2D" }]);
		const task = note(editedPath);
		task.blocking = ["Tasks/Publish.md"];

		const dialog = await openDialog(task);

		expect(dialog.blocking.label()).toBe("Start-to-start +2d");
		expect(dialog.blocking.meaning()).toBe(meaningOf(BLOCKING_TITLES.STARTTOSTART));
	});

	it("writes a changed blocked-by type to the edited task", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART", gap: "P2D" }]);
		const dialog = await openDialog(task);

		await dialog.blockedBy.pickType(BLOCKED_BY_TITLES.STARTTOSTART);
		await dialog.save();

		expect(dialog.blockedBy.label()).toBe("Start-to-start +2d");
		expect(dialog.writtenNotes()).toEqual([editedPath]);
		expect(storedBlockedBy(editedPath)).toEqual([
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
		const dialog = await openDialog(task);

		await dialog.blocking.pickType(BLOCKING_TITLES.FINISHTOFINISH);
		await dialog.save();

		expect(dialog.writtenNotes()).toEqual(["Tasks/Publish.md"]);
		expect(storedBlockedBy("Tasks/Publish.md")).toEqual([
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
		const dialog = await openDialog(task);

		await dialog.blocking.pickType(BLOCKING_TITLES.STARTTOFINISH);
		await dialog.blocking.setLag(undefined);
		await dialog.save();
		expect(storedBlockedBy("Tasks/Publish.md")).toEqual([
			{ uid: "Write report", reltype: "STARTTOFINISH" },
		]);

		const undo = jest.mocked(showTaskUndo).mock.calls[0][0];
		expect(undo).toHaveLength(1);
		await undo[0]();

		expect(storedBlockedBy("Tasks/Publish.md")).toEqual(stored);
	});

	async function openWithOneRowPerList() {
		note("Tasks/Design.md");
		note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "FINISHTOSTART" }]);
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART" }]);
		task.blocking = ["Tasks/Publish.md"];
		return openDialog(task);
	}

	it.each([
		["blockedBy", BLOCKED_BY_TITLES],
		["blocking", BLOCKING_TITLES],
	] as const)("keeps the %s relationship button in place and focused when its type is changed", async (side, titles) => {
		const dialog = await openWithOneRowPerList();
		const button = dialog[side].button();
		button.focus();

		await dialog[side].pickType(titles.STARTTOSTART);

		expect(dialog[side].button()).toBe(button);
		expect(document.activeElement).toBe(button);
	});

	it.each([
		["blockedBy", BLOCKED_BY_TITLES, editedPath],
		["blocking", BLOCKING_TITLES, "Tasks/Publish.md"],
	] as const)("shows a %s row's new type at once and saves it", async (side, titles, storedOn) => {
		const dialog = await openWithOneRowPerList();

		const picked = dialog[side].pickType(titles.STARTTOFINISH);

		expect(dialog[side].label()).toBe("Start-to-finish");
		expect(dialog[side].meaning()).toBe(meaningOf(titles.STARTTOFINISH));

		await picked;
		await dialog.save();
		expect(storedBlockedBy(storedOn)?.[0].reltype).toBe("STARTTOFINISH");
	});

	it("keeps another row's lag when a row's type is changed", async () => {
		note("Tasks/Design.md");
		note("Tasks/Review.md");
		const task = note(editedPath, [
			{ uid: "[[Design]]", reltype: "FINISHTOSTART" },
			{ uid: "[[Review]]", reltype: "FINISHTOSTART" },
		]);
		const dialog = await openDialog(task);

		await dialog.blockedBy.setLag("P4D", 1);
		await dialog.blockedBy.pickType(BLOCKED_BY_TITLES.STARTTOSTART, 0);
		await dialog.save();

		expect(dialog.blockedBy.label(1)).toBe("Finish-to-start +4d");
		expect(storedBlockedBy(editedPath)).toEqual([
			{ uid: "Design", reltype: "STARTTOSTART" },
			{ uid: "Review", reltype: "FINISHTOSTART", gap: "P4D" },
		]);
	});

	it("counts a lag change alone as an unsaved change", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART" }]);
		const dialog = await openDialog(task);
		expect(dialog.hasUnsavedChanges()).toBe(false);

		await dialog.blockedBy.setLag("P3D");

		expect(dialog.hasUnsavedChanges()).toBe(true);
		await dialog.save();
		expect(storedBlockedBy(editedPath)).toEqual([
			{ uid: "Design", reltype: "FINISHTOSTART", gap: "P3D" },
		]);
	});

	it("counts a blocking row's type change alone as an unsaved change", async () => {
		note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "FINISHTOSTART" }]);
		const task = note(editedPath);
		task.blocking = ["Tasks/Publish.md"];
		const dialog = await openDialog(task);

		await dialog.blocking.pickType(BLOCKING_TITLES.STARTTOSTART);

		expect(dialog.hasUnsavedChanges()).toBe(true);
	});

	it("keeps a blocking row's stored type when it is removed and added back with advanced dependency types off", async () => {
		const stored: TaskDependency[] = [{ uid: "[[Write report]]", reltype: "STARTTOSTART", gap: "P2D" }];
		note("Tasks/Publish.md", stored);
		const task = note(editedPath);
		task.blocking = ["Tasks/Publish.md"];
		const dialog = await openDialog(task, false);

		await dialog.blocking.remove();
		await dialog.addBlocking("Tasks/Publish.md");
		await dialog.save();

		expect(dialog.writtenNotes()).not.toContain("Tasks/Publish.md");
		expect(storedBlockedBy("Tasks/Publish.md")).toEqual(stored);
	});

	it("does not offer, as a task to block, a task that already waits on this one", async () => {
		const held = note("Tasks/Publish.md", [{ uid: "[[Write report]]", reltype: "FINISHTOSTART" }]);
		const released = note("Tasks/Announce.md", [{ uid: "[[Write report]]", reltype: "STARTTOSTART" }]);
		const unrelated = note("Tasks/Archive.md");
		const task = note(editedPath);
		task.blocking = [held.path];
		const dialog = await openDialog(task);

		expect(await dialog.blockingCandidates([held, released, unrelated, task])).toEqual([unrelated.path]);
	});

	it("removes the stored lag when the lag dialog saves none", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "STARTTOSTART", gap: "P2D" }]);
		const dialog = await openDialog(task);

		await dialog.blockedBy.setLag(undefined);
		await dialog.save();

		expect(storedBlockedBy(editedPath)).toEqual([{ uid: "Design", reltype: "STARTTOSTART" }]);
	});

	it("keeps a lag it cannot compose when the row's type is changed and saved", async () => {
		note("Tasks/Design.md");
		const task = note(editedPath, [{ uid: "[[Design]]", reltype: "FINISHTOSTART", gap: "P1DT2H" }]);
		const dialog = await openDialog(task);

		await dialog.save();
		expect(dialog.writtenNotes()).toEqual([]);

		await dialog.blockedBy.pickType(BLOCKED_BY_TITLES.STARTTOSTART);
		await dialog.save();

		expect(storedBlockedBy(editedPath)).toEqual([
			{ uid: "Design", reltype: "STARTTOSTART", gap: "P1DT2H" },
		]);
	});

	it("gives a dependency added from the dialog the default type on both lists", async () => {
		note("Tasks/Added.md");
		note("Tasks/Publish.md");
		const task = note(editedPath);
		const dialog = await openDialog(task);

		await dialog.addBlockedBy();
		await dialog.addBlocking("Tasks/Publish.md");

		expect(dialog.blockedBy.label()).toBe("Finish-to-start");
		expect(dialog.blocking.label()).toBe("Finish-to-start");

		await dialog.save();

		expect(storedBlockedBy(editedPath)).toEqual([
			expect.objectContaining({ reltype: "FINISHTOSTART" }),
		]);
		expect(storedBlockedBy(editedPath)?.[0].gap).toBeUndefined();
		expect(storedBlockedBy("Tasks/Publish.md")).toEqual([
			expect.objectContaining({ reltype: "FINISHTOSTART" }),
		]);
	});
});

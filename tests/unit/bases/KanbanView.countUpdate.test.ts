import { KanbanView } from "../../../src/bases/KanbanView";
import { StatusManager } from "../../../src/services/StatusManager";
import type { StatusConfig } from "../../../src/types";
import { observeTranslation } from "../../helpers/real-i18n";

const STATUSES: StatusConfig[] = ["open", "done"].map((value, order) => ({
	id: value,
	value,
	label: value,
	color: "#7c3aed",
	icon: "lucide-circle",
	isCompleted: value === "done",
	order,
	autoArchive: false,
	autoArchiveDelay: 5,
}));

function makeView() {
	const view = new KanbanView({}, document.createElement("div"), {
		app: { metadataCache: { getFirstLinkpathDest: () => null, getFileCache: () => undefined } },
		fieldMapper: {
			toUserField: (field: string) => field,
			isRecognizedProperty: () => true,
			getMapping: () => ({ sortOrder: "manual_order" }),
		},
		statusManager: new StatusManager(STATUSES, "open"),
		priorityManager: { getAllPriorities: () => [] },
		settings: { customStatuses: STATUSES, fieldMapping: { sortOrder: "manual_order" } },
		i18n: { translate: (descriptor: { message: string }) => descriptor.message },
	} as any) as any;
	view.config = {
		get: jest.fn(() => undefined),
		set: jest.fn(),
		getOrder: jest.fn(() => []),
		getDisplayName: jest.fn(() => undefined),
	};
	view.readViewOptions();
	view.boardEl = document.createElement("div");
	view.setupColumnHeaderDragHandlers = jest.fn();
	view.setupSwimLaneCellDragDrop = jest.fn();
	view.renderEmptyCellHint = jest.fn();
	view.createAddTaskButton = jest.fn();
	view.createVirtualSwimLaneCell = jest.fn();
	return view;
}

const tasks = (status: string, count: number) =>
	Array.from({ length: count }, (_, index) => ({ path: `${status}-${index}.md`, status }));

const renderLane = (view: any, open: number, done: number) =>
	view.renderSwimLaneTable(
		new Map([["Busy", new Map([["open", tasks("open", open)], ["done", tasks("done", done)]])]]),
		["open", "done"],
		new Map(),
		"status"
	);

afterEach(() => observeTranslation("en"));

it("a swimlane total shows the number in the reader's number format when first drawn", async () => {
	observeTranslation("de");
	const view = makeView();

	await renderLane(view, 1000, 234);

	expect(view.boardEl.querySelector(".kanban-view__swimlane-count").textContent).toBe("1.234 Aufgaben");
});

it("a swimlane total recounted after its tasks change shows the number in the reader's number format", async () => {
	observeTranslation("de");
	const view = makeView();
	await renderLane(view, 0, 0);

	view.setSortScopePathsForScope("open", "Busy", tasks("open", 1000).map(task => task.path));
	view.setSortScopePathsForScope("done", "Busy", tasks("done", 234).map(task => task.path));
	view.updateCountDisplaysForScope("open", "Busy");

	expect(view.boardEl.querySelector(".kanban-view__swimlane-count").textContent).toBe("1.234 Aufgaben");
});

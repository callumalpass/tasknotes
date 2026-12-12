import { App, MockObsidian } from "../../helpers/obsidian-runtime";
import { TaskListView } from "../../../src/bases/TaskListView";
import { FieldMapper } from "../../../src/services/FieldMapper";
import { DEFAULT_FIELD_MAPPING } from "../../../src/settings/defaults";
import { TaskFactory } from "../../helpers/mock-factories";
import { createTaskCard } from "../../../src/ui/TaskCard";
import { getTaskCardPropertyValue } from "../../../src/ui/taskCardPropertyAccess";
import { buildTaskCardRenderState } from "../../../src/ui/taskCardState";
import type { TaskInfo } from "../../../src/types";
import { sortExpandedRelationshipTasks } from "../../../src/ui/taskCardRelationships";

jest.mock("tasknotes-nlp-core", () => ({ NaturalLanguageParserCore: class {} }), { virtual: true });
jest.mock("../../../src/ui/TaskCard", () => ({
	createTaskCard: jest.fn(),
}));

describe("TaskListView metadata refresh", () => {
	let view: any;
	let container: HTMLElement;

	beforeEach(() => {
		jest.useFakeTimers();
		MockObsidian.reset();
		container = document.createElement("div");
		document.body.appendChild(container);
		const plugin = {
			app: new App(),
			fieldMapper: new FieldMapper(DEFAULT_FIELD_MAPPING),
			settings: { fieldMapping: DEFAULT_FIELD_MAPPING },
		};
		view = new TaskListView({}, container, plugin as any);
		view.itemsContainer = container;
		view.configureCardForManualReordering = jest.fn();
		jest.mocked(createTaskCard).mockImplementation((task, plugin, properties = []) => {
			const card = document.createElement("div");
			card.className = "task-card";
			card.textContent = JSON.stringify(properties.map((property) =>
				getTaskCardPropertyValue(task, property, plugin)
			));
			return card;
		});
	});

	afterEach(() => {
		view.destroyVirtualScroller();
		jest.clearAllTimers();
		jest.useRealTimers();
		jest.clearAllMocks();
		document.body.innerHTML = "";
	});

	it("keeps a cleared priority empty instead of applying the creation default", () => {
		view.plugin.settings.defaultTaskPriority = "custom-default";
		expect(view.getClearedTaskValue("priority", { basename: "Task" })).toBe("");
	});

	it.each(["renderFlatNormal", "renderFlatVirtual"])(
		"%s refreshes added, replaced and cleared metadata without changing path or order",
		async (renderMethod) => {
			let task = TaskFactory.createTask({ contexts: ["home"], tags: ["original"] });
			const properties = ["contexts", "tags"];
			await view[renderMethod]([task], properties, {});
			expect(container.querySelector(".task-card")?.textContent).toBe('[["home"],["original"]]');
			for (const patch of [
				{ contexts: ["work"], tags: ["original", "added"] },
				{ contexts: [], tags: [] },
			]) {
				task = { ...task, ...patch };
				await view[renderMethod]([task], properties, {});
				expect(container.querySelector(".task-card")?.textContent).toBe(
					JSON.stringify([patch.contexts, patch.tags])
				);
			}
		}
	);

	it.each(["renderFlatNormal", "renderFlatVirtual"])(
		"%s refreshes cards when only the description indicator setting changes",
		async (renderMethod) => {
			const task = TaskFactory.createTask();
			jest.mocked(createTaskCard).mockImplementation((_task, _plugin, _properties, options) => {
				const card = document.createElement("div");
				card.className = "task-card";
				card.textContent = options?.showDescriptionIndicator === false
					? "hidden" : "shown";
				return card;
			});
			await view[renderMethod]([task], [], {});
			expect(container.querySelector(".task-card")?.textContent).toBe("shown");
			await view[renderMethod]([task], [], { showDescriptionIndicator: false });
			expect(container.querySelector(".task-card")?.textContent).toBe("hidden");
			await view[renderMethod]([task], [], { showDescriptionIndicator: true });
			expect(container.querySelector(".task-card")?.textContent).toBe("shown");
		}
	);

	it.each(["file.tags", "formula.summary", "arbitraryField"])(
		"refreshes lazy %s values even when TaskInfo is unchanged",
		async (property) => {
			let value = "before";
			const basesData = { getValue: () => value };
			// Real Bases entries may contain cycles; they must not be serialized.
			Object.assign(basesData, { self: basesData });
			const task = TaskFactory.createTask({ basesData, customProperties: undefined });
			await view.renderFlatNormal([task], [property], {});
			expect(container.textContent).toBe('["before"]');
			value = "after";
			await view.renderFlatNormal([task], [property], {});
			expect(container.textContent).toBe('["after"]');
		}
	);

	it.each(["renderFlatNormal", "renderFlatVirtual"])(
		"#2394: %s refreshes expanded children when only their view order or scope changes",
		async (renderMethod) => {
			const parent = TaskFactory.createTask({ path: "Tasks/parent.md" });
			const low = TaskFactory.createTask({ path: "Tasks/low.md", priority: "low" });
			const high = TaskFactory.createTask({ path: "Tasks/high.md", priority: "high" });
			const order = new Map([[high.path, 0], [parent.path, 1], [low.path, 2]]);
			const options = { expandedRelationshipTaskOrder: order };
			jest.mocked(createTaskCard).mockImplementation((_task, _plugin, _properties, cardOptions) => {
				const card = document.createElement("div");
				card.className = "task-card";
				card.textContent = sortExpandedRelationshipTasks(
					[low, high].filter((child) => order.has(child.path)),
					cardOptions,
					(tasks) => tasks
				).map((child) => child.priority).join(",");
				return card;
			});

			// hideTopLevelSubtasks leaves the same parent row in place across sorts.
			await view[renderMethod]([parent], [], options);
			expect(container.querySelector(".task-card")?.textContent).toBe("high,low");
			const original = container.querySelector(".task-card");
			const scroller = view.virtualScroller;
			await view[renderMethod]([parent], [], options);
			if (renderMethod === "renderFlatNormal") {
				expect(container.querySelector(".task-card")).toBe(original);
			}

			// The view mutates the existing order map, rather than replacing it.
			order.clear();
			order.set(low.path, 0);
			order.set(parent.path, 1);
			order.set(high.path, 2);
			await view[renderMethod]([parent], [], options);
			expect(container.querySelector(".task-card")?.textContent).toBe("low,high");

			// Filtering a child out must also invalidate the cached expansion.
			order.delete(low.path);
			await view[renderMethod]([parent], [], options);
			expect(container.querySelector(".task-card")?.textContent).toBe("high");
			if (renderMethod === "renderFlatVirtual") {
				expect(view.virtualScroller).toBe(scroller);
			}
		}
	);

	it("refreshes properties read directly from the metadata cache", async () => {
		const frontmatter = { external: "before" };
		jest.spyOn(view.plugin.app.metadataCache, "getCache").mockReturnValue({ frontmatter });
		const task = TaskFactory.createTask({ basesData: undefined, customProperties: undefined });
		await view.renderFlatNormal([task], ["external"], {});
		expect(container.textContent).toBe('["before"]');
		frontmatter.external = "after";
		await view.renderFlatNormal([task], ["external"], {});
		expect(container.textContent).toBe('["after"]');
	});

	it("refreshes through the debounced Bases data-update lifecycle", async () => {
		let task = TaskFactory.createTask({ contexts: ["home"] });
		view.rootElement = container;
		view.updateRelevantPathsCache = jest.fn();
		view.render = () => view.renderFlatNormal([task], ["contexts"], {});
		await view.render();
		task = { ...task, contexts: [] };
		view.onDataUpdated();
		await jest.advanceTimersByTimeAsync(500);
		expect(container.textContent).toBe("[[]]");
	});

	it("reuses cards when data and resolved properties have not changed", async () => {
		const task = TaskFactory.createTask({ contexts: ["home"] });
		await view.renderFlatNormal([task], ["contexts"], {});
		const card = container.firstElementChild;
		await view.renderFlatNormal([{ ...task, contexts: ["home"] }], ["contexts"], {});
		expect(container.firstElementChild).toBe(card);
		expect(createTaskCard).toHaveBeenCalledTimes(1);
	});

	it.each<Partial<TaskInfo>>([
		{ projects: ["project.md"] },
		{ timeEstimate: 42 },
		{ customProperties: { nested: { value: "changed" } } },
		{ isBlocked: true },
		{ hasSubtasks: true },
		{ skipped_instances: ["2026-01-01"] },
		{ timeEntries: [{ startTime: "2026-01-01T12:00:00Z" }] },
	])("invalidates cards for changed task data: %j", async (patch) => {
		const task = TaskFactory.createTask();
		await view.renderFlatNormal([task], [], {});
		const card = container.firstElementChild;
		await view.renderFlatNormal([{ ...task, ...patch }], [], {});
		expect(container.firstElementChild).not.toBe(card);
	});

	it("detects same-length array edits and in-place nested edits", async () => {
		const task = TaskFactory.createTask({
			blocking: ["first.md"],
			customProperties: { nested: { value: "before" } },
		});
		await view.renderFlatNormal([task], [], {});
		const firstCard = container.firstElementChild;
		task.blocking = ["second.md"];
		await view.renderFlatNormal([task], [], {});
		expect(container.firstElementChild).not.toBe(firstCard);
		const secondCard = container.firstElementChild;
		(task.customProperties!.nested as { value: string }).value = "after";
		await view.renderFlatNormal([task], [], {});
		expect(container.firstElementChild).not.toBe(secondCard);
	});
	describe("pending moved recurring occurrence (#2396)", () => {
		const utcDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
		// Monday 12 Oct occurrence moved onto the 19 Oct rule date.
		const collision = (overrides: Partial<TaskInfo> = {}) =>
			TaskFactory.createTask({
				recurrence: "DTSTART:20261012;FREQ=WEEKLY;BYDAY=MO",
				scheduled: "2026-10-19",
				recurrence_original_date: "2026-10-12",
				complete_instances: [],
				skipped_instances: [],
				...overrides,
			});

		it("targets the pending original, not the landing date, for default actions", async () => {
			view.plugin.toggleRecurringTaskComplete = jest.fn().mockResolvedValue(undefined);
			const task = collision();

			expect(view.getTaskActionDate(task)).toEqual(utcDay("2026-10-12"));
			await view.handleToggleStatus(task, new MouseEvent("click"));

			expect(view.plugin.toggleRecurringTaskComplete).toHaveBeenCalledWith(
				task,
				utcDay("2026-10-12")
			);
		});

		it("keeps the scheduled-or-due date for an unmarked recurring task", () => {
			expect(view.getTaskActionDate(collision({ recurrence_original_date: undefined }))).toEqual(
				utcDay("2026-10-19")
			);
		});

		it("opts list cards into the pending occurrence so an exhausted completed card renders checked", () => {
			view.getVisiblePropertyLabels = jest.fn(() => ({}));
			const plugin = {
				settings: { showCompletedTaskStrikethrough: true, subtaskChevronPosition: "right" },
				statusManager: {
					getCompletedStatuses: jest.fn(() => ["done"]),
					isCompletedStatus: jest.fn((status: string) => status === "done"),
				},
				getActiveTimeSession: jest.fn(() => null),
				app: { metadataCache: { getCache: jest.fn(() => null) } },
			} as any;
			const done = collision({
				recurrence: "DTSTART:20261012;FREQ=DAILY;COUNT=1",
				scheduled: "2026-10-19",
				complete_instances: ["2026-10-12"],
			});

			// The list passes the current day as the generic target.
			const options = view.getCardOptions(utcDay("2026-10-19"));
			expect(options.usePendingOccurrenceIdentity).toBe(true);
			const state = buildTaskCardRenderState(done, plugin, options);
			expect(state.targetDate).toEqual(utcDay("2026-10-12"));
			expect(state.isCompleted).toBe(true);

			// An explicit projected date without the opt-in remains its own occurrence.
			expect(
				buildTaskCardRenderState(done, plugin, { targetDate: utcDay("2026-10-19") }).isCompleted
			).toBe(false);
		});
	});
});

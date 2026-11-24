import { observeTranslation as mockObserveTranslation, englishText as mockEnglishText, conceptDescriptor as mockConceptDescriptor } from "../../helpers/real-i18n";
import type TaskNotesPlugin from "../../../src/main";
import type { TaskInfo } from "../../../src/types";
import {
	renderTaskCardMetadata,
	renderTaskCardMetadataLine,
	cleanupTaskCardMetadata,
	fitTaskCardMetadata,
} from "../../../src/ui/taskCardMetadata";
import { renderTaskCardSecondaryBadges } from "../../../src/ui/taskCardSecondaryBadges";

function createTask(overrides: Partial<TaskInfo> = {}): TaskInfo {
	return {
		title: "Task",
		status: "open",
		priority: "normal",
		path: "Tasks/task.md",
		archived: false,
		...overrides,
	};
}

function createPlugin(): TaskNotesPlugin {
	return {
		settings: {
			calendarViewSettings: {
				timeFormat: "24",
			},
		},
		app: {
			metadataCache: {
				getFirstLinkpathDest: jest.fn(() => null),
				getCache: jest.fn(() => ({ frontmatter: {} })),
			},
			vault: {
				getAbstractFileByPath: jest.fn(() => null),
			},
			workspace: {
				openLinkText: jest.fn(),
			},
		},
		fieldMapper: {
			isPropertyForField: jest.fn(() => false),
			lookupMappingKey: jest.fn((propertyId: string) => propertyId),
			toUserField: jest.fn((field: string) => field),
		},
		i18n: {
			translate: mockObserveTranslation(),
		},
		statusManager: {
        getAllStatuses: jest.fn(() => [{ value: "open", label: "Open", color: "#666666", isCompleted: false, order: 0 }, { value: "done", label: "Done", color: "#00ff00", isCompleted: true, order: 1 }]),
			isCompletedStatus: jest.fn((status: string) => status === "done"),
		},
		updateTaskProperty: jest.fn(),
	} as unknown as TaskNotesPlugin;
}

function createMetadataHost() {
	const card = document.createElement("div");
	card.className = "task-card";
	const metadataLine = document.createElement("div");
	metadataLine.className = "task-card__metadata";
	card.appendChild(metadataLine);
	document.body.appendChild(card);
	return { card, metadataLine };
}

function renderMetadataForTask(
	task: TaskInfo,
	visibleProperties: string[]
): { metadataLine: HTMLElement; elements: HTMLElement[] } {
	const plugin = createPlugin();
	const { card, metadataLine } = createMetadataHost();
	const elements = renderTaskCardMetadata({
		metadataLine,
		card,
		task,
		plugin,
		visibleProperties,
		onBlockedByToggle: jest.fn(),
		onBlockingToggle: jest.fn(),
	});

	return { metadataLine, elements };
}

function getDateMetadata(metadataLine: HTMLElement, dateType: "due" | "scheduled"): HTMLElement {
	const element = metadataLine.querySelector<HTMLElement>(
		`.task-card__metadata-date--${dateType}`
	);
	if (!element) {
		throw new Error(`Missing ${dateType} date metadata`);
	}
	return element;
}

describe("taskCardMetadata", () => {
	it("keeps configured date tracks even for empty values and removes them when unconfigured", () => {
		const { card, metadataLine } = createMetadataHost();
		const plugin = createPlugin();
		jest.mocked(plugin.fieldMapper.isPropertyForField).mockImplementation((property, field) => property === field);
		const config = {
			card,
			metadataLine,
			task: createTask(),
			plugin,
			onBlockedByToggle: jest.fn(),
			onBlockingToggle: jest.fn(),
		};
		renderTaskCardMetadata({ ...config, visibleProperties: ["scheduled", "due"] });
		expect(metadataLine.classList.contains("task-card__metadata--with-scheduled")).toBe(true);
		expect(metadataLine.classList.contains("task-card__metadata--with-due")).toBe(true);
		// A task with no date gets no date slots, so no empty date columns are kept (#2782).
		expect(metadataLine.querySelectorAll(".task-card__date-slot")).toHaveLength(0);
		expect(metadataLine.hidden).toBe(true);
		renderTaskCardMetadata({ ...config, task: createTask({ due: "2026-11-08" }), visibleProperties: ["scheduled", "due"] });
		expect(metadataLine.querySelectorAll(".task-card__date-slot")).toHaveLength(2);
		expect(metadataLine.querySelector<HTMLElement>(".task-card__date-slot--scheduled")?.hidden).toBe(true);
		renderTaskCardMetadata({ ...config, task: createTask({ due: "2026-11-08" }), visibleProperties: ["due"] });
		expect(metadataLine.classList.contains("task-card__metadata--with-scheduled")).toBe(false);
		expect(metadataLine.classList.contains("task-card__metadata--with-due")).toBe(true);
		expect(metadataLine.querySelectorAll(".task-card__date-slot")).toHaveLength(1);
		cleanupTaskCardMetadata(metadataLine);
	});

	it("restores the supporting line when a date is added to an empty task", () => {
		const { card, metadataLine } = createMetadataHost();
		const plugin = createPlugin();
		jest.mocked(plugin.fieldMapper.isPropertyForField).mockImplementation((property, field) => property === field);
		const config = {
			card,
			metadataLine,
			task: createTask(),
			plugin,
			onBlockedByToggle: jest.fn(),
			onBlockingToggle: jest.fn(),
			visibleProperties: ["scheduled", "due"],
		};
		renderTaskCardMetadata(config);
		expect(metadataLine.hidden).toBe(true);
		renderTaskCardMetadata({ ...config, task: createTask({ due: "2026-11-08" }) });
		expect(metadataLine.hidden).toBe(false);
		expect(metadataLine.querySelector<HTMLElement>(".task-card__date-slot--scheduled")?.hidden).toBe(true);
		expect(metadataLine.querySelector<HTMLElement>(".task-card__date-slot--due")?.hidden).toBe(false);
		cleanupTaskCardMetadata(metadataLine);
	});

	it("never paints a zero overflow count after final geometry fits all metadata", () => {
		const original = window.ResizeObserver;
		let resize = () => {};
		window.ResizeObserver = class {
			constructor(callback: () => void) { resize = callback; }
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		try {
			const { metadataLine } = createMetadataHost();
			Object.defineProperty(metadataLine, "clientWidth", { value: 200 });
			const values = metadataLine.createSpan();
			const chip = values.createSpan({ text: "Studio" });
			let measurements = 0;
			metadataLine.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
			values.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
			chip.getBoundingClientRect = () => ({ left: 0, right: measurements++ === 0 ? 300 : 100 }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			resize();
			const overflow = metadataLine.querySelector<HTMLElement>(".task-card__metadata-overflow")!;
			expect(overflow.textContent).toBe("");
			expect(overflow.hidden).toBe(true);
			resize();
			expect(overflow.hidden).toBe(true);
		} finally {
			cleanupTaskCardMetadata(document.querySelector(".task-card__metadata") as HTMLElement);
			window.ResizeObserver = original;
		}
	});
	it("retains disclosure focus while measuring a resized metadata line", () => {
		const original = window.ResizeObserver;
		let resize = () => {};
		window.ResizeObserver = class {
			constructor(callback: () => void) { resize = callback; }
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		const { metadataLine } = createMetadataHost();
		try {
			Object.defineProperty(metadataLine, "clientWidth", { value: 200 });
			const values = metadataLine.createSpan();
			const chip = values.createSpan({ text: "Long metadata" });
			metadataLine.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
			values.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
			chip.getBoundingClientRect = () => {
				const overflow = metadataLine.querySelector<HTMLElement>(".task-card__metadata-overflow");
				if (overflow?.hidden && document.activeElement === overflow) overflow.blur();
				return { left: 0, right: 300 } as DOMRect;
			};
			fitTaskCardMetadata(values, metadataLine);
			resize();
			const overflow = metadataLine.querySelector<HTMLElement>(".task-card__metadata-overflow")!;
			overflow.focus();
			expect(document.activeElement).toBe(overflow);
			resize();
			expect(overflow.hidden).toBe(false);
			expect(document.activeElement).toBe(overflow);
		} finally {
			cleanupTaskCardMetadata(metadataLine);
			window.ResizeObserver = original;
		}
	});
	beforeEach(() => {
		document.body.innerHTML = "";
		jest.clearAllMocks();
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it("keeps due before scheduled when only one date fits and summarizes the hidden date", () => {
		const original = window.ResizeObserver;
		let resize = () => {};
		window.ResizeObserver = class {
			constructor(callback: () => void) { resize = callback; }
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		try {
			const { metadataLine } = createMetadataHost();
			Object.defineProperty(metadataLine, "clientWidth", { value: 100 });
			const values = metadataLine.createSpan();
			const scheduled = metadataLine.createSpan({ cls: "task-card__date-slot" });
			scheduled.createSpan({ attr: { "aria-label": "Scheduled: tomorrow" } });
			const due = metadataLine.createSpan({ cls: "task-card__date-slot" });
			due.createSpan({ text: "Today" });
			metadataLine.getBoundingClientRect = () => ({ left: 0, right: 100 }) as DOMRect;
			scheduled.getBoundingClientRect = () => ({ left: 0, right: 80 }) as DOMRect;
			due.getBoundingClientRect = () => ({ left: 0, right: scheduled.hidden ? 80 : 140 }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			resize();
			expect(scheduled.hidden).toBe(true);
			expect(due.hidden).toBe(false);
			expect(values.hidden).toBe(true);
			expect(metadataLine.querySelector(".task-card__metadata-overflow")?.getAttribute("aria-label")).toBe("Scheduled: tomorrow");
		} finally {
			cleanupTaskCardMetadata(document.querySelector(".task-card__metadata") as HTMLElement);
			window.ResizeObserver = original;
		}
	});

	it("removes the empty values gap after rejecting a chip so both dates fit", () => {
		const original = window.ResizeObserver;
		let resize = () => {};
		const observe = jest.fn();
		window.ResizeObserver = class {
			constructor(callback: () => void) { resize = callback; }
			observe = observe;
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		try {
			const { metadataLine } = createMetadataHost();
			Object.defineProperty(metadataLine, "clientWidth", { value: 250 });
			const values = metadataLine.createSpan();
			const chip = values.createSpan({ cls: "task-card__metadata-property", text: "Long project" });
			const scheduled = metadataLine.createSpan({ cls: "task-card__date-slot", text: "Today 10:00" });
			const due = metadataLine.createSpan({ cls: "task-card__date-slot", text: "Today 14:00" });
			metadataLine.getBoundingClientRect = () => ({ left: 0, right: 250 }) as DOMRect;
			values.getBoundingClientRect = () => ({ left: 0, right: 50 }) as DOMRect;
			chip.getBoundingClientRect = () => ({ left: 0, right: 400 }) as DOMRect;
			scheduled.getBoundingClientRect = () => ({ left: 0, right: 100 }) as DOMRect;
			due.getBoundingClientRect = () => ({ left: 0, right: values.hidden ? 200 : 260 }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			resize();
			expect(chip.hidden).toBe(true);
			expect(values.hidden).toBe(true);
			expect(observe).toHaveBeenCalledWith(values);
			expect(observe).toHaveBeenCalledWith(metadataLine);
			expect(scheduled.hidden).toBe(false);
			expect(due.hidden).toBe(false);
		} finally {
			cleanupTaskCardMetadata(document.querySelector(".task-card__metadata") as HTMLElement);
			window.ResizeObserver = original;
		}
	});

	it("hides a date pushed off the start of an end-aligned line and refits when the row resizes (#2630)", () => {
		const original = window.ResizeObserver;
		let resize = () => {};
		const observe = jest.fn();
		window.ResizeObserver = class {
			constructor(callback: () => void) { resize = callback; }
			observe = observe;
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		try {
			const { card, metadataLine } = createMetadataHost();
			const row = document.createElement("div");
			row.className = "task-card__main-row";
			card.appendChild(row);
			row.appendChild(metadataLine);
			Object.defineProperty(metadataLine, "clientWidth", { value: 100 });
			const values = metadataLine.createSpan();
			const scheduled = metadataLine.createSpan({ cls: "task-card__date-slot" });
			scheduled.createSpan({ attr: { "aria-label": "Scheduled: tomorrow" } });
			const due = metadataLine.createSpan({ cls: "task-card__date-slot" });
			due.createSpan({ text: "Today" });
			let lineLeft = 100;
			metadataLine.getBoundingClientRect = () => ({ left: lineLeft, right: 200 }) as DOMRect;
			// The right edges always fit; with both dates showing, scheduled starts before the line.
			scheduled.getBoundingClientRect = () => ({ left: 60, right: 130 }) as DOMRect;
			due.getBoundingClientRect = () => ({ left: 130, right: 200 }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			expect(observe).toHaveBeenCalledWith(row);
			const overflow = metadataLine.querySelector<HTMLElement>(".task-card__metadata-overflow")!;
			overflow.getBoundingClientRect = () => ({ left: 104, right: 128 }) as DOMRect;
			resize();
			expect(scheduled.hidden).toBe(true);
			expect(overflow.hidden).toBe(false);
			expect(metadataLine.dataset.dates).toBe("1");
			// The row widened, so the line has room for both dates again.
			lineLeft = 40;
			resize();
			expect(scheduled.hidden).toBe(false);
			expect(overflow.hidden).toBe(true);
			expect(metadataLine.dataset.dates).toBe("2");
		} finally {
			cleanupTaskCardMetadata(document.querySelector(".task-card__metadata") as HTMLElement);
			window.ResizeObserver = original;
		}
	});

	it("counts the empty column of a date the task lacks (#2756)", () => {
		const { metadataLine } = createMetadataHost();
		const values = metadataLine.createSpan();
		const scheduled = metadataLine.createSpan({ cls: "task-card__date-slot task-card__date-slot--scheduled" });
		scheduled.createSpan({ text: "Tomorrow" });
		const due = metadataLine.createSpan({ cls: "task-card__date-slot task-card__date-slot--due" });
		due.hidden = true;
		fitTaskCardMetadata(values, metadataLine, undefined, "", true);
		expect(due.hidden).toBe(true);
		expect(metadataLine.dataset.dates).toBe("2");
		expect(metadataLine.classList.contains("task-card__metadata--dated")).toBe(true);
	});

	it("moves a clipped atom wholly into overflow and restores it when its lane grows", () => {
		const original = window.ResizeObserver;
		let resize = () => {};
		window.ResizeObserver = class {
			constructor(callback: () => void) { resize = callback; }
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		try {
			const { metadataLine } = createMetadataHost();
			Object.defineProperty(metadataLine, "clientWidth", { value: 200 });
			metadataLine.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
			const values = metadataLine.createSpan();
			values.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
			const project = values.createSpan({ text: "+Product refresh" });
			let width = 27;
			Object.defineProperties(project, {
				clientWidth: { get: () => width },
				scrollWidth: { value: 94 },
			});
			project.getBoundingClientRect = () => ({ left: 0, right: width }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			resize();
			const overflow = metadataLine.querySelector<HTMLElement>(".task-card__metadata-overflow")!;
			expect(project.hidden).toBe(true);
			expect(overflow.textContent).toBe("+1");
			expect(overflow.getAttribute("aria-label")).toBe("+Product refresh");
			width = 94;
			resize();
			expect(project.hidden).toBe(false);
			expect(values.hidden).toBe(false);
			expect(overflow.hidden).toBe(true);
		} finally {
			cleanupTaskCardMetadata(document.querySelector(".task-card__metadata") as HTMLElement);
			window.ResizeObserver = original;
		}
	});

	describe("layout reads (#2716)", () => {
		const original = window.ResizeObserver;
		let resize: (entries?: unknown[]) => void = () => {};
		beforeEach(() => {
			window.ResizeObserver = class {
				constructor(callback: (entries?: unknown[]) => void) { resize = callback; }
				observe() {}
				unobserve() {}
				disconnect() {}
			} as unknown as typeof ResizeObserver;
		});
		afterEach(() => {
			cleanupTaskCardMetadata(document.querySelector(".task-card__metadata") as HTMLElement);
			window.ResizeObserver = original;
		});

		function createLane(width: number) {
			const { metadataLine } = createMetadataHost();
			Object.defineProperty(metadataLine, "clientWidth", { value: width });
			const values = metadataLine.createSpan();
			let reads = 0;
			const box = { left: 0, right: width, width, height: 20 } as DOMRect;
			metadataLine.getBoundingClientRect = () => box;
			values.getBoundingClientRect = () => {
				reads++;
				return box;
			};
			return { metadataLine, values, reads: () => reads };
		}

		it("measures a long row a few times, not once per property", () => {
			const { metadataLine, values, reads } = createLane(200);
			const atoms = Array.from({ length: 20 }, (_, index) => {
				const atom = values.createSpan({ text: `Property ${index}` });
				atom.getBoundingClientRect = () => ({ left: index * 34, right: index * 34 + 30 }) as DOMRect;
				return atom;
			});
			fitTaskCardMetadata(values, metadataLine);
			resize();
			// Six properties end inside the 200px lane; the rest go behind the count.
			expect(atoms.filter((atom) => !atom.hidden)).toHaveLength(6);
			expect(metadataLine.querySelector(".task-card__metadata-overflow")?.textContent).toBe("+14");
			// One read of the lane per layout: all showing, all measured, the result, the settled size.
			expect(reads()).toBeLessThanOrEqual(4);
		});

		it("still places a shorter property after one that did not fit", () => {
			const { metadataLine, values } = createLane(200);
			const first = values.createSpan({ text: "First" });
			const second = values.createSpan({ text: "Second" });
			const long = values.createSpan({ text: "A long property" });
			const short = values.createSpan({ text: "Short" });
			first.getBoundingClientRect = () => ({ left: 0, right: 80 }) as DOMRect;
			second.getBoundingClientRect = () => ({ left: 84, right: 164 }) as DOMRect;
			long.getBoundingClientRect = () => ({ left: 168, right: 268 }) as DOMRect;
			short.getBoundingClientRect = () => (long.hidden ? { left: 168, right: 188 } : { left: 272, right: 292 }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			resize();
			expect([first, second, long, short].map((atom) => atom.hidden)).toEqual([false, false, true, false]);
			expect(metadataLine.querySelector(".task-card__metadata-overflow")?.getAttribute("aria-label")).toBe("A long property");
		});

		it("does not fit again when the observer reports the sizes the last fit left", () => {
			const { metadataLine, values, reads } = createLane(200);
			const atom = values.createSpan({ text: "Long metadata" });
			atom.getBoundingClientRect = () => ({ left: 0, right: 300 }) as DOMRect;
			fitTaskCardMetadata(values, metadataLine);
			resize();
			expect(atom.hidden).toBe(true);
			const afterFit = reads();
			const entry = (target: Element, inlineSize: number) => ({ target, borderBoxSize: [{ inlineSize, blockSize: 20 }] });
			resize([entry(values, 200), entry(metadataLine, 200)]);
			expect(reads()).toBe(afterFit);
			// A real change in size fits again.
			resize([entry(metadataLine, 260)]);
			expect(reads()).toBeGreaterThan(afterFit);
		});
	});

	it("disconnects overflow observers on rerender, removal and explicit cleanup", () => {
		const original = window.ResizeObserver;
		const callbacks: Array<() => void> = [];
		const disconnect = jest.fn();
		window.ResizeObserver = class {
			constructor(callback: () => void) { callbacks.push(callback); }
			observe() {}
			unobserve() {}
			disconnect = disconnect;
		} as unknown as typeof ResizeObserver;
		try {
			const { card, metadataLine } = createMetadataHost();
			const config = {
				card,
				metadataLine,
				task: createTask(),
				plugin: createPlugin(),
				visibleProperties: ["tags"],
				onBlockedByToggle: jest.fn(),
				onBlockingToggle: jest.fn(),
			};
			renderTaskCardMetadata(config);
			renderTaskCardMetadata(config);
			expect(disconnect).toHaveBeenCalledTimes(1);
			card.remove();
			callbacks[1]();
			expect(disconnect).toHaveBeenCalledTimes(2);
			cleanupTaskCardMetadata(metadataLine);
			expect(disconnect).toHaveBeenCalledTimes(2);
		} finally {
			window.ResizeObserver = original;
		}
	});

	describe("date metadata state classes", () => {
		beforeEach(() => {
			jest.useFakeTimers();
			jest.setSystemTime(new Date("2026-08-12T12:00:00"));
		});

		afterEach(() => {
			jest.useRealTimers();
		});

		it.each([
			{
				due: "2026-08-11",
				expectedClass: "task-card__metadata-date--overdue",
				absentClasses: [
					"task-card__metadata-date--today",
					"task-card__metadata-date--future",
				],
			},
			{
				due: "2026-08-12",
				expectedClass: "task-card__metadata-date--today",
				absentClasses: [
					"task-card__metadata-date--overdue",
					"task-card__metadata-date--future",
				],
			},
			{
				due: "2026-08-13",
				expectedClass: "task-card__metadata-date--future",
				absentClasses: [
					"task-card__metadata-date--overdue",
					"task-card__metadata-date--today",
				],
			},
		])("adds due metadata state class for $due", ({ due, expectedClass, absentClasses }) => {
			const { metadataLine } = renderMetadataForTask(createTask({ due }), ["due"]);
			const dueElement = getDateMetadata(metadataLine, "due");

			expect(dueElement.classList.contains("task-card__metadata-date")).toBe(true);
			expect(dueElement.classList.contains(expectedClass)).toBe(true);
			for (const absentClass of absentClasses) {
				expect(dueElement.classList.contains(absentClass)).toBe(false);
			}
		});

		it.each([
			{
				scheduled: "2026-08-11",
				expectedClass: "task-card__metadata-date--past",
				absentClasses: [
					"task-card__metadata-date--today",
					"task-card__metadata-date--future",
				],
			},
			{
				scheduled: "2026-08-12",
				expectedClass: "task-card__metadata-date--today",
				absentClasses: [
					"task-card__metadata-date--past",
					"task-card__metadata-date--future",
				],
			},
			{
				scheduled: "2026-08-13",
				expectedClass: "task-card__metadata-date--future",
				absentClasses: [
					"task-card__metadata-date--past",
					"task-card__metadata-date--today",
				],
			},
		])(
			"adds scheduled metadata state class for $scheduled",
			({ scheduled, expectedClass, absentClasses }) => {
				const { metadataLine } = renderMetadataForTask(createTask({ scheduled }), [
					"scheduled",
				]);
				const scheduledElement = getDateMetadata(metadataLine, "scheduled");

				expect(scheduledElement.classList.contains("task-card__metadata-date")).toBe(true);
				expect(scheduledElement.classList.contains(expectedClass)).toBe(true);
				for (const absentClass of absentClasses) {
					expect(scheduledElement.classList.contains(absentClass)).toBe(false);
				}
			}
		);

		it.each([
			{ state: "unresolved", instances: {}, past: true },
			{ state: "completed", instances: { complete_instances: ["2026-08-05"] }, past: false },
			{ state: "skipped", instances: { skipped_instances: ["2026-08-05"] }, past: false },
		])("classifies a past occurrence by its own $state state", ({ instances, past }) => {
			const { card, metadataLine } = createMetadataHost();

			renderTaskCardMetadata({
				metadataLine,
				card,
				task: createTask({ scheduled: "2026-08-19", ...instances }),
				plugin: createPlugin(),
				visibleProperties: ["scheduled"],
				propertyOptions: { occurrenceScheduled: "2026-08-05" },
				onBlockedByToggle: jest.fn(),
				onBlockingToggle: jest.fn(),
			});

			expect(
				getDateMetadata(metadataLine, "scheduled").classList.contains(
					"task-card__metadata-date--past"
				)
			).toBe(past);
		});

		it("does not classify a completed past due date as future when overdue styling is hidden", () => {
			const { metadataLine } = renderMetadataForTask(
				createTask({
					due: "2026-08-11",
					status: "done",
				}),
				["due"]
			);
			const dueElement = getDateMetadata(metadataLine, "due");

			expect(dueElement.classList.contains("task-card__metadata-date--overdue")).toBe(false);
			expect(dueElement.classList.contains("task-card__metadata-date--future")).toBe(false);
		});
	});

	it("shows an occurrence's own date read-only instead of the series' date controls", () => {
		// Keep the fixed Nov 15 occurrence outside Today/Tomorrow formatting.
		jest.useFakeTimers({ now: new Date("2026-11-01T12:00:00Z") });
		const plugin = createPlugin();
		plugin.settings.dateDisplayFormat = "iso";
		const { card, metadataLine } = createMetadataHost();

		renderTaskCardMetadata({
			metadataLine,
			card,
			task: createTask({ scheduled: "2026-11-08", due: "2026-11-10" }),
			plugin,
			visibleProperties: ["scheduled", "due"],
			propertyOptions: { occurrenceScheduled: "2026-11-15" },
			onBlockedByToggle: jest.fn(),
			onBlockingToggle: jest.fn(),
		});

		const scheduled = getDateMetadata(metadataLine, "scheduled");
		expect(scheduled.textContent).toContain("2026-11-15");
		expect(scheduled.dataset.tnAction).toBeUndefined();
		expect(scheduled.getAttribute("role")).toBeNull();
		expect(metadataLine.querySelector(".task-card__metadata-date--due")).toBeNull();
	});

	it("renders blocked metadata as an interactive blocked-by expansion control", () => {
		const plugin = createPlugin();
		const { card, metadataLine } = createMetadataHost();
		const onBlockedByToggle = jest.fn();
		const parentClick = jest.fn();
		card.addEventListener("click", parentClick);

		const elements = renderTaskCardMetadata({
			metadataLine,
			card,
			task: createTask({
				isBlocked: true,
				startBlocked: true,
				blockedBy: [{ uid: "Tasks/blocker.md", reltype: "FINISHTOSTART" }],
			}),
			plugin,
			visibleProperties: ["blocked"],
			onBlockedByToggle,
			onBlockingToggle: jest.fn(),
		});

		const blockedPill = metadataLine.querySelector<HTMLElement>(
			".task-card__metadata-pill--blocked"
		);
		expect(elements).toEqual([blockedPill]);
		expect(blockedPill?.textContent).toBe("Blocked · start (1)");
		expect(blockedPill?.getAttribute("role")).toBe("button");
		expect(blockedPill?.getAttribute("aria-expanded")).toBe("false");

		blockedPill?.click();

		expect(onBlockedByToggle).toHaveBeenCalledTimes(1);
		expect(parentClick).not.toHaveBeenCalled();
	});

	it("renders blocking and Google Calendar sync pills from the same metadata path", () => {
		const plugin = createPlugin();
		const { card, metadataLine } = createMetadataHost();

		const elements = renderTaskCardMetadata({
			metadataLine,
			card,
			task: createTask({
				isBlocking: true,
				blocking: ["Tasks/dependent-a.md", "Tasks/dependent-b.md"],
				googleCalendarEventId: "gcal-123",
			}),
			plugin,
			visibleProperties: ["blocking", "googleCalendarSync"],
			onBlockedByToggle: jest.fn(),
			onBlockingToggle: jest.fn(),
		});

		expect(elements).toHaveLength(2);
		expect(metadataLine.querySelector(".task-card__metadata-pill--blocking")?.textContent).toBe(
			"Blocking (2)"
		);
		expect(
			metadataLine.querySelector(".task-card__metadata-pill--google-calendar")
		).not.toBeNull();
		expect(metadataLine.textContent).not.toContain("Tasks/task.md");
	});

	it("renders materialized occurrence identity as an interactive parent control", () => {
		const plugin = createPlugin();
		const { card, metadataLine } = createMetadataHost();
		const parentClick = jest.fn();
		card.addEventListener("click", parentClick);

		const elements = renderTaskCardMetadata({
			metadataLine,
			card,
			task: createTask({
				recurrence_parent: "[[Tasks/Daily task]]",
				occurrence_date: "2026-06-01",
			}),
			plugin,
			visibleProperties: [],
			onBlockedByToggle: jest.fn(),
			onBlockingToggle: jest.fn(),
		});

		const occurrencePill = metadataLine.querySelector<HTMLElement>(
			".task-card__metadata-pill--occurrence"
		);
		expect(elements).toEqual([occurrencePill]);
		expect(occurrencePill?.textContent).toContain("Occurrence:");
		expect(occurrencePill?.getAttribute("role")).toBe("button");

		occurrencePill?.click();

		expect(plugin.app.workspace.openLinkText).toHaveBeenCalledWith(
			"Tasks/Daily task",
			"Tasks/task.md",
			false
		);
		expect(parentClick).not.toHaveBeenCalled();
	});

	it("clears stale metadata and hides the line when no configured property renders", () => {
		const plugin = createPlugin();
		const { card, metadataLine } = createMetadataHost();
		metadataLine.textContent = "stale metadata";

		const elements = renderTaskCardMetadata({
			metadataLine,
			card,
			task: createTask(),
			plugin,
			visibleProperties: ["googleCalendarSync"],
			onBlockedByToggle: jest.fn(),
			onBlockingToggle: jest.fn(),
		});

		expect(elements).toEqual([]);
		expect(metadataLine.textContent).toBe("");
		expect(metadataLine.style.display).toBe("none");
	});

	it("wires blocked metadata toggles through the shared metadata-line adapter", () => {
		const plugin = createPlugin();
		const { card, metadataLine } = createMetadataHost();
		const toggleBlockedByTasks = jest.fn();

		renderTaskCardMetadataLine({
			metadataLine,
			card,
			task: createTask({
				isBlocked: true,
				startBlocked: true,
				blockedBy: [{ uid: "Tasks/blocker.md", reltype: "FINISHTOSTART" }],
			}),
			plugin,
			visibleProperties: ["blocked"],
			handlers: {
				toggleBlockedByTasks,
				toggleBlockingTasks: jest.fn(),
			},
		});

		metadataLine.querySelector<HTMLElement>(".task-card__metadata-pill--blocked")?.click();

		expect(toggleBlockedByTasks).toHaveBeenCalledWith(card, expect.any(Object), true);
	});

	it.each([true, false])("toggles the blocking list with secondary badges enabled: %s", (showSecondaryBadges) => {
		const plugin = createPlugin();
		plugin.projectSubtasksService = {
			isTaskUsedAsProjectSync: () => false,
		} as typeof plugin.projectSubtasksService;
		const { card, metadataLine } = createMetadataHost();
		const badgesContainer = card.createDiv({ cls: "task-card__badges" });
		const task = createTask({ isBlocking: true, blocking: ["Tasks/dependent.md"] });
		const toggleBlockingTasks = jest.fn(async (_card: HTMLElement, _task: TaskInfo, expanded: boolean) => {
			if (expanded) card.createDiv({ cls: "task-card__blocking" });
			else card.querySelector(":scope > .task-card__blocking")?.remove();
		});
		const handlers = {
			toggleBlockingTasks,
			toggleBlockedByTasks: jest.fn(),
			toggleSubtasks: jest.fn(),
		};
		const propertyOptions = { showSecondaryBadges };
		const parentClick = jest.fn();
		card.addEventListener("click", parentClick);
		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions,
			handlers,
		});
		const metadata = { card, metadataLine, task, plugin, visibleProperties: ["blocking"], handlers };
		let [pill] = renderTaskCardMetadataLine(metadata);
		const badge = badgesContainer.querySelector<HTMLElement>(".task-card__blocking-toggle");

		pill.click();
		expect(toggleBlockingTasks).toHaveBeenCalledWith(card, task, true);
		expect(parentClick).not.toHaveBeenCalled();
		[pill] = renderTaskCardMetadataLine(metadata);
		expect(pill.getAttribute("role")).toBe("button");
		expect(pill.getAttribute("aria-expanded")).toBe("true");
		expect(pill.classList.contains("task-card__blocking-toggle--expanded")).toBe(true);
		if (showSecondaryBadges) {
			expect(badge?.getAttribute("aria-expanded")).toBe("true");
			expect(badge?.classList.contains("task-card__blocking-toggle--expanded")).toBe(true);
			badge?.click();
			expect(badge?.getAttribute("aria-expanded")).toBe("false");
			expect(badge?.classList.contains("task-card__blocking-toggle--expanded")).toBe(false);
		} else {
			expect(badge).toBeNull();
			pill.click();
		}
		expect(toggleBlockingTasks).toHaveBeenLastCalledWith(card, task, false);
		expect(pill.getAttribute("aria-expanded")).toBe("false");
		expect(pill.classList.contains("task-card__blocking-toggle--expanded")).toBe(false);
		expect(parentClick).not.toHaveBeenCalled();
	});
});

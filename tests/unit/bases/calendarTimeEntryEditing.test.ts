import { App, Menu, Modal } from "obsidian";
import type { ItemPointerArg } from "@tasknotes/calendar";
import {
	handleCalendarEventClick,
	handleCalendarEventContextMenu,
	type CalendarMenuContext,
} from "../../../src/bases/calendarMenus";
import { CalendarTaskProjection, calendarEntryToEvent } from "../../../src/bases/calendarModelEvents";
import { eventApiFromItem, toCalendarItems, type CalendarEventProps } from "../../../src/bases/calendarEngine";
import { TaskContextMenu } from "../../../src/components/TaskContextMenu";
import { TimeEntryEditorModal } from "../../../src/modals/TimeEntryEditorModal";
import { createI18nService } from "../../../src/i18n";
import { TaskActionCoordinator } from "../../../src/ui/TaskActionCoordinator";
import TaskNotesPlugin from "../../../src/main";
import type { TaskInfo } from "../../../src/types";

type MockMenuItem = Record<string, jest.Mock> | { type: string };
type MockMenu = { items: MockMenuItem[] };

const menuMock = Menu as unknown as jest.Mock;

describe("Editing a time entry from the calendar", () => {
	beforeEach(() => menuMock.mockClear());
	afterEach(() => {
		jest.restoreAllMocks();
		delete (Element.prototype as Partial<Element>).scrollIntoView;
	});

	it("should show the entry whose calendar block was right-clicked", async () => {
		const calendar = new CalendarDriver(taskWithTimeEntriesOn("2026-12-03", "2026-12-01", "2026-12-05"));

		await calendar.editTimeEntriesFromBlockMenu("2026-12-01");

		expect(calendar.highlightedEntries()).toEqual(["2026-12-01"]);
		expect(calendar.entriesScrolledTo()).toEqual(["2026-12-01"]);
	});

	it("should show the entry whose calendar block was clicked", async () => {
		const calendar = new CalendarDriver(taskWithTimeEntriesOn("2026-12-03", "2026-12-01", "2026-12-05"));

		await calendar.editTimeEntriesByClickingBlock("2026-12-03");

		expect(calendar.highlightedEntries()).toEqual(["2026-12-03"]);
		expect(calendar.entriesScrolledTo()).toEqual(["2026-12-03"]);
	});

	it("should keep the newest entry first when showing an older one", async () => {
		const calendar = new CalendarDriver(taskWithTimeEntriesOn("2026-12-03", "2026-12-01", "2026-12-05"));

		await calendar.editTimeEntriesByClickingBlock("2026-12-01");

		expect(calendar.listedEntries()).toEqual(["2026-12-05", "2026-12-03", "2026-12-01"]);
	});

	it("should open at the top when time entries are edited from a task card", () => {
		const calendar = new CalendarDriver(taskWithTimeEntriesOn("2026-12-03", "2026-12-01", "2026-12-05"));

		calendar.editTimeEntriesFromTaskCard();

		expect(calendar.highlightedEntries()).toEqual([]);
		expect(calendar.entriesScrolledTo()).toEqual([]);
	});

	function taskWithTimeEntriesOn(...days: string[]): TaskInfo {
		return {
			id: "Tasks/tracked.md",
			path: "Tasks/tracked.md",
			title: "Tracked task",
			status: "open",
			priority: "normal",
			timeEntries: days.map((day) => ({
				startTime: atLocalTime(day, 9).toISOString(),
				endTime: atLocalTime(day, 10).toISOString(),
			})),
		} as TaskInfo;
	}

	function atLocalTime(day: string, hour: number): Date {
		const [year, month, date] = day.split("-").map(Number);
		return new Date(year, month - 1, date, hour);
	}

	class CalendarDriver {
		private readonly plugin: TaskNotesPlugin;
		private readonly context: CalendarMenuContext;
		private readonly openedModals: Modal[] = [];
		private readonly scrolledTo: Element[] = [];

		constructor(private readonly task: TaskInfo) {
			this.plugin = createPlugin(task);
			const openedModals = this.openedModals;
			jest.spyOn(Modal.prototype, "open").mockImplementation(function (this: Modal) {
				openedModals.push(this);
				this.onOpen();
			});
			this.context = {
				plugin: this.plugin,
				expectImmediateUpdate: jest.fn(),
				refresh: jest.fn(async () => {}),
			} as unknown as CalendarMenuContext;
			const scrolledTo = this.scrolledTo;
			Element.prototype.scrollIntoView = function (this: Element) {
				scrolledTo.push(this);
			};
		}

		async editTimeEntriesFromBlockMenu(day: string): Promise<void> {
			handleCalendarEventContextMenu(this.context, this.pointerOnBlock(day, "contextmenu"));
			(await waitForMenuItem("Edit time entries")).onClick.mock.calls[0][0]();
		}

		async editTimeEntriesByClickingBlock(day: string): Promise<void> {
			await handleCalendarEventClick(this.context, this.pointerOnBlock(day, "click"));
		}

		editTimeEntriesFromTaskCard(): void {
			new TaskContextMenu({ task: this.task, plugin: this.plugin, targetDate: new Date() });
			const item = findMenuItem("Edit time entries");
			expect(item).toBeDefined();
			item!.onClick.mock.calls[0][0]();
		}

		highlightedEntries(): string[] {
			return Array.from(
				this.openedModal().contentEl.querySelectorAll(".time-entry-editor-modal__entry.is-focused")
			).map(dayOf);
		}

		entriesScrolledTo(): string[] {
			return this.scrolledTo.map(dayOf);
		}

		listedEntries(): string[] {
			return Array.from(
				this.openedModal().contentEl.querySelectorAll(".time-entry-editor-modal__entry")
			).map(dayOf);
		}

		private openedModal(): TimeEntryEditorModal {
			const modal = this.openedModals.find((opened) => opened instanceof TimeEntryEditorModal);
			expect(modal).toBeDefined();
			return modal as TimeEntryEditorModal;
		}

		private pointerOnBlock(day: string, type: "click" | "contextmenu"): ItemPointerArg<CalendarEventProps> {
			const projection = new CalendarTaskProjection(
				{ timezone: "UTC", now: atLocalTime(day, 12).toISOString(), settings: { showTimeEntries: true } },
				() => {}
			);
			projection.setTasks([this.task]);
			const events = projection
				.entriesInRange({ start: atLocalTime(day, 0).toISOString(), end: atLocalTime(day, 23).toISOString() })
				.filter((entry) => entry.type === "timeEntry")
				.map((entry) =>
					calendarEntryToEvent(entry, this.task, {
						getPriorityColor: () => undefined,
						getThemeTextColor: () => "inherit",
					})
				);
			const item = toCalendarItems(events).find(
				(candidate) => eventApiFromItem(candidate).start?.getTime() === atLocalTime(day, 9).getTime()
			);
			expect(item).toBeDefined();
			return {
				item,
				jsEvent: new MouseEvent(type, { button: type === "contextmenu" ? 2 : 0 }),
				el: document.createElement("div"),
			} as unknown as ItemPointerArg<CalendarEventProps>;
		}
	}
});

function dayOf(entryEl: Element): string {
	const startInput = entryEl.querySelector<HTMLInputElement>(".time-entry-editor-modal__datetime-input");
	return startInput!.value.slice(0, 10);
}

function createPlugin(task: TaskInfo): TaskNotesPlugin {
	const app = new App();
	const plugin = {
		app,
		i18n: createI18nService(),
		settings: {
			customStatuses: [{ value: "open", label: "Open", order: 0 }],
			customPriorities: [{ value: "normal", label: "Normal", weight: 0 }],
			calendarViewSettings: { enableTimeblocking: false },
			useFrontmatterMarkdownLinks: true,
		},
		statusManager: {
			getAllStatuses: jest.fn(() => [{ value: "open", label: "Open" }]),
			getNonCompletionStatuses: jest.fn(() => [{ value: "open", label: "Open" }]),
			isCompletedStatus: jest.fn(() => false),
		},
		priorityManager: {
			getAllPriorities: jest.fn(() => [{ value: "normal", label: "Normal" }]),
			getPrioritiesByWeight: jest.fn(() => [{ value: "normal", label: "Normal" }]),
		},
		taskService: {},
		cacheManager: {
			getAllContexts: jest.fn(() => []),
			getAllTasks: jest.fn(() => []),
			getTaskInfo: jest.fn(async () => task),
		},
		getActiveTimeSession: jest.fn(() => null),
		openTimeEntryEditor: TaskNotesPlugin.prototype.openTimeEntryEditor,
	} as unknown as TaskNotesPlugin;
	plugin.taskActionCoordinator = new TaskActionCoordinator(plugin);
	return plugin;
}

async function waitForMenuItem(title: string, timeoutMs = 1000): Promise<Record<string, jest.Mock>> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const item = findMenuItem(title);
		if (item) return item;
		if (Date.now() > deadline) throw new Error(`No "${title}" menu item appeared`);
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

function findMenuItem(title: string): Record<string, jest.Mock> | undefined {
	const seen = new Set<MockMenu>();
	const search = (menu: MockMenu | undefined): Record<string, jest.Mock> | undefined => {
		if (!menu || seen.has(menu)) return undefined;
		seen.add(menu);
		for (const item of menu.items) {
			if ("type" in item) continue;
			if (item.setTitle?.mock.calls[0]?.[0] === title) return item;
			const submenus = item.setSubmenu?.mock.results ?? [];
			const found = search(submenus[submenus.length - 1]?.value as MockMenu | undefined);
			if (found) return found;
		}
		return undefined;
	};
	for (const result of menuMock.mock.results) {
		const found = search(result.value as MockMenu);
		if (found) return found;
	}
	return undefined;
}

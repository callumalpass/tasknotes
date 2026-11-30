import { App, type MenuItem } from "obsidian";
import { getMenuOriginContext, menuItemAnchor } from "../../../src/components/task-context-menu/helpers";
import {
	closeActivePopover,
	isPopoverBlockedByModal,
	openPopover,
} from "../../../src/ui/kit/popover";
import { openTaskPropertyPicker } from "../../../src/ui/taskPropertyPickers";
import { openTaskRecurrencePicker } from "../../../src/ui/taskRecurrencePicker";
import type TaskNotesPlugin from "../../../src/main";
import type { TaskInfo } from "../../../src/types";

beforeEach(() => {
	Object.defineProperty(globalThis, "activeDocument", { configurable: true, value: document });
	Object.defineProperty(globalThis, "activeWindow", { configurable: true, value: window });
	document.body.empty();
	HTMLElement.prototype.scrollIntoView = jest.fn();
});

afterEach(() => {
	closeActivePopover();
});

function createMinimalPlugin(task: TaskInfo): TaskNotesPlugin {
	return {
		app: new App(),
		i18n: { translate: (descriptor: { message?: string }) => descriptor.message ?? "" },
		settings: {
			customStatuses: [
				{ id: "open", value: "open", label: "Open", color: "#888", isCompleted: false, order: 0 },
				{ id: "done", value: "done", label: "Done", color: "#0a0", isCompleted: true, order: 1 },
			],
			customPriorities: [
				{ id: "normal", value: "normal", label: "Normal", color: "#888", weight: 1 },
				{ id: "high", value: "high", label: "High", color: "#f00", weight: 2 },
			],
			calendarViewSettings: { firstDay: 1, timeFormat: "24" },
			taskIdentificationMethod: "tag",
			taskTag: "task",
		},
		statusManager: {
			getStatusesByOrder: () => [
				{ id: "open", value: "open", label: "Open", color: "#888", isCompleted: false, order: 0 },
				{ id: "done", value: "done", label: "Done", color: "#0a0", isCompleted: true, order: 1 },
			],
			getAllStatuses: () => [
				{ id: "open", value: "open", label: "Open", color: "#888", isCompleted: false, order: 0 },
				{ id: "done", value: "done", label: "Done", color: "#0a0", isCompleted: true, order: 1 },
			],
		},
		priorityManager: {
			getPrioritiesByWeight: () => [
				{ id: "high", value: "high", label: "High", color: "#f00", weight: 2 },
				{ id: "normal", value: "normal", label: "Normal", color: "#888", weight: 1 },
			],
			getAllPriorities: () => [
				{ id: "high", value: "high", label: "High", color: "#f00", weight: 2 },
				{ id: "normal", value: "normal", label: "Normal", color: "#888", weight: 1 },
			],
		},
		cacheManager: {
			getTaskInfo: jest.fn(async () => task),
			getAllTasks: jest.fn(async () => [task]),
		},
	} as unknown as TaskNotesPlugin;
}

describe("issue #2751: modal subtask pickers and context menu anchors", () => {
	const subtask: TaskInfo = {
		title: "Subtask",
		status: "open",
		priority: "normal",
		path: "Tasks/Subtask.md",
		archived: false,
	};

	it("blocks background anchors when a modal is open, but allows element and menu anchors inside the topmost modal", () => {
		const backgroundAnchor = document.body.createEl("button");
		const modal = document.body.createDiv({ cls: "modal-container" });
		const subtaskDot = modal.createEl("button");

		expect(isPopoverBlockedByModal(backgroundAnchor)).toBe(true);
		expect(isPopoverBlockedByModal({ x: 50, y: 50 })).toBe(true);
		expect(isPopoverBlockedByModal(subtaskDot)).toBe(false);
		expect(isPopoverBlockedByModal({ x: 50, y: 50, modal })).toBe(false);

		const topModal = document.body.createDiv({ cls: "modal-container" });
		expect(isPopoverBlockedByModal(subtaskDot)).toBe(true);
		expect(isPopoverBlockedByModal({ x: 50, y: 50, modal })).toBe(true);
		expect(isPopoverBlockedByModal({ x: 50, y: 50, modal: topModal })).toBe(false);

		topModal.remove();
		modal.remove();
		expect(isPopoverBlockedByModal({ x: 50, y: 50, modal })).toBe(true);
	});

	it("mounts point-anchored popovers inside their originating modal and dismisses them on click inside that modal", () => {
		const modal = document.body.createDiv({ cls: "modal-container" });
		const modalContent = modal.createDiv({ cls: "modal" });

		const popover = openPopover({ anchor: { x: 100, y: 120, modal } });
		expect(popover.el.parentElement).toBe(modal);

		modalContent.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
		modalContent.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
		expect(popover.el.isConnected).toBe(false);
	});

	it("preserves enclosing modal context through getMenuOriginContext and menuItemAnchor", () => {
		const modal = document.body.createDiv({ cls: "modal-container" });
		const card = modal.createDiv({ cls: "task-card" });
		const event = new MouseEvent("contextmenu", { clientX: 80, clientY: 90, bubbles: true });
		Object.defineProperty(event, "target", { value: card });

		const origin = getMenuOriginContext(event);
		expect(origin.modal).toBe(modal);

		const anchor = menuItemAnchor({} as MenuItem, event, origin);
		expect(anchor).toEqual({ x: 80, y: 90, modal });

		const outsideEvent = new MouseEvent("contextmenu", { clientX: 40, clientY: 60, bubbles: true });
		Object.defineProperty(outsideEvent, "target", { value: document.body });
		expect(menuItemAnchor({} as MenuItem, outsideEvent, getMenuOriginContext(outsideEvent))).toEqual({
			x: 40,
			y: 60,
		});
	});

	it("opens property and recurrence pickers for subtask controls and context menu items inside a modal", async () => {
		const plugin = createMinimalPlugin(subtask);
		const modal = document.body.createDiv({ cls: "modal-container" });
		const priorityDot = modal.createEl("button");
		const backgroundCard = document.body.createDiv();

		await openTaskPropertyPicker(plugin, "priority", [subtask], backgroundCard);
		expect(document.querySelector(".tn-popover")).toBeNull();

		await openTaskPropertyPicker(plugin, "priority", [subtask], priorityDot);
		expect(modal.querySelector(".tn-popover")).not.toBeNull();
		closeActivePopover();

		await openTaskPropertyPicker(plugin, "status", [subtask], { x: 120, y: 140, modal });
		expect(modal.querySelector(".tn-popover")).not.toBeNull();
		closeActivePopover();

		await openTaskRecurrencePicker(plugin, subtask, { x: 120, y: 160, modal });
		expect(modal.querySelector(".tn-popover")).not.toBeNull();
		closeActivePopover();
	});
});

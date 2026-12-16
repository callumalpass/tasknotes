import { observeTranslation as mockObserveTranslation, englishText as mockEnglishText, conceptDescriptor as mockConceptDescriptor } from "../../helpers/real-i18n";
import type TaskNotesPlugin from "../../../src/main";
import type { TaskInfo } from "../../../src/types";
import {
	renderTaskCardSecondaryBadges,
	syncTaskCardBlockedByExpansionControls,
	toggleTaskCardBlockedByExpansion,
	updateTaskCardSecondaryBadges,
	type TaskCardSecondaryBadgeHandlers,
} from "../../../src/ui/taskCardSecondaryBadges";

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

function createPlugin(overrides: Partial<TaskNotesPlugin> = {}): TaskNotesPlugin {
	return {
		settings: {
			showExpandableSubtasks: true,
			expandSubtasksByDefault: false,
			enableDebugLogging: false,
		},
		app: {
			vault: {
				getAbstractFileByPath: jest.fn(() => null),
			},
			metadataCache: {
				getFirstLinkpathDest: jest.fn(() => null),
			},
		},
		i18n: {
			translate: mockObserveTranslation(),
		},
		projectSubtasksService: {
			isTaskUsedAsProjectSync: jest.fn(() => false),
			isTaskUsedAsProject: jest.fn(async () => false),
		},
		expandedProjectsService: {
			isExpanded: jest.fn(() => false),
			toggle: jest.fn(() => true),
		},
		...overrides,
	} as unknown as TaskNotesPlugin;
}

function createHandlers(): jest.Mocked<TaskCardSecondaryBadgeHandlers> {
	return {
		toggleSubtasks: jest.fn(async () => undefined),
		toggleBlockingTasks: jest.fn(async () => undefined),
		toggleBlockedByTasks: jest.fn(async () => undefined),
	};
}

function createCard() {
	const card = document.createElement("div");
	card.className = "task-card";
	const mainRow = card.createDiv({ cls: "task-card__main-row" });
	const badgesContainer = mainRow.createDiv({ cls: "task-card__badges" });
	document.body.appendChild(card);
	return { card, mainRow, badgesContainer };
}

describe("taskCardSecondaryBadges", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
		jest.clearAllMocks();
	});

	it("renders recurrence, reminder, details, project, chevron, and dependency controls", () => {
		const plugin = createPlugin();
		(plugin.projectSubtasksService.isTaskUsedAsProjectSync as jest.Mock).mockReturnValue(true);
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockReturnValue(true);
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask({
			recurrence: "FREQ=DAILY",
			reminders: [
				{
					id: "reminder-1",
					type: "absolute",
					absoluteTime: "2026-05-19T09:00:00",
				},
			],
			blocking: ["Tasks/dependent.md"],
			blockedBy: [{ uid: "Tasks/blocker.md", reltype: "FINISHTOSTART" }],
		});

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: true,
			propertyOptions: {},
			handlers,
		});

		expect(card.querySelector(".task-card__recurring-indicator")).not.toBeNull();
		expect(badgesContainer.classList.contains("task-card__badges--interactive")).toBe(true);
		expect(card.classList.contains("task-card--has-interactive-badges")).toBe(true);
		expect(card.classList.contains("task-card--has-decorative-badges")).toBe(false);
		expect(card.querySelector(".task-card__reminder-indicator")).not.toBeNull();
		expect(card.querySelector(".task-card__details-indicator")).not.toBeNull();
		expect(card.querySelector(".task-card__project-indicator")).not.toBeNull();
		expect(card.querySelector(".task-card__chevron--expanded")).not.toBeNull();
		expect(card.querySelector(".task-card__blocking-toggle")?.getAttribute("role")).toBe(
			"button"
		);
		expect(card.querySelector(".task-card__blocked-toggle")?.getAttribute("role")).toBe(
			"button"
		);
		expect(handlers.toggleSubtasks).toHaveBeenCalledWith(card, task, true);
	});

	it("toggles the inline subtask list when the project folder badge is clicked", async () => {
		const plugin = createPlugin();
		(plugin.projectSubtasksService.isTaskUsedAsProjectSync as jest.Mock).mockReturnValue(true);
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockReturnValue(false);
		(plugin.expandedProjectsService?.toggle as jest.Mock).mockReturnValue(true);
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask();

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});

		const folder = card.querySelector<HTMLElement>(".task-card__project-indicator");
		expect(folder).not.toBeNull();

		folder?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await Promise.resolve();
		await Promise.resolve();

		expect(plugin.expandedProjectsService?.toggle).toHaveBeenCalledWith(task.path, false);
		expect(handlers.toggleSubtasks).toHaveBeenCalledWith(card, task, true);
	});

	it("keeps the project badge inert when expandable subtasks are disabled", async () => {
		const plugin = createPlugin({
			settings: {
				showExpandableSubtasks: false,
				expandSubtasksByDefault: false,
				enableDebugLogging: false,
			},
		} as unknown as Partial<TaskNotesPlugin>);
		(plugin.projectSubtasksService.isTaskUsedAsProjectSync as jest.Mock).mockReturnValue(true);
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockReturnValue(true);
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask();

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});

		const folder = card.querySelector<HTMLElement>(".task-card__project-indicator");
		expect(folder).not.toBeNull();
		expect(folder?.getAttribute("role")).toBeNull();
		expect(card.classList.contains("task-card--has-interactive-badges")).toBe(false);
		expect(card.classList.contains("task-card--has-decorative-badges")).toBe(true);
		expect(folder?.getAttribute("aria-label")).toBe("This task is used as a project");
		expect(card.querySelector(".task-card__chevron")).toBeNull();
		expect(plugin.expandedProjectsService?.isExpanded).not.toHaveBeenCalled();
		expect(handlers.toggleSubtasks).not.toHaveBeenCalled();

		folder?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await Promise.resolve();

		expect(plugin.expandedProjectsService?.toggle).not.toHaveBeenCalled();
		expect(handlers.toggleSubtasks).not.toHaveBeenCalled();
	});

	it("does not auto-expand subtasks when expandable subtasks are disabled", () => {
		const plugin = createPlugin({
			settings: {
				// The user disabled expandable subtasks but left expand-by-default on.
				showExpandableSubtasks: false,
				expandSubtasksByDefault: true,
				enableDebugLogging: false,
			},
		} as unknown as Partial<TaskNotesPlugin>);
		(plugin.projectSubtasksService.isTaskUsedAsProjectSync as jest.Mock).mockReturnValue(true);
		// Reflect the real service: an untoggled project falls back to the passed default.
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockImplementation(
			(_path: string, def: boolean) => def
		);
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask();

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});

		// The disabled feature must not consult saved expansion state or render subtasks.
		expect(plugin.expandedProjectsService?.isExpanded).not.toHaveBeenCalled();
		expect(handlers.toggleSubtasks).not.toHaveBeenCalled();
	});

	it("update path removes project-badge interaction when expandable subtasks are disabled", async () => {
		const plugin = createPlugin({
			settings: {
				showExpandableSubtasks: true,
				expandSubtasksByDefault: false,
				enableDebugLogging: false,
			},
		} as unknown as Partial<TaskNotesPlugin>);
		(plugin.projectSubtasksService.isTaskUsedAsProjectSync as jest.Mock).mockReturnValue(true);
		(plugin.projectSubtasksService.isTaskUsedAsProject as jest.Mock).mockResolvedValue(true);
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockReturnValue(false);
		const handlers = createHandlers();
		const { card, mainRow, badgesContainer } = createCard();
		const task = createTask();

		// Initial render: both project controls are interactive.
		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});
		expect(handlers.toggleSubtasks).not.toHaveBeenCalled();

		const originalFolder = card.querySelector<HTMLElement>(".task-card__project-indicator");
		expect(badgesContainer.classList.contains("task-card__badges--interactive")).toBe(true);
		expect(originalFolder?.getAttribute("role")).toBe("button");
		expect(card.querySelector(".task-card__chevron")).not.toBeNull();

		// Disable expandable subtasks while the card is mounted. The update must
		// recreate the folder as an inert indicator and remove the chevron.
		plugin.settings.showExpandableSubtasks = false;
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockReturnValue(true);
		updateTaskCardSecondaryBadges({
			card,
			mainRow,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		const updatedFolder = card.querySelector<HTMLElement>(".task-card__project-indicator");
		expect(updatedFolder).not.toBe(originalFolder);
		expect(badgesContainer.classList.contains("task-card__badges--interactive")).toBe(false);
		expect(updatedFolder?.getAttribute("role")).toBeNull();
		expect(updatedFolder?.getAttribute("aria-label")).toBe("This task is used as a project");
		expect(card.querySelector(".task-card__chevron")).toBeNull();
		expect(plugin.expandedProjectsService?.isExpanded).toHaveBeenCalledTimes(1);
		expect(handlers.toggleSubtasks).not.toHaveBeenCalled();

		updatedFolder?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await Promise.resolve();
		expect(plugin.expandedProjectsService?.toggle).not.toHaveBeenCalled();
	});

	it("keeps secondary badges omitted when the option is disabled", () => {
		const plugin = createPlugin();
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask({
			recurrence: "FREQ=DAILY",
			blocking: ["Tasks/dependent.md"],
		});

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: true,
			propertyOptions: { showSecondaryBadges: false },
			handlers,
		});

		expect(badgesContainer.childElementCount).toBe(0);
		expect(card.classList.contains("task-card--has-interactive-badges")).toBe(false);
		expect(card.classList.contains("task-card--has-decorative-badges")).toBe(false);
	});

	it("updates, creates, refreshes, and removes secondary badge controls", async () => {
		const plugin = createPlugin();
		(plugin.projectSubtasksService.isTaskUsedAsProject as jest.Mock).mockResolvedValue(true);
		(plugin.expandedProjectsService?.isExpanded as jest.Mock).mockReturnValue(false);
		const handlers = createHandlers();
		const { card, mainRow } = createCard();
		const expandedBlocking = card.createDiv({ cls: "task-card__blocking" });
		expandedBlocking.textContent = "expanded";
		const task = createTask({
			recurrence: "FREQ=DAILY",
			blocking: ["Tasks/dependent.md"],
			blockedBy: [{ uid: "Tasks/blocker.md", reltype: "FINISHTOSTART" }],
		});

		updateTaskCardSecondaryBadges({
			card,
			mainRow,
			task,
			plugin,
			hasDetails: true,
			propertyOptions: {},
			handlers,
		});
		await Promise.resolve();

		expect(card.querySelector(".task-card__recurring-indicator")).not.toBeNull();
		expect(card.querySelector(".task-card__details-indicator")).not.toBeNull();
		expect(card.querySelector(".task-card__project-indicator")).not.toBeNull();
		expect(card.querySelector(".task-card__chevron")).not.toBeNull();
		expect(card.querySelector(".task-card__blocking-toggle")?.dataset.count).toBe("1");
		expect(card.querySelector(".task-card__blocked-toggle")?.dataset.count).toBe("1");

		updateTaskCardSecondaryBadges({
			card,
			mainRow,
			task: createTask(),
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});
		await Promise.resolve();

		expect(card.querySelector(".task-card__recurring-indicator")).toBeNull();
		expect(card.querySelector(".task-card__details-indicator")).toBeNull();
		expect(card.querySelector(".task-card__blocking-toggle")).toBeNull();
		expect(card.querySelector(".task-card__blocked-toggle")).toBeNull();
		expect(card.querySelector(".task-card__blocking")).toBeNull();
	});

	it("syncs blocked-by expansion controls and toggles via the injected handler", async () => {
		const plugin = createPlugin();
		const handlers = createHandlers();
		const { card } = createCard();
		const toggle = card.createDiv({ cls: "task-card__blocked-toggle" });
		const pill = card.createDiv({ cls: "task-card__metadata-pill--blocked" });
		pill.setAttribute("role", "button");
		const task = createTask({
			blockedBy: [{ uid: "Tasks/blocker.md", reltype: "FINISHTOSTART" }],
		});

		syncTaskCardBlockedByExpansionControls(card, true);
		expect(toggle.classList.contains("task-card__blocked-toggle--expanded")).toBe(true);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(pill.getAttribute("aria-expanded")).toBe("true");

		await toggleTaskCardBlockedByExpansion({ card, task, plugin, handlers });
		expect(handlers.toggleBlockedByTasks).toHaveBeenCalledWith(card, task, true);

		card.createDiv({ cls: "task-card__blocked-by" });
		await toggleTaskCardBlockedByExpansion({ card, task, plugin, handlers });
		expect(handlers.toggleBlockedByTasks).toHaveBeenLastCalledWith(card, task, false);
	});

	it("removes stale secondary badges and relationship containers when updates disable them", () => {
		const plugin = createPlugin();
		const handlers = createHandlers();
		const { card, mainRow } = createCard();
		card.createDiv({ cls: "task-card__recurring-indicator" });
		card.createDiv({ cls: "task-card__blocking-toggle" });
		card.createDiv({ cls: "task-card__blocked-by" });

		updateTaskCardSecondaryBadges({
			card,
			mainRow,
			task: createTask({ recurrence: "FREQ=DAILY" }),
			plugin,
			hasDetails: true,
			propertyOptions: { showSecondaryBadges: false },
			handlers,
		});

		expect(card.querySelector(".task-card__recurring-indicator")).toBeNull();
		expect(card.querySelector(".task-card__blocking-toggle")).toBeNull();
		expect(card.querySelector(".task-card__blocked-by")).toBeNull();
	});
	it("shows a paperclip with the attachment count and keeps it in sync on update", () => {
		const plugin = createPlugin();
		const handlers = createHandlers();
		const { card, mainRow, badgesContainer } = createCard();

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task: createTask({ attachments: ["[[Files/a.pdf]]", "[[Files/b.png]]"] }),
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});

		const indicator = card.querySelector<HTMLElement>(".task-card__attachment-indicator");
		expect(indicator).not.toBeNull();
		expect(indicator?.querySelector(".task-card__attachment-count")?.textContent).toBe("2");
		expect(indicator?.getAttribute("aria-label")).toBe("2 attachments");

		const update = (attachments: string[]) =>
			updateTaskCardSecondaryBadges({
				card,
				mainRow,
				task: createTask({ attachments }),
				plugin,
				hasDetails: false,
				propertyOptions: {},
				handlers,
			});

		update(["[[Files/a.pdf]]"]);
		expect(card.querySelectorAll(".task-card__attachment-indicator")).toHaveLength(1);
		expect(card.querySelector(".task-card__attachment-count")?.textContent).toBe("1");
		expect(card.querySelector(".task-card__attachment-indicator")?.getAttribute("aria-label")).toBe("1 attachment");

		update([]);
		expect(card.querySelector(".task-card__attachment-indicator")).toBeNull();
	});

	it("hides the recurrence indicator when recurrence is not a visible property", () => {
		const plugin = createPlugin();
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask({ recurrence: "FREQ=DAILY" });

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: { visibleProperties: ["status", "due"] },
			handlers,
		});

		expect(card.querySelector(".task-card__recurring-indicator")).toBeNull();
	});

	it("hides the recurrence indicator when the defaults deselect recurrence", () => {
		const plugin = createPlugin();
		plugin.settings.defaultVisibleProperties = ["status", "due"];
		const handlers = createHandlers();
		const { card, badgesContainer } = createCard();
		const task = createTask({ recurrence: "FREQ=DAILY" });

		renderTaskCardSecondaryBadges({
			card,
			badgesContainer,
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});
		expect(card.querySelector(".task-card__recurring-indicator")).toBeNull();

		plugin.settings.defaultVisibleProperties = ["status", "recurrence"];
		updateTaskCardSecondaryBadges({
			card,
			mainRow: card.querySelector(".task-card__main-row"),
			task,
			plugin,
			hasDetails: false,
			propertyOptions: {},
			handlers,
		});
		expect(card.querySelector(".task-card__recurring-indicator")).not.toBeNull();
	});
});

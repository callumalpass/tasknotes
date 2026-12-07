import { observeTranslation as mockObserveTranslation, englishText as mockEnglishText, conceptDescriptor as mockConceptDescriptor } from "../../helpers/real-i18n";
import {
	createTaskModalBlockedByField,
	createTaskModalBlockingField,
	createTaskModalListField,
	createTaskModalProjectsField,
	createTaskModalSubtasksField,
	type TaskModalOrganizationFieldContext,
} from "../../../src/modals/taskModalOrganizationFields";

function createContext(): TaskModalOrganizationFieldContext {
	return {
		translate: mockObserveTranslation(),
	};
}

describe("taskModalOrganizationFields", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
		jest.clearAllMocks();
	});

	it("groups the title and its list in one section", () => {
		const container = document.createElement("div");

		const list = createTaskModalListField(container, {
			label: "Subtasks",
			buttonText: "Add",
			buttonTooltip: "Choose subtasks",
			onButtonClick: jest.fn(),
		});

		expect(container.classList.contains("tn-task-modal__list-section")).toBe(true);
		expect(list.parentElement).toBe(container);
	});

	it("puts the add button on the label's line as a small bordered button with a plus icon", () => {
		const container = document.createElement("div");
		const existingList = document.createElement("div");
		const onButtonClick = jest.fn();

		const list = createTaskModalListField(container, {
			label: "Projects",
			buttonText: "Add project",
			buttonTooltip: "Choose a project",
			onButtonClick,
			listElement: existingList,
		});

		const button = container.querySelector<HTMLButtonElement>("button");
		expect(list).toBe(existingList);
		expect(container.textContent).toContain("Projects");
		expect(button?.textContent).toBe("Add project");
		expect(button?.title).toBe("Choose a project");
		expect(container.firstElementChild?.classList.contains("tn-task-modal__list-header")).toBe(true);
		expect(button?.classList.contains("tn-btn")).toBe(true);
		expect(button?.classList.contains("tn-btn--sm")).toBe(true);
		expect(button?.firstElementChild?.classList.contains("tn-task-modal__list-action-icon")).toBe(true);

		button?.click();
		expect(onButtonClick).toHaveBeenCalledTimes(1);
	});

	it("creates the projects field with translated copy and a new list element", () => {
		const container = document.createElement("div");
		const onButtonClick = jest.fn();

		const list = createTaskModalProjectsField(createContext(), {
			container,
			onButtonClick,
		});

		const button = container.querySelector<HTMLButtonElement>("button");
		expect(list.classList.contains("task-projects-list")).toBe(true);
		expect(container.textContent).toContain(mockEnglishText(mockConceptDescriptor("modals.task.organization.projects")));
		expect(button?.textContent).toBe("Add");
		expect(button?.title).toBe(mockEnglishText(mockConceptDescriptor("modals.task.projectsTooltip")));

		button?.click();
		expect(onButtonClick).toHaveBeenCalledTimes(1);
	});

	it("creates the subtasks field with translated copy and preserves existing lists", () => {
		const container = document.createElement("div");
		const existingList = document.createElement("div");
		const onButtonClick = jest.fn();

		const list = createTaskModalSubtasksField(createContext(), {
			container,
			onButtonClick,
			listElement: existingList,
		});

		const button = container.querySelector<HTMLButtonElement>("button");
		expect(list).toBe(existingList);
		expect(container.textContent).toContain(mockEnglishText(mockConceptDescriptor("modals.task.organization.subtasks")));
		expect(button?.textContent).toBe("Add");
		expect(button?.title).toBe(mockEnglishText(mockConceptDescriptor("modals.task.organization.addSubtasksTooltip")));

		button?.click();
		expect(onButtonClick).toHaveBeenCalledTimes(1);
	});

	it("creates the blocked-by dependency field with translated copy", () => {
		const container = document.createElement("div");
		const onButtonClick = jest.fn();

		const list = createTaskModalBlockedByField(createContext(), {
			container,
			onButtonClick,
		});

		const button = container.querySelector<HTMLButtonElement>("button");
		expect(list.classList.contains("task-projects-list")).toBe(true);
		expect(container.textContent).toContain(mockEnglishText(mockConceptDescriptor("modals.task.dependencies.blockedBy")));
		expect(button?.textContent).toBe("Add");
		expect(button?.title).toBe(mockEnglishText(mockConceptDescriptor("modals.task.dependencies.selectTaskTooltip")));

		button?.click();
		expect(onButtonClick).toHaveBeenCalledTimes(1);
	});

	it("creates the blocking dependency field with translated copy and preserves existing lists", () => {
		const container = document.createElement("div");
		const existingList = document.createElement("div");
		const onButtonClick = jest.fn();

		const list = createTaskModalBlockingField(createContext(), {
			container,
			onButtonClick,
			listElement: existingList,
		});

		const button = container.querySelector<HTMLButtonElement>("button");
		expect(list).toBe(existingList);
		expect(container.textContent).toContain(mockEnglishText(mockConceptDescriptor("modals.task.dependencies.blocking")));
		expect(button?.textContent).toBe("Add");
		expect(button?.title).toBe(mockEnglishText(mockConceptDescriptor("modals.task.dependencies.selectTaskTooltip")));

		button?.click();
		expect(onButtonClick).toHaveBeenCalledTimes(1);
	});
});

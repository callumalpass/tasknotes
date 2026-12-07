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

describe("folding a list section", () => {
	const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

	function renderSubtasks(itemCount: number) {
		const container = document.body.createDiv();
		const onButtonClick = jest.fn();
		const list = createTaskModalListField(container, {
			label: "Subtasks",
			buttonText: "Add",
			buttonTooltip: "Choose subtasks",
			onButtonClick,
		});
		for (let i = 0; i < itemCount; i++) list.createDiv({ cls: "task-project-item" });
		const header = container.querySelector(".tn-task-modal__list-chevron")!.parentElement!;
		const addButton = container.querySelector<HTMLButtonElement>("button")!;
		return { container, list, header, addButton, onButtonClick };
	}

	beforeEach(() => {
		document.body.innerHTML = "";
	});

	it("shows how many items the list holds", async () => {
		const { header, list } = renderSubtasks(2);
		await settle();

		expect(header.querySelector(".tn-task-modal__list-count")?.textContent).toBe("2");

		list.createDiv({ cls: "task-project-item" });
		await settle();
		expect(header.querySelector(".tn-task-modal__list-count")?.textContent).toBe("3");
	});

	it("folds and unfolds the list when its header is clicked", async () => {
		const { container, header } = renderSubtasks(2);
		await settle();

		header.click();
		expect(container.classList.contains("is-collapsed")).toBe(true);
		expect(header.getAttribute("aria-expanded")).toBe("false");

		header.click();
		expect(container.classList.contains("is-collapsed")).toBe(false);
		expect(header.getAttribute("aria-expanded")).toBe("true");
	});

	it("folds from the keyboard", async () => {
		const { container, header } = renderSubtasks(1);
		await settle();

		expect(header.getAttribute("role")).toBe("button");
		expect(header.tabIndex).toBe(0);
		header.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		expect(container.classList.contains("is-collapsed")).toBe(true);

		header.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
		expect(container.classList.contains("is-collapsed")).toBe(false);
	});

	it("reads the title and its count as separate words", async () => {
		const { header } = renderSubtasks(2);
		await settle();

		expect(header.textContent).toBe("Subtasks 2");
	});

	it("unfolds a folded list when its add button is used", async () => {
		const { container, header, addButton, onButtonClick } = renderSubtasks(1);
		await settle();
		header.click();

		addButton.click();

		expect(onButtonClick).toHaveBeenCalled();
		expect(container.classList.contains("is-collapsed")).toBe(false);
	});

	it("keeps an open list open when its add button is used", async () => {
		const { container, addButton } = renderSubtasks(1);
		await settle();

		addButton.click();

		expect(container.classList.contains("is-collapsed")).toBe(false);
	});

	it("keeps Enter and Space from reaching the modal", async () => {
		const { header } = renderSubtasks(1);
		await settle();

		for (const key of ["Enter", " "]) {
			const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
			header.dispatchEvent(event);
			expect(event.defaultPrevented).toBe(true);
		}
	});

	it("ignores a held key", async () => {
		const { container, header } = renderSubtasks(1);
		await settle();
		header.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));

		const held = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true, repeat: true });
		header.dispatchEvent(held);

		expect(container.classList.contains("is-collapsed")).toBe(true);
		expect(held.defaultPrevented).toBe(true);
	});

	it("does not fold an empty list or offer its title as a button", async () => {
		const { container, header } = renderSubtasks(0);
		await settle();

		header.click();

		expect(container.classList.contains("is-collapsed")).toBe(false);
		expect(header.hasAttribute("role")).toBe(false);
		expect(header.querySelector(".tn-task-modal__list-count")?.textContent).toBe("");
	});

	it("unfolds when the last item is removed", async () => {
		const { container, header, list } = renderSubtasks(1);
		await settle();
		header.click();

		list.empty();
		await settle();

		expect(container.classList.contains("is-collapsed")).toBe(false);
		expect(header.hasAttribute("aria-expanded")).toBe(false);
	});

	it("unfolds when an item is added to a folded list", async () => {
		const { container, header, list } = renderSubtasks(1);
		await settle();
		header.click();

		list.createDiv({ cls: "task-project-item" });
		await settle();

		expect(container.classList.contains("is-collapsed")).toBe(false);
	});

	it("stays folded when the list is redrawn with the same items", async () => {
		const { container, header, list } = renderSubtasks(2);
		await settle();
		header.click();

		const item = () => Object.assign(document.createElement("div"), { className: "task-project-item" });
		list.replaceChildren(item(), item());
		await settle();

		expect(container.classList.contains("is-collapsed")).toBe(true);
	});
});

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { type ButtonComponent, Setting, setIcon } from "obsidian";

interface TaskModalListFieldOptions {
	label: string;
	buttonText: string;
	buttonTooltip: string;
	onButtonClick: () => void;
	listElement?: HTMLElement;
}

export interface TaskModalOrganizationFieldContext {
	translate: (key: MessageDescriptor) => string;
}

export interface CreateTaskModalOrganizationFieldOptions {
	container: HTMLElement;
	onButtonClick: () => void;
	listElement?: HTMLElement;
}

/** Styles the button as the list header's small add action. */
export function styleTaskModalListAction(button: ButtonComponent): void {
	const { buttonEl } = button;
	buttonEl.addClasses(["tn-btn", "tn-btn--sm", "tn-task-modal__list-action"]);
	const icon = buttonEl.createSpan({ cls: "tn-task-modal__list-action-icon", prepend: true });
	setIcon(icon, "plus");
}

/**
 * Folds the list when its header is tapped and shows how many items it holds.
 * An empty list does not fold, and a list unfolds when an item is added.
 */
export function makeTaskModalListSectionFoldable(
	section: HTMLElement,
	setting: Setting,
	list: HTMLElement
): void {
	const { controlEl, nameEl, settingEl } = setting;
	section.addClass("tn-task-modal__list-section");
	settingEl.addClass("tn-task-modal__list-header");
	const chevron = nameEl.createSpan({ cls: "tn-task-modal__list-chevron", prepend: true });
	setIcon(chevron, "chevron-down");
	// The space keeps a screen reader from reading the title and count as one word.
	nameEl.appendText(" ");
	const countEl = nameEl.createSpan({ cls: "tn-task-modal__list-count" });

	const setCollapsed = (collapsed: boolean) => {
		section.toggleClass("is-collapsed", collapsed);
		if (list.childElementCount > 0) {
			nameEl.setAttr("aria-expanded", collapsed ? "false" : "true");
		}
	};
	const toggle = () => {
		if (list.childElementCount > 0) setCollapsed(!section.hasClass("is-collapsed"));
	};

	settingEl.addEventListener("click", (event) => {
		if (controlEl.contains(event.target as Node | null)) {
			setCollapsed(false);
		} else {
			toggle();
		}
	});
	nameEl.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		if (!event.repeat) toggle();
	});

	let shownCount = 0;
	const showCount = () => {
		const count = list.childElementCount;
		const hasItems = count > 0;
		countEl.setText(hasItems ? String(count) : "");
		section.toggleClass("has-items", hasItems);
		if (hasItems) {
			nameEl.setAttrs({ role: "button", tabindex: "0" });
			setCollapsed(count <= shownCount && section.hasClass("is-collapsed"));
			shownCount = count;
		} else {
			section.removeClass("is-collapsed");
			for (const attr of ["role", "tabindex", "aria-expanded"]) {
				nameEl.removeAttribute(attr);
			}
		}
	};
	showCount();
	new MutationObserver(showCount).observe(list, { childList: true });
}

export function createTaskModalListField(
	container: HTMLElement,
	options: TaskModalListFieldOptions
): HTMLElement {
	const setting = new Setting(container).setName(options.label);
	setting.addButton((button) => {
		button
			.setButtonText(options.buttonText)
			.setTooltip(options.buttonTooltip)
			.onClick(options.onButtonClick);
		styleTaskModalListAction(button);
	});

	const list = options.listElement ?? container.createDiv({ cls: "task-projects-list" });
	makeTaskModalListSectionFoldable(container, setting, list);
	return list;
}

export function createTaskModalProjectsField(
	context: TaskModalOrganizationFieldContext,
	options: CreateTaskModalOrganizationFieldOptions
): HTMLElement {
	return createTaskModalListField(options.container, {
		label: context.translate(
			msg({ message: "Projects", context: "modals.task.organization.projects" })
		),
		buttonText: context.translate(
			msg({ message: "Add", context: "modals.task.organization.addButton" })
		),
		buttonTooltip: context.translate(
			msg({
				message: "Select a project note using fuzzy search",
				context: "modals.task.projectsTooltip",
			})
		),
		onButtonClick: options.onButtonClick,
		listElement: options.listElement,
	});
}

export function createTaskModalSubtasksField(
	context: TaskModalOrganizationFieldContext,
	options: CreateTaskModalOrganizationFieldOptions
): HTMLElement {
	return createTaskModalListField(options.container, {
		label: context.translate(
			msg({ message: "Subtasks", context: "modals.task.organization.subtasks" })
		),
		buttonText: context.translate(
			msg({ message: "Add", context: "modals.task.organization.addButton" })
		),
		buttonTooltip: context.translate(
			msg({
				message: "Select tasks to make them subtasks of this task",
				context: "modals.task.organization.addSubtasksTooltip",
			})
		),
		onButtonClick: options.onButtonClick,
		listElement: options.listElement,
	});
}

export function createTaskModalBlockedByField(
	context: TaskModalOrganizationFieldContext,
	options: CreateTaskModalOrganizationFieldOptions
): HTMLElement {
	return createTaskModalListField(options.container, {
		label: context.translate(
			msg({ message: "Blocked by", context: "modals.task.dependencies.blockedBy" })
		),
		buttonText: context.translate(
			msg({ message: "Add", context: "modals.task.organization.addButton" })
		),
		buttonTooltip: context.translate(
			msg({
				message: "Select a task note using fuzzy search",
				context: "modals.task.dependencies.selectTaskTooltip",
			})
		),
		onButtonClick: options.onButtonClick,
		listElement: options.listElement,
	});
}

export function createTaskModalBlockingField(
	context: TaskModalOrganizationFieldContext,
	options: CreateTaskModalOrganizationFieldOptions
): HTMLElement {
	return createTaskModalListField(options.container, {
		label: context.translate(
			msg({ message: "Blocking", context: "modals.task.dependencies.blocking" })
		),
		buttonText: context.translate(
			msg({ message: "Add", context: "modals.task.organization.addButton" })
		),
		buttonTooltip: context.translate(
			msg({
				message: "Select a task note using fuzzy search",
				context: "modals.task.dependencies.selectTaskTooltip",
			})
		),
		onButtonClick: options.onButtonClick,
		listElement: options.listElement,
	});
}

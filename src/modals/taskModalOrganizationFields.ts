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

/** Places a list's add action on the same line as its label, as a small button with a plus icon. */
export function styleTaskModalListAction(setting: Setting, button: ButtonComponent): void {
	setting.settingEl.addClass("tn-task-modal__list-header");
	const { buttonEl } = button;
	buttonEl.addClasses(["tn-btn", "tn-btn--sm", "tn-task-modal__list-action"]);
	const icon = buttonEl.createSpan({ cls: "tn-task-modal__list-action-icon" });
	setIcon(icon, "plus");
	buttonEl.prepend(icon);
}

export function createTaskModalListField(
	container: HTMLElement,
	options: TaskModalListFieldOptions
): HTMLElement {
	container.addClass("tn-task-modal__list-section");
	const setting = new Setting(container).setName(options.label);
	setting.addButton((button) => {
		button
			.setButtonText(options.buttonText)
			.setTooltip(options.buttonTooltip)
			.onClick(options.onButtonClick);
		styleTaskModalListAction(setting, button);
	});

	return options.listElement ?? container.createDiv({ cls: "task-projects-list" });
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

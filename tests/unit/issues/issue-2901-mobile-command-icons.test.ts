import type { Command, Editor, MarkdownView } from "obsidian";
import { TranslatedCommandRegistry } from "../../../src/commands/TranslatedCommandRegistry";
import type TaskNotesPlugin from "../../../src/main";
import { englishText } from "../../helpers/real-i18n";

const createTaskId = "tasknotes:create-new-task";

function setUpRegistry(canRemoveCommands: boolean) {
	const commands: Record<string, Command> = {};
	const addCommand = jest.fn((command: Command) => {
		const id = `tasknotes:${command.id}`;
		const registered = { ...command, id };
		commands[id] = registered;
		return registered;
	});
	const removeCommand = jest.fn((id: string) => {
		delete commands[id];
	});
	const updateCommand = jest.fn();
	const translate = jest.fn(englishText);
	const openTaskCreationModal = jest.fn();
	const createInlineTask = jest.fn();
	const plugin = {
		app: {
			commands: {
				commands,
				removeCommand: canRemoveCommands ? removeCommand : undefined,
				updateCommand,
			},
		},
		manifest: { id: "tasknotes" },
		i18n: { translate },
		addCommand,
		openTaskCreationModal,
		createInlineTask,
	};
	const registry = new TranslatedCommandRegistry(plugin as unknown as TaskNotesPlugin);
	registry.register();
	return { registry, commands, translate, addCommand, removeCommand, updateCommand, openTaskCreationModal, createInlineTask };
}

test("each registered TaskNotes command has an icon and keeps its callback", () => {
	const { commands, openTaskCreationModal, createInlineTask } = setUpRegistry(true);
	const missingIcons = Object.values(commands).filter(({ icon }) => !icon).map(({ id }) => id);
	expect(missingIcons).toEqual([]);
	expect(commands[createTaskId]).toMatchObject({ name: "Create new task", icon: "circle-plus" });
	commands[createTaskId].callback!();
	expect(openTaskCreationModal).toHaveBeenCalledTimes(1);

	const editor = {} as Editor;
	commands["tasknotes:create-inline-task"].editorCallback!(editor, {} as MarkdownView);
	expect(createInlineTask).toHaveBeenCalledWith(editor);
});

const refreshModes = [
	{ mode: "re-registers commands", canRemove: true },
	{ mode: "updates commands in place", canRemove: false },
];

test.each(refreshModes)("translation refresh retains command icons when it $mode", ({ canRemove }) => {
	const { registry, commands, translate, addCommand, removeCommand, updateCommand, openTaskCreationModal } =
		setUpRegistry(canRemove);
	const originalIcons = Object.fromEntries(Object.entries(commands).map(([id, { icon }]) => [id, icon]));
	addCommand.mockClear();
	translate.mockImplementation((descriptor) => `Translated ${englishText(descriptor)}`);

	registry.refreshTranslations();

	expect(Object.fromEntries(Object.entries(commands).map(([id, { icon }]) => [id, icon]))).toEqual(originalIcons);
	expect(commands[createTaskId]).toMatchObject({ name: "Translated Create new task", icon: "circle-plus" });
	commands[createTaskId].callback!();
	expect(openTaskCreationModal).toHaveBeenCalledTimes(1);
	if (canRemove) {
		expect(removeCommand.mock.calls.map(([id]) => id)).toEqual(Object.keys(originalIcons));
		expect(addCommand).toHaveBeenCalledTimes(Object.keys(originalIcons).length);
	} else {
		expect(addCommand).not.toHaveBeenCalled();
		expect(updateCommand).toHaveBeenCalledWith(createTaskId, commands[createTaskId]);
	}
});

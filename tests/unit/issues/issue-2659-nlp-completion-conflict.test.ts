import { autocompletion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { App } from "obsidian";
import { EmbeddableMarkdownEditor } from "../../../src/editor/EmbeddableMarkdownEditor";
import { createNLPAutocomplete } from "../../../src/editor/NLPCodeMirrorAutocomplete";
import type TaskNotesPlugin from "../../../src/main";

it("isolates NLP autocomplete from workspace overrides while retaining native editor settings", () => {
	const foreignAutocomplete = [autocompletion({ override: [() => null] })];
	const registered = [foreignAutocomplete];
	const nativeExtension = EditorState.tabSize.of(8);
	const base = Object.getPrototypeOf(EmbeddableMarkdownEditor.prototype);
	const getDynamicExtensions = jest
		.spyOn(base, "getDynamicExtensions")
		.mockImplementation(() => [nativeExtension, ...registered]);
	const app = {
		scope: {},
		keymap: { pushScope: jest.fn(), popScope: jest.fn() },
		workspace: {
			editorExtensions: registered,
			getActiveFile: () => null,
			on: jest.fn(),
			offref: jest.fn(),
		},
	} as unknown as App;
	const nlpExtensions = createNLPAutocomplete({} as TaskNotesPlugin);
	const composer = new EmbeddableMarkdownEditor(app, document.createElement("div"), {
		extensions: nlpExtensions,
		includeWorkspaceExtensions: false,
	});
	const regular = new EmbeddableMarkdownEditor(app, document.createElement("div"));

	try {
		expect(regular.getDynamicExtensions()).toEqual([nativeExtension, foreignAutocomplete]);
		expect(() =>
			EditorState.create({
				extensions: [...nlpExtensions, ...regular.getDynamicExtensions()],
			})
		).toThrow("Config merge conflict for field override");

		const state = EditorState.create({
			extensions: [composer.buildLocalExtensions(), composer.getDynamicExtensions()],
		});
		expect(state.tabSize).toBe(8);
		expect(registered).toEqual([foreignAutocomplete]);
	} finally {
		composer.destroy();
		regular.destroy();
		getDynamicExtensions.mockRestore();
	}
});

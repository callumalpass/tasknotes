import { EditorState, Prec } from "@codemirror/state";
import { EditorView, showTooltip, tooltips, type Tooltip } from "@codemirror/view";
import {
	EmbeddableMarkdownEditor,
	getMarkdownEditorTooltipSpace,
} from "../../../src/editor/EmbeddableMarkdownEditor";

function createApp(): any {
	return {
		scope: {},
		keymap: {
			pushScope: jest.fn(),
			popScope: jest.fn(),
		},
		workspace: {
			activeEditor: null,
			getActiveFile: jest.fn(() => null),
			on: jest.fn(),
			offref: jest.fn(),
		},
		vault: {
			getConfig: jest.fn(() => false),
		},
	};
}

describe("Issue #2785: EmbeddableMarkdownEditor preserves viewport tooltipSpace over global extensions", () => {
	it("returns the editor document viewport bounds (including pop-out documents)", () => {
		const popoutDoc = document.implementation.createHTMLDocument("TaskNotes popout");
		Object.defineProperty(popoutDoc.documentElement, "clientWidth", { value: 1280 });
		Object.defineProperty(popoutDoc.documentElement, "clientHeight", { value: 720 });

		const dom = popoutDoc.createElement("div");
		popoutDoc.body.appendChild(dom);

		const space = getMarkdownEditorTooltipSpace({ dom } as unknown as EditorView);
		expect(space).toEqual({ top: 0, left: 0, bottom: 720, right: 1280 });
	});

	it("keeps viewport tooltipSpace when another extension restricts tooltipSpace to view.dom", () => {
		const app = createApp();
		const container = document.createElement("div");
		document.body.appendChild(container);

		const editor = new EmbeddableMarkdownEditor(app, container, { value: "test +e" });
		const localExtensions = editor.buildLocalExtensions();

		const restrictiveSpace = jest.fn((view: EditorView) => view.dom.getBoundingClientRect());
		const positionedSpaces: Array<{ top: number; left: number; bottom: number; right: number }> = [];
		const probeTooltip: Tooltip = {
			pos: 0,
			above: false,
			create() {
				const dom = document.createElement("div");
				dom.className = "cm-tooltip-autocomplete";
				return {
					dom,
					positioned(space) {
						positionedSpaces.push(space);
					},
				};
			},
		};

		const host = document.createElement("div");
		document.body.appendChild(host);
		const view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: "test +e",
				extensions: [
					localExtensions,
					// Mirrors LanguageTool Integration's global editor extension
					Prec.high(
						tooltips({
							position: "absolute",
							tooltipSpace: restrictiveSpace,
						})
					),
					showTooltip.of(probeTooltip),
				],
			}),
		});

		try {
			// Force CodeMirror's tooltip plugin to measure
			view.measure();
			expect(restrictiveSpace).not.toHaveBeenCalled();
		} finally {
			view.destroy();
			editor.destroy();
			host.remove();
			container.remove();
		}
	});
});

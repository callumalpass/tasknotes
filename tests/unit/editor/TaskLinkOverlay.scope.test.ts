import { EditorState, type Extension } from "@codemirror/state";
import { TFile, editorInfoField, editorLivePreviewField } from "obsidian";
import { createTaskLinkViewPlugin } from "../../../src/editor/TaskLinkOverlay";
import { disableTaskLinkOverlay } from "../../../src/editor/taskLinkOverlayScope";
import { TaskLinkWidget } from "../../../src/editor/TaskLinkWidget";
import { PluginFactory, TaskFactory } from "../../helpers/mock-factories";

jest.mock("../../../src/editor/TaskLinkWidget");
const MockWidget = TaskLinkWidget as jest.MockedClass<typeof TaskLinkWidget>;

describe("#2744: task link overlay in the task modal's single-line inputs", () => {
	function decorationsFor(extensions: Extension[]) {
		const task = TaskFactory.createTask({ path: "Some project.md", title: "Some project" });
		const file = new TFile(task.path);
		const plugin = PluginFactory.createMockPlugin({
			settings: { enableTaskLinkOverlay: true },
			emitter: { on: jest.fn(), offref: jest.fn() },
			app: {
				workspace: {},
				vault: { getAbstractFileByPath: jest.fn(() => file) },
				metadataCache: { getFirstLinkpathDest: jest.fn(() => file) },
			},
			cacheManager: { getCachedTaskInfoSync: jest.fn(() => task) },
		});
		MockWidget.mockImplementation(() => ({ eq: () => false }) as TaskLinkWidget);
		const state = EditorState.create({
			doc: "Some task +[[Some project]] tomorrow",
			extensions,
		});
		// Live Preview with a source note, as when a note is open behind the modal.
		const view = {
			state: {
				doc: state.doc,
				selection: state.selection,
				facet: state.facet.bind(state),
				field: (field: unknown) =>
					field === editorLivePreviewField
						? true
						: field === editorInfoField
							? { file: { path: "Welcome.md" } }
							: undefined,
			},
			dispatch: jest.fn(),
		};
		const instance = createTaskLinkViewPlugin(plugin).create(view as never) as unknown as {
			decorations: { size: number };
			destroy(): void;
		};
		const size = instance.decorations.size;
		instance.destroy();
		return size;
	}

	it("draws the task widget in ordinary editors", () => {
		expect(decorationsFor([])).toBeGreaterThan(0);
	});

	it("keeps task links plain in editors that disable the overlay", () => {
		expect(decorationsFor([disableTaskLinkOverlay()])).toBe(0);
	});
});

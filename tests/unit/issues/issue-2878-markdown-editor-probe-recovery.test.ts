import type { App } from "obsidian";
import { TFile } from "obsidian";
import { EditorView } from "@codemirror/view";
import { resolveMarkdownEditorPrototype } from "../../../src/editor/resolveMarkdownEditorPrototype";

// The probe calls Obsidian's internal TFile(vault, path); the shared mock only takes a path.
jest.mock("obsidian", () => ({
	...jest.requireActual("obsidian"),
	TFile: class {
		extension = "md";
		constructor(
			_vault?: unknown,
			public path = "note.md"
		) {}
	},
}));

function createTestApp(
	mdFactory: (
		context: { app: App; containerEl: HTMLElement },
		file: TFile,
		subpath: string
	) => unknown
): App {
	const file = new TFile();
	file.path = "Welcome.md";
	file.extension = "md";

	return {
		scope: {
			register: jest.fn(),
		},
		keymap: {
			pushScope: jest.fn(),
			popScope: jest.fn(),
		},
		workspace: {
			activeEditor: null,
			getActiveFile: jest.fn(() => file),
			setActiveLeaf: jest.fn(),
			on: jest.fn(() => ({ id: "ref" })),
			offref: jest.fn(),
		},
		vault: {
			getMarkdownFiles: jest.fn(() => [file]),
			getConfig: jest.fn(() => false),
			on: jest.fn(() => ({ id: "vault-ref" })),
			offref: jest.fn(),
		},
		fileManager: {
			generateMarkdownLink: jest.fn((f: TFile) => `[[${f.path}]]`),
		},
		embedRegistry: {
			embedByExtension: {
				md: mdFactory,
			},
		},
	} as unknown as App;
}

function createWorkingEmbedFactory() {
	class FakeScrollableMarkdownEditor {
		app: App;
		containerEl: HTMLElement;
		editor: { cm: EditorView };
		editorEl: HTMLElement;
		activeCM: unknown;
		owner: unknown;
		_loaded = false;
		destroyed = false;

		constructor(app: App, container: HTMLElement, owner?: unknown) {
			this.app = app;
			this.containerEl = container;
			this.owner = owner;
			this.editorEl = document.createElement("div");
			container.appendChild(this.editorEl);
			this.editor = { cm: new EditorView({ parent: this.editorEl }) };
		}

		set(value: string): void {
			const view = this.editor.cm;
			view.dispatch({
				changes: {
					from: 0,
					to: view.state.doc.length,
					insert: value,
				},
			});
		}

		onUpdate(): void {}
		buildLocalExtensions() {
			return [];
		}
		getDynamicExtensions() {
			return [];
		}
		destroy(): void {
			this.destroyed = true;
			this.editor.cm.destroy();
		}
		unload(): void {}
		registerEvent(): void {}
	}

	class FakeEmbedEditor extends FakeScrollableMarkdownEditor {}

	const probeDestroy = jest.fn();
	const probeUnload = jest.fn();
	const probeContainers: HTMLElement[] = [];

	const factory = jest.fn(
		(context: { app: App; containerEl: HTMLElement }, _file: TFile, _subpath: string) => {
			probeContainers.push(context.containerEl);
			const editMode = Object.create(FakeEmbedEditor.prototype) as FakeEmbedEditor;
			editMode.destroy = probeDestroy;
			return {
				editable: false,
				editMode: undefined as FakeEmbedEditor | undefined,
				showEditor() {
					this.editMode = editMode;
				},
				unload: probeUnload,
			};
		}
	);

	return { factory, FakeScrollableMarkdownEditor, probeDestroy, probeUnload, probeContainers };
}

describe("Issue #2878: Markdown editor probe failure must not poison later Details editors", () => {
	const originalGlobalApp = (globalThis as { app?: App }).app;

	afterEach(() => {
		if (originalGlobalApp === undefined) {
			delete (globalThis as { app?: App }).app;
		} else {
			(globalThis as { app?: App }).app = originalGlobalApp;
		}
		jest.restoreAllMocks();
	});

	it("does not run the embed probe at module evaluation time and recovers once the renderer is restored", () => {
		const brokenUnload = jest.fn();
		const brokenContainers: HTMLElement[] = [];
		const brokenFactory = jest.fn(
			(context: { app: App; containerEl: HTMLElement }, _file: TFile, _subpath: string) => {
				brokenContainers.push(context.containerEl);
				return {
					editable: false,
					showEditor: jest.fn(),
					unload: brokenUnload,
				};
			}
		);

		const working = createWorkingEmbedFactory();
		const app = createTestApp(brokenFactory);
		(globalThis as { app?: App }).app = app;

		const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

		jest.isolateModules(() => {
			// Importing the module must not run the probe or throw during module evaluation.
			// In esbuild's lazy __esm wrapper, throwing at evaluation time clears the init
			// flag and permanently leaves EmbeddableMarkdownEditor as undefined.
			const editorModule =
				require("../../../src/editor/EmbeddableMarkdownEditor") as typeof import("../../../src/editor/EmbeddableMarkdownEditor");
			expect(typeof editorModule.EmbeddableMarkdownEditor).toBe("function");
			expect(brokenFactory).not.toHaveBeenCalled();

			const { createTaskModalDetailsEditor, destroyTaskModalDetailsEditor } =
				require("../../../src/modals/taskModalDetailsEditor") as typeof import("../../../src/modals/taskModalDetailsEditor");

			// 1. First Details editor while custom renderer lacks editMode -> logs original error,
			//    falls back to textarea with preserved text, and cleans up the probe widget.
			const firstParent = document.createElement("div");
			const onChangeFirst = jest.fn();
			const firstEditor = createTaskModalDetailsEditor({
				app,
				parent: firstParent,
				label: "Details",
				value: "Initial details text",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: onChangeFirst,
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(firstEditor).toBeNull();
			expect(brokenFactory).toHaveBeenCalledTimes(1);
			expect(brokenUnload).toHaveBeenCalledTimes(1);
			expect(brokenContainers[0].isConnected).toBe(false);

			const fallbackTextarea = firstParent.querySelector<HTMLTextAreaElement>(
				"textarea.details-editor-fallback"
			);
			expect(fallbackTextarea).not.toBeNull();
			expect(fallbackTextarea?.value).toBe("Initial details text");
			if (fallbackTextarea) {
				fallbackTextarea.value = "Edited in fallback";
				fallbackTextarea.dispatchEvent(new Event("input", { bubbles: true }));
			}
			expect(onChangeFirst).toHaveBeenCalledWith("Edited in fallback");

			expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
			expect(String(consoleErrorSpy.mock.calls[0][1])).toContain(
				"Markdown editor edit mode was not initialized"
			);

			// 2. Second attempt while renderer is still broken -> retries and logs the real
			//    probe error (not "is not a constructor"), never poisoning the constructor.
			const secondParent = document.createElement("div");
			const secondEditor = createTaskModalDetailsEditor({
				app,
				parent: secondParent,
				label: "Details",
				value: "Still broken",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(secondEditor).toBeNull();
			expect(brokenFactory).toHaveBeenCalledTimes(2);
			expect(brokenUnload).toHaveBeenCalledTimes(2);
			expect(String(consoleErrorSpy.mock.calls[1][1])).toContain(
				"Markdown editor edit mode was not initialized"
			);

			// 3. Restore working Markdown embed renderer -> next Details editor recovers.
			(
				app as unknown as {
					embedRegistry: { embedByExtension: { md: typeof working.factory } };
				}
			).embedRegistry.embedByExtension.md = working.factory;

			const recoveredParent = document.createElement("div");
			const recoveredEditor = createTaskModalDetailsEditor({
				app,
				parent: recoveredParent,
				label: "Details",
				value: "Recovered markdown details",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(recoveredEditor).not.toBeNull();
			expect(recoveredEditor).toBeInstanceOf(working.FakeScrollableMarkdownEditor);
			expect(recoveredEditor?.value).toBe("Recovered markdown details");
			expect(recoveredParent.querySelector("textarea.details-editor-fallback")).toBeNull();
			expect(working.factory).toHaveBeenCalledTimes(1);
			expect(working.probeDestroy).toHaveBeenCalledTimes(1);
			expect(working.probeUnload).toHaveBeenCalledTimes(1);
			expect(working.probeContainers[0].isConnected).toBe(false);

			// 4. Subsequent editors reuse the cached resolved constructor without re-probing.
			const cachedParent = document.createElement("div");
			const cachedEditor = createTaskModalDetailsEditor({
				app,
				parent: cachedParent,
				label: "Details",
				value: "Cached editor",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(cachedEditor).not.toBeNull();
			expect(cachedEditor?.value).toBe("Cached editor");
			expect(working.factory).toHaveBeenCalledTimes(1);

			destroyTaskModalDetailsEditor(recoveredEditor);
			destroyTaskModalDetailsEditor(cachedEditor);
		});
	});

	it("preserves the original probe error and removes the probe container when a custom widget lacks showEditor and unload", () => {
		const containers: HTMLElement[] = [];
		const app = createTestApp((context) => {
			containers.push(context.containerEl);
			document.body.appendChild(context.containerEl);
			return {};
		});

		expect(() => resolveMarkdownEditorPrototype(app)).toThrow(
			"Markdown embed widget does not support edit mode"
		);
		expect(containers).toHaveLength(1);
		expect(containers[0].isConnected).toBe(false);
	});

	it("recovers after a custom single-level editMode class (Object base) fails initial construction", () => {
		class SingleLevelCustomEditMode {
			destroy = jest.fn();
		}

		const badUnload = jest.fn();
		const badFactory = jest.fn(() => {
			const editMode = new SingleLevelCustomEditMode();
			return {
				editable: false,
				editMode: undefined as SingleLevelCustomEditMode | undefined,
				showEditor() {
					this.editMode = editMode;
				},
				unload: badUnload,
			};
		});

		const working = createWorkingEmbedFactory();
		const app = createTestApp(badFactory);
		(globalThis as { app?: App }).app = app;

		jest.spyOn(console, "error").mockImplementation(() => {});

		jest.isolateModules(() => {
			const { createTaskModalDetailsEditor, destroyTaskModalDetailsEditor } =
				require("../../../src/modals/taskModalDetailsEditor") as typeof import("../../../src/modals/taskModalDetailsEditor");

			// 1. Initial modal hits custom single-level editMode -> falls back and preserves edits.
			const firstParent = document.createElement("div");
			const onChange = jest.fn();
			const firstEditor = createTaskModalDetailsEditor({
				app,
				parent: firstParent,
				label: "Details",
				value: "Initial details",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange,
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(firstEditor).toBeNull();
			expect(badFactory).toHaveBeenCalledTimes(1);
			expect(badUnload).toHaveBeenCalledTimes(1);
			const fallbackTextarea = firstParent.querySelector<HTMLTextAreaElement>(
				"textarea.details-editor-fallback"
			);
			expect(fallbackTextarea?.value).toBe("Initial details");
			if (fallbackTextarea) {
				fallbackTextarea.value = "Fallback edit preserved";
				fallbackTextarea.dispatchEvent(new Event("input", { bubbles: true }));
			}
			expect(onChange).toHaveBeenCalledWith("Fallback edit preserved");

			// 2. Restore working renderer -> must recover instead of reusing a cached bad class.
			(
				app as unknown as {
					embedRegistry: { embedByExtension: { md: typeof working.factory } };
				}
			).embedRegistry.embedByExtension.md = working.factory;

			const recoveredParent = document.createElement("div");
			const recoveredEditor = createTaskModalDetailsEditor({
				app,
				parent: recoveredParent,
				label: "Details",
				value: "Fallback edit preserved",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(recoveredEditor).not.toBeNull();
			expect(recoveredEditor).toBeInstanceOf(working.FakeScrollableMarkdownEditor);
			expect(recoveredEditor?.value).toBe("Fallback edit preserved");
			expect(working.factory).toHaveBeenCalledTimes(1);

			// 3. Subsequent modal reuses the working class without re-probing.
			const reusedParent = document.createElement("div");
			const reusedEditor = createTaskModalDetailsEditor({
				app,
				parent: reusedParent,
				label: "Details",
				value: "Reused working class",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(reusedEditor).not.toBeNull();
			expect(reusedEditor?.value).toBe("Reused working class");
			expect(working.factory).toHaveBeenCalledTimes(1);

			destroyTaskModalDetailsEditor(recoveredEditor);
			destroyTaskModalDetailsEditor(reusedEditor);
		});
	});

	it("does not cache a resolved editor class when its first construction throws", () => {
		class ThrowingEditorBase {
			constructor() {
				throw new Error("Base constructor failed");
			}
		}
		class CustomEmbedEditor extends ThrowingEditorBase {
			destroy = jest.fn();
		}

		const badUnload = jest.fn();
		const badFactory = jest.fn(() => {
			const editMode = Object.create(CustomEmbedEditor.prototype) as CustomEmbedEditor;
			editMode.destroy = jest.fn();
			return {
				editable: false,
				editMode: undefined as CustomEmbedEditor | undefined,
				showEditor() {
					this.editMode = editMode;
				},
				unload: badUnload,
			};
		});

		const working = createWorkingEmbedFactory();
		const app = createTestApp(badFactory);
		(globalThis as { app?: App }).app = app;

		const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

		jest.isolateModules(() => {
			const { createTaskModalDetailsEditor, destroyTaskModalDetailsEditor } =
				require("../../../src/modals/taskModalDetailsEditor") as typeof import("../../../src/modals/taskModalDetailsEditor");

			// 1. Probe returns callable ThrowingEditorBase, which throws on first construction.
			const firstParent = document.createElement("div");
			const onChange = jest.fn();
			const firstEditor = createTaskModalDetailsEditor({
				app,
				parent: firstParent,
				label: "Details",
				value: "Draft before restore",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange,
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(firstEditor).toBeNull();
			expect(badFactory).toHaveBeenCalledTimes(1);
			expect(badUnload).toHaveBeenCalledTimes(1);
			expect(String(consoleErrorSpy.mock.calls[0][1])).toContain("Base constructor failed");

			const fallbackTextarea = firstParent.querySelector<HTMLTextAreaElement>(
				"textarea.details-editor-fallback"
			);
			expect(fallbackTextarea?.value).toBe("Draft before restore");
			if (fallbackTextarea) {
				fallbackTextarea.value = "Edited while base threw";
				fallbackTextarea.dispatchEvent(new Event("input", { bubbles: true }));
			}
			expect(onChange).toHaveBeenCalledWith("Edited while base threw");

			// 2. Restore working renderer -> must re-probe, succeed, and cache on success.
			(
				app as unknown as {
					embedRegistry: { embedByExtension: { md: typeof working.factory } };
				}
			).embedRegistry.embedByExtension.md = working.factory;

			const recoveredParent = document.createElement("div");
			const recoveredEditor = createTaskModalDetailsEditor({
				app,
				parent: recoveredParent,
				label: "Details",
				value: "Edited while base threw",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(recoveredEditor).not.toBeNull();
			expect(recoveredEditor).toBeInstanceOf(working.FakeScrollableMarkdownEditor);
			expect(recoveredEditor?.value).toBe("Edited while base threw");
			expect(working.factory).toHaveBeenCalledTimes(1);

			// 3. Subsequent editor reuses the cached class without re-probing.
			const reusedParent = document.createElement("div");
			const reusedEditor = createTaskModalDetailsEditor({
				app,
				parent: reusedParent,
				label: "Details",
				value: "Reused after recovery",
				placeholder: "Add details...",
				tabMovesFocus: true,
				onChange: jest.fn(),
				onSubmit: jest.fn(),
				onEscape: jest.fn(),
				focusNextField: jest.fn(() => true),
				focusPreviousField: jest.fn(() => true),
				attachMobileKeyboardScrollGuard: jest.fn(),
			});

			expect(reusedEditor).not.toBeNull();
			expect(reusedEditor?.value).toBe("Reused after recovery");
			expect(working.factory).toHaveBeenCalledTimes(1);

			destroyTaskModalDetailsEditor(recoveredEditor);
			destroyTaskModalDetailsEditor(reusedEditor);
		});
	});
});

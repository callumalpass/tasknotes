import { EmbeddableMarkdownEditor } from "../../../src/editor/EmbeddableMarkdownEditor";

function createApp(file: unknown = null): any {
	return {
		scope: {},
		keymap: {
			pushScope: jest.fn(),
			popScope: jest.fn(),
		},
		workspace: {
			activeEditor: null,
			getActiveFile: jest.fn(() => file),
			on: jest.fn(),
			offref: jest.fn(),
		},
		vault: {
			getConfig: jest.fn(() => false),
		},
	};
}

describe("Issue #2761: EmbeddableMarkdownEditor owner compatibility with Obsidian 1.15+", () => {
	it("provides syncScroll (1.15+), onMarkdownScroll (<=1.14), showSearch, path, and hoverPopover on owner", () => {
		const app = createApp();
		const container = document.createElement("div");
		const editor = new EmbeddableMarkdownEditor(app, container, {
			value: "Buy milk",
		});

		expect(editor.owner.app).toBe(app);
		expect(editor.owner.editMode).toBe(editor);
		expect(editor.owner.editor).toBe(editor.editor);
		expect(editor.owner.getMode()).toBe("source");
		expect(editor.owner.hoverPopover).toBeNull();
		expect(editor.owner.path).toBe("");
		expect(typeof editor.owner.syncScroll).toBe("function");
		expect(typeof editor.owner.onMarkdownScroll).toBe("function");
		expect(typeof editor.owner.showSearch).toBe("function");

		// Simulates Obsidian 1.15's ScrollableMarkdownEditor.handleScroll() and <=1.14's scroll hook
		expect(() => editor.owner.syncScroll()).not.toThrow();
		expect(() => editor.owner.onMarkdownScroll()).not.toThrow();
		expect(() => editor.owner.showSearch(true)).not.toThrow();

		editor.destroy();
	});

	it("publishes compatible owner methods on workspace.activeEditor on focus and clears on destroy", () => {
		const file = { path: "Tasks/example.md" };
		const app = createApp(file);
		const container = document.createElement("div");
		const editor = new EmbeddableMarkdownEditor(app, container, {
			value: "Example",
			file: file as any,
		});

		editor.editor.cm.contentDOM.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

		const activeEditor = app.workspace.activeEditor;
		expect(activeEditor).toBeTruthy();
		expect(activeEditor.app).toBe(app);
		expect(activeEditor.file).toBe(file);
		expect(activeEditor.path).toBe("Tasks/example.md");
		expect(activeEditor.getMode()).toBe("source");
		expect(() => activeEditor.syncScroll()).not.toThrow();
		expect(() => activeEditor.onMarkdownScroll()).not.toThrow();
		expect(() => activeEditor.showSearch(true)).not.toThrow();

		editor.destroy();
		expect(app.workspace.activeEditor).toBeNull();
	});

	it("clears workspace.activeEditor on destroy even when Obsidian set it to this.owner", () => {
		const app = createApp();
		const container = document.createElement("div");
		const editor = new EmbeddableMarkdownEditor(app, container, { value: "" });

		// Obsidian's base focus handler assigns workspace.activeEditor = this.owner
		app.workspace.activeEditor = editor.owner;
		editor.destroy();
		expect(app.workspace.activeEditor).toBeNull();
	});
});

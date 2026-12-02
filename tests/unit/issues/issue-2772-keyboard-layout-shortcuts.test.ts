import { Scope, type KeymapContext, type KeymapEventListener, type Menu, type MenuItem, type Modifier } from "obsidian";
import type TaskNotesPlugin from "../../../src/main";
import type { TaskInfo } from "../../../src/types";
import { handleBasesSelectionKeyDown } from "../../../src/bases/basesSelectionUi";
import { MiniCalendarView } from "../../../src/bases/MiniCalendarView";
import { resolveShortcutKey } from "../../../src/ui/kit/keyHint";
import { registerTaskMenuShortcut } from "../../../src/ui/kit/menu";
import { registerUndoKeyboard, showToast } from "../../../src/ui/kit/toast";
import { installTaskViewKeyboard } from "../../../src/ui/taskViewKeyboard";
import { openTaskPropertyPicker } from "../../../src/ui/taskPropertyPickers";

jest.mock("../../../src/ui/taskPropertyPickers", () => ({
	openTaskPropertyPicker: jest.fn(),
	taskPropertyLabel: (property: string) => property,
	archiveTasksWithUndo: jest.fn(),
}));

const mockActionPaletteOpen = jest.fn();
jest.mock("../../../src/modals/TaskActionPaletteModal", () => ({
	TaskActionPaletteModal: jest.fn().mockImplementation(() => ({
		open: mockActionPaletteOpen,
	})),
}));

interface RegisteredScopeHandler {
	modifiers: Modifier[] | null;
	key: string | null;
	func: KeymapEventListener;
}

/**
 * Minimal simulation of Obsidian's real Scope key matching:
 * - checks requested modifiers against the KeyboardEvent
 * - matches event.key case-insensitively when a concrete key is registered
 * - stops at the first matching handler (even if the callback returns undefined),
 *   matching Obsidian's runtime Scope dispatch behavior
 * - calls preventDefault() when a callback returns false
 */
function createObsidianLikeScope() {
	const handlers: RegisteredScopeHandler[] = [];
	const scope = {
		register: jest.fn((modifiers: Modifier[] | null, key: string | null, func: KeymapEventListener) => {
			handlers.push({ modifiers, key, func });
			return { modifiers: modifiers ? modifiers.join(",") : null, key, scope };
		}),
		unregister: jest.fn(),
		dispatch(event: KeyboardEvent): boolean {
			for (const handler of handlers) {
				if (handler.modifiers !== null) {
					const expectedMod = handler.modifiers.includes("Mod");
					const expectedCtrl = handler.modifiers.includes("Ctrl") || expectedMod;
					const expectedMeta = handler.modifiers.includes("Meta");
					const expectedShift = handler.modifiers.includes("Shift");
					const expectedAlt = handler.modifiers.includes("Alt");
					const modMatches = expectedMod
						? event.ctrlKey || event.metaKey
						: event.ctrlKey === expectedCtrl && event.metaKey === expectedMeta;
					if (
						!modMatches ||
						event.shiftKey !== expectedShift ||
						event.altKey !== expectedAlt
					) {
						continue;
					}
				}
				if (handler.key !== null && event.key.toLowerCase() !== handler.key.toLowerCase()) {
					continue;
				}
				const result = handler.func(event, {
					modifiers: handler.modifiers ? handler.modifiers.join(",") : null,
					key: handler.key,
					vkey: event.key,
				} as KeymapContext);
				if (result === false) {
					event.preventDefault();
					return true;
				}
				return false;
			}
			return false;
		},
	};
	return scope;
}

beforeEach(() => {
	Object.defineProperty(globalThis, "activeDocument", { configurable: true, value: document });
	Object.defineProperty(globalThis, "activeWindow", { configurable: true, value: window });
	HTMLElement.prototype.scrollIntoView = jest.fn();
});

afterEach(() => {
	document.body.replaceChildren();
	jest.clearAllMocks();
});

describe("issue #2772: keyboard shortcuts across keyboard layouts", () => {
	describe("resolveShortcutKey", () => {
		it.each([
			["QWERTY letter", { key: "e", code: "KeyE" }, "e"],
			["QWERTY uppercase letter", { key: "H", code: "KeyH" }, "h"],
			["Cyrillic letter", { key: "у", code: "KeyE" }, "e"],
			["Cyrillic uppercase letter", { key: "Р", code: "KeyH" }, "h"],
			["Greek letter", { key: "ε", code: "KeyE" }, "e"],
			["Arabic letter", { key: "ث", code: "KeyE" }, "e"],
			["Hebrew letter", { key: "ק", code: "KeyE" }, "e"],
			["Dvorak letter keeps key priority", { key: "e", code: "KeyD" }, "e"],
			["Dvorak punctuation does not fall back to letter", { key: ".", code: "KeyE" }, "."],
			["AZERTY letter keeps key priority", { key: "a", code: "KeyQ" }, "a"],
			["AZERTY ? on Shift+KeyM keeps ?", { key: "?", code: "KeyM" }, "?"],
			["QWERTZ Y on KeyZ keeps y", { key: "y", code: "KeyZ" }, "y"],
			["Named keys stay unchanged", { key: "Enter", code: "Enter" }, "enter"],
			["Dead key does not trigger letter shortcut", { key: "Dead", code: "KeyE" }, "dead"],
			["IME Process key does not trigger letter shortcut", { key: "Process", code: "KeyE" }, "process"],
		])("%s", (_label, event, expected) => {
			expect(resolveShortcutKey(event)).toBe(expected);
		});
	});

	describe("registerTaskMenuShortcut (context menu shortcuts)", () => {
		function createMenuHarness() {
			const scope = createObsidianLikeScope();
			const menu = { scope } as unknown as Menu;
			const clicks: Record<string, jest.Mock> = {};
			const actions = ["edit", "status", "priority", "due", "tags", "scheduled"] as const;
			for (const action of actions) {
				const dom = document.body.createDiv({ cls: "menu-item" });
				const onClick = jest.fn();
				dom.addEventListener("click", onClick);
				clicks[action] = onClick;
				const item = { dom } as unknown as MenuItem;
				registerTaskMenuShortcut(menu, item, action);
			}
			return { scope, clicks };
		}

		it.each([
			["edit", "у", "KeyE", false],
			["status", "ы", "KeyS", false],
			["priority", "з", "KeyP", false],
			["due", "в", "KeyD", false],
			["tags", "е", "KeyT", false],
			["scheduled", "Р", "KeyH", true],
		] as const)(
			"activates %s shortcut on Russian Cyrillic layout (key=%s, code=%s, shift=%s)",
			(action, key, code, shiftKey) => {
				const { scope, clicks } = createMenuHarness();
				const event = new KeyboardEvent("keydown", {
					key,
					code,
					shiftKey,
					bubbles: true,
					cancelable: true,
				});

				expect(scope.dispatch(event)).toBe(true);
				expect(event.defaultPrevented).toBe(true);
				expect(clicks[action]).toHaveBeenCalledTimes(1);
				for (const [other, spy] of Object.entries(clicks)) {
					if (other !== action) expect(spy).not.toHaveBeenCalled();
				}
			}
		);

		it("preserves Latin layouts (Dvorak & AZERTY): event.key takes priority over event.code", () => {
			const { scope, clicks } = createMenuHarness();

			// Dvorak: physical KeyD produces "e" -> must activate Edit (E), not Due (D)
			const dvorakE = new KeyboardEvent("keydown", { key: "e", code: "KeyD", cancelable: true });
			expect(scope.dispatch(dvorakE)).toBe(true);
			expect(clicks.edit).toHaveBeenCalledTimes(1);
			expect(clicks.due).not.toHaveBeenCalled();

			// Dvorak: physical KeyE produces "." -> must NOT activate Edit (E)
			const dvorakPeriod = new KeyboardEvent("keydown", { key: ".", code: "KeyE", cancelable: true });
			expect(scope.dispatch(dvorakPeriod)).toBe(false);
			expect(clicks.edit).toHaveBeenCalledTimes(1);

			// AZERTY: physical KeyS produces "s" and physical KeyQ produces "a" -> unaffected
			const azertyA = new KeyboardEvent("keydown", { key: "a", code: "KeyQ", cancelable: true });
			expect(scope.dispatch(azertyA)).toBe(false);

			// Navigation keys must pass through unhandled to Obsidian's menu scope
			for (const navKey of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
				const navEvent = new KeyboardEvent("keydown", { key: navKey, code: navKey, cancelable: true });
				expect(scope.dispatch(navEvent)).toBe(false);
				expect(navEvent.defaultPrevented).toBe(false);
			}
		});
	});

	describe("installTaskViewKeyboard (Task List, Kanban, and Calendar shortcuts)", () => {
		function createViewHarness(options?: {
			horizontal?: jest.Mock;
			shortcuts?: { key: string; label: string; run: jest.Mock; when?: (path: string | null) => boolean }[];
		}) {
			const root = document.body.createDiv();
			root.tabIndex = 0;
			for (const path of ["first.md", "second.md"]) {
				const card = root.createDiv({ cls: "task-card" });
				card.dataset.taskPath = path;
				card.createEl("button", { cls: "task-card__status-dot" });
			}
			const selection = {
				getSelectedPaths: jest.fn(() => []),
				getSelectionCount: jest.fn(() => 0),
				toggleSelection: jest.fn(),
				enterSelectionMode: jest.fn(),
				selectAll: jest.fn(),
				clearSelection: jest.fn(),
				exitSelectionMode: jest.fn(),
			};
			const openTaskEditModal = jest.fn(async () => {});
			const create = jest.fn();
			const search = jest.fn();
			const pushedScopes: Scope[] = [];
			const plugin = {
				app: {
					scope: {},
					keymap: {
						pushScope: jest.fn((scope: Scope) => pushedScopes.push(scope)),
						popScope: jest.fn(),
					},
					workspace: { openLinkText: jest.fn(), trigger: jest.fn() },
				},
				taskSelectionService: selection,
				openTaskEditModal,
				emitter: { on: jest.fn(), offref: jest.fn() },
				taskService: { resolveRecurringTaskActionDate: jest.fn(async () => new Date()) },
			} as unknown as TaskNotesPlugin;
			const dispose = installTaskViewKeyboard({
				plugin,
				root,
				paths: () => ["first.md", "second.md"],
				taskForPath: async (path) => ({ path, title: path, status: "open", priority: "normal" }) as TaskInfo,
				reveal: jest.fn(),
				create,
				search,
				refreshSelection: jest.fn(),
				horizontal: options?.horizontal,
				shortcuts: options?.shortcuts,
			});
			const first = root.querySelector<HTMLElement>('[data-task-path="first.md"]')!;
			const second = root.querySelector<HTMLElement>('[data-task-path="second.md"]')!;
			return { root, first, second, selection, openTaskEditModal, create, search, pushedScopes, dispose };
		}

		it("handles Cyrillic letter shortcuts for navigation, selection, actions, and property pickers", async () => {
			const horizontal = jest.fn(() => "second.md");
			const state = createViewHarness({ horizontal });
			try {
				state.root.focus();

				// j -> move focus down to first.md
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "о", code: "KeyJ", bubbles: true, cancelable: true }));
				expect(state.first.classList.contains("tn-task-focused")).toBe(true);

				// l -> move horizontally to second.md
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "д", code: "KeyL", bubbles: true, cancelable: true }));
				expect(horizontal).toHaveBeenCalledWith("first.md", 1);
				expect(state.second.classList.contains("tn-task-focused")).toBe(true);

				// k -> move focus back up to first.md
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "л", code: "KeyK", bubbles: true, cancelable: true }));
				expect(state.first.classList.contains("tn-task-focused")).toBe(true);

				// x -> toggle selection
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ч", code: "KeyX", bubbles: true, cancelable: true }));
				expect(state.selection.toggleSelection).toHaveBeenCalledWith("first.md");

				// c -> create task
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "с", code: "KeyC", bubbles: true, cancelable: true }));
				expect(state.create).toHaveBeenCalledTimes(1);

				// Ctrl+A (Cyrillic ф) -> select all
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ф", code: "KeyA", ctrlKey: true, bubbles: true, cancelable: true }));
				expect(state.selection.selectAll).toHaveBeenCalledWith(["first.md", "second.md"]);

				// e (Cyrillic у) -> edit task
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "у", code: "KeyE", bubbles: true, cancelable: true }));
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(state.openTaskEditModal).toHaveBeenCalledWith(expect.objectContaining({ path: "first.md" }));

				// s (Cyrillic ы) -> status picker
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ы", code: "KeyS", bubbles: true, cancelable: true }));
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(openTaskPropertyPicker).toHaveBeenCalledWith(expect.anything(), "status", expect.any(Array), expect.anything());

				// Shift+H (Cyrillic Р) -> scheduled picker
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "Р", code: "KeyH", shiftKey: true, bubbles: true, cancelable: true }));
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(openTaskPropertyPicker).toHaveBeenCalledWith(expect.anything(), "scheduled", expect.any(Array), expect.anything());

				// Ctrl+K (Cyrillic л) -> action palette
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "л", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true }));
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(mockActionPaletteOpen).toHaveBeenCalledTimes(1);
			} finally {
				state.dispose();
			}
		});

		it("handles custom calendar letter shortcuts on Cyrillic layout", () => {
			const weekRun = jest.fn();
			const state = createViewHarness({
				shortcuts: [{ key: "w", label: "Week", run: weekRun }],
			});
			try {
				state.root.focus();
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ц", code: "KeyW", bubbles: true, cancelable: true }));
				expect(weekRun).toHaveBeenCalledTimes(1);
			} finally {
				state.dispose();
			}
		});

		it("preserves Dvorak and AZERTY key priority in task view shortcuts", async () => {
			const monthRun = jest.fn();
			const state = createViewHarness({
				shortcuts: [{ key: "m", label: "Month", run: monthRun }],
			});
			try {
				state.root.focus();
				// Focus first task
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true, cancelable: true }));

				// Dvorak: key "e" on physical KeyD -> edit task, NOT due picker
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: "e", code: "KeyD", bubbles: true, cancelable: true }));
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(state.openTaskEditModal).toHaveBeenCalledTimes(1);
				expect(openTaskPropertyPicker).not.toHaveBeenCalled();

				// Dvorak: key "." on physical KeyE -> must NOT edit task
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "KeyE", bubbles: true, cancelable: true }));
				await new Promise((resolve) => setTimeout(resolve, 0));
				expect(state.openTaskEditModal).toHaveBeenCalledTimes(1);

				// French AZERTY: key "," on physical KeyM -> must NOT trigger "m" (Month)
				state.root.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "KeyM", bubbles: true, cancelable: true }));
				expect(monthRun).not.toHaveBeenCalled();

				// French AZERTY: key "?" on Shift+KeyM -> opens help popover, does NOT trigger "m"
				const helpEvent = new KeyboardEvent("keydown", {
					key: "?",
					code: "KeyM",
					shiftKey: true,
					bubbles: true,
					cancelable: true,
				});
				state.root.dispatchEvent(helpEvent);
				expect(helpEvent.defaultPrevented).toBe(true);
				expect(monthRun).not.toHaveBeenCalled();
				expect(document.querySelector('[role="dialog"]')).not.toBeNull();
			} finally {
				state.dispose();
			}
		});

		it("does not register a wildcard Mod scope handler so other Obsidian Mod shortcuts keep working", () => {
			const registerSpy = jest.spyOn(Scope.prototype, "register");
			const state = createViewHarness();
			try {
				state.root.focus();
				const wildcardModCall = registerSpy.mock.calls.find(
					([modifiers, key]) =>
						Array.isArray(modifiers) &&
						modifiers.includes("Mod") &&
						key === null
				);
				expect(wildcardModCall).toBeUndefined();

				// Non-K Mod shortcut (e.g. Command Palette Ctrl+P or Cyrillic Ctrl+З) must not be intercepted
				for (const event of [
					new KeyboardEvent("keydown", { key: "p", code: "KeyP", ctrlKey: true, bubbles: true, cancelable: true }),
					new KeyboardEvent("keydown", { key: "з", code: "KeyP", ctrlKey: true, bubbles: true, cancelable: true }),
				]) {
					state.root.dispatchEvent(event);
					expect(event.defaultPrevented).toBe(false);
				}
				expect(mockActionPaletteOpen).not.toHaveBeenCalled();
			} finally {
				registerSpy.mockRestore();
				state.dispose();
			}
		});
	});

	describe("registerUndoKeyboard (Mod+Z undo)", () => {
		it("triggers undo on Cyrillic Ctrl+Я (KeyZ) while respecting AZERTY/QWERTZ/Dvorak key priority", async () => {
			const scope = {};
			const root = document.body.createDiv({ cls: "tn-tasknotesTaskList" });
			root.tabIndex = -1;
			const restore = jest.fn();
			const dispose = registerUndoKeyboard(root, scope);
			try {
				root.focus();
				showToast({ message: "Changed", undoScope: scope, action: { label: "Undo", run: restore } });

				// AZERTY Ctrl+W (physical KeyZ) must NOT undo
				const azertyW = new KeyboardEvent("keydown", { key: "w", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true });
				root.dispatchEvent(azertyW);
				await Promise.resolve();
				expect(azertyW.defaultPrevented).toBe(false);
				expect(restore).not.toHaveBeenCalled();

				// QWERTZ Ctrl+Y (physical KeyZ) must NOT undo
				const qwertzY = new KeyboardEvent("keydown", { key: "y", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true });
				root.dispatchEvent(qwertzY);
				await Promise.resolve();
				expect(qwertzY.defaultPrevented).toBe(false);
				expect(restore).not.toHaveBeenCalled();

				// Dvorak Ctrl+; (physical KeyZ) must NOT undo
				const dvorakSemicolon = new KeyboardEvent("keydown", { key: ";", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true });
				root.dispatchEvent(dvorakSemicolon);
				await Promise.resolve();
				expect(dvorakSemicolon.defaultPrevented).toBe(false);
				expect(restore).not.toHaveBeenCalled();

				// Russian Cyrillic Ctrl+Я (physical KeyZ) MUST undo
				const cyrillicUndo = new KeyboardEvent("keydown", { key: "я", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true });
				root.dispatchEvent(cyrillicUndo);
				await Promise.resolve();
				await Promise.resolve();
				expect(cyrillicUndo.defaultPrevented).toBe(true);
				expect(restore).toHaveBeenCalledTimes(1);
			} finally {
				dispose();
			}
		});
	});

	describe("handleBasesSelectionKeyDown (Mod+A select all)", () => {
		it("selects all on Cyrillic Ctrl+Ф (KeyA) while preserving AZERTY key priority", () => {
			const selectionService = {
				isSelectionModeActive: jest.fn(() => true),
				exitSelectionMode: jest.fn(),
				selectAll: jest.fn(),
				selectAdjacentRange: jest.fn(),
			};
			const updateSelectionModeUi = jest.fn();
			const updateSelectionVisuals = jest.fn();
			const getVisibleTaskPaths = () => ["Tasks/a.md", "Tasks/b.md"];

			// AZERTY Ctrl+Q (physical KeyA) must NOT select all
			expect(
				handleBasesSelectionKeyDown({
					event: new KeyboardEvent("keydown", { key: "q", code: "KeyA", ctrlKey: true, cancelable: true }),
					selectionService,
					getVisibleTaskPaths,
					updateSelectionModeUi,
					updateSelectionVisuals,
				})
			).toBe(false);
			expect(selectionService.selectAll).not.toHaveBeenCalled();

			// Russian Cyrillic Ctrl+Ф (physical KeyA) MUST select all
			const cyrillicSelectAll = new KeyboardEvent("keydown", {
				key: "ф",
				code: "KeyA",
				ctrlKey: true,
				cancelable: true,
			});
			expect(
				handleBasesSelectionKeyDown({
					event: cyrillicSelectAll,
					selectionService,
					getVisibleTaskPaths,
					updateSelectionModeUi,
					updateSelectionVisuals,
				})
			).toBe(true);
			expect(cyrillicSelectAll.defaultPrevented).toBe(true);
			expect(selectionService.selectAll).toHaveBeenCalledWith(["Tasks/a.md", "Tasks/b.md"]);
		});
	});

	describe("MiniCalendarView keyboard navigation (T for today)", () => {
		it("jumps to today on Cyrillic Е (KeyT) while preserving Dvorak key priority and ignoring Ctrl+T", () => {
			const navigateToToday = jest.fn();
			const view = Object.assign(Object.create(MiniCalendarView.prototype), {
				keyboardHandler: null,
				navigateToToday,
			}) as {
				setupKeyboardNavigation: (grid: HTMLElement) => void;
				keyboardHandler: ((e: KeyboardEvent) => void) | null;
			};
			const grid = document.body.createDiv();
			view.setupKeyboardNavigation(grid);

			// Dvorak "y" on physical KeyT must NOT jump to today
			const dvorakY = new KeyboardEvent("keydown", { key: "y", code: "KeyT", cancelable: true });
			grid.dispatchEvent(dvorakY);
			expect(dvorakY.defaultPrevented).toBe(false);
			expect(navigateToToday).not.toHaveBeenCalled();

			// Ctrl+T must NOT hijack Obsidian's new-tab shortcut
			const ctrlT = new KeyboardEvent("keydown", { key: "t", code: "KeyT", ctrlKey: true, cancelable: true });
			grid.dispatchEvent(ctrlT);
			expect(ctrlT.defaultPrevented).toBe(false);
			expect(navigateToToday).not.toHaveBeenCalled();

			// Russian Cyrillic "е" on physical KeyT MUST jump to today
			const cyrillicT = new KeyboardEvent("keydown", { key: "е", code: "KeyT", cancelable: true });
			grid.dispatchEvent(cyrillicT);
			expect(cyrillicT.defaultPrevented).toBe(true);
			expect(navigateToToday).toHaveBeenCalledTimes(1);
		});
	});
});

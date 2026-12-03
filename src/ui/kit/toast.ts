import { msg } from "@lingui/core/macro";
import { uiText } from "../../i18n/runtime";
import { getContentBottomAboveMobileNavigation } from "../../utils/mobileNavigation";
import { resolveShortcutKey } from "./keyHint";
export interface ToastAction {
	label: string;
	run: () => void | Promise<unknown>;
}

export class UndoConflictError extends Error {
	constructor(readonly notePaths: readonly string[]) {
		super(`Note changed: ${notePaths.join(", ")}`);
	}
}

export interface ToastOptions {
	message: string;
	intent?: "error";
	action?: ToastAction;
	secondaryAction?: ToastAction;
	durationMs?: number;
	undoScope?: object;
	undoMessage?: string;
}

const DEFAULT_DURATION_MS = 5000;
const histories = new WeakMap<object, Array<ToastAction & { message: string; undoMessage?: string }>>();
const running = new WeakMap<object, Promise<void>>();
interface ActiveUndoToast {
	el: HTMLElement;
	originLeaf: Element | null;
	originWasTaskNotesLeaf: boolean;
}
const activeUndoToasts = new WeakMap<Document, ActiveUndoToast>();
let toastRevision = 0;

export async function undoLatest(scope: object): Promise<void> {
	const previous = running.get(scope) ?? Promise.resolve();
	const pending = previous.then(async () => {
		const revision = toastRevision;
		const history = histories.get(scope);
		const action = history?.[history.length - 1];
		if (!action) return;
		try {
			await action.run();
			const index = history?.indexOf(action) ?? -1;
			if (index >= 0) history?.splice(index, 1);
			if (toastRevision === revision) {
				showToast({
					message: action.undoMessage ?? uiText(msg({ message: "Change undone.", context: "interaction undo confirmation" })),
				});
			}
		} catch (error) {
			if (toastRevision !== revision) return;
			showToast({
				intent: "error",
				message: `${action.message} · ${uiText(
					msg({
						message: "Cannot undo: the note has changed.",
						context: "interaction undo conflict",
					})
				)}${error instanceof UndoConflictError ? ` · ${error.notePaths.join(", ")}` : ""}`,
			});
		}
	});
	running.set(scope, pending);
	await pending;
	if (running.get(scope) === pending) running.delete(scope);
}

const UNDO_SURFACE_SELECTOR = [
	".tn-toast",
	"[data-tn-view]",
	".tn-bases-integration",
	".tn-tasknotesTaskList",
	".tn-tasknotesKanban",
	".tn-tasknotesCalendar",
	".tn-tasknotesMiniCalendar",
	".advanced-calendar-view",
	".pomodoro-view",
	".tasknotes-task-card-note-widget",
	".tasknotes-relationships-widget",
].join(", ");

const INLINE_TASK_CONTROL_SELECTOR =
	".task-card--layout-inline [role=button], .task-card--layout-inline button";

const TARGET_OVERLAY_SELECTOR =
	".modal-container, .menu, .suggestion-container, .hover-popover, .tn-popover";

const BLOCKING_OVERLAY_SELECTOR =
	".modal-container, .menu, .suggestion-container, .tn-popover";

function resolveEventElement(target: EventTarget | null): Element | null {
	if (!target || typeof target !== "object") return null;
	if ("closest" in target && typeof (target as Element).closest === "function") {
		return target as Element;
	}
	if ("parentElement" in target) {
		return (target as Node).parentElement;
	}
	return null;
}

function isEditableElement(target: Element): boolean {
	if (target.closest("input, textarea, select")) return true;
	const editable = target.closest("[contenteditable]");
	return Boolean(editable && editable.getAttribute("contenteditable")?.toLowerCase() !== "false");
}

function isTaskNotesLeaf(leaf: Element): boolean {
	const content = Array.from(leaf.children).find((child) =>
		child.classList.contains("workspace-leaf-content")
	);
	if (!content) return false;
	const viewType = content.getAttribute("data-type");
	if (viewType === "bases") {
		return Boolean(content.querySelector("[data-tn-view], .tn-bases-integration"));
	}
	return (
		viewType === "tasknotes-pomodoro-view" ||
		Boolean(content.querySelector(".view-content > .pomodoro-view"))
	);
}

const EMBEDDED_TASKNOTES_SELECTOR =
	".task-card--layout-inline, .tasknotes-task-card-note-widget, .tasknotes-relationships-widget, [data-tn-view], .tn-bases-integration";

function isTaskNotesUndoContext(target: Element | null, root: HTMLElement): boolean {
	if (target?.closest(".tn-toast")) return true;
	if (target?.closest(INLINE_TASK_CONTROL_SELECTOR)) return true;
	if (target && isEditableElement(target)) return false;

	const directSurface = target?.closest(UNDO_SURFACE_SELECTOR) ?? null;
	if (target?.closest(".cm-editor")) return Boolean(directSurface);
	if (directSurface) return true;

	if (target?.closest(TARGET_OVERLAY_SELECTOR)) return false;

	const targetLeaf = target?.closest(".workspace-leaf");
	if (targetLeaf) return isTaskNotesLeaf(targetLeaf);

	const doc = target?.ownerDocument ?? root.ownerDocument;
	if (doc.querySelector(BLOCKING_OVERLAY_SELECTOR)) return false;
	const activeLeaf = doc.querySelector(".workspace-leaf.mod-active");
	if (!activeLeaf) return false;
	if (isTaskNotesLeaf(activeLeaf)) return true;

	const toastState = activeUndoToasts.get(doc);
	return Boolean(
		toastState &&
			toastState.el.isConnected &&
			!toastState.originWasTaskNotesLeaf &&
			toastState.originLeaf === activeLeaf &&
			activeLeaf.querySelector(EMBEDDED_TASKNOTES_SELECTOR)
	);
}

export function registerUndoKeyboard(root: HTMLElement, scope: object): () => void {
	const listener = (event: KeyboardEvent) => {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			!(event.ctrlKey || event.metaKey) ||
			event.shiftKey ||
			event.altKey ||
			resolveShortcutKey(event) !== "z"
		)
			return;
		if (!histories.get(scope)?.length) return;
		const target = resolveEventElement(event.target);
		if (!isTaskNotesUndoContext(target, root)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		void undoLatest(scope);
	};
	root.addEventListener("keydown", listener, true);
	return () => root.removeEventListener("keydown", listener, true);
}

/** One-line transient message. Prefer this over Notice when the action can be undone. */
export function showToast(options: ToastOptions): { dismiss: () => void } {
	toastRevision++;
	const doc = activeDocument;
	const win = doc.defaultView ?? window;
	doc.body.querySelector(".tn-toast")?.dispatchEvent(new Event("tn-dismiss"));
	const focused = doc.activeElement as HTMLElement | null;
	const returnFocus =
		focused?.closest<HTMLElement>(
			".tn-tasknotesTaskList, .tn-tasknotesKanban, .tn-tasknotesCalendar, .advanced-calendar-view"
		) ??
		doc.querySelector<HTMLElement>(".workspace-leaf.mod-active .tasknotes-plugin[tabindex]");
	let action = options.action;
	if (action && options.undoScope) {
		const scope = options.undoScope;
		const history = histories.get(scope) ?? [];
		const entry = { ...action, message: options.message, undoMessage: options.undoMessage };
		history.push(entry);
		if (history.length > 20) history.shift();
		histories.set(scope, history);
		action = {
			label: entry.label,
			run: async () => {
				if (history[history.length - 1] !== entry) return;
				await undoLatest(scope);
			},
		};
	}

	const el = doc.body.createDiv({
		cls: `tasknotes-plugin tn-toast${options.intent === "error" ? " is-error" : ""}`,
		attr: { role: options.intent === "error" ? "alert" : "status", "aria-live": options.intent === "error" ? "assertive" : "polite" },
	});
	if (action && options.undoScope) {
		const originLeaf = doc.querySelector(".workspace-leaf.mod-active");
		activeUndoToasts.set(doc, {
			el,
			originLeaf,
			originWasTaskNotesLeaf: originLeaf ? isTaskNotesLeaf(originLeaf) : false,
		});
	} else {
		activeUndoToasts.delete(doc);
	}
	const updateClearance = () => {
		const clearance = win.innerHeight - getContentBottomAboveMobileNavigation(doc, win.innerHeight);
		el.style.setProperty("--tn-toast-clearance", `${clearance}px`);
	};
	updateClearance();
	win.addEventListener("resize", updateClearance);
	el.createSpan({ cls: "tn-toast__message", text: options.message });

	const dismiss = () => {
		win.clearTimeout(timer);
		win.removeEventListener("resize", updateClearance);
		if (activeUndoToasts.get(doc)?.el === el) activeUndoToasts.delete(doc);
		const hadFocus = el.contains(doc.activeElement);
		el.remove();
		if (hadFocus && returnFocus?.isConnected) returnFocus.focus();
	};
	let remaining = options.durationMs ?? DEFAULT_DURATION_MS;
	let started = Date.now();
	let timer = win.setTimeout(dismiss, remaining);
	let paused = false;
	let actionPending = false;
	const pause = () => {
		if (paused) return;
		paused = true;
		win.clearTimeout(timer);
		remaining = Math.max(0, remaining - (Date.now() - started));
	};
	const resume = () => {
		if (!paused || actionPending || el.matches(":hover") || el.contains(doc.activeElement)) return;
		paused = false;
		started = Date.now();
		timer = win.setTimeout(dismiss, remaining);
	};
	el.addEventListener("tn-dismiss", dismiss);
	el.addEventListener("mouseenter", pause);
	el.addEventListener("mouseleave", resume);
	el.addEventListener("focusin", pause);
	el.addEventListener("focusout", () => queueMicrotask(resume));

	const actions = action || options.secondaryAction ? el.createDiv({ cls: "tn-toast__actions" }) : null;
	for (const toastAction of [action, options.secondaryAction]) {
		if (!toastAction || !actions) continue;
		const { label, run } = toastAction;
		const button = actions.createEl("button", { cls: "tn-toast__action", text: label });
		button.addEventListener("click", () => {
			if (actionPending) return;
			pause();
			actionPending = true;
			el.querySelectorAll<HTMLButtonElement>("button").forEach(actionButton => { actionButton.disabled = true; });
			button.setAttribute("aria-busy", "true");
			if (returnFocus?.isConnected) returnFocus.focus();
			void Promise.resolve().then(run).then(
				() => {
					actionPending = false;
					dismiss();
					if (returnFocus?.isConnected) returnFocus.focus();
				},
				() => {
					actionPending = false;
					el.querySelectorAll<HTMLButtonElement>("button").forEach(actionButton => { actionButton.disabled = false; });
					button.removeAttribute("aria-busy");
					el.addClass("is-error");
					el.setAttribute("role", "alert");
					el.setAttribute("aria-live", "assertive");
				}
			);
		});
	}

	return { dismiss };
}

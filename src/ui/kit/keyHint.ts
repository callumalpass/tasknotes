import { msg } from "@lingui/core/macro";
import { Platform } from "obsidian";
import { uiText } from "../../i18n/runtime";

const MAC_KEYS: Record<string, string> = { Mod: "⌘", Alt: "⌥", Shift: "⇧", Ctrl: "⌃" };
const SYMBOL_KEYS: Record<string, string> = {
	Enter: "↵",
	ArrowUp: "↑",
	ArrowDown: "↓",
	Backspace: "⌫",
};
const ASCII_KEY_PATTERN = /^[\x20-\x7e]+$/;
const PHYSICAL_LETTER_CODE = /^Key([A-Z])$/;
const LATIN_LETTER_PATTERN = /^[a-z]$/i;

export function isLatinLetter(key: string): boolean {
	return LATIN_LETTER_PATTERN.test(key);
}

/**
 * Resolve a keyboard event's shortcut key in lowercase.
 * ASCII keys (including Latin letters on QWERTY/Dvorak/AZERTY/QWERTZ, punctuation,
 * and named keys like Enter/Escape) take priority; non-ASCII keys (e.g. Cyrillic,
 * Greek, Arabic, Hebrew, Hangul) fall back to the physical `KeyA`-`KeyZ` code.
 */
export function resolveShortcutKey(
	event: Pick<KeyboardEvent, "key"> & { code?: string }
): string {
	const key = event.key;
	if (key && ASCII_KEY_PATTERN.test(key)) {
		return key.toLowerCase();
	}
	const physical = event.code ? PHYSICAL_LETTER_CODE.exec(event.code) : null;
	if (physical) {
		return physical[1].toLowerCase();
	}
	return key.toLowerCase();
}

export const TASK_KEYBOARD_MAP = {
	open: "Enter",
	edit: "E",
	status: "S",
	priority: "P",
	due: "D",
	scheduled: "Shift+H",
	tags: "T",
	create: "C",
	actions: "Mod+K",
	save: "Mod+Enter",
	createMore: "Mod+Shift+Enter",
} as const;

/** Key names read at call time so they follow the active locale. */
function namedKey(key: string): string | undefined {
	switch (key) {
		case "Mod":
		case "Ctrl":
			return uiText(msg({ message: "Ctrl", context: "keyboard key name" }));
		case "Alt":
			return uiText(msg({ message: "Alt", context: "keyboard key name" }));
		case "Shift":
			return uiText(msg({ message: "Shift", context: "keyboard key name" }));
		case "Escape":
			return uiText(msg({ message: "Esc", context: "keyboard key name" }));
		case "Space":
			return uiText(msg({ message: "Space", context: "keyboard key name" }));
		default:
			return undefined;
	}
}

export function keyLabel(key: string): string {
	const mac = Platform.isMacOS ? MAC_KEYS[key] : undefined;
	return mac ?? SYMBOL_KEYS[key] ?? namedKey(key) ?? (key.length === 1 ? key.toUpperCase() : key);
}

export function shouldShowKeyHints(doc: Document): boolean {
	return !Platform.isMobile && !doc.body.classList.contains("is-mobile") &&
		!doc.defaultView?.matchMedia?.("(pointer: coarse)").matches;
}

/** Renders keycaps for a combo such as "Mod+K" or "Shift+J". */
export function renderKeyHint(container: HTMLElement, combo: string, alwaysShow = false): HTMLElement {
	const hint = container.createSpan({ cls: "tn-key-hint", attr: { "aria-hidden": "true" } });
	if (!alwaysShow && !shouldShowKeyHints(container.ownerDocument)) {
		hint.hidden = true;
		return hint;
	}
	for (const key of combo.split("+")) {
		hint.createEl("kbd", { cls: "tn-key", text: keyLabel(key) });
	}
	return hint;
}

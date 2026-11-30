import type { Menu, MenuItem, Modifier, Scope } from "obsidian";
import { renderKeyHint, shouldShowKeyHints, TASK_KEYBOARD_MAP } from "./keyHint";
import { priorityGlyphState, renderPriorityGlyph } from "./glyphs";
import type { PriorityConfig } from "../../types";

export function renderPriorityMenuGlyph(
	item: MenuItem,
	priority: { value?: string; icon?: string; color?: string },
	priorities: readonly PriorityConfig[]
): void {
	item.setIcon(priority.icon || "signal");
	window.setTimeout(() => {
		const nativeItem = item as unknown as { dom?: HTMLElement; domEl?: HTMLElement };
		const host = (nativeItem.dom ?? nativeItem.domEl)?.querySelector<HTMLElement>(
			".menu-item-icon"
		);
		if (!host) return;
		host.classList.add("tasknotes-plugin");
		host.style.color = priority.color || "var(--text-muted)";
		if (!priority.icon)
			renderPriorityGlyph(host, priorityGlyphState(priority.value, priorities));
	}, 10);
}

/** Register on Obsidian's own menu scope so the shortcut follows its open and close lifecycle. */
export function registerTaskMenuShortcut(
	menu: Menu,
	item: MenuItem,
	action: keyof typeof TASK_KEYBOARD_MAP
): void {
	const nativeItem = item as unknown as { dom?: HTMLElement; domEl?: HTMLElement };
	const element = nativeItem.dom ?? nativeItem.domEl;
	// The scope and item DOM are available on Obsidian's DOM menus.
	const scope = "scope" in menu ? (menu as { scope?: Scope }).scope : undefined;
	if (!scope?.register || !element || !shouldShowKeyHints(element.ownerDocument)) return;
	const combo = TASK_KEYBOARD_MAP[action];
	const parts = combo.split("+");
	const key = parts.pop();
	if (!key) return;
	scope.register(parts as Modifier[], key.toLowerCase(), (event) => {
		if (event.isComposing || !element.isConnected) return;
		// Use the same native activation path as a click, including submenu dismissal.
		if (!event.repeat) element.click();
		return false;
	});
	const shortcut =
		element.querySelector<HTMLElement>(".menu-item-shortcut") ??
		element.createDiv({ cls: "menu-item-shortcut" });
	shortcut.empty();
	shortcut.addClass("tasknotes-plugin");
	renderKeyHint(shortcut, combo);
}


import { Menu, type MenuItem } from "obsidian";
import type { PopoverPoint } from "../../ui/kit/popover";

export interface MenuAnchorContext {
	modal?: HTMLElement | null;
	document?: Document;
}

type NestedMenu = {
	parentMenu?: unknown;
	currentSubmenu?: unknown;
	closeSubmenu?(): void;
	openSubmenu?(item: MenuItem): void;
};
type SubmenuMenuItem = {
	setSubmenu(): Menu;
	menu?: NestedMenu;
	dom?: HTMLElement;
	domEl?: HTMLElement;
};

/** Matches Obsidian's own delay before a hovered item opens its submenu. */
const SUBMENU_HOVER_DELAY_MS = 250;

export function getSubmenu(item: MenuItem): Menu {
	const submenu = (item as unknown as SubmenuMenuItem).setSubmenu();
	switchToSubmenuOnHover(item, submenu);
	return submenu;
}

/**
 * Inside a nested menu Obsidian keeps the first submenu it opened: hovering a sibling
 * neither closes it nor opens the sibling's own. Do both once the pointer rests on the item.
 */
function switchToSubmenuOnHover(item: MenuItem, submenu: Menu): void {
	const element = getMenuItemElement(item);
	const menuItem = item as unknown as SubmenuMenuItem;
	const menu = "menu" in menuItem ? menuItem.menu : undefined;
	if (!element || !menu) return;

	let pending: number | undefined;
	element.addEventListener("pointerenter", () => {
		pending = window.setTimeout(() => {
			if (!menu.parentMenu || !menu.currentSubmenu || menu.currentSubmenu === submenu) return;
			if (!menu.closeSubmenu || !menu.openSubmenu) return;
			menu.closeSubmenu();
			menu.openSubmenu(item);
		}, SUBMENU_HOVER_DELAY_MS);
	});
	element.addEventListener("pointerleave", () => window.clearTimeout(pending));
}
export function getMenuItemElement(item: MenuItem): HTMLElement | null {
	const menuItem = item as unknown as SubmenuMenuItem;
	return menuItem.dom ?? menuItem.domEl ?? null;
}
export function toMenuTitle(value: unknown, fallback = ""): string {
	const text =
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean" ||
		typeof value === "bigint"
			? String(value)
			: "";
	const trimmed = text.trim();
	return trimmed.length > 0 ? trimmed : fallback;
}
/**
 * Captures the document and enclosing modal (if any) for the trigger that
 * opened a context menu, so pickers launched from menu items mount inside
 * that modal instead of being blocked by it.
 */
export function getMenuOriginContext(
	source: MouseEvent | HTMLElement | null | undefined
): MenuAnchorContext {
	if (!source) return { document: activeDocument, modal: null };
	if ("nodeType" in source) {
		return {
			document: source.ownerDocument,
			modal: source.closest<HTMLElement>(".modal-container"),
		};
	}
	const target = source.target as Node | null;
	const currentTarget = source.currentTarget as Node | null;
	const asElement = (node: Node | null): Element | null =>
		node && "closest" in node ? (node as Element) : node?.parentElement ?? null;
	const doc = target?.ownerDocument ?? currentTarget?.ownerDocument ?? activeDocument;
	const modal =
		asElement(target)?.closest<HTMLElement>(".modal-container") ??
		asElement(currentTarget)?.closest<HTMLElement>(".modal-container") ??
		null;
	return { document: doc, modal };
}
/**
 * Where to open a picker chosen from a menu item: over the item, which the
 * menu removes as it closes, else at the pointer.
 */
export function menuItemAnchor(
	item: MenuItem,
	event: MouseEvent | KeyboardEvent,
	context?: MenuAnchorContext
): PopoverPoint {
	const itemEl = getMenuItemElement(item);
	const doc = context?.document ?? itemEl?.ownerDocument ?? activeDocument;
	const win = doc.defaultView ?? activeWindow;
	const withContext = (point: { x: number; y: number }): PopoverPoint => ({
		...point,
		...(context?.modal ? { modal: context.modal } : {}),
		...(context?.document && context.document !== activeDocument
			? { document: context.document }
			: {}),
	});
	const rect = itemEl?.getBoundingClientRect();
	if (rect && (rect.width || rect.height)) return withContext({ x: rect.left, y: rect.top });
	if ("clientX" in event && (event.clientX || event.clientY)) return withContext({ x: event.clientX, y: event.clientY });
	const selected = doc.querySelector(".menu .menu-item.selected")?.getBoundingClientRect();
	return selected
		? withContext({ x: selected.left, y: selected.top })
		: withContext({ x: win.innerWidth / 3, y: win.innerHeight / 3 });
}

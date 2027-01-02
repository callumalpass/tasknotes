import { uiData } from "../../i18n/dataText";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
/* eslint-disable @typescript-eslint/no-non-null-assertion -- Renderer utilities check created elements before attaching interactions. */
// Link and tag rendering utilities for UI components

import { App, TFile, Notice } from "obsidian";
import {
	parseLinkTarget,
	parseLinkToPath,
	parseMarkdownLinkTarget,
	parseWikilinkTarget,
} from "../../utils/linkUtils";
import { TAG_CHARACTER } from "../../utils/tagExtraction";
import { createTaskNotesLogger } from "../../utils/tasknotesLogger";

const tasknotesLogger = createTaskNotesLogger({ tag: "Ui/Renderers/LinkRenderer" });

export type LinkNavigateHandler = (
	normalizedPath: string,
	event: MouseEvent
) => Promise<boolean | void> | boolean | void;

/** Minimal services required to render internal links (DI-friendly) */
export interface LinkServices {
	translate: (key: MessageDescriptor, params?: Record<string, string | number>) => string;
	metadataCache: App["metadataCache"];
	workspace: App["workspace"];
	/**
	 * Optional source path to resolve relative links and support angle-bracket markdown links.
	 * Defaults to root resolution when not provided.
	 */
	sourcePath?: string;
}

/** Type for hover-link event payload */
interface HoverLinkEvent {
	event: MouseEvent;
	source: string;
	hoverParent: HTMLElement;
	targetEl: HTMLElement;
	linktext: string;
	sourcePath: string;
}

// Enhanced regex to handle more link types including autolinks, bare URLs, and reference-style links
const LINK_REGEX =
	/\[\[([^[\]]+)\]\]|\[([^\]]+)\]\(([^)]+)\)|<(https?:\/\/[^\s>]+)>|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])|\[([^\]]+)\]\s*\[([^\]]*)\]/g;
const EXTERNAL_URI_SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:/i;

function appendExternalLink(container: HTMLElement, href: string, displayText: string): void {
	const a = container.createEl("a", {
		text: displayText,
		attr: { href, target: "_blank", rel: "noopener" },
	});
	a.classList.add("external-link");
}

function isExternalHref(href: string): boolean {
	return EXTERNAL_URI_SCHEME_REGEX.test(href);
}

/** Enhanced internal link creation with better error handling and accessibility */
export function appendInternalLink(
	container: HTMLElement,
	filePath: string,
	displayText: string,
	deps: LinkServices,
	options: {
		cssClass?: string;
		hoverSource?: string;
		showErrorNotices?: boolean;
		onPrimaryNavigate?: LinkNavigateHandler;
		/** Heading or block subpath to navigate to (e.g. "#Heading", "#^block"). */
		subpath?: string;
	} = {}
): void {
	const {
		cssClass = "internal-link",
		hoverSource = "tasknotes-property-link",
		showErrorNotices = false,
		onPrimaryNavigate,
	} = options;

	const sourcePath = deps.sourcePath ?? "";
	const parsedTarget = parseLinkTarget(filePath);
	const subpath = options.subpath ?? parsedTarget.subpath;
	// A link with only a subpath ("#^block") points into the source note itself.
	const normalizedPath = parsedTarget.subpath ? parsedTarget.path : parseLinkToPath(filePath);
	const linkText = `${normalizedPath}${subpath}`;

	const resolveLinkedFile = () => {
		if (!normalizedPath) {
			return sourcePath ? deps.metadataCache.getFirstLinkpathDest(sourcePath, "") : null;
		}
		return (
			deps.metadataCache.getFirstLinkpathDest(normalizedPath, sourcePath) ||
			deps.metadataCache.getFirstLinkpathDest(normalizedPath, "")
		);
	};

	const openLinkedFile = async (file: TFile, newLeaf: boolean): Promise<void> => {
		const leaf = deps.workspace.getLeaf(newLeaf);
		if (subpath) {
			await leaf.openFile(file, { eState: { subpath } });
		} else {
			await leaf.openFile(file);
		}
	};

	const linkEl = container.createEl("a", {
		cls: cssClass,
		text: displayText,
		attr: {
			"data-href": normalizedPath,
			role: "link",
			tabindex: "0",
		},
	});

	linkEl.addEventListener("click", (e) => {
		e.preventDefault();
		e.stopPropagation();
		void (async () => {
			try {
				if (e.ctrlKey || e.metaKey) {
					// Ctrl/Cmd+Click opens in new tab
					void deps.workspace.openLinkText(linkText, sourcePath, true);
					return;
				}

				if (onPrimaryNavigate) {
					const handled = await onPrimaryNavigate(normalizedPath, e);
					if (handled !== false) {
						return;
					}
				}

				const file = resolveLinkedFile();
				if (file instanceof TFile) {
					await openLinkedFile(file, false);
				} else if (showErrorNotices) {
					new Notice(
						deps.translate(msg({ message: "Note “{title}” not found", context: "notices.interface.noteMissing" }), { title: displayText })
					);
				}
			} catch (error) {
				tasknotesLogger.error("[TaskNotes] Error opening internal link:", {
					category: "internal",
					operation: "opening-internal-link",
					details: { filePath },
					error: error,
				});
				if (showErrorNotices) {
					new Notice(
						deps.translate(msg({ message: "Failed to open note “{title}”", context: "notices.interface.noteOpenFailed" }), { title: displayText })
					);
				}
			}
		})();
	});

	// Middle-click opens in new tab
	linkEl.addEventListener("auxclick", (e) => {
		if (e.button === 1) {
			e.preventDefault();
			e.stopPropagation();
			void (async () => {
				try {
					const file = resolveLinkedFile();
					if (file instanceof TFile) {
						await openLinkedFile(file, true);
					}
				} catch (error) {
					tasknotesLogger.error("[TaskNotes] Error opening internal link:", {
						category: "internal",
						operation: "opening-internal-link",
						details: { filePath },
						error: error,
					});
				}
			})();
		}
	});

	linkEl.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			(linkEl as HTMLElement).click();
		}
	});

	linkEl.addEventListener("mouseover", (event) => {
		const file = resolveLinkedFile();
		if (file instanceof TFile) {
			const hoverEvent: HoverLinkEvent = {
				event: event,
				source: hoverSource,
				hoverParent: container,
				targetEl: linkEl,
				linktext: linkText,
				sourcePath: sourcePath || file.path,
			};
			deps.workspace.trigger("hover-link", hoverEvent);
		}
	});
}

/** Render a text string, converting WikiLinks and Markdown links */
export interface RenderLinksOptions {
	renderPlain?: (container: HTMLElement, text: string, deps: LinkServices) => void;
	onTagClick?: (tag: string, event: MouseEvent | KeyboardEvent) => void | Promise<void>;
}

export function renderTextWithLinks(
	container: HTMLElement,
	text: string,
	deps: LinkServices,
	options?: RenderLinksOptions
): void {
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	// First, handle wikilinks and markdown links
	while ((match = LINK_REGEX.exec(text)) !== null) {
		const [full, wikiInner, mdText, mdHref, autolinkHref, bareHref] = match;
		const start = match.index;

		if (start > lastIndex) {
			container.appendChild(activeDocument.createTextNode(text.slice(lastIndex, start)));
		}

		if (wikiInner) {
			const content = wikiInner;
			let displayText = content;
			if (content.includes("|")) {
				displayText = content.split("|")[1];
			}
			const target = parseWikilinkTarget(content);
			appendInternalLink(container, target.path, uiData(displayText, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"), deps, {
				subpath: target.subpath,
			});
		} else if (mdText && mdHref) {
			const href = String(mdHref).trim();
			const disp = String(mdText).trim();
			if (isExternalHref(href)) {
				appendExternalLink(container, href, uiData(disp, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"));
			} else {
				const target = parseMarkdownLinkTarget(href);
				appendInternalLink(container, target.path, uiData(disp, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"), deps, {
					subpath: target.subpath,
				});
			}
		} else if (autolinkHref || bareHref) {
			const href = String(autolinkHref || bareHref);
			appendExternalLink(container, href, uiData(href, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"));
		} else {
			container.appendChild(activeDocument.createTextNode(full));
		}

		lastIndex = start + full.length;
	}

	// Handle remaining text, checking for tags if onTagClick is provided
	const remainingText = text.slice(lastIndex);
	if (remainingText && options?.onTagClick) {
		// Look for tags in the remaining text
		const tagRegex = new RegExp(`(^|\\s)(#${TAG_CHARACTER}+)`, "gu");
		let tagLastIndex = 0;
		let tagMatch: RegExpExecArray | null;

		while ((tagMatch = tagRegex.exec(remainingText)) !== null) {
			const [, prefix, tag] = tagMatch;
			const tagStart = tagMatch.index;

			// Add text before the tag
			if (tagStart > tagLastIndex) {
				container.appendChild(
					activeDocument.createTextNode(remainingText.slice(tagLastIndex, tagStart))
				);
			}

			// Add the prefix (space or start of string)
			if (prefix) {
				container.appendChild(activeDocument.createTextNode(prefix));
			}

			// Create clickable tag
			const tagEl = container.createEl("a", {
				cls: "tag",
				text: tag,
				attr: {
					href: tag,
					role: "button",
					tabindex: "0",
					"data-tn-click-exclude": "true",
				},
			});

			tagEl.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				void options.onTagClick!(tag, e);
			});

			tagEl.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					e.stopPropagation();
					void options.onTagClick!(tag, e);
				}
			});

			tagLastIndex = tagStart + prefix.length + tag.length;
		}

		// Add any remaining text after the last tag
		if (tagLastIndex < remainingText.length) {
			container.appendChild(activeDocument.createTextNode(remainingText.slice(tagLastIndex)));
		}
	} else if (remainingText) {
		// No tag handling, just add the remaining text
		container.appendChild(activeDocument.createTextNode(remainingText));
	}
}

/** Render a value (string or string[]) with link support */
export function renderValueWithLinks(
	container: HTMLElement,
	value: unknown,
	deps: LinkServices
): void {
	if (typeof value === "string") {
		renderTextWithLinks(container, value, deps);
		return;
	}
	if (Array.isArray(value)) {
		value.forEach((item, idx) => {
			if (idx > 0) container.appendChild(activeDocument.createTextNode(", "));
			if (typeof item === "string") renderTextWithLinks(container, item, deps);
			else container.appendChild(activeDocument.createTextNode(String(item)));
		});
		return;
	}
	container.appendChild(activeDocument.createTextNode(String(value)));
}

/**
 * Check if a project string is in wikilink format [[Note Name]]
 * Enhanced to handle edge cases like escaped brackets
 */
function isWikilink(text: string): boolean {
	if (!text || typeof text !== "string") return false;

	// Check for basic format
	if (!text.startsWith("[[") || !text.endsWith("]]")) return false;

	// Check for escaped brackets (not a real wikilink)
	if (text.startsWith("\\[[") || text.endsWith("\\]]")) return false;

	// Ensure there's actual content between the brackets
	const content = text.slice(2, -2).trim();
	return content.length > 0;
}

/**
 * Check if a project string is in markdown link format [text](path)
 */
function isMarkdownLink(text: string): boolean {
	if (!text || typeof text !== "string") return false;
	return /^\[([^\]]*)\]\(([^)]+)\)$/.test(text);
}

/**
 * Parse a markdown link to extract display text and file path
 */
function parseMarkdownLink(
	text: string
): { displayText: string; filePath: string; subpath: string } | null {
	const match = text.match(/^\[([^\]]*)\]\(([^)]+)\)$/);
	if (!match) return null;

	const displayText = match[1].trim();
	const target = parseMarkdownLinkTarget(match[2]);

	return { displayText, filePath: target.path, subpath: target.subpath };
}

function resolveProjectDisplayText(
	filePath: string,
	displayText: string,
	deps: LinkServices
): string {
	const sourcePath = deps.sourcePath ?? "";
	const normalizedPath = parseLinkToPath(filePath);
	const file =
		deps.metadataCache.getFirstLinkpathDest(normalizedPath, sourcePath) ||
		deps.metadataCache.getFirstLinkpathDest(normalizedPath, "");
	if (!(file instanceof TFile)) return displayText;
	const cache = deps.metadataCache.getCache(file.path);
	const frontmatterTitle = cache?.frontmatter?.title;
	if (typeof frontmatterTitle !== "string" || frontmatterTitle.trim().length === 0) {
		return displayText;
	}

	const normalizedDisplay = displayText?.trim() || "";
	const fileName = file.name;
	const fileBase = file.basename;
	if (
		normalizedDisplay === "" ||
		normalizedDisplay === fileName ||
		normalizedDisplay === fileBase ||
		normalizedDisplay === file.path ||
		normalizedDisplay === normalizedPath
	) {
		return frontmatterTitle;
	}

	return displayText;
}

/**
 * Render project links with custom formatting (enhanced from TaskCard)
 */
export function renderProjectLinks(
	container: HTMLElement,
	projects: string[],
	deps: LinkServices,
	options: { onPrimaryNavigate?: LinkNavigateHandler } = {}
): void {
	container.innerHTML = "";

	// Flatten nested arrays and filter out null/undefined values
	const validProjects = projects
		.flat(2)
		.filter(
			(project) => project !== null && project !== undefined && typeof project === "string"
		);

	validProjects.forEach((project, index) => {
		if (index > 0) {
			container.appendChild(activeDocument.createTextNode(", "));
		}

		// Add + prefix for projects
		container.appendChild(activeDocument.createTextNode("+"));

		if (isWikilink(project)) {
			// Parse the wikilink to separate path and display text
			const linkContent = project.slice(2, -2);
			const target = parseWikilinkTarget(linkContent);
			let displayText = linkContent;

			// Handle alias syntax: [[path|alias]]
			// Note: parseLinktext() doesn't preserve alias info, so we parse manually
			if (linkContent.includes("|")) {
				displayText = linkContent.split("|")[1].trim();
			}

			const resolvedText = resolveProjectDisplayText(target.path, displayText, deps);
			appendInternalLink(container, target.path, uiData(resolvedText, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"), deps, {
				cssClass: "task-card__project-link internal-link",
				hoverSource: "tasknotes-project-link",
				showErrorNotices: true,
				onPrimaryNavigate: options.onPrimaryNavigate,
				subpath: target.subpath,
			});
		} else if (isMarkdownLink(project)) {
			// Parse markdown link: [text](path)
			const parsed = parseMarkdownLink(project);
			if (parsed) {
				const resolvedText = resolveProjectDisplayText(
					parsed.filePath,
					parsed.displayText,
					deps
				);
				appendInternalLink(container, parsed.filePath, uiData(resolvedText, "Resolved vault/Markdown link alias or filename; preserve user-authored link data"), deps, {
					cssClass: "task-card__project-link internal-link",
					hoverSource: "tasknotes-project-link",
					showErrorNotices: true,
					onPrimaryNavigate: options.onPrimaryNavigate,
					subpath: parsed.subpath,
				});
			} else {
				// Fallback to plain text if parsing fails
				container.appendChild(activeDocument.createTextNode(project));
			}
		} else {
			// Plain text project
			container.appendChild(activeDocument.createTextNode(project));
		}
	});
}

/**
 * Render task attachments as links named by their file, such as "Quarterly report.pdf". An alias
 * in the link wins; a Markdown note shows its name without the extension. The links share the
 * project link chip styling, so each one fits, collapses or wraps on its own on a card.
 */
export function renderAttachmentLinks(
	container: HTMLElement,
	attachments: string[],
	deps: LinkServices
): void {
	container.empty();
	for (const raw of attachments) {
		if (typeof raw !== "string" || raw.trim() === "") continue;
		const attachment = raw.trim();
		let path = attachment;
		let alias = "";
		let subpath: string | undefined;
		if (isWikilink(attachment)) {
			const inner = attachment.slice(2, -2);
			const target = parseWikilinkTarget(inner);
			path = target.path;
			subpath = target.subpath;
			if (inner.includes("|")) alias = inner.slice(inner.indexOf("|") + 1).trim();
		} else if (isMarkdownLink(attachment)) {
			const parsed = parseMarkdownLink(attachment);
			if (!parsed) continue;
			path = parsed.filePath;
			subpath = parsed.subpath;
			alias = parsed.displayText;
		}
		const normalizedPath = parseLinkToPath(path);
		const file =
			deps.metadataCache.getFirstLinkpathDest(normalizedPath, deps.sourcePath ?? "") ||
			deps.metadataCache.getFirstLinkpathDest(normalizedPath, "");
		const name =
			alias ||
			(file instanceof TFile
				? file.extension === "md" ? file.basename : file.name
				: normalizedPath.split("/").pop() || normalizedPath);
		appendInternalLink(container, path, uiData(name, "Attachment file name or link alias; preserve user-authored link data"), deps, {
			cssClass: "task-card__project-link task-card__attachment-link internal-link",
			hoverSource: "tasknotes-attachment-link",
			showErrorNotices: true,
			subpath,
		});
	}
}

/**
 * Render an array of strings with custom separator and formatting
 */
export function renderArrayWithLinks(
	container: HTMLElement,
	items: string[],
	deps: LinkServices,
	options: {
		separator?: string;
		prefix?: string;
		cssClass?: string;
	} = {}
): void {
	const { separator = ", ", prefix = "", cssClass = "internal-link" } = options;

	const validItems = items
		.flat(2)
		.filter((item) => item !== null && item !== undefined && typeof item === "string");

	validItems.forEach((item, index) => {
		if (index > 0) {
			container.appendChild(activeDocument.createTextNode(separator));
		}

		if (prefix) {
			container.appendChild(activeDocument.createTextNode(prefix));
		}

		renderTextWithLinks(container, item, deps, {
			renderPlain: (container, text) => {
				container.createSpan({ text, cls: cssClass });
			},
		});
	});
}

/* eslint-enable @typescript-eslint/no-non-null-assertion -- Re-enable after the link renderer implementation. */

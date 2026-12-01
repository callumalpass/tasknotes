import { type App, type Component, type Editor, moment, TFile } from "obsidian";
import { around } from "monkey-around";
import type { Moment } from "moment";
import type { EmbeddableMarkdownEditor } from "../editor/EmbeddableMarkdownEditor";

interface PasteImageRenamer {
	settings?: { autoRename?: boolean };
	isExcluded?(file: TFile, source: TFile): boolean;
	testExcludeExtension(file: TFile): boolean;
	sourceProtectionReason?(source: TFile): string | undefined;
	generateNewName(
		file: TFile,
		source: TFile,
		now: Moment
	): { newName: string; isMeaningful: boolean };
	renameFile(file: TFile, name: string, sourcePath: string): Promise<void>;
}

interface ImmediateImageRenamer extends PasteImageRenamer {
	startRenameProcess(file: TFile, autoRename?: boolean): Promise<void>;
}

interface ClipboardImage {
	file: File;
	pastedAt: number;
}

interface DraftImage {
	file: TFile;
	originalPath: string;
	pastes: ClipboardImage[];
}

const draftImages = new WeakMap<EmbeddableMarkdownEditor, DraftImage[]>();

function getAutoRenamer(app: App):
	| {
			plugin: PasteImageRenamer;
			immediate?: ImmediateImageRenamer;
	  }
	| undefined {
	const { plugins } = app as unknown as { plugins?: { getPlugin?(id: string): unknown } };
	const automaticPlugin = (id: string) => {
		const plugin = plugins?.getPlugin?.(id) as Partial<ImmediateImageRenamer> | undefined;
		return plugin?.settings?.autoRename === true &&
			typeof plugin.testExcludeExtension === "function" &&
			typeof plugin.generateNewName === "function" &&
			typeof plugin.renameFile === "function"
			? (plugin as PasteImageRenamer & Partial<ImmediateImageRenamer>)
			: undefined;
	};

	const indexed = automaticPlugin("obsidian-paste-image-rename");
	if (
		typeof indexed?.isExcluded === "function" &&
		typeof indexed.sourceProtectionReason === "function"
	) {
		return { plugin: indexed };
	}

	const immediate = automaticPlugin("paste-image-rename-convert");
	if (typeof immediate?.startRenameProcess === "function") {
		return { plugin: immediate, immediate: immediate as ImmediateImageRenamer };
	}
}

function canUpdateAttachmentLinks(app: App): boolean {
	const vault = app.vault as unknown as { getConfig?(key: string): unknown };
	return vault.getConfig?.("alwaysUpdateLinks") !== false;
}

function matchingPastes(file: TFile, pastes: ClipboardImage[]): ClipboardImage[] {
	if (!/^Pasted image \d{14,17}(?: \d+)?\.(?:png|jpg)$/i.test(file.name)) return [];
	if (file.path.split("/").some((part) => part.startsWith("."))) return [];
	const mimeType = file.extension.toLowerCase() === "png" ? "image/png" : "image/jpeg";
	return pastes.filter(
		(paste) => paste.file.type === mimeType && paste.file.size === file.stat.size
	);
}

export function captureDraftImagePastes(
	app: App,
	editor: EmbeddableMarkdownEditor,
	listeners: Component
): ((file: TFile) => void) | undefined {
	const renamer = getAutoRenamer(app);
	if (!renamer || !canUpdateAttachmentLinks(app)) return;

	const pastes: ClipboardImage[] = [];
	const images: DraftImage[] = [];
	draftImages.set(editor, images);
	const nativeEditor = editor.editor as unknown as Editor;
	listeners.registerEvent(
		app.workspace.on("editor-paste", (event, target) => {
			const files = event.clipboardData?.files;
			if (target !== nativeEditor || event.defaultPrevented || files?.length !== 1) return;
			const file = files[0];
			if (file.type === "image/png" || file.type === "image/jpeg") {
				pastes.push({ file, pastedAt: Date.now() });
			}
		})
	);

	if (renamer.immediate) {
		const { contentDOM } = editor.editor.cm;
		// The Convert plugin handles vault creation synchronously and looks for a Markdown
		// view. Defer only an image from this Details paste so it uses the saved task.
		listeners.register(
			around(renamer.immediate, {
				startRenameProcess(original) {
					return async function (this: ImmediateImageRenamer, file, autoRename) {
						if (
							autoRename &&
							contentDOM.matches(":focus-within") &&
							canUpdateAttachmentLinks(app)
						) {
							const matching = matchingPastes(file, pastes);
							if (matching.length > 0) {
								const pasted = await matchClipboardImage(app, file, matching).catch(
									() => undefined
								);
								if (pasted) return;
							}
						}
						await original.call(this, file, autoRename);
					};
				},
			})
		);
	}

	return (file) => {
		const matching = matchingPastes(file, pastes);
		if (matching.length > 0) images.push({ file, originalPath: file.path, pastes: matching });
	};
}

function waitForSavedTaskCache(app: App, task: TFile, indexed: () => boolean): Promise<void> {
	if (indexed()) return Promise.resolve();

	return new Promise((resolve) => {
		const finish = () => {
			window.clearTimeout(timeout);
			app.metadataCache.offref(ref);
			resolve();
		};
		const ref = app.metadataCache.on("changed", (file) => {
			if (file === task) finish();
		});
		const timeout = window.setTimeout(finish, 5000);
	});
}

async function matchClipboardImage(
	app: App,
	file: TFile,
	pastes: ClipboardImage[]
): Promise<ClipboardImage | undefined> {
	const stored = new Uint8Array(await app.vault.readBinary(file));
	for (const paste of [...pastes].reverse()) {
		const clipboard = new Uint8Array(await paste.file.arrayBuffer());
		if (
			stored.length === clipboard.length &&
			stored.every((byte, index) => byte === clipboard[index])
		) {
			return paste;
		}
	}
}

export async function renameSavedDraftImages(
	app: App,
	task: TFile,
	editor: EmbeddableMarkdownEditor | null
): Promise<boolean> {
	if (!editor) return false;
	const candidates = draftImages.get(editor);
	const renamer = candidates?.length ? getAutoRenamer(app)?.plugin : undefined;
	if (!candidates || !renamer || !canUpdateAttachmentLinks(app)) return false;

	const referencesImage = (file: TFile) =>
		app.vault.getFileByPath(task.path) === task &&
		app.metadataCache
			.getFileCache(task)
			?.embeds?.some(
				(embed) => app.metadataCache.getFirstLinkpathDest(embed.link, task.path) === file
			) === true;
	const isOriginal = (image: DraftImage) =>
		image.file.path === image.originalPath &&
		app.vault.getFileByPath(image.originalPath) === image.file;

	// Ignore images that were already renamed or removed from Details. For Edit,
	// the previous version of the task can already have a cached set of embeds.
	const pending = candidates.filter(
		(image) =>
			isOriginal(image) &&
			(editor.value.includes(image.file.name) ||
				editor.value.includes(encodeURI(image.file.name)))
	);
	if (pending.length === 0) return false;
	await waitForSavedTaskCache(app, task, () => pending.some(({ file }) => referencesImage(file)));

	let renamed = false;
	for (const image of pending) {
		const { file } = image;
		if (!isOriginal(image) || !referencesImage(file)) continue;
		if (renamer.isExcluded?.(file, task) || renamer.testExcludeExtension(file)) continue;
		const modifiedAt = file.stat.mtime;
		const pasted = await matchClipboardImage(app, file, image.pastes);
		if (
			!pasted ||
			file.stat.mtime !== modifiedAt ||
			!isOriginal(image) ||
			!referencesImage(file) ||
			renamer.sourceProtectionReason?.(task)
		) {
			continue;
		}
		const pastedAt = (moment as unknown as (timestamp: number) => Moment)(pasted.pastedAt);
		const { isMeaningful, newName } = renamer.generateNewName(file, task, pastedAt);
		if (isMeaningful) {
			await renamer.renameFile(file, newName, task.path);
			renamed ||= file.path !== image.originalPath;
		}
	}
	return renamed;
}

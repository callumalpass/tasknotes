import { Facet } from "@codemirror/state";

/**
 * Editors that set this facet keep task links as plain links instead of drawing
 * the inline task link widget. The task modal's single-line title and natural
 * language inputs use it: a task card does not fit on their text line, and the
 * text there is the user's input rather than a note's content (#2744).
 */
export const taskLinkOverlayDisabled = Facet.define<boolean, boolean>({
	combine: (values) => values.some(Boolean),
});

/** CodeMirror extension that turns the task link overlay off for one editor. */
export function disableTaskLinkOverlay() {
	return taskLinkOverlayDisabled.of(true);
}

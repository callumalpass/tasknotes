import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { TaskDependencyRelType } from "../types";

/** Which list the other task sits in, seen from the task being edited or right-clicked. */
export type DependencyReltypeSide = "blockedBy" | "blocking";

type Translate = (key: MessageDescriptor) => string;

export const DEPENDENCY_RELTYPE_LABELS: Record<TaskDependencyRelType, MessageDescriptor> = {
	FINISHTOSTART: msg({ message: "Finish-to-start", context: "ui.dependencies.reltype.finishToStart" }),
	STARTTOSTART: msg({ message: "Start-to-start", context: "ui.dependencies.reltype.startToStart" }),
	FINISHTOFINISH: msg({ message: "Finish-to-finish", context: "ui.dependencies.reltype.finishToFinish" }),
	STARTTOFINISH: msg({ message: "Start-to-finish", context: "ui.dependencies.reltype.startToFinish" }),
};

const DEPENDENCY_RELTYPE_MEANINGS: Record<
	DependencyReltypeSide,
	Record<TaskDependencyRelType, MessageDescriptor>
> = {
	blockedBy: {
		FINISHTOSTART: msg({
			message: "This can't start until that finishes",
			context: "ui.dependencies.reltype.meaning.blockedBy.finishToStart",
		}),
		STARTTOSTART: msg({
			message: "This can't start until that starts",
			context: "ui.dependencies.reltype.meaning.blockedBy.startToStart",
		}),
		FINISHTOFINISH: msg({
			message: "This can't finish until that finishes",
			context: "ui.dependencies.reltype.meaning.blockedBy.finishToFinish",
		}),
		STARTTOFINISH: msg({
			message: "This can't finish until that starts",
			context: "ui.dependencies.reltype.meaning.blockedBy.startToFinish",
		}),
	},
	blocking: {
		FINISHTOSTART: msg({
			message: "They can't start until this finishes",
			context: "ui.dependencies.reltype.meaning.blocking.finishToStart",
		}),
		STARTTOSTART: msg({
			message: "They can't start until this starts",
			context: "ui.dependencies.reltype.meaning.blocking.startToStart",
		}),
		FINISHTOFINISH: msg({
			message: "They can't finish until this finishes",
			context: "ui.dependencies.reltype.meaning.blocking.finishToFinish",
		}),
		STARTTOFINISH: msg({
			message: "They can't finish until this starts",
			context: "ui.dependencies.reltype.meaning.blocking.startToFinish",
		}),
	},
};

export const DEPENDENCY_RELTYPE_ORDER = Object.keys(DEPENDENCY_RELTYPE_LABELS) as TaskDependencyRelType[];

export function dependencyReltypeMeaning(
	translate: Translate,
	side: DependencyReltypeSide,
	reltype: TaskDependencyRelType
): string {
	return translate(DEPENDENCY_RELTYPE_MEANINGS[side][reltype]);
}

/** Two lines, the type over its meaning, so a narrow menu wraps instead of cutting the meaning off. */
export function dependencyReltypeMenuTitle(
	translate: Translate,
	side: DependencyReltypeSide,
	reltype: TaskDependencyRelType
): DocumentFragment {
	return createFragment((fragment) => {
		fragment.createDiv({
			cls: "tn-reltype-option__type",
			text: translate(DEPENDENCY_RELTYPE_LABELS[reltype]),
		});
		fragment.createDiv({
			cls: "tn-reltype-option__meaning",
			text: dependencyReltypeMeaning(translate, side, reltype),
		});
	});
}

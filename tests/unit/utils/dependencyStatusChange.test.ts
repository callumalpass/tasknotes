import { statusChangeAffectsDependents } from "../../../src/utils/dependencyUtils";

describe("statusChangeAffectsDependents", () => {
	const statuses = {
		isStarted: (status: string) => ["in-progress", "review", "done"].includes(status),
		isCompletedStatus: (status: string) => status === "done",
	};

	it.each([
		["starts the task", "open", "in-progress"],
		["returns a started task to not started", "in-progress", "open"],
		["completes a started task", "in-progress", "done"],
		["completes a task that was never started", "open", "done"],
		["reopens a completed task", "done", "in-progress"],
	])("is true when the change %s", (_change, before, after) => {
		expect(statusChangeAffectsDependents(statuses, before, after)).toBe(true);
	});

	it.each([
		["moves between statuses that are not started", "open", "someday"],
		["moves between statuses that are started", "in-progress", "review"],
	])("is false when the change %s", (_change, before, after) => {
		expect(statusChangeAffectsDependents(statuses, before, after)).toBe(false);
	});
});

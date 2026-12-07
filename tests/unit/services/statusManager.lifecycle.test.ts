import { StatusManager } from "../../../src/services/StatusManager";
import { StatusConfig, StatusCategory, STATUS_CATEGORIES } from "../../../src/types";
import {
	normalizeStatusCategories,
	DEFAULT_STATUSES,
	STATUS_CATEGORY_LABELS,
} from "../../../src/settings/defaults";
import { englishText } from "../../helpers/real-i18n";

const createStatus = (value: string, overrides: Partial<StatusConfig> = {}): StatusConfig => ({
	id: value,
	value,
	label: value,
	color: "#808080",
	isCompleted: value === "done",
	order: 0,
	autoArchive: false,
	autoArchiveDelay: 5,
	...overrides,
});

describe("status categories", () => {
	describe("completion of the default statuses", () => {
		it("still counts only Done as completed", () => {
			const manager = new StatusManager(DEFAULT_STATUSES);
			expect(manager.isCompletedStatus("done")).toBe(true);
			expect(manager.isCompletedStatus("open")).toBe(false);
			expect(manager.isCompletedStatus("in-progress")).toBe(false);
			expect(manager.isCompletedStatus("none")).toBe(false);
		});
	});

	describe("categories assigned when settings load", () => {
		it("makes a status that counts as completed Completed", () => {
			const [done] = normalizeStatusCategories([createStatus("done", { isCompleted: true })]);
			expect(done.category).toBe("completed");
			expect(done.isCompleted).toBe(true);
		});

		it("makes any other status without a category Not started", () => {
			const [open] = normalizeStatusCategories([
				createStatus("open", { isCompleted: false }),
			]);
			expect(open.category).toBe("planned");
			expect(open.isCompleted).toBe(false);
		});

		it("keeps a category the user already chose", () => {
			const [inProgress] = normalizeStatusCategories([
				createStatus("doing", { isCompleted: false, category: "in-progress" }),
			]);
			expect(inProgress.category).toBe("in-progress");
			expect(inProgress.isCompleted).toBe(false);
		});

		it("makes a Completed status count as completed", () => {
			const [finished] = normalizeStatusCategories([
				createStatus("shipped", { isCompleted: false, category: "completed" }),
			]);
			expect(finished.category).toBe("completed");
			expect(finished.isCompleted).toBe(true);
		});

		it("makes a status that counts as completed Completed whatever category it carried", () => {
			const [status] = normalizeStatusCategories([
				createStatus("legacy", { isCompleted: true, category: "planned" }),
			]);
			expect(status.category).toBe("completed");
			expect(status.isCompleted).toBe(true);
		});

		it("returns a status that needs no change as the same object", () => {
			const statuses = [
				createStatus("open", { isCompleted: false, category: "planned" }),
				createStatus("doing", { isCompleted: false, category: "in-progress" }),
				createStatus("done", { isCompleted: true, category: "completed" }),
			];
			const normalized = normalizeStatusCategories(statuses);
			statuses.forEach((status, index) => expect(normalized[index]).toBe(status));
		});

		it("changes nothing on a second pass", () => {
			const once = normalizeStatusCategories(DEFAULT_STATUSES);
			const twice = normalizeStatusCategories(once);
			expect(twice).toEqual(once);
		});
	});

	describe("category labels", () => {
		it("labels the categories Not started, Started and Completed", () => {
			expect(
				STATUS_CATEGORIES.map((category) => englishText(STATUS_CATEGORY_LABELS[category]))
			).toEqual(["Not started", "Started", "Completed"]);
		});
	});

	describe("whether a status counts as started", () => {
		const buildManager = () =>
			new StatusManager([
				createStatus("planned", { category: "planned", isCompleted: false }),
				createStatus("doing", { category: "in-progress", isCompleted: false }),
				createStatus("done", { category: "completed", isCompleted: true }),
				createStatus("nocat", { isCompleted: false }),
			]);

		it("counts Started and Completed statuses as started, but not Not started or uncategorised ones", () => {
			const manager = buildManager();
			expect(manager.isStarted("doing")).toBe(true);
			expect(manager.isStarted("done")).toBe(true);
			expect(manager.isStarted("planned")).toBe(false);
			expect(manager.isStarted("nocat")).toBe(false);
		});

		it("reports the category a status was given", () => {
			const manager = buildManager();
			expect(manager.getCategory("doing")).toBe<StatusCategory>("in-progress");
			expect(manager.getCategory("planned")).toBe<StatusCategory>("planned");
		});

		it("treats an unknown status as not started", () => {
			const manager = buildManager();
			expect(manager.isStarted("missing")).toBe(false);
		});
	});

	describe("a newly added status", () => {
		it("starts as Not started and not completed", () => {
			const status = StatusManager.createDefaultStatus([]);
			expect(status.category).toBe("planned");
			expect(status.isCompleted).toBe(false);
		});
	});
});

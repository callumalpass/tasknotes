import { TFile } from "obsidian";
import { TaskUpdateService } from "../../src/services/task-service/TaskUpdateService";
import { EVENT_TASK_UPDATED } from "../../src/types";

function createRuntime(file: TFile, frontmatter: Record<string, unknown>, dependentTask: any): any {
	return {
		app: {
			vault: { getAbstractFileByPath: () => file },
			fileManager: { processFrontMatter: async (_: unknown, fn: any) => fn(frontmatter) },
		},
		settings: {
			storeTitleInFilename: false,
			maintainDueDateOffsetInRecurring: false,
			taskIdentificationMethod: "property",
			taskPropertyName: "type",
			taskPropertyValue: "task",
		},
		fieldMapper: {
			mapFromFrontmatter: (value: any) => ({ ...value }),
			mapToFrontmatter: (value: any) => ({ ...value }),
			toUserField: (key: string) => key,
		},
		cacheManager: {
			updateTaskInfoInCache: jest.fn(),
			getDependentTaskPaths: () => [dependentTask.path],
			getTaskInfo: async () => dependentTask,
		},
		emitter: { trigger: jest.fn() },
		statusManager: {
			isCompletedStatus: (status: string) => status === "done",
			isStarted: (status: string) => status === "in-progress" || status === "done",
			getStatusConfig: () => undefined,
		},
	};
}

describe("task updates and dependents", () => {
	it("emits dependent task updates when an edit starts the task", async () => {
		const file = Object.assign(Object.create(TFile.prototype), { path: "Tasks/blocker.md" });
		const frontmatter = { status: "open", priority: "normal" };
		const dependentTask = { path: "Tasks/blocked.md", title: "Blocked", status: "open" };
		const runtime = createRuntime(file, frontmatter, dependentTask);
		const service = new TaskUpdateService({
			runtime,
			updateCompletedDateInFrontmatter: () => {},
		});

		await service.updateTask({ ...frontmatter, path: file.path, title: "Blocker" } as any, {
			status: "in-progress",
		});

		expect(runtime.emitter.trigger).toHaveBeenCalledWith(EVENT_TASK_UPDATED, {
			path: dependentTask.path,
			originalTask: dependentTask,
			updatedTask: dependentTask,
		});
	});
});

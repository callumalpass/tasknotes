import { showToast } from "../../ui/kit/toast";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { changeTaskProperty, openTaskPropertyPicker, updateTaskProjectsWithUndo } from "../../ui/taskPropertyPickers";
import { Menu, TFile, type MenuItem, type TAbstractFile } from "obsidian";
import TaskNotesPlugin from "../../main";
import { TaskDependency, TaskDependencyRelType, TaskInfo } from "../../types";
import { addTaskToProject, assignTaskAsSubtask } from "../../services/taskRelationshipActions";
import { openTaskSelector } from "../../modals/TaskSelectorWithCreateModal";
import { ProjectSelectModal } from "../../modals/ProjectSelectModal";
import { findBlockingEdgeDependency } from "../../modals/taskModalDependencies";
import {
	DEFAULT_DEPENDENCY_RELTYPE,
	extractDependencyUid,
	formatDependencyLink,
	normalizeDependencyEntry,
	resolveDependencyEntry,
} from "../../utils/dependencyUtils";
import { generateLink } from "../../utils/linkUtils";
import { createTaskNotesLogger } from "../../utils/tasknotesLogger";
import type { TaskContextMenuOptions } from "./types";
import { getSubmenu, menuItemAnchor, toMenuTitle, type MenuAnchorContext } from "./helpers";

const tasknotesLogger = createTaskNotesLogger({ tag: "Components/TaskContextMenu" });

type DependencyMenuSide = "blockedBy" | "blocking";

const RELTYPE_MENU_TITLES: Record<
	DependencyMenuSide,
	Record<TaskDependencyRelType, MessageDescriptor>
> = {
	blockedBy: {
		FINISHTOSTART: msg({
			message: "Finish → start · this can't start until that finishes",
			context: "contextMenus.task.dependencies.reltype.blockedBy.finishToStart",
		}),
		STARTTOSTART: msg({
			message: "Start → start · this can't start until that starts",
			context: "contextMenus.task.dependencies.reltype.blockedBy.startToStart",
		}),
		FINISHTOFINISH: msg({
			message: "Finish → finish · this can't finish until that finishes",
			context: "contextMenus.task.dependencies.reltype.blockedBy.finishToFinish",
		}),
		STARTTOFINISH: msg({
			message: "Start → finish · this can't finish until that starts",
			context: "contextMenus.task.dependencies.reltype.blockedBy.startToFinish",
		}),
	},
	blocking: {
		FINISHTOSTART: msg({
			message: "Finish → start · they can't start until this finishes",
			context: "contextMenus.task.dependencies.reltype.blocking.finishToStart",
		}),
		STARTTOSTART: msg({
			message: "Start → start · they can't start until this starts",
			context: "contextMenus.task.dependencies.reltype.blocking.startToStart",
		}),
		FINISHTOFINISH: msg({
			message: "Finish → finish · they can't finish until this finishes",
			context: "contextMenus.task.dependencies.reltype.blocking.finishToFinish",
		}),
		STARTTOFINISH: msg({
			message: "Start → finish · they can't finish until this starts",
			context: "contextMenus.task.dependencies.reltype.blocking.startToFinish",
		}),
	},
};

export class TaskRelationshipMenu {
	constructor(
		private options: TaskContextMenuOptions,
		private menu: Menu,
		private getAnchorContext?: () => MenuAnchorContext
	) {}
	private t(key: MessageDescriptor, params?: Record<string, string | number>): string {
		return this.options.plugin.i18n.translate(key, params);
	}
	private onPickDependencyReltype(
		item: MenuItem,
		plugin: TaskNotesPlugin,
		side: DependencyMenuSide,
		onPick: (reltype: TaskDependencyRelType) => void
	): void {
		if (!plugin.settings.enableAdvancedDependencyTypes) {
			item.onClick(() => onPick(DEFAULT_DEPENDENCY_RELTYPE));
			return;
		}

		const submenu = getSubmenu(item);
		for (const [reltype, title] of Object.entries(RELTYPE_MENU_TITLES[side])) {
			submenu.addItem((reltypeItem) => {
				reltypeItem.setTitle(this.t(title));
				reltypeItem.onClick(() => onPick(reltype as TaskDependencyRelType));
			});
		}
	}

	addDependencyMenuItems(menu: Menu, task: TaskInfo, plugin: TaskNotesPlugin): void {
		menu.addItem((subItem) => {
			subItem.setTitle(
				this.t(
					msg({
						message: "Add “blocked by”…",
						context: "contextMenus.task.dependencies.addBlockedBy",
					})
				)
			);
			subItem.setIcon("link-2");
			this.onPickDependencyReltype(subItem, plugin, "blockedBy", (reltype) => {
				this.menu.hide();
				void this.openBlockedBySelector(task, plugin, reltype);
			});
		});

		const blockedByEntries = task.blockedBy ?? [];
		if (blockedByEntries.length > 0) {
			menu.addItem((subItem) => {
				subItem.setTitle(
					this.t(
						msg({
							message: "Remove blocked-by…",
							context: "contextMenus.task.dependencies.removeBlockedBy",
						})
					)
				);
				subItem.setIcon("unlink");
				const innerMenu = getSubmenu(subItem);
				blockedByEntries.forEach((entry, index) => {
					innerMenu.addItem((item) => {
						const uid = toMenuTitle(
							extractDependencyUid(entry),
							this.t(
								msg({
									message: "Unknown",
									context: "contextMenus.task.dependencies.unknownDependency",
								})
							)
						);
						item.setTitle(uid);
						item.onClick(async () => {
							try {
								const remaining = blockedByEntries.filter((_, i) => i !== index);
								const [updatedTask] = await changeTaskProperty(
									plugin,
									[task],
									"blockedBy",
									remaining.length > 0 ? remaining : undefined
								);
								Object.assign(task, updatedTask);
								this.options.onUpdate?.();
							} catch (error) {
								tasknotesLogger.error("Failed to remove blocked-by dependency:", {
									category: "persistence",
									operation: "remove-blocked-by-dependency",
									error: error,
								});
								showToast({
									message: this.t(
										msg({
											message: "Failed to update dependencies",
											context:
												"contextMenus.task.dependencies.notices.updateFailed",
										})
									),
								});
							}
						});
					});
				});
			});
		}

		menu.addSeparator();

		menu.addItem((subItem) => {
			subItem.setTitle(
				this.t(
					msg({
						message: "Add “blocking”…",
						context: "contextMenus.task.dependencies.addBlocking",
					})
				)
			);
			subItem.setIcon("git-branch-plus");
			this.onPickDependencyReltype(subItem, plugin, "blocking", (reltype) => {
				this.menu.hide();
				void this.openBlockingSelector(task, plugin, reltype);
			});
		});

		const blockingEntries = task.blocking ?? [];
		if (blockingEntries.length > 0) {
			menu.addItem((subItem) => {
				subItem.setTitle(
					this.t(
						msg({
							message: "Remove blocking…",
							context: "contextMenus.task.dependencies.removeBlocking",
						})
					)
				);
				subItem.setIcon("git-branch-minus");
				const innerMenu = getSubmenu(subItem);
				blockingEntries.forEach((path) => {
					const file = plugin.app.vault.getAbstractFileByPath(path);
					const label =
						file instanceof TFile
							? plugin.app.metadataCache.fileToLinktext(file, task.path, false)
							: path.split("/").pop() || path;
					innerMenu.addItem((item) => {
						item.setTitle(label);
						item.onClick(async () => {
							try {
								await plugin.taskService.updateBlockingRelationships(
									task,
									[],
									[path],
									{},
									async (blockedTask, updates) =>
										changeTaskProperty(
											plugin,
											[blockedTask],
											"blockedBy",
											updates.blockedBy
										)
								);
								const refreshed = await plugin.cacheManager.getTaskInfo(task.path);
								if (refreshed) {
									Object.assign(task, refreshed);
								}
								this.options.onUpdate?.();
							} catch (error) {
								tasknotesLogger.error("Failed to remove blocking dependency:", {
									category: "persistence",
									operation: "remove-blocking-dependency",
									error: error,
								});
								showToast({
									message: this.t(
										msg({
											message: "Failed to update dependencies",
											context:
												"contextMenus.task.dependencies.notices.updateFailed",
										})
									),
								});
							}
						});
					});
				});
			});
		}
	}

	dedupeDependencyEntries(entries: Array<TaskDependency | string>): TaskDependency[] {
		const seen = new Map<string, TaskDependency>();
		for (const entry of entries) {
			const normalized = normalizeDependencyEntry(entry);
			if (!normalized) {
				continue;
			}
			const key = this.getDependencyKey(normalized);
			if (!seen.has(key)) {
				seen.set(key, normalized);
			}
		}
		return Array.from(seen.values());
	}

	async openBlockedBySelector(
		task: TaskInfo,
		plugin: TaskNotesPlugin,
		reltype: TaskDependencyRelType
	): Promise<void> {
		const existingUids = new Set(
			(Array.isArray(task.blockedBy) ? task.blockedBy : []).map(
				(dependency) => dependency.uid
			)
		);
		await this.openTaskDependencySelector(
			plugin,
			(candidate) => {
				if (candidate.path === task.path) return false;
				const candidateUid = formatDependencyLink(
					plugin.app,
					task.path,
					candidate.path,
					plugin.settings.useFrontmatterMarkdownLinks
				);
				return !existingUids.has(candidateUid);
			},
			async (selected) => {
				await this.handleBlockedBySelection(task, plugin, selected, reltype);
			}
		);
	}

	async openBlockingSelector(
		task: TaskInfo,
		plugin: TaskNotesPlugin,
		reltype: TaskDependencyRelType
	): Promise<void> {
		const existingPaths = new Set(task.blocking ?? []);
		await this.openTaskDependencySelector(
			plugin,
			(candidate) => {
				if (candidate.path === task.path) return false;
				return !existingPaths.has(candidate.path);
			},
			async (selected) => {
				await this.handleBlockingSelection(task, plugin, selected, reltype);
			}
		);
	}

	async openTaskDependencySelector(
		plugin: TaskNotesPlugin,
		filter: (candidate: TaskInfo) => boolean,
		onSelect: (selected: TaskInfo) => Promise<void>
	): Promise<void> {
		try {
			const allTasks = await plugin.cacheManager.getAllTasks();
			const candidates = allTasks.filter(filter);

			if (candidates.length === 0) {
				showToast({
					message: this.t(
						msg({
							message: "No matching tasks available",
							context: "contextMenus.task.dependencies.notices.noEligibleTasks",
						})
					),
				});
				return;
			}

			openTaskSelector(plugin, candidates, (task) => {
				if (!task) return;
				void onSelect(task);
			});
		} catch (error) {
			tasknotesLogger.error("Failed to open task selector for dependencies:", {
				category: "persistence",
				operation: "open-task-selector-dependencies",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to update dependencies",
						context: "contextMenus.task.dependencies.notices.updateFailed",
					})
				),
			});
		}
	}

	async handleBlockedBySelection(
		task: TaskInfo,
		plugin: TaskNotesPlugin,
		selectedTask: TaskInfo,
		reltype: TaskDependencyRelType
	): Promise<void> {
		if (selectedTask.path === task.path) {
			return;
		}

		try {
			const existing = Array.isArray(task.blockedBy) ? task.blockedBy : [];
			const linked = existing.find(
				(entry) =>
					resolveDependencyEntry(plugin.app, task.path, entry)?.path === selectedTask.path
			);
			if (linked && !this.isRetype(plugin, linked, reltype)) {
				return;
			}

			const dependency: TaskDependency = {
				uid: formatDependencyLink(
					plugin.app,
					task.path,
					selectedTask.path,
					plugin.settings.useFrontmatterMarkdownLinks
				),
				reltype,
			};
			const combined = linked
				? existing.map((entry) => (entry === linked ? { ...entry, reltype } : entry))
				: this.dedupeDependencyEntries([...existing, dependency]);
			if (!linked && combined.length === existing.length) {
				return;
			}

			const [updatedTask] = await changeTaskProperty(plugin, [task], "blockedBy", combined);
			Object.assign(task, updatedTask);
			this.options.onUpdate?.();
		} catch (error) {
			tasknotesLogger.error("Failed to add blocked-by dependency via selector:", {
				category: "persistence",
				operation: "add-blocked-by-dependency-via-selector",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to update dependencies",
						context: "contextMenus.task.dependencies.notices.updateFailed",
					})
				),
			});
		}
	}

	async handleBlockingSelection(
		task: TaskInfo,
		plugin: TaskNotesPlugin,
		selectedTask: TaskInfo,
		reltype: TaskDependencyRelType
	): Promise<void> {
		const blockedPath = selectedTask.path;
		if (blockedPath === task.path) {
			return;
		}

		try {
			const linked = findBlockingEdgeDependency(plugin, task.path, selectedTask);
			if (linked && !this.isRetype(plugin, linked, reltype)) {
				return;
			}

			const updateBlockedTask = async (blockedTask: TaskInfo, updates: Partial<TaskInfo>) =>
				changeTaskProperty(plugin, [blockedTask], "blockedBy", updates.blockedBy);
			if (linked) {
				await plugin.taskService.updateBlockingRelationships(
					task,
					[],
					[],
					{
						[blockedPath]: { ...linked, reltype },
					},
					updateBlockedTask,
					[blockedPath]
				);
			} else {
				const rawEntry: TaskDependency = {
					uid: formatDependencyLink(
						plugin.app,
						blockedPath,
						task.path,
						plugin.settings.useFrontmatterMarkdownLinks
					),
					reltype,
				};
				await plugin.taskService.updateBlockingRelationships(
					task,
					[blockedPath],
					[],
					{
						[blockedPath]: rawEntry,
					},
					updateBlockedTask
				);
			}

			const refreshed = await plugin.cacheManager.getTaskInfo(task.path);
			if (refreshed) {
				Object.assign(task, refreshed);
			}

			this.options.onUpdate?.();
		} catch (error) {
			tasknotesLogger.error("Failed to add blocking dependency via selector:", {
				category: "persistence",
				operation: "add-blocking-dependency-via-selector",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to update dependencies",
						context: "contextMenus.task.dependencies.notices.updateFailed",
					})
				),
			});
		}
	}

	private isRetype(
		plugin: TaskNotesPlugin,
		linked: TaskDependency,
		reltype: TaskDependencyRelType
	): boolean {
		return plugin.settings.enableAdvancedDependencyTypes && linked.reltype !== reltype;
	}

	getDependencyKey(entry: TaskDependency): string {
		return `${entry.uid}::${entry.reltype}::${entry.gap ?? ""}`;
	}

	addOrganizationMenuItems(menu: Menu, task: TaskInfo, plugin: TaskNotesPlugin): void {
		// Contexts
		menu.addItem((subItem) => {
			subItem.setTitle(
				this.t(
					msg({ message: "Contexts", context: "contextMenus.task.organization.contexts" })
				)
			);
			subItem.setIcon("at-sign");
			subItem.onClick((event) =>
				void openTaskPropertyPicker(plugin, "contexts", [task], menuItemAnchor(subItem, event, this.getAnchorContext?.()), this.options.onUpdate)
			);
		});

		menu.addSeparator();

		// Add to project
		menu.addItem((subItem) => {
			subItem.setTitle(
				this.t(
					msg({
						message: "Add to project…",
						context: "contextMenus.task.organization.addToProject",
					})
				)
			);
			subItem.setIcon("folder-plus");
			subItem.onClick(() => {
				this.menu.hide();
				void this.openProjectSelector(task, plugin);
			});
		});

		// Add subtasks
		menu.addItem((subItem) => {
			subItem.setTitle(
				this.t(
					msg({
						message: "Add subtasks…",
						context: "contextMenus.task.organization.addSubtasks",
					})
				)
			);
			subItem.setIcon("indent");
			subItem.onClick(() => {
				this.menu.hide();
				void this.openSubtaskAssignmentSelector(task, plugin);
			});
		});
	}

	async openProjectSelector(task: TaskInfo, plugin: TaskNotesPlugin): Promise<void> {
		try {
			const selector = new ProjectSelectModal(plugin.app, plugin, (projectFile) => {
				if (!projectFile) return;
				void this.addTaskToProject(task, plugin, projectFile);
			});
			selector.open();
		} catch (error) {
			tasknotesLogger.error("Failed to open project selector:", {
				category: "persistence",
				operation: "open-project-selector",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to open project selector",
						context: "contextMenus.task.organization.notices.projectSelectFailed",
					})
				),
			});
		}
	}

	async openSubtaskAssignmentSelector(task: TaskInfo, plugin: TaskNotesPlugin): Promise<void> {
		try {
			const allTasks = await plugin.cacheManager.getAllTasks();

			// Filter out the current task
			const candidates = allTasks.filter((candidate) => candidate.path !== task.path);

			if (candidates.length === 0) {
				showToast({
					message: this.t(
						msg({
							message: "No eligible tasks available to assign as subtasks",
							context: "contextMenus.task.organization.notices.noEligibleSubtasks",
						})
					),
				});
				return;
			}

			openTaskSelector(plugin, candidates, (subtask) => {
				if (!subtask) return;
				void this.assignTaskAsSubtask(task, plugin, subtask);
			});
		} catch (error) {
			tasknotesLogger.error("Failed to open subtask assignment selector:", {
				category: "persistence",
				operation: "open-subtask-assignment-selector",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to open subtask selector",
						context: "contextMenus.task.organization.notices.subtaskSelectFailed",
					})
				),
			});
		}
	}

	async addTaskToProject(
		task: TaskInfo,
		plugin: TaskNotesPlugin,
		projectFile: TAbstractFile
	): Promise<void> {
		try {
			if (!(projectFile instanceof TFile)) {
				showToast({
					message: this.t(
						msg({
							message: "Failed to open project selector",
							context: "contextMenus.task.organization.notices.projectSelectFailed",
						})
					),
				});
				return;
			}

			const updatedTask = await addTaskToProject(
				plugin,
				task,
				projectFile,
				updateTaskProjectsWithUndo(plugin),
				(message) => {
					showToast({ message });
				}
			);
			if (updatedTask) {
				Object.assign(task, updatedTask);
				this.options.onUpdate?.();
			}
		} catch (error) {
			tasknotesLogger.error("Failed to add task to project:", {
				category: "persistence",
				operation: "add-task-project",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to add task to project",
						context: "contextMenus.task.organization.notices.addToProjectFailed",
					})
				),
			});
		}
	}

	async assignTaskAsSubtask(
		task: TaskInfo,
		plugin: TaskNotesPlugin,
		subtask: TaskInfo
	): Promise<void> {
		try {
			const currentTaskFile = plugin.app.vault.getAbstractFileByPath(task.path);
			if (!(currentTaskFile instanceof TFile)) {
				showToast({
					message: this.t(
						msg({
							message: "Current task file not found",
							context: "contextMenus.task.organization.notices.currentTaskNotFound",
						})
					),
				});
				return;
			}

			const updatedSubtask = await assignTaskAsSubtask(
				plugin,
				currentTaskFile,
				subtask,
				updateTaskProjectsWithUndo(plugin),
				(message) => {
					showToast({ message });
				}
			);
			if (updatedSubtask) {
				Object.assign(subtask, updatedSubtask);
				this.options.onUpdate?.();
			}
		} catch (error) {
			tasknotesLogger.error("Failed to assign task as subtask:", {
				category: "persistence",
				operation: "assign-task-as-subtask",
				error: error,
			});
			showToast({
				message: this.t(
					msg({
						message: "Failed to add task as subtask",
						context: "contextMenus.task.organization.notices.addAsSubtaskFailed",
					})
				),
			});
		}
	}

	buildProjectReference(targetFile: TFile, sourcePath: string, plugin: TaskNotesPlugin): string {
		return generateLink(
			plugin.app,
			targetFile,
			sourcePath,
			"",
			"",
			plugin.settings.useFrontmatterMarkdownLinks
		);
	}
}

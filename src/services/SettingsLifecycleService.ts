import { uiText } from "../i18n/runtime";
import { msg } from "@lingui/core/macro";
import type { EventRef } from "obsidian";
import type TaskNotesPlugin from "../main";
import type { TaskInfo } from "../types";
import { EVENT_TASK_UPDATED } from "../types";
import type { TaskNotesSettings } from "../types/settings";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { publishUserNotice } from "../core/userNotices";
import { reportSettingsMetadataResult } from "./mdbase/metadataFailureNotices";

const tasknotesLogger = createTaskNotesLogger({ tag: "Services/SettingsLifecycleService" });

interface TaskUpdateEventData {
	path?: string;
	originalTask?: TaskInfo;
	updatedTask?: TaskInfo;
}

interface CacheSettingsSnapshot {
	taskIdentificationMethod: TaskNotesSettings["taskIdentificationMethod"];
	taskPropertyName: string;
	taskPropertyValue: string;
	taskTag: string;
	excludedFolders: string;
	storeTitleInFilename: boolean;
	fieldMapping: TaskNotesSettings["fieldMapping"];
}

interface TimeTrackingSettingsSnapshot {
	autoStopTimeTrackingOnComplete: boolean;
}

export class SettingsLifecycleService {
	private previousCacheSettings: CacheSettingsSnapshot | null = null;
	private previousStatusClassification: string | null = null;
	private previousTimeTrackingSettings: TimeTrackingSettingsSnapshot | null = null;
	private autoStopTimeTrackingListener: unknown = null;
	private saveSettingsPromise: Promise<void> | null = null;
	private saveSettingsRequested = false;

	constructor(private plugin: TaskNotesPlugin) {}

	captureCurrentSettings(): void {
		this.updatePreviousCacheSettings();
		this.updatePreviousStatusClassification();
		this.updatePreviousTimeTrackingSettings();
	}

	setupTimeTrackingEventListeners(): void {
		if (this.autoStopTimeTrackingListener) {
			this.plugin.emitter.offref(this.autoStopTimeTrackingListener as EventRef);
			this.autoStopTimeTrackingListener = null;
		}

		if (this.plugin.settings.autoStopTimeTrackingOnComplete) {
			this.autoStopTimeTrackingListener = this.plugin.emitter.on(
				EVENT_TASK_UPDATED,
				async (data: TaskUpdateEventData) => {
					await this.handleAutoStopTimeTracking(data);
				}
			);
		}

		this.updatePreviousTimeTrackingSettings();
	}

	async saveSettings(): Promise<void> {
		this.saveSettingsRequested = true;
		if (!this.saveSettingsPromise) {
			this.saveSettingsPromise = this.drainSettingsSaves();
		}

		await this.saveSettingsPromise;
	}

	private async drainSettingsSaves(): Promise<void> {
		try {
			while (this.saveSettingsRequested) {
				this.saveSettingsRequested = false;
				let mdbaseSyncError: unknown = null;
				try {
					const mdbaseSync = this.plugin.mdbaseSpecService?.onSettingsChanged();
					if (mdbaseSync !== undefined) {
						await mdbaseSync;
					}
				} catch (error) {
					mdbaseSyncError = error;
					tasknotesLogger.error(
						"Could not synchronize settings with the canonical mdbase type:",
						{
							category: "configuration",
							operation: "canonical-mdbase-settings-sync",
							error,
						}
					);
				}
				await this.plugin.saveSettingsDataOnly();
				this.plugin.vaultTimeZoneService?.applySettings();
				reportSettingsMetadataResult(this.plugin, mdbaseSyncError);

				if (this.saveSettingsRequested) {
					continue;
				}

				this.applySettingsSideEffects();
			}
		} finally {
			this.saveSettingsPromise = null;
			if (this.saveSettingsRequested) {
				await this.saveSettings();
			}
		}
	}

	private applySettingsSideEffects(): void {
		this.plugin.apiService?.syncWebhookSettings?.();

		const cacheSettingsChanged = this.haveCacheSettingsChanged();
		const statusClassificationChanged = this.hasStatusClassificationChanged();
		const timeTrackingSettingsChanged = this.haveTimeTrackingSettingsChanged();

		this.plugin.fieldMapper?.updateMapping(this.plugin.settings.fieldMapping);
		this.plugin.fieldMapper?.updateUserFields(this.plugin.settings.userFields ?? []);
		this.plugin.fieldMapper?.updateConfiguredValues(
			this.plugin.settings.customStatuses,
			this.plugin.settings.customPriorities
		);
		this.plugin.statusManager?.updateStatuses(this.plugin.settings.customStatuses);
		this.plugin.priorityManager?.updatePriorities(this.plugin.settings.customPriorities);

		if (cacheSettingsChanged) {
			tasknotesLogger.debug("Cache-related settings changed, updating cache configuration", {
				category: "configuration",
				operation: "cache-related-settings-changed-updating-cache-configuration",
			});
			this.plugin.cacheManager.updateConfig(this.plugin.settings);
			this.updatePreviousCacheSettings();
		}

		if (cacheSettingsChanged || statusClassificationChanged) {
			this.plugin.dependencyCache?.updateConfig(this.plugin.settings);
			this.updatePreviousStatusClassification();
		}

		this.plugin.injectCustomStyles();

		if (timeTrackingSettingsChanged) {
			this.setupTimeTrackingEventListeners();
		}

		this.plugin.statusBarService?.updateVisibility();
		this.plugin.filterService?.refreshFilterOptions();
		this.plugin.notifyDataChanged();
		this.plugin.emitter.trigger("settings-changed", this.plugin.settings);
	}

	async onExternalSettingsChange(): Promise<void> {
		await this.plugin.loadSettings(true);
		this.plugin.vaultTimeZoneService?.applySettings();
		await this.plugin.mdbaseSpecService?.reloadCanonicalSettingsFromDisk();
		this.applyEffectiveSettings();
	}

	async onCanonicalSettingsChanged(): Promise<void> {
		this.applyEffectiveSettings();
	}

	private applyEffectiveSettings(): void {
		this.plugin.apiService?.syncWebhookSettings?.();

		this.plugin.fieldMapper?.updateMapping(this.plugin.settings.fieldMapping);
		this.plugin.fieldMapper?.updateUserFields(this.plugin.settings.userFields ?? []);
		this.plugin.fieldMapper?.updateConfiguredValues(
			this.plugin.settings.customStatuses,
			this.plugin.settings.customPriorities
		);
		this.plugin.statusManager?.updateStatuses(this.plugin.settings.customStatuses);
		this.plugin.priorityManager?.updatePriorities(this.plugin.settings.customPriorities);

		this.plugin.cacheManager.updateConfig(this.plugin.settings);
		this.plugin.dependencyCache?.updateConfig(this.plugin.settings);
		this.updatePreviousCacheSettings();
		this.updatePreviousStatusClassification();
		this.setupTimeTrackingEventListeners();

		this.plugin.injectCustomStyles();
		this.plugin.statusBarService?.updateVisibility();
		this.plugin.filterService?.refreshFilterOptions();

		this.plugin.notifyDataChanged();
		this.plugin.emitter.trigger("settings-changed", this.plugin.settings);
	}

	destroy(): void {
		if (this.autoStopTimeTrackingListener) {
			this.plugin.emitter.offref(this.autoStopTimeTrackingListener as EventRef);
			this.autoStopTimeTrackingListener = null;
		}
	}

	private async handleAutoStopTimeTracking(data: TaskUpdateEventData): Promise<void> {
		const { originalTask, updatedTask } = data;
		if (!originalTask || !updatedTask) {
			return;
		}

		let wasJustCompleted = false;
		const wasCompleted = this.plugin.statusManager.isCompletedStatus(originalTask.status);
		const isNowCompleted = this.plugin.statusManager.isCompletedStatus(updatedTask.status);
		if (!wasCompleted && isNowCompleted) {
			wasJustCompleted = true;
		}

		if (updatedTask.recurrence) {
			const originalInstances = originalTask.complete_instances || [];
			const updatedInstances = updatedTask.complete_instances || [];
			if (updatedInstances.length > originalInstances.length) {
				wasJustCompleted = true;
			}
		}

		if (!wasJustCompleted) {
			return;
		}

		const activeSession = this.plugin.getActiveTimeSession(updatedTask);
		if (!activeSession) {
			return;
		}

		try {
			await this.plugin.stopTimeTracking(updatedTask);
			if (this.plugin.settings.autoStopTimeTrackingNotification) {
				publishUserNotice(this.plugin.emitter, uiText(msg({ message: "Auto-stopped time tracking for: {title}", context: "services/SettingsLifecycleService: SettingsLifecycleService.handleAutoStopTimeTracking display" }), { title: updatedTask.title }));
			}
		} catch (error) {
			tasknotesLogger.error("Error auto-stopping time tracking:", {
				category: "configuration",
				operation: "auto-stopping-time-tracking",
				error: error,
			});
		}
	}

	private haveCacheSettingsChanged(): boolean {
		if (!this.previousCacheSettings) {
			return true;
		}

		const current: CacheSettingsSnapshot = {
			taskIdentificationMethod: this.plugin.settings.taskIdentificationMethod,
			taskPropertyName: this.plugin.settings.taskPropertyName,
			taskPropertyValue: this.plugin.settings.taskPropertyValue,
			taskTag: this.plugin.settings.taskTag,
			excludedFolders: this.plugin.settings.excludedFolders,
			storeTitleInFilename: this.plugin.settings.storeTitleInFilename,
			fieldMapping: this.plugin.settings.fieldMapping,
		};

		return (
			current.taskIdentificationMethod !== this.previousCacheSettings.taskIdentificationMethod ||
			current.taskPropertyName !== this.previousCacheSettings.taskPropertyName ||
			current.taskPropertyValue !== this.previousCacheSettings.taskPropertyValue ||
			current.taskTag !== this.previousCacheSettings.taskTag ||
			current.excludedFolders !== this.previousCacheSettings.excludedFolders ||
			current.storeTitleInFilename !== this.previousCacheSettings.storeTitleInFilename ||
			JSON.stringify(current.fieldMapping) !==
				JSON.stringify(this.previousCacheSettings.fieldMapping)
		);
	}

	/**
	 * The dependency cache memoizes started and finished per file, so refreshing the status
	 * manager alone leaves those verdicts stale when a status is recategorized.
	 */
	private hasStatusClassificationChanged(): boolean {
		return this.buildStatusClassification() !== this.previousStatusClassification;
	}

	private buildStatusClassification(): string {
		return JSON.stringify(
			(this.plugin.settings.customStatuses ?? []).map((status) => [
				status.value,
				status.label,
				status.isCompleted === true,
				status.category ?? null,
			])
		);
	}

	private haveTimeTrackingSettingsChanged(): boolean {
		if (!this.previousTimeTrackingSettings) {
			return true;
		}

		return (
			this.plugin.settings.autoStopTimeTrackingOnComplete !==
			this.previousTimeTrackingSettings.autoStopTimeTrackingOnComplete
		);
	}

	private updatePreviousCacheSettings(): void {
		this.previousCacheSettings = {
			taskIdentificationMethod: this.plugin.settings.taskIdentificationMethod,
			taskPropertyName: this.plugin.settings.taskPropertyName,
			taskPropertyValue: this.plugin.settings.taskPropertyValue,
			taskTag: this.plugin.settings.taskTag,
			excludedFolders: this.plugin.settings.excludedFolders,
			storeTitleInFilename: this.plugin.settings.storeTitleInFilename,
			fieldMapping: JSON.parse(JSON.stringify(this.plugin.settings.fieldMapping)),
		};
	}

	private updatePreviousStatusClassification(): void {
		this.previousStatusClassification = this.buildStatusClassification();
	}

	private updatePreviousTimeTrackingSettings(): void {
		this.previousTimeTrackingSettings = {
			autoStopTimeTrackingOnComplete: this.plugin.settings.autoStopTimeTrackingOnComplete,
		};
	}
}

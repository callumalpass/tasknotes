import { displayError } from "../i18n/runtime";
import { uiText } from "../i18n/runtime";
import { msg } from "@lingui/core/macro";
import { uiData } from "../i18n/dataText";
import { Modal, normalizePath, type TAbstractFile } from "obsidian";
import YAML from "yaml";
import { canonicalTaskNotesResources, TASKNOTES_TASK_CONTRACT_VERSION as TASKNOTES_CONTRACT_VERSION } from "./canonicalTaskNotesPack";
import { FieldMapper } from "./FieldMapper";
import {
	hasLegacyFieldsSchema,
	isKnownLegacySupport,
	legacyRecognitionSettings,
	recognizeLegacyTaskType,
} from "./mdbase/legacyRecognition";
import { migrationRecognitionNotice } from "./mdbase/recognitionNotices";
import { metadataSafetyNotice } from "./mdbase/metadataFailureNotices";
import { addAppCollectionConfig, addCollectionTimezone, detectedCollectionTimezone, effectiveMembershipKeys, applyTaskExclusions } from "./mdbase/collectionConfig";
import { removeGeneratedAnyLinkTargets, removeStaleRequiredFields, upgradeCanonicalDocument } from "./mdbase/preserveCanonical";
import { isMacSidecar, MetadataQueue, SafeMetadata } from "./mdbase/SafeMetadata";
import { MetadataTransaction } from "./mdbase/MetadataTransaction";
import { findExplicitTypeReference } from "./mdbase/ExplicitTypeReferences";
import { remapMdbaseTypeReferences } from "./mdbaseTypeReferences";
import {
	buildTaskNotesMdbaseResources,
	type TaskNotesMdbaseResources,
} from "@tasknotes/model/mdbase";
import {
	absentTaskNotesSettingsPatch,
	buildTaskNotesSettingsPatch,
	changedTaskNotesAppSettings,
	completeTaskNotesAppSettingsChanges,
	newTaskNotesSettingsFrontmatter,
	APP_SETTINGS_FOLDER,
	LEGACY_APP_SETTINGS_FOLDER,
	resolveAppSettingsPath,
	readAppSettingsFrontmatter,
	resolveTaskNotesAppSettings,
	taskNotesAppSettingsFromLegacyBinding,
	TASKNOTES_SETTINGS_APP,
	TASKNOTES_SETTINGS_TYPE,
	writeAppSettingsDocument,
	type TaskNotesAppSettingsValues,
} from "@tasknotes/model/settings";
import { NEW_TYPES_FOLDER, NEW_CONTRACTS_FOLDER, MDBASE_README_PATH, MDBASE_README } from "./mdbase/folders";
import { APP_SETTINGS_RECORD_PATH, LEGACY_APP_SETTINGS_RECORD_PATH, isAppSettingsRecordPath, appSettingsSupportResources } from "./mdbase/appSettingsResources";

import TaskNotesPlugin from "../main";
import { FieldMapping } from "../types";
import { UserMappedField } from "../types/settings";
import { createTaskNotesLogger } from "../utils/tasknotesLogger";
import { publishUserNotice } from "../core/userNotices";
import { createI18nService } from "../i18n";
import {
	appSettingsFingerprint,
	appSettingsFromPluginSettings,
	applyAppSettingsToPluginSettings,
	applyCanonicalTaskTypeToSettings,
	buildTaskNotesModelConfig,
	hasIncompletePortableSettings,
	hasLegacyAppSettings,
	mergeCanonicalTaskTypeDocument,
	parseMdbaseTaskTypeDocument,
	portableSettingsFingerprint,
	validateCanonicalTaskType,
	withCurrentTaskNotesContract,
} from "./mdbaseCanonicalConfig";

const tasknotesLogger = createTaskNotesLogger({ tag: "Services/MdbaseSpecService" });

const DEFAULT_TYPES_FOLDER = uiData("_types", "Default vault-relative metadata folder, not UI prose");
const DEFAULT_CONTRACTS_FOLDER = "_contracts";
const MDBASE_V03_SPEC_VERSION = "0.3.0";
const TIMEZONE_OFFER_KEY = "tasknotes-mdbase-timezone-offer-resolved";

const writableMembershipKeys = effectiveMembershipKeys;

const MDBASE_MIGRATION_BACKUP_FOLDER = uiData(".tasknotes/migrations", "Vault-relative recovery folder, not UI prose");
const MDBASE_MIGRATION_PENDING_PATH = `${MDBASE_MIGRATION_BACKUP_FOLDER}/mdbase-v0.2-pending.json`;

/** Sort key for v0.2 backup folders: their timestamp, then the collision counter. */
function backupFolderOrder(folder: string): string {
	const match = /mdbase-v0\.2-(.+?)(?:-(\d+))?$/.exec(folder);
	return match ? `${match[1]}#${(match[2] ?? "1").padStart(6, "0")}` : folder;
}

type SupportedSpecFamily = "v0.2" | "v0.3";

type MdbaseYamlConfig = {
	spec_version?: unknown;
	settings?: Record<string, unknown> & {
		types_folder?: unknown;
		contracts_folder?: unknown;
	};
	"x-legacy-v0.2"?: unknown;
};

type TypeGenerationOptions = {
	legacyCompatibility?: boolean;
};

type ExistingCollection = {
	exists: boolean;
	config: MdbaseYamlConfig | null;
};

export type CollectionTimezoneOffer = {
	zone: string;
	use: () => Promise<void>;
	dismiss: () => void;
	reportError: (error: unknown) => void;
};

type CanonicalSupportResources = Pick<
	TaskNotesMdbaseResources,
	"contractDocument" | "taskSchemaDocument" | "bindingSchemaDocument"
> & {
	paths: Pick<
		TaskNotesMdbaseResources["paths"],
		"contract" | "type" | "taskSchema" | "bindingSchema"
	>;
};

type CanonicalTypeState = {
	path: string;
	content: string;
	type: Record<string, unknown>;
	/** The file implements an earlier tasknotes.task version and must be rewritten. */
	outdated?: boolean;
	/** The earlier binding, which still holds the settings rc.6 moved to the settings record. */
	legacyBinding?: Record<string, unknown>;
	/** The tasknotes.task version an outdated file implemented. */
	previousVersion?: string;
};

type LegacyTaskNotesTypeState = {
	path: string;
	content: string;
	typeName: string;
};

type FileSnapshot = {
	path: string;
	content: string | null;
};

type MigrationJournal = {
	backupFolder: string;
	snapshots: FileSnapshot[];
	intendedWrites: FileSnapshot[];
};

export type PendingV02MigrationBlockReason =
	| "concurrent-change"
	| "backup-mismatch"
	| "invalid-journal"
	| "error";

export interface PendingV02MigrationRecovery {
	pendingPath: string;
	backupFolder: string | null;
	blockedPaths: string[];
	reason: PendingV02MigrationBlockReason;
	canRestoreBackup: boolean;
	diagnostic: string;
}

export interface V02MigrationRecoveryResult {
	action: "keep-current" | "restore-backup";
	synced: boolean;
	backupFolder: string | null;
}

class MigrationRollbackBlockedError extends Error {
	constructor(readonly blockedPaths: string[]) {
		super(`Refusing to overwrite a concurrent change to ${blockedPaths.join(", ")}`);
		this.name = "MigrationRollbackBlockedError";
	}
}

type ConflictChoice = "type" | "settings";

class MdbaseConfigurationConflictModal extends Modal {
	private settled = false;

	constructor(
		app: TaskNotesPlugin["app"],
		private readonly typePath: string,
		private readonly invalidType: boolean,
		private readonly resolveChoice: (choice: ConflictChoice) => void,
		private readonly settingsRecord = false
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(uiText(msg({ message: "Configuration conflict", context: "integration.Configurationconflict" })));
		this.contentEl.createEl("p", {
			text: this.invalidType
				? uiText(msg({ message: "{typePath} is not a valid TaskNotes contract. TaskNotes kept its last-known-good settings.", context: "integration.isnotavalidTaskNotescontractTaskNoteskeptitslast" }), { typePath: this.typePath })
				: uiText(msg({ message: "{typePath} and TaskNotes settings both changed since they were last synchronized.", context: "integration.andTaskNotessettingsbothchangedsincetheywerelastsynchronized" }), { typePath: this.typePath }),
		});
		this.contentEl.createEl("p", {
			text: this.invalidType
				? uiText(msg({ message: "Keep the file unchanged so you can repair it manually, or replace its managed TaskNotes fields with the current settings.", context: "integration.Keepthefileunchangedsoyoucanrepairitmanually" }))
				: this.settingsRecord
					? uiText(msg({ message: "Choose which version should become canonical. Using TaskNotes settings writes only the settings you changed; other fields in the file are kept.", context: "integration.ChoosewhichversionshouldbecomecanonicalUsingTaskNotessettingswrites" }))
					: uiText(msg({ message: "Choose which version should become canonical. Unknown mdbase extensions will be preserved.", context: "integration.ChoosewhichversionshouldbecomecanonicalUnknownmdbaseextensionswill" })),
		});

		const actions = this.contentEl.createDiv({ cls: "modal-button-container" });
		const useTypeButton = actions.createEl("button", {
			text: this.invalidType
				? uiText(msg({ message: "Keep file unchanged", context: "integration.Keepfileunchanged" }))
				: this.settingsRecord
					? uiText(msg({ message: "Use settings file", context: "integration.Usesettingsfile" }))
					: uiText(msg({ message: "Use mdbase type", context: "integration.Usemdbasetype" })),
		});
		useTypeButton.addEventListener("click", () => this.finish("type"));

		const useSettingsButton = actions.createEl("button", {
			text: this.invalidType ? uiText(msg({ message: "Repair from TaskNotes", context: "integration.RepairfromTaskNotes" })) : uiText(msg({ message: "Use TaskNotes settings", context: "integration.UseTaskNotessettings" })),
		});
		useSettingsButton.addClass("mod-cta");
		useSettingsButton.addEventListener("click", () => this.finish("settings"));
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) {
			this.settled = true;
			this.resolveChoice("type");
		}
	}

	private finish(choice: ConflictChoice): void {
		if (this.settled) return;
		this.settled = true;
		this.resolveChoice(choice);
		this.close();
	}
}

/**
 * Service that owns the mdbase collection binding and canonical TaskNotes type
 * (mdbase.yaml at the vault root and a TaskNotes contract in the configured
 * types folder).
 *
 * New collections use v0.3. TaskNotes-generated v0.2 collections are upgraded
 * automatically when ownership is unambiguous; other v0.2 collections remain
 * untouched. V0.3 types are loaded into the effective portable settings and
 * receive write-through settings updates. Files are NOT deleted when the
 * feature is disabled.
 */
export class MdbaseSpecService {
	private plugin: TaskNotesPlugin;
	private canonicalTypePath: string | null = null;
	private canonicalTypesFolder: string | null = null;
	private canonicalContractsFolder: string | null = null;
	private canonicalResourcePaths = new Set<string>();
	private lastKnownTypeContent: string | null = null;
	private lastAppliedSettingsFingerprint: string | null = null;
	/** The TaskNotes settings record as last read or written (null: not yet seen). */
	private lastKnownRecordContent: string | null = null;
	/** The record as read at the start of the current synchronization. */
	private currentRecordContent: string | null = null;
	private currentRecordPath = APP_SETTINGS_RECORD_PATH;
	/** App settings as last applied from, or written to, the record. */
	private lastAppliedAppFingerprint: string | null = null;
	private lastAppliedAppValues: TaskNotesAppSettingsValues | null = null;
	/** Set when a synchronization applied app settings read from the record. */
	private appSettingsAppliedFromRecord = false;
	private lastRecordNotice: string | null = null;
	private lastCompetingRecordsNotice: string | null = null;
	/** Settings moved out of an earlier type, or seeding a new collection, for the next sync to write. */
	private recordFieldsToMove: Partial<TaskNotesAppSettingsValues> | null = null;
	private canonicalReadBlocked = false;
	private watcherRegistered = false;
	private timezoneOffered = false;
	private canonicalWritePromise: Promise<boolean> = Promise.resolve(true);
	private reconcileRequested = false;
	private reconcilePromise: Promise<void> | null = null;
	private writeInProgress = false;
	private pendingUserNotices: string[] = [];
	private readonly metadataQueue = new MetadataQueue();
	private readonly metadataIO: SafeMetadata;
	private readonly metadataTransaction: MetadataTransaction;
	private lastBlockedNotice: string | null = null;
	private deferredMetadataNotices: string[] | null = null;
	private pendingV02MigrationRecovery: PendingV02MigrationRecovery | null = null;
	private lastPendingV02RecoveryNoticeKey: string | null = null;

	constructor(
		plugin: TaskNotesPlugin,
		private readonly offerTimezone?: (offer: CollectionTimezoneOffer) => () => void
	) {
		this.plugin = plugin;
		this.metadataIO = new SafeMetadata(plugin.app.vault.adapter, (path) => this.ensureFolderPath(path));
		this.metadataTransaction = new MetadataTransaction(
			this.metadataIO,
			(path) => this.ensureFolderPath(path),
			async (path) => {
				if (await plugin.app.vault.adapter.exists(path)) await plugin.app.vault.adapter.remove(path);
			}
		);
	}

	/**
	 * Load an enabled v0.3 TaskNotes type before runtime services capture their
	 * settings, upgrading clearly TaskNotes-owned v0.2 metadata first.
	 */
	async initialize(): Promise<void> {
		if (!this.plugin.settings.enableMdbaseSpec) {
			return;
		}

		try {
			await this.metadataIO.recoverSwaps();
			await this.metadataTransaction.recover();
			const recovered = await this.recoverInterruptedV02Migration();
			if (!recovered) {
				this.publishPendingV02MigrationNotice();
				return;
			}
			const existingCollection = await this.readExistingCollection();
			const specFamily = getSpecFamily(existingCollection.config?.spec_version);
			if (!existingCollection.exists) {
				await this.syncSettingsToCanonicalType(existingCollection);
			} else if (specFamily === "v0.3") {
				await this.syncSettingsToCanonicalType(existingCollection);
			} else if (specFamily === "v0.2") {
				await this.migrateGeneratedV02Collection(existingCollection);
			} else if (!specFamily) {
				this.reportInvalidCanonicalType(
					uiText(msg({ message: "mdbase.yaml has an unreadable or unsupported spec version.", context: "integration.mdbaseyamlhasanunreadableorunsupportedspecversion" }))
				);
			}
		} catch (error) {
			tasknotesLogger.error("[TaskNotes][mdbase] Failed to initialize canonical settings.", {
				category: "configuration",
				operation: "canonical-settings-initialize",
				error,
			});
			this.publishNotice(
				this.safetyNotice(String(error))
			);
		} finally {
			this.registerCanonicalWatchers();
		}
	}

	getPendingV02MigrationRecovery(): PendingV02MigrationRecovery | null {
		if (!this.pendingV02MigrationRecovery) return null;
		return {
			...this.pendingV02MigrationRecovery,
			blockedPaths: [...this.pendingV02MigrationRecovery.blockedPaths],
		};
	}

	/**
	 * Explicit user-confirmed recovery: remove only the pending v0.2 migration
	 * record while keeping current vault files and backup folders intact, then
	 * resume canonical metadata sync if mdbase.yaml is valid v0.3.
	 */
	async keepCurrentFilesAndResumeV02Migration(): Promise<V02MigrationRecoveryResult> {
		return this.metadataQueue.run(async () => {
			const backupFolder =
				this.pendingV02MigrationRecovery?.backupFolder ??
				(await this.readSafePendingBackupFolder());
			await this.removeMigrationJournal();
			this.clearPendingV02MigrationRecovery();
			this.clearCanonicalState();

			if (!this.plugin.settings.enableMdbaseSpec) {
				return { action: "keep-current", synced: false, backupFolder };
			}

			const existingCollection = await this.readExistingCollection();
			const specFamily = getSpecFamily(existingCollection.config?.spec_version);
			if (existingCollection.exists && specFamily === "v0.3") {
				await this.syncSettingsToCanonicalTypeQueued(existingCollection);
				if (this.canonicalTypePath && !this.canonicalReadBlocked) {
					await this.plugin.saveSettingsDataOnly?.();
					await this.plugin.settingsLifecycleService?.onCanonicalSettingsChanged?.();
					return { action: "keep-current", synced: true, backupFolder };
				}
				return { action: "keep-current", synced: false, backupFolder };
			}

			if (existingCollection.exists && !specFamily) {
				this.reportInvalidCanonicalType(
					uiText(msg({ message: "mdbase.yaml has an unreadable or unsupported spec version.", context: "integration.mdbaseyamlhasanunreadableorunsupportedspecversion" }))
				);
			}

			return { action: "keep-current", synced: false, backupFolder };
		});
	}

	/**
	 * Explicit user-confirmed recovery: restore the verified v0.2 metadata
	 * snapshots from the pending journal, keep the backup folder intact, and
	 * remove the pending migration record.
	 */
	async restoreV02MigrationBackup(): Promise<V02MigrationRecoveryResult> {
		return this.metadataQueue.run(async () => {
			const adapter = this.plugin.app.vault.adapter;
			if (!(await adapter.exists(MDBASE_MIGRATION_PENDING_PATH))) {
				const backupFolder = this.pendingV02MigrationRecovery?.backupFolder ?? null;
				this.clearPendingV02MigrationRecovery();
				return { action: "restore-backup", synced: false, backupFolder };
			}

			const verified = await this.readAndVerifyPendingV02Journal();
			if ("error" in verified) {
				this.setPendingV02MigrationRecovery(verified.error);
				throw new Error(verified.error.diagnostic);
			}

			const { journal } = verified;
			const previousWriteState = this.writeInProgress;
			this.writeInProgress = true;
			try {
				await this.restoreSnapshotsForced(journal);
				await this.removeMigrationJournal();
				this.clearPendingV02MigrationRecovery();
				this.clearCanonicalState();
			} finally {
				this.writeInProgress = previousWriteState;
			}
			return { action: "restore-backup", synced: false, backupFolder: journal.backupFolder };
		});
	}

	/**
	 * Upgrade metadata generated and owned by TaskNotes from mdbase v0.2 to
	 * canonical v0.3. Task records are never read or written by this migration.
	 * Ambiguous collections are left unchanged.
	 */
	private async migrateGeneratedV02Collection(
		existingCollection: ExistingCollection
	): Promise<boolean> {
		return this.metadataQueue.run(async () => {
			const recovered = await this.recoverInterruptedV02Migration();
			if (!recovered) {
				this.publishPendingV02MigrationNotice();
				return false;
			}
			await this.metadataIO.assertPhysical(this.resolveTypesFolder(existingCollection));
			const migrated = await this.migrateGeneratedV02CollectionSnapshot(existingCollection);
			if (migrated) this.offerCollectionTimezone(await this.readExistingCollection());
			return migrated;
		});
	}

	private async migrateGeneratedV02CollectionSnapshot(
		existingCollection: ExistingCollection
	): Promise<boolean> {
		// Register the folder before scanning so delayed Sync type arrivals retry.
		this.canonicalTypesFolder = this.resolveTypesFolder(existingCollection);
		const legacyType = await this.readGeneratedV02TaskType(
			existingCollection,
			getSpecFamily(existingCollection.config?.spec_version) !== "v0.3"
		);
		if (!legacyType) {
			this.publishNotice(migrationRecognitionNotice(this.plugin, "review", {
				path: `${this.canonicalTypesFolder}/task.md`,
			}));
			return false;
		}

		const typesFolder = this.resolveTypesFolder(existingCollection);
		const contractsFolder = this.resolveContractsFolder(existingCollection);
		const resources = this.buildCanonicalMdbaseResources(
			typesFolder,
			true,
			legacyType.typeName,
			contractsFolder
		);
		const support = new Map([[resources.paths.contract, resources.contractDocument]]);
		const schemaRefreshes = await this.legacySchemaRefreshes(resources);
		for (const [path, intended] of support) {
			if (await this.plugin.app.vault.adapter.exists(path) &&
				await this.plugin.app.vault.adapter.read(path) !== intended &&
				!isKnownLegacySupport(await this.plugin.app.vault.adapter.read(path))) {
				this.publishNotice(migrationRecognitionNotice(this.plugin, "support", { path }));
				return false;
			}
		}
		const sourceConfig = await this.plugin.app.vault.adapter.read("mdbase.yaml");
		const migratedConfig = this.buildMigratedV03Config(
			existingCollection.config ?? {},
			resources,
			legacyType.path
		);
		await this.selectAppSettingsRecordPath();
		const settingsResources = this.appSettingsResources(resources);
		const managedPaths = [
			resources.paths.contract,
			...schemaRefreshes.map(({ path }) => path),
			legacyType.path,
			...settingsResources.map(({ path }) => path),
			this.currentRecordPath,
			"mdbase.yaml",
		];
		const snapshots = await this.snapshotFiles(managedPaths);
		const sharedPaths = new Set([...settingsResources.map(({ path }) => path), this.currentRecordPath]);
		if (
			snapshots.find(({ path }) => path === "mdbase.yaml")?.content !== sourceConfig ||
			snapshots.find(({ path }) => path === legacyType.path)?.content !== legacyType.content ||
			snapshots.some(
				({ path, content }) =>
					path !== "mdbase.yaml" && path !== legacyType.path && !sharedPaths.has(path) &&
					content !== null && content !== support.get(path) && !isKnownLegacySupport(content)
			)
		) {
			this.publishNotice(
				uiText(msg({ message: "TaskNotes left the mdbase v0.2 collection unchanged because its metadata changed while the upgrade was being prepared.", context: "integration.TaskNotesleftthemdbasevcollectionunchangedbecauseitsmetadata" }))
			);
			return false;
		}
		// The v4 settings (data.json) become the settings record in the same
		// journalled step. A record another device already wrote keeps its fields.
		const recordSnapshot = snapshots.find(({ path }) => path === this.currentRecordPath)?.content ?? null;
		const recordContent = this.migratedRecordContent(recordSnapshot, YAML.parse(migratedConfig) as MdbaseYamlConfig);
		const intendedWrites: FileSnapshot[] = [
			...schemaRefreshes.map(({ path, content }) => ({ path, content })),
			{ path: legacyType.path, content: resources.typeDocument },
			{ path: resources.paths.contract, content: resources.contractDocument },
			...settingsResources
				.filter(({ path }) => snapshots.find((snapshot) => snapshot.path === path)?.content === null)
				.map(({ path, content }) => ({ path, content })),
			...(recordContent !== null && recordContent !== recordSnapshot
				? [{ path: this.currentRecordPath, content: recordContent }]
				: []),
			{ path: "mdbase.yaml", content: migratedConfig },
		];
		const backupFolder = await this.writeV02MigrationBackup(sourceConfig, legacyType, snapshots);
		const journal: MigrationJournal = { backupFolder, snapshots, intendedWrites };
		this.writeInProgress = true;
		try {
			await this.writeMigrationJournal(journal);
			await this.assertSnapshotsUnchanged(snapshots);
			const progress = snapshots.map((snapshot) => ({ ...snapshot }));
			for (const intendedWrite of intendedWrites) {
				await this.assertSnapshotsUnchanged(progress);
				const snapshot = snapshots.find(({ path }) => path === intendedWrite.path);
				if (!snapshot || intendedWrite.content === null) {
					throw new Error(`Invalid migration write plan for ${intendedWrite.path}`);
				}
				await this.writeFileIfUnchanged(snapshot, intendedWrite.content);
				const progressEntry = progress.find((entry) => entry.path === intendedWrite.path);
				if (!progressEntry) throw new Error(`Missing migration progress: ${intendedWrite.path}`);
				progressEntry.content = intendedWrite.content;
				if (intendedWrite.path === resources.paths.contract) {
					this.canonicalResourcePaths.add(intendedWrite.path);
				}
			}
			await this.assertSnapshotsUnchanged(progress);
			const state = await this.verifyMigratedV03Collection(legacyType.path, resources);
			await this.removeMigrationJournal();
			await this.loadAppSettingsRecord();
			this.canonicalTypesFolder = typesFolder;
			this.canonicalContractsFolder = this.resolveContractsFolder(existingCollection);
			this.applyCanonicalState(state);
			this.publishNotice(
				uiText(msg({ message: "TaskNotes updated its mdbase metadata to v0.3. Task files were not changed. The previous metadata is backed up in {backupFolder}.", context: "integration.TaskNotesupdateditsmdbasemetadatatovTaskfileswere" }), { backupFolder: backupFolder })
			);
			tasknotesLogger.debug("[TaskNotes][mdbase] Migrated generated v0.2 metadata.", {
				category: "configuration",
				operation: "migrate-generated-v02",
				details: { typePath: legacyType.path, backupFolder },
			});
			return true;
		} catch (error) {
			let rollbackError: unknown = null;
			try {
				await this.restoreSnapshotsIfUnchanged(journal);
				await this.removeMigrationJournal();
			} catch (restoreError) {
				rollbackError = restoreError;
			}
			this.clearCanonicalState();
			tasknotesLogger.error("[TaskNotes][mdbase] Rolled back v0.2 metadata migration.", {
				category: "configuration",
				operation: "migrate-generated-v02-rollback",
				error,
				details: { backupFolder, rollbackError },
			});
			if (rollbackError) {
				if (rollbackError instanceof MigrationRollbackBlockedError) {
					this.setPendingV02MigrationRecovery({
						pendingPath: MDBASE_MIGRATION_PENDING_PATH,
						backupFolder,
						blockedPaths: rollbackError.blockedPaths,
						reason: "concurrent-change",
						canRestoreBackup: true,
						diagnostic: rollbackError.message,
					});
				} else {
					this.setPendingV02MigrationRecovery({
						pendingPath: MDBASE_MIGRATION_PENDING_PATH,
						backupFolder,
						blockedPaths: [],
						reason: "error",
						canRestoreBackup: false,
						diagnostic: formatDiagnostic(rollbackError),
					});
				}
				this.publishPendingV02MigrationNotice();
			} else {
				this.clearPendingV02MigrationRecovery();
				this.publishNotice(
					uiText(msg({ message: "TaskNotes could not update the mdbase metadata and restored the v0.2 files. A backup is available in {backupFolder}.", context: "integration.TaskNotescouldnotupdatethemdbasemetadataandrestoredthe" }), { backupFolder: backupFolder })
				);
			}
			return false;
		} finally {
			this.writeInProgress = false;
		}
	}

	/** The settings record a v4 migration writes: new, or the existing one with absent fields added. */
	private migratedRecordContent(existing: string | null, config: MdbaseYamlConfig): string | null {
		const local = appSettingsFromPluginSettings(this.plugin.settings);
		if (existing === null) {
			return writeAppSettingsDocument(null, {}, {
				frontmatter: newTaskNotesSettingsFrontmatter(completeTaskNotesAppSettingsChanges(local)),
				type: TASKNOTES_SETTINGS_TYPE,
				typeKey: this.recordTypeKey({ exists: true, config }),
			});
		}
		const frontmatter = this.parseRecord(existing);
		if (!frontmatter || resolveTaskNotesAppSettings(frontmatter).readOnly) return existing;
		const patch = absentTaskNotesSettingsPatch(frontmatter, local);
		return Object.keys(patch).length > 0 ? writeAppSettingsDocument(existing, patch) : existing;
	}

	private async readGeneratedV02TaskType(
		existingCollection: ExistingCollection,
		exclusive = true
	): Promise<LegacyTaskNotesTypeState | null> {
		const typesFolder = this.resolveTypesFolder(existingCollection);
		const typePath = `${typesFolder}/task.md`;
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists(typePath))) return null;

		const otherMarkdownTypes = (await this.listMarkdownFilesRecursively(typesFolder)).filter(
			(path) => path !== typePath
		);
		// The canonical settings type, left by an earlier attempt or seeded by
		// TaskNotes App, does not make the legacy collection ambiguous.
		const settingsType = appSettingsSupportResources(DEFAULT_CONTRACTS_FOLDER, typesFolder).find((resource) => resource.seed);
		const unrelatedTypes = [];
		for (const path of otherMarkdownTypes) {
			if (path === settingsType?.path && (await adapter.read(path)) === settingsType.content) continue;
			unrelatedTypes.push(path);
		}
		if (exclusive && unrelatedTypes.length > 0) return null;

		const content = await adapter.read(typePath);
		const candidates = legacyRecognitionSettings(this.plugin.settings, this.plugin.savedSettingsSnapshot);
		if (!recognizeLegacyTaskType(content, candidates)) return null;
		// All shipped v4 writers name this type task; exact writer bytes can be invalid YAML.
		return { path: typePath, content, typeName: "task" };
	}

	private async listMarkdownFilesRecursively(folder: string): Promise<string[]> {
		const adapter = this.plugin.app.vault.adapter;
		const pending = [folder];
		const visited = new Set<string>();
		const files: string[] = [];
		while (pending.length > 0) {
			const current = pending.pop();
			if (!current || visited.has(current)) continue;
			visited.add(current);
			const listing = await adapter.list(current);
			files.push(...listing.files.filter((path) => path.endsWith(".md") && !isMacSidecar(path)));
			pending.push(...listing.folders);
		}
		return files;
	}

	private buildMigratedV03Config(
		source: MdbaseYamlConfig,
		resources: TaskNotesMdbaseResources,
		sourceTypePath: string
	): string {
		const generated = YAML.parse(resources.configDocument) as unknown;
		if (!isRecord(generated) || !isRecord(generated.settings)) {
			throw new Error("TaskNotes generated an invalid canonical mdbase configuration.");
		}
		const sourceSettings = isRecord(source.settings) ? source.settings : {};
		const generatedSettings = generated.settings;
		const typesFolder = resources.paths.type.split("/").slice(0, -1).join("/");
		const contractsFolder = resources.paths.contract.split("/").slice(0, -2).join("/");
		const exclude = uniqueStrings([
			...stringValues(generatedSettings.exclude),
			...stringValues(sourceSettings.exclude),
			typesFolder,
		]);
		const previousLegacy = isRecord(source["x-legacy-v0.2"])
			? source["x-legacy-v0.2"]
			: {};
		const previousTaskNotesMigration = isRecord(previousLegacy.tasknotes_metadata_migration)
			? previousLegacy.tasknotes_metadata_migration
			: {};
		const migrated: Record<string, unknown> = {
			...generated,
			...source,
			spec_version: MDBASE_V03_SPEC_VERSION,
			settings: {
				...generatedSettings,
				...sourceSettings,
				explicit_type_keys: writableMembershipKeys(sourceSettings.explicit_type_keys),
				types_folder: typesFolder,
				contracts_folder: contractsFolder,
				record_extensions:
					sourceSettings.record_extensions ?? generatedSettings.record_extensions,
				exclude,
			},
			"x-legacy-v0.2": {
				...previousLegacy,
				tasknotes_metadata_migration: {
					...previousTaskNotesMigration,
					source_spec_version: source.spec_version,
					source_type_path: sourceTypePath,
					coercion_compatible_schema: true,
				},
			},
		};

		return addAppCollectionConfig(YAML.stringify(migrated), this.plugin.settings);
	}

	private async snapshotFiles(paths: string[]): Promise<FileSnapshot[]> {
		const adapter = this.plugin.app.vault.adapter;
		const snapshots: FileSnapshot[] = [];
		for (const path of uniqueStrings(paths)) {
			await this.metadataIO.assertPhysical(path);
			snapshots.push({
				path,
				content: (await adapter.exists(path)) ? await adapter.read(path) : null,
			});
		}
		return snapshots;
	}

	private async assertSnapshotsUnchanged(snapshots: FileSnapshot[]): Promise<void> {
		const current = await this.snapshotFiles(snapshots.map(({ path }) => path));
		for (const snapshot of snapshots) {
			if (current.find(({ path }) => path === snapshot.path)?.content !== snapshot.content) {
				throw new Error(`The mdbase file changed during migration: ${snapshot.path}`);
			}
		}
	}

	private async restoreSnapshotsIfUnchanged(journal: MigrationJournal): Promise<void> {
		const intended = new Map(journal.intendedWrites.map(({ path, content }) => [path, content]));
		const current = await this.snapshotFiles(journal.snapshots.map(({ path }) => path));
		const blockedPaths: string[] = [];
		for (const snapshot of journal.snapshots) {
			const currentContent = current.find(({ path }) => path === snapshot.path)?.content ?? null;
			if (currentContent !== snapshot.content && currentContent !== intended.get(snapshot.path)) {
				blockedPaths.push(snapshot.path);
			}
		}
		if (blockedPaths.length > 0) {
			throw new MigrationRollbackBlockedError(blockedPaths);
		}
		for (const snapshot of [...journal.snapshots].reverse()) {
			const currentContent = current.find(({ path }) => path === snapshot.path)?.content ?? null;
			if (currentContent === snapshot.content) continue;
			if (snapshot.content === null) {
				// Created by this migration: remove it only while it still holds
				// exactly what the migration wrote (checked again just before removal).
				if (currentContent !== null) await this.metadataIO.removeIfUnchanged(snapshot.path, currentContent);
				continue;
			} else {
				await this.writeFileIfUnchanged(
					{ path: snapshot.path, content: currentContent },
					snapshot.content
				);
			}
		}
		await this.metadataIO.removeAbandonedStages(journal.snapshots.map(({ path }) => path));
	}

	private async restoreSnapshotsForced(journal: MigrationJournal): Promise<void> {
		const current = await this.snapshotFiles(journal.snapshots.map(({ path }) => path));
		for (const snapshot of [...journal.snapshots].reverse()) {
			const currentContent = current.find(({ path }) => path === snapshot.path)?.content ?? null;
			if (currentContent === snapshot.content) continue;
			if (snapshot.content === null) {
				if (currentContent !== null) {
					await this.metadataIO.removeIfUnchanged(snapshot.path, currentContent);
				}
				continue;
			}
			const parent = snapshot.path.split("/").slice(0, -1).join("/");
			if (parent) await this.ensureFolderPath(parent);
			await this.metadataIO.replace(
				{ path: snapshot.path, content: currentContent },
				snapshot.content
			);
		}
		await this.metadataIO.removeAbandonedStages(journal.snapshots.map(({ path }) => path));
	}

	private async writeMigrationJournal(journal: MigrationJournal): Promise<void> {
		await this.ensureFolderPath(MDBASE_MIGRATION_BACKUP_FOLDER);
		if (await this.plugin.app.vault.adapter.exists(MDBASE_MIGRATION_PENDING_PATH)) {
			throw new Error("An unresolved mdbase metadata migration is already pending.");
		}
		await this.metadataIO.replace(
			{ path: MDBASE_MIGRATION_PENDING_PATH, content: null },
			JSON.stringify(journal, null, 2) + "\n"
		);
	}

	private async removeMigrationJournal(): Promise<void> {
		if (await this.plugin.app.vault.adapter.exists(MDBASE_MIGRATION_PENDING_PATH)) {
			await this.plugin.app.vault.adapter.remove(MDBASE_MIGRATION_PENDING_PATH);
		}
	}

	private async readSafePendingBackupFolder(): Promise<string | null> {
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists(MDBASE_MIGRATION_PENDING_PATH))) return null;
		try {
			const parsed = JSON.parse(await adapter.read(MDBASE_MIGRATION_PENDING_PATH)) as unknown;
			return extractSafeBackupFolder(parsed);
		} catch {
			return null;
		}
	}

	private async readAndVerifyPendingV02Journal(): Promise<
		{ journal: MigrationJournal } | { error: PendingV02MigrationRecovery }
	> {
		const adapter = this.plugin.app.vault.adapter;
		let parsed: unknown = null;
		let journal: MigrationJournal;
		try {
			parsed = JSON.parse(await adapter.read(MDBASE_MIGRATION_PENDING_PATH)) as unknown;
			journal = parseMigrationJournal(parsed);
		} catch (error) {
			return {
				error: {
					pendingPath: MDBASE_MIGRATION_PENDING_PATH,
					backupFolder: extractSafeBackupFolder(parsed),
					blockedPaths: [],
					reason: "invalid-journal",
					canRestoreBackup: false,
					diagnostic: formatDiagnostic(error),
				},
			};
		}

		try {
			const configSnapshot = journal.snapshots.find(({ path }) => path === "mdbase.yaml");
			const typeSnapshot = journal.snapshots.find(({ path }) => path.endsWith("/task.md"));
			const configBackupPath = `${journal.backupFolder}/mdbase.yaml.bak`;
			const typeBackupPath = `${journal.backupFolder}/task.md.bak`;
			if (
				!configSnapshot?.content ||
				!typeSnapshot?.content ||
				!(await adapter.exists(configBackupPath)) ||
				!(await adapter.exists(typeBackupPath)) ||
				(await adapter.read(configBackupPath)) !== configSnapshot.content ||
				(await adapter.read(typeBackupPath)) !== typeSnapshot.content
			) {
				throw new Error("The migration recovery copies do not match the pending record.");
			}
			for (const snapshot of journal.snapshots) {
				if (
					snapshot.content === null ||
					snapshot.path === "mdbase.yaml" ||
					snapshot.path === typeSnapshot.path
				) {
					continue;
				}
				// Older journals only stored config/type; retain backward recovery support.
				const backupPath = `${journal.backupFolder}/${snapshot.path}.bak`;
				if ((await adapter.exists(backupPath)) && (await adapter.read(backupPath)) !== snapshot.content) {
					throw new Error(`Recovery backup mismatch: ${snapshot.path}`);
				}
			}
			return { journal };
		} catch (error) {
			return {
				error: {
					pendingPath: MDBASE_MIGRATION_PENDING_PATH,
					backupFolder: journal.backupFolder,
					blockedPaths: [],
					reason: "backup-mismatch",
					canRestoreBackup: false,
					diagnostic: formatDiagnostic(error),
				},
			};
		}
	}

	private async recoverInterruptedV02Migration(): Promise<boolean> {
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists(MDBASE_MIGRATION_PENDING_PATH))) {
			this.clearPendingV02MigrationRecovery();
			return true;
		}
		const verified = await this.readAndVerifyPendingV02Journal();
		if ("error" in verified) {
			tasknotesLogger.error("[TaskNotes][mdbase] Could not recover interrupted migration.", {
				category: "configuration",
				operation: "recover-v02-migration",
				error: new Error(verified.error.diagnostic),
				details: {
					backupFolder: verified.error.backupFolder,
					reason: verified.error.reason,
				},
			});
			this.setPendingV02MigrationRecovery(verified.error);
			return false;
		}

		const { journal } = verified;
		try {
			await this.restoreSnapshotsIfUnchanged(journal);
			await this.removeMigrationJournal();
			this.clearPendingV02MigrationRecovery();
			this.publishNotice(
				uiText(msg({ message: "TaskNotes restored an interrupted mdbase v0.2 metadata migration. Recovery copies remain in {backupFolder}.", context: "integration.TaskNotesrestoredaninterruptedmdbasevmetadatamigrationRecoverycopies" }), { backupFolder: journal.backupFolder })
			);
			return true;
		} catch (error) {
			tasknotesLogger.error("[TaskNotes][mdbase] Could not recover interrupted migration.", {
				category: "configuration",
				operation: "recover-v02-migration",
				error,
				details: { backupFolder: journal.backupFolder },
			});
			if (error instanceof MigrationRollbackBlockedError) {
				this.setPendingV02MigrationRecovery({
					pendingPath: MDBASE_MIGRATION_PENDING_PATH,
					backupFolder: journal.backupFolder,
					blockedPaths: error.blockedPaths,
					reason: "concurrent-change",
					canRestoreBackup: true,
					diagnostic: error.message,
				});
			} else {
				this.setPendingV02MigrationRecovery({
					pendingPath: MDBASE_MIGRATION_PENDING_PATH,
					backupFolder: journal.backupFolder,
					blockedPaths: [],
					reason: "error",
					canRestoreBackup: false,
					diagnostic: formatDiagnostic(error),
				});
			}
			return false;
		}
	}

	private setPendingV02MigrationRecovery(recovery: PendingV02MigrationRecovery): void {
		this.pendingV02MigrationRecovery = recovery;
	}

	private clearPendingV02MigrationRecovery(): void {
		this.pendingV02MigrationRecovery = null;
		this.lastPendingV02RecoveryNoticeKey = null;
	}

	private publishPendingV02MigrationNotice(): void {
		const recovery = this.pendingV02MigrationRecovery;
		if (!recovery) return;
		const key = `${recovery.reason}|${recovery.backupFolder ?? ""}|${recovery.blockedPaths.join(",")}`;
		if (this.lastPendingV02RecoveryNoticeKey === key) return;
		this.lastPendingV02RecoveryNoticeKey = key;
		const i18n = this.plugin.i18n ?? createI18nService();
		const message =
			recovery.blockedPaths.length > 0
				? i18n.translate(
						msg({
							message:
								"TaskNotes paused mdbase metadata updates because {files} changed during an interrupted upgrade. Task files were not changed. Open Settings → TaskNotes → TaskNotes App to resume or restore the backup.",
							context: "mdbaseSafety.v02RecoveryBlockedFiles",
						}),
						{ files: recovery.blockedPaths.join(", ") }
					)
				: i18n.translate(
						msg({
							message:
								"TaskNotes paused mdbase metadata updates because an earlier upgrade did not finish cleanly. Task files were not changed. Open Settings → TaskNotes → TaskNotes App to review and resume.",
							context: "mdbaseSafety.v02RecoveryBlocked",
						})
					);
		this.publishNotice(message);
	}

	private async writeV02MigrationBackup(
		configContent: string,
		legacyType: LegacyTaskNotesTypeState,
		snapshots: FileSnapshot[]
	): Promise<string> {
		// Backup file (relative to the folder) -> content, and source path -> backup file.
		const contents = new Map<string, string>([
			["mdbase.yaml.bak", configContent],
			["task.md.bak", legacyType.content],
		]);
		const files: Record<string, string> = { "mdbase.yaml": "mdbase.yaml.bak", [legacyType.path]: "task.md.bak" };
		for (const snapshot of snapshots) {
			if (snapshot.content === null || snapshot.path === "mdbase.yaml") continue;
			contents.set(`${snapshot.path}.bak`, snapshot.content);
			if (snapshot.path !== legacyType.path) files[snapshot.path] = `${snapshot.path}.bak`;
		}

		// A device still on 4.x rewrites the v0.2 type each time it starts, so the same
		// metadata can be migrated again and again. Reuse an identical latest backup.
		const latest = await this.latestV02MigrationBackup();
		if (latest && await this.backupMatches(latest, files, contents)) return latest;

		const suffix = new Date().toISOString().replace(/[:.]/g, "-");
		const baseFolder = `${MDBASE_MIGRATION_BACKUP_FOLDER}/mdbase-v0.2-${suffix}`;
		let folder = baseFolder;
		let attempt = 2;
		while (await this.plugin.app.vault.adapter.exists(folder)) {
			folder = `${baseFolder}-${attempt}`;
			attempt += 1;
		}
		await this.ensureFolderPath(folder);
		for (const [relative, content] of contents) {
			const path = `${folder}/${relative}`;
			await this.ensureFolderPath(path.split("/").slice(0, -1).join("/"));
			await this.metadataIO.replace({ path, content: null }, content);
		}
		await this.metadataIO.replace(
			{ path: `${folder}/manifest.json`, content: null },
			JSON.stringify({ created_at: new Date().toISOString(), source_spec_version: "0.2", files }, null, 2) + "\n"
		);
		return folder;
	}

	private async latestV02MigrationBackup(): Promise<string | null> {
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists(MDBASE_MIGRATION_BACKUP_FOLDER))) return null;
		const prefix = `${MDBASE_MIGRATION_BACKUP_FOLDER}/mdbase-v0.2-`;
		const folders = (await adapter.list(MDBASE_MIGRATION_BACKUP_FOLDER)).folders
			.filter((folder) => folder.startsWith(prefix))
			.sort((a, b) => backupFolderOrder(a).localeCompare(backupFolderOrder(b)));
		return folders[folders.length - 1] ?? null;
	}

	/** Whether a backup folder holds exactly these files with this content. */
	private async backupMatches(
		folder: string,
		files: Record<string, string>,
		contents: Map<string, string>
	): Promise<boolean> {
		const adapter = this.plugin.app.vault.adapter;
		try {
			const manifest = JSON.parse(await adapter.read(`${folder}/manifest.json`)) as unknown;
			if (!isRecord(manifest) || !isRecord(manifest.files)) return false;
			const saved = Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b));
			const wanted = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
			if (JSON.stringify(saved) !== JSON.stringify(wanted)) return false;
			for (const [relative, content] of contents) {
				const path = `${folder}/${relative}`;
				if (!(await adapter.exists(path)) || (await adapter.read(path)) !== content) return false;
			}
			return true;
		} catch {
			return false;
		}
	}

	private async verifyMigratedV03Collection(
		typePath: string,
		resources: TaskNotesMdbaseResources
	): Promise<CanonicalTypeState> {
		const adapter = this.plugin.app.vault.adapter;
		const config = YAML.parse(await adapter.read("mdbase.yaml")) as unknown;
		if (!isRecord(config) || getSpecFamily(config.spec_version) !== "v0.3") {
			throw new Error("The migrated mdbase.yaml did not load as v0.3.");
		}
		const content = await adapter.read(typePath);
		const parsed = parseMdbaseTaskTypeDocument(content);
		const validation = validateCanonicalTaskType(parsed.type);
		if (!hasTaskNotesImplementation(parsed.type) || !validation.valid) {
			throw new Error(
				`The generated TaskNotes v0.3 type failed validation${
					validation.valid ? "." : `: ${validation.issues.join("; ")}`
				}`
			);
		}
		const contract = parseMdbaseTaskTypeDocument(
			await adapter.read(resources.paths.contract)
		).type;
		if (contract.kind !== "mdbase.contract" || contract.id !== "tasknotes.task") {
			throw new Error("The generated TaskNotes data contract failed read-back validation.");
		}
		return { path: typePath, content, type: parsed.type };
	}

	/**
	 * Called when settings change. In canonical v0.3 collections, portable
	 * settings are written through to the type after checking for concurrent
	 * edits. Legacy v0.2 collections retain their existing generated writer.
	 */
	async onSettingsChanged(): Promise<void> {
		if (!this.plugin.settings.enableMdbaseSpec) {
			this.clearCanonicalState();
			return;
		}

		this.registerCanonicalWatchers();
		const existingCollection = await this.readExistingCollection();
		const specFamily = getSpecFamily(existingCollection.config?.spec_version);
		if (existingCollection.exists && specFamily === "v0.2") {
			await this.migrateGeneratedV02Collection(existingCollection);
			return;
		}
		if (existingCollection.exists && !specFamily) {
			this.reportInvalidCanonicalType(
				uiText(msg({ message: "mdbase.yaml has an unreadable or unsupported spec version.", context: "integration.mdbaseyamlhasanunreadableorunsupportedspecversion" }))
			);
			return;
		}

		await this.syncSettingsToCanonicalType(existingCollection);
	}

	async reloadCanonicalSettingsFromDisk(): Promise<void> {
		if (!this.plugin.settings.enableMdbaseSpec) return;
		const collection = await this.readExistingCollection();
		if (getSpecFamily(collection.config?.spec_version) !== "v0.3") return;
		await this.loadAppSettingsRecord();
		const state = await this.readCanonicalType(collection);
		if (state) {
			this.applyCanonicalState(state);
		}
	}

	flushPendingNotices(): void {
		for (const message of this.pendingUserNotices.splice(0)) {
			publishUserNotice(this.plugin.emitter, message);
		}
	}

	/**
	 * Generate both mdbase.yaml and the task type definition.
	 */
	async generate(): Promise<void> {
		try {
			const existingCollection = await this.readExistingCollection();
			const existingSpecFamily = getSpecFamily(existingCollection.config?.spec_version);

			if (existingCollection.exists && !existingSpecFamily) {
				tasknotesLogger.warn(
					"[TaskNotes][mdbase-spec] Refusing to overwrite the generated type for an unreadable or unsupported mdbase.yaml.",
					{
						category: "configuration",
						operation: "unsupported-mdbase-version",
						details: { specVersion: existingCollection.config?.spec_version },
					}
				);
				return;
			}

			if (existingSpecFamily === "v0.2") {
				await this.migrateGeneratedV02Collection(existingCollection);
				return;
			}
			await this.syncSettingsToCanonicalType(existingCollection);

		} catch (error) {
			tasknotesLogger.error("[TaskNotes][mdbase-spec] Failed to generate files:", {
				category: "configuration",
				operation: "generate-files",
				error: error,
			});
		}
	}

	private async reconcileMembershipKeys(): Promise<void> {
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists("mdbase.yaml"))) return;
		const before = await adapter.read("mdbase.yaml");
		const after = addAppCollectionConfig(before, this.plugin.settings);
		if (after !== before) await this.writeFileIfUnchanged({ path: "mdbase.yaml", content: before }, after);
	}

	private async syncSettingsToCanonicalType(
		existingCollection: ExistingCollection
	): Promise<void> {
		return this.metadataQueue.run(async () => {
			await this.syncSettingsToCanonicalTypeQueued(existingCollection);
		});
	}

	private async syncSettingsToCanonicalTypeQueued(
		existingCollection: ExistingCollection
	): Promise<void> {
		if (await this.plugin.app.vault.adapter.exists(MDBASE_MIGRATION_PENDING_PATH)) {
			const recovered = await this.recoverInterruptedV02Migration();
			if (!recovered) {
				this.publishPendingV02MigrationNotice();
				return;
			}
		}
		await this.metadataIO.assertPhysical(this.resolveTypesFolder(existingCollection));
		if (existingCollection.exists && await this.readGeneratedV02TaskType(existingCollection, false)) {
			// Already inside the shared queue: avoid a nested queue/transaction.
			const migrated = await this.migrateGeneratedV02CollectionSnapshot(existingCollection);
			if (migrated) this.offerCollectionTimezone(await this.readExistingCollection());
			return;
		}
		const previous = this.writeInProgress;
		this.writeInProgress = true;
		this.deferredMetadataNotices = [];
		try {
			await this.metadataTransaction.run(async () => {
				if (existingCollection.exists) {
					const content = await this.metadataIO.read("mdbase.yaml");
					if (content === null) throw new Error("mdbase.yaml disappeared while preparing the update.");
					this.metadataTransaction.stage({ path: "mdbase.yaml", content }, content);
				}
				await this.loadAppSettingsRecord();
				await this.syncSettingsToCanonicalTypeSnapshot(existingCollection);
				await this.syncAppSettingsRecordSnapshot(existingCollection);
			});
			const notices = this.deferredMetadataNotices;
			this.deferredMetadataNotices = null;
			for (const notice of notices) this.publishNotice(notice);
		} catch (error) {
			this.clearCanonicalState();
			throw error;
		} finally {
			this.deferredMetadataNotices = null;
			this.writeInProgress = previous;
		}
		this.offerCollectionTimezone(existingCollection);
	}

	private async syncSettingsToCanonicalTypeSnapshot(
		existingCollection: ExistingCollection
	): Promise<void> {
		const typesFolder = this.resolveTypesFolder(existingCollection);
		const contractsFolder = this.resolveContractsFolder(existingCollection);
		const legacyCompatibility = isRecord(existingCollection.config?.["x-legacy-v0.2"]);
		this.canonicalTypesFolder = typesFolder;
		this.canonicalContractsFolder = this.resolveContractsFolder(existingCollection);
		if (!existingCollection.exists && !this.canonicalTypePath &&
			!await this.readCanonicalType(existingCollection, false)) {
			const adapter = this.plugin.app.vault.adapter;
			// Sync can deliver old metadata before its config. Do not create a second collection.
			for (const folder of new Set([typesFolder, contractsFolder, DEFAULT_TYPES_FOLDER, DEFAULT_CONTRACTS_FOLDER])) {
				if (await adapter.exists(folder) && (await this.listMarkdownFilesRecursively(folder)).length > 0) {
					this.publishNotice(migrationRecognitionNotice(this.plugin, "waiting", { path: folder }));
					return;
				}
			}
		}
		// Both passes read the vault again. Reuse validation only for identical bytes.
		const validatedTypes = new Map<string, CanonicalTypeState>();
		if (!(await this.setAsideSupersededBetaTypes(typesFolder, existingCollection, validatedTypes))) return;

		let state = await this.readCanonicalType(existingCollection, true, validatedTypes);
		if (this.canonicalReadBlocked) return;
		const legacyPath = `${typesFolder}/task.md`;
		if (await this.plugin.app.vault.adapter.exists(legacyPath)) {
			const content = await this.plugin.app.vault.adapter.read(legacyPath);
			if (hasLegacyFieldsSchema(content)) {
				this.publishNotice(migrationRecognitionNotice(this.plugin, "review", { path: legacyPath }));
				return;
			}
		}
		if (state) {
			const savedExclusions = (state.type["x-tasknotes-generator"] as Record<string, unknown> | undefined)?.excluded_folders;
			if (this.lastKnownTypeContent === null && Array.isArray(savedExclusions)) this.plugin.settings.excludedFolders = savedExclusions.join(", ");
			const corrected = removeStaleRequiredFields(
				removeGeneratedAnyLinkTargets(state.content, state.type),
				state.type
			);
			const adjusted = this.lastKnownTypeContent === null
				? applyTaskExclusions(corrected, this.plugin.settings.excludedFolders || "")
				: corrected;
			if (adjusted !== state.content) {
				await this.writeFileIfUnchanged({ path: state.path, content: state.content }, adjusted);
				state = { ...state, content: adjusted, type: withCurrentTaskNotesContract(parseMdbaseTaskTypeDocument(adjusted).type).type };
			}
			await this.reconcileMembershipKeys();
			await this.writeCanonicalSupportResources(
				this.buildCanonicalSupportResources(typesFolder, contractsFolder)
			);
		}
		const rememberedPath =
			this.canonicalTypePath?.startsWith(`${typesFolder}/`) === true
				? this.canonicalTypePath
				: null;
		const defaultPath = `${typesFolder}/task.md`;
		const defaultPathOccupied =
			!state && !rememberedPath && (await this.plugin.app.vault.adapter.exists(defaultPath));
		const typePath =
			state?.path ??
			rememberedPath ??
			(defaultPathOccupied ? `${typesFolder}/tasknotes-task.md` : defaultPath);
		const localFingerprint = portableSettingsFingerprint(this.plugin.settings);
		let comparedContent = state?.content ?? null;

		if (state?.outdated) {
			// Read the earlier type into settings, then rewrite it in place at the
			// current contract version. Settings it does not model are kept by the merge.
			this.applyCanonicalState(state);
			const moved = taskNotesAppSettingsFromLegacyBinding(state.legacyBinding);
			if (Object.keys(moved).length > 0) this.recordFieldsToMove = moved;
			const resources = this.buildCanonicalMdbaseResources(
				typesFolder,
				legacyCompatibility,
				typeof state.type.name === "string" ? state.type.name : "task",
				contractsFolder
			);
			const upgraded = upgradeCanonicalDocument(state.content, TASKNOTES_CONTRACT_VERSION, state.legacyBinding ? resources : undefined);
			await this.writeFileIfUnchanged({ path: state.path, content: state.content }, upgraded);
			this.applyCanonicalState({ path: state.path, content: upgraded, type: parseMdbaseTaskTypeDocument(upgraded).type }, false);
			if (upgraded !== state.content) {
				this.publishNotice(
					hasLegacyAppSettings(state.legacyBinding)
						? uiText(msg({ message: "TaskNotes updated {path} to tasknotes.task {tasknotesContractVersion} and moved its app settings to {appSettingsRecordPath}. Task files were not changed.", context: "integration.TaskNotesupdatedtotasknotestaskandmoveditsappsettings" }), { path: state.path, tasknotesContractVersion: uiData(TASKNOTES_CONTRACT_VERSION, "Stable contract version or vault path, never translated"), appSettingsRecordPath: uiData(this.currentRecordPath, "Stable contract version or vault path, never translated") })
						: uiText(msg({ message: "TaskNotes updated {path} to tasknotes.task {tasknotesContractVersion}. Task files were not changed.", context: "integration.TaskNotesupdatedtotasknotestaskTaskfileswerenotchanged" }), { path: state.path, tasknotesContractVersion: uiData(TASKNOTES_CONTRACT_VERSION, "Stable contract version or vault path, never translated") })
				);
			}
			if (!existingCollection.exists) {
				await this.writeMissingCollectionConfig(typesFolder, legacyCompatibility, state);
			}
			return;
		}

		if (state) {
			if (
				this.lastKnownTypeContent === null ||
				this.lastAppliedSettingsFingerprint === null
			) {
				this.applyCanonicalState(state);
				if (!existingCollection.exists) {
					await this.writeMissingCollectionConfig(
						typesFolder,
						legacyCompatibility,
						state
					);
				}
				return;
			}
			const externalChanged =
				this.lastKnownTypeContent !== null && state.content !== this.lastKnownTypeContent;
			const localChanged =
				this.lastAppliedSettingsFingerprint !== null &&
				localFingerprint !== this.lastAppliedSettingsFingerprint;

			if (externalChanged && localChanged) {
				const choice = await this.askConflict(typePath, false);
				if (choice === "type") {
					this.applyCanonicalState(state);
					if (!existingCollection.exists) {
						await this.writeMissingCollectionConfig(
							typesFolder,
							legacyCompatibility,
							state
						);
					}
					return;
				}
				this.lastKnownTypeContent = state.content;
			} else if (externalChanged && !localChanged) {
				this.applyCanonicalState(state);
				if (!existingCollection.exists) {
					await this.writeMissingCollectionConfig(
						typesFolder,
						legacyCompatibility,
						state
					);
				}
				return;
			} else if (!externalChanged && !localChanged) {
				if (!existingCollection.exists) {
					await this.writeMissingCollectionConfig(
						typesFolder,
						legacyCompatibility,
						state
					);
				}
				return;
			}
		} else {
			if (hasIncompletePortableSettings(this.plugin.settings)) return;
			if (await this.plugin.app.vault.adapter.exists(typePath)) {
				comparedContent = await this.plugin.app.vault.adapter.read(typePath);
				const choice = await this.askConflict(typePath, true);
				if (choice === "type") {
					return;
				}
			}
		}

		if (hasIncompletePortableSettings(this.plugin.settings)) return;
		await this.ensureFolderPath(typesFolder);

		const typePathParts = typePath.split("/");
		const typeName =
			state && typeof state.type.name === "string"
				? state.type.name
				: (typePathParts[typePathParts.length - 1]?.replace(/\.md$/i, "") ?? "task");
		const writtenFingerprint = portableSettingsFingerprint(this.plugin.settings);
		const resources = this.buildCanonicalMdbaseResources(
			typesFolder,
			legacyCompatibility,
			typeName,
			contractsFolder
		);
		await this.writeCanonicalSupportResources(resources);
		const written = await this.writeCanonicalType(typePath, resources, true, comparedContent, writtenFingerprint);
		if (!written) return;
		// A type generated from local settings: the record starts from them too.
		if (!state && this.currentRecordContent === null) {
			this.recordFieldsToMove = appSettingsFromPluginSettings(this.plugin.settings);
		}

		if (!existingCollection.exists) {
			await this.writeNewCollectionConfig(resources);
		} else {
			await this.reconcileMembershipKeys();
		}
	}

	private async readCanonicalType(
		existingCollection: ExistingCollection,
		reportErrors = true,
		validatedTypes?: ReadonlyMap<string, CanonicalTypeState>
	): Promise<CanonicalTypeState | null> {
		this.canonicalReadBlocked = false;
		const typesFolder = this.resolveTypesFolder(existingCollection);
		this.canonicalTypesFolder = typesFolder;
		this.canonicalContractsFolder = this.resolveContractsFolder(existingCollection);
		const defaultPath = `${typesFolder}/task.md`;
		const defaultState = await this.readCanonicalTypeAtPath(defaultPath, reportErrors, validatedTypes);
		const adapter = this.plugin.app.vault.adapter;
		if (typeof adapter.list !== "function" || !(await adapter.exists(typesFolder))) {
			return defaultState;
		}

		const paths = await this.listMarkdownFilesRecursively(typesFolder);
		const candidates: CanonicalTypeState[] = defaultState ? [defaultState] : [];
		for (const path of paths) {
			if (path === defaultPath) continue;
			const state = await this.readCanonicalTypeAtPath(path, false, validatedTypes);
			if (state) candidates.push(state);
		}

		if (candidates.length > 1) {
			this.canonicalReadBlocked = true;
			const paths = candidates.map((candidate) => candidate.path).sort().join(", ");
			const message = this.plugin.i18n.translate(msg({ message: "Multiple TaskNotes types: {paths}. Keep one canonical provider or move the others out of the types folder, then reload TaskNotes. TaskNotes kept its last-known-good configuration.", context: "mdbaseSafety.multiple" }), { paths });
			if (this.lastBlockedNotice !== message) {
				this.publishNotice(message);
				this.lastBlockedNotice = message;
			}
			return null;
		}
		this.lastBlockedNotice = null;
		return candidates[0] ?? null;
	}

	private async readCanonicalTypeAtPath(
		path: string,
		reportErrors: boolean,
		validatedTypes?: ReadonlyMap<string, CanonicalTypeState>
	): Promise<CanonicalTypeState | null> {
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists(path))) return null;

		let content: string;
		try {
			content = await adapter.read(path);
		} catch (error) {
			if (reportErrors) {
				this.reportInvalidCanonicalType(uiText(msg({ message: "Could not read {path}.", context: "integration.Couldnotread" }), { path: path }), error);
			}
			return null;
		}

		const validated = validatedTypes?.get(path);
		if (validated?.content === content) return validated;

		try {
			const parsed = parseMdbaseTaskTypeDocument(content);
			const { type, outdated, legacyBinding, previousVersion } = withCurrentTaskNotesContract(parsed.type);
			if (!hasTaskNotesImplementation(type)) {
				return null;
			}
			const validation = validateCanonicalTaskType(type);
			if (!validation.valid) {
				this.canonicalTypePath = path;
				this.canonicalReadBlocked = true;
				this.reportInvalidCanonicalType(
					(this.plugin.i18n ?? createI18nService()).translate(msg({ message: "{path} is inconsistent: {issues}. Review its implements.fields and binding before retrying; plugin settings were kept.", context: "collectionCheck.invalidType" }), { path, issues: validation.issues.join("; ") })
				);
				return null;
			}
			return {
				path,
				content,
				type,
				outdated,
				...(legacyBinding ? { legacyBinding } : {}),
				...(previousVersion ? { previousVersion } : {}),
			};
		} catch (error) {
			this.canonicalTypePath = path;
			if (reportErrors) {
				this.reportInvalidCanonicalType(uiText(msg({ message: "{path} could not be parsed.", context: "integration.couldnotbeparsed" }), { path: path }), error);
			}
			return null;
		}
	}

	/**
	 * Apply the canonical type, and the settings record when it is new to this
	 * session and the app settings have no unsaved local change, to the plugin
	 * settings. `includeRecord: false` is for read-back after TaskNotes wrote the
	 * type from local settings.
	 */
	private applyCanonicalState(state: CanonicalTypeState, includeRecord = true): void {
		const record = includeRecord ? this.recordToApply() : undefined;
		// No record means every setting has its default, not this device's value.
		const noRecord = includeRecord && this.currentRecordContent === null &&
			this.lastKnownRecordContent === null && !this.localAppSettingsChanged();
		try {
			applyCanonicalTaskTypeToSettings(this.plugin.settings, state.type, {
				...(record ? { record: record.frontmatter } : noRecord ? { record: {} } : {}),
				...(state.legacyBinding ? { legacyBinding: state.legacyBinding } : {}),
			});
		}
		catch (error) { throw new Error(`${state.path}: ${String(error)}`); }
		this.canonicalTypePath = state.path;
		this.lastKnownTypeContent = state.content;
		this.lastAppliedSettingsFingerprint = portableSettingsFingerprint(this.plugin.settings);
		if (record) {
			this.lastKnownRecordContent = record.content;
			this.appSettingsAppliedFromRecord = true;
		}
		if (record || state.legacyBinding || this.lastAppliedAppFingerprint === null) {
			this.rememberAppliedAppSettings();
		}
	}

	private rememberAppliedAppSettings(values = appSettingsFromPluginSettings(this.plugin.settings)): void {
		this.lastAppliedAppValues = values;
		this.lastAppliedAppFingerprint = JSON.stringify(this.lastAppliedAppValues);
	}

	private localAppSettingsChanged(): boolean {
		return this.lastAppliedAppFingerprint !== null &&
			appSettingsFingerprint(this.plugin.settings) !== this.lastAppliedAppFingerprint;
	}

	/** The current record, when it should be applied over the plugin settings. */
	private recordToApply(): { content: string; frontmatter: Record<string, unknown> } | undefined {
		const content = this.currentRecordContent;
		if (content === null || content === this.lastKnownRecordContent) return undefined;
		if (this.localAppSettingsChanged()) return undefined;
		const frontmatter = this.parseRecord(content);
		return frontmatter ? { content, frontmatter } : undefined;
	}

	private parseRecord(content: string): Record<string, unknown> | undefined {
		try {
			return readAppSettingsFrontmatter(content);
		} catch {
			return undefined;
		}
	}

	private async selectAppSettingsRecordPath(): Promise<void> {
		const adapter = this.plugin.app.vault.adapter;
		this.currentRecordPath = resolveAppSettingsPath(TASKNOTES_SETTINGS_APP, {
			currentExists: await adapter.exists(APP_SETTINGS_RECORD_PATH),
			legacyExists: await adapter.exists(LEGACY_APP_SETTINGS_RECORD_PATH),
		});
	}

	private async loadAppSettingsRecord(): Promise<void> {
		await this.selectAppSettingsRecordPath();
		this.currentRecordContent = await this.metadataIO.read(this.currentRecordPath);
		await this.reportCompetingSettingsRecords();
	}

	/**
	 * Name other files in the settings folder that also claim to be the TaskNotes
	 * collection settings record, such as sync conflict copies. TaskNotes keeps
	 * using the canonical record; the others are never changed.
	 */
	private async reportCompetingSettingsRecords(): Promise<void> {
		const adapter = this.plugin.app.vault.adapter;
		const competing: string[] = [];
		for (const folder of [APP_SETTINGS_FOLDER, LEGACY_APP_SETTINGS_FOLDER]) {
			if (typeof adapter.list !== "function" || !(await adapter.exists(folder))) continue;
			for (const path of await this.listMarkdownFilesRecursively(folder)) {
				if (path === this.currentRecordPath) continue;
				const frontmatter = this.parseRecord(await adapter.read(path));
				if (frontmatter?.app === TASKNOTES_SETTINGS_APP && frontmatter.scope === "collection") competing.push(path);
			}
		}
		if (competing.length === 0) {
			this.lastCompetingRecordsNotice = null;
			return;
		}
		const paths = competing.sort().join(", ");
		const message = this.plugin.i18n.translate(msg({ message: "Other TaskNotes settings records found: {paths}. TaskNotes is using {record} and ignoring the others. Copy any settings you want to keep into {record}, then delete the other files.", context: "mdbaseSafety.competingSettings" }), { paths, record: this.currentRecordPath });
		if (this.lastCompetingRecordsNotice === message) return;
		this.lastCompetingRecordsNotice = message;
		this.publishNotice(message);
	}

	private recordNotice(message: string): void {
		if (this.lastRecordNotice === message) return;
		this.lastRecordNotice = message;
		this.publishNotice(message);
	}

	/**
	 * Keep the resolved TaskNotes settings record in step with
	 * the plugin's app settings. Runs inside the type's metadata transaction, so a
	 * migration writes the record in the same journalled step as the type.
	 *
	 * Only a save or a move changes the record, never a read:
	 * - Moving settings (out of an earlier type, or into a new collection): create
	 *   the record with them, or add the ones it lacks.
	 * - Changed locally: write only the fields that changed, creating the record
	 *   the first time.
	 * - Changed elsewhere: apply it, or ask when the plugin changed too.
	 * - Removed elsewhere: every setting goes back to its default.
	 */
	private async syncAppSettingsRecordSnapshot(existingCollection: ExistingCollection): Promise<void> {
		if (!this.canonicalTypePath || this.canonicalReadBlocked || this.lastKnownTypeContent === null) return;
		const path = this.currentRecordPath;
		const moved = this.recordFieldsToMove;
		this.recordFieldsToMove = null;
		const content = await this.metadataIO.read(path);
		const local = appSettingsFromPluginSettings(this.plugin.settings);
		const localChanged = this.localAppSettingsChanged();
		const changes = localChanged ? changedTaskNotesAppSettings(this.lastAppliedAppValues ?? local, local) : {};
		if (content === null) {
			const fields = { ...moved, ...changes };
			if (Object.keys(fields).length > 0) {
				const created = writeAppSettingsDocument(null, {}, {
					frontmatter: newTaskNotesSettingsFrontmatter(fields),
					type: TASKNOTES_SETTINGS_TYPE,
					typeKey: this.recordTypeKey(existingCollection),
				});
				await this.writeFileIfUnchanged({ path, content: null }, created, true);
				this.lastKnownRecordContent = created;
				this.rememberAppliedAppSettings(local);
			} else if (this.lastKnownRecordContent !== null) {
				this.applyRecordToSettings(null, undefined);
			}
			return;
		}
		const frontmatter = this.parseRecord(content);
		if (!frontmatter) {
			this.recordNotice(uiText(msg({ message: "{path} could not be read, so TaskNotes left it unchanged and kept its current settings.", context: "integration.couldnotbereadsoTaskNotesleftitunchangedand" }), { path: path }));
			this.lastKnownRecordContent = content;
			return;
		}
		const readOnly = resolveTaskNotesAppSettings(frontmatter).readOnly;
		if (moved) {
			this.lastKnownRecordContent = content;
			if (readOnly) {
				this.recordNotice(`${path}: ${readOnly}`);
				return;
			}
			const patch = {
				...absentTaskNotesSettingsPatch(frontmatter, moved),
				...buildTaskNotesSettingsPatch(frontmatter, changes),
			};
			if (Object.keys(patch).length > 0) await this.writeRecordPatch(content, patch);
			this.rememberAppliedAppSettings(local);
			return;
		}
		const externalChanged = content !== this.lastKnownRecordContent;
		if (externalChanged && localChanged) {
			const choice = await this.askConflict(path, false, true);
			if (choice === "type") {
				this.applyRecordToSettings(content, frontmatter);
				return;
			}
		} else if (externalChanged) {
			this.applyRecordToSettings(content, frontmatter);
			return;
		} else if (!localChanged) {
			return;
		}
		if (readOnly) {
			this.recordNotice(`${path}: ${readOnly}`);
			this.lastKnownRecordContent = content;
			return;
		}
		const patch = buildTaskNotesSettingsPatch(frontmatter, changes);
		if (Object.keys(patch).length > 0) await this.writeRecordPatch(content, patch);
		else this.lastKnownRecordContent = content;
		this.rememberAppliedAppSettings(local);
	}

	private async writeRecordPatch(content: string, patch: Record<string, unknown>): Promise<void> {
		const next = writeAppSettingsDocument(content, patch);
		await this.writeFileIfUnchanged({ path: this.currentRecordPath, content }, next, true);
		this.lastKnownRecordContent = next;
	}

	private applyRecordToSettings(content: string | null, frontmatter: Record<string, unknown> | undefined): void {
		applyAppSettingsToPluginSettings(this.plugin.settings, resolveTaskNotesAppSettings(frontmatter).values);
		this.lastKnownRecordContent = content;
		this.appSettingsAppliedFromRecord = true;
		this.rememberAppliedAppSettings();
	}

	private recordTypeKey(existingCollection: ExistingCollection): string {
		const keys = existingCollection.config?.settings?.explicit_type_keys;
		return Array.isArray(keys) && typeof keys[0] === "string" && keys[0].trim() ? keys[0] : "mdbase_type";
	}

	private async writeCanonicalType(
		path: string,
		resources: TaskNotesMdbaseResources,
		allowRepair: boolean,
		comparedContent: string | null,
		writtenFingerprint: string
	): Promise<boolean> {
		const work = this.canonicalWritePromise.catch(() => false).then(() =>
			this.writeCanonicalTypeSnapshot(path, resources, allowRepair, comparedContent, writtenFingerprint)
		);
		this.canonicalWritePromise = work;
		return work;
	}

	private async writeCanonicalTypeSnapshot(
		path: string,
		resources: TaskNotesMdbaseResources,
		allowRepair: boolean,
		comparedContent: string | null,
		writtenFingerprint: string
	): Promise<boolean> {
		let content = resources.typeDocument;
		let settingsEdit = false;
		const snapshot: FileSnapshot = { path, content: comparedContent };

		if (snapshot.content !== null) {
			const existing = snapshot.content;
			try {
				const parsed = parseMdbaseTaskTypeDocument(existing);
				const validation = validateCanonicalTaskType(
					withCurrentTaskNotesContract(parsed.type).type
				);
				if (!validation.valid && !allowRepair) {
					this.reportInvalidCanonicalType(
						uiText(msg({ message: "{path} is inconsistent: {value2}", context: "integration.isinconsistent" }), { path: path, value2: validation.issues.join("; ") })
					);
					return false;
				}
				if (!validation.valid) {
					await this.backupInvalidType(path, existing);
				}
				content = mergeCanonicalTaskTypeDocument(existing, resources);
				settingsEdit = validation.valid;
			} catch (error) {
				if (!allowRepair) {
					this.reportInvalidCanonicalType(
						uiText(msg({ message: "{path} could not be updated without replacing invalid frontmatter.", context: "integration.couldnotbeupdatedwithoutreplacinginvalidfrontmatter" }), { path: path }),
						error
					);
					return false;
				}
				await this.backupInvalidType(path, existing);
			}
		}

		// Restore rather than clear: this runs inside a larger metadata write, whose
		// own files must not be read back as outside edits while it commits.
		const previousWriteState = this.writeInProgress;
		this.writeInProgress = true;
		try {
			await this.writeFileIfUnchanged(snapshot, content, settingsEdit);
		} catch (error) {
			// Re-read the disk state through normal conflict reconciliation. Never
			// retry with a fresh snapshot and stale settings after a failed CAS.
			this.requestReconciliation();
			throw error;
		} finally {
			this.writeInProgress = previousWriteState;
		}

		this.canonicalTypePath = path;
		this.lastKnownTypeContent = content;
		this.lastAppliedSettingsFingerprint = writtenFingerprint;
		if (this.lastAppliedAppFingerprint === null) {
			this.rememberAppliedAppSettings();
		}
		return true;
	}

	/**
	 * 5.0 betas did not recognize a task type that TaskNotes App had updated, and
	 * wrote a second, earlier-version type beside it (named tasknotes-task, as the
	 * default path was taken). When exactly that is present, keep the current type
	 * and move the superseded ones to the migration backup folder. Anything else
	 * with more than one TaskNotes type is left for the user.
	 */
	private async setAsideSupersededBetaTypes(
		typesFolder: string,
		collection: ExistingCollection,
		validatedTypes: Map<string, CanonicalTypeState>
	): Promise<boolean> {
		const adapter = this.plugin.app.vault.adapter;
		if (typeof adapter.list !== "function" || !(await adapter.exists(typesFolder))) return true;
		for (const path of await this.listMarkdownFilesRecursively(typesFolder)) {
			const state = await this.readCanonicalTypeAtPath(path, false);
			if (state) validatedTypes.set(path, state);
		}
		const states = [...validatedTypes.values()];
		// This cleanup recognizes the duplicate created by old betas beside rc.5
		// and later types. Advancing the contract must not change that cutoff.
		const isCurrent = (state: CanonicalTypeState) =>
			!state.outdated || state.previousVersion === "0.3.0-rc.6" || state.previousVersion === "0.3.0-rc.5";
		const current = states.filter(isCurrent);
		const superseded = states.filter(
			(state) =>
				!isCurrent(state) &&
				state.type.name === "tasknotes-task" &&
				isRecord(state.type["x-tasknotes-generator"])
		);
		if (current.length !== 1 || superseded.length === 0 || current.length + superseded.length !== states.length) {
			return true;
		}
		const configuredKeys = collection.config?.settings?.explicit_type_keys;
		if (configuredKeys !== undefined && (!Array.isArray(configuredKeys) || configuredKeys.some((key) => typeof key !== "string" || !key.trim()))) {
			throw new Error("Invalid explicit_type_keys; cannot safely check duplicate type references.");
		}
		const reference = await findExplicitTypeReference(adapter, superseded, collection.config);
		if (reference) {
			this.publishNotice(this.plugin.i18n.translate(msg({ message: "TaskNotes kept {typePath}: {recordPath} explicitly references this type. Review its membership before moving the provider; task files were not changed.", context: "mdbaseSafety.referenced" }), reference));
			return false;
		}
		const suffix = new Date().toISOString().replace(/[:.]/g, "-");
		const baseFolder = uiData(`${MDBASE_MIGRATION_BACKUP_FOLDER}/superseded-types-${suffix}`, "Generated vault-relative backup path, not UI prose");
		let folder = baseFolder;
		let attempt = 2;
		while (await adapter.exists(folder)) folder = `${baseFolder}-${attempt++}`;
		await this.ensureFolderPath(folder);
		for (const state of superseded) {
			const destination = `${folder}/${state.path}`;
			await this.ensureFolderPath(destination.split("/").slice(0, -1).join("/"));
			try {
				await this.metadataIO.move({ path: state.path, content: state.content }, destination);
			} catch (error) {
				this.publishNotice(this.safetyNotice(uiText(msg({ message: "{value1}; backups: {folder}", context: "integration.backups" }), { value1: displayError(error), folder: folder })));
				return false;
			}
		}
		this.canonicalTypePath = current[0].path;
		// App settings come from the canonical type's collection record only.
		const withAppSettings = superseded.filter((state) => hasLegacyAppSettings(state.legacyBinding));
		this.publishNotice(
			uiText(msg({ message: "TaskNotes removed {value1}, an earlier duplicate of {value2}. A copy is in {folder}.", context: "integration.TaskNotesremovedanearlierduplicateofAcopyisin" }), { value1: superseded.map((state) => state.path).join(", "), value2: current[0].path, folder: folder }) +
				(withAppSettings.length > 0
					? uiText(msg({ message: " App settings it held (such as templates and archive moves) were not used: TaskNotes keeps them in {appSettingsRecordPath}, alongside {value2}.", context: "integration.Appsettingsitheldsuchastemplatesandarchivemoves" }), { appSettingsRecordPath: uiData(this.currentRecordPath, "Stable contract version or vault path, never translated"), value2: current[0].path })
					: "")
		);
		return true;
	}

	private async backupInvalidType(path: string, content: string): Promise<void> {
		const suffix = new Date().toISOString().replace(/[:.]/g, "-");
		const backupPath = uiData(`${path}.tasknotes-backup-${suffix}`, "Generated vault-relative backup path, not UI prose");
		await this.metadataIO.replace({ path: backupPath, content: null }, content);
		this.publishNotice(uiText(msg({ message: "TaskNotes backed up the invalid type to {backupPath}.", context: "integration.TaskNotesbackeduptheinvalidtypeto" }), { backupPath: backupPath }));
	}

	private registerCanonicalWatchers(): void {
		if (this.watcherRegistered) return;
		const vault = this.plugin.app.vault;
		if (typeof vault.on !== "function" || typeof this.plugin.registerEvent !== "function") {
			return;
		}
		this.watcherRegistered = true;
		const handle = (file: TAbstractFile, oldPath?: string) => {
			if (
				this.writeInProgress ||
				(!this.isCanonicalPath(file.path) && (!oldPath || !this.isCanonicalPath(oldPath)))
			) {
				return;
			}
			this.requestReconciliation();
		};
		this.plugin.registerEvent(vault.on("create", (file) => handle(file)));
		this.plugin.registerEvent(vault.on("modify", (file) => handle(file)));
		this.plugin.registerEvent(vault.on("delete", (file) => handle(file)));
		this.plugin.registerEvent(vault.on("rename", (file, oldPath) => handle(file, oldPath)));
	}

	private isCanonicalPath(path: string): boolean {
		if (path === "mdbase.yaml" || path === this.canonicalTypePath || isAppSettingsRecordPath(path)) return true;
		// Other records in the settings folder: a competing copy is reported.
		if ([APP_SETTINGS_FOLDER, LEGACY_APP_SETTINGS_FOLDER].some((folder) => path.startsWith(`${folder}/`)) && path.endsWith(".md")) return true;
		return Boolean(
			this.canonicalTypesFolder &&
				path.startsWith(`${this.canonicalTypesFolder}/`) &&
				path.endsWith(".md")
		) || this.canonicalResourcePaths.has(path);
	}

	private requestReconciliation(): void {
		this.reconcileRequested = true;
		if (!this.reconcilePromise) {
			this.reconcilePromise = this.drainReconciliation();
		}
	}

	private async drainReconciliation(): Promise<void> {
		try {
			while (this.reconcileRequested) {
				this.reconcileRequested = false;
				try {
					await this.reconcileCanonicalType();
				} catch (error) {
					tasknotesLogger.error(
						"[TaskNotes][mdbase] Failed to reconcile the canonical task type.",
						{
							category: "configuration",
							operation: "canonical-type-reconcile",
							error,
						}
					);
				}
			}
		} finally {
			this.reconcilePromise = null;
			if (this.reconcileRequested) {
				this.requestReconciliation();
			}
		}
	}

	private async reconcileCanonicalType(): Promise<void> {
		if (!this.plugin.settings.enableMdbaseSpec) return;
		if (await this.plugin.app.vault.adapter.exists(MDBASE_MIGRATION_PENDING_PATH)) return;
		const collection = await this.readExistingCollection();
		if (!collection.exists) {
			await this.syncSettingsToCanonicalType(collection);
			if (await this.plugin.app.vault.adapter.exists("mdbase.yaml")) {
				this.publishNotice(uiText(msg({ message: "TaskNotes restored the missing canonical mdbase.yaml file.", context: "integration.TaskNotesrestoredthemissingcanonicalmdbaseyamlfile" })));
			}
			return;
		}
		if (getSpecFamily(collection.config?.spec_version) === "v0.2") {
			await this.migrateGeneratedV02Collection(collection);
			return;
		}
		if (getSpecFamily(collection.config?.spec_version) !== "v0.3") return;
		this.offerCollectionTimezone(collection);
		await this.loadAppSettingsRecord();
		const state = await this.readCanonicalType(collection);
		if (!state) {
			if (this.canonicalReadBlocked) return;
			const previousPath = this.canonicalTypePath;
			const wasMissing =
				previousPath !== null &&
				!(await this.plugin.app.vault.adapter.exists(previousPath));
			await this.syncSettingsToCanonicalType(collection);
			if (
				wasMissing &&
				previousPath &&
				(await this.plugin.app.vault.adapter.exists(previousPath))
			) {
				this.publishNotice(
					uiText(msg({ message: "TaskNotes restored the missing canonical type at {previousPath}.", context: "integration.TaskNotesrestoredthemissingcanonicaltypeat" }), { previousPath: previousPath })
				);
			}
			return;
		}
		if (!state.outdated && state.content === this.lastKnownTypeContent) {
			this.canonicalTypePath = state.path;
			if (this.currentRecordContent !== this.lastKnownRecordContent) {
				// Only the settings record changed (or disappeared).
				this.appSettingsAppliedFromRecord = false;
				await this.syncSettingsToCanonicalType(collection);
				if (this.appSettingsAppliedFromRecord) {
					await this.plugin.saveSettingsDataOnly();
					await this.plugin.settingsLifecycleService?.onCanonicalSettingsChanged();
				}
			}
			return;
		}

		const localChanged =
			this.lastAppliedSettingsFingerprint !== null &&
			portableSettingsFingerprint(this.plugin.settings) !==
				this.lastAppliedSettingsFingerprint;
		if (localChanged) {
			const choice = await this.askConflict(state.path, false);
			if (choice === "settings") {
				this.lastKnownTypeContent = state.content;
				await this.syncSettingsToCanonicalType(collection);
				return;
			}
		}

		if (state.outdated) await this.syncSettingsToCanonicalType(collection);
		else this.applyCanonicalState(state);
		await this.plugin.saveSettingsDataOnly();
		await this.plugin.settingsLifecycleService?.onCanonicalSettingsChanged();
	}

	private askConflict(path: string, invalidType: boolean, settingsRecord = false): Promise<ConflictChoice> {
		return new Promise((resolve) => {
			new MdbaseConfigurationConflictModal(
				this.plugin.app,
				path,
				invalidType,
				resolve,
				settingsRecord
			).open();
		});
	}

	private reportInvalidCanonicalType(message: string, error?: unknown): void {
		tasknotesLogger.warn(`[TaskNotes][mdbase] ${message}`, {
			category: "configuration",
			operation: "canonical-type-invalid",
			...(error ? { error } : {}),
		});
		this.publishNotice(`${message} ${(this.plugin.i18n ?? createI18nService()).translate(msg({ message: "TaskNotes kept its last-known-good configuration.", context: "collectionCheck.keptConfiguration" }))}`);
	}

	private safetyNotice(details: string): string {
		return metadataSafetyNotice(this.plugin, details);
	}

	private publishNotice(message: string): void {
		if (this.deferredMetadataNotices) {
			this.deferredMetadataNotices.push(message);
			return;
		}
		if (this.plugin.emitter) {
			publishUserNotice(this.plugin.emitter, message);
		} else {
			this.pendingUserNotices.push(message);
		}
	}

	private clearCanonicalState(): void {
		this.canonicalTypePath = null;
		this.canonicalTypesFolder = null;
		this.canonicalContractsFolder = null;
		this.canonicalResourcePaths.clear();
		this.lastKnownTypeContent = null;
		this.lastAppliedSettingsFingerprint = null;
		this.lastKnownRecordContent = null;
		this.recordFieldsToMove = null;
		this.lastAppliedAppFingerprint = null;
		this.lastAppliedAppValues = null;
		this.canonicalReadBlocked = false;
	}

	private resolveTypesFolder(existingCollection: ExistingCollection): string {
		return (
			this.normalizeTypesFolder(existingCollection.config?.settings?.types_folder) ??
			(existingCollection.exists ? DEFAULT_TYPES_FOLDER : (this.canonicalTypesFolder ?? NEW_TYPES_FOLDER))
		);
	}

	private resolveContractsFolder(existingCollection: ExistingCollection): string {
		return (
			this.normalizeTypesFolder(
				existingCollection.config?.settings?.contracts_folder
			) ?? (existingCollection.exists ? DEFAULT_CONTRACTS_FOLDER : (this.canonicalContractsFolder ?? NEW_CONTRACTS_FOLDER))
		);
	}

	private async writeMissingCollectionConfig(
		typesFolder: string,
		legacyCompatibility: boolean,
		state: CanonicalTypeState
	): Promise<void> {
		const typeName = typeof state.type.name === "string" ? state.type.name : "task";
		const resources = this.buildCanonicalMdbaseResources(
			typesFolder,
			legacyCompatibility,
			typeName,
			this.canonicalContractsFolder ?? NEW_CONTRACTS_FOLDER
		);
		await this.writeCanonicalSupportResources(resources);
		await this.writeNewCollectionConfig(resources);
	}

	private offerCollectionTimezone(collection: ExistingCollection): void {
		if (!this.offerTimezone || !this.plugin.settings.enableMdbaseSpec || this.timezoneOffered ||
			getSpecFamily(collection.config?.spec_version) !== "v0.3") return;
		const settings = collection.config?.settings;
		if (settings !== undefined && (!isRecord(settings) || Object.prototype.hasOwnProperty.call(settings, "timezone"))) return;
		const { app } = this.plugin;
		if (app.loadLocalStorage?.(TIMEZONE_OFFER_KEY)) return;
		const zone = detectedCollectionTimezone();
		if (!zone) return;

		const hide = this.offerTimezone({
			zone,
			use: () => this.setCollectionTimezone(zone),
			dismiss: () => app.saveLocalStorage?.(TIMEZONE_OFFER_KEY, true),
			reportError: (error) => this.publishNotice(this.safetyNotice(String(error))),
		});
		this.timezoneOffered = true;
		this.plugin.register?.(hide);
	}

	private setCollectionTimezone(zone: string): Promise<void> {
		return this.metadataQueue.run(async () => {
			if (!this.plugin.settings.enableMdbaseSpec) return;
			const path = "mdbase.yaml";
			const before = await this.metadataIO.read(path);
			const config = before === null ? null : YAML.parse(before) as MdbaseYamlConfig;
			if (before === null || getSpecFamily(config?.spec_version) !== "v0.3") {
				throw new Error("The collection configuration changed before its time zone could be saved.");
			}
			const after = addCollectionTimezone(before, zone);
			if (after === before) return;
			const previousWriteState = this.writeInProgress;
			this.writeInProgress = true;
			try {
				await this.writeFileIfUnchanged({ path, content: before }, after);
				await this.plugin.vaultTimeZoneService?.refresh();
			} finally {
				this.writeInProgress = previousWriteState;
			}
		});
	}

	private async writeNewCollectionConfig(resources: TaskNotesMdbaseResources): Promise<void> {
		const config = YAML.parse(resources.configDocument) as MdbaseYamlConfig;
		if (config.settings?.types_folder === NEW_TYPES_FOLDER &&
			config.settings.contracts_folder === NEW_CONTRACTS_FOLDER &&
			await this.metadataIO.read(MDBASE_README_PATH) === null) {
			await this.writeFileIfUnchanged({ path: MDBASE_README_PATH, content: null }, MDBASE_README);
		}
		await this.writeFileIfUnchanged({ path: "mdbase.yaml", content: null }, addCollectionTimezone(resources.configDocument));
		await this.plugin.vaultTimeZoneService?.refresh();
	}

	private async readExistingCollection(): Promise<ExistingCollection> {
		const vault = this.plugin.app.vault;
		const mdbaseExists = await vault.adapter.exists("mdbase.yaml");
		if (!mdbaseExists) {
			return { exists: false, config: null };
		}

		try {
			const content = await vault.adapter.read("mdbase.yaml");
			const parsed = YAML.parse(content) as unknown;
			if (!isRecord(parsed)) {
				return { exists: true, config: null };
			}
			return { exists: true, config: parsed };
		} catch (error) {
			tasknotesLogger.warn("[TaskNotes][mdbase-spec] Failed to read mdbase.yaml:", {
				category: "configuration",
				operation: "read-mdbase-yaml",
				error: error,
			});
			return { exists: true, config: null };
		}
	}

	private normalizeTypesFolder(value: unknown): string | null {
		if (typeof value !== "string") {
			return null;
		}

		const trimmed = value.trim();
		if (!trimmed || trimmed.startsWith("/") || trimmed === "." || trimmed === "..") {
			return null;
		}

		const normalized = normalizePath(trimmed);
		if (
			!normalized ||
			normalized === "." ||
			normalized === ".." ||
			normalized.startsWith("../") ||
			normalized.includes("/../")
		) {
			return null;
		}

		return normalized;
	}

	private async ensureFolderPath(folderPath: string): Promise<void> {
		const vault = this.plugin.app.vault;
		if (folderPath) await this.metadataIO.assertPhysical(folderPath);
		const parts = folderPath.split("/").filter(Boolean);
		let currentPath = "";

		for (const part of parts) {
			currentPath = currentPath ? `${currentPath}/${part}` : part;
			const folderExists = await vault.adapter.exists(currentPath);
			if (!folderExists) {
				await vault.createFolder(currentPath);
			}
		}
	}

	private async writeFileIfUnchanged(
		snapshot: FileSnapshot,
		content: string,
		settingsEdit = false
	): Promise<void> {
		if (this.metadataTransaction.stage(snapshot, content, settingsEdit)) return;
		if (await this.metadataIO.read(snapshot.path) !== snapshot.content) {
			throw new Error(`Refusing to overwrite a concurrent change to ${snapshot.path}`);
		}
		const parent = snapshot.path.split("/").slice(0, -1).join("/");
		if (parent) await this.ensureFolderPath(parent);
		await this.metadataIO.replace(snapshot, content);
	}

	private buildCanonicalSupportResources(
		typesFolder: string,
		contractsFolder: string
	): CanonicalSupportResources {
		const schemaParent = contractsFolder.split("/").slice(0, -1).join("/");
		const schemasFolder = schemaParent ? `${schemaParent}/_schemas/tasknotes` : "_schemas/tasknotes";
		const document = (source: string): string => {
			const resource = canonicalTaskNotesResources.find((entry) => entry.source === source);
			if (!resource) throw new Error(`Missing canonical TaskNotes resource: ${source}`);
			return resource.document;
		};
		return {
			paths: {
				contract: `${contractsFolder}/tasknotes.task/${TASKNOTES_CONTRACT_VERSION}.md`,
				type: `${typesFolder}/task.md`,
				taskSchema: `${schemasFolder}/tasknotes-task.schema.json`,
				bindingSchema: `${schemasFolder}/tasknotes-task-binding.schema.json`,
			},
			contractDocument: document(`contracts/tasknotes.task/${TASKNOTES_CONTRACT_VERSION}.md`),
			taskSchemaDocument: document(`schemas/tasknotes.task/${TASKNOTES_CONTRACT_VERSION}.schema.json`),
			bindingSchemaDocument: document(`schemas/tasknotes.task.binding/${TASKNOTES_CONTRACT_VERSION}.schema.json`),
		};
	}

	private async writeCanonicalSupportResources(
		resources: CanonicalSupportResources
	): Promise<void> {
		const entries = [[resources.paths.contract, resources.contractDocument]] as const;
		const previousWriteState = this.writeInProgress;
		this.writeInProgress = true;
		try {
			const snapshots = await this.snapshotFiles(entries.map(([path]) => path));
			for (const [path, content] of entries) {
				const before = snapshots.find((item) => item.path === path)?.content ?? null;
				if (before !== null && before !== content && !isKnownLegacySupport(before)) {
					throw new Error(`Preserved customized mdbase support resource: ${path}`);
				}
			}
			await this.assertSnapshotsUnchanged(snapshots);
			for (const [path, content] of entries) {
				const snapshot = snapshots.find((item) => item.path === path);
				if (!snapshot) throw new Error(`Missing support snapshot: ${path}`);
				if (snapshot.content !== content) {
					// The enclosing metadata transaction backs up replaced support files.
					if (snapshot.content !== null && !isKnownLegacySupport(snapshot.content)) {
						await this.backupInvalidType(path, snapshot.content);
					}
					await this.writeFileIfUnchanged(snapshot, content);
				}
				this.canonicalResourcePaths.add(path);
			}
			for (const { path, before, content } of await this.legacySchemaRefreshes(resources)) {
				await this.writeFileIfUnchanged({ path, content: before }, content);
			}
			// The settings record's contracts, schemas and type. These are shared
			// with TaskNotes App (and the contracts with mdbase Reader): a file
			// already present, identical or not, is left as it is.
			for (const resource of this.appSettingsResources(resources)) {
				const current = await this.metadataIO.read(resource.path);
				if (current === null) await this.writeFileIfUnchanged({ path: resource.path, content: null }, resource.content);
			}
		} finally {
			this.writeInProgress = previousWriteState;
		}
	}

	/**
	 * The standalone task and binding schemas. Both are inline in the
	 * contract; the files belong to the tasknotes.task type pack, which an app
	 * installs with a receipt, and a plain file at either path blocks that
	 * setup. So TaskNotes never creates them. A copy an earlier TaskNotes wrote
	 * is updated to the current document, which is the pack's own bytes, so
	 * mdbase setup adopts it; any other content is left as it is.
	 */
	private async legacySchemaRefreshes(
		resources: CanonicalSupportResources
	): Promise<{ path: string; before: string; content: string }[]> {
		const refreshes = [];
		for (const [path, content] of [
			[resources.paths.taskSchema, resources.taskSchemaDocument],
			[resources.paths.bindingSchema, resources.bindingSchemaDocument],
		] as const) {
			const before = await this.metadataIO.read(path);
			if (before !== null && before !== content && isKnownLegacySupport(before)) {
				refreshes.push({ path, before, content });
			}
		}
		return refreshes;
	}

	private appSettingsResources(resources: CanonicalSupportResources) {
		const contractsFolder = resources.paths.contract.split("/").slice(0, -2).join("/");
		const typesFolder = resources.paths.type.split("/").slice(0, -1).join("/");
		return appSettingsSupportResources(contractsFolder, typesFolder);
	}

	/**
	 * Build the mdbase.yaml content.
	 */
	buildMdbaseYaml(typesFolder = NEW_TYPES_FOLDER): string {
		const normalizedTypesFolder =
			this.normalizeTypesFolder(typesFolder) ?? NEW_TYPES_FOLDER;
		const { configDocument } = this.buildCanonicalMdbaseResources(normalizedTypesFolder, false, "task", NEW_CONTRACTS_FOLDER);
		return addCollectionTimezone(configDocument);
	}

	/**
	 * Build the _types/task.md content for a supported collection version.
	 */
	buildTaskTypeDef(
		specVersion = MDBASE_V03_SPEC_VERSION,
		options: TypeGenerationOptions = {}
	): string {
		const family = getSpecFamily(specVersion);
		if (family === "v0.2") {
			return this.buildTaskTypeDefV02();
		}
		if (family === "v0.3") {
			return this.buildTaskTypeDefV03(options.legacyCompatibility === true);
		}
		throw new Error(`Unsupported mdbase spec version: ${specVersion}`);
	}

	/**
	 * Build the legacy v0.2 task type. Retained only for existing collections.
	 */
	private buildTaskTypeDefV02(): string {
		const settings = this.plugin.settings;
		const fm = new FieldMapper(settings.fieldMapping);

		const lines: string[] = [];
		lines.push("---");
		lines.push("name: task");
		lines.push(uiData("description: A task managed by the TaskNotes plugin for Obsidian.", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(`display_name_key: ${fm.toUserField("title")}`);
		lines.push("strict: false");
		lines.push(`path_pattern: ${yamlQuote(this.buildPathPattern())}`);
		lines.push("");

		// Match section
		lines.push("match:");
		this.addMatchRules(lines);
		lines.push("");

		// Fields section
		lines.push("fields:");

		// Core fields
		this.addRoleField(lines, "title", {
			type: "string",
			required: true,
			description: uiData("Short summary of the task.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});

		this.addRoleField(lines, "status", {
			type: "enum",
			required: true,
			values: settings.customStatuses.map((s) => s.value),
			default: settings.defaultTaskStatus,
			tn_completed_values: settings.customStatuses
				.filter((s) => s.isCompleted)
				.map((s) => s.value),
		});

		this.addRoleField(lines, "priority", {
			type: "enum",
			values: settings.customPriorities.map((p) => p.value),
			default: settings.defaultTaskPriority,
		});

		this.addRoleField(lines, "due", { type: "date" });
		this.addRoleField(lines, "scheduled", { type: "date" });
		this.addRoleField(lines, "contexts", {
			type: "list",
			items: { type: "string" },
		});
		this.addRoleField(lines, "projects", {
			type: "list",
			items: { type: "link" },
			description: uiData("Wikilinks to related project notes.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "timeEstimate", {
			type: "integer",
			min: 0,
			description: uiData("Estimated time in minutes.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "completedDate", { type: "date" });
		this.addRoleField(lines, "dateCreated", {
			type: "datetime",
			required: true,
			generated: "now",
		});
		this.addRoleField(lines, "dateModified", {
			type: "datetime",
			generated: "now_on_write",
		});
		this.addRoleField(lines, "recurrence", { type: "string" });
		this.addRoleField(lines, "recurrenceAnchor", {
			type: "enum",
			values: ["scheduled", "completion"],
			default: "scheduled",
		});
		this.addRoleField(lines, "occurrenceMaterialization", {
			type: "enum",
			values: ["manual", "on_completion", "rolling"],
			default: "manual",
			description: uiData("How occurrence task notes are materialized for a recurring parent task.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "occurrenceNextTrigger", {
			type: "enum",
			values: ["completion", "completion_or_skip"],
			default: "completion",
			description: uiData("Which occurrence state changes should materialize the next occurrence.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "occurrenceTemplate", {
			type: "link",
			description: uiData("Optional template note used when materializing occurrences.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "occurrencePastHorizon", {
			type: "string",
			description: uiData("ISO 8601 duration controlling rolling materialization before today.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "occurrenceFutureHorizon", {
			type: "string",
			description: uiData("ISO 8601 duration controlling rolling materialization after today.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "recurrenceParent", {
			type: "link",
			description: uiData("Parent recurring task for a materialized occurrence note.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addRoleField(lines, "occurrenceDate", {
			type: "date",
			description: uiData("Target recurrence date for a materialized occurrence note.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});
		this.addField(lines, "tags", { type: "list", items: { type: "string" }, tn_role: "tags" });

		// Complex nested fields
		this.addRoleField(lines, "timeEntries", {
			type: "list",
			items: {
				type: "object",
				fields: {
					startTime: { type: "datetime" },
					endTime: { type: "datetime" },
					description: { type: "string" },
					duration: { type: "integer" },
				},
			},
		});

		this.addRoleField(lines, "reminders", {
			type: "list",
			items: {
				type: "object",
				fields: {
					id: { type: "string", required: true },
					type: { type: "enum", values: ["absolute", "relative"] },
					description: { type: "string" },
					relatedTo: {
						type: "enum",
						values: ["due", "scheduled"],
						description: uiData("Field the reminder is relative to (e.g. 'due').", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
					},
					offset: {
						type: "string",
						description: uiData("ISO 8601 duration offset (e.g. '-PT1H').", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
					},
					absoluteTime: { type: "datetime" },
				},
			},
			description: uiData("Reminder objects with id, type, offset, etc.", "Stable English MDBASE schema/documentation data; never depend on UI locale"),
		});

		this.addRoleField(lines, "blockedBy", {
			type: "list",
			items: {
				type: "object",
				fields: {
					uid: { type: "link", required: true },
					reltype: { type: "string" },
					gap: { type: "string" },
				},
			},
		});

		this.addRoleField(lines, "completeInstances", {
			type: "list",
			items: { type: "date" },
		});
		this.addRoleField(lines, "skippedInstances", {
			type: "list",
			items: { type: "date" },
		});
		this.addRoleField(lines, "icsEventId", {
			type: "list",
			items: { type: "string" },
		});
		this.addRoleField(lines, "googleCalendarEventId", { type: "string" });
		this.addRoleField(lines, "googleCalendarExceptionEventId", { type: "string" });
		this.addRoleField(lines, "googleCalendarExceptionOriginalScheduled", { type: "date" });
		this.addRoleField(lines, "googleCalendarMovedOriginalDates", {
			type: "list",
			items: { type: "date" },
		});

		// User-defined fields
		if (settings.userFields && settings.userFields.length > 0) {
			for (const uf of settings.userFields) {
				this.addField(lines, uf.key, this.mapUserFieldType(uf));
			}
		}

		// Portable TaskNotes extension settings. These are optional contract
		// fields, so older mdbase consumers can safely ignore them.
		lines.push("");
		lines.push("x-tasknotes:");
		lines.push("  nlp:");
		const nlpTriggers = settings.nlpTriggers?.triggers ?? [];
		if (nlpTriggers.length === 0) {
			lines.push("    triggers: []");
		} else {
			lines.push("    triggers:");
			for (const trigger of nlpTriggers) {
				lines.push(`      - property_id: ${yamlQuote(trigger.propertyId)}`);
				lines.push(`        trigger: ${yamlQuote(trigger.trigger)}`);
				lines.push(`        enabled: ${trigger.enabled === true}`);
			}
		}

		lines.push("---");
		lines.push("");
		lines.push("# Task");
		lines.push("");
		lines.push(uiData("This type definition describes the data schema for tasks managed by", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("[TaskNotes](https://github.com/callumalpass/tasknotes), an Obsidian plugin", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("for note-based task management.", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push("");
		lines.push(
			uiData("It conforms to [mdbase-spec](https://github.com/callumalpass/mdbase-spec) v0.2.0,", "Stable English MDBASE schema/documentation data; never depend on UI locale")
		);
		lines.push(uiData("a specification for typed markdown collections.", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push("");
		lines.push(uiData("TaskNotes also adds a non-standard `tn_role` field annotation on schema", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("fields. This maps each field to its TaskNotes semantic role so custom", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("frontmatter field names can still be interpreted consistently.", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("The status field also includes `tn_completed_values`, listing", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("which status values count as completed.", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push("");
		lines.push(
			uiData("This file is automatically generated from TaskNotes settings and should not be", "Stable English MDBASE schema/documentation data; never depend on UI locale")
		);
		lines.push(uiData("edited manually. Changes to TaskNotes settings (statuses, priorities, field", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push(uiData("mappings, user fields) will cause this file to be regenerated.", "Stable English MDBASE schema/documentation data; never depend on UI locale"));
		lines.push("");

		return lines.join("\n");
	}

	/**
	 * Delegate the v0.3 contract projection to @tasknotes/model. The plugin owns
	 * vault I/O and its legacy v0.2 writer; the package owns the portable v0.3
	 * config, data contract, schemas, lifecycle, and implementation binding.
	 */
	private buildTaskTypeDefV03(legacyCompatibility: boolean): string {
		return this.buildCanonicalMdbaseResources(DEFAULT_TYPES_FOLDER, legacyCompatibility)
			.typeDocument;
	}

	private buildCanonicalMdbaseResources(
		typesFolder: string,
		legacyCompatibility: boolean,
		typeName = "task",
		contractsFolder = DEFAULT_CONTRACTS_FOLDER
	): TaskNotesMdbaseResources {
		const settings = this.plugin.settings;
		const filenameFormat = settings.storeTitleInFilename
			? "title"
			: settings.taskFilenameFormat;
		const templatePath = settings.taskCreationDefaults?.bodyTemplate?.trim() ?? "";
		const occurrenceTemplatePath =
			settings.taskCreationDefaults?.occurrenceBodyTemplate?.trim() ?? "";

		const schemaParent = contractsFolder.split("/").slice(0, -1).join("/");
		const resources = buildTaskNotesMdbaseResources({
			typeName,
			typesFolder,
			contractsFolder,
			schemasFolder: schemaParent ? `${schemaParent}/_schemas/tasknotes` : "_schemas/tasknotes",
			tasksFolder: settings.tasksFolder || "",
			legacyCompatibility,
			modelConfig: buildTaskNotesModelConfig(settings),
			path: { template: this.getFilenameTemplate() },
			title: {
				filenameFormat,
				...(filenameFormat === "custom"
					? { customFilenameTemplate: settings.customFilenameTemplate }
					: {}),
			},
			links: {
				writeFormat: settings.useFrontmatterMarkdownLinks ? "markdown" : "wikilink",
			},
			archive: {
				moveOnArchive: settings.moveArchivedTasks === true,
				...(settings.archiveFolder?.trim()
					? { folder: settings.archiveFolder.trim() }
					: {}),
			},
			templating: {
				enabled:
					settings.taskCreationDefaults?.useBodyTemplate === true &&
					templatePath.length > 0,
				templatePath,
				occurrenceEnabled:
					settings.taskCreationDefaults?.useOccurrenceBodyTemplate === true &&
					occurrenceTemplatePath.length > 0,
				occurrenceTemplatePath,
			},
		});
		const config = YAML.parseDocument(resources.configDocument);
		config.setIn(["settings", "explicit_type_keys"], ["mdbase_type"]);
		const corrected = removeGeneratedAnyLinkTargets(resources.typeDocument, resources.type);
		const upgraded = upgradeCanonicalDocument(corrected, TASKNOTES_CONTRACT_VERSION);
		const typeDocument = remapMdbaseTypeReferences(
			applyTaskExclusions(upgraded, settings.excludedFolders || ""),
			new Map([["task", typeName]]), [], true
		);
		const document = (source: string): string => {
			const resource = canonicalTaskNotesResources.find((entry) => entry.source === source);
			if (!resource) throw new Error(`Missing canonical TaskNotes resource: ${source}`);
			return resource.document;
		};
		return {
			...resources,
			configDocument: addAppCollectionConfig(config.toString(), settings),
			paths: { ...resources.paths, contract: `${contractsFolder}/tasknotes.task/${TASKNOTES_CONTRACT_VERSION}.md` },
			typeDocument,
			type: parseMdbaseTaskTypeDocument(typeDocument).type,
			contractDocument: document(`contracts/tasknotes.task/${TASKNOTES_CONTRACT_VERSION}.md`),
			taskSchemaDocument: document(`schemas/tasknotes.task/${TASKNOTES_CONTRACT_VERSION}.schema.json`),
			bindingSchemaDocument: document(`schemas/tasknotes.task.binding/${TASKNOTES_CONTRACT_VERSION}.schema.json`),
		};
	}

	/**
	 * Add a field definition to the YAML lines array using multi-line format.
	 */
	private addField(lines: string[], name: string, def: FieldDef, indent = 2): void {
		const pad = " ".repeat(indent);
		lines.push(`${pad}${name}:`);
		this.writeFieldProps(lines, def, indent + 2);
	}

	/**
	 * Add a role-annotated field. Resolves the user-facing field name via
	 * FieldMapper and automatically sets `tn_role` so that mtn can discover
	 * which role each field plays regardless of its actual name.
	 */
	private addRoleField(
		lines: string[],
		internalName: keyof FieldMapping,
		def: FieldDef,
		indent = 2
	): void {
		const fieldName = this.plugin.fieldMapper.toUserField(internalName);
		this.addField(lines, fieldName, { ...def, tn_role: internalName }, indent);
	}

	/**
	 * Write field properties as indented YAML lines.
	 */
	private writeFieldProps(lines: string[], def: FieldDef, indent: number): void {
		const pad = " ".repeat(indent);
		lines.push(`${pad}type: ${def.type}`);

		if (def.required) {
			lines.push(`${pad}required: true`);
		}
		if (def.generated) {
			lines.push(`${pad}generated: ${def.generated}`);
		}
		if (def.values) {
			lines.push(`${pad}values: [${def.values.map(yamlQuote).join(", ")}]`);
		}
		if (def.tn_completed_values && def.tn_completed_values.length > 0) {
			lines.push(
				`${pad}tn_completed_values: [${def.tn_completed_values.map(yamlQuote).join(", ")}]`
			);
		}
		if (def.default !== undefined) {
			lines.push(`${pad}default: ${yamlQuote(def.default)}`);
		}
		if (def.min !== undefined) {
			lines.push(`${pad}min: ${def.min}`);
		}
		if (def.description) {
			lines.push(`${pad}description: ${yamlQuote(def.description)}`);
		}
		if (def.tn_role) {
			lines.push(`${pad}tn_role: ${def.tn_role}`);
		}
		if (def.items) {
			if (def.items.type === "object" && def.items.fields) {
				lines.push(`${pad}items:`);
				lines.push(`${pad}  type: object`);
				lines.push(`${pad}  fields:`);
				for (const [fieldName, fieldDef] of Object.entries(def.items.fields)) {
					this.addField(lines, fieldName, fieldDef, indent + 4);
				}
			} else {
				lines.push(`${pad}items:`);
				lines.push(`${pad}  type: ${def.items.type}`);
			}
		}
	}

	/**
	 * Map a user-defined field type to an mdbase-spec field definition.
	 */
	private mapUserFieldType(uf: UserMappedField): FieldDef {
		switch (uf.type) {
			case "text":
				return { type: "string" };
			case "number":
				return { type: "number" };
			case "date":
				return { type: "date" };
			case "boolean":
				return { type: "boolean" };
			case "list":
				return { type: "list", items: { type: "string" } };
			default:
				return { type: "string" };
		}
	}

	/**
	 * Add match rules based on task identification settings.
	 * Matching should be based on tag or frontmatter key/value, not folder location.
	 */
	private addMatchRules(lines: string[]): void {
		const settings = this.plugin.settings;

		if (settings.taskIdentificationMethod === "property") {
			const propertyName = settings.taskPropertyName?.trim();
			const propertyValue = settings.taskPropertyValue?.trim();

			// Fall back to tag matching when property mode is enabled without a key.
			if (!propertyName) {
				this.addTagMatchRule(lines);
				return;
			}

			lines.push("  where:");
			lines.push(`    ${yamlKey(propertyName)}:`);

			if (propertyValue) {
				lines.push(`      eq: ${yamlScalar(propertyValue)}`);
			} else {
				lines.push("      exists: true");
			}

			return;
		}

		this.addTagMatchRule(lines);
	}

	/**
	 * Match tasks by configured task tag.
	 */
	private addTagMatchRule(lines: string[]): void {
		const taskTag = this.plugin.settings.taskTag?.trim() || "task";
		lines.push("  where:");
		lines.push("    tags:");
		lines.push(`      contains: ${yamlQuote(taskTag)}`);
	}

	/**
	 * Build a best-effort mdbase path_pattern from TaskNotes folder + filename settings.
	 * TaskNotes supports richer templating than mdbase, so unknown variables are kept
	 * as placeholders and resolved by compatible clients when possible.
	 */
	private buildPathPattern(): string {
		const folderTemplate = this.toMdbaseTemplate(this.plugin.settings.tasksFolder || "");
		const filenameTemplate = this.getFilenameTemplate();
		const filenamePatternRaw =
			this.toMdbaseTemplate(filenameTemplate) ||
			`{${this.plugin.fieldMapper.toUserField("title")}}`;
		const filenamePattern = filenamePatternRaw.endsWith(".md")
			? filenamePatternRaw
			: `${filenamePatternRaw}.md`;

		if (!folderTemplate) {
			return filenamePattern;
		}
		return `${folderTemplate}/${filenamePattern}`;
	}

	private getFilenameTemplate(): string {
		const settings = this.plugin.settings;
		if (settings.storeTitleInFilename || settings.taskFilenameFormat === "title") {
			return "{{title}}";
		}

		switch (settings.taskFilenameFormat) {
			case "timestamp":
				return "{{timestamp}}";
			case "uuid":
				return "{{uuid}}";
			case "custom":
				return settings.customFilenameTemplate?.trim() || "{{title}}";
			case "zettel":
			default:
				return "{{zettel}}";
		}
	}

	private toMdbaseTemplate(template: string): string {
		const raw = (template || "").trim();
		if (!raw) return "";

		const variableMap = this.getPathVariableMap();
		const converted = raw.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (_match, a, b) => {
			const key = String(a ?? b);
			const mapped = variableMap[key] || key;
			return `{${mapped}}`;
		});

		return converted
			.replace(/\\/g, "/")
			.replace(/\/+/g, "/")
			.replace(/^\/+|\/+$/g, "");
	}

	private getPathVariableMap(): Record<string, string> {
		const fm = this.plugin.fieldMapper;
		return {
			title: fm.toUserField("title"),
			priority: fm.toUserField("priority"),
			status: fm.toUserField("status"),
			dueDate: fm.toUserField("due"),
			scheduledDate: fm.toUserField("scheduled"),
			due: fm.toUserField("due"),
			scheduled: fm.toUserField("scheduled"),
		};
	}
}

function getSpecFamily(specVersion: unknown): SupportedSpecFamily | null {
	if (typeof specVersion !== "string") {
		return null;
	}
	if (/^0\.2\.\d+(?:[-+].*)?$/.test(specVersion)) {
		return "v0.2";
	}
	if (/^0\.3\.\d+(?:[-+].*)?$/.test(specVersion)) {
		return "v0.3";
	}
	return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringValues(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (!Array.isArray(value)) return [];
	return value.filter((entry): entry is string => typeof entry === "string");
}

function uniqueStrings(values: string[]): string[] {
	return [...new Set(values.filter((value) => value.length > 0))];
}

function formatDiagnostic(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	try {
		return JSON.stringify(error) ?? "Unknown error";
	} catch {
		return "Unknown error";
	}
}

function extractSafeBackupFolder(value: unknown): string | null {
	if (!isRecord(value) || typeof value.backupFolder !== "string") {
		return null;
	}
	if (
		!value.backupFolder.startsWith(`${MDBASE_MIGRATION_BACKUP_FOLDER}/`) ||
		!isSafeVaultPath(value.backupFolder)
	) {
		return null;
	}
	return value.backupFolder;
}

function parseMigrationJournal(value: unknown): MigrationJournal {
	if (!isRecord(value) || typeof value.backupFolder !== "string") {
		throw new Error("The pending migration record is malformed.");
	}
	if (
		!value.backupFolder.startsWith(`${MDBASE_MIGRATION_BACKUP_FOLDER}/`) ||
		!isSafeVaultPath(value.backupFolder)
	) {
		throw new Error("The pending migration backup path is unsafe.");
	}
	const parseEntries = (entries: unknown, label: string): FileSnapshot[] => {
		if (!Array.isArray(entries)) throw new Error(`The pending migration ${label} are malformed.`);
		return entries.map((entry) => {
			if (
				!isRecord(entry) ||
				typeof entry.path !== "string" ||
				!isSafeVaultPath(entry.path) ||
				(entry.content !== null && typeof entry.content !== "string")
			) {
				throw new Error(`The pending migration ${label} contain an unsafe entry.`);
			}
			return { path: entry.path, content: entry.content };
		});
	};
	const snapshots = parseEntries(value.snapshots, "snapshots");
	const intendedWrites = parseEntries(value.intendedWrites, "writes");
	const snapshotPaths = snapshots.map(({ path }) => path);
	const intendedPaths = intendedWrites.map(({ path }) => path);
	if (
		new Set(snapshotPaths).size !== snapshotPaths.length ||
		new Set(intendedPaths).size !== intendedPaths.length ||
		snapshotPaths.length !== intendedPaths.length ||
		snapshotPaths.some((path) => !intendedPaths.includes(path)) ||
		!snapshotPaths.includes("mdbase.yaml") ||
		snapshotPaths.includes(MDBASE_MIGRATION_PENDING_PATH)
	) {
		throw new Error("The pending migration file set is invalid.");
	}
	const sourceConfig = parseJournalConfig(
		snapshots.find(({ path }) => path === "mdbase.yaml")?.content
	);
	const migratedConfig = parseJournalConfig(
		intendedWrites.find(({ path }) => path === "mdbase.yaml")?.content
	);
	const typesFolder = normalizeJournalFolder(sourceConfig.settings?.types_folder) ??
		DEFAULT_TYPES_FOLDER;
	const contractsFolder = normalizeJournalFolder(migratedConfig.settings?.contracts_folder) ??
		DEFAULT_CONTRACTS_FOLDER;
	const requiredPaths = ["mdbase.yaml", `${typesFolder}/task.md`];
	// Present when the migration updated a schema an earlier TaskNotes wrote,
	// and in every journal from 5.0.0-beta.7 and earlier.
	const schemaPaths = [
		"_schemas/tasknotes/tasknotes-task.schema.json",
		"_schemas/tasknotes/tasknotes-task-binding.schema.json",
	];
	// Journals from earlier releases hold the unversioned contract; rc.6 writes a
	// versioned contract, the settings support resources and the settings record.
	const legacyContract = `${contractsFolder}/tasknotes.task.md`;
	const settingsPaths = [
		APP_SETTINGS_RECORD_PATH,
		LEGACY_APP_SETTINGS_RECORD_PATH,
		...appSettingsSupportResources(contractsFolder, typesFolder).map(({ path }) => path),
	];
	const versionedContract = /^tasknotes\.task\/[^/]+\.md$/;
	const allowed = (path: string) =>
		requiredPaths.includes(path) ||
		schemaPaths.includes(path) ||
		path === legacyContract ||
		settingsPaths.includes(path) ||
		(path.startsWith(`${contractsFolder}/`) && versionedContract.test(path.slice(contractsFolder.length + 1)));
	const contracts = snapshotPaths.filter(
		(path) => path === legacyContract || (path.startsWith(`${contractsFolder}/`) && versionedContract.test(path.slice(contractsFolder.length + 1)))
	);
	if (
		requiredPaths.some((path) => !snapshotPaths.includes(path)) ||
		contracts.length !== 1 ||
		snapshotPaths.some((path) => !allowed(path))
	) {
		throw new Error("The pending migration includes files outside TaskNotes metadata.");
	}
	return { backupFolder: value.backupFolder, snapshots, intendedWrites };
}

function parseJournalConfig(content: string | null | undefined): MdbaseYamlConfig {
	if (typeof content !== "string") throw new Error("The pending migration config is missing.");
	const parsed = YAML.parse(content) as unknown;
	if (!isRecord(parsed)) throw new Error("The pending migration config is malformed.");
	return parsed;
}

function normalizeJournalFolder(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!isSafeVaultPath(trimmed)) return null;
	const normalized = normalizePath(trimmed);
	return isSafeVaultPath(normalized) ? normalized : null;
}

function isSafeVaultPath(path: string): boolean {
	return (
		path.length > 0 &&
		!path.startsWith("/") &&
		path !== "." &&
		path !== ".." &&
		!path.startsWith("../") &&
		!path.includes("/../")
	);
}

function hasTaskNotesImplementation(type: Record<string, unknown>): boolean {
	return (
		Array.isArray(type.implements) &&
		type.implements.some(
			(implementation) =>
				isRecord(implementation) &&
				implementation.contract === "tasknotes.task" &&
				implementation.version === TASKNOTES_CONTRACT_VERSION
		)
	);
}

/**
 * Internal type for field definitions used during YAML generation.
 */
interface FieldDef {
	type: string;
	required?: boolean;
	generated?: string;
	values?: string[];
	tn_completed_values?: string[];
	default?: string;
	min?: number;
	description?: string;
	tn_role?: string;
	items?: {
		type: string;
		fields?: Record<string, FieldDef>;
	};
}

/**
 * Quote a string value for YAML output. Always double-quotes to handle
 * special characters safely.
 */
function yamlQuote(value: string): string {
	const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
	return `"${escaped}"`;
}

/**
 * Quote a YAML key to safely handle special characters.
 */
function yamlKey(value: string): string {
	return yamlQuote(value);
}

/**
 * Format scalar values for YAML, coercing boolean-like strings to booleans.
 */
function yamlScalar(value: string): string {
	const lower = value.toLowerCase();
	if (lower === "true" || lower === "false") {
		return lower;
	}
	return yamlQuote(value);
}

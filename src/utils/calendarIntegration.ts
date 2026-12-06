import { Platform } from "obsidian";
import type { ICSIntegrationSettings, TaskNotesSettings } from "../types/settings";

type MobileCalendarSettings = Pick<TaskNotesSettings, "disableCalendarOnMobile">;
type AutoExportSettings = Pick<ICSIntegrationSettings, "enableAutoExport" | "disableAutoExportOnMobile">;

export function isCalendarIntegrationDisabledOnMobile(
	settings: MobileCalendarSettings,
	isMobile: boolean = Platform.isMobile
): boolean {
	return isMobile && settings.disableCalendarOnMobile;
}

/** Whether scheduled ICS exports should run on this device. Manual exports are not affected. */
export function isAutoExportActive(
	settings: AutoExportSettings,
	isMobile: boolean = Platform.isMobile
): boolean {
	return settings.enableAutoExport && !(isMobile && settings.disableAutoExportOnMobile);
}

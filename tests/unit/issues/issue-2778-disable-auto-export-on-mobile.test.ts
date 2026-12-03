import { Platform } from "obsidian";
import { AutoExportService } from "../../../src/services/AutoExportService";
import { SettingsLifecycleService } from "../../../src/services/SettingsLifecycleService";
import type { TaskInfo } from "../../../src/types";
import { control, page, settingsFixture } from "../../helpers/native-settings";

const setting = "icsIntegration.disableAutoExportOnMobile";
const task: TaskInfo = {
	title: "Pay rent",
	path: "tasks/pay-rent.md",
	due: "2026-12-04",
	dateCreated: "2026-12-01T00:00:00Z",
	status: "todo",
	tags: [],
	projects: [],
	contexts: [],
};

function exportFixture() {
	const { app, plugin, tab } = settingsFixture();
	const getAllTasks = jest.fn<Promise<TaskInfo[]>, []>().mockResolvedValue([task]);
	Object.assign(plugin, {
		cacheManager: { getAllTasks, updateConfig: jest.fn() },
		statusManager: { getCompletedStatuses: () => [], updateStatuses: jest.fn() },
		injectCustomStyles: jest.fn(),
		notifyDataChanged: jest.fn(),
	});
	Object.assign(plugin.emitter, { trigger: jest.fn() });
	Object.assign(plugin.fieldMapper, {
		updateMapping: jest.fn(),
		updateUserFields: jest.fn(),
		updateConfiguredValues: jest.fn(),
	});
	jest.spyOn(app.vault, "getName").mockReturnValue("Test vault");
	jest.spyOn(app.vault.adapter, "exists").mockResolvedValue(true);
	const write = jest.spyOn(app.vault.adapter, "write").mockResolvedValue(undefined);
	plugin.settings.icsIntegration.enableAutoExport = true;
	const service = new AutoExportService(plugin);
	plugin.autoExportService = service;
	return { plugin, tab, service, getAllTasks, write };
}

describe("Automatic ICS export on mobile", () => {
	const originalIsMobile = Platform.isMobile;

	beforeEach(() => jest.useFakeTimers());
	afterEach(() => {
		Object.assign(Platform, { isMobile: originalIsMobile });
		jest.useRealTimers();
	});

	test.each([
		{ isMobile: true, disabled: true, scheduled: false },
		{ isMobile: true, disabled: false, scheduled: true },
		{ isMobile: false, disabled: true, scheduled: true },
		{ isMobile: false, disabled: false, scheduled: true },
	])(
		"schedules=$scheduled when mobile=$isMobile and the toggle is $disabled",
		async ({ isMobile, disabled, scheduled }) => {
			Object.assign(Platform, { isMobile });
			const { plugin, service, write } = exportFixture();
			plugin.settings.icsIntegration.disableAutoExportOnMobile = disabled;

			service.start();

			expect(Boolean(service.getNextExportTime())).toBe(scheduled);
			await jest.advanceTimersByTimeAsync(60 * 60_000);
			expect(write).toHaveBeenCalledTimes(scheduled ? 1 : 0);
		}
	);

	test("the settings toggle stops and resumes mobile exports and keeps manual export working", async () => {
		Object.assign(Platform, { isMobile: true });
		const { plugin, tab, service, write } = exportFixture();
		const exportPage = page(tab.getSettingDefinitions(), "Automatic ICS export");
		expect(control(exportPage.items ?? [], setting).control.type).toBe("toggle");
		expect(tab.getControlValue(setting)).toBe(false);
		service.start();

		await tab.setControlValue(setting, true);

		expect(plugin.settings.icsIntegration.disableAutoExportOnMobile).toBe(true);
		expect(plugin.saveSettings).toHaveBeenCalled();
		expect(service.getNextExportTime()).toBeNull();
		await jest.advanceTimersByTimeAsync(60 * 60_000);
		expect(write).not.toHaveBeenCalled();
		await service.exportNow();
		expect(write).toHaveBeenCalledWith(
			"tasknotes-calendar.ics",
			expect.stringContaining("SUMMARY:Pay rent")
		);
		expect(service.getNextExportTime()).toBeNull();

		await tab.setControlValue(setting, false);
		expect(service.getNextExportTime()?.getTime()).toBe(Date.now() + 60 * 60_000);
		await jest.advanceTimersByTimeAsync(60 * 60_000);
		expect(write).toHaveBeenCalledTimes(2);
	});

	test("changing the toggle on desktop keeps the existing export time", async () => {
		Object.assign(Platform, { isMobile: false });
		const { tab, service } = exportFixture();
		tab.getSettingDefinitions();
		service.start();
		const nextExport = service.getNextExportTime();
		await jest.advanceTimersByTimeAsync(60_000);

		await tab.setControlValue(setting, true);

		expect(service.getNextExportTime()).toBe(nextExport);
	});

	test("a synced toggle change applies to the mobile schedule when settings are reloaded", async () => {
		Object.assign(Platform, { isMobile: true });
		const { plugin, service } = exportFixture();
		const syncedSettings = (disabled: boolean) => ({
			...plugin.settings,
			icsIntegration: {
				...plugin.settings.icsIntegration,
				disableAutoExportOnMobile: disabled,
			},
		});
		plugin.loadSettings = jest
			.fn()
			.mockImplementationOnce(() => {
				plugin.settings = syncedSettings(true);
			})
			.mockImplementationOnce(() => {
				plugin.settings = syncedSettings(false);
			});
		const lifecycle = new SettingsLifecycleService(plugin);
		service.start();

		await lifecycle.onExternalSettingsChange();
		expect(service.getNextExportTime()).toBeNull();

		await lifecycle.onExternalSettingsChange();
		expect(service.getNextExportTime()?.getTime()).toBe(Date.now() + 60 * 60_000);
	});

	test("an in-flight export cannot replace the schedule created by re-enabling mobile exports", async () => {
		Object.assign(Platform, { isMobile: true });
		const { tab, service, getAllTasks, write } = exportFixture();
		tab.getSettingDefinitions();
		let finishReading!: (tasks: TaskInfo[]) => void;
		getAllTasks.mockReturnValueOnce(
			new Promise((resolve) => {
				finishReading = resolve;
			})
		);
		service.start();
		await jest.advanceTimersByTimeAsync(60 * 60_000);
		expect(getAllTasks).toHaveBeenCalledTimes(1);
		expect(write).not.toHaveBeenCalled();

		await tab.setControlValue(setting, true);
		await tab.setControlValue(setting, false);
		const nextExport = service.getNextExportTime();
		await jest.advanceTimersByTimeAsync(60_000);
		finishReading([task]);
		await jest.advanceTimersByTimeAsync(0);
		expect(write).toHaveBeenCalledTimes(1);
		expect(service.getNextExportTime()).toBe(nextExport);

		await jest.advanceTimersByTimeAsync(60 * 60_000);
		expect(write).toHaveBeenCalledTimes(2);
	});
});

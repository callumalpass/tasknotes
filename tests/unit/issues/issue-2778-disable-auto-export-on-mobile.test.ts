/**
 * Issue #2778: Option to disable automatic ICS export on mobile
 *
 * @see https://github.com/callumalpass/tasknotes/issues/2778
 */

import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { Platform } from "../../helpers/obsidian-runtime";
import { DEFAULT_SETTINGS } from "../../../src/settings/defaults";
import { AutoExportService } from "../../../src/services/AutoExportService";
import { isAutoExportActive } from "../../../src/utils/calendarIntegration";
import type TaskNotesPlugin from "../../../src/main";
import type { ICSIntegrationSettings } from "../../../src/types/settings";

const originalIsMobile = Platform.isMobile;

function serviceWith(ics: Partial<ICSIntegrationSettings>) {
	const settings = {
		...DEFAULT_SETTINGS,
		icsIntegration: { ...DEFAULT_SETTINGS.icsIntegration, ...ics },
	};
	const plugin = { settings } as unknown as TaskNotesPlugin;
	return { service: new AutoExportService(plugin), settings };
}

describe("Issue #2778: Disable automatic ICS export on mobile", () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => {
		jest.useRealTimers();
		Platform.isMobile = originalIsMobile;
	});

	it("defaults to off so existing mobile exports keep running", () => {
		expect(DEFAULT_SETTINGS.icsIntegration.disableAutoExportOnMobile).toBe(false);
	});

	it.each([
		// enabled, disableOnMobile, isMobile, expected
		[false, false, false, false],
		[false, true, true, false],
		[true, false, false, true],
		[true, false, true, true],
		[true, true, false, true],
		[true, true, true, false],
	])(
		"enableAutoExport=%s disableAutoExportOnMobile=%s isMobile=%s -> %s",
		(enableAutoExport, disableAutoExportOnMobile, isMobile, expected) => {
			expect(
				isAutoExportActive({ enableAutoExport, disableAutoExportOnMobile }, isMobile)
			).toBe(expected);
		}
	);

	it("does not schedule exports on mobile when disabled there", () => {
		Platform.isMobile = true;
		const { service } = serviceWith({ enableAutoExport: true, disableAutoExportOnMobile: true });
		service.start();
		expect(service.getNextExportTime()).toBeNull();
		expect(jest.getTimerCount()).toBe(0);
	});

	it("still schedules exports on desktop with the mobile opt-out on", () => {
		Platform.isMobile = false;
		const { service } = serviceWith({ enableAutoExport: true, disableAutoExportOnMobile: true });
		service.start();
		expect(service.getNextExportTime()).toBeInstanceOf(Date);
		expect(jest.getTimerCount()).toBe(1);
		service.stop();
	});

	it("stops a running schedule when the opt-out is turned on while on mobile", () => {
		Platform.isMobile = true;
		const { service, settings } = serviceWith({ enableAutoExport: true });
		service.start();
		expect(jest.getTimerCount()).toBe(1);

		settings.icsIntegration.disableAutoExportOnMobile = true;
		service.start();
		expect(service.getNextExportTime()).toBeNull();
		expect(jest.getTimerCount()).toBe(0);
	});
});

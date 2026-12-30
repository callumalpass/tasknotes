import { expect, test } from '@playwright/test';
import { closeObsidian, launchObsidian } from '../obsidian';

test('startup removes legacy Google event index entries after confirmed deletion', async ({}, testInfo) => {
  const app = await launchObsidian();
  try {
    await app.page.waitForFunction(() =>
      Boolean((window as any).app.plugins.plugins.tasknotes?.taskCalendarSyncService)
    );
    const passes = await app.page.evaluate(async () => {
      const plugin = (window as any).app.plugins.plugins.tasknotes;
      const SyncService = plugin.taskCalendarSyncService.constructor;
      const originalData = await plugin.loadData();
      const eventIds = ['synthetic-deleted', 'synthetic-already-gone'];
      const connectionId = 'synthetic-connection';
      // Use the vault's real plugin-data storage with a provider that cannot make requests.
      const recoveryHost = {
        app: plugin.app,
        cacheManager: plugin.cacheManager,
        settings: {
          ...plugin.settings,
          googleCalendarExport: {
            ...plugin.settings.googleCalendarExport,
            enabled: true,
            syncOnTaskDelete: true,
            syncTimeblocks: false,
            targetCalendarId: 'primary',
          },
        },
        oauthService: { getConnection: async () => ({ connectionId }) },
        loadData: plugin.loadData.bind(plugin),
        loadPluginDataForSafeWrite: plugin.loadPluginDataForSafeWrite.bind(plugin),
        saveData: plugin.saveData.bind(plugin),
      };

      try {
        await plugin.saveData({
          ...originalData,
          googleCalendarDeletionQueue: [],
          googleCalendarSyncQueue: [],
          googleCalendarTimeblockEventIndex: [],
          googleCalendarTimeblockSyncQueue: [],
          googleCalendarEventIndex: eventIds.map(eventId => ({
            taskPath: `synthetic-2882/${eventId}.md`,
            calendarId: 'primary',
            eventId,
            updatedAt: 1,
          })),
        });

        const passes = [];
        for (let startup = 0; startup < 2; startup++) {
          const deletes: string[] = [];
          const sync = new SyncService(recoveryHost, {
            getAvailableCalendars: () => [{ id: 'primary' }],
            deleteEvent: async (_calendarId: string, eventId: string) => {
              deletes.push(eventId);
              if (eventId === 'synthetic-already-gone') {
                throw Object.assign(new Error('Synthetic event is gone'), { status: 410 });
              }
            },
          });
          try {
            await sync.processStartupRecovery();
            const data = await plugin.loadData();
            passes.push({
              deletes,
              index: data.googleCalendarEventIndex.map((entry: { eventId: string }) => entry.eventId),
              queue: data.googleCalendarDeletionQueue.length,
            });
          } finally {
            sync.destroy();
          }
        }
        return passes;
      } finally {
        await plugin.saveData(originalData);
      }
    });
    await testInfo.attach('startup persistence', {
      body: JSON.stringify(passes, null, 2),
      contentType: 'application/json',
    });
    expect(passes).toEqual([
      { deletes: ['synthetic-deleted', 'synthetic-already-gone'], index: [], queue: 0 },
      { deletes: [], index: [], queue: 0 },
    ]);
  } finally {
    await closeObsidian(app);
  }
});

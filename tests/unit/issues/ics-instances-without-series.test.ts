import { ICSSubscriptionService } from '../../../src/services/ICSSubscriptionService';
import type { ICSEvent } from '../../../src/types';

jest.mock('obsidian', () => ({ Notice: jest.fn(), requestUrl: jest.fn(), TFile: jest.fn() }));
jest.mock('ical.js', () => jest.requireActual('../../../node_modules/ical.js/dist/ical.es5.cjs'));

describe('ICS instances whose recurring series is not in the feed', () => {
	const service = new ICSSubscriptionService({} as any);
	const parse = (lines: string[]) => (service as unknown as {
		parseICS(data: string, subscriptionId: string): ICSEvent[];
	}).parseICS(['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n'), 'sub');
	const instance = (uid: string, id: string, start: string, end: string, ...rest: string[]) => [
		'BEGIN:VEVENT', `UID:${uid}`, `RECURRENCE-ID${id}`, `DTSTART${start}`, `DTEND${end}`, ...rest, 'END:VEVENT',
	];

	beforeEach(() => {
		jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-12-01T00:00:00Z').getTime());
	});
	afterEach(() => jest.restoreAllMocks());

	it('shows every occurrence of a Google free/busy feed', () => {
		const events = parse([
			...instance('series', ':20261211T090000Z', ':20261211T090000Z', ':20261211T100000Z', 'SUMMARY:Busy'),
			...instance('series', ':20261218T090000Z', ':20261218T113000Z', ':20261218T123000Z', 'SUMMARY:Busy'),
			...instance('days', ';VALUE=DATE:20261224', ';VALUE=DATE:20261224', ';VALUE=DATE:20261225', 'SUMMARY:Busy'),
		]);
		expect(events.map(({ start, end, allDay }) => [start, end, allDay])).toEqual([
			['2026-12-11T09:00:00.000Z', '2026-12-11T10:00:00.000Z', false],
			['2026-12-18T11:30:00.000Z', '2026-12-18T12:30:00.000Z', false],
			['2026-12-24', '2026-12-25', true],
		]);
		expect(new Set(events.map((e) => e.id)).size).toBe(3);
		expect(events.map((e) => e.recurringEventId)).toEqual(['sub-series', 'sub-series', 'sub-days']);
	});

	it('uses the same event ID as an occurrence expanded from its series', () => {
		const zone = ';TZID=Europe/Berlin';
		const moved = instance('series', `${zone}:20261210T090000`, `${zone}:20261210T140000`, `${zone}:20261210T150000`, 'SUMMARY:Moved');
		const series = [
			'BEGIN:VEVENT', 'UID:series', `DTSTART${zone}:20261203T090000`, `DTEND${zone}:20261203T100000`,
			'RRULE:FREQ=WEEKLY;COUNT=2', 'SUMMARY:Weekly', 'END:VEVENT',
		];
		const [alone] = parse(moved);
		const events = parse([...moved, ...series]);
		expect(alone).toMatchObject({ title: 'Moved', start: '2026-12-10T13:00:00.000Z' });
		expect(events.map((e) => e.title)).toEqual(['Weekly', 'Moved']);
		expect(events[1]).toEqual(alone);
	});

	it('keeps cancelled and declined instances hidden', () => {
		const slot = ':20261211T090000Z';
		const end = ':20261211T100000Z';
		const events = parse([
			'X-WR-CALNAME:owner@example.com',
			...instance('cancelled', slot, slot, end, 'STATUS:CANCELLED'),
			...instance('declined', slot, slot, end, 'ATTENDEE;PARTSTAT=DECLINED:mailto:owner@example.com'),
			...instance('accepted', slot, slot, end, 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:owner@example.com', 'SUMMARY:Invited once'),
		]);
		expect(events.map((e) => e.title)).toEqual(['Invited once']);
	});
});

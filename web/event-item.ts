// What Add to calendar (web/cal-sheet.ts) gets for an event (moved out of web/app.js, #191). Pure: test/event-item.test.mjs.
import type { CalItem } from './cal-sheet';
import type { SkellyEvent } from './types';
import { nextOn } from './events-ui.js';
import { eventHours } from './times.ts';

/** An event: its hours when it is a single day (a listed-days pop-up: its next day), otherwise the whole days it runs, with each day's hours in the details. */
export function eventCalItem(ev: SkellyEvent, today: string, tz: string): CalItem {
  const listed = !!ev.dates?.length, runs = !listed && !!ev.endDate && ev.endDate !== ev.startDate;
  return {
    title: ev.title, date: listed ? nextOn(ev, today) ?? ev.startDate : ev.startDate, endDate: listed ? undefined : ev.endDate, start: ev.startTime, end: ev.endTime, tz,
    location: ev.venue ?? '', url: ev.sourceUrl ?? '',
    details: [runs && ev.startTime ? `${eventHours(ev)} each day` : '', ev.price ?? ''].filter(Boolean).join(' · '),
  };
}

// Add to calendar (moved out of web/app.js, #191): each "+ Calendar" button names an item kept
// here (a session on its day); the sheet it opens offers Google Calendar (a filled-in link) and
// Apple Calendar / other (an .ics file). Something that runs for days asks which day and what time
// they plan to go, so the calendar gets that visit and not a week-long block.
import { googleCalendarUrl, icsFile, icsName, visitItem } from './calendar.js';
import { drawCalOpts, drawCalPick } from './components/Sheets';
import { openSheet } from './sheets';

export type CalItem = { title: string; date: string; endDate?: string; start?: string; end?: string; tz: string; location: string; url: string; details: string };
export type CalSheetCtx = {
  today: () => string;
  /** The day the page is showing, when it's a single day (YYYY-MM-DD), else null. */
  pickedDay: () => string | null;
  fmtDate: (iso: string) => string;
  fmtT: (t?: string) => string;
};
const $ = (id: string) => document.getElementById(id)!;
// An iPhone or iPad opens a calendar file straight into "Add to Calendar"; elsewhere it is saved as a file to open.
export const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const fileOf = (item: CalItem, uid: string) => `data:text/calendar;charset=utf-8,${encodeURIComponent(icsFile(item, { uid } as { now?: Date }))}`;

export function createCalSheet(ctx: CalSheetCtx) {
  const items = new Map<string, CalItem>();
  let pick: { key: string; date: string; time: string; min: string; max: string } | null = null;

  /** Point the two calendar links at the picked visit, and say what will be added. */
  function links() {
    const item = pick && items.get(pick.key);
    if (!pick || !item) return;
    const it = visitItem(item, pick.date, pick.time);
    drawCalOpts($('calOpts'), { google: googleCalendarUrl(it), file: fileOf(it, `${pick.key}:${pick.date}`), download: IOS ? null : icsName(item.title) });
    drawCalPick($('calPick'), { min: pick.min, max: pick.max, date: pick.date, time: pick.time,
      note: `Adds ${ctx.fmtDate(pick.date)}${it.start ? `, ${ctx.fmtT(it.start)}–${ctx.fmtT(it.end)}` : ', all day'}. It runs ${ctx.fmtDate(item.date)} to ${ctx.fmtDate(item.endDate!)}.` });
  }

  $('calPick').addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (!pick) return;
    if (t.id === 'calDay' && t.value >= pick.min && t.value <= pick.max) pick.date = t.value;
    if (t.id === 'calTime') pick.time = t.value;
    links();
  });

  return {
    /** Keep an item under a key, for a button with data-cal="<key>". */
    register(key: string, item: CalItem) { items.set(key, item); },
    open(key: string, opener?: Element | null) {
      const item = items.get(key);
      if (!item) return;
      $('calSheetWhat').textContent = item.title;
      const run = !!item.endDate && item.endDate !== item.date;
      pick = null;
      if (run) {
        const today = ctx.today(), end = item.endDate!;
        const first = item.date > today ? item.date : today <= end ? today : end;
        const day = ctx.pickedDay() ?? today;
        pick = { key, date: day >= first && day <= end ? day : first, time: item.start ?? '', min: first, max: end };
      }
      $('calPick').hidden = !run;
      drawCalPick($('calPick'), pick ? { min: pick.min, max: pick.max, date: pick.date, time: pick.time, note: '' } : null);
      drawCalOpts($('calOpts'), { google: googleCalendarUrl(item), file: fileOf(item, key), download: IOS ? null : icsName(item.title) });
      if (run) links();
      openSheet('calSheet', opener);
    },
  };
}

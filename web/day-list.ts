// Draws the Sports tab's day (#dayTitle, #list) and, for a range of days (#350), each later day's
// list under the first (moved out of web/app.js, #191). What each list says is day-sessions.ts.
import { drawSessionsList, type SessionsListProps } from './components/SessionsList';
import { dayHeading, type DaySessions } from './day-sessions.ts';

type List = Extract<SessionsListProps, { status: 'list' }>;
export type DayListCtx = {
  sessions: DaySessions;
  today: () => string;
  /** The days picked, first one first. */
  days: () => string[];
  /** Containers for the days after the first (web/sports-when.tsx). */
  more: (n: number) => { title: HTMLElement; list: HTMLElement }[];
  /** "Sign-ups closing today", over today's list. */
  headsUp: () => List['headsUp'];
  act: List['act'];
};

export function createDayList(ctx: DayListCtx) {
  const $ = (id: string) => document.getElementById(id)!;
  return {
    render() {
      const days = ctx.days();
      [{ title: $('dayTitle'), list: $('list') }, ...ctx.more(days.length - 1)].forEach((el, i) => {
        el.title.textContent = dayHeading(days[i], ctx.today());
        drawSessionsList(el.list, { ...ctx.sessions.list(days[i]), headsUp: days[i] === ctx.today() ? ctx.headsUp() : null, act: ctx.act });
      });
    },
    /** No schedule: a city just picked is still loading (`city`), or its file failed. */
    without(p: Exclude<SessionsListProps, { status: 'list' }>) {
      ctx.more(0);
      $('dayTitle').textContent = dayHeading(ctx.days()[0], ctx.today());
      drawSessionsList($('list'), p);
    },
  };
}

// The next dates a newly added source found, under "Added …" in the Add a source sheet: shown so
// the person sees it found the right one. Part of web/add-source-form.ts, loaded on the first tap.
import { mount } from './mount';

export type AddUpcoming = { date: string; venue: string; startTime?: string; endTime?: string };
const dayLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const clock = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`; };

export const drawAddNext = (el: HTMLElement, list: AddUpcoming[]) => mount(
  <>
    {list.map((u) => (
      <li key={`${u.date}${u.venue}`}><small>{dayLabel(u.date).toUpperCase()}</small>{u.venue}{u.startTime ? ` · ${clock(u.startTime)}${u.endTime ? `–${clock(u.endTime)}` : ''}` : ''}</li>
    ))}
  </>, el);

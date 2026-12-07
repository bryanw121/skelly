// The revamp's line icons (24×24, stroke), one place for every screen (#249).
export const ICON = {
  events: 'M4 7h16v13H4zM4 11h16M9 3v4M15 3v4',
  sports: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 3c-2 4-2 8 0 9s6 1 8 4M12 12c-4 1-7 0-9-3',
  map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z',
  caret: 'M6 9l6 6 6-6',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-3.5-3.5',
  filters: 'M4 6h16M7 12h10M10 18h4',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7v5l3 2',
  directions: 'M3 11l18-8-8 18-2-8-8-2z',
  calendar: 'M4 7h16v13H4zM4 11h16M9 3v4M15 3v4M12 14v4M10 16h4',
  share: 'M12 3v12M7 8l5-5 5 5M5 14v6h14v-6',
  locate: 'M12 2v3M12 19v3M2 12h3M19 12h3M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  volleyball: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 3c-2 4-2 8 0 9s6 1 8 4M12 12c-4 1-7 0-9-3',
  pickleball: 'M8 3a6 6 0 0 1 6 6l-6 6a6 6 0 0 1-6-6 6 6 0 0 1 6-6zM12 13l7 7M18 3a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  ice_skating: 'M5 4h6v8l7 2a2 2 0 0 1 1 2v2H5zM4 21h17M8 18v3M16 18v3',
} as const;

export function Icon({ d, size = 24, fill = false, sw = 2 }: { d: string; size?: number; fill?: boolean; sw?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" stroke-width={sw} stroke-linecap="round" stroke-linejoin="round"><path d={d} /></svg>
  );
}

// 📅 Pick days (components/DayPicker.tsx), for Events and Sports: loaded with its first tap. When that
// download fails nothing opens, and the next tap asks again.
import type { DayPickerProps } from './components/DayPicker';
import { createImport } from './retry.ts';

const code = createImport(() => import('./components/DayPicker'));
export const openDayPicker = (p: DayPickerProps, opener: HTMLElement) => void code().then((m) => m.openDayPicker(p, opener), () => {});

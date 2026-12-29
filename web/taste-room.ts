// How much room the top of Events keeps before web/taste.ts is here, so the list below doesn't jump
// under a thumb when it draws: this small check is all of it that's in the first download.
/** 'picks': a row is likely (they saved, went to or picked something); 'start': "What are you into?"; null: neither. */
export function tasteRoom(storage: () => Pick<Storage, 'getItem'> = () => localStorage): 'picks' | 'start' | null {
  try {
    const s = JSON.parse(storage().getItem('skelly.picks') || '{}'), saved = JSON.parse(storage().getItem('skelly.saved') || '[]');
    if (s.added?.length || s.likes?.length > 1) return 'picks';
    return s.noStart || s.likes?.length || saved.length ? null : 'start';
  } catch { return null; }
}

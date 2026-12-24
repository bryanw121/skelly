// ♡: saves an event or a session, or takes it off Saved. One button for every list and the map.
import { Icon, ICON } from './Icons';

export function Heart({ on, title, onClick }: { on: boolean; title: string; onClick: () => void }) {
  return (
    <button type="button" class={`hm-heart${on ? ' on' : ''}`} data-ssave aria-pressed={on} aria-label={`${on ? 'Saved' : 'Save'}: ${title}`} onClick={onClick}>
      <Icon d={ICON.heart} size={22} fill={on} />
    </button>
  );
}

// The Leagues and Tournaments tabs (#programs), drawn live by Preact: sections (Closing this week,
// Open, a month, the rest of the state…) of program cards, and the loading, error and empty states.
// What each card says (a ProgramView) is web/programs.ts.
import { MapsLinks } from './MapsLinks';
import { mount } from './mount';

export type ProgramView = {
  key: string;
  dim: boolean; // closed or full
  kind: string; // "League · Sand · NAGVA"
  badge: string; // "5 days left", or ''
  title: string;
  org: string; // "ACES · Volleyworld · Round Rock"
  when: { bold: string; text: string } | null; // "Sundays" · "Sun, Nov 15 – Sun, Jan 10"
  prices: { amount: string; per: string }[]; // none: the sign-up page has it
  deadline: string;
  hot: boolean;
  signup: { url: string; label: string; aria: string } | null;
  divisions: { name: string; teams: string }[];
  notes: string[];
  place: { address: string; to: string } | null;
  source: string | null;
  checked: string; // "Checked 3 hr ago"
};
export type ProgramSection = { title: string; cls: string; cards: ProgramView[] };
export type ProgramsProps =
  | { status: 'loading'; noun: string }
  | { status: 'error'; noun: string; message: string }
  | { status: 'list'; sections: ProgramSection[]; empty: { lead: string; text: string } | null };

function ProgramCard({ p }: { p: ProgramView }) {
  return (
    <article class={`prog${p.dim ? ' dim' : ''}`}>
      <div class="p-top"><span class="p-kind">{p.kind}</span>{p.badge ? <span class="p-badge">{p.badge}</span> : null}</div>
      <h3 class="p-title">{p.title}</h3>
      <p class="p-org">{p.org}</p>
      {p.when ? <p class="p-when">{p.when.bold ? <b>{p.when.bold}</b> : null}{p.when.bold && p.when.text ? ' · ' : ''}{p.when.text}</p> : null}
      <div class="p-foot"><span class="p-price">{p.prices.length ? p.prices.map((x, i) => <>{i ? ' · ' : ''}<b>{x.amount}</b> {x.per}</>) : <span class="noprice">Price on the sign-up page</span>}</span><span class={`p-dl${p.hot ? ' hot' : ''}`}>{p.deadline}</span></div>
      {p.signup ? <div class="actions"><a class="signup" href={p.signup.url} target="_blank" rel="noopener" aria-label={p.signup.aria}>{p.signup.label} ↗</a></div> : null}
      <details class="more">
        <summary>Details</summary>
        {p.divisions.length ? <ul class="divs">{p.divisions.map((d) => <li><b>{d.name}</b>{d.teams ? ` · ${d.teams}` : ''}</li>)}</ul> : null}
        {p.notes.map((n) => <p class="note">{n}</p>)}
        {p.place ? <div class="location"><div>{p.place.address}</div><div class="actions"><MapsLinks to={p.place.to} /></div></div> : null}
        <div class="actions">{p.source ? <a class="src" href={p.source} target="_blank" rel="noopener">Source ↗</a> : null}<span class="note">{p.checked}</span></div>
      </details>
    </article>
  );
}

export function ProgramsList(p: ProgramsProps) {
  if (p.status === 'loading') return <p class="loading">Loading {p.noun}…</p>;
  if (p.status === 'error') return <div class="error">Couldn't load {p.noun}: {p.message}</div>;
  if (p.empty) return <div class="empty"><b>{p.empty.lead}</b> {p.empty.text}</div>;
  return (
    <>
      {p.sections.filter((s) => s.cards.length).map((s) => (
        <>
          <h2 class={`p-group ${s.cls}`}>{s.title}<span class="n">{s.cards.length}</span></h2>
          {s.cards.map((c) => <ProgramCard key={c.key} p={c} />)}
        </>
      ))}
    </>
  );
}

export const drawPrograms = (el: HTMLElement, p: ProgramsProps) => mount(<ProgramsList {...p} />, el);

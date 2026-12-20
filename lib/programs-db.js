// Leagues and tournaments in Skelly's database (db/migrations/0007_programs.sql), written after
// each programs build and read by /v1/programs (#330: vteam reads them with a partner key instead
// of GitHub Pages).
import { writeParts } from './city-parts-db.js';
import { byDeadline } from './programs/common.js';

const json = (v) => JSON.stringify(v);

/**
 * Write a programs feed ({ generatedAt, sources, programs }). Rows from a source that failed this
 * build are kept (its last good rows, as in the JSON); anything else no longer in the feed goes.
 */
export async function writePrograms(db, feed) {
  const at = new Date(feed.generatedAt).toISOString();
  const rows = [...new Map((feed.programs ?? []).filter((p) => p?.id && p.sport).map((p) => [p.id, p])).values()];
  const failed = (feed.sources ?? []).filter((s) => s && s.ok === false).map((s) => s.id);
  return db.begin(async (tx) => {
    const fresh = await tx.query('insert into program_feeds (generated_at) values ($1::text::timestamptz) on conflict do nothing returning generated_at', [at]);
    if (!fresh.length) return { skipped: true, generatedAt: at };
    if (rows.length) {
      await tx.query(
        `insert into programs (id, sport, region, state, data, updated_at)
         select r.id, r.data->>'sport', nullif(r.data->>'region', ''), nullif(r.data->>'state', ''), r.data, $2::text::timestamptz
         from jsonb_to_recordset($1::text::jsonb) as r(id text, data jsonb)
         on conflict (id) do update set sport = excluded.sport, region = excluded.region, state = excluded.state,
           data = excluded.data, updated_at = excluded.updated_at`,
        [json(rows.map((p) => ({ id: p.id, data: p }))), at],
      );
    }
    // An empty feed deletes nothing (a broken build mustn't empty the table).
    const deleted = rows.length ? await tx.query(
      `delete from programs where updated_at < $1::text::timestamptz
         and coalesce(data->>'source_id', '') not in (select jsonb_array_elements_text($2::text::jsonb)) returning id`,
      [at, json(failed)],
    ) : [];
    await tx.query("delete from program_feeds where generated_at < now() - interval '30 days'");
    return { generatedAt: at, programs: rows.length, deleted: deleted.length };
  });
}

/** A city's programs, plus statewide ones in its state, in the published file's order: { generatedAt, programs }. */
export async function queryPrograms(db, { region, state = null, sport = null }) {
  const [last] = await db.query('select max(generated_at) as generated_at from program_feeds');
  const rows = await db.query(
    `select data from programs
     where (region = $1::text or (region is null and state = $2::text)) and ($3::text is null or sport = $3::text)
     order by id`,
    [region, state, sport],
  );
  return { generatedAt: last?.generated_at ? new Date(last.generated_at).toISOString() : null, programs: rows.map((r) => r.data).sort(byDeadline) };
}

/** A city's state from its name ("Austin, TX" → "TX"), or null. */
export const stateOf = (city) => /,\s*([A-Z]{2})\s*$/.exec(city?.name ?? '')?.[1] ?? null;

/** scripts/programs.mjs's hook: write when DATABASE_URL is set. Never throws. */
export async function persistPrograms({ url, feed, parts = [], open, log = console.log }) {
  if (!url || !feed) return { skipped: true };
  let db;
  try {
    db = await open(url);
    const r = await writePrograms(db, feed);
    await writeParts(db, parts, feed.generatedAt); // its sources, for /v1/sources
    log(r.skipped ? `programs: ${r.generatedAt} already in the database` : `programs: wrote ${r.programs}, removed ${r.deleted}`);
    return { ok: true, ...r };
  } catch (e) {
    log(`programs: database write failed: ${String(e?.message ?? e).replace(/postgres(ql)?:\/\/\S+/g, '<url>')}`);
    return { ok: false, error: String(e?.message ?? e) };
  } finally { await db?.end?.(); }
}

// Says how much of its time limit a CI job used, and warns on the run's page past 70%, so a job
// that keeps growing is seen before `timeout-minutes` cancels it (Dec 20 2026: main's Linux test job
// went from 7 to 8.5 to over 10 minutes with nothing said). The job's first step writes JOB_STARTED.
// Usage: node scripts/job-time.mjs <timeout-minutes>
import { pathToFileURL } from 'node:url';

export function timeUsed(startedSec, nowSec, limitMin) {
  const used = Math.max(0, nowSec - startedSec);
  const share = used / (limitMin * 60);
  const text = `${(used / 60).toFixed(1)} of ${limitMin} minutes (${Math.round(share * 100)}%)`;
  return { share, line: share > 0.7 ? `::warning::This job used ${text} of its time limit: split it or speed it up before it gets cancelled.` : `Time used: ${text}.` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const limit = Number(process.argv[2]);
  const started = Number(process.env.JOB_STARTED);
  if (!limit || !started) console.log('::warning::job-time: no limit given or JOB_STARTED not set');
  else console.log(timeUsed(started, Math.floor(Date.now() / 1000), limit).line);
}

// A page that is a site's bot check, not the page asked for (#504, Dec 23): Hanovers' events page
// answered the watcher with SiteGround's "Please wait while your request is being verified…", and
// the watcher reported that as the session's page having changed. A bot check is a page that can't
// be read, never a change. Skelly doesn't get around one (no browser user agent, no solving it):
// the page is reported as unwatchable until the site answers again.

/** Words only a bot check or challenge page has, with whose page it is. Compared lowercased. */
export const BOT_CHECK_MARKERS = [
  ['please wait while your request is being verified', 'SiteGround'],
  ['/.well-known/sgcaptcha', 'SiteGround'],
  ['checking your browser before accessing', 'Cloudflare'],
  ['/cdn-cgi/challenge-platform/', 'Cloudflare'],
  ['attention required! | cloudflare', 'Cloudflare'],
  ['enable javascript and cookies to continue', 'Cloudflare'],
  ['_incapsula_resource', 'Imperva'],
  ['px-captcha', 'PerimeterX'],
  ['ddos-guard', 'DDoS-Guard'],
  ['verify you are human', 'a captcha'],
];

/** Whose bot check `page` (HTML or its text) is, or null when it is a real page. */
export function botCheck(page) {
  if (typeof page !== 'string' || !page) return null;
  const s = page.toLowerCase();
  const hit = BOT_CHECK_MARKERS.find(([words]) => s.includes(words));
  return hit ? hit[1] : null;
}

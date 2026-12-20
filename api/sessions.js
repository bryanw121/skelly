// GET /api/sessions is closed (#330). It handed out up to 60 days of every city's sessions with no
// key, no limit and no count. /v1/sessions has the same rows, behind the gate (api/v1.js). This
// answer stays so that anyone who still calls the old address reads where to go.
export const GONE = {
  error: 'This address is closed. Use /v1/sessions?city=&sport=&from=&to= instead.',
  docs: 'https://skellyevents.com/developers',
};

export default function handler(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'public, s-maxage=86400');
  res.statusCode = 410;
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(GONE));
}

// Pondsworth backend: AI lesson reading, saves, and Boss/Visitor sign-in.
// Secrets (set in Cloudflare): ANTHROPIC_API_KEY, BOSS_PASSWORD.  KV binding: SAVES.
const MODEL_DEFAULT = 'claude-sonnet-5-5';
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const enc = new TextEncoder();

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const bossToken = env => hmac(env.BOSS_PASSWORD || '', 'pondsworth-boss-v1');
async function isBoss(req, env) {
  if (!env.BOSS_PASSWORD) return false;
  const h = req.headers.get('authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  return same(t, await bossToken(env));
}

async function login(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'x', lk = 'lock:' + ip;
  const tries = +(await env.SAVES.get(lk)) || 0;
  if (tries >= 8) return json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
  const { password } = await req.json().catch(() => ({}));
  if (env.BOSS_PASSWORD && same(String(password || ''), env.BOSS_PASSWORD)) {
    await env.SAVES.delete(lk);
    return json({ role: 'boss', token: await bossToken(env) });
  }
  await env.SAVES.put(lk, String(tries + 1), { expirationTtl: 900 });
  return json({ error: 'That password is not right.' }, 401);
}

async function ai(req, env) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'No AI key set up.' }, 500);
  const { prompt, images } = await req.json();
  if (typeof prompt !== 'string' || prompt.length > 200000) return json({ error: 'Bad request' }, 400);
  const content = [];
  for (const im of (Array.isArray(images) ? images : []).slice(0, 10)) {
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(im || '');
    if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  content.push({ type: 'text', text: prompt });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: env.MODEL || MODEL_DEFAULT, max_tokens: 16000, messages: [{ role: 'user', content }] })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: (d.error && d.error.message) || 'AI error ' + r.status }, 502);
  return json({ text: (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('') });
}

async function api(req, env, path) {
  const m = req.method;
  if (path === '/api/login' && m === 'POST') return login(req, env);
  if (path === '/api/public' && m === 'GET') {
    // Lessons only, for Visitor play. No notes, PIN, or progress.
    const s = await env.SAVES.get('boss:save', 'json');
    const st = s && s.st;
    return json({ lessons: st ? st.lessons : null, t: st ? st.t : 0 });
  }
  if (!(await isBoss(req, env))) return json({ error: 'Sign in as Boss first.' }, 401);
  if (path === '/api/check') return json({ ok: true });
  if (path === '/api/ai' && m === 'POST') return ai(req, env);
  const key = path === '/api/save' ? 'boss:save' : path === '/api/art' ? 'boss:art' : path === '/api/pics' ? 'boss:pics' : null;
  if (!key) return json({ error: 'Not found' }, 404);
  if (m === 'GET') return json((await env.SAVES.get(key, 'json')) || null);
  if (m === 'PUT') {
    const body = await req.text();
    if (body.length > 20_000_000) return json({ error: 'Too big' }, 413);
    JSON.parse(body);
    await env.SAVES.put(key, body);
    return json({ ok: true });
  }
  return json({ error: 'Method not allowed' }, 405);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url.pathname); } catch (e) { return json({ error: 'Server error' }, 500); }
    }
    return env.ASSETS.fetch(req);
  }
};

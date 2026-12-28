// Views and usage analytics. Needs env var ADMIN_KEY (long secret only the admin knows).
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sign = (s) => crypto.createHmac('sha256', 'hub-token:' + process.env.SUPABASE_SERVICE_ROLE_KEY).update(s).digest('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const userOf = (token) => {
  const [p, mac] = String(token || '').split('.');
  if (!p || !mac || !same(mac, sign(p))) return null;
  return Buffer.from(p, 'base64url').toString();
};
const must = ({ data, error }) => { if (error) throw error; return data; };
const ids = (a) => (Array.isArray(a) ? a.filter((i) => typeof i === 'string').slice(0, 100) : []);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const b = req.body || {};
  try {
    if (b.a === 'login') {
      const row = must(await db.from('items').select('data').eq('id', 'cred:' + b.name).maybeSingle());
      const c = row?.data;
      if (!c || !same(crypto.pbkdf2Sync(String(b.pin), c.salt, 100000, 32, 'sha256').toString('hex'), c.hash))
        return res.status(401).json({ error: 'Wrong PIN' });
      const p = Buffer.from(String(b.name)).toString('base64url');
      return res.json({ token: p + '.' + sign(p) });
    }

    // Admin-only actions: checked on the server, never by the page.
    if (b.a === 'viewers' || b.a === 'overview') {
      const key = process.env.ADMIN_KEY;
      if (!key || !same(b.key || '', key)) return res.status(403).json({ error: 'Admin key required' });
      if (b.a === 'viewers')
        return res.json(must(await db.from('hub_views').select('user_name,source,first_seen').eq('item_id', String(b.id)).order('first_seen')));
      const days = Math.min(Math.max(parseInt(b.days, 10) || 7, 1), 365);
      return res.json(must(await db.rpc('hub_overview', { p_days: days })));
    }

    const user = userOf(b.token);
    if (!user) return res.status(401).json({ error: 'Sign in again' });

    if (b.a === 'beat') {
      const sid = must(await db.rpc('hub_beat', {
        p_session: /^[0-9a-f-]{36}$/i.test(b.session) ? b.session : null,
        p_user: user,
        p_section: String(b.section || 'home').slice(0, 20),
        p_seconds: Math.min(Math.max(b.seconds | 0, 0), 60),
        p_visit: Boolean(b.visit),
        p_device: /Mobi/i.test(req.headers['user-agent'] || '') ? 'Phone' : 'Computer',
      }));
      return res.json({ session: sid });
    }
    if (b.a === 'seen') {
      const list = ids(b.ids);
      if (list.length)
        must(await db.from('hub_views').upsert(
          list.map((item_id) => ({ item_id, user_name: user, source: b.source === 'news' ? 'news' : 'home' })),
          { onConflict: 'item_id,user_name', ignoreDuplicates: true }));
      return res.json(must(await db.rpc('hub_view_counts', { ids: list })));
    }
    if (b.a === 'counts') return res.json(must(await db.rpc('hub_view_counts', { ids: ids(b.ids) })));
    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('track error', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

// Views and usage analytics. Needs env var ADMIN_KEY (long secret only the admin knows).
import { db, must, same, userOf } from './_auth.js';

const ids = (a) => (Array.isArray(a) ? a.filter((i) => typeof i === 'string').slice(0, 100) : []);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const b = req.body || {};
  try {
    // Admin-only actions: checked on the server, never by the page.
    if (b.a === 'viewers' || b.a === 'overview') {
      const key = process.env.ADMIN_KEY;
      if (!key || !same(b.key || '', key)) return res.status(403).json({ error: 'Admin key required' });
      if (b.a === 'viewers')
        return res.json(must(await db.from('hub_views').select('user_name,source,first_seen').eq('item_id', String(b.id)).order('first_seen')));
      const days = Math.min(Math.max(parseInt(b.days, 10) || 7, 1), 365);
      return res.json(must(await db.rpc('hub_overview', { p_days: days })));
    }

    const user = await userOf(b.token);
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

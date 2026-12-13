// Called by a Supabase trigger every time a new row is added to `items`.
// Mirrors nfMap() in index.html, but decides the audience on the server.
import { db, authorised, sendAll, subscribers, MN, DAYS, dShort } from './_lib.js';

const KINDS = new Set(['msg', 'ann', 'note', 'hang', 'sg', 'photo', 'wall', 'dl', 'off', 'cls']);

// Returns { n: notification, to?: user, except?: user } or null
function plan(kind, d) {
  switch (kind) {
    case 'msg':
      return d.to && d.from !== d.to
        ? { to: d.to, n: { t: 'New message from ' + d.from, b: d.text ? d.text.slice(0, 80) : '📷 Photo', g: 'chat', p: d.from } }
        : null;
    case 'ann':
      return { except: d.by, n: { t: (d.cat === 'Urgent' ? 'Urgent: ' : 'New announcement: ') + d.t, b: (d.text || '').slice(0, 90), g: 'news' } };
    case 'note':
      return { except: d.by, n: { t: 'New notes: ' + MN(d.m), b: d.t || d.name || '', g: 'notes' } };
    case 'hang':
      return { except: d.by, n: { t: 'New hang-out plan', b: [d.t, d.place, d.when].filter(Boolean).join(' · '), g: 'meet' } };
    case 'sg':
      return { except: d.by, n: { t: 'New study group', b: [d.t, MN(d.m), d.w].filter(Boolean).join(' · '), g: 'groups' } };
    case 'photo':
      return { except: d.by, n: { t: 'New photo in the class album', b: d.by + (d.c ? ': ' + d.c : ''), g: 'album' } };
    case 'wall':
      return d.to && d.from !== d.to
        ? { to: d.to, n: { t: 'Shout-out for you from ' + d.from, b: (d.t || '').slice(0, 80), g: 'wall' } }
        : null;
    case 'dl':
      return { except: d.by, n: { t: 'New deadline: ' + d.t, b: MN(d.m) + ' · ' + d.d, g: 'study' } };
    case 'off':
      return { n: { t: 'Day off: ' + dShort(d.d), b: d.why || '', g: 'home' } };
    case 'cls':
      return { except: d.by, n: { t: 'Timetable updated', b: MN(d.m) + ' · ' + DAYS[d.day] + ' ' + d.tm, g: 'study' } };
    default:
      return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!authorised(req)) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const id = req.body?.id;
    if (typeof id !== 'string') return res.status(400).json({ error: 'id required' });

    // Re-read the row ourselves: the request only carries the id, never trusted content.
    const { data: row, error } = await db.from('items').select('id,kind,data').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!row || !KINDS.has(row.kind)) return res.status(200).json({ skipped: true });

    const p = plan(row.kind, row.data || {});
    if (!p) return res.status(200).json({ skipped: true });

    const subs = await subscribers({ only: p.to, except: p.except });
    if (!subs.length) return res.status(200).json({ sent: 0 });

    // `id` is the notification tag: it matches the id the page uses for its own alert, so they never double up.
    const out = await sendAll(subs, { id: row.id, ...p.n });
    return res.status(200).json(out);
  } catch (err) {
    console.error('notify error', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

// The only way the page reaches the database. Every rule is enforced here.
import crypto from 'node:crypto';
import { ADMIN, db, must, same, pinHash, cred, makeToken, userOf } from './_auth.js';

// kind -> the field that names the owner
const OWNER = { msg: 'from', ann: 'by', note: 'by', seen: 'by', sg: 'by', sgj: 'by', pic: 'name', photo: 'by', wall: 'from', prof: 'name', badge: 'name', score: 'name', ice: 'n', vote: 'by', dl: 'by', off: 'by', cls: 'by', hang: 'by', meet: 'by', join: 'by', like: 'by', react: 'by', poll: 'by', wave: 'by', student: null, invite: null };
const ADMIN_WRITE = new Set(['note', 'off', 'student', 'invite']);
const OWN_ID = new Set(['pic', 'prof', 'badge', 'score']);
const FILES = () => process.env.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/public/notes/';
const visible = (kind, d, me) => kind === 'msg' ? d.from === me || d.to === me : kind === 'seen' ? d.by === me || d.peer === me : true;
const row = (x) => ({ id: x.id, kind: x.kind, data: x.data, created_at: x.created_at });

async function login({ name, pin, setup }) {
  const n = String(name || '');
  const f = must(await db.from('hub_fails').select('*').eq('name', n).maybeSingle());
  if (f && f.n >= 5 && Date.now() - Date.parse(f.at) < 15 * 6e4) return [429, { error: 'Too many wrong tries. Wait 15 minutes.' }];
  const fail = async (msg) => {
    must(await db.from('hub_fails').upsert({ name: n, n: f && f.n < 5 ? f.n + 1 : 1, at: new Date().toISOString() }));
    return [401, { error: msg }];
  };
  let c = await cred(n);
  if (c) {
    if (!same(pinHash(pin, c.salt), c.hash)) return fail('Wrong PIN. Try again.');
  } else {
    if (String(pin).length < 6) return [400, { error: 'Choose a PIN of at least 6 characters.' }];
    if (n === ADMIN) {
      if (!process.env.ADMIN_KEY || !same(setup, process.env.ADMIN_KEY)) return fail('Enter the admin key as your setup code.');
    } else {
      const inv = must(await db.from('items').select('data').eq('id', 'inv:' + n).maybeSingle())?.data;
      if (!inv || !same(pinHash(String(setup).trim().toUpperCase(), inv.salt), inv.hash)) return fail('That setup code is not right. Ask Kelly for your personal code.');
    }
    const salt = crypto.randomBytes(12).toString('hex');
    c = { name: n, salt, hash: pinHash(pin, salt) };
    must(await db.from('items').insert({ id: 'cred:' + n, kind: 'cred', data: c }));
    must(await db.from('items').delete().eq('id', 'inv:' + n));
  }
  must(await db.from('hub_fails').delete().eq('name', n));
  return [200, { token: makeToken(n, c.salt) }];
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const b = req.body || {};
  const no = () => res.status(403).json({ error: 'Not allowed' });
  try {
    if (b.a === 'login') { const [s, d] = await login(b); return res.status(s).json(d); }
    if (b.a === 'claimed') return res.json({ claimed: Boolean(await cred(String(b.name))) });
    // Added student names are needed to fill the login list.
    if (b.a === 'list' && b.kind === 'student')
      return res.json(must(await db.from('items').select('*').eq('kind', 'student').order('created_at')).map(row));

    const me = await userOf(b.token);
    if (!me) return res.status(401).json({ error: 'Sign in again' });
    const admin = me === ADMIN;

    if (b.a === 'list') {
      if (b.kind === 'cred') {
        if (!admin) return res.json([]);
        const L = must(await db.from('items').select('id').eq('kind', 'cred'));
        return res.json(L.map((x) => ({ id: x.id, data: { name: x.id.slice(5) } })));
      }
      if (!(b.kind in OWNER) || (b.kind === 'invite' && !admin)) return no();
      let q = db.from('items').select('*').eq('kind', b.kind);
      if (b.kind === 'msg') q = q.or(`data->>from.eq."${me}",data->>to.eq."${me}"`);
      const L = must(await q.order('created_at', { ascending: false }).limit(1000));
      return res.json(L.reverse().filter((x) => visible(x.kind, x.data, me)).map(row));
    }
    if (b.a === 'since') {
      const L = must(await db.from('items').select('*').in('kind', ['msg', 'ann', 'note', 'hang', 'sg', 'photo', 'wall', 'dl', 'off', 'cls'])
        .gt('created_at', String(b.since)).order('created_at').limit(100));
      return res.json(L.filter((x) => visible(x.kind, x.data, me)).map(row));
    }

    if (b.a === 'put' || b.a === 'del') {
      const id = String(b.id || '');
      if (!/^[^"'<>&\\]{1,160}$/.test(id)) return no();
      const old = must(await db.from('items').select('*').eq('id', id).maybeSingle());

      if (b.a === 'del') {
        if (!old) return res.json({ ok: true });
        const mine = old.data[OWNER[old.kind]] === me;
        if (!(mine || (admin && old.kind !== 'msg'))) return no();
        must(await db.from('items').delete().eq('id', id));
        return res.json({ ok: true });
      }

      const kind = b.kind, d = { ...b.data };
      if (!(kind in OWNER) || JSON.stringify(d).length > 20000) return no();
      if (ADMIN_WRITE.has(kind) && !admin) return no();
      if (/^(cred|inv):/.test(id) && kind !== 'invite') return no();
      if (OWN_ID.has(kind) && id !== `${kind}:${me}`) return no();
      for (const k of ['url', 'img']) if (d[k] && !(String(d[k]).startsWith(FILES()) && !/["'<>]/.test(d[k]))) return no();
      const field = OWNER[kind];
      if (old) {
        const pinning = admin && kind === 'ann';
        if (old.kind !== kind || (field && old.data[field] !== me && !pinning)) return no();
        if (kind === 'msg' && d.to !== old.data.to) return no();
      }
      if (field) d[field] = old ? old.data[field] : me;
      must(await db.from('items').upsert({ id, kind, data: d }));
      return res.json({ ok: true });
    }

    if (b.a === 'upload') {
      const path = String(b.path || '');
      const image = /^img\/[\w-]+\.jpg$/.test(path);
      const doc = admin && !path.includes('..') && /^[\w][\w ./()-]*\.(pdf|docx?|pptx?|xlsx?|txt|zip|png|jpe?g)$/i.test(path);
      if (!image && !doc) return no();
      return res.json({ url: must(await db.storage.from('notes').createSignedUploadUrl(path)).signedUrl });
    }
    if (b.a === 'unfile') {
      if (!admin) return no();
      must(await db.storage.from('notes').remove([String(b.path)]));
      return res.json({ ok: true });
    }
    if (b.a === 'push') {
      must(await db.rpc('register_push', { p_user: me, p_endpoint: b.endpoint, p_p256dh: b.p256dh, p_auth: b.auth }));
      return res.json({ ok: true });
    }
    if (b.a === 'unpush') {
      must(await db.rpc('unregister_push', { p_endpoint: b.endpoint }));
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('data error', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
export const ADMIN = 'Mugisha Kelly';
export const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
export const must = ({ data, error }) => { if (error) throw error; return data; };
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const pinHash = (pin, salt) => crypto.pbkdf2Sync(String(pin), salt, 100000, 32, 'sha256').toString('hex');
const sign = (s) => crypto.createHmac('sha256', 'hub-token:' + process.env.SUPABASE_SERVICE_ROLE_KEY).update(s).digest('base64url');
export const cred = async (n) => must(await db.from('items').select('data').eq('id', 'cred:' + n).maybeSingle())?.data;
export const makeToken = (n, salt) => { const p = Buffer.from(JSON.stringify({ n, v: salt, e: Date.now() + 30 * 864e5 })).toString('base64url'); return p + '.' + sign(p); };
// Returns the signed-in name, or null. A PIN reset changes the salt, which ends old logins.
export async function userOf(token) {
  const [p, mac] = String(token || '').split('.');
  if (!p || !mac || !same(mac, sign(p))) return null;
  const { n, v, e } = JSON.parse(Buffer.from(p, 'base64url'));
  return e > Date.now() && (await cred(n))?.salt === v ? n : null;
}

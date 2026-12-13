// Shared helpers for the push endpoints. Files starting with "_" are not exposed as routes by Vercel.
import crypto from 'node:crypto';
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

export const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT, // e.g. mailto:you@example.com
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

export function authorised(req) {
  const given = Buffer.from(req.headers.authorization || '');
  const want = Buffer.from(`Bearer ${process.env.WEBHOOK_SECRET || ''}`);
  return Boolean(process.env.WEBHOOK_SECRET) && given.length === want.length && crypto.timingSafeEqual(given, want);
}

/** Sends one payload to a list of subscription rows; removes dead subscriptions. */
export async function sendAll(subs, payload) {
  const body = JSON.stringify(payload);
  const dead = [];
  let sent = 0;
  for (let i = 0; i < subs.length; i += 50) {
    const batch = subs.slice(i, i + 50);
    const res = await Promise.allSettled(
      batch.map((s) =>
        webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
          TTL: 60 * 60 * 12, // drop it if the phone has been off for 12 h
          urgency: 'high',
        })
      )
    );
    res.forEach((r, k) => {
      if (r.status === 'fulfilled') sent++;
      else if ([404, 410].includes(r.reason?.statusCode)) dead.push(batch[k].endpoint);
    });
  }
  if (dead.length) await db.from('push_subs').delete().in('endpoint', dead);
  return { sent, removed: dead.length };
}

export async function subscribers({ only, except } = {}) {
  let q = db.from('push_subs').select('endpoint,p256dh,auth,user_name');
  if (only) q = q.eq('user_name', only);
  if (except) q = q.neq('user_name', except);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export const MODS = [
  'Mathematics for Engineers I',
  'Physics for Information Technology',
  'IT Essentials',
  'Computer Applications',
  'Electronics Workshop Technology',
  'Citizenship and Transformative Education',
  'English for General Purposes',
];
export const MN = (m) => MODS[m] || '';
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dShort = (iso) =>
  new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

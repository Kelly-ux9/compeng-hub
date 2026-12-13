// Called every 5 minutes by Supabase pg_cron (see sql/push.sql).
// Server-side version of nfRemind() in index.html, in Kigali time, with a dedupe log so nothing repeats.
import { db, authorised, sendAll, subscribers, MN } from './_lib.js';

const TZ = 'Africa/Kigali';
const WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

function kigaliNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
    }).formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  const iso = `${parts.year}-${parts.month}-${parts.day}`;
  const tom = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) + 864e5).toISOString().slice(0, 10);
  return { iso, tom, mmdd: `${parts.month}-${parts.day}`, wd: WD[parts.weekday], hour: +parts.hour, mins: +parts.hour * 60 + +parts.minute };
}

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).end();
  if (!authorised(req)) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const t = kigaliNow();
    const [cls, off, dl, prof] = await Promise.all(
      ['cls', 'off', 'dl', 'prof'].map(async (k) => {
        const { data, error } = await db.from('items').select('id,data').eq('kind', k).limit(2000);
        if (error) throw error;
        return (data || []).map((x) => ({ ...x.data, id: x.id }));
      })
    );

    const out = []; // { key, n, except? }
    const offToday = off.find((o) => o.d === t.iso) || (t.wd === 6 ? { why: 'Sunday' } : null);
    const offTom = off.find((o) => o.d === t.tom) || ((t.wd + 1) % 7 === 6 ? { why: 'Sunday' } : null);

    if (offToday) out.push({ key: 'r:off:' + t.iso, n: { t: 'Day off today', b: offToday.why || 'No classes today', g: 'home' } });
    else {
      cls.filter((x) => +x.day === t.wd).forEach((x) => {
        const [h, m] = (x.tm || '0:0').split(':').map(Number);
        const d = h * 60 + m - t.mins;
        if (d > 0 && d <= 30)
          out.push({ key: `r:c:${t.iso}:${x.id}`, n: { t: (MN(x.m) || 'Class') + ' starts in ' + d + ' min', b: x.tm + (x.r ? ' · ' + x.r : ''), g: 'home' } });
      });
    }
    if (offTom && t.hour >= 17) out.push({ key: 'r:offt:' + t.iso, n: { t: 'Tomorrow is a day off', b: offTom.why || '', g: 'home' } });

    const today0 = Date.parse(t.iso + 'T00:00:00Z');
    dl.forEach((x) => {
      const n = Math.round((Date.parse(x.d + 'T00:00:00Z') - today0) / 864e5);
      if (n >= 0 && n <= 2)
        out.push({ key: `r:d:${t.iso}:${x.id}`, n: { t: x.t + (n === 0 ? ' is due today' : n === 1 ? ' is due tomorrow' : ' is due in 2 days'), b: MN(x.m), g: 'study' } });
    });

    prof.filter((x) => x.bday === t.mmdd && x.name).forEach((x) =>
      out.push({ key: `r:b:${t.iso}:${x.name}`, except: x.name, n: { t: x.name + '’s birthday today', b: 'Send a wish!', g: 'bday' } })
    );

    let fired = 0, sent = 0;
    if (out.length) {
      // Dedupe: only keys that were not already logged come back from the insert.
      const { data: fresh, error } = await db
        .from('push_log')
        .upsert(out.map((o) => ({ key: o.key })), { onConflict: 'key', ignoreDuplicates: true })
        .select('key');
      if (error) throw error;
      const isNew = new Set((fresh || []).map((r) => r.key));
      for (const o of out.filter((o) => isNew.has(o.key))) {
        const subs = await subscribers({ except: o.except });
        const r = await sendAll(subs, { id: o.key, ...o.n });
        fired++; sent += r.sent;
      }
    }
    await db.from('push_log').delete().lt('created_at', new Date(Date.now() - 7 * 864e5).toISOString());
    return res.status(200).json({ time: t.iso + ' ' + t.mins, candidates: out.length, fired, sent });
  } catch (err) {
    console.error('remind error', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

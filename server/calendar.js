'use strict';
// iCal (.ics) feed fetching + parsing with basic RRULE expansion.
// Works with Google Calendar "secret address in iCal format", iCloud public calendars, Outlook ICS, Nextcloud, etc.
const { request, cached } = require('./net');
const feedCache = cached(10 * 60 * 1000);

// Windows timezone names used by Outlook/Exchange → IANA
const WIN_TZ = {
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles', 'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu', 'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest', 'AUS Eastern Standard Time': 'Australia/Sydney',
  'UTC': 'UTC', 'Coordinated Universal Time': 'UTC',
};
const LOCAL_TZ = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function tzOffset(utcMs, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - utcMs;
}
// Wall-clock time in a zone → UTC epoch ms
function zonedToUtc(w, tz) {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  if (tz === 'UTC') return guess;
  try {
    let t = guess - tzOffset(guess, tz);
    t = guess - tzOffset(t, tz);
    return t;
  } catch {
    return guess - tzOffset(guess, LOCAL_TZ);
  }
}

function parseDate(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(value || '');
  if (!m) return null;
  const allDay = params.VALUE === 'DATE' || !m[4];
  const w = { y: +m[1], m: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  let tz = m[7] ? 'UTC' : (params.TZID ? String(params.TZID).replace(/^"|"$/g, '') : LOCAL_TZ);
  tz = WIN_TZ[tz] || tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = LOCAL_TZ; }
  return { w, tz, allDay };
}

const toMs = (dt) => (dt.allDay ? Date.UTC(dt.w.y, dt.w.m - 1, dt.w.d) : zonedToUtc(dt.w, dt.tz));
const unescape = (s) => String(s || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function parseICS(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null, depth = 0;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; depth = 0; continue; }
    if (!cur) continue;
    if (line.startsWith('BEGIN:')) { depth++; continue; } // skip VALARM etc
    if (line.startsWith('END:')) {
      if (depth > 0) { depth--; continue; }
      if (line === 'END:VEVENT') { events.push(cur); cur = null; }
      continue;
    }
    if (depth > 0) continue;
    const ci = line.indexOf(':');
    if (ci < 0) continue;
    const [name, ...pp] = line.slice(0, ci).split(';');
    const params = Object.fromEntries(pp.map((p) => { const [k, v] = p.split('='); return [k.toUpperCase(), v]; }));
    const value = line.slice(ci + 1);
    switch (name.toUpperCase()) {
      case 'SUMMARY': cur.title = unescape(value); break;
      case 'LOCATION': cur.location = unescape(value); break;
      case 'DESCRIPTION': cur.description = unescape(value).slice(0, 500); break;
      case 'UID': cur.uid = value; break;
      case 'STATUS': cur.status = value; break;
      case 'DTSTART': cur.start = parseDate(value, params); break;
      case 'DTEND': cur.end = parseDate(value, params); break;
      case 'DURATION': cur.duration = value; break;
      case 'RRULE': cur.rrule = Object.fromEntries(value.split(';').map((kv) => kv.split('='))); break;
      case 'EXDATE': for (const v of value.split(',')) { const d = parseDate(v, params); if (d) cur.exdates.push(toMs(d)); } break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseDate(value, params); break;
    }
  }
  return events.filter((e) => e.start && e.status !== 'CANCELLED');
}

function durationMs(s) {
  const m = /^(-)?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s || '');
  if (!m) return 0;
  return (+(m[2] || 0) * 7 * 86400 + +(m[3] || 0) * 86400 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based

// Expand an RRULE into wall-clock dates (y,m,d) — times are kept from DTSTART.
function expand(ev, windowStart, windowEnd) {
  const r = ev.rrule;
  const s = ev.start;
  const freq = r.FREQ;
  const interval = Math.max(1, parseInt(r.INTERVAL || '1', 10));
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? toMs(parseDate(r.UNTIL, {})) : Infinity;
  const byday = r.BYDAY ? r.BYDAY.split(',').map((x) => { const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(x); return m ? { n: m[1] ? +m[1] : 0, wd: DAYS.indexOf(m[2]) } : null; }).filter(Boolean) : null;
  const bymd = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : null;
  const bymonth = r.BYMONTH ? r.BYMONTH.split(',').map(Number) : null;
  const out = [];
  let n = 0;
  const startMs = toMs(s);
  const mk = (y, m, d) => ({ ...s, w: { ...s.w, y, m, d } });
  const emit = (dt) => {
    const ms = toMs(dt);
    if (ms < startMs) return true;
    if (ms > until || n >= count) return false;
    n++;
    if (ms >= windowStart && ms <= windowEnd && !ev.exdates.includes(ms)) out.push(ms);
    return ms <= windowEnd;
  };
  const base = new Date(Date.UTC(s.w.y, s.w.m - 1, s.w.d));
  for (let i = 0; i < 3000; i++) {
    let cands = [];
    if (freq === 'DAILY') {
      const d = new Date(base); d.setUTCDate(d.getUTCDate() + i * interval);
      cands = [d];
    } else if (freq === 'WEEKLY') {
      const weekStart = new Date(base); weekStart.setUTCDate(weekStart.getUTCDate() - ((base.getUTCDay() + 6) % 7) + i * 7 * interval);
      const wds = byday ? byday.map((b) => b.wd) : [base.getUTCDay()];
      cands = wds.map((wd) => { const d = new Date(weekStart); d.setUTCDate(d.getUTCDate() + ((wd + 6) % 7)); return d; }).sort((a, b) => a - b);
    } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
      const months = [];
      if (freq === 'MONTHLY') {
        const t = s.w.m - 1 + i * interval;
        months.push([s.w.y + Math.floor(t / 12), (t % 12) + 1]);
      } else {
        const y = s.w.y + i * interval;
        for (const m of bymonth || [s.w.m]) months.push([y, m]);
      }
      for (const [y, m] of months) {
        if (byday) {
          for (const b of byday) {
            const all = [];
            for (let d = 1; d <= dim(y, m); d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === b.wd) all.push(d);
            const pick = b.n > 0 ? [all[b.n - 1]] : b.n < 0 ? [all[all.length + b.n]] : all;
            for (const d of pick) if (d) cands.push(new Date(Date.UTC(y, m - 1, d)));
          }
        } else {
          for (const md of bymd || [s.w.d]) {
            const d = md < 0 ? dim(y, m) + md + 1 : md;
            if (d >= 1 && d <= dim(y, m)) cands.push(new Date(Date.UTC(y, m - 1, d)));
          }
        }
      }
      cands.sort((a, b) => a - b);
    } else {
      return [startMs];
    }
    let cont = true;
    for (const d of cands) {
      if (!emit(mk(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()))) { cont = false; break; }
    }
    if (!cont) break;
  }
  return out;
}

async function fetchFeed(url) {
  return feedCache(url, async () => {
    const r = await request(url, { timeout: 15000, maxBytes: 20e6 });
    if (r.status >= 400) {
      const google = /google\.com/.test(url);
      if (google && [401, 403, 404].includes(r.status)) {
        throw new Error(`HTTP ${r.status} — Google refused this link. In Google Calendar open Settings → (your calendar) → Integrate calendar and copy the “Secret address in iCal format” (it ends in /private-…/basic.ics). The “Public address” only works if the calendar is made public.`);
      }
      throw new Error(`HTTP ${r.status}`);
    }
    const head = r.body.subarray(0, 200).toString('utf8');
    if (!/BEGIN:VCALENDAR/i.test(r.body.subarray(0, 2000).toString('utf8'))) {
      throw new Error(/<html|<!doctype/i.test(head) ? 'That link opens a web page, not a calendar file. Use the iCal / .ics address.' : 'Not an iCal (.ics) calendar');
    }
    return parseICS(r.body.toString('utf8'));
  });
}

async function eventsFor(feeds, days = 14) {
  const now = new Date();
  const windowStart = Date.UTC(now.getFullYear(), now.getMonth() - 1, 1);
  const windowEnd = Date.now() + Math.max(days, 45) * 86400000;
  const results = await Promise.allSettled(feeds.filter((f) => f && f.url).map(async (f) => {
    const evs = await fetchFeed(f.url);
    // RECURRENCE-ID overrides replace individual instances of a series
    const overridden = new Set(evs.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${toMs(e.recurrenceId)}`));
    const out = [];
    for (const ev of evs) {
      const startMs = toMs(ev.start);
      const dur = ev.end ? toMs(ev.end) - startMs : ev.duration ? durationMs(ev.duration) : ev.start.allDay ? 86400000 : 0;
      const starts = ev.rrule && !ev.recurrenceId ? expand(ev, windowStart - dur, windowEnd) : [startMs];
      for (const st of starts) {
        if (ev.rrule && !ev.recurrenceId && overridden.has(`${ev.uid}|${st}`)) continue;
        if (st + dur < windowStart || st > windowEnd) continue;
        out.push({
          title: ev.title || '(no title)', location: ev.location || '', allDay: ev.start.allDay,
          start: ev.start.allDay ? new Date(st).toISOString().slice(0, 10) : new Date(st).toISOString(),
          end: ev.start.allDay ? new Date(st + dur).toISOString().slice(0, 10) : new Date(st + dur).toISOString(),
          calendar: f.name || '', color: f.color || '',
        });
      }
    }
    return out;
  }));
  const events = [];
  const errors = [];
  results.forEach((r, i) => (r.status === 'fulfilled' ? events.push(...r.value) : errors.push({ feed: feeds[i].name || `Feed ${i + 1}`, error: r.reason.message })));
  events.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return { events, errors };
}

module.exports = { eventsFor, parseICS, expand, toMs };

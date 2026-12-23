'use strict';
// "Ask JARVIS": an optional conversational assistant on the Claude API.
// It answers from the page's own data through read-only tools (weather, calendar,
// app status, notices, band conditions, server stats, Docker). It can't change anything.
// The API key comes from the ANTHROPIC_API_KEY environment variable and never leaves the server.
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const store = require('./store');
const weather = require('./weather');
const calendar = require('./calendar');
const notices = require('./notices');
const stats = require('./stats');
const docker = require('./docker');
const monitors = require('./monitors');
const ham = require('./ham');

const MODELS = {
  'claude-opus-5-5': { name: 'Claude Opus 5.5', in: 4, out: 20, fallback: true },
  'claude-sonnet-5-5': { name: 'Claude Sonnet 5.5', in: 2, out: 10, fallback: true },
  'claude-haiku-5-5': { name: 'Claude Haiku 5.5', in: 0.1, out: 0.5, fallback: false },
};
const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_ROUNDS = 6; // tool rounds per question
const MAX_TURNS = 20; // conversation turns kept
const MAX_CHARS = 2000; // per message

const keySet = () => !!(process.env.ANTHROPIC_API_KEY || '').trim();
let client = null;
const api = () => (client ||= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 90 * 1000 }));

// ---------- usage, per page per month (kept in DATA_DIR/assistant-usage.json)
const USAGE_FILE = path.join(store.DIRS.root, 'assistant-usage.json');
let usage = null;
const month = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);
function loadUsage() {
  if (!usage) { try { usage = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')); } catch { usage = {}; } }
  return usage;
}
function pageUsage(slug) {
  const u = loadUsage();
  const m = (u[slug] ||= {});
  if (m.month !== month()) Object.assign(m, { month: month(), questions: 0, input: 0, output: 0, cost: 0 });
  if (m.day !== today()) Object.assign(m, { day: today(), todayCount: 0 });
  return m;
}
let saveTimer = null;
function saveUsage() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(USAGE_FILE, JSON.stringify(usage, null, 1)); } catch (e) { console.warn('[jarvis] assistant usage not saved:', e.message); } }, 1000);
}
function addUsage(slug, model, u) {
  const m = pageUsage(slug);
  const p = MODELS[model] || MODELS[DEFAULT_MODEL];
  const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  m.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  m.output += u.output_tokens || 0;
  m.cost += (input * p.in + (u.output_tokens || 0) * p.out) / 1e6;
  saveUsage();
}
const usageFor = (slug) => { const m = pageUsage(slug); return { month: m.month, questions: m.questions, today: m.todayCount, input: m.input, output: m.output, cost: Math.round(m.cost * 10000) / 10000 }; };
function renamePage(oldSlug, newSlug) { const u = loadUsage(); if (u[oldSlug]) { u[newSlug] = u[oldSlug]; delete u[oldSlug]; saveUsage(); } }
function dropPage(slug) { const u = loadUsage(); if (u[slug]) { delete u[slug]; saveUsage(); } }

// ---------- tools (all read-only)
const allApps = (user) => {
  const out = [];
  for (const it of user.items || []) {
    if (it.type === 'folder') (it.items || []).forEach((a) => out.push({ ...a, folder: it.name }));
    else out.push(it);
  }
  return out;
};
const trim = (s, n = 200) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };

const TOOLS = [
  { name: 'get_weather', description: 'Current conditions and the 7-day forecast for the page\'s weather location, plus the backyard weather station when one is set up. Call this for any question about weather, temperature, rain, wind, what to wear or sunrise/sunset.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_calendar', description: 'Upcoming events from the page\'s calendars. Call this for questions about plans, schedule, appointments, what\'s on today, tomorrow or this week.', input_schema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 60, description: 'How many days ahead, from today. Default 7.' } } } },
  { name: 'get_status', description: 'Which of the page\'s apps and monitored services are up or down right now. Call this for questions about what\'s down, offline, broken or whether a particular app or server is working.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_notices', description: 'Recent notices and alerts that other systems sent to the dashboard (backups, updates, errors, downloads). Call this for questions about alerts, warnings, notifications or "anything I should know".', input_schema: { type: 'object', properties: {} } },
  { name: 'get_band_conditions', description: 'Amateur radio propagation: solar flux, sunspots, K/A index, HF band conditions by day/night, VHF outlook and ham news headlines. Call this for questions about bands, propagation, solar weather, aurora or ham radio.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_server_stats', description: 'The home server\'s CPU, memory, disk use, network speed, temperature and uptime. Call this for questions about server load, disk space or how the server is doing.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_containers', description: 'Docker containers on the home server with their state and health. Call this for questions about containers or Docker.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_apps', description: 'The apps and links on the page, by folder, with their addresses. Call this when the user asks what\'s on the dashboard or where to find an app.', input_schema: { type: 'object', properties: {} } },
];
// Requests are streamed, so tool inputs stream as they're generated; the inputs are checked in runTool.
for (const t of TOOLS) t.eager_input_streaming = true;

async function runTool(name, input, ctx) {
  const { user, canEdit } = ctx;
  const w = user.widgets || {};
  if (input == null || typeof input !== 'object' || Array.isArray(input)) throw new Error('input must be an object');
  switch (name) {
    case 'get_weather': {
      const wx = w.weather || {};
      if (wx.lat == null || wx.lon == null || !isFinite(wx.lat) || !isFinite(wx.lon)) return 'No weather location is set on this page.';
      const f = await weather.forecast(wx.lat, wx.lon, wx.units);
      const out = { place: wx.name || '', units: f.units, current: f.current, next12h: f.hourly.slice(0, 12), daily: f.daily };
      const st = wx.station || {};
      if (st.enabled) { try { out.station = await weather.ambient(st); } catch (e) { out.station = { error: e.message }; } }
      return out;
    }
    case 'get_calendar': {
      if (input.days !== undefined && !(Number.isInteger(input.days) && input.days >= 1 && input.days <= 60)) throw new Error('days must be a whole number from 1 to 60');
      const c = w.calendar || {};
      if (!(c.feeds || []).length) return 'No calendars are set up on this page.';
      const days = input.days || 7;
      const r = await calendar.eventsFor(c.feeds, Math.max(days, 14));
      const from = new Date(); from.setHours(0, 0, 0, 0);
      const to = from.getTime() + days * 86400000;
      const events = r.events.filter((e) => Date.parse(e.end) >= from.getTime() && Date.parse(e.start) < to).slice(0, 60)
        .map((e) => ({ title: trim(e.title, 120), start: e.start, end: e.end, allDay: e.allDay, location: trim(e.location, 100), calendar: e.calendar }));
      return { from: from.toISOString().slice(0, 10), days, note: 'Times are UTC (ending in Z); convert them to the user\'s time zone.', events, errors: r.errors };
    }
    case 'get_status': {
      const st = await ctx.pageStatus(user);
      const apps = allApps(user).map((a) => {
        const s = st[a.id] || {};
        if (s.kind === 'link' || !s.kind) return null;
        let state = 'unknown';
        if (s.container) state = s.container.state === 'running' ? (s.container.health === 'unhealthy' ? 'unhealthy' : 'up') : `container ${s.container.state}`;
        else if (s.ok === true || s.up === true) state = 'up';
        else if (s.ok === false || s.up === false) state = 'down' + (s.error ? `: ${trim(s.error, 80)}` : s.code ? ` (HTTP ${s.code})` : '');
        return { name: a.name, folder: a.folder || undefined, state };
      }).filter(Boolean);
      const svc = (w.services && w.services.items || []).filter((m) => m.enabled !== false);
      const services = await Promise.all(svc.map(async (m) => {
        try { const r = await monitors.runService(m, false); return { name: m.name || m.target || m.url, type: m.type, result: JSON.parse(JSON.stringify(r, (k, v) => (typeof v === 'string' ? trim(v, 120) : v))) }; } catch (e) { return { name: m.name, error: e.message }; }
      }));
      return { apps, services };
    }
    case 'get_notices': {
      const list = notices.visible(user.slug).slice(0, 15).map((n) => ({ title: trim(n.title, 120), detail: trim(n.body || n.message, 200), level: n.level, source: n.source, last: n.last, resolved: n.resolved || undefined }));
      return list.length ? list : 'No notices right now.';
    }
    case 'get_band_conditions': {
      const h = w.ham || {};
      if (!h.enabled) return 'The amateur radio section is turned off on this page.';
      const wx = w.weather || {};
      const r = await ham.report(h, wx.lat, wx.lon);
      if (r.news) r.news = r.news.slice ? r.news.slice(0, 8) : r.news;
      return r;
    }
    case 'get_server_stats': {
      if (!(w.stats && (w.stats.public || canEdit))) return 'Server stats are hidden from viewers on this page.';
      const st = await stats.getStats();
      return st && st.temp != null ? { ...st, temp: undefined, cpuTempCelsius: st.temp } : st;
    }
    case 'get_containers': {
      if (!(w.docker && (w.docker.public || canEdit))) return 'Docker details are hidden from viewers on this page.';
      const list = await docker.listContainers();
      if (!list) return 'Docker is not connected.';
      return list.map(({ name, title, state, status, health, stack }) => ({ name: title || name, state, status, health, stack }));
    }
    case 'list_apps':
      return allApps(user).map((a) => ({ name: a.name, folder: a.folder || undefined, url: a.url }));
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

// ---------- the conversation
function persona(user, a) {
  const name = (a.name || 'JARVIS').trim();
  const jarvis = user.theme === 'jarvis';
  const address = (a.address || '').trim() || (user.appearance && user.appearance.greetingName) || (jarvis ? 'sir' : user.name);
  const style = (a.style || '').trim();
  return [
    `You are ${name}, the voice of a private home dashboard${user.name ? ` belonging to ${user.name}` : ''}.`,
    jarvis
      ? `Speak like J.A.R.V.I.S. from Iron Man: calm, precise, quietly witty, unfailingly polite. Address the user as "${address}".`
      : `Be warm, friendly and a little playful. Address the user as "${address}" now and then, not in every sentence.`,
    style ? `Extra style notes from the user: ${style}` : '',
    'Your replies are read aloud by a speech synthesizer, so write plain spoken English: no markdown, no bullet points, no headings, no tables, no emoji, no URLs. Spell out units the way you would say them ("72 degrees", "40 percent"). Round numbers sensibly.',
    'Keep it short: one to four sentences unless the user asks for detail. Lead with the answer.',
    'You have read-only tools for this dashboard\'s live data. Use them whenever a question touches weather, the calendar, app or service status, notices, server load, Docker or radio conditions; never guess those. You cannot change settings, restart anything or take actions; say so plainly if asked.',
    'For a briefing, cover what matters in this order, skipping anything with nothing to report: anything down or alerting, today\'s weather, today\'s and tomorrow\'s events. Mention band conditions only if the amateur radio section is on.',
    'For general questions unrelated to the dashboard, answer briefly from your own knowledge.',
  ].filter(Boolean).join('\n');
}

const clean = (history) => {
  const out = [];
  for (const m of Array.isArray(history) ? history.slice(-MAX_TURNS) : []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const text = String(m.content || '').slice(0, MAX_CHARS).trim();
    if (!text) continue;
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].content += '\n' + text;
    else out.push({ role: m.role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out.length && out[out.length - 1].role === 'user' ? out : null;
};

// send(event) gets {t:'text',d}, {t:'tool',name}, {t:'done',stop}, {t:'error',message}
async function converse({ user, canEdit, history, timeZone, pageStatus, send, signal }) {
  const a = (user.widgets && user.widgets.assistant) || {};
  const model = MODELS[a.model] ? a.model : DEFAULT_MODEL;
  const messages = clean(history);
  if (!messages) throw Object.assign(new Error('Ask a question first'), { status: 400 });
  const m = pageUsage(user.slug);
  const limit = +a.dailyLimit || 0;
  if (limit && m.todayCount >= limit) throw Object.assign(new Error(`Daily limit of ${limit} questions reached`), { status: 429 });
  m.questions++; m.todayCount++; saveUsage();

  // The asking browser's time zone (the container usually runs on UTC)
  let tz = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (typeof timeZone === 'string' && timeZone.length < 60) { try { new Date().toLocaleString('en-US', { timeZone }); tz = timeZone; } catch {} }
  const now = new Date().toLocaleString('en-US', { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const system = [
    { type: 'text', text: persona(user, a), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: `It is now ${now} (${tz}).` },
  ];
  const ctx = { user, canEdit, pageStatus };
  const fb = MODELS[model].fallback;
  let jsonRetries = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const params = {
      model, max_tokens: 4000, system, tools: TOOLS, messages,
      output_config: { effort: 'low' },
      // Retry on a substitute model if the requested one declines (server-side fallback)
      ...(fb ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    };
    const stream = api().beta.messages.stream(params, { signal });
    stream.on('text', (d) => send({ t: 'text', d }));
    let msg;
    try {
      msg = await stream.finalMessage();
      jsonRetries = 0;
    } catch (e) {
      // A tool input that couldn't be parsed, or a dropped connection: re-issue the turn. API errors go up.
      if (e instanceof Anthropic.APIError || signal.aborted || jsonRetries++ >= 2) throw e;
      continue;
    }
    if (msg.usage) addUsage(user.slug, model, msg.usage);

    if (msg.stop_reason === 'refusal') { send({ t: 'text', d: '\n\nI\'m afraid I can\'t help with that one.' }); return send({ t: 'done', stop: 'refusal' }); }
    const calls = msg.content.filter((b) => b.type === 'tool_use');
    if (msg.stop_reason !== 'tool_use' || !calls.length) return send({ t: 'done', stop: msg.stop_reason });

    messages.push({ role: 'assistant', content: msg.content });
    const results = await Promise.all(calls.map(async (c) => {
      send({ t: 'tool', name: c.name });
      try {
        const r = await runTool(c.name, c.input, ctx);
        return { type: 'tool_result', tool_use_id: c.id, content: typeof r === 'string' ? r : JSON.stringify(r).slice(0, 30000) };
      } catch (e) {
        return { type: 'tool_result', tool_use_id: c.id, is_error: true, content: `Error: ${e.message}` };
      }
    }));
    messages.push({ role: 'user', content: results });
    send({ t: 'text', d: ' ' });
  }
  send({ t: 'done', stop: 'rounds' });
}

// A short, safe message for the browser
function errorText(e) {
  if (e instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in the stack.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'The Anthropic API key isn\'t allowed to use this model.';
  if (e instanceof Anthropic.RateLimitError) return 'The Claude API is rate-limiting this key; try again in a minute.';
  if (e instanceof Anthropic.BadRequestError) return /credit|billing|balance/i.test(e.message) ? 'The Anthropic account is out of credit. Add credit in the Claude Console.' : 'The Claude API refused the request.';
  if (e instanceof Anthropic.APIConnectionError) return 'Can\'t reach the Claude API from the server.';
  if (e instanceof Anthropic.APIError) return e.status >= 500 ? 'The Claude API is having trouble; try again shortly.' : 'The Claude API returned an error.';
  return e.message || 'Something went wrong.';
}

module.exports = { converse, errorText, keySet, usageFor, renamePage, dropPage, MODELS, DEFAULT_MODEL, TOOLS, runTool, persona, clean };

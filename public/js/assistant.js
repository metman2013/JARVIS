// "Ask JARVIS": chat panel with preset buttons, free typing and spoken replies.
// Replies stream from the server (Claude API) and are read aloud with the browser's speech synthesis.
import { el, svg, ICONS, popover, trapFocus, announce } from './common.js';
import { S } from './dash.js';

const TOOL_LABEL = {
  get_weather: 'Checking the weather', get_calendar: 'Reading the calendar', get_status: 'Checking apps and services',
  get_notices: 'Reading notices', get_band_conditions: 'Checking band conditions', get_server_stats: 'Checking the server',
  get_containers: 'Checking Docker', list_apps: 'Looking at your apps',
};
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
const chatKey = () => `ai-chat:${S.slug}`;
const cfg = () => (S.cfg && S.cfg.widgets.assistant) || {};
export const assistantOn = () => !!(cfg().enabled && S.me && (S.me.canEdit || cfg().viewers));
export const assistantName = () => (cfg().name || 'JARVIS').trim();

let chat = null; // loaded on first open (S isn't ready while the modules load)
const loadChat = () => { if (!chat) { try { chat = JSON.parse(sessionStorage.getItem(chatKey()) || '[]'); } catch { chat = []; } } };
const keep = () => { try { sessionStorage.setItem(chatKey(), JSON.stringify(chat.slice(-30))); } catch {} };

let ui = null; // the open panel
let busy = null; // AbortController of the running question

// ------------------------------------------------------------------ speech
const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
const voiceOn = () => cfg().voice !== false && store('ai-voice-on') !== '0' && !!synth;
function voices() { return synth ? synth.getVoices().filter((v) => /^en/i.test(v.lang)) : []; }
function pickVoice() {
  const all = synth ? synth.getVoices() : [];
  const want = store('ai-voice-name');
  if (want) { const v = all.find((x) => x.name === want); if (v) return v; }
  if (S.cfg.theme !== 'jarvis') return null; // the device's default voice
  // A British male voice suits JARVIS; take the first one this device has.
  const prefs = [/Daniel/i, /Ryan.*Online/i, /Thomas.*Online/i, /George/i, /Google UK English Male/i, /UK English Male/i, /Arthur/i, /en-GB.*male/i];
  for (const re of prefs) { const v = all.find((x) => re.test(x.name) && /^en/i.test(x.lang)); if (v) return v; }
  return all.find((x) => /en-GB/i.test(x.lang)) || null;
}

const forSpeech = (t) => t
  .replace(/https?:\/\/\S+/g, '')
  .replace(/[*_#`>|~]+/g, '')
  .replace(/\s*\n+\s*/g, '. ')
  .replace(/°\s?F\b/g, ' degrees').replace(/°\s?C\b/g, ' degrees Celsius').replace(/°/g, ' degrees')
  .replace(/\s{2,}/g, ' ')
  .trim();

let spokenUpTo = 0;
function speak(text) {
  if (!voiceOn()) return;
  const t = forSpeech(text);
  if (!t || !/[a-z0-9]/i.test(t)) return;
  const u = new SpeechSynthesisUtterance(t);
  const v = pickVoice();
  if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = +(store('ai-voice-rate') || 1);
  u.pitch = S.cfg.theme === 'jarvis' ? 0.95 : 1.05;
  u.onstart = () => setSpeaking(true);
  u.onend = u.onerror = () => { if (!synth.speaking && !synth.pending) setSpeaking(false); };
  synth.speak(u);
}
// Speak each finished sentence while the reply is still streaming in.
function speakProgress(text, final) {
  const rest = text.slice(spokenUpTo);
  if (final) { speak(rest); spokenUpTo = text.length; return; }
  const m = /^[\s\S]*[.!?…:;](?=\s)/.exec(rest);
  if (m && m[0].length > 12) { speak(m[0]); spokenUpTo += m[0].length; }
}
export function hush() { if (synth) synth.cancel(); setSpeaking(false); }
function setSpeaking(on) {
  if (ui) ui.root.classList.toggle('speaking', on);
  document.body.classList.toggle('ai-speaking', on);
}

// ------------------------------------------------------------------ panel
function presets() {
  const list = String(cfg().presets ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
  const ham = S.cfg.widgets.ham && S.cfg.widgets.ham.enabled;
  return list.filter((p) => ham || !/\bbands?\b|propagation|solar/i.test(p)).slice(0, 10);
}

function bubble(m) {
  return el('div', { class: `ai-msg ai-${m.role}${m.error ? ' ai-err' : ''}` },
    m.role === 'assistant' && m.content ? el('button', { class: 'ai-replay', title: 'Say it again', onclick: () => { hush(); speak(m.content); } }, svg(ICONS.speaker)) : null,
    el('span', { class: 'sr-only' }, m.role === 'user' ? 'You said: ' : `${assistantName()}: `),
    el('div', { class: 'ai-text' }, m.content || ''));
}

function drawLog() {
  if (!ui) return;
  const name = assistantName();
  ui.log.replaceChildren(...(chat.length ? chat.map(bubble) : [el('div', { class: 'ai-hello' },
    el('div', { class: 'ai-orb big', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')),
    el('p', {}, S.cfg.theme === 'jarvis' ? `${name} at your service. Pick a question below or type your own.` : `Hi! I’m ${name}. Tap a question below or type your own.`))]));
  ui.log.scrollTop = ui.log.scrollHeight;
}

function voiceMenu(anchor) {
  const list = voices();
  const cur = store('ai-voice-name') || '';
  const sel = el('select', { onchange: (e) => { store('ai-voice-name', e.target.value); hush(); speak(S.cfg.theme === 'jarvis' ? 'Voice updated, sir.' : 'How does this sound?'); } },
    el('option', { value: '' }, 'Automatic'),
    list.map((v) => el('option', { value: v.name, selected: v.name === cur || null }, `${v.name} (${v.lang})`)));
  const rate = el('input', { type: 'range', min: 0.7, max: 1.4, step: 0.05, value: store('ai-voice-rate') || 1, oninput: (e) => store('ai-voice-rate', e.target.value), onchange: () => { hush(); speak('Testing, one, two.'); } });
  popover(anchor, el('div', { class: 'ai-vmenu' },
    el('label', { class: 'field' }, el('span', { class: 'field-l' }, 'Voice on this device'), sel),
    el('label', { class: 'field' }, el('span', { class: 'field-l' }, 'Speed'), rate),
    list.length ? null : el('p', { class: 'muted small' }, 'This browser has no English voices installed.'),
    el('p', { class: 'muted small' }, 'Voices come from your browser and operating system, so each device keeps its own choice.')), { className: 'ai-vpop' });
}

export function openAssistant(question) {
  if (!assistantOn()) return;
  loadChat();
  if (!ui) build();
  ui.wrap.classList.add('open');
  if (question) ask(question);
  else setTimeout(() => ui && ui.input.focus(), 60);
}
export function closeAssistant() {
  if (!ui) return;
  hush();
  if (busy) busy.abort();
  const w = ui.wrap;
  w.classList.remove('open');
  document.removeEventListener('keydown', ui.onKey);
  ui.release();
  ui = null;
  setTimeout(() => w.remove(), 200);
}

function build() {
  const name = assistantName();
  const input = el('textarea', { rows: 1, placeholder: `Ask ${name}…`, 'aria-label': `Question for ${name}`, maxlength: 2000, enterkeyhint: 'send' });
  const sendBtn = el('button', { class: 'ai-send', type: 'submit', title: 'Send' }, svg(ICONS.send));
  const status = el('span', { class: 'ai-status', role: 'status' });
  const muteBtn = el('button', { class: 'icon-btn', type: 'button' });
  const drawMute = () => { const on = voiceOn(); muteBtn.replaceChildren(svg(on ? ICONS.speaker : ICONS.mute)); muteBtn.title = on ? 'Spoken replies on (click to mute)' : 'Spoken replies off'; muteBtn.setAttribute('aria-label', 'Spoken replies'); muteBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); };
  muteBtn.onclick = () => { store('ai-voice-on', voiceOn() ? '0' : '1'); if (!voiceOn()) hush(); drawMute(); };
  if (!synth || cfg().voice === false) muteBtn.hidden = true;
  drawMute();
  const log = el('div', { class: 'ai-log', role: 'log', 'aria-live': 'off', 'aria-label': 'Conversation', tabindex: '0' });
  const chips = el('div', { class: 'ai-chips', role: 'group', 'aria-label': 'Suggested questions' }, presets().map((p) => el('button', { class: 'ai-chip', type: 'button', onclick: () => ask(p) }, p)));
  const form = el('form', { class: 'ai-form', onsubmit: (e) => { e.preventDefault(); if (busy) { busy.abort(); return; } const q = input.value.trim(); if (q) { input.value = ''; grow(); ask(q); } } }, input, sendBtn);
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  const root = el('div', { class: 'ai-panel panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Ask ${name}`, tabindex: '-1' },
    el('div', { class: 'ai-h' },
      el('div', { class: 'ai-orb', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')),
      el('div', { class: 'ai-title grow' }, el('b', {}, name), status),
      muteBtn,
      synth && cfg().voice !== false ? el('button', { class: 'icon-btn', type: 'button', title: 'Voice', onclick: (e) => voiceMenu(e.currentTarget) }, svg(ICONS.gear)) : null,
      el('button', { class: 'icon-btn', type: 'button', title: 'Start over', onclick: () => { if (busy) busy.abort(); hush(); chat = []; keep(); drawLog(); input.focus(); } }, svg(ICONS.trash)),
      el('button', { class: 'icon-btn', type: 'button', title: 'Close', onclick: closeAssistant }, svg(ICONS.x))),
    log, chips, form);
  const wrap = el('div', { class: 'ai-wrap', onmousedown: (e) => { if (e.target === wrap) closeAssistant(); } }, root);
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.pop')) closeAssistant(); };
  document.addEventListener('keydown', onKey);
  document.body.append(wrap);
  ui = { wrap, root, log, input, sendBtn, status, chips, onKey, release: trapFocus(root) };
  requestAnimationFrame(() => wrap.classList.add('open'));
  drawLog();
}

function setBusy(ac, label = '') {
  busy = ac;
  if (!ui) return;
  ui.root.classList.toggle('thinking', !!ac);
  ui.status.textContent = label;
  ui.sendBtn.replaceChildren(svg(ac ? ICONS.stop : ICONS.send));
  ui.sendBtn.title = ac ? 'Stop' : 'Send';
  ui.chips.querySelectorAll('button').forEach((b) => (b.disabled = !!ac));
}

async function ask(q) {
  if (busy) return;
  hush();
  // Chrome only lets a page speak after a click, and this runs from one: warm the engine up now.
  if (voiceOn()) { const u = new SpeechSynthesisUtterance(''); u.volume = 0; synth.speak(u); }
  chat.push({ role: 'user', content: q });
  const reply = { role: 'assistant', content: '' };
  chat.push(reply);
  drawLog();
  const node = ui.log.lastElementChild;
  const textNode = node.querySelector('.ai-text');
  node.classList.add('ai-pending');
  spokenUpTo = 0;
  const ac = new AbortController();
  setBusy(ac, 'Thinking…');
  const history = chat.slice(0, -1).filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
  try {
    const r = await fetch(`/api/u/${encodeURIComponent(S.slug)}/assistant`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }), signal: ac.signal,
    });
    if (!r.ok) { let msg = `Error ${r.status}`; try { msg = (await r.json()).error || msg; } catch {} throw new Error(msg); }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!line.startsWith('data: ')) continue;
        let ev; try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        if (ev.t === 'text') {
          reply.content += ev.d;
          node.classList.remove('ai-pending');
          textNode.textContent = reply.content.trimStart();
          if (ui) { ui.status.textContent = 'Answering…'; ui.log.scrollTop = ui.log.scrollHeight; }
          speakProgress(reply.content, false);
        } else if (ev.t === 'tool') {
          if (ui) ui.status.textContent = `${TOOL_LABEL[ev.name] || 'Looking that up'}…`;
        } else if (ev.t === 'error') {
          throw new Error(ev.message);
        } else if (ev.t === 'done' && ev.stop === 'max_tokens') {
          reply.content += ' …';
        }
      }
    }
    reply.content = reply.content.trim();
    if (!reply.content) throw new Error('No answer came back.');
    speakProgress(reply.content, true);
    // Screen readers get the whole reply once (unless it's already being spoken aloud)
    if (!voiceOn()) announce(`${assistantName()}: ${reply.content}`);
  } catch (e) {
    if (ac.signal.aborted) {
      reply.content = reply.content.trim() ? `${reply.content.trim()} …` : '(stopped)';
      hush();
    } else {
      reply.content = e.message || 'Something went wrong.';
      reply.error = true;
      announce(reply.content, true);
    }
  } finally {
    if (busy === ac) setBusy(null);
    keep();
    if (ui) drawLog();
  }
}

// Keyboard shortcut: Ctrl/Cmd + J opens the panel
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'j' && assistantOn()) { e.preventDefault(); ui ? closeAssistant() : openAssistant(); }
});
// Settings changed: close the panel if the assistant was turned off
export function refreshAssistant() { if (ui && !assistantOn()) closeAssistant(); }

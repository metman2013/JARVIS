'use strict';
// Host statistics from /proc (mount the host's /proc at /host/proc for host-wide numbers).
const fs = require('fs');
const path = require('path');

const PROC = process.env.HOST_PROC || (fs.existsSync('/host/proc/stat') ? '/host/proc' : '/proc');
const SYS = process.env.HOST_SYS || '/sys';
// DISK_PATHS="System:/host/root,Media:/mnt/media"
const DISKS = (process.env.DISK_PATHS || (fs.existsSync('/host/root') ? 'System:/host/root' : 'System:/'))
  .split(',').map((s) => s.trim()).filter(Boolean)
  .map((s) => { const i = s.indexOf(':'); return i > 0 ? { label: s.slice(0, i), path: s.slice(i + 1) } : { label: s, path: s }; });

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

function cpuTimes() {
  const line = read(path.join(PROC, 'stat')).split('\n')[0] || '';
  const n = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = (n[3] || 0) + (n[4] || 0);
  const total = n.reduce((a, b) => a + (b || 0), 0);
  return { idle, total };
}

function netTotals() {
  // /proc/1/net/dev is the host network namespace when /proc is the host's.
  const txt = read(path.join(PROC, '1/net/dev')) || read(path.join(PROC, 'net/dev'));
  let rx = 0, tx = 0;
  for (const line of txt.split('\n').slice(2)) {
    const [iface, rest] = line.split(':');
    if (!rest) continue;
    const name = iface.trim();
    if (/^(lo|veth|docker|br-|virbr|tun|tap|cali|flannel|cni)/.test(name)) continue;
    const f = rest.trim().split(/\s+/).map(Number);
    rx += f[0] || 0; tx += f[8] || 0;
  }
  return { rx, tx };
}

let last = null;
let current = { cpu: 0, rxRate: 0, txRate: 0 };
function sample() {
  const now = { t: Date.now(), cpu: cpuTimes(), net: netTotals() };
  if (last) {
    const dt = (now.t - last.t) / 1000 || 1;
    const dTotal = now.cpu.total - last.cpu.total;
    const dIdle = now.cpu.idle - last.cpu.idle;
    current = {
      cpu: dTotal > 0 ? Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100)) : current.cpu,
      rxRate: Math.max(0, (now.net.rx - last.net.rx) / dt),
      txRate: Math.max(0, (now.net.tx - last.net.tx) / dt),
    };
  }
  last = now;
}
sample();
setInterval(sample, 3000).unref();

function memory() {
  const m = {};
  for (const line of read(path.join(PROC, 'meminfo')).split('\n')) {
    const [k, v] = line.split(':');
    if (v) m[k.trim()] = parseInt(v, 10) * 1024;
  }
  const total = m.MemTotal || 0;
  const avail = m.MemAvailable ?? m.MemFree ?? 0;
  return { total, used: total - avail, swapTotal: m.SwapTotal || 0, swapUsed: (m.SwapTotal || 0) - (m.SwapFree || 0) };
}

function disks() {
  return DISKS.map((d) => {
    try {
      const s = fs.statfsSync(d.path);
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      return { label: d.label, total, used: total - free };
    } catch {
      return null;
    }
  }).filter(Boolean);
}

function temperature() {
  let max = null;
  try {
    for (const z of fs.readdirSync(path.join(SYS, 'class/thermal'))) {
      if (!z.startsWith('thermal_zone')) continue;
      const v = parseInt(read(path.join(SYS, 'class/thermal', z, 'temp')), 10);
      if (v > 0 && v < 150000) max = Math.max(max ?? 0, v / 1000);
    }
  } catch {}
  if (max === null) {
    try {
      for (const h of fs.readdirSync(path.join(SYS, 'class/hwmon'))) {
        const dir = path.join(SYS, 'class/hwmon', h);
        const name = read(path.join(dir, 'name')).trim();
        if (!/coretemp|k10temp|zenpower|cpu/.test(name)) continue;
        for (const f of fs.readdirSync(dir)) {
          if (!/^temp\d+_input$/.test(f)) continue;
          const v = parseInt(read(path.join(dir, f)), 10);
          if (v > 0 && v < 150000) max = Math.max(max ?? 0, v / 1000);
        }
      }
    } catch {}
  }
  return max;
}

function getStats() {
  const load = read(path.join(PROC, 'loadavg')).split(' ').slice(0, 3).map(Number);
  const uptime = parseFloat(read(path.join(PROC, 'uptime'))) || 0;
  const cores = (read(path.join(PROC, 'cpuinfo')).match(/^processor\s*:/gm) || []).length || 1;
  const model = ((read(path.join(PROC, 'cpuinfo')).match(/^model name\s*:\s*(.+)$/m) || [])[1] || '').trim();
  return {
    hostname: process.env.HOST_NAME || read('/host/root/etc/hostname').trim() || read(path.join(PROC, 'sys/kernel/hostname')).trim() || require('os').hostname(),
    cpu: Math.round(current.cpu * 10) / 10,
    cores,
    model,
    load,
    uptime,
    memory: memory(),
    disks: disks(),
    net: { rx: current.rxRate, tx: current.txRate },
    temp: temperature(),
  };
}

module.exports = { getStats };

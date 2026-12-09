'use strict';
// Read-only Docker Engine API client (unix socket or tcp:// socket-proxy).
const http = require('http');
const fs = require('fs');

const DOCKER_HOST = process.env.DOCKER_HOST || '';
const SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
const HOST_IP = process.env.HOST_IP || '';

function target() {
  if (/^tcp:\/\//.test(DOCKER_HOST)) {
    const u = new URL(DOCKER_HOST.replace(/^tcp:/, 'http:'));
    return { host: u.hostname, port: u.port || 2375 };
  }
  return { socketPath: SOCKET };
}

function available() {
  return /^tcp:\/\//.test(DOCKER_HOST) || fs.existsSync(SOCKET);
}

function api(path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...target(), path, method: 'GET', timeout: 5000 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`docker ${res.statusCode}`));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('docker timeout')));
    req.on('error', reject);
    req.end();
  });
}

// Guess a dashboard-icons slug from an image like lscr.io/linuxserver/sonarr:latest
const ICON_ALIASES = {
  pihole: 'pi-hole', 'home-assistant': 'home-assistant', homeassistant: 'home-assistant', adguardhome: 'adguard-home',
  'nginx-proxy-manager': 'nginx-proxy-manager', 'portainer-ce': 'portainer', 'portainer-ee': 'portainer', server: 'vaultwarden',
  pms: 'plex', 'pms-docker': 'plex', 'transmission-openvpn': 'transmission', 'qbittorrent-nox': 'qbittorrent', 'uptime-kuma': 'uptime-kuma',
};
function iconFromImage(image) {
  const parts = (image || '').split('@')[0].split(':')[0].split('/');
  let base = (parts.pop() || '').toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (base === 'server' && parts.includes('vaultwarden')) base = 'vaultwarden';
  base = ICON_ALIASES[base] || base;
  return base ? 'di:' + base : '';
}

let cache = { at: 0, data: null };
async function listContainers() {
  if (!available()) return null;
  if (cache.data && Date.now() - cache.at < 4000) return cache.data;
  const raw = await api('/containers/json?all=1');
  const data = raw.map((c) => {
    const labels = c.Labels || {};
    const ports = (c.Ports || [])
      .filter((p) => p.PublicPort)
      .map((p) => ({ private: p.PrivatePort, public: p.PublicPort, type: p.Type }))
      .filter((p, i, a) => a.findIndex((q) => q.public === p.public) === i)
      .sort((a, b) => a.public - b.public);
    const tcp = ports.filter((p) => p.type === 'tcp');
    const webPort = tcp.find((p) => [80, 443, 8080, 3000, 8000, 5000, 9000].includes(p.private)) || tcp[0];
    const name = (c.Names && c.Names[0] || '').replace(/^\//, '');
    let url = labels['jarvis.url'] || labels['homepage.href'] || '';
    if (!url && webPort && HOST_IP) {
      const https = webPort.private === 443 || webPort.public === 443 || webPort.public === 8443;
      url = `${https ? 'https' : 'http'}://${HOST_IP}:${webPort.public}`;
    }
    return {
      id: c.Id.slice(0, 12),
      name,
      title: labels['jarvis.name'] || labels['homepage.name'] || name,
      image: c.Image,
      state: c.State, // running, exited, paused, restarting, created, dead
      status: c.Status, // "Up 3 hours (healthy)"
      health: /\(healthy\)/.test(c.Status) ? 'healthy' : /\(unhealthy\)/.test(c.Status) ? 'unhealthy' : '',
      ports,
      url,
      icon: labels['jarvis.icon'] || labels['homepage.icon'] || iconFromImage(c.Image),
      stack: labels['com.docker.compose.project'] || '',
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  cache = { at: Date.now(), data };
  return data;
}

module.exports = { available, listContainers, hostIp: HOST_IP };

'use strict';
// Weather from Open-Meteo (free, no API key).
const { getJson, cached } = require('./net');
const cache = cached(10 * 60 * 1000);

async function forecast(lat, lon, units) {
  const imperial = units !== 'metric';
  const key = `${(+lat).toFixed(3)},${(+lon).toFixed(3)},${imperial}`;
  return cache(key, async () => {
    const q = new URLSearchParams({
      latitude: lat, longitude: lon, timezone: 'auto', forecast_days: '7',
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,is_day,precipitation',
      hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max',
      forecast_hours: '24',
      temperature_unit: imperial ? 'fahrenheit' : 'celsius',
      wind_speed_unit: imperial ? 'mph' : 'kmh',
      precipitation_unit: imperial ? 'inch' : 'mm',
    });
    const d = await getJson(`https://api.open-meteo.com/v1/forecast?${q}`, { insecure: false });
    return {
      units: imperial ? 'imperial' : 'metric',
      current: {
        temp: d.current.temperature_2m,
        feels: d.current.apparent_temperature,
        humidity: d.current.relative_humidity_2m,
        wind: d.current.wind_speed_10m,
        windDir: d.current.wind_direction_10m,
        code: d.current.weather_code,
        isDay: !!d.current.is_day,
        precip: d.current.precipitation,
      },
      hourly: d.hourly.time.map((t, i) => ({
        time: t, temp: d.hourly.temperature_2m[i], code: d.hourly.weather_code[i],
        pop: d.hourly.precipitation_probability[i], isDay: !!d.hourly.is_day[i],
      })),
      daily: d.daily.time.map((t, i) => ({
        date: t, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i],
        pop: d.daily.precipitation_probability_max[i], sunrise: d.daily.sunrise[i], sunset: d.daily.sunset[i], uv: d.daily.uv_index_max[i],
      })),
    };
  });
}

async function geocode(q) {
  // "Springfield, IL" → search "Springfield" and prefer matching admin1/country.
  const [name, ...rest] = String(q).split(',').map((s) => s.trim());
  const hint = rest.join(' ').toLowerCase();
  const isZip = /^\d{5}$/.test(name);
  const params = new URLSearchParams({ name, count: '10', language: 'en', format: 'json' });
  if (isZip) params.set('countryCode', 'US');
  const d = await getJson(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { insecure: false });
  let res = (d.results || []).map((r) => ({
    name: [r.name, r.admin1, r.country_code].filter(Boolean).join(', '),
    lat: r.latitude, lon: r.longitude,
    _m: hint ? [r.admin1, r.admin1_code, r.country, r.country_code].filter(Boolean).join(' ').toLowerCase() : '',
  }));
  if (hint) res.sort((a, b) => (b._m.includes(hint) ? 1 : 0) - (a._m.includes(hint) ? 1 : 0));
  return res.map(({ _m, ...r }) => r);
}

module.exports = { forecast, geocode };

// ---- Ambient Weather personal station (https://ambientweather.docs.apiary.io)
// Needs an API key + Application key from ambientweather.net → Account → API Keys.
const stationCache = cached(55 * 1000); // Ambient updates once a minute and rate-limits to 1 req/s per key
const normMac = (m) => String(m || '').replace(/[^0-9a-f]/gi, '').toLowerCase();
const fmtMac = (m) => normMac(m).toUpperCase().replace(/(..)(?!$)/g, '$1:');
async function ambient({ apiKey, appKey, mac } = {}) {
  if (!apiKey || !appKey) throw new Error('Add your Ambient Weather API key and Application key');
  const devices = await stationCache(`${apiKey}|${appKey}`, async () => {
    const q = new URLSearchParams({ apiKey, applicationKey: appKey });
    try {
      return await getJson(`https://rt.ambientweather.net/v1/devices?${q}`, { insecure: false, timeout: 10000 });
    } catch (e) {
      if (/HTTP 401|HTTP 403/.test(e.message)) throw new Error('Ambient Weather rejected the keys — check the API key and Application key');
      if (/HTTP 429/.test(e.message)) throw new Error('Ambient Weather rate limit — try again in a minute');
      throw e;
    }
  });
  if (!Array.isArray(devices) || !devices.length) throw new Error('No stations found on this Ambient Weather account');
  // Pick the station by MAC address in any format (00:0E:C6:…, 00-0e-c6-…, 000ec6…); empty = the first one.
  const want = normMac(mac);
  if (want && want.length !== 12) throw new Error(`“${mac}” is not a MAC address: it should be 12 hex digits, like 00:0E:C6:20:0F:7B`);
  const dev = want ? devices.find((d) => normMac(d.macAddress) === want) : devices[0];
  if (!dev) {
    const list = devices.map((x) => `${(x.info && x.info.name) || 'station'} (${fmtMac(x.macAddress)})`).join(', ');
    throw new Error(`No station with MAC ${fmtMac(want)} on this account. Found: ${list}`);
  }
  const d = dev.lastData || {};
  const coords = dev.info && dev.info.coords && dev.info.coords.coords;
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  return {
    name: (dev.info && dev.info.name) || 'Weather station',
    mac: fmtMac(dev.macAddress),
    coords: coords ? { lat: coords.lat, lon: coords.lon } : null,
    updated: d.dateutc || null,
    devices: devices.map((x) => ({ mac: fmtMac(x.macAddress), name: (x.info && x.info.name) || x.macAddress })),
    // Always imperial from the API; the browser converts for metric.
    data: {
      temp: num(d.tempf), feels: num(d.feelsLike), dewPoint: num(d.dewPoint), humidity: num(d.humidity),
      wind: num(d.windspeedmph), gust: num(d.windgustmph), maxGust: num(d.maxdailygust), windDir: num(d.winddir),
      rainRate: num(d.hourlyrainin), rainDay: num(d.dailyrainin), rainEvent: num(d.eventrainin), rainMonth: num(d.monthlyrainin),
      pressure: num(d.baromrelin), uv: num(d.uv), solar: num(d.solarradiation),
      tempIn: num(d.tempinf), humidityIn: num(d.humidityin), lastRain: d.lastRain || null,
    },
  };
}

module.exports.ambient = ambient;

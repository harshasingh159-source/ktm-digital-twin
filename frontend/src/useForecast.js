import { useEffect, useState } from 'react';
import { AQI_NODES, KATHMANDU } from './data.js';

// Hourly US AQI / PM for every node plus Kathmandu weather, from 24 h ago to 48 h ahead.
// Always fetched straight from Open-Meteo (free, keyless, CORS-enabled), whichever mode
// the live readings use.
const REFRESH_MS = 30 * 60 * 1000;

// Open-Meteo returns local wall-clock times ("2026-11-28T15:00") plus the UTC offset.
function toEpoch(times, offsetSeconds) {
  return times.map((t) => Date.parse(`${t}:00Z`) - offsetSeconds * 1000);
}

async function load() {
  const aqUrl = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  aqUrl.search = new URLSearchParams({
    latitude: AQI_NODES.map((n) => n.lat).join(','),
    longitude: AQI_NODES.map((n) => n.lng).join(','),
    hourly: 'us_aqi,pm2_5,pm10',
    past_days: 1,
    forecast_days: 3,
    timezone: 'Asia/Kathmandu'
  });
  const wxUrl = new URL('https://api.open-meteo.com/v1/forecast');
  wxUrl.search = new URLSearchParams({
    latitude: KATHMANDU.lat,
    longitude: KATHMANDU.lng,
    hourly: 'temperature_2m,weather_code,is_day,wind_speed_10m,relative_humidity_2m',
    past_days: 1,
    forecast_days: 3,
    timezone: 'Asia/Kathmandu'
  });

  const [aqRes, wxRes] = await Promise.all([fetch(aqUrl), fetch(wxUrl)]);
  if (!aqRes.ok) throw new Error(`air-quality forecast ${aqRes.status}`);
  const aqJson = await aqRes.json();
  const aqList = Array.isArray(aqJson) ? aqJson : [aqJson];
  const wx = wxRes.ok ? await wxRes.json() : null;

  const first = aqList[0];
  const times = toEpoch(first.hourly.time, first.utc_offset_seconds);

  // Window: 24 h back to 48 h ahead of the current hour
  const now = Date.now();
  const nowHour = now - (now % 3600000);
  const start = nowHour - 24 * 3600000;
  const end = nowHour + 48 * 3600000;
  const idx = times.map((t, i) => (t >= start && t <= end ? i : -1)).filter((i) => i >= 0);

  const wxIndex = new Map();
  if (wx) toEpoch(wx.hourly.time, wx.utc_offset_seconds).forEach((t, i) => wxIndex.set(t, i));

  const hours = idx.map((i) => {
    const t = times[i];
    const w = wxIndex.get(t);
    const nodes = AQI_NODES.map((node, n) => {
      const h = aqList[n]?.hourly ?? {};
      return { id: node.id, aqi: h.us_aqi?.[i] ?? null, pm25: h.pm2_5?.[i] ?? null, pm10: h.pm10?.[i] ?? null };
    });
    const valid = nodes.filter((x) => x.aqi != null);
    return {
      time: t,
      nodes,
      avgAqi: valid.length ? Math.round(valid.reduce((s, x) => s + x.aqi, 0) / valid.length) : null,
      weather:
        w == null
          ? null
          : {
              temperature: wx.hourly.temperature_2m[w],
              weatherCode: wx.hourly.weather_code[w],
              isDay: wx.hourly.is_day[w] === 1,
              windSpeed: wx.hourly.wind_speed_10m[w],
              humidity: wx.hourly.relative_humidity_2m[w]
            }
    };
  });

  const nowIndex = Math.max(0, hours.findLastIndex((h) => h.time <= now));
  return { hours, nowIndex, fetchedAt: now };
}

export function useForecast() {
  const [state, setState] = useState({ forecast: null, error: null });

  useEffect(() => {
    let cancelled = false;
    const run = () =>
      load()
        .then((forecast) => !cancelled && setState({ forecast, error: null }))
        .catch((e) => !cancelled && setState((s) => ({ ...s, error: e.message })));
    run();
    const id = setInterval(run, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  return state;
}

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kathmandu',
  weekday: 'short',
  hour: 'numeric',
  hour12: true
});
const fmtHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kathmandu', hour: 'numeric', hour12: true });

export function formatHour(epoch, withDay = true) {
  return (withDay ? fmt : fmtHour).format(epoch).replace(' am', ' AM').replace(' pm', ' PM');
}

export function relativeHours(epoch, nowEpoch) {
  const h = Math.round((epoch - nowEpoch) / 3600000);
  if (h === 0) return 'now';
  return h > 0 ? `in ${h} h` : `${-h} h ago`;
}

import { useEffect, useState } from 'react';
import { AQI_NODES, KATHMANDU, aqiBand } from './data.js';

// With VITE_BACKEND_URL set, readings are pushed by the Node backend over Socket.IO.
// Without it (the default, and how the static deploy runs), the browser polls
// Open-Meteo directly: it is free, keyless and CORS-enabled.
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL;
const POLL_MS = 10 * 60 * 1000;

async function fetchWeather() {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: KATHMANDU.lat,
    longitude: KATHMANDU.lng,
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day',
    timezone: 'Asia/Kathmandu'
  });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`weather ${res.status}`);
  const c = (await res.json()).current;
  return {
    temperature: c.temperature_2m,
    apparentTemperature: c.apparent_temperature,
    humidity: c.relative_humidity_2m,
    windSpeed: c.wind_speed_10m,
    weatherCode: c.weather_code,
    isDay: c.is_day === 1
  };
}

async function fetchAirQuality() {
  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  url.search = new URLSearchParams({
    latitude: AQI_NODES.map((n) => n.lat).join(','),
    longitude: AQI_NODES.map((n) => n.lng).join(','),
    current: 'us_aqi,pm2_5,pm10'
  });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`air quality ${res.status}`);
  const data = await res.json();
  const results = Array.isArray(data) ? data : [data];
  return AQI_NODES.map((node, i) => {
    const c = results[i]?.current ?? {};
    const aqi = c.us_aqi ?? null;
    return { ...node, aqi, pm25: c.pm2_5 ?? null, pm10: c.pm10 ?? null, category: aqiBand(aqi).label };
  });
}

function useDirectTelemetry() {
  const [state, setState] = useState({ telemetry: null, live: false, error: null });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [weather, aqi] = await Promise.allSettled([fetchWeather(), fetchAirQuality()]);
      if (cancelled) return;
      setState((prev) => {
        const ok = weather.status === 'fulfilled' || aqi.status === 'fulfilled';
        return {
          live: ok,
          error: ok ? null : 'Live data unavailable',
          telemetry: ok
            ? {
                weather: weather.status === 'fulfilled' ? weather.value : prev.telemetry?.weather ?? null,
                aqiNodes: aqi.status === 'fulfilled' ? aqi.value : prev.telemetry?.aqiNodes ?? [],
                lastUpdated: new Date().toISOString()
              }
            : prev.telemetry
        };
      });
    }
    load();
    const id = setInterval(load, POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return state;
}

function useSocketTelemetry() {
  const [state, setState] = useState({ telemetry: null, live: false, error: null });

  useEffect(() => {
    let socket;
    let cancelled = false;
    import('socket.io-client').then(({ io }) => {
      if (cancelled) return;
      socket = io(BACKEND_URL, { reconnectionDelay: 3000 });
      socket.on('connect', () => setState((s) => ({ ...s, live: true, error: null })));
      socket.on('disconnect', () => setState((s) => ({ ...s, live: false })));
      socket.on('connect_error', () => setState((s) => ({ ...s, live: false, error: 'Backend offline' })));
      socket.on('telemetry:update', (t) => t?.lastUpdated && setState((s) => ({ ...s, telemetry: t })));
    });
    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, []);

  return state;
}

export const telemetrySource = BACKEND_URL ? 'socket' : 'direct';
export const useTelemetry = BACKEND_URL ? useSocketTelemetry : useDirectTelemetry;

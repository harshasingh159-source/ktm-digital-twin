import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import axios from 'axios';

const app = express();
app.use(cors());

const server = createServer(app);
const io = new Server(server, {
  cors: { origin: '*' } // Allow frontend connection
});

const KATHMANDU = { lat: 27.7172, lng: 85.3240 };

// Air-quality sample points around the valley. Readings come from the
// CAMS atmospheric model via Open-Meteo (free, no API key).
const AQI_NODES = [
  { id: 'ratnapark', name: 'Ratna Park', lat: 27.7050, lng: 85.3150 },
  { id: 'pulchowk', name: 'Pulchowk', lat: 27.6780, lng: 85.3200 },
  { id: 'tia', name: 'TIA Airport', lat: 27.6960, lng: 85.3580 },
  { id: 'bhaktapur', name: 'Bhaktapur', lat: 27.6720, lng: 85.4280 },
  { id: 'kirtipur', name: 'Kirtipur', lat: 27.6780, lng: 85.2770 },
  { id: 'budhanilkantha', name: 'Budhanilkantha', lat: 27.7650, lng: 85.3650 }
];

const REFRESH_MS = 5 * 60 * 1000; // Open-Meteo air quality updates hourly; 5 min is plenty

let latestTelemetry = {
  weather: null,
  aqiNodes: [],
  lastUpdated: null,
  error: null
};

function aqiCategory(aqi) {
  if (aqi == null) return 'Unknown';
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Unhealthy for sensitive groups';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very unhealthy';
  return 'Hazardous';
}

async function fetchWeather() {
  const { data } = await axios.get('https://api.open-meteo.com/v1/forecast', {
    params: {
      latitude: KATHMANDU.lat,
      longitude: KATHMANDU.lng,
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day',
      timezone: 'Asia/Kathmandu'
    },
    timeout: 15000
  });
  const c = data.current;
  // Same shape the frontend builds when it fetches Open-Meteo directly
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
  const { data } = await axios.get('https://air-quality-api.open-meteo.com/v1/air-quality', {
    params: {
      latitude: AQI_NODES.map((n) => n.lat).join(','),
      longitude: AQI_NODES.map((n) => n.lng).join(','),
      current: 'us_aqi,pm2_5,pm10'
    },
    timeout: 15000
  });
  // One location returns an object, several return an array in the same order.
  const results = Array.isArray(data) ? data : [data];
  return AQI_NODES.map((node, i) => {
    const current = results[i]?.current ?? {};
    const aqi = current.us_aqi ?? null;
    return {
      ...node,
      aqi,
      pm25: current.pm2_5 ?? null,
      pm10: current.pm10 ?? null,
      category: aqiCategory(aqi)
    };
  });
}

async function fetchKathmanduTelemetry() {
  const [weather, aqi] = await Promise.allSettled([fetchWeather(), fetchAirQuality()]);

  if (weather.status === 'rejected') console.error('Weather fetch failed:', weather.reason.message);
  if (aqi.status === 'rejected') console.error('Air-quality fetch failed:', aqi.reason.message);

  // Keep the last good values if one source fails.
  latestTelemetry = {
    weather: weather.status === 'fulfilled' ? weather.value : latestTelemetry.weather,
    aqiNodes: aqi.status === 'fulfilled' ? aqi.value : latestTelemetry.aqiNodes,
    lastUpdated: new Date().toISOString(),
    error: weather.status === 'rejected' && aqi.status === 'rejected' ? 'Live data unavailable' : null
  };

  io.emit('telemetry:update', latestTelemetry);
  console.log(`[${new Date().toLocaleTimeString()}] Broadcasted telemetry (${latestTelemetry.aqiNodes.length} AQI nodes)`);
}

// REST access for anything that doesn't want a socket
app.get('/api/telemetry', (_req, res) => res.json(latestTelemetry));
app.get('/api/health', (_req, res) => res.json({ ok: true, lastUpdated: latestTelemetry.lastUpdated }));

io.on('connection', (socket) => {
  console.log(`⚡ Client connected: ${socket.id}`);
  socket.emit('telemetry:update', latestTelemetry);
});

setInterval(fetchKathmanduTelemetry, REFRESH_MS);
fetchKathmanduTelemetry();

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`🚀 Backend server running on http://localhost:${PORT}`);
});

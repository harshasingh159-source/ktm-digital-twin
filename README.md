# Kathmandu Digital Twin

A live 3D twin of the Kathmandu Valley in the browser: satellite imagery draped over real
elevation, OpenStreetMap buildings extruded to their real height, and camera fly-throughs of
the valley's landmarks, with live weather and air quality streamed onto the map.

## Features

- **3D valley**: Esri satellite imagery on Terrarium elevation tiles (1.25× exaggeration),
  with buildings from OpenFreeMap vector tiles extruded and coloured by height.
- **Fly-to landmarks**: Dharahara, Thamel, Swayambhunath, Boudhanath, Pashupatinath,
  Patan Durbar Square and Bhaktapur, plus a whole-valley view and a camera orbit mode.
- **Street view**: drop in anywhere and move at road level between the 3D buildings (WASD /
  arrow keys, drag to look around, on-screen pad on phones). Click a road and the camera drives
  along it on its own, following the road across tiles and junctions and naming the street.
- **Place search**: find shops, temples, streets and neighbourhoods in the valley, fly there,
  and open street view from the result's pin.
- **Shareable views**: the camera position lives in the URL hash, so any view can be linked.
- **Layer toggles**: 3D terrain, buildings and AQI markers. Click a building for its height.
- **Live air quality**: US AQI, PM2.5 and PM10 for six points around the valley (Ratna Park,
  Pulchowk, TIA Airport, Bhaktapur, Kirtipur, Budhanilkantha), shown as colour-coded markers.
  Click a marker for details, or click a row in the panel to fly there.
- **Live weather**: current temperature, wind and conditions for Kathmandu.
- **Air-quality timeline**: an hourly strip of valley-average US AQI from 24 hours ago to
  48 hours ahead. Scrub or press play and the map markers, the station list and the weather
  card all switch to that hour.
- **Two data modes**: by default the browser polls Open-Meteo directly every 10 minutes, so
  the frontend deploys as a plain static site. Set `VITE_BACKEND_URL` to use the Node backend
  instead, which polls every 5 minutes and pushes to every open browser over Socket.IO.

## Data sources (all free, no API keys)

| Layer | Source |
|---|---|
| Satellite imagery | Esri World Imagery |
| Elevation | AWS Terrain Tiles (Terrarium) |
| Buildings | OpenStreetMap via OpenFreeMap |
| Air quality | CAMS atmospheric model via [Open-Meteo Air Quality](https://open-meteo.com/en/docs/air-quality-api) |
| Weather | [Open-Meteo](https://open-meteo.com) |
| Place search | [Photon](https://photon.komoot.io) (OpenStreetMap geocoder by Komoot) |

## Stack

| Part | Tech |
|---|---|
| Frontend | React 19, Vite, MapLibre GL JS, socket.io-client |
| Backend | Node.js, Express, Socket.IO, axios |

## Live

https://ktm-digital-twin.vercel.app (static frontend on Vercel, direct Open-Meteo mode)

## Run locally

Requires Node 20+.

```bash
# 1. Backend (http://localhost:5000)
cd backend
npm install
npm start

# 2. Frontend (new terminal, http://localhost:5173)
cd frontend
npm install
npm run dev
```

The frontend runs on its own; the backend is optional. To use it, set `VITE_BACKEND_URL`
(for example `VITE_BACKEND_URL=http://localhost:5000` in `frontend/.env.local`).

## Deploy

The Vercel project is connected to this repository with `frontend/` as its root directory:
every push to `main` deploys to production, and other branches and pull requests get preview
URLs. To deploy by hand instead:

```bash
cd frontend
vercel deploy --prod
```

## API

| Endpoint | Description |
|---|---|
| `GET /api/telemetry` | Latest weather and AQI readings |
| `GET /api/health` | Status and time of the last update |
| Socket.IO `telemetry:update` | The same payload, pushed on every refresh |

## Roadmap

- Ground-sensor readings (WAQI) alongside the model data
- Traffic and transit layers

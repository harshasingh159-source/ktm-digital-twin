import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre works out its worker's filename at runtime, which the bundler can't see, so the
// production build shipped without it (404) and vector tiles, terrain and labels never loaded.
// Bundle the worker explicitly and hand MapLibre its URL.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import './App.css';
import { AQI_BANDS, AQI_NODES, LANDMARKS, VALLEY_VIEW, aqiBand, weatherLabel } from './data.js';
import { telemetrySource, useTelemetry } from './useTelemetry.js';
import { formatHour, relativeHours, useForecast } from './useForecast.js';
import Timeline from './Timeline.jsx';
import Search from './Search.jsx';
import StreetHUD from './StreetHUD.jsx';
import { useStreetView } from './street.js';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

// A shared link (#zoom/lat/lng/bearing/pitch) skips the intro flight.
const START_HASH = window.location.hash.length > 1 ? window.location.hash : null;

const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path'];

const TERRAIN = { source: 'elevation-dem', exaggeration: 1.4 };

const STYLE = {
  version: 8,
  sources: {
    'esri-satellite': {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri, Maxar'
    },
    'elevation-dem': {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      encoding: 'terrarium',
      maxzoom: 15,
      attribution: 'Terrain: AWS Terrain Tiles'
    },
    // Same tiles as the terrain, but MapLibre renders hillshade better from its own source.
    'hillshade-dem': {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      encoding: 'terrarium',
      maxzoom: 15
    },
    openmaptiles: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet'
    }
  },
  terrain: TERRAIN,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sky: {
    'sky-color': '#0b1f3a',
    'horizon-color': '#9fb8d6',
    'fog-color': '#c9d6e3',
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.7,
    'fog-ground-blend': 0.85,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 10, 1, 14, 0.4, 17, 0]
  },
  light: { anchor: 'viewport', color: '#ffffff', intensity: 0.35, position: [1.5, 200, 40] },
  layers: [
    { id: 'satellite', type: 'raster', source: 'esri-satellite', paint: { 'raster-saturation': -0.1, 'raster-contrast': 0.08 } },
    {
      id: 'hillshade',
      type: 'hillshade',
      source: 'hillshade-dem',
      maxzoom: 14,
      paint: { 'hillshade-exaggeration': 0.25, 'hillshade-shadow-color': '#0b1220', 'hillshade-highlight-color': '#ffffff' }
    },
    {
      id: 'buildings',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13.5,
      paint: {
        'fill-extrusion-color': [
          'interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8],
          0, '#e2e8f0',
          12, '#7dd3fc',
          30, '#0ea5e9',
          60, '#6366f1',
          120, '#f43f5e'
        ],
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 0.9],
        'fill-extrusion-vertical-gradient': true
      }
    },
    // Road network: shown in street view, where you click it to drive.
    {
      id: 'roads',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['in', ['get', 'class'], ['literal', ROAD_CLASSES]]],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], '#fbbf24', ['secondary', 'tertiary'], '#fde68a', '#f8fafc'],
        'line-opacity': 0.55,
        'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 1, 18, 6, 20, 18]
      }
    },
    {
      id: 'roads-hit',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['in', ['get', 'class'], ['literal', ROAD_CLASSES]]],
      layout: { visibility: 'none' },
      paint: { 'line-opacity': 0, 'line-width': 22 }
    },
    {
      id: 'road-names-hit',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 13,
      layout: { visibility: 'none' },
      paint: { 'line-opacity': 0, 'line-width': 10 }
    },
    {
      id: 'road-names',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 15.5,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 15.5, 11, 19, 15],
        'text-rotation-alignment': 'map',
        'text-pitch-alignment': 'viewport',
        'symbol-spacing': 320
      },
      paint: { 'text-color': '#f8fafc', 'text-halo-color': 'rgba(5,10,20,0.85)', 'text-halo-width': 1.6 }
    }
  ]
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function App() {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(new Map());
  const orbitRef = useRef(null);
  const pinRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [painted, setPainted] = useState(false);
  const [active, setActive] = useState(null);
  const [layers, setLayers] = useState({ buildings: true, terrain: true, aqi: true });
  const [orbiting, setOrbiting] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [, setTick] = useState(0);
  const { telemetry, live, error } = useTelemetry();
  const { forecast } = useForecast();
  const street = useStreetView(mapRef, ready);
  const streetMode = street.modeRef;
  const [hourIndex, setHourIndex] = useState(null); // null = live readings
  const [playing, setPlaying] = useState(false);

  const nowIndex = forecast?.nowIndex ?? 0;
  const hour = hourIndex != null ? forecast?.hours[hourIndex] : null;

  // What the map and panel show: live readings, or the hour picked on the timeline.
  const nodes = useMemo(() => {
    if (!hour) return telemetry?.aqiNodes ?? [];
    return AQI_NODES.map((node, i) => {
      const h = hour.nodes[i];
      return { ...node, aqi: h.aqi, pm25: h.pm25, pm10: h.pm10, category: aqiBand(h.aqi).label };
    });
  }, [hour, telemetry]);
  const weather = hour ? hour.weather : telemetry?.weather;

  const pickHour = useCallback(
    (i) => {
      setPlaying(false);
      setHourIndex(i === nowIndex ? null : i);
    },
    [nowIndex]
  );

  // Play: step forward one hour at a time, then stop at the end of the forecast.
  useEffect(() => {
    if (!playing || !forecast) return;
    const last = forecast.hours.length - 1;
    const id = setInterval(() => {
      setHourIndex((i) => {
        const next = (i ?? forecast.nowIndex) + 1;
        if (next >= last) setPlaying(false);
        return Math.min(next, last);
      });
    }, 400);
    return () => clearInterval(id);
  }, [playing, forecast]);

  const togglePlay = () => {
    if (!playing && forecast && (hourIndex ?? nowIndex) >= forecast.hours.length - 1) setHourIndex(nowIndex);
    setPlaying((p) => !p);
  };

  // Re-render every minute so "x min ago" stays fresh
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  const stopOrbit = useCallback(() => {
    if (orbitRef.current) cancelAnimationFrame(orbitRef.current);
    orbitRef.current = null;
    setOrbiting(false);
  }, []);

  const startOrbit = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    let last = performance.now();
    const step = (now) => {
      const dt = now - last;
      last = now;
      map.setBearing(map.getBearing() + Math.min(dt, 50) * 0.006);
      orbitRef.current = requestAnimationFrame(step);
    };
    orbitRef.current = requestAnimationFrame(step);
    setOrbiting(true);
  }, []);

  // Map setup
  useEffect(() => {
    // map.remove() strips the hash from the URL, so a remount (React StrictMode in dev)
    // would lose a shared view. Put the original back before the map reads it.
    if (START_HASH && !window.location.hash) {
      window.history.replaceState(window.history.state, '', START_HASH);
    }
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE,
      ...VALLEY_VIEW, // fallback; a valid #hash overrides it
      maxPitch: 85,
      hash: true,
      attributionControl: { compact: true }
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('error', (e) => console.warn('[map]', e?.error?.message ?? e));

    // Drop the loading screen as soon as imagery starts arriving, not when every tile is in.
    const onData = (e) => {
      if (e.sourceId === 'esri-satellite' && e.tile) {
        setPainted(true);
        map.off('sourcedata', onData);
      }
    };
    map.on('sourcedata', onData);

    map.once('load', () => setPainted(true));

    // 'load' waits for every tile out to the horizon, which in a steep 3D view can take a
    // long time; the controls only need the style's layers to exist.
    map.once('style.load', () => {
      setReady(true);
      if (!START_HASH) {
        // Small intro: drift from the valley overview down to the old city.
        map.flyTo({ center: [85.318, 27.703], zoom: 14.2, pitch: 64, bearing: -25, duration: 6000, essential: true });
      }
    });

    // Building info on click
    const popup = new maplibregl.Popup({ closeButton: false, offset: 8, className: 'twin-popup' });
    map.on('click', 'buildings', (e) => {
      if (streetMode.current !== 'off') return;
      const f = e.features?.[0];
      if (!f) return;
      const h = f.properties.render_height;
      popup
        .setLngLat(e.lngLat)
        .setHTML(`<b>Building</b><br>${h ? `~${Math.round(h)} m tall` : 'Height unknown'}`)
        .addTo(map);
    });
    map.on('mouseenter', 'buildings', () => streetMode.current === 'off' && (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'buildings', () => streetMode.current === 'off' && (map.getCanvas().style.cursor = ''));

    mapRef.current = map;
    if (import.meta.env.DEV) window.__twinMap = map; // handy for debugging in dev only
    return () => {
      if (orbitRef.current) cancelAnimationFrame(orbitRef.current);
      map.remove();
      mapRef.current = null;
    };
  }, [streetMode]);

  // Stop the orbit as soon as the user grabs the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !orbiting) return;
    const stop = (e) => e.originalEvent && stopOrbit();
    map.on('dragstart', stop);
    map.on('wheel', stop);
    map.on('touchstart', stop);
    return () => {
      map.off('dragstart', stop);
      map.off('wheel', stop);
      map.off('touchstart', stop);
    };
  }, [orbiting, stopOrbit]);

  // AQI markers: created once per node, then updated in place so open popups survive scrubbing
  const hasNodes = nodes.length > 0;
  useEffect(() => {
    const map = mapRef.current;
    const markers = markersRef.current;
    if (!map || !layers.aqi || !hasNodes) return;
    AQI_NODES.forEach((node) => {
      const el = document.createElement('button');
      el.className = 'aqi-marker';
      const popup = new maplibregl.Popup({ offset: 18, className: 'twin-popup' });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([node.lng, node.lat]).setPopup(popup).addTo(map);
      markers.set(node.id, { marker, el, popup });
    });
    return () => {
      markers.forEach(({ marker }) => marker.remove());
      markers.clear();
    };
  }, [layers.aqi, hasNodes]);

  const whenLabel = hour ? formatHour(hour.time) : null;
  useEffect(() => {
    nodes.forEach((node) => {
      const m = markersRef.current.get(node.id);
      if (!m) return;
      const band = aqiBand(node.aqi);
      m.el.style.setProperty('--c', band.color);
      m.el.textContent = node.aqi ?? '–';
      m.el.setAttribute('aria-label', `${node.name}: AQI ${node.aqi ?? 'unknown'}, ${band.label}`);
      m.popup.setHTML(
        `<b>${escapeHtml(node.name)}</b>${whenLabel ? ` <small>· ${escapeHtml(whenLabel)}</small>` : ''}<br>` +
          `<span class="dot" style="background:${band.color}"></span>US AQI ${node.aqi ?? 'n/a'} · ${escapeHtml(band.label)}` +
          (node.pm25 != null
            ? `<br><small>PM2.5 ${Math.round(node.pm25)} µg/m³ · PM10 ${Math.round(node.pm10)} µg/m³</small>`
            : '')
      );
    });
  }, [nodes, whenLabel, layers.aqi, hasNodes]);

  // Layer toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty('buildings', 'visibility', layers.buildings ? 'visible' : 'none');
    map.setTerrain(layers.terrain ? TERRAIN : null);
  }, [layers.buildings, layers.terrain, ready]);

  // Entering street view stops the orbit and, on phones, tucks the panel away.
  const prepStreet = () => {
    stopOrbit();
    if (window.matchMedia('(max-width: 640px)').matches) setPanelOpen(false);
  };

  const fly = (opts, id = null) => {
    const map = mapRef.current;
    if (!map) return;
    if (street.mode !== 'off') street.exit();
    stopOrbit();
    setActive(id);
    map.flyTo({ duration: 2600, essential: true, ...opts });
    if (window.matchMedia('(max-width: 640px)').matches) setPanelOpen(false);
  };

  const flyToLandmark = (lm) =>
    fly({ center: lm.coords, zoom: lm.zoom ?? 16.5, pitch: lm.pitch, bearing: lm.bearing }, lm.id);

  // Search result: fly there and drop a pin whose popup offers street view.
  const onSearchPick = (r) => {
    const map = mapRef.current;
    if (!map) return;
    pinRef.current?.remove();
    const el = document.createElement('div');
    el.className = 'pin';
    const box = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = r.name;
    box.append(title);
    if (r.detail) {
      const d = document.createElement('small');
      d.textContent = r.detail;
      box.append(document.createElement('br'), d);
    }
    const btn = document.createElement('button');
    btn.className = 'popup-action';
    btn.textContent = 'Street view here';
    btn.onclick = () => {
      pinRef.current?.getPopup()?.remove();
      prepStreet();
      street.enterAt(r.coords);
    };
    box.append(btn);
    const popup = new maplibregl.Popup({ offset: 30, className: 'twin-popup' }).setDOMContent(box);
    pinRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(r.coords).setPopup(popup).addTo(map);
    fly({ center: r.coords, zoom: 17, pitch: 60 });
    map.once('moveend', () => pinRef.current && !pinRef.current.getPopup().isOpen() && pinRef.current.togglePopup());
  };

  const toggle = (key) => setLayers((l) => ({ ...l, [key]: !l[key] }));

  const nowTime = forecast?.hours[nowIndex]?.time;
  const wl = weatherLabel(weather?.weatherCode, weather?.isDay);
  const valid = nodes.filter((n) => n.aqi != null);
  const avgAqi = valid.length ? Math.round(valid.reduce((s, n) => s + n.aqi, 0) / valid.length) : null;
  const avgBand = aqiBand(avgAqi);

  return (
    <div className={`app ${panelOpen ? 'panel-open' : ''}`}>
      <div ref={containerRef} className="map" />

      {!painted && (
        <div className="loader">
          <div className="spinner" />
          <span>Loading the valley…</span>
        </div>
      )}

      <StreetHUD street={street} />

      {street.mode === 'off' && ready && (
        <button className="street-fab" onClick={() => {
            prepStreet();
            street.startPick();
          }} title="Explore at street level">
          <span aria-hidden="true">🚶</span> Street view
        </button>
      )}

      {hour && (
        <div className={`time-banner ${street.mode !== 'off' ? 'lowered' : ''}`} role="status">
          <span className={`tag ${hour.time > nowTime ? 'forecast' : 'past'}`}>
            {hour.time > nowTime ? 'Forecast' : 'Past'}
          </span>
          {formatHour(hour.time)} · {relativeHours(hour.time, nowTime)}
          <button onClick={() => pickHour(nowIndex)}>Back to live</button>
        </div>
      )}

      <aside className={`panel ${panelOpen ? 'open' : 'closed'}`}>
        <header className="panel-head">
          <div>
            <h1>Kathmandu Digital Twin</h1>
            <p className="sub">Satellite · 3D terrain · OSM buildings</p>
          </div>
          <button
            className="icon-btn"
            onClick={() => setPanelOpen((o) => !o)}
            aria-expanded={panelOpen}
            aria-label={panelOpen ? 'Collapse panel' : 'Expand panel'}
          >
            {panelOpen ? '−' : '+'}
          </button>
        </header>

        <div className="panel-body">
          <Search onPick={onSearchPick} />

          <section className="conditions">
            <div className="cond">
              <span className="cond-icon">{wl.icon}</span>
              <div>
                <div className="cond-value">{weather ? `${Math.round(weather.temperature)}°C` : '—'}</div>
                <div className="cond-label">{weather ? wl.text : 'Weather'}</div>
              </div>
            </div>
            <div className="cond">
              <span className="cond-aqi" style={{ background: avgBand.color }}>{avgAqi ?? '–'}</span>
              <div>
                <div className="cond-value small">{avgAqi != null ? avgBand.short ?? avgBand.label : 'AQI'}</div>
                <div className="cond-label">{hour ? 'Valley avg AQI' : 'Valley avg AQI now'}</div>
              </div>
            </div>
            {weather && (
              <div className="cond-meta">
                {weather.apparentTemperature != null && `Feels ${Math.round(weather.apparentTemperature)}° · `}Wind {Math.round(weather.windSpeed)} km/h
                {weather.humidity != null && ` · Humidity ${weather.humidity}%`}
              </div>
            )}
          </section>

          {forecast && (
            <section>
              <div className="label-row">
                <h2>Air-quality timeline</h2>
                <span className="muted small">past 24 h · next 48 h</span>
              </div>
              <Timeline
                hours={forecast.hours}
                nowIndex={nowIndex}
                index={hourIndex ?? nowIndex}
                onChange={pickHour}
                playing={playing}
                onTogglePlay={togglePlay}
              />
            </section>
          )}

          <section>
            <div className="label-row">
              <h2>Fly to</h2>
              <button className="link" onClick={() => fly(VALLEY_VIEW)}>Whole valley</button>
            </div>
            <div className="places">
              {LANDMARKS.map((lm) => (
                <button
                  key={lm.id}
                  className={`place ${active === lm.id ? 'active' : ''}`}
                  onClick={() => flyToLandmark(lm)}
                >
                  <span className="place-name">{lm.name}</span>
                  <span className="place-kind">{lm.kind}</span>
                </button>
              ))}
            </div>
          </section>

          <section>
            <div className="label-row">
              <h2>Air quality</h2>
              {hour ? (
                <button className="link" onClick={() => pickHour(nowIndex)}>Back to live</button>
              ) : (
                <span className={`live ${live ? 'on' : ''}`}>
                  <i /> {live ? 'Live' : error ?? 'Connecting'}
                </span>
              )}
            </div>
            {nodes.length === 0 ? (
              <div className="muted">{error ? 'Could not load readings.' : 'Fetching readings…'}</div>
            ) : (
              <div className="aqi-list">
                {[...nodes]
                  .sort((a, b) => (b.aqi ?? -1) - (a.aqi ?? -1))
                  .map((n) => {
                    const band = aqiBand(n.aqi);
                    return (
                      <button
                        key={n.id}
                        className="aqi-row"
                        onClick={() => fly({ center: [n.lng, n.lat], zoom: 15, pitch: 60 })}
                        title={band.label}
                      >
                        <span>{n.name}</span>
                        <span className="bar">
                          <span style={{ width: `${Math.min(100, ((n.aqi ?? 0) / 300) * 100)}%`, background: band.color }} />
                        </span>
                        <span className="pill" style={{ background: band.color }}>{n.aqi ?? '–'}</span>
                      </button>
                    );
                  })}
              </div>
            )}
            <div className="legend">
              {AQI_BANDS.slice(0, 5).map((b) => (
                <span key={b.label} title={b.label}>
                  <i style={{ background: b.color }} />
                  {b.short ?? b.label}
                </span>
              ))}
            </div>
          </section>

          <section>
            <h2>Layers</h2>
            <div className="toggles">
              {[
                ['terrain', '3D terrain'],
                ['buildings', 'Buildings'],
                ['aqi', 'AQI markers']
              ].map(([key, label]) => (
                <label key={key} className="toggle">
                  <input type="checkbox" checked={layers[key]} onChange={() => toggle(key)} />
                  <span className="switch" />
                  {label}
                </label>
              ))}
            </div>
            <button
              className={`orbit ${orbiting ? 'on' : ''}`}
              onClick={orbiting ? stopOrbit : startOrbit}
              disabled={!ready || street.mode !== 'off'}
            >
              {orbiting ? '■ Stop orbit' : '⟳ Orbit camera'}
            </button>
          </section>

          <footer className="foot">
            {telemetry?.lastUpdated && <>Updated {timeAgo(telemetry.lastUpdated)} · </>}
            US AQI from CAMS via{' '}
            <a href="https://open-meteo.com" target="_blank" rel="noreferrer">Open-Meteo</a> · Search by{' '}
            <a href="https://photon.komoot.io" target="_blank" rel="noreferrer">Photon</a>
            {telemetrySource === 'socket' && ' · via backend'}
          </footer>
        </div>
      </aside>
    </div>
  );
}

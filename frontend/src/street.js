import { useCallback, useEffect, useRef, useState } from 'react';

// Street-level mode: a low, steep camera that you move with the keyboard / on-screen pad,
// look around by dragging, or that drives itself along an OpenStreetMap road you click.

const STREET_ZOOM = 19.4;
const STREET_PITCH = 83;
const SPEED = 9; // m/s, a slow drive
const FAST = 3; // Shift multiplier
const TURN = 70; // deg/s
const LOOK = 30; // deg/s
const M_PER_DEG = 111320;

const KEYMAP = {
  w: 'forward', arrowup: 'forward',
  s: 'back', arrowdown: 'back',
  a: 'left', arrowleft: 'left',
  d: 'right', arrowright: 'right',
  q: 'up', e: 'down',
  shift: 'fast'
};

// --- geometry (small distances, equirectangular is plenty) ---
function dist(a, b) {
  const k = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * M_PER_DEG;
}
function bearing(a, b) {
  const k = Math.cos(a[1] * (Math.PI / 180));
  return (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI;
}
function offset(p, deg, m) {
  const r = (deg * Math.PI) / 180;
  const k = Math.cos(p[1] * (Math.PI / 180));
  return [p[0] + (Math.sin(r) * m) / (M_PER_DEG * k), p[1] + (Math.cos(r) * m) / M_PER_DEG];
}
function angleDiff(from, to) {
  return ((to - from + 540) % 360) - 180;
}
function lines(geom) {
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  return [];
}
function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Nearest point on any of the feature's lines to p: { line, seg, point, d }
function nearestOnLines(lineList, p) {
  let best = null;
  for (const line of lineList) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      const len = dist(a, b);
      if (len === 0) continue;
      // project p onto ab in local metres
      const k = Math.cos(a[1] * (Math.PI / 180));
      const ax = (b[0] - a[0]) * k;
      const ay = b[1] - a[1];
      const px = (p[0] - a[0]) * k;
      const py = p[1] - a[1];
      const t = Math.max(0, Math.min(1, (px * ax + py * ay) / (ax * ax + ay * ay)));
      const q = lerp(a, b, t);
      const d = dist(p, q);
      if (!best || d < best.d) best = { line, seg: i, point: q, d };
    }
  }
  return best;
}

// From a point on a line, the path onward in whichever direction is closest to `heading`.
function pathFrom(hit, heading) {
  const { line, seg, point } = hit;
  const forward = [point, ...line.slice(seg + 1)];
  const backward = [point, ...line.slice(0, seg + 1).reverse()];
  const usable = [forward, backward].filter((p) => p.length > 1 && dist(p[0], p[p.length - 1]) > 1);
  if (!usable.length) return null;
  usable.sort((x, y) => Math.abs(angleDiff(heading, bearing(x[0], x[1]))) - Math.abs(angleDiff(heading, bearing(y[0], y[1]))));
  return usable[0];
}

export function roadName(props) {
  return props?.name_en || props?.['name:latin'] || props?.name || null;
}

// Road geometry carries no names in these tiles; they live in transportation_name.
function nameAt(map, p) {
  const px = map.project(p);
  const feats = map.queryRenderedFeatures(
    [
      [px.x - 24, px.y - 24],
      [px.x + 24, px.y + 24]
    ],
    { layers: ['road-names-hit'] }
  );
  let best = null;
  for (const f of feats) {
    const hit = nearestOnLines(lines(f.geometry), p);
    const name = roadName(f.properties);
    if (hit && name && hit.d < 25 && (!best || hit.d < best.d)) best = { d: hit.d, name };
  }
  return best?.name ?? null;
}

export function useStreetView(mapRef, ready) {
  const [mode, setMode] = useState('off'); // off | pick | on
  const [driving, setDriving] = useState(null); // { name } while auto-driving
  const [heading, setHeading] = useState(0);
  const keys = useRef(new Set());
  const drive = useRef(null); // { path, i, pos, name, cls }
  const raf = useRef(null);
  const modeRef = useRef(mode);
  const saved = useRef(null);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const setRoadsVisible = useCallback(
    (on) => {
      const map = mapRef.current;
      if (!map?.getLayer('roads')) return;
      for (const id of ['roads', 'roads-hit', 'road-names-hit']) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    },
    [mapRef]
  );

  const stopDriving = useCallback(() => {
    drive.current = null;
    setDriving(null);
  }, []);

  // Start following the road nearest to lngLat
  const driveFrom = useCallback(
    (lngLat, feature) => {
      const map = mapRef.current;
      const hit = nearestOnLines(lines(feature.geometry), lngLat);
      if (!hit || hit.d > 40) return false;
      const path = pathFrom(hit, map.getBearing());
      if (!path) return false;
      drive.current = { path, i: 0, pos: path[0], name: nameAt(map, path[0]), cls: feature.properties.class };
      setDriving({ name: drive.current.name });
      return true;
    },
    [mapRef]
  );

  // At the end of a tile-clipped line, look for the same road continuing on.
  const continueDrive = useCallback(() => {
    const map = mapRef.current;
    const d = drive.current;
    const end = d.path[d.path.length - 1];
    const lastBearing = bearing(d.path[Math.max(0, d.path.length - 2)], end);
    const px = map.project(end);
    const feats = map.queryRenderedFeatures(
      [
        [px.x - 40, px.y - 40],
        [px.x + 40, px.y + 40]
      ],
      { layers: ['roads-hit'] }
    );
    // The road may carry on from another line's end, straight through a middle vertex (OSM ways
    // aren't always split at junctions), or after a small gap between tile-clipped pieces.
    let best = null;
    for (const f of feats) {
      for (const line of lines(f.geometry)) {
        const hit = nearestOnLines([line], end);
        if (!hit || hit.d > 12) continue;
        const options = [
          [hit.point, ...line.slice(hit.seg + 1)],
          [hit.point, ...line.slice(0, hit.seg + 1).reverse()]
        ];
        for (const opt of options) {
          const next = opt.filter((v, i) => i === 0 || dist(opt[0], v) > 0.5);
          if (next.length < 2 || dist(next[0], next[next.length - 1]) < 3) continue;
          const turn = Math.abs(angleDiff(lastBearing, bearing(next[0], next[1])));
          if (turn > 75) continue;
          const score = turn + hit.d * 2 + (f.properties.class === d.cls ? 0 : 30);
          if (!best || score < best.score) best = { score, path: [end, ...next], f };
        }
      }
    }
    if (!best) return false;
    drive.current = { path: best.path, i: 0, pos: end, name: nameAt(map, best.path[1]) ?? d.name, cls: best.f.properties.class };
    setDriving({ name: drive.current.name });
    return true;
  }, [mapRef]);

  // Animation loop
  useEffect(() => {
    if (mode !== 'on') return;
    const map = mapRef.current;
    let last = performance.now();
    let lastHud = 0;
    const tick = (now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const k = keys.current;
      // Only take the camera when steering or driving, so fly-ins and drag-look aren't cancelled.
      if (!drive.current && ![...k].some((x) => x !== 'fast')) {
        if (now - lastHud > 200) {
          lastHud = now;
          setHeading(((map.getBearing() % 360) + 360) % 360);
        }
        raf.current = requestAnimationFrame(tick);
        return;
      }
      let center = map.getCenter().toArray();
      let b = map.getBearing();
      let pitch = map.getPitch();
      const fast = k.has('fast') ? FAST : 1;

      if (drive.current) {
        const d = drive.current;
        let step = SPEED * fast * dt;
        while (step > 0 && d.i < d.path.length - 1) {
          const next = d.path[d.i + 1];
          const left = dist(d.pos, next);
          if (left <= step) {
            step -= left;
            d.pos = next;
            d.i++;
          } else {
            d.pos = lerp(d.pos, next, step / left);
            step = 0;
          }
        }
        center = d.pos;
        // aim at a point ~18 m further along the path for smooth cornering
        let ahead = d.pos;
        let need = 18;
        for (let j = d.i; j < d.path.length - 1 && need > 0; j++) {
          const a = j === d.i ? d.pos : d.path[j];
          const seg = dist(a, d.path[j + 1]);
          ahead = seg >= need ? lerp(a, d.path[j + 1], need / seg) : d.path[j + 1];
          need -= seg;
        }
        if (dist(d.pos, ahead) > 0.5) b += angleDiff(b, bearing(d.pos, ahead)) * Math.min(1, dt * 2.5);
        if (d.i >= d.path.length - 1 && !continueDrive()) stopDriving();
      } else {
        const move = (k.has('forward') ? 1 : 0) - (k.has('back') ? 1 : 0);
        if (move) center = offset(center, b, move * SPEED * fast * dt);
        const turn = (k.has('right') ? 1 : 0) - (k.has('left') ? 1 : 0);
        b += turn * TURN * dt;
      }
      const look = (k.has('down') ? 1 : 0) - (k.has('up') ? 1 : 0);
      if (look) pitch = Math.max(50, Math.min(85, pitch - look * LOOK * dt));

      map.jumpTo({ center, bearing: b, pitch });
      if (now - lastHud > 200) {
        lastHud = now;
        setHeading(((b % 360) + 360) % 360);
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [mode, mapRef, continueDrive, stopDriving]);

  // Drag to look around (instead of panning) while at street level
  useEffect(() => {
    if (mode !== 'on') return;
    const map = mapRef.current;
    const el = map.getCanvasContainer();
    let start = null;
    const onDown = (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      start = { x: e.clientX, y: e.clientY, b: map.getBearing(), p: map.getPitch(), id: e.pointerId };
    };
    const onMove = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) < 4) return;
      if (drive.current) stopDriving();
      map.jumpTo({ bearing: start.b - dx * 0.25, pitch: Math.max(50, Math.min(85, start.p + dy * 0.15)) });
    };
    const onUp = () => (start = null);
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    map.dragPan.disable();
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.keyboard.disable();
    return () => {
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      map.dragPan.enable();
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.keyboard.enable();
    };
  }, [mode, mapRef, stopDriving]);

  // Enter street level at a point; if a road is there, start driving along it.
  const enterAt = useCallback(
    (lngLat) => {
      const map = mapRef.current;
      if (!map) return;
      const p = Array.isArray(lngLat) ? lngLat : [lngLat.lng, lngLat.lat];
      if (modeRef.current !== 'on') {
        const c = map.getCenter();
        saved.current = { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      }
      setRoadsVisible(true);
      setMode('on');
      stopDriving();
      map.flyTo({ center: p, zoom: STREET_ZOOM, pitch: STREET_PITCH, bearing: map.getBearing(), duration: 2200, essential: true });
      map.once('moveend', () => {
        if (modeRef.current !== 'on') return;
        const px = map.project(p);
        const feats = map.queryRenderedFeatures(
          [
            [px.x - 16, px.y - 16],
            [px.x + 16, px.y + 16]
          ],
          { layers: ['roads-hit'] }
        );
        const nearest = feats
          .map((f) => ({ f, hit: nearestOnLines(lines(f.geometry), p) }))
          .filter((x) => x.hit)
          .sort((a, b) => a.hit.d - b.hit.d)[0];
        if (nearest) {
          // face along the road before setting off
          const path = pathFrom(nearest.hit, map.getBearing());
          if (path) map.easeTo({ bearing: bearing(path[0], path[1]), duration: 600 });
        }
      });
    },
    [mapRef, setRoadsVisible, stopDriving]
  );

  const exit = useCallback(() => {
    const map = mapRef.current;
    stopDriving();
    keys.current.clear();
    setMode('off');
    setRoadsVisible(false);
    if (!map) return;
    const c = map.getCenter();
    map.flyTo({
      center: [c.lng, c.lat],
      zoom: Math.min(saved.current?.zoom ?? 16, 16.2),
      pitch: Math.min(saved.current?.pitch ?? 60, 65),
      bearing: map.getBearing(),
      duration: 1800,
      essential: true
    });
  }, [mapRef, setRoadsVisible, stopDriving]);

  // Keyboard
  useEffect(() => {
    if (mode === 'off') return;
    const typing = (e) => /input|textarea|select/i.test(e.target.tagName);
    const down = (e) => {
      if (typing(e)) return;
      if (e.key === 'Escape') {
        if (modeRef.current === 'pick') setMode('off');
        else exit();
        return;
      }
      const action = KEYMAP[e.key.toLowerCase()];
      if (!action || modeRef.current !== 'on') return;
      e.preventDefault();
      if (['forward', 'back', 'left', 'right'].includes(action)) stopDriving();
      keys.current.add(action);
    };
    const up = (e) => {
      const action = KEYMAP[e.key.toLowerCase()];
      if (action) keys.current.delete(action);
    };
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [mode, stopDriving, exit]);


  // Map clicks: drop in while picking; drive a clicked road while at street level.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const onClick = (e) => {
      if (modeRef.current === 'pick') {
        enterAt(e.lngLat);
        return;
      }
      if (modeRef.current !== 'on') return;
      const feats = map.queryRenderedFeatures(
        [
          [e.point.x - 10, e.point.y - 10],
          [e.point.x + 10, e.point.y + 10]
        ],
        { layers: ['roads-hit'] }
      );
      const p = [e.lngLat.lng, e.lngLat.lat];
      const nearest = feats
        .map((f) => ({ f, hit: nearestOnLines(lines(f.geometry), p) }))
        .filter((x) => x.hit)
        .sort((a, b) => a.hit.d - b.hit.d)[0];
      if (nearest) {
        // jump the camera onto the road, then follow it
        driveFrom(p, nearest.f);
      }
    };
    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [mapRef, ready, enterAt, driveFrom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = mode === 'pick' ? 'crosshair' : '';
  }, [mode, mapRef]);

  const press = useCallback(
    (action, isDown) => {
      if (isDown) {
        if (['forward', 'back', 'left', 'right'].includes(action)) stopDriving();
        keys.current.add(action);
      } else keys.current.delete(action);
    },
    [stopDriving]
  );

  return {
    mode,
    modeRef,
    heading,
    driving,
    startPick: () => setMode('pick'),
    cancelPick: () => setMode('off'),
    enterAt,
    exit,
    stopDriving,
    press
  };
}

export function compass(deg) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

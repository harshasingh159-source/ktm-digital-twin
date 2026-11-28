import { useEffect, useRef, useState } from 'react';

// Place search inside the valley via Photon (OpenStreetMap geocoder by Komoot, no key).
const BBOX = '85.18,27.55,85.58,27.83';

function describe(p) {
  const parts = [p.street, p.district || p.locality, p.city].filter(Boolean);
  const kind = p.osm_value && p.osm_value !== 'yes' ? p.osm_value.replace(/_/g, ' ') : null;
  return [kind, ...new Set(parts)].filter(Boolean).slice(0, 3).join(' · ');
}

export default function Search({ onPick }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState('idle'); // idle | loading | done | error
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const boxRef = useRef(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      setStatus('loading');
      try {
        const url = new URL('https://photon.komoot.io/api/');
        url.search = new URLSearchParams({ q: term, bbox: BBOX, lat: 27.7, lon: 85.32, limit: 7, lang: 'en' });
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error(res.status);
        const data = await res.json();
        const seen = new Set();
        const list = data.features
          .map((f) => ({
            id: `${f.properties.osm_type}${f.properties.osm_id}`,
            name: f.properties.name || f.properties.street || 'Unnamed place',
            detail: describe(f.properties),
            coords: f.geometry.coordinates,
            extent: f.properties.extent
          }))
          .filter((r) => (seen.has(r.name + r.detail) ? false : seen.add(r.name + r.detail)));
        setResults(list);
        setCursor(-1);
        setStatus('done');
      } catch (e) {
        if (e.name !== 'AbortError') setStatus('error');
      }
    }, 280);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const close = (e) => !boxRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const pick = (r) => {
    setQ(r.name);
    setOpen(false);
    onPick(r);
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setCursor((c) => Math.min(results.length - 1, c + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter' && results.length) {
      pick(results[Math.max(0, cursor)]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      e.currentTarget.blur();
    }
  };

  const showList = open && q.trim().length >= 2;

  return (
    <div className="search" ref={boxRef}>
      <span className="search-icon" aria-hidden="true">⌕</span>
      <input
        type="search"
        placeholder="Search places in the valley"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          if (e.target.value.trim().length < 2) setResults([]);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        role="combobox"
        aria-expanded={showList}
        aria-controls="search-results"
        aria-autocomplete="list"
        aria-label="Search places"
      />
      {showList && (
        <ul className="search-results" id="search-results" role="listbox">
          {status === 'loading' && !results.length && <li className="search-msg">Searching…</li>}
          {status === 'error' && <li className="search-msg">Search is unavailable right now.</li>}
          {status === 'done' && !results.length && <li className="search-msg">No places found in the valley.</li>}
          {results.map((r, i) => (
            <li key={r.id} role="option" aria-selected={i === cursor}>
              <button className={i === cursor ? 'hl' : ''} onClick={() => pick(r)} onMouseEnter={() => setCursor(i)}>
                <span className="r-name">{r.name}</span>
                {r.detail && <span className="r-detail">{r.detail}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

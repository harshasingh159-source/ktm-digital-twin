import { useState } from 'react';
import { aqiBand } from './data.js';
import { formatHour, relativeHours } from './useForecast.js';

const W = 288;
const H = 46;

// Hourly valley-average AQI as a bar strip. A transparent range input sits on top,
// so clicking, dragging and the keyboard all scrub natively.
export default function Timeline({ hours, nowIndex, index, onChange, playing, onTogglePlay }) {
  const [hover, setHover] = useState(null);
  const n = hours.length;
  const step = W / n;
  const barW = Math.max(1, step - 1);
  const max = Math.max(200, ...hours.map((h) => h.avgAqi ?? 0));
  const shown = hours[hover ?? index];
  const band = aqiBand(shown?.avgAqi);
  const nowTime = hours[nowIndex]?.time;

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n))));
  };

  return (
    <div className="timeline">
      <div className="tl-head">
        <div>
          <div className="tl-time">
            {formatHour(shown.time)}
            <span className="tl-rel">{relativeHours(shown.time, nowTime)}</span>
          </div>
          <div className="tl-sub">
            Valley avg <b>{shown.avgAqi ?? '–'}</b> · {band.label}
            {shown.weather && ` · ${Math.round(shown.weather.temperature)}°C`}
          </div>
        </div>
        <div className="tl-buttons">
          <button className="icon-btn" onClick={onTogglePlay} aria-label={playing ? 'Pause' : 'Play forecast'}>
            {playing ? '❚❚' : '▶'}
          </button>
          <button className="chip" onClick={() => onChange(nowIndex)} disabled={index === nowIndex && !playing}>
            Now
          </button>
        </div>
      </div>

      <div className="tl-chart" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="tl-base" />
          {hours.map((h, i) => {
            const bh = h.avgAqi == null ? 0 : Math.max(2, (h.avgAqi / max) * (H - 4));
            return (
              <rect
                key={h.time}
                x={i * step}
                y={H - bh}
                width={barW}
                height={bh}
                rx={Math.min(1.5, barW / 2)}
                fill={aqiBand(h.avgAqi).color}
                opacity={i === index ? 1 : i < nowIndex ? 0.35 : hover === i ? 0.95 : 0.7}
              />
            );
          })}
          <line x1={nowIndex * step + barW / 2} x2={nowIndex * step + barW / 2} y1="0" y2={H} className="tl-now" />
          <rect x={index * step - 1} y="0" width={barW + 2} height={H} className="tl-cursor" />
        </svg>
        <input
          type="range"
          min="0"
          max={n - 1}
          value={index}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label="Forecast hour"
          aria-valuetext={`${formatHour(hours[index].time)}, average AQI ${hours[index].avgAqi ?? 'unknown'}`}
        />
      </div>

      <div className="tl-axis">
        <span>{formatHour(hours[0].time, false)} yesterday</span>
        <span className="tl-axis-now" style={{ left: `${((nowIndex + 0.5) / n) * 100}%` }}>Now</span>
        <span>+48 h</span>
      </div>
    </div>
  );
}

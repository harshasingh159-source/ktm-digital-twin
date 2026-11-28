import { compass } from './street.js';

function PadButton({ action, label, children, press }) {
  const on = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press(action, true);
  };
  const off = () => press(action, false);
  return (
    <button
      className={`pad-btn pad-${action}`}
      aria-label={label}
      onPointerDown={on}
      onPointerUp={off}
      onPointerCancel={off}
      onLostPointerCapture={off}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

export default function StreetHUD({ street }) {
  if (street.mode === 'pick') {
    return (
      <div className="street-pick" role="status">
        <span className="street-dot" />
        Click any street on the map to drop in
        <button onClick={street.cancelPick}>Cancel</button>
      </div>
    );
  }
  if (street.mode !== 'on') return null;

  return (
    <>
      <div className="street-bar" role="status">
        <span className="street-tag">Street view</span>
        <span className="street-heading" title="Heading">
          <span className="needle" style={{ transform: `rotate(${-street.heading}deg)` }}>▲</span>
          {compass(street.heading)} {Math.round(street.heading)}°
        </span>
        {street.driving ? (
          <span className="street-driving">
            Driving{street.driving.name ? <> · <b>{street.driving.name}</b></> : ' along road'}
            <button className="chip" onClick={street.stopDriving}>Stop</button>
          </span>
        ) : (
          <span className="street-hint">Click a road to drive along it</span>
        )}
        <button className="street-exit" onClick={street.exit}>Exit</button>
      </div>

      <div className="street-pad" aria-label="Street view controls">
        <PadButton action="forward" label="Move forward" press={street.press}>▲</PadButton>
        <PadButton action="left" label="Turn left" press={street.press}>↶</PadButton>
        <PadButton action="right" label="Turn right" press={street.press}>↷</PadButton>
        <PadButton action="back" label="Move back" press={street.press}>▼</PadButton>
      </div>

      <div className="street-keys">
        <kbd>W</kbd><kbd>S</kbd> move · <kbd>A</kbd><kbd>D</kbd> turn · <kbd>Q</kbd><kbd>E</kbd> look ·{' '}
        <kbd>Shift</kbd> faster · drag to look around · <kbd>Esc</kbd> exit
      </div>
    </>
  );
}

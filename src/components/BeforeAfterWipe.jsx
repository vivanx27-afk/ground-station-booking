import { useState } from 'react';

/**
 * Before / After Wipe comparison across the 24-hour timeline.
 * Drag the slider horizontally to sweep between the BEFORE schedule (left)
 * and AFTER rebuilt schedule (right).
 */
export default function BeforeAfterWipe({
  stations,
  beforeSchedule,
  afterSchedule,
  windowStartMs,
  durationHours = 24,
}) {
  const [wipePct, setWipePct] = useState(50);
  const totalMs = durationHours * 60 * 60 * 1000;

  if (!beforeSchedule || !afterSchedule) return null;

  const renderRows = (schedule, variant) =>
    stations.map((st) => {
      const booked = schedule.booked.filter((b) => b.stationName === st.name);
      return (
        <div className="wipe-row" key={`${variant}-${st.name}`}>
          <div className="wipe-label">{st.name}</div>
          <div className="wipe-track">
            {booked.map((b) => {
              const left = Math.max(0, ((b.startMs - windowStartMs) / totalMs) * 100);
              const width = Math.max(0.8, ((b.endMs - b.startMs) / totalMs) * 100);
              return (
                <span
                  key={`${variant}-${b.id}`}
                  className={`wipe-bar wipe-bar--${variant}`}
                  style={{ left: `${left}%`, width: `${width}%` }}
                  title={`${b.satelliteName} @ ${b.stationName} (${b.startTime.slice(11, 16)} UTC)`}
                />
              );
            })}
          </div>
        </div>
      );
    });

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Before / After Timeline Wipe</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Drag the slider to compare the schedule before (muted left) vs after (cyan right) the latest change.
          </p>
        </div>
        <span className="mono muted" style={{ fontSize: '12px' }}>
          BEFORE {wipePct}% | AFTER {100 - wipePct}%
        </span>
      </div>

      <div className="wipe-stage">
        {/* Base layer: BEFORE schedule */}
        <div className="wipe-layer wipe-layer--before">
          <div className="wipe-badge wipe-badge--left mono">BEFORE ({beforeSchedule.booked.length})</div>
          {renderRows(beforeSchedule, 'before')}
        </div>

        {/* Clipped overlay: AFTER schedule */}
        <div
          className="wipe-layer wipe-layer--after"
          style={{ clipPath: `inset(0 0 0 ${wipePct}%)` }}
        >
          <div className="wipe-badge wipe-badge--right mono">AFTER ({afterSchedule.booked.length})</div>
          {renderRows(afterSchedule, 'after')}
        </div>

        {/* Vertical divider line */}
        <div className="wipe-divider" style={{ left: `${wipePct}%` }} aria-hidden="true" />
      </div>

      <input
        type="range"
        className="wipe-range"
        min="0"
        max="100"
        value={wipePct}
        onChange={(e) => setWipePct(Number(e.target.value))}
        aria-label="Before and after timeline wipe slider"
      />
    </section>
  );
}

/**
 * 24-hour horizontal pass timeline grouped by ground station.
 *
 * Each row is one ground station; each bar is a predicted pass placed at its
 * exact start/end time inside the 24-hour window.
 *   - Solid cyan bar:   booked contact
 *   - Dashed bar:       conflict-rejected pass (click to inspect!)
 *   - Muted dot/bar:    station offline or quota already met
 */

function formatHour(ms) {
  return new Date(ms).toISOString().slice(11, 16);
}

export default function PassTimeline({
  stations,
  schedule,
  windowStart,
  activeTimeMs,
  durationHours = 24,
  onSelectDecision,
}) {
  const startMs = windowStart.getTime();
  const totalMs = durationHours * 60 * 60 * 1000;
  const ticks = [0, 6, 12, 18, 24];
  const playheadPct =
    activeTimeMs !== undefined
      ? Math.max(0, Math.min(100, ((activeTimeMs - startMs) / totalMs) * 100))
      : null;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>24-Hour Pass Timeline ({schedule.strategy === 'priority' ? 'Priority' : 'FCFS'})</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Click any pass bar to view its booking decision below. Times in UTC.
          </p>
        </div>

        <div className="legend-row">
          <span className="legend-item">
            <span className="timeline-swatch timeline-swatch--booked" /> Booked
          </span>
          <span className="legend-item">
            <span className="timeline-swatch timeline-swatch--conflict" /> Conflict
          </span>
          <span className="legend-item">
            <span className="timeline-swatch timeline-swatch--quota" /> Quota met / Offline
          </span>
        </div>
      </div>

      <div className="timeline-scroll">
        <div className="timeline-inner">
          {/* Hour axis */}
          <div className="timeline-row timeline-row--axis">
            <div className="timeline-label" />
            <div className="timeline-track timeline-track--axis">
              {ticks.map((h) => (
                <span
                  key={h}
                  className="timeline-tick"
                  style={{ left: `${(h / durationHours) * 100}%` }}
                >
                  {formatHour(startMs + h * 3600 * 1000)}
                </span>
              ))}
            </div>
          </div>

          {/* One row per station */}
          {stations.map((station) => {
            const stationDecisions = schedule.decisions.filter(
              (d) => d.pass.stationName === station.name
            );

            return (
              <div className="timeline-row" key={station.name}>
                <div className="timeline-label">
                  <span>{station.name}</span>
                  {!station.online && (
                    <span className="pill pill--offline">Off</span>
                  )}
                </div>

                <div
                  className={`timeline-track ${!station.online ? 'timeline-track--offline' : ''}`}
                >
                  {playheadPct !== null && (
                    <span
                      className="timeline-playhead"
                      style={{ left: `${playheadPct}%` }}
                      aria-hidden="true"
                    />
                  )}
                  {stationDecisions.map((decision) => {
                    const leftPct = Math.max(
                      0,
                      ((decision.pass.startMs - startMs) / totalMs) * 100
                    );
                    const widthPct = Math.max(
                      0.7,
                      ((decision.pass.endMs - decision.pass.startMs) / totalMs) * 100
                    );

                    const variant =
                      decision.status === 'booked'
                        ? 'booked'
                        : decision.reasonCode === 'STATION_CONFLICT' ||
                            decision.reasonCode === 'SATELLITE_CONFLICT'
                          ? 'conflict'
                          : 'muted';

                    return (
                      <button
                        key={decision.pass.id}
                        type="button"
                        className={`timeline-bar timeline-bar--${variant}`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${decision.pass.satelliteName} (P${decision.pass.priority}) · ${formatHour(decision.pass.startMs)}–${formatHour(decision.pass.endMs)} UTC · ${decision.status.toUpperCase()} — ${decision.reason}`}
                        onClick={() => onSelectDecision?.(decision)}
                        aria-label={`${decision.pass.satelliteName} at ${station.name}, ${decision.status}`}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

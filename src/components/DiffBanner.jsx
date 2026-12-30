/**
 * Shows what changed whenever a station outage, weather change, or urgent
 * request triggers a schedule rebuild.
 */

function shortTime(iso) {
  return iso.slice(11, 16) + ' UTC';
}

export default function DiffBanner({ lastEvent, diff, onDismiss }) {
  if (!lastEvent || !diff) return null;

  return (
    <section className="panel diff-panel" role="status" aria-live="polite">
      <div className="panel-header" style={{ marginBottom: '10px' }}>
        <div>
          <span className="pill pill--accent" style={{ marginRight: '8px' }}>
            Schedule Rebuilt
          </span>
          <strong>{lastEvent}</strong>
          <span className="muted mono" style={{ marginLeft: '10px', fontSize: '12px' }}>
            {diff.removed.length} removed · {diff.added.length} added · {diff.kept.length} kept · Cost {diff.costDelta >= 0 ? '+' : ''}${diff.costDelta.toFixed(2)}
          </span>
        </div>

        <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
          Dismiss
        </button>
      </div>

      {diff.story && (
        <p className="change-story" style={{ marginBottom: diff.hasChanges ? '12px' : 0 }}>
          {diff.story}
        </p>
      )}

      {!diff.hasChanges ? (
        <p className="muted" style={{ margin: 0 }}>
          No bookings needed to move — the current schedule is still valid under the greedy priority rules.
        </p>
      ) : (
        <div className="diff-columns">
          {diff.removed.length > 0 && (
            <div>
              <div className="diff-col-title">Removed ({diff.removed.length})</div>
              <ul className="diff-list">
                {diff.removed.slice(0, 6).map((item) => (
                  <li key={item.booking.id}>
                    <span className="mono">
                      − {item.booking.satelliteName} @ {item.booking.stationName} ({shortTime(item.booking.startTime)})
                    </span>
                    <div className="muted" style={{ fontSize: '11px' }}>
                      {item.reason}
                    </div>
                  </li>
                ))}
                {diff.removed.length > 6 && (
                  <li className="muted">…and {diff.removed.length - 6} more</li>
                )}
              </ul>
            </div>
          )}

          {diff.added.length > 0 && (
            <div>
              <div className="diff-col-title">Added / Rebooked ({diff.added.length})</div>
              <ul className="diff-list">
                {diff.added.slice(0, 6).map((b) => (
                  <li key={b.id}>
                    <span className="mono accent-text">
                      + {b.satelliteName} (P{b.priority}) @ {b.stationName} ({shortTime(b.startTime)})
                    </span>
                    <div className="muted" style={{ fontSize: '11px' }}>
                      Weather {b.weatherRisk}% · Peak {b.peakElevation}° · ${b.estimatedCost.toFixed(2)}
                    </div>
                  </li>
                ))}
                {diff.added.length > 6 && (
                  <li className="muted">…and {diff.added.length - 6} more</li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Shows every booking decision (booked & rejected) with filters for:
 *   - status: Booked / Rejected (Conflicts & Offline) / All (incl. Quota Met)
 *   - strategy toggle: Priority vs FCFS
 *   - optional selected pass from clicking the timeline
 */

import { Lock, Unlock } from 'lucide-react';

function formatUtc(isoString) {
  return new Date(isoString).toISOString().slice(11, 16) + ' UTC';
}

export default function DecisionsTable({
  schedule,
  filterMode,
  onChangeFilterMode,
  selectedPassId,
  onClearSelection,
  strategy,
  onChangeStrategy,
  lockedPassIds = [],
  onToggleLock,
}) {
  const lockedSet = new Set(lockedPassIds);
  const filtered = schedule.decisions
    .filter((d) => {
      if (selectedPassId) return d.pass.id === selectedPassId;
      if (filterMode === 'BOOKED') return d.status === 'booked';
      if (filterMode === 'ISSUES') {
        return d.status === 'rejected' && d.reasonCode !== 'QUOTA_MET';
      }
      if (filterMode === 'REJECTED') return d.status === 'rejected';
      return true;
    })
    .sort((a, b) => a.pass.startMs - b.pass.startMs);

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Booking Decisions ({filtered.length})</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Every rejected pass shows why, what blocked it, and the next free pass.
          </p>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className={`chip ${strategy === 'priority' ? 'chip--active' : ''}`}
            onClick={() => onChangeStrategy('priority')}
          >
            Priority
          </button>
          <button
            type="button"
            className={`chip ${strategy === 'fcfs' ? 'chip--active' : ''}`}
            onClick={() => onChangeStrategy('fcfs')}
          >
            FCFS
          </button>
        </div>
      </div>

      <div className="filter-bar">
        {[
          { key: 'BOOKED', label: `Booked (${schedule.booked.length})` },
          {
            key: 'ISSUES',
            label: `Conflicts, Weather & Offline (${schedule.metrics.conflictRejections + schedule.metrics.offlineRejections + (schedule.metrics.weatherRejections || 0)})`,
          },
          { key: 'REJECTED', label: `All Rejected (${schedule.rejected.length})` },
          { key: 'ALL', label: `All Passes (${schedule.decisions.length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`chip ${!selectedPassId && filterMode === tab.key ? 'chip--active' : ''}`}
            onClick={() => {
              onClearSelection();
              onChangeFilterMode(tab.key);
            }}
          >
            {tab.label}
          </button>
        ))}

        {selectedPassId && (
          <button type="button" className="chip chip--active" onClick={onClearSelection}>
            Showing 1 timeline pass ×
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <p className="muted" style={{ marginBottom: 0 }}>
          No passes match this filter.
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Status</th>
                <th>Satellite</th>
                <th>Station</th>
                <th>Window</th>
                <th>Peak / Weather</th>
                <th>Cost</th>
                <th>Explanation / Next Free Pass</th>
                <th>Override</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => {
                const isLocked = lockedSet.has(d.pass.id);
                return (
                <tr
                  key={d.pass.id}
                  className={selectedPassId === d.pass.id ? 'row--selected' : ''}
                >
                  <td>
                    <span
                      className={`pill ${
                        d.status === 'booked'
                          ? 'pill--accent'
                          : d.reasonCode === 'STATION_OFFLINE' ||
                              d.reasonCode === 'WEATHER_RISK'
                            ? 'pill--offline'
                            : ''
                      }`}
                    >
                      {d.status === 'booked'
                        ? isLocked
                          ? 'Locked'
                          : 'Booked'
                        : d.reasonCode.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="mono">
                    {d.pass.satelliteName}{' '}
                    <span className="muted">P{d.pass.priority}</span>
                  </td>
                  <td>{d.pass.stationName}</td>
                  <td className="mono">
                    {formatUtc(d.pass.startTime)}–{formatUtc(d.pass.endTime).slice(0, 5)}
                    <div className="muted" style={{ fontSize: '11px' }}>
                      {d.pass.durationMinutes.toFixed(1)} min
                    </div>
                  </td>
                  <td className="mono">
                    {d.pass.peakElevation.toFixed(1)}° / {d.pass.weatherRisk}%
                  </td>
                  <td className="mono">${d.pass.estimatedCost.toFixed(2)}</td>
                  <td className="reason-cell">
                    <div>{d.reason}</div>
                    {d.blockingBooking && (
                      <div className="muted" style={{ fontSize: '11px' }}>
                        Blocker: {d.blockingBooking.satelliteName} @{' '}
                        {d.blockingBooking.stationName} (
                        {formatUtc(d.blockingBooking.startTime)}–
                        {formatUtc(d.blockingBooking.endTime).slice(0, 5)})
                      </div>
                    )}
                    {d.nextFreePass && (
                      <div className="next-free-text">
                        Next free: {d.nextFreePass.stationName} at{' '}
                        {formatUtc(d.nextFreePass.startTime)}
                        {d.nextFreePass.alreadyBooked ? ' (booked)' : ' (open)'}
                      </div>
                    )}
                  </td>
                  <td>
                    {onToggleLock && (
                      <button
                        type="button"
                        className={`chip icon-btn ${isLocked ? 'chip--active' : ''}`}
                        onClick={() => onToggleLock(d.pass.id)}
                        title={
                          isLocked
                            ? 'Unlock this booking'
                            : 'Lock this booking by hand and rearrange others around it'
                        }
                      >
                        {isLocked ? <Lock size={11} /> : <Unlock size={11} />}
                        <span>{isLocked ? 'Unlock' : 'Lock'}</span>
                      </button>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

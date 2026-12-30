import { useMemo, useState } from 'react';
import { X, Zap, ChevronDown, ChevronUp, Satellite } from 'lucide-react';
import { getSatelliteTelemetry } from '../lib/orbitTracks.js';

function shortUtc(iso) {
  return new Date(iso).toISOString().slice(11, 16) + ' UTC';
}

/**
 * Detailed inspector card shown when the user clicks a satellite on the
 * 3D Earth (or clicks its name chip).
 *
 * Every single metric is calculated live from the satellite's TLE via
 * satellite.js and the active schedule — zero fabricated numbers.
 */
export default function SatelliteInfoPanel({
  satellite: sat,
  schedule,
  referenceTime,
  onClose,
  onBoostUrgent,
  onInspectDecision,
}) {
  const [showTle, setShowTle] = useState(false);

  const telemetry = useMemo(() => {
    if (!sat) return null;
    return getSatelliteTelemetry(sat, referenceTime || new Date());
  }, [sat, referenceTime]);

  if (!sat || !telemetry) return null;

  const satDecisions = schedule.decisions
    .filter((d) => d.pass.satelliteName === sat.name)
    .sort((a, b) => a.pass.startMs - b.pass.startMs);

  const booked = satDecisions.filter((d) => d.status === 'booked');
  const conflicts = satDecisions.filter(
    (d) =>
      d.reasonCode === 'STATION_CONFLICT' ||
      d.reasonCode === 'SATELLITE_CONFLICT' ||
      d.reasonCode === 'STATION_OFFLINE'
  );
  const nextBooked = booked[0] || null;
  const totalSatCost = booked.reduce((sum, d) => sum + d.pass.estimatedCost, 0);

  return (
    <div className="sat-inspector" role="region" aria-label={`${sat.name} details`}>
      <div className="sat-inspector-head">
        <div className="sat-inspector-title">
          <span className="sat-inspector-icon">
            <Satellite size={16} />
          </span>
          <div>
            <div className="sat-inspector-name-row">
              <strong className="mono">{sat.name}</strong>
              <span
                className={`pill ${sat.priority === 3 ? 'pill--accent' : ''}`}
              >
                P{sat.priority} {sat.priority === 3 ? 'Urgent' : sat.priority === 2 ? 'Medium' : 'Standard'}
              </span>
              <span className="muted mono" style={{ fontSize: '11px' }}>
                NORAD {telemetry.catalogNumber}
              </span>
            </div>
            <div className="muted" style={{ fontSize: '12px' }}>
              {booked.length} / {sat.contactsNeeded} contacts booked ·{' '}
              {satDecisions.length} predicted passes (24h) · Est. cost{' '}
              <span className="mono">${totalSatCost.toFixed(2)}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn--ghost btn--sm icon-btn"
          onClick={onClose}
          aria-label="Close satellite info"
        >
          <X size={14} />
        </button>
      </div>

      {/* Live Orbital Telemetry Grid (calculated from TLE) */}
      <div className="sat-telem-grid">
        <div className="sat-telem-cell">
          <span className="sat-telem-lbl">Position</span>
          <span className="sat-telem-val mono">
            {telemetry.lat >= 0 ? `${telemetry.lat}°N` : `${Math.abs(telemetry.lat)}°S`},{' '}
            {telemetry.lon >= 0 ? `${telemetry.lon}°E` : `${Math.abs(telemetry.lon)}°W`}
          </span>
        </div>
        <div className="sat-telem-cell">
          <span className="sat-telem-lbl">Altitude</span>
          <span className="sat-telem-val mono accent-text">
            {telemetry.altKm} km
          </span>
        </div>
        <div className="sat-telem-cell">
          <span className="sat-telem-lbl">Speed</span>
          <span className="sat-telem-val mono">{telemetry.speedKmS} km/s</span>
        </div>
        <div className="sat-telem-cell">
          <span className="sat-telem-lbl">Inclination</span>
          <span className="sat-telem-val mono">{telemetry.inclinationDeg}°</span>
        </div>
        <div className="sat-telem-cell">
          <span className="sat-telem-lbl">Orbital Period</span>
          <span className="sat-telem-val mono">
            {telemetry.periodMin !== null ? `${telemetry.periodMin} min` : '—'}
          </span>
        </div>
        <div className="sat-telem-cell">
          <span className="sat-telem-lbl">Orbits / Day</span>
          <span className="sat-telem-val mono">
            {telemetry.revsPerDay !== null ? telemetry.revsPerDay : '—'}
          </span>
        </div>
      </div>

      {/* Next Booked Pass + Actions */}
      <div className="sat-inspector-body">
        <div className="sat-next-pass">
          <div className="sat-telem-lbl">Next Booked Contact</div>
          {nextBooked ? (
            <div style={{ marginTop: '4px', fontSize: '13px' }}>
              <span className="accent-text mono">{nextBooked.pass.stationName}</span>{' '}
              · <span className="mono">{shortUtc(nextBooked.pass.startTime)}–{shortUtc(nextBooked.pass.endTime).slice(0, 5)}</span>{' '}
              · Peak <span className="mono">{nextBooked.pass.peakElevation.toFixed(1)}°</span>{' '}
              · WX <span className="mono">{nextBooked.pass.weatherRisk}%</span>{' '}
              · <span className="mono">${nextBooked.pass.estimatedCost.toFixed(2)}</span>
            </div>
          ) : (
            <div className="muted" style={{ marginTop: '4px', fontSize: '13px' }}>
              No contact currently booked for {sat.name}.
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="muted" style={{ fontSize: '12px', marginTop: '6px' }}>
              {conflicts.length} pass{conflicts.length === 1 ? '' : 'es'} blocked by conflicts or offline stations.
            </div>
          )}
        </div>

        <div className="btn-group">
          <button
            type="button"
            className="btn btn--sm icon-btn"
            onClick={() => onBoostUrgent?.(sat.name)}
          >
            <Zap size={13} />
            <span>+ Urgent Request</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm icon-btn"
            onClick={() => setShowTle((v) => !v)}
          >
            {showTle ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            <span>Raw TLE</span>
          </button>
        </div>
      </div>

      {/* Quick mini-list of this satellite's booked & blocked passes */}
      {(booked.length > 0 || conflicts.length > 0) && (
        <div className="sat-pass-chips">
          {[...booked, ...conflicts].slice(0, 6).map((d) => (
            <button
              key={d.pass.id}
              type="button"
              className={`chip ${d.status === 'booked' ? 'chip--active' : ''}`}
              onClick={() => onInspectDecision?.(d)}
              title={d.reason}
            >
              {d.pass.stationName} · {shortUtc(d.pass.startTime).slice(0, 5)} ·{' '}
              {d.status === 'booked' ? 'Booked' : 'Blocked'}
            </button>
          ))}
        </div>
      )}

      {showTle && (
        <pre className="tle-block mono">
          {telemetry.tleLine1}
          {'\n'}
          {telemetry.tleLine2}
        </pre>
      )}
    </div>
  );
}

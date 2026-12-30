import { useState } from 'react';

/**
 * Interactive mission-control panel:
 *  - Toggle any ground station online / offline
 *  - Adjust weather risk slider (0-100%) per station
 *  - Add an urgent request (sets a satellite to P3 and adds +1 contact needed)
 *  - Upload custom satellites.json / stations.json
 *  - Export schedule as CSV
 *  - Reset everything back to default sample data
 */
export default function ControlsPanel({
  stations,
  satellites,
  maxWeatherRisk = 80,
  costWeight = 25,
  lockedCount = 0,
  onChangeMaxWeatherRisk,
  onChangeCostWeight,
  onClearLocks,
  onToggleStation,
  onChangeWeather,
  onAddUrgentRequest,
  onUploadFile,
  onExportCsv,
  onReset,
}) {
  const [urgentSat, setUrgentSat] = useState('');

  // Pick a sensible default satellite once loaded.
  const selectedSat = urgentSat || satellites[satellites.length - 1]?.name || '';

  function handleUrgentSubmit(e) {
    e.preventDefault();
    if (!selectedSat) return;
    onAddUrgentRequest(selectedSat);
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Controls</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Trigger outages, weather changes, or urgent requests to rebuild the schedule live.
          </p>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => onExportCsv(false)}
          >
            Export Booked CSV
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => onExportCsv(true)}
          >
            Export All Decisions
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onReset}
          >
            Reset
          </button>
        </div>
      </div>

      {/* Station Online/Offline + Weather Risk Sliders */}
      <div className="station-controls-grid">
        {stations.map((station) => (
          <div
            key={station.name}
            className={`station-control-card ${!station.online ? 'station-control-card--offline' : ''}`}
          >
            <div className="station-control-top">
              <div>
                <div className="station-control-name">{station.name}</div>
                <div className="muted mono" style={{ fontSize: '11px' }}>
                  min {station.minElevation}° · ${station.pricePerMin}/min
                </div>
              </div>

              <button
                type="button"
                className={`toggle-btn ${station.online ? 'toggle-btn--on' : 'toggle-btn--off'}`}
                onClick={() => onToggleStation(station.name)}
                aria-pressed={station.online}
              >
                {station.online ? 'Online' : 'Offline'}
              </button>
            </div>

            <div className="slider-row">
              <label htmlFor={`weather-${station.name}`}>
                Weather risk: <strong className="mono">{station.weatherRisk}%</strong>
              </label>
              <input
                id={`weather-${station.name}`}
                type="range"
                min="0"
                max="100"
                step="5"
                value={station.weatherRisk}
                onChange={(e) =>
                  onChangeWeather(station.name, Number(e.target.value))
                }
              />
            </div>
          </div>
        ))}
      </div>

      {/* Policy Sliders: Weather Cutoff & Cost vs Coverage */}
      <div className="policy-sliders">
        <div className="policy-slider-card">
          <div className="slider-row">
            <label htmlFor="weather-cutoff">
              Weather cutoff (reject above):{' '}
              <strong className="mono accent-text">{maxWeatherRisk}%</strong>
            </label>
            <input
              id="weather-cutoff"
              type="range"
              min="20"
              max="100"
              step="5"
              value={maxWeatherRisk}
              onChange={(e) => onChangeMaxWeatherRisk?.(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="policy-slider-card">
          <div className="slider-row">
            <label htmlFor="cost-coverage">
              Balance:{' '}
              <strong className="mono accent-text">
                {costWeight < 35
                  ? `Coverage & Clear Sky (${costWeight}%)`
                  : costWeight > 65
                    ? `Lower Cost (${costWeight}%)`
                    : `Balanced (${costWeight}%)`}
              </strong>
            </label>
            <input
              id="cost-coverage"
              type="range"
              min="0"
              max="100"
              step="5"
              value={costWeight}
              onChange={(e) => onChangeCostWeight?.(Number(e.target.value))}
            />
            <div className="slider-ends mono">
              <span>Coverage</span>
              <span>Lower Cost</span>
            </div>
          </div>
        </div>

        {lockedCount > 0 && (
          <div className="policy-slider-card policy-slider-card--lock">
            <div className="muted" style={{ fontSize: '12px' }}>
              <strong className="accent-text mono">{lockedCount}</strong> locked override{lockedCount === 1 ? '' : 's'} active
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onClearLocks}
            >
              Clear Locks
            </button>
          </div>
        )}
      </div>

      {/* Urgent Request + File Uploads */}
      <div className="controls-footer">
        <form className="urgent-form" onSubmit={handleUrgentSubmit}>
          <div className="field">
            <label htmlFor="urgent-sat">Add urgent request (P3, +1 contact)</label>
            <select
              id="urgent-sat"
              value={selectedSat}
              onChange={(e) => setUrgentSat(e.target.value)}
            >
              {satellites.map((sat) => (
                <option key={sat.name} value={sat.name}>
                  {sat.name} (P{sat.priority}, {sat.contactsNeeded} needed)
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn--sm">
            + Urgent Request
          </button>
        </form>

        <div className="upload-group">
          <div className="field">
            <label htmlFor="upload-satellites">Upload satellites JSON</label>
            <input
              id="upload-satellites"
              type="file"
              accept=".json,application/json"
              onChange={(e) => onUploadFile(e, 'satellites')}
            />
          </div>

          <div className="field">
            <label htmlFor="upload-stations">Upload stations JSON</label>
            <input
              id="upload-stations"
              type="file"
              accept=".json,application/json"
              onChange={(e) => onUploadFile(e, 'stations')}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

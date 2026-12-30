import { useMemo, useState } from 'react';
import { FlaskConical, ShieldAlert, Clock, AlertTriangle } from 'lucide-react';
import { simulateWhatIfOutage, runStationStressTest } from '../lib/scheduler.js';

/**
 * Operational Insights Panel:
 *   1. What-If Mode: test "What if <Station> fails at <HH:MM>?" without changing the real schedule.
 *   2. Station Stress Test: remove each station one at a time and rank which outage hurts the most.
 *   3. Waiting-Time Meter: longest gap without contact per satellite (warns when urgent P3 waits > 6h).
 */
export default function OpsInsightsPanel({
  passes,
  baseSchedule,
  schedulerOptions,
  stations,
  windowStartMs,
}) {
  const [activeTab, setActiveTab] = useState('whatif');
  const [whatIfStation, setWhatIfStation] = useState('');
  const [whatIfHour, setWhatIfHour] = useState(6);

  const selectedStation =
    whatIfStation || stations.find((s) => s.online)?.name || stations[0]?.name || '';

  const whatIfResult = useMemo(() => {
    if (!selectedStation || !passes.length) return null;
    const fromTimeMs = windowStartMs + whatIfHour * 60 * 60 * 1000;
    return simulateWhatIfOutage(passes, baseSchedule, schedulerOptions, {
      stationName: selectedStation,
      fromTimeMs,
    });
  }, [passes, baseSchedule, schedulerOptions, selectedStation, windowStartMs, whatIfHour]);

  const stressResults = useMemo(() => {
    if (!passes.length) return [];
    return runStationStressTest(passes, baseSchedule, schedulerOptions);
  }, [passes, baseSchedule, schedulerOptions]);

  const maxImpact = Math.max(1, ...stressResults.map((r) => r.impactScore));
  const waitTimes = baseSchedule.waitTimes || [];
  const warnCount = waitTimes.filter((w) => w.urgentWarning).length;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Operations Lab</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Simulate failures safely, identify backup gaps, and monitor satellite wait times.
          </p>
        </div>

        <div className="btn-group">
          <button
            type="button"
            className={`chip icon-btn ${activeTab === 'whatif' ? 'chip--active' : ''}`}
            onClick={() => setActiveTab('whatif')}
          >
            <FlaskConical size={12} />
            <span>What-If Mode</span>
          </button>
          <button
            type="button"
            className={`chip icon-btn ${activeTab === 'stress' ? 'chip--active' : ''}`}
            onClick={() => setActiveTab('stress')}
          >
            <ShieldAlert size={12} />
            <span>Stress Test</span>
          </button>
          <button
            type="button"
            className={`chip icon-btn ${activeTab === 'wait' ? 'chip--active' : ''}`}
            onClick={() => setActiveTab('wait')}
          >
            <Clock size={12} />
            <span>
              Wait Meter{warnCount > 0 ? ` (${warnCount}!)` : ''}
            </span>
          </button>
        </div>
      </div>

      {/* TAB 1: WHAT-IF MODE */}
      {activeTab === 'whatif' && (
        <div>
          <div className="controls-row" style={{ marginBottom: '14px' }}>
            <div className="field">
              <label htmlFor="whatif-station">What if this station fails</label>
              <select
                id="whatif-station"
                value={selectedStation}
                onChange={(e) => setWhatIfStation(e.target.value)}
              >
                {stations.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name} ({s.online ? 'online' : 'already offline'})
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="whatif-hour">
                Starting at:{' '}
                <strong className="mono">
                  {new Date(windowStartMs + whatIfHour * 3600 * 1000)
                    .toISOString()
                    .slice(11, 16)}{' '}
                  UTC (+{whatIfHour}h)
                </strong>
              </label>
              <input
                id="whatif-hour"
                type="range"
                min="0"
                max="23"
                step="1"
                value={whatIfHour}
                onChange={(e) => setWhatIfHour(Number(e.target.value))}
              />
            </div>
          </div>

          {whatIfResult && (
            <div className="whatif-box">
              <p className="change-story">{whatIfResult.diff.story}</p>
              <div className="whatif-stats mono">
                <span>
                  <strong className="accent-text">{whatIfResult.savedCount}</strong> saved / rerouted
                </span>
                <span>
                  <strong style={{ color: whatIfResult.lostCount > 0 ? 'var(--danger)' : 'var(--text)' }}>
                    {whatIfResult.lostCount}
                  </strong>{' '}
                  lost
                </span>
                <span>
                  Cost {whatIfResult.diff.costDelta >= 0 ? '+' : ''}${whatIfResult.diff.costDelta.toFixed(2)}
                </span>
                <span className="muted">(Does not alter live schedule)</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: STATION STRESS TEST */}
      {activeTab === 'stress' && (
        <div className="util-list">
          {stressResults.map((row, idx) => (
            <div key={row.name} className="util-item">
              <div className="util-header">
                <span className="util-name">
                  #{idx + 1} {row.name}{' '}
                  {idx === 0 && row.impactScore > 0 && (
                    <span className="pill pill--offline">Backup Priority</span>
                  )}
                  {!row.currentlyOnline && (
                    <span className="pill">Already Offline</span>
                  )}
                </span>
                <span className="mono util-meta">
                  {row.urgentLost} P3 lost · {row.contactsLost} lost · {row.rerouted} rerouted · Cost{' '}
                  {row.costDelta >= 0 ? '+' : ''}${row.costDelta.toFixed(2)}
                </span>
              </div>
              <div className="util-track">
                <div
                  className="util-fill"
                  style={{
                    width: `${Math.min(100, (row.impactScore / maxImpact) * 100)}%`,
                    background: idx === 0 && row.impactScore > 0 ? '#f08080' : 'var(--cyan)',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: WAITING-TIME METER */}
      {activeTab === 'wait' && (
        <div className="util-list">
          {waitTimes.map((w) => (
            <div key={w.name} className="util-item">
              <div className="util-header">
                <span className="util-name mono">
                  {w.name}{' '}
                  <span className={`pill ${w.priority === 3 ? 'pill--accent' : ''}`}>
                    P{w.priority}
                  </span>{' '}
                  {w.urgentWarning && (
                    <span className="pill pill--offline icon-btn" style={{ gap: '4px' }}>
                      <AlertTriangle size={11} />
                      <span>&gt;{w.warnThresholdHours}h gap</span>
                    </span>
                  )}
                </span>
                <span className="mono util-meta">
                  Max gap: {w.maxWaitHours}h · {w.contactsBooked}/{w.contactsNeeded} booked
                </span>
              </div>
              <div className="util-track">
                <div
                  className="util-fill"
                  style={{
                    width: `${Math.min(100, (w.maxWaitMinutes / (24 * 60)) * 100)}%`,
                    background: w.urgentWarning ? '#f08080' : 'var(--cyan)',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

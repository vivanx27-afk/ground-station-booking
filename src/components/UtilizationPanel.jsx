/**
 * Station utilization bars (% of 24-hour window booked), contact count,
 * minutes booked, and estimated cost per station.
 */

export default function UtilizationPanel({ schedule }) {
  const { stationUtilization, totalCost, totalMinutesBooked } = schedule.metrics;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Station Utilization & Cost</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            {totalMinutesBooked.toFixed(1)} min booked across 24h · Total ${totalCost.toFixed(2)}
          </p>
        </div>
      </div>

      <div className="util-list">
        {stationUtilization.map((st) => (
          <div key={st.name} className="util-item">
            <div className="util-header">
              <span className="util-name">
                {st.name}{' '}
                {!st.online && <span className="pill pill--offline">Offline</span>}
              </span>
              <span className="mono util-meta">
                {st.bookedCount} pass{st.bookedCount === 1 ? '' : 'es'} ·{' '}
                {st.bookedMinutes.toFixed(1)} min · ${st.stationCost.toFixed(2)}
              </span>
            </div>

            <div className="util-track" role="progressbar" aria-valuenow={st.utilizationPct} aria-valuemin={0} aria-valuemax={100}>
              <div
                className="util-fill"
                style={{ width: `${Math.min(100, st.utilizationPct)}%` }}
              />
            </div>

            <div className="muted mono" style={{ fontSize: '11px', marginTop: '3px' }}>
              {st.utilizationPct.toFixed(2)}% of 24h window
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Side-by-side comparison of Priority Scheduling vs First-Come-First-Served (FCFS).
 * Every number comes straight from `compareSchedules()`.
 */

function fmt(val, suffix = '') {
  return val === null || val === undefined ? '—' : `${val}${suffix}`;
}

function fmtSigned(val, suffix = '', prefix = '') {
  if (val === null || val === undefined) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${prefix}${val}${suffix}`;
}

export default function ComparisonCard({ comparison }) {
  const { priority, fcfs, deltas } = comparison;
  const p = priority.metrics;
  const f = fcfs.metrics;

  const rows = [
    {
      label: 'Contacts Booked',
      priority: `${p.bookedCount} / ${p.totalContactsRequested}`,
      fcfs: `${f.bookedCount} / ${f.totalContactsRequested}`,
      delta: fmtSigned(deltas.bookedCount),
    },
    {
      label: 'Urgent (P3) Booked',
      priority: `${p.urgentBooked} / ${p.urgentRequested}`,
      fcfs: `${f.urgentBooked} / ${f.urgentRequested}`,
      delta: fmtSigned(deltas.urgentBooked),
    },
    {
      label: 'Avg Weather Risk',
      priority: fmt(p.avgWeatherRisk, '%'),
      fcfs: fmt(f.avgWeatherRisk, '%'),
      delta: fmtSigned(deltas.avgWeatherRisk, '%'),
    },
    {
      label: 'Avg Peak Elevation',
      priority: fmt(p.avgPeakElevation, '°'),
      fcfs: fmt(f.avgPeakElevation, '°'),
      delta: fmtSigned(deltas.avgPeakElevation, '°'),
    },
    {
      label: 'Conflict Rejections',
      priority: p.conflictRejections,
      fcfs: f.conflictRejections,
      delta: fmtSigned(p.conflictRejections - f.conflictRejections),
    },
    {
      label: 'Estimated Cost',
      priority: `$${p.totalCost.toFixed(2)}`,
      fcfs: `$${f.totalCost.toFixed(2)}`,
      delta: fmtSigned(deltas.totalCost.toFixed(2), '', '$'),
    },
  ];

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Priority vs First-Come-First-Served</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Greedy round-robin heuristic (fast &amp; explainable, not a global ILP solver) vs FCFS — same passes &amp; 5-minute gap.
          </p>
        </div>
      </div>

      <div className="table-wrap">
        <table className="table--compact">
          <thead>
            <tr>
              <th>Metric</th>
              <th>Priority</th>
              <th>FCFS</th>
              <th>Delta (Priority − FCFS)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <td>{row.label}</td>
                <td className="mono accent-text">{row.priority}</td>
                <td className="mono">{row.fcfs}</td>
                <td className="mono muted">{row.delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

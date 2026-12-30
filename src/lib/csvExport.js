/**
 * Export the current schedule as a downloadable CSV file.
 * Pure browser utility — no backend needed.
 */

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Convert a schedule object's booked contacts (or full decisions list) into CSV text.
 */
export function scheduleToCsv(schedule, includeRejected = false) {
  const headers = [
    'Status',
    'Satellite',
    'Priority',
    'Station',
    'Start Time (UTC)',
    'End Time (UTC)',
    'Duration (min)',
    'Peak Elevation (deg)',
    'Weather Risk (%)',
    'Estimated Cost ($)',
    'Reason',
    'Blocking Booking',
    'Next Free Pass',
  ];

  const rows = schedule.decisions
    .filter((d) => includeRejected || d.status === 'booked')
    .map((d) => {
      const blocking = d.blockingBooking
        ? `${d.blockingBooking.satelliteName} @ ${d.blockingBooking.stationName} (${d.blockingBooking.startTime.slice(11, 16)}-${d.blockingBooking.endTime.slice(11, 16)} UTC)`
        : '';
      const nextFree = d.nextFreePass
        ? `${d.nextFreePass.stationName} (${d.nextFreePass.startTime.slice(11, 16)} UTC)`
        : '';

      return [
        d.status.toUpperCase(),
        d.pass.satelliteName,
        `P${d.pass.priority}`,
        d.pass.stationName,
        d.pass.startTime,
        d.pass.endTime,
        d.pass.durationMinutes.toFixed(2),
        d.pass.peakElevation.toFixed(1),
        d.pass.weatherRisk,
        d.pass.estimatedCost.toFixed(2),
        d.reason,
        blocking,
        nextFree,
      ]
        .map(escapeCsvCell)
        .join(',');
    });

  return [headers.join(','), ...rows].join('\n');
}

/**
 * Trigger a browser file download for a CSV string.
 */
export function downloadCsv(csvText, filename = 'ground-station-schedule.csv') {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

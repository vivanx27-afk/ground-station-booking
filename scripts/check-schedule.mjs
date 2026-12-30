/**
 * Quick terminal demo for Step 2 (Scheduler & Comparison).
 * Run with: npm run test:schedule
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSatellitesJson, parseStationsJson } from '../src/lib/dataValidator.js';
import { predictPasses } from '../src/lib/passPredictor.js';
import {
  compareSchedules,
  schedulePriority,
  diffSchedules,
} from '../src/lib/scheduler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'public', 'data');

const satRaw = JSON.parse(await readFile(path.join(dataDir, 'satellites.json'), 'utf8'));
const staRaw = JSON.parse(await readFile(path.join(dataDir, 'stations.json'), 'utf8'));

const satellites = parseSatellitesJson(satRaw).items;
const stations = parseStationsJson(staRaw).items;

const { passes } = predictPasses(satellites, stations, {
  startTime: new Date('2026-12-30T06:00:00.000Z'),
  durationHours: 24,
  stepSeconds: 30,
});

const { priority, fcfs, deltas } = compareSchedules(passes, {
  satellites,
  stations,
});

console.log('=== PRIORITY vs FIRST-COME-FIRST-SERVED ===');
console.log(`Predicted passes: ${passes.length}`);
console.log(`Total requested contacts: ${priority.metrics.totalContactsRequested}\n`);

console.log('Priority Scheduler:');
console.log(`  Booked: ${priority.metrics.bookedCount} | Urgent (P3): ${priority.metrics.urgentBooked}/${priority.metrics.urgentRequested}`);
console.log(`  Avg weather risk: ${priority.metrics.avgWeatherRisk}% | Avg peak elev: ${priority.metrics.avgPeakElevation}°`);
console.log(`  Total cost: $${priority.metrics.totalCost.toFixed(2)}`);
console.log(`  Conflict rejections: ${priority.metrics.conflictRejections}`);

console.log('\nFirst-Come-First-Served (FCFS):');
console.log(`  Booked: ${fcfs.metrics.bookedCount} | Urgent (P3): ${fcfs.metrics.urgentBooked}/${fcfs.metrics.urgentRequested}`);
console.log(`  Avg weather risk: ${fcfs.metrics.avgWeatherRisk}% | Avg peak elev: ${fcfs.metrics.avgPeakElevation}°`);
console.log(`  Total cost: $${fcfs.metrics.totalCost.toFixed(2)}`);
console.log(`  Conflict rejections: ${fcfs.metrics.conflictRejections}`);

console.log('\nDifference (Priority - FCFS):');
console.log(`  Weather risk delta: ${deltas.avgWeatherRisk}% (negative = clearer skies)`);
console.log(`  Peak elevation delta: ${deltas.avgPeakElevation}° (positive = stronger signal)`);
console.log(`  Urgent contacts delta: ${deltas.urgentBooked}`);
console.log(`  Cost delta: $${deltas.totalCost.toFixed(2)}`);

const sampleConflicts = priority.rejected.filter(
  (r) => r.reasonCode === 'STATION_CONFLICT' || r.reasonCode === 'SATELLITE_CONFLICT'
);
console.log(`\nSample conflict rejections (${sampleConflicts.length} total):`);
for (const r of sampleConflicts.slice(0, 3)) {
  console.log(`  - ${r.pass.satelliteName} @ ${r.pass.stationName}: ${r.reason}`);
  if (r.nextFreePass) {
    console.log(
      `    Next free pass: ${r.nextFreePass.stationName} at ${r.nextFreePass.startTime.slice(11, 16)} UTC`
    );
  }
}

// Simulate Santiago (most-used station) going offline and inspect the diff.
const stationsWithOutage = stations.map((s) =>
  s.name === 'Santiago' ? { ...s, online: false } : s
);
const rebuilt = schedulePriority(passes, {
  satellites,
  stations: stationsWithOutage,
});
const diff = diffSchedules(priority, rebuilt);

console.log('\n=== SIMULATED OUTAGE: Santiago OFFLINE ===');
console.log(`  Removed bookings: ${diff.removed.length}`);
console.log(`  Added replacement bookings: ${diff.added.length}`);
console.log(`  Kept bookings: ${diff.kept.length}`);
console.log(`  Cost delta: $${diff.costDelta.toFixed(2)}`);
for (const item of diff.removed) {
  console.log(`  - Dropped: ${item.booking.satelliteName} @ ${item.booking.stationName} (${item.reason})`);
}
for (const item of diff.added) {
  console.log(`  + Rebooked: ${item.satelliteName} @ ${item.stationName} (${item.startTime.slice(11, 16)} UTC)`);
}

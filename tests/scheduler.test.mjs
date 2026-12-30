/**
 * Automated unit tests for the Ground Station Scheduler (Step 2).
 * Uses Node.js built-in test runner — zero extra libraries needed.
 *
 * Run with: npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GAP_MS,
  conflictsWithGap,
  schedulePriority,
  scheduleFCFS,
  compareSchedules,
  diffSchedules,
} from '../src/lib/scheduler.js';
import { parseSatellitesJson, parseStationsJson } from '../src/lib/dataValidator.js';
import { predictPasses } from '../src/lib/passPredictor.js';

const BASE = Date.parse('2026-12-30T10:00:00.000Z');
const MIN = 60 * 1000;

/**
 * Helper to build clean synthetic passes for unit tests.
 */
function makePass({
  sat,
  station,
  startMin,
  endMin,
  priority = 1,
  contactsNeeded = 1,
  peakElevation = 40,
  weatherRisk = 10,
  pricePerMin = 10,
  online = true,
}) {
  const startMs = BASE + startMin * MIN;
  const endMs = BASE + endMin * MIN;
  const durationMinutes = endMin - startMin;
  return {
    id: `${sat}|${station}|${new Date(startMs).toISOString()}`,
    satelliteName: sat,
    priority,
    contactsNeeded,
    stationName: station,
    stationOnline: online,
    weatherRisk,
    pricePerMin,
    minElevation: 10,
    startMs,
    endMs,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    durationMinutes,
    peakElevation,
    peakTime: new Date((startMs + endMs) / 2).toISOString(),
    estimatedCost: Number((durationMinutes * pricePerMin).toFixed(2)),
  };
}

test('5-minute gap rule: exact 5-min gap allowed, 4-min gap rejected', () => {
  const a = makePass({ sat: 'SAT-A', station: 'ST-1', startMin: 0, endMin: 10 });
  const bExact = makePass({ sat: 'SAT-B', station: 'ST-1', startMin: 15, endMin: 25 });
  const bTooClose = makePass({ sat: 'SAT-B', station: 'ST-1', startMin: 14, endMin: 24 });

  assert.equal(conflictsWithGap(a, bExact, GAP_MS), false);
  assert.equal(conflictsWithGap(a, bTooClose, GAP_MS), true);

  const result = schedulePriority([a, bTooClose, bExact]);
  assert.equal(result.booked.length, 2);
  assert.equal(result.booked[0].startMs, a.startMs);
  assert.equal(result.booked[1].startMs, bExact.startMs);

  const rejectedTooClose = result.rejected.find((r) => r.pass.id === bTooClose.id);
  assert.equal(rejectedTooClose.reasonCode, 'STATION_CONFLICT');
  assert.equal(rejectedTooClose.blockingBooking.satelliteName, 'SAT-A');
  assert.equal(rejectedTooClose.nextFreePass.id, bExact.id);
});

test('Priority beats earlier FCFS arrival and explains rejection', () => {
  const lowEarly = makePass({
    sat: 'SAT-LOW',
    station: 'Svalbard',
    startMin: 0,
    endMin: 10,
    priority: 1,
    contactsNeeded: 1,
  });
  const urgentOverlap = makePass({
    sat: 'SAT-URGENT',
    station: 'Svalbard',
    startMin: 2,
    endMin: 12,
    priority: 3,
    contactsNeeded: 1,
  });
  const lowLater = makePass({
    sat: 'SAT-LOW',
    station: 'Svalbard',
    startMin: 60,
    endMin: 70,
    priority: 1,
    contactsNeeded: 1,
  });

  const comparison = compareSchedules([lowEarly, urgentOverlap, lowLater]);

  // Priority scheduler books SAT-URGENT first, then SAT-LOW at its later pass.
  const prioUrgent = comparison.priority.booked.map((b) => b.satelliteName);
  assert.deepEqual(prioUrgent, ['SAT-URGENT', 'SAT-LOW']);
  assert.equal(comparison.priority.metrics.urgentBooked, 1);

  const lowEarlyRejection = comparison.priority.rejected.find(
    (r) => r.pass.id === lowEarly.id
  );
  assert.equal(lowEarlyRejection.reasonCode, 'STATION_CONFLICT');
  assert.equal(lowEarlyRejection.blockingBooking.satelliteName, 'SAT-URGENT');
  assert.equal(lowEarlyRejection.nextFreePass.id, lowLater.id);

  // FCFS books SAT-LOW early, blocking SAT-URGENT completely (no later pass).
  assert.deepEqual(
    comparison.fcfs.booked.map((b) => b.satelliteName),
    ['SAT-LOW']
  );
  assert.equal(comparison.fcfs.metrics.urgentBooked, 0);
  assert.equal(comparison.deltas.urgentBooked, 1);
});

test('Tie-breaker prefers low weather risk, then high peak elevation', () => {
  const stormyHighElev = makePass({
    sat: 'SAT-A',
    station: 'Stormy',
    startMin: 0,
    endMin: 10,
    priority: 2,
    weatherRisk: 80,
    peakElevation: 85,
  });
  const clearLowElev = makePass({
    sat: 'SAT-A',
    station: 'ClearLow',
    startMin: 0,
    endMin: 10,
    priority: 2,
    weatherRisk: 10,
    peakElevation: 25,
  });
  const clearHighElev = makePass({
    sat: 'SAT-A',
    station: 'ClearHigh',
    startMin: 0,
    endMin: 10,
    priority: 2,
    weatherRisk: 10,
    peakElevation: 70,
  });

  const result = schedulePriority([stormyHighElev, clearLowElev, clearHighElev]);
  assert.equal(result.booked.length, 1);
  assert.equal(result.booked[0].stationName, 'ClearHigh');
});

test('Same satellite cannot talk to two stations at once (satellite conflict)', () => {
  const p1 = makePass({
    sat: 'SAT-X',
    station: 'Bengaluru',
    startMin: 0,
    endMin: 10,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 10,
  });
  const p2 = makePass({
    sat: 'SAT-X',
    station: 'Santiago',
    startMin: 3,
    endMin: 13,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 30,
  });
  const p3 = makePass({
    sat: 'SAT-X',
    station: 'Santiago',
    startMin: 40,
    endMin: 50,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 30,
  });

  const result = schedulePriority([p1, p2, p3]);
  assert.equal(result.booked.length, 2);

  const rejected = result.rejected.find((r) => r.pass.id === p2.id);
  assert.equal(rejected.reasonCode, 'SATELLITE_CONFLICT');
  assert.equal(rejected.blockingBooking.stationName, 'Bengaluru');
  assert.equal(rejected.nextFreePass.id, p3.id);
});

test('Station outage triggers rejection, fallback booking, and clear diff', () => {
  const passes = [
    makePass({ sat: 'SAT-A', station: 'Primary', startMin: 0, endMin: 10, priority: 3, weatherRisk: 10 }),
    makePass({ sat: 'SAT-A', station: 'Backup', startMin: 30, endMin: 40, priority: 3, weatherRisk: 25 }),
  ];

  const before = schedulePriority(passes, {
    stations: [
      { name: 'Primary', online: true, weatherRisk: 10, pricePerMin: 10 },
      { name: 'Backup', online: true, weatherRisk: 25, pricePerMin: 12 },
    ],
  });
  const after = schedulePriority(passes, {
    stations: [
      { name: 'Primary', online: false, weatherRisk: 10, pricePerMin: 10 },
      { name: 'Backup', online: true, weatherRisk: 25, pricePerMin: 12 },
    ],
  });

  assert.equal(before.booked[0].stationName, 'Primary');
  assert.equal(after.booked[0].stationName, 'Backup');

  const offlineRejection = after.rejected.find((r) => r.pass.stationName === 'Primary');
  assert.equal(offlineRejection.reasonCode, 'STATION_OFFLINE');
  assert.equal(offlineRejection.nextFreePass.stationName, 'Backup');

  const diff = diffSchedules(before, after);
  assert.equal(diff.hasChanges, true);
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].booking.stationName, 'Primary');
  assert.equal(diff.removed[0].reasonCode, 'STATION_OFFLINE');
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].stationName, 'Backup');
});

test('Weather change moves booking to clearer station', () => {
  const passes = [
    makePass({ sat: 'SAT-A', station: 'Station-1', startMin: 0, endMin: 10, priority: 2, weatherRisk: 10 }),
    makePass({ sat: 'SAT-A', station: 'Station-2', startMin: 30, endMin: 40, priority: 2, weatherRisk: 25 }),
  ];

  const before = schedulePriority(passes, {
    stations: [
      { name: 'Station-1', online: true, weatherRisk: 10, pricePerMin: 10 },
      { name: 'Station-2', online: true, weatherRisk: 25, pricePerMin: 10 },
    ],
  });
  const after = schedulePriority(passes, {
    stations: [
      { name: 'Station-1', online: true, weatherRisk: 90, pricePerMin: 10 },
      { name: 'Station-2', online: true, weatherRisk: 25, pricePerMin: 10 },
    ],
  });

  const diff = diffSchedules(before, after);
  assert.equal(before.booked[0].stationName, 'Station-1');
  assert.equal(after.booked[0].stationName, 'Station-2');
  assert.equal(diff.added.length, 1);
  assert.equal(diff.removed.length, 1);
});

test('Urgent request upgrade preempts lower priority booking', () => {
  const passes = [
    makePass({ sat: 'SAT-MED', station: 'Bengaluru', startMin: 0, endMin: 10, priority: 2 }),
    makePass({ sat: 'SAT-LOW', station: 'Bengaluru', startMin: 2, endMin: 12, priority: 1 }),
  ];

  const before = schedulePriority(passes, {
    satellites: [
      { name: 'SAT-MED', priority: 2, contactsNeeded: 1 },
      { name: 'SAT-LOW', priority: 1, contactsNeeded: 1 },
    ],
  });
  const after = schedulePriority(passes, {
    satellites: [
      { name: 'SAT-MED', priority: 2, contactsNeeded: 1 },
      { name: 'SAT-LOW', priority: 3, contactsNeeded: 1 }, // upgraded to urgent
    ],
  });

  const diff = diffSchedules(before, after);
  assert.equal(before.booked[0].satelliteName, 'SAT-MED');
  assert.equal(after.booked[0].satelliteName, 'SAT-LOW');
  assert.equal(diff.urgentBookedDelta, 1);
});

test('Integration: real sample JSON passes produce valid conflict-free schedules', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const dataDir = path.join(__dirname, '..', 'public', 'data');

  const satRaw = JSON.parse(await readFile(path.join(dataDir, 'satellites.json'), 'utf8'));
  const staRaw = JSON.parse(await readFile(path.join(dataDir, 'stations.json'), 'utf8'));

  const sats = parseSatellitesJson(satRaw).items;
  const stas = parseStationsJson(staRaw).items;

  const { passes } = predictPasses(sats, stas, {
    startTime: new Date('2026-12-30T06:00:00.000Z'),
    durationHours: 24,
    stepSeconds: 30,
  });

  const { priority, fcfs } = compareSchedules(passes, {
    satellites: sats,
    stations: stas,
  });

  // Verify zero constraint violations in BOTH schedules.
  for (const sched of [priority, fcfs]) {
    for (let i = 0; i < sched.booked.length; i++) {
      for (let j = i + 1; j < sched.booked.length; j++) {
        const a = sched.booked[i];
        const b = sched.booked[j];
        if (a.stationName === b.stationName || a.satelliteName === b.satelliteName) {
          assert.equal(
            conflictsWithGap(a, b, GAP_MS),
            false,
            `Conflict found in ${sched.strategy}: ${a.id} vs ${b.id}`
          );
        }
      }
    }
  }

  // Every priority booking is strictly better or equal in priority points vs FCFS.
  assert.ok(
    priority.metrics.priorityPointsBooked >= fcfs.metrics.priorityPointsBooked,
    'Priority scheduler should achieve at least as many priority points as FCFS'
  );

  // Sum of booked + rejected equals total predicted passes.
  assert.equal(priority.booked.length + priority.rejected.length, passes.length);
  assert.equal(fcfs.booked.length + fcfs.rejected.length, passes.length);
});

test('Weather cutoff rejects passes above maxWeatherRisk (default 80%)', () => {
  const stormy = makePass({
    sat: 'SAT-A',
    station: 'Stormy',
    startMin: 0,
    endMin: 10,
    priority: 3,
    weatherRisk: 90,
  });
  const clear = makePass({
    sat: 'SAT-A',
    station: 'Clear',
    startMin: 40,
    endMin: 50,
    priority: 3,
    weatherRisk: 30,
  });

  const result = schedulePriority([stormy, clear], { maxWeatherRisk: 80 });
  assert.equal(result.booked.length, 1);
  assert.equal(result.booked[0].stationName, 'Clear');

  const rejected = result.rejected.find((r) => r.pass.id === stormy.id);
  assert.equal(rejected.reasonCode, 'WEATHER_RISK');
  assert.equal(rejected.nextFreePass.stationName, 'Clear');
});

test('Round-robin fairness gives each equal-priority satellite 1 contact first', () => {
  // SAT-A has two slightly better passes at the exact same slots as SAT-B.
  // Without round-robin, SAT-A would grab both; with round-robin, BOTH get 1!
  const a1 = makePass({
    sat: 'SAT-A',
    station: 'ST-1',
    startMin: 0,
    endMin: 10,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 10,
  });
  const b1 = makePass({
    sat: 'SAT-B',
    station: 'ST-1',
    startMin: 1,
    endMin: 11,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 12,
  });
  const a2 = makePass({
    sat: 'SAT-A',
    station: 'ST-1',
    startMin: 30,
    endMin: 40,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 10,
  });
  const b2 = makePass({
    sat: 'SAT-B',
    station: 'ST-1',
    startMin: 31,
    endMin: 41,
    priority: 2,
    contactsNeeded: 2,
    weatherRisk: 12,
  });

  const result = schedulePriority([a1, b1, a2, b2]);
  const aBooked = result.booked.filter((b) => b.satelliteName === 'SAT-A').length;
  const bBooked = result.booked.filter((b) => b.satelliteName === 'SAT-B').length;
  assert.equal(aBooked, 1);
  assert.equal(bBooked, 1);
});

test('Operator override locks a booking and rearranges others around it', () => {
  const low = makePass({
    sat: 'SAT-LOW',
    station: 'Svalbard',
    startMin: 0,
    endMin: 10,
    priority: 1,
  });
  const urgent = makePass({
    sat: 'SAT-URGENT',
    station: 'Svalbard',
    startMin: 2,
    endMin: 12,
    priority: 3,
  });
  const urgentBackup = makePass({
    sat: 'SAT-URGENT',
    station: 'Bengaluru',
    startMin: 40,
    endMin: 50,
    priority: 3,
  });

  const result = schedulePriority([low, urgent, urgentBackup], {
    lockedPassIds: [low.id],
  });

  assert.ok(result.booked.some((b) => b.id === low.id), 'Locked pass must stay booked');
  assert.ok(
    result.booked.some((b) => b.id === urgentBackup.id),
    'Urgent pass should shift to backup station around the locked booking'
  );
});

test('Cost vs Coverage slider switches between cheaper and clearer stations', () => {
  const cheapRisky = makePass({
    sat: 'SAT-A',
    station: 'Cheap',
    startMin: 0,
    endMin: 10,
    priority: 2,
    pricePerMin: 5,
    weatherRisk: 60,
    peakElevation: 20,
  });
  const priceyClear = makePass({
    sat: 'SAT-A',
    station: 'Clear',
    startMin: 30,
    endMin: 40,
    priority: 2,
    pricePerMin: 30,
    weatherRisk: 5,
    peakElevation: 80,
  });

  const coverageMode = schedulePriority([cheapRisky, priceyClear], { costWeight: 0 });
  const costMode = schedulePriority([cheapRisky, priceyClear], { costWeight: 100 });

  assert.equal(coverageMode.booked[0].stationName, 'Clear');
  assert.equal(costMode.booked[0].stationName, 'Cheap');
});

test('What-If simulation, stress test, wait times, and change story work without mutating base', async () => {
  const { simulateWhatIfOutage, runStationStressTest } = await import(
    '../src/lib/scheduler.js'
  );

  const p1 = makePass({ sat: 'SAT-A', station: 'Svalbard', startMin: 10, endMin: 20, priority: 3, weatherRisk: 10 });
  const p2 = makePass({ sat: 'SAT-A', station: 'Bengaluru', startMin: 500, endMin: 510, priority: 3, weatherRisk: 20 });

  const stations = [
    { name: 'Svalbard', online: true, weatherRisk: 10, pricePerMin: 20 },
    { name: 'Bengaluru', online: true, weatherRisk: 20, pricePerMin: 18 },
  ];

  const base = schedulePriority([p1, p2], { stations, windowStartMs: BASE });
  assert.equal(base.booked[0].stationName, 'Svalbard');

  const whatIf = simulateWhatIfOutage([p1, p2], base, { stations, windowStartMs: BASE }, {
    stationName: 'Svalbard',
    fromTimeMs: BASE,
  });
  assert.equal(whatIf.savedCount, 1);
  assert.equal(whatIf.lostCount, 0);
  assert.ok(whatIf.diff.story.includes('SAT-A'));
  assert.equal(base.booked[0].stationName, 'Svalbard', 'Base schedule must remain untouched');

  // Urgent wait warning fires because SAT-A now waits > 6 hours (500 min) for its first contact
  assert.equal(whatIf.simulated.waitTimes[0].urgentWarning, true);

  const stress = runStationStressTest([p1, p2], base, { stations, windowStartMs: BASE });
  assert.equal(stress.length, 2);
  assert.equal(stress[0].name, 'Svalbard');
});

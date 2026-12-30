/**
 * Ground Station Scheduler — Step 2
 *
 * Implements two scheduling strategies over predicted passes:
 *   1. Priority scheduler: books higher priority first, then prefers lower
 *      weather risk and higher peak elevation (and earlier start as tie-break).
 *   2. First-Come-First-Served (FCFS): books strictly in chronological order
 *      so we can compare it side-by-side against Priority scheduling.
 *
 * Constraints enforced by BOTH strategies:
 *   - Offline stations cannot accept bookings.
 *   - Each ground station can handle only ONE contact at a time, with a
 *     5-minute turnaround gap before/after another contact.
 *   - Each satellite can handle only ONE contact at a time, with a
 *     5-minute gap before/after another contact.
 *   - Each satellite is booked at most `contactsNeeded` times.
 *
 * Every rejected pass includes:
 *   - a plain-English reason,
 *   - the exact blocking booking (when blocked by a conflict), and
 *   - the next free pass for that satellite (when one exists).
 */

export const GAP_MINUTES = 5;
export const GAP_MS = GAP_MINUTES * 60 * 1000;

/**
 * Format an ISO timestamp as short UTC HH:MM for readable explanations.
 */
function shortTime(isoString) {
  return isoString.slice(11, 16) + ' UTC';
}

/**
 * True if two passes are closer than `gapMs` apart (overlapping or not enough gap).
 * Example: if pass A ends at 10:00 and pass B starts at 10:05 with gapMs = 5 min,
 * they do NOT conflict. If pass B starts at 10:04:59, they DO conflict.
 */
export function conflictsWithGap(passA, passB, gapMs = GAP_MS) {
  return passA.startMs < passB.endMs + gapMs && passB.startMs < passA.endMs + gapMs;
}

/**
 * Sort comparator for Priority scheduling:
 *   1. Higher priority first (3 = urgent, 2 = medium, 1 = normal)
 *   2. Lower weather risk first (0% is clearest)
 *   3. Higher peak elevation first (stronger radio signal)
 *   4. Earlier start time as final tie-breaker
 */
function comparePriorityOrder(a, b) {
  if (b.priority !== a.priority) return b.priority - a.priority;
  if (a.weatherRisk !== b.weatherRisk) return a.weatherRisk - b.weatherRisk;
  if (b.peakElevation !== a.peakElevation) return b.peakElevation - a.peakElevation;
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  return a.satelliteName.localeCompare(b.satelliteName);
}

/**
 * Sort comparator for First-Come-First-Served (FCFS):
 *   1. Earlier start time first
 *   2. Satellite name as tie-breaker
 */
function compareFcfsOrder(a, b) {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  return a.satelliteName.localeCompare(b.satelliteName);
}

/**
 * Refresh station status/weather on passes from the current `stations` array.
 * This lets us rebuild schedules immediately when a station goes offline or
 * its weather changes — without re-running orbital propagation.
 */
export function applyStationState(passes, stations) {
  const stationMap = new Map(stations.map((s) => [s.name, s]));
  return passes.map((pass) => {
    const station = stationMap.get(pass.stationName);
    if (!station) return pass;
    return {
      ...pass,
      stationOnline: station.online,
      weatherRisk: station.weatherRisk,
      pricePerMin: station.pricePerMin,
      estimatedCost: Number((pass.durationMinutes * station.pricePerMin).toFixed(2)),
    };
  });
}

/**
 * Refresh satellite priority / contactsNeeded on passes from the current
 * `satellites` array (useful when an urgent request updates a satellite).
 */
export function applySatelliteState(passes, satellites) {
  const satMap = new Map(satellites.map((s) => [s.name, s]));
  return passes.map((pass) => {
    const sat = satMap.get(pass.satelliteName);
    if (!sat) return pass;
    return {
      ...pass,
      priority: sat.priority,
      contactsNeeded: sat.contactsNeeded,
    };
  });
}

/**
 * Create a lightweight summary of a booking to attach as `blockingBooking`
 * or `nextFreePass` inside rejection explanations.
 */
function summarizePass(pass) {
  return {
    id: pass.id,
    satelliteName: pass.satelliteName,
    stationName: pass.stationName,
    priority: pass.priority,
    startTime: pass.startTime,
    endTime: pass.endTime,
    durationMinutes: pass.durationMinutes,
    peakElevation: pass.peakElevation,
    weatherRisk: pass.weatherRisk,
    estimatedCost: pass.estimatedCost,
  };
}

/**
 * Find the earliest free pass for the same satellite starting after
 * `afterPass.startMs` that is online and not blocked by a DIFFERENT booking.
 * If that pass was chosen as the satellite's fallback booking, `alreadyBooked`
 * is set to true so the UI can clearly tell the user.
 */
function findNextFreePass(afterPass, allPassesChronological, booked, gapMs) {
  for (const candidate of allPassesChronological) {
    if (candidate.satelliteName !== afterPass.satelliteName) continue;
    if (candidate.id === afterPass.id) continue;
    if (candidate.startMs <= afterPass.startMs) continue;
    if (!candidate.stationOnline) continue;

    const alreadyBooked = booked.some((existing) => existing.id === candidate.id);
    if (alreadyBooked) {
      return { ...summarizePass(candidate), alreadyBooked: true };
    }

    const blocked = booked.some(
      (existing) =>
        (existing.stationName === candidate.stationName ||
          existing.satelliteName === candidate.satelliteName) &&
        conflictsWithGap(candidate, existing, gapMs)
    );

    if (!blocked) {
      return { ...summarizePass(candidate), alreadyBooked: false };
    }
  }
  return null;
}

/**
 * Core greedy scheduler shared by both Priority and FCFS strategies.
 *
 * @param {Array} passes     - Candidate passes from predictPasses()
 * @param {Object} options
 *   - strategy: 'priority' | 'fcfs' (default: 'priority')
 *   - satellites: optional array (used for accurate requested contact counts)
 *   - stations: optional array (used for full station utilization rows)
 *   - windowHours: number (default: 24)
 *   - gapMinutes: number (default: 5)
 */
export function buildSchedule(passes, options = {}) {
  const strategy = options.strategy === 'fcfs' ? 'fcfs' : 'priority';
  const windowHours = options.windowHours ?? 24;
  const gapMs = (options.gapMinutes ?? GAP_MINUTES) * 60 * 1000;

  // Apply latest station/satellite state if provided so outage, weather, and
  // urgent-request updates take effect right away.
  let workingPasses = [...passes];
  if (options.stations) {
    workingPasses = applyStationState(workingPasses, options.stations);
  }
  if (options.satellites) {
    workingPasses = applySatelliteState(workingPasses, options.satellites);
  }

  // Sort passes according to the chosen strategy.
  const orderedPasses = [...workingPasses].sort(
    strategy === 'fcfs' ? compareFcfsOrder : comparePriorityOrder
  );

  // Chronological list for finding "next free pass" suggestions.
  const chronologicalPasses = [...workingPasses].sort(compareFcfsOrder);

  const booked = [];
  const rejected = [];
  const decisions = [];
  const bookedPerSat = new Map();

  for (const pass of orderedPasses) {
    const satBookedCount = bookedPerSat.get(pass.satelliteName) ?? 0;

    // 1. Check station availability first.
    if (!pass.stationOnline) {
      const entry = {
        status: 'rejected',
        pass,
        reasonCode: 'STATION_OFFLINE',
        reason: `${pass.stationName} is currently offline.`,
        blockingBooking: null,
        nextFreePass: null, // filled after final bookings are known
      };
      rejected.push(entry);
      decisions.push(entry);
      continue;
    }

    // 2. Check if this satellite already got all requested contacts.
    if (satBookedCount >= pass.contactsNeeded) {
      const entry = {
        status: 'rejected',
        pass,
        reasonCode: 'QUOTA_MET',
        reason: `${pass.satelliteName} already has all ${pass.contactsNeeded} requested contact(s) booked.`,
        blockingBooking: null,
        nextFreePass: null,
      };
      rejected.push(entry);
      decisions.push(entry);
      continue;
    }

    // 3. Check for station conflict (same antenna within 5-minute gap).
    const stationBlocker = booked.find(
      (b) => b.stationName === pass.stationName && conflictsWithGap(pass, b, gapMs)
    );
    if (stationBlocker) {
      const entry = {
        status: 'rejected',
        pass,
        reasonCode: 'STATION_CONFLICT',
        reason: `${pass.stationName} is busy with ${stationBlocker.satelliteName} (P${stationBlocker.priority}) from ${shortTime(stationBlocker.startTime)} to ${shortTime(stationBlocker.endTime)} (${options.gapMinutes ?? GAP_MINUTES}-min gap rule).`,
        blockingBooking: summarizePass(stationBlocker),
        nextFreePass: null, // filled below
      };
      rejected.push(entry);
      decisions.push(entry);
      continue;
    }

    // 4. Check for satellite conflict (one satellite cannot talk to two stations at once).
    const satBlocker = booked.find(
      (b) => b.satelliteName === pass.satelliteName && conflictsWithGap(pass, b, gapMs)
    );
    if (satBlocker) {
      const entry = {
        status: 'rejected',
        pass,
        reasonCode: 'SATELLITE_CONFLICT',
        reason: `${pass.satelliteName} is already talking to ${satBlocker.stationName} from ${shortTime(satBlocker.startTime)} to ${shortTime(satBlocker.endTime)} (${options.gapMinutes ?? GAP_MINUTES}-min gap rule).`,
        blockingBooking: summarizePass(satBlocker),
        nextFreePass: null, // filled below
      };
      rejected.push(entry);
      decisions.push(entry);
      continue;
    }

    // All checks passed — book this contact!
    booked.push(pass);
    bookedPerSat.set(pass.satelliteName, satBookedCount + 1);
    decisions.push({
      status: 'booked',
      pass,
      reasonCode: 'BOOKED',
      reason:
        strategy === 'priority'
          ? `Booked by priority (P${pass.priority}, weather ${pass.weatherRisk}%, peak ${pass.peakElevation}°).`
          : `Booked first-come-first-served (${shortTime(pass.startTime)}).`,
      blockingBooking: null,
      nextFreePass: null,
    });
  }

  // Fill in `nextFreePass` for rejected passes that were NOT already satisfied.
  for (const entry of rejected) {
    if (entry.reasonCode !== 'QUOTA_MET') {
      entry.nextFreePass = findNextFreePass(
        entry.pass,
        chronologicalPasses,
        booked,
        gapMs
      );
    }
  }

  // Present final booked contacts chronologically for readability.
  booked.sort(compareFcfsOrder);

  const metrics = calculateMetrics({
    booked,
    rejected,
    satellites: options.satellites,
    stations: options.stations,
    passes: workingPasses,
    windowHours,
  });

  return {
    strategy,
    gapMinutes: options.gapMinutes ?? GAP_MINUTES,
    booked,
    rejected,
    decisions,
    metrics,
  };
}

/**
 * Convenience wrapper for the Priority scheduler.
 */
export function schedulePriority(passes, options = {}) {
  return buildSchedule(passes, { ...options, strategy: 'priority' });
}

/**
 * Convenience wrapper for the First-Come-First-Served scheduler.
 */
export function scheduleFCFS(passes, options = {}) {
  return buildSchedule(passes, { ...options, strategy: 'fcfs' });
}

/**
 * Run both schedulers on the exact same passes and return a comparison object.
 */
export function compareSchedules(passes, options = {}) {
  const priority = schedulePriority(passes, options);
  const fcfs = scheduleFCFS(passes, options);

  const deltas = {
    bookedCount: priority.metrics.bookedCount - fcfs.metrics.bookedCount,
    urgentBooked: priority.metrics.urgentBooked - fcfs.metrics.urgentBooked,
    priorityPointsBooked:
      priority.metrics.priorityPointsBooked - fcfs.metrics.priorityPointsBooked,
    avgWeatherRisk:
      priority.metrics.avgWeatherRisk !== null &&
      fcfs.metrics.avgWeatherRisk !== null
        ? Number(
            (priority.metrics.avgWeatherRisk - fcfs.metrics.avgWeatherRisk).toFixed(1)
          )
        : null,
    avgPeakElevation:
      priority.metrics.avgPeakElevation !== null &&
      fcfs.metrics.avgPeakElevation !== null
        ? Number(
            (priority.metrics.avgPeakElevation - fcfs.metrics.avgPeakElevation).toFixed(1)
          )
        : null,
    totalCost: Number(
      (priority.metrics.totalCost - fcfs.metrics.totalCost).toFixed(2)
    ),
  };

  return { priority, fcfs, deltas };
}

/**
 * Compare a previous schedule with a rebuilt schedule (e.g., after a station
 * goes offline, weather changes, or an urgent request is added).
 */
export function diffSchedules(beforeSchedule, afterSchedule) {
  const beforeMap = new Map(beforeSchedule.booked.map((b) => [b.id, b]));
  const afterMap = new Map(afterSchedule.booked.map((b) => [b.id, b]));
  const afterDecisionMap = new Map(afterSchedule.decisions.map((d) => [d.pass.id, d]));

  const added = [];
  const removed = [];
  const kept = [];

  for (const booking of afterSchedule.booked) {
    if (beforeMap.has(booking.id)) {
      kept.push(booking);
    } else {
      added.push(booking);
    }
  }

  for (const booking of beforeSchedule.booked) {
    if (!afterMap.has(booking.id)) {
      const decisionAfter = afterDecisionMap.get(booking.id);
      removed.push({
        booking,
        reason: decisionAfter ? decisionAfter.reason : 'Removed in rebuilt schedule.',
        reasonCode: decisionAfter ? decisionAfter.reasonCode : 'REMOVED',
        blockingBooking: decisionAfter ? decisionAfter.blockingBooking : null,
      });
    }
  }

  return {
    added,
    removed,
    kept,
    hasChanges: added.length > 0 || removed.length > 0,
    bookedDelta: afterSchedule.metrics.bookedCount - beforeSchedule.metrics.bookedCount,
    costDelta: Number(
      (afterSchedule.metrics.totalCost - beforeSchedule.metrics.totalCost).toFixed(2)
    ),
    urgentBookedDelta:
      afterSchedule.metrics.urgentBooked - beforeSchedule.metrics.urgentBooked,
  };
}

/**
 * Compute honest metrics strictly from the scheduled bookings and loaded data.
 */
function calculateMetrics({
  booked,
  rejected,
  satellites,
  stations,
  passes,
  windowHours,
}) {
  // Derive satellite metadata if caller didn't pass `satellites` explicitly.
  const satMap = new Map();
  if (satellites) {
    for (const s of satellites) {
      satMap.set(s.name, {
        name: s.name,
        priority: s.priority,
        contactsNeeded: s.contactsNeeded,
      });
    }
  } else {
    for (const p of passes) {
      if (!satMap.has(p.satelliteName)) {
        satMap.set(p.satelliteName, {
          name: p.satelliteName,
          priority: p.priority,
          contactsNeeded: p.contactsNeeded,
        });
      }
    }
  }

  // Derive station metadata if caller didn't pass `stations` explicitly.
  const stationMap = new Map();
  if (stations) {
    for (const s of stations) {
      stationMap.set(s.name, { name: s.name, online: s.online });
    }
  } else {
    for (const p of passes) {
      if (!stationMap.has(p.stationName)) {
        stationMap.set(p.stationName, {
          name: p.stationName,
          online: p.stationOnline,
        });
      }
    }
  }

  const totalContactsRequested = [...satMap.values()].reduce(
    (sum, s) => sum + s.contactsNeeded,
    0
  );
  const urgentRequested = [...satMap.values()]
    .filter((s) => s.priority === 3)
    .reduce((sum, s) => sum + s.contactsNeeded, 0);

  const urgentBooked = booked.filter((b) => b.priority === 3).length;
  const priorityPointsBooked = booked.reduce((sum, b) => sum + b.priority, 0);
  const totalMinutesBooked = Number(
    booked.reduce((sum, b) => sum + b.durationMinutes, 0).toFixed(2)
  );
  const totalCost = Number(
    booked.reduce((sum, b) => sum + b.estimatedCost, 0).toFixed(2)
  );

  const avgWeatherRisk =
    booked.length > 0
      ? Number(
          (booked.reduce((sum, b) => sum + b.weatherRisk, 0) / booked.length).toFixed(1)
        )
      : null;

  const avgPeakElevation =
    booked.length > 0
      ? Number(
          (
            booked.reduce((sum, b) => sum + b.peakElevation, 0) / booked.length
          ).toFixed(1)
        )
      : null;

  const conflictRejections = rejected.filter(
    (r) => r.reasonCode === 'STATION_CONFLICT' || r.reasonCode === 'SATELLITE_CONFLICT'
  ).length;
  const offlineRejections = rejected.filter(
    (r) => r.reasonCode === 'STATION_OFFLINE'
  ).length;
  const quotaSkipped = rejected.filter((r) => r.reasonCode === 'QUOTA_MET').length;

  const windowMinutes = windowHours * 60;
  const stationUtilization = [...stationMap.values()].map((st) => {
    const stBookings = booked.filter((b) => b.stationName === st.name);
    const bookedMinutes = Number(
      stBookings.reduce((sum, b) => sum + b.durationMinutes, 0).toFixed(2)
    );
    const stationCost = Number(
      stBookings.reduce((sum, b) => sum + b.estimatedCost, 0).toFixed(2)
    );
    const utilizationPct =
      windowMinutes > 0
        ? Number(((bookedMinutes / windowMinutes) * 100).toFixed(2))
        : 0;

    return {
      name: st.name,
      online: st.online,
      bookedCount: stBookings.length,
      bookedMinutes,
      stationCost,
      utilizationPct,
    };
  });

  const satellitesSummary = [...satMap.values()].map((sat) => {
    const contactsBooked = booked.filter((b) => b.satelliteName === sat.name).length;
    return {
      name: sat.name,
      priority: sat.priority,
      contactsNeeded: sat.contactsNeeded,
      contactsBooked,
      contactsShortfall: Math.max(0, sat.contactsNeeded - contactsBooked),
    };
  });

  return {
    bookedCount: booked.length,
    rejectedCount: rejected.length,
    conflictRejections,
    offlineRejections,
    quotaSkipped,
    totalContactsRequested,
    urgentRequested,
    urgentBooked,
    priorityPointsBooked,
    totalMinutesBooked,
    totalCost,
    avgWeatherRisk,
    avgPeakElevation,
    stationUtilization,
    satellitesSummary,
  };
}

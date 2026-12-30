/**
 * Ground Station Scheduler — Upgraded Engine
 *
 * Scheduling method: DETERMINISTIC GREEDY HEURISTIC (fast & explainable).
 * Note: This is NOT a global solver (like ILP or branch-and-bound). It picks
 * the best-ranked available pass in each round and does not backtrack.
 *
 * Upgrades included:
 *   1. Weather safety cutoff: passes where weatherRisk > maxWeatherRisk (default
 *      80%) are rejected with reasonCode 'WEATHER_RISK'.
 *   2. Round-robin fairness within equal priority: within each priority level
 *      (P3 -> P2 -> P1), round 1 tries to give every satellite 1 contact before
 *      round 2 gives a second contact, etc.
 *   3. Cost vs Coverage slider (costWeight 0..100):
 *        0   = prefer coverage / clearest sky / highest elevation
 *        100 = prefer cheaper stations ($/min)
 *   4. Operator overrides (lockedPassIds): manually locked passes are honored
 *      first (when station is online), and everything else rearranges around them.
 *   5. Honest explanations for every rejected pass + plain-English change story.
 */

export const GAP_MINUTES = 5;
export const GAP_MS = GAP_MINUTES * 60 * 1000;
export const DEFAULT_MAX_WEATHER_RISK = 80;
export const DEFAULT_URGENT_WAIT_WARNING_MIN = 360; // 6 hours

function shortTime(isoString) {
  return isoString.slice(11, 16) + ' UTC';
}

/**
 * True if two passes are closer than `gapMs` apart (overlapping or not enough gap).
 */
export function conflictsWithGap(passA, passB, gapMs = GAP_MS) {
  return passA.startMs < passB.endMs + gapMs && passB.startMs < passA.endMs + gapMs;
}

/**
 * Score a pass within its priority round based on the Cost vs Coverage slider.
 * Lower score = preferred.
 *   - costWeight = 0   -> focus on low weather risk & high peak elevation
 *   - costWeight = 100 -> focus heavily on lower price per minute
 */
export function scorePass(pass, { costWeight = 25, maxPrice = 30 } = {}) {
  const cw = Math.max(0, Math.min(100, costWeight)) / 100;
  const normWeather = pass.weatherRisk / 100; // 0 (clear) .. 1 (stormy)
  const normElevPenalty = 1 - Math.min(90, pass.peakElevation) / 90; // 0 (zenith) .. 1 (horizon)
  const normPrice = maxPrice > 0 ? Math.min(1, pass.pricePerMin / maxPrice) : 0; // 0 (free) .. 1 (max)

  const qualityPenalty = normWeather * 0.65 + normElevPenalty * 0.35;
  return qualityPenalty * (1 - cw) + normPrice * cw;
}

function compareFcfsOrder(a, b) {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  return a.satelliteName.localeCompare(b.satelliteName);
}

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
 * Find the earliest future pass for the same satellite that is online, within
 * weather limits, and not blocked by a different booking.
 */
function findNextFreePass(afterPass, allPassesChronological, booked, gapMs, maxWeatherRisk) {
  for (const candidate of allPassesChronological) {
    if (candidate.satelliteName !== afterPass.satelliteName) continue;
    if (candidate.id === afterPass.id) continue;
    if (candidate.startMs <= afterPass.startMs) continue;
    if (!candidate.stationOnline) continue;
    if (candidate.weatherRisk > maxWeatherRisk) continue;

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
 * Core scheduler shared by both Priority (greedy round-robin) and FCFS.
 */
export function buildSchedule(passes, options = {}) {
  const strategy = options.strategy === 'fcfs' ? 'fcfs' : 'priority';
  const windowHours = options.windowHours ?? 24;
  const gapMinutes = options.gapMinutes ?? GAP_MINUTES;
  const gapMs = gapMinutes * 60 * 1000;
  const maxWeatherRisk = options.maxWeatherRisk ?? DEFAULT_MAX_WEATHER_RISK;
  const costWeight = options.costWeight ?? 25;
  const lockedIds = new Set(options.lockedPassIds || []);

  // Optional partial outage for What-If mode: stationName unavailable at/after fromTimeMs
  const partialOutage = options.partialOutage || null;

  let workingPasses = [...passes];
  if (options.stations) {
    workingPasses = applyStationState(workingPasses, options.stations);
  }
  if (options.satellites) {
    workingPasses = applySatelliteState(workingPasses, options.satellites);
  }

  // Max price used only to normalize the Cost vs Coverage slider cleanly.
  const maxPrice = Math.max(
    1,
    ...workingPasses.map((p) => p.pricePerMin || 0)
  );

  const chronologicalPasses = [...workingPasses].sort(compareFcfsOrder);

  const booked = [];
  const decidedIds = new Set();
  const decisionsById = new Map();
  const bookedPerSat = new Map();

  function isUnavailableForOutage(pass) {
    if (!pass.stationOnline) {
      return `${pass.stationName} is currently offline.`;
    }
    if (
      partialOutage &&
      pass.stationName === partialOutage.stationName &&
      pass.endMs > partialOutage.fromTimeMs
    ) {
      return `${pass.stationName} simulated offline from ${shortTime(new Date(partialOutage.fromTimeMs).toISOString())}.`;
    }
    return null;
  }

  function rejectPass(pass, reasonCode, reason, blockingBooking = null) {
    decidedIds.add(pass.id);
    decisionsById.set(pass.id, {
      status: 'rejected',
      pass,
      locked: lockedIds.has(pass.id),
      reasonCode,
      reason,
      blockingBooking: blockingBooking ? summarizePass(blockingBooking) : null,
      nextFreePass: null,
    });
  }

  function bookPass(pass, reason, locked = false) {
    booked.push(pass);
    decidedIds.add(pass.id);
    bookedPerSat.set(pass.satelliteName, (bookedPerSat.get(pass.satelliteName) ?? 0) + 1);
    decisionsById.set(pass.id, {
      status: 'booked',
      pass,
      locked,
      reasonCode: locked ? 'LOCKED' : 'BOOKED',
      reason,
      blockingBooking: null,
      nextFreePass: null,
    });
  }

  function findConflict(pass) {
    const stationBlocker = booked.find(
      (b) => b.stationName === pass.stationName && conflictsWithGap(pass, b, gapMs)
    );
    if (stationBlocker) {
      return {
        code: 'STATION_CONFLICT',
        blocker: stationBlocker,
        reason: `${pass.stationName} is busy with ${stationBlocker.satelliteName} (P${stationBlocker.priority}) from ${shortTime(stationBlocker.startTime)} to ${shortTime(stationBlocker.endTime)} (${gapMinutes}-min gap rule).`,
      };
    }

    const satBlocker = booked.find(
      (b) => b.satelliteName === pass.satelliteName && conflictsWithGap(pass, b, gapMs)
    );
    if (satBlocker) {
      return {
        code: 'SATELLITE_CONFLICT',
        blocker: satBlocker,
        reason: `${pass.satelliteName} is already talking to ${satBlocker.stationName} from ${shortTime(satBlocker.startTime)} to ${shortTime(satBlocker.endTime)} (${gapMinutes}-min gap rule).`,
      };
    }
    return null;
  }

  // Step 0: Honor operator-locked bookings FIRST (when station is online).
  // The rest of the schedule automatically rearranges around locked bookings.
  if (lockedIds.size > 0) {
    const lockedPasses = chronologicalPasses.filter((p) => lockedIds.has(p.id));
    for (const pass of lockedPasses) {
      const outageReason = isUnavailableForOutage(pass);
      if (outageReason) {
        rejectPass(pass, 'STATION_OFFLINE', `Locked pass could not run: ${outageReason}`);
        continue;
      }
      const conflict = findConflict(pass);
      if (conflict) {
        rejectPass(
          pass,
          conflict.code,
          `Locked pass conflict: ${conflict.reason}`,
          conflict.blocker
        );
        continue;
      }
      bookPass(pass, 'Locked by operator override.', true);
    }
  }

  // Step 1: Filter out passes blocked by offline station or weather risk cutoff.
  for (const pass of chronologicalPasses) {
    if (decidedIds.has(pass.id)) continue;
    const outageReason = isUnavailableForOutage(pass);
    if (outageReason) {
      rejectPass(pass, 'STATION_OFFLINE', outageReason);
      continue;
    }
    if (pass.weatherRisk > maxWeatherRisk) {
      rejectPass(
        pass,
        'WEATHER_RISK',
        `${pass.stationName} weather risk (${pass.weatherRisk}%) exceeds the ${maxWeatherRisk}% safety cutoff.`
      );
    }
  }

  if (strategy === 'fcfs') {
    // FCFS baseline: strictly chronological order.
    for (const pass of chronologicalPasses) {
      if (decidedIds.has(pass.id)) continue;
      const satBooked = bookedPerSat.get(pass.satelliteName) ?? 0;
      if (satBooked >= pass.contactsNeeded) {
        rejectPass(
          pass,
          'QUOTA_MET',
          `${pass.satelliteName} already has all ${pass.contactsNeeded} requested contact(s) booked.`
        );
        continue;
      }
      const conflict = findConflict(pass);
      if (conflict) {
        rejectPass(pass, conflict.code, conflict.reason, conflict.blocker);
        continue;
      }
      bookPass(pass, `Booked first-come-first-served (${shortTime(pass.startTime)}).`);
    }
  } else {
    // Priority greedy heuristic WITH round-robin fairness within equal priority:
    // Priority 3 -> Priority 2 -> Priority 1.
    // In each priority tier, round 1 gives every satellite its first contact
    // before round 2 gives any satellite a second contact.
    const remainingPasses = chronologicalPasses.filter((p) => !decidedIds.has(p.id));
    const satMetaMap = new Map();
    for (const p of remainingPasses) {
      if (!satMetaMap.has(p.satelliteName)) {
        satMetaMap.set(p.satelliteName, {
          name: p.satelliteName,
          priority: p.priority,
          contactsNeeded: p.contactsNeeded,
        });
      }
    }

    for (const tier of [3, 2, 1]) {
      const tierSats = [...satMetaMap.values()]
        .filter((s) => s.priority === tier)
        .sort((a, b) => a.name.localeCompare(b.name));

      const maxNeeded = Math.max(0, ...tierSats.map((s) => s.contactsNeeded));

      for (let round = 1; round <= maxNeeded; round++) {
        // Check each satellite in this priority tier that still has fewer than `round` contacts.
        // Order satellites by fewest candidate passes first (constrained satellites go first).
        const roundSats = tierSats
          .filter((sat) => {
            const count = bookedPerSat.get(sat.name) ?? 0;
            return count < round && count < sat.contactsNeeded;
          })
          .sort((a, b) => {
            const aOpts = remainingPasses.filter(
              (p) => !decidedIds.has(p.id) && p.satelliteName === a.name
            ).length;
            const bOpts = remainingPasses.filter(
              (p) => !decidedIds.has(p.id) && p.satelliteName === b.name
            ).length;
            if (aOpts !== bOpts) return aOpts - bOpts;
            return a.name.localeCompare(b.name);
          });

        for (const sat of roundSats) {
          const candidates = remainingPasses
            .filter((p) => !decidedIds.has(p.id) && p.satelliteName === sat.name)
            .sort((a, b) => {
              const sa = scorePass(a, { costWeight, maxPrice });
              const sb = scorePass(b, { costWeight, maxPrice });
              if (Math.abs(sa - sb) > 1e-6) return sa - sb;
              return a.startMs - b.startMs;
            });

          let firstConflict = null;
          for (const pass of candidates) {
            const conflict = findConflict(pass);
            if (!conflict) {
              bookPass(
                pass,
                `Booked in P${pass.priority} round ${round} (WX ${pass.weatherRisk}%, peak ${pass.peakElevation}°, $${pass.pricePerMin}/min).`
              );
              break;
            }
            if (!firstConflict) {
              firstConflict = { pass, conflict };
            }
          }
          void firstConflict;
        }
      }
    }

    // Any remaining undecided passes: explain actual conflict FIRST (so operators
    // see why overlapping passes were skipped), otherwise mark QUOTA_MET.
    for (const pass of chronologicalPasses) {
      if (decidedIds.has(pass.id)) continue;
      const conflict = findConflict(pass);
      if (conflict) {
        rejectPass(pass, conflict.code, conflict.reason, conflict.blocker);
        continue;
      }
      const satBooked = bookedPerSat.get(pass.satelliteName) ?? 0;
      if (satBooked >= pass.contactsNeeded) {
        rejectPass(
          pass,
          'QUOTA_MET',
          `${pass.satelliteName} already has all ${pass.contactsNeeded} requested contact(s) booked.`
        );
      } else {
        rejectPass(pass, 'UNSCHEDULED', 'No valid slot assigned.');
      }
    }
  }

  // Final arrays in chronological order.
  const decisions = chronologicalPasses
    .map((p) => decisionsById.get(p.id))
    .filter(Boolean);
  const rejected = decisions.filter((d) => d.status === 'rejected');

  // Attach nextFreePass for rejected passes that still matter.
  for (const entry of rejected) {
    if (entry.reasonCode !== 'QUOTA_MET') {
      entry.nextFreePass = findNextFreePass(
        entry.pass,
        chronologicalPasses,
        booked,
        gapMs,
        maxWeatherRisk
      );
    }
  }

  booked.sort(compareFcfsOrder);

  const windowStartMs =
    options.windowStartMs ??
    (chronologicalPasses[0] ? chronologicalPasses[0].startMs : Date.now());

  const waitTimes = computeWaitTimes(booked, options.satellites || passes, windowStartMs, windowHours);

  const metrics = calculateMetrics({
    booked,
    rejected,
    satellites: options.satellites,
    stations: options.stations,
    passes: workingPasses,
    windowHours,
    waitTimes,
  });

  return {
    strategy,
    method: strategy === 'priority' ? 'greedy-round-robin' : 'fcfs',
    gapMinutes,
    maxWeatherRisk,
    costWeight,
    lockedPassIds: [...lockedIds],
    booked,
    rejected,
    decisions,
    waitTimes,
    metrics,
  };
}

export function schedulePriority(passes, options = {}) {
  return buildSchedule(passes, { ...options, strategy: 'priority' });
}

export function scheduleFCFS(passes, options = {}) {
  return buildSchedule(passes, { ...options, strategy: 'fcfs' });
}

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
 * Compute longest gap without ground contact per satellite across the 24h window.
 * Warns when an urgent (P3) satellite waits longer than `warnMinutes` (default 6h).
 */
export function computeWaitTimes(
  booked,
  satellitesOrPasses,
  windowStartMs,
  windowHours = 24,
  warnMinutes = DEFAULT_URGENT_WAIT_WARNING_MIN
) {
  const windowEndMs = windowStartMs + windowHours * 60 * 60 * 1000;
  const satMap = new Map();

  for (const item of satellitesOrPasses) {
    const name = item.name || item.satelliteName;
    if (!satMap.has(name)) {
      satMap.set(name, {
        name,
        priority: item.priority,
        contactsNeeded: item.contactsNeeded,
      });
    }
  }

  return [...satMap.values()]
    .map((sat) => {
      const satBookings = booked
        .filter((b) => b.satelliteName === sat.name)
        .sort((a, b) => a.startMs - b.startMs);

      let maxGapMs = 0;
      let cursor = windowStartMs;

      if (satBookings.length === 0) {
        maxGapMs = windowEndMs - windowStartMs;
      } else {
        for (const b of satBookings) {
          maxGapMs = Math.max(maxGapMs, Math.max(0, b.startMs - cursor));
          cursor = Math.max(cursor, b.endMs);
        }
        maxGapMs = Math.max(maxGapMs, Math.max(0, windowEndMs - cursor));
      }

      const maxWaitMinutes = Math.round(maxGapMs / 60000);
      const maxWaitHours = Number((maxWaitMinutes / 60).toFixed(1));
      const urgentWarning = sat.priority === 3 && maxWaitMinutes > warnMinutes;

      return {
        name: sat.name,
        priority: sat.priority,
        contactsBooked: satBookings.length,
        contactsNeeded: sat.contactsNeeded,
        maxWaitMinutes,
        maxWaitHours,
        urgentWarning,
        warnThresholdHours: Number((warnMinutes / 60).toFixed(1)),
      };
    })
    .sort((a, b) => {
      if (a.urgentWarning !== b.urgentWarning) return a.urgentWarning ? -1 : 1;
      return b.maxWaitMinutes - a.maxWaitMinutes;
    });
}

/**
 * Diff two schedules and build a one-sentence plain-English change story.
 */
export function diffSchedules(beforeSchedule, afterSchedule, eventLabel = '') {
  const beforeMap = new Map(beforeSchedule.booked.map((b) => [b.id, b]));
  const afterMap = new Map(afterSchedule.booked.map((b) => [b.id, b]));
  const afterDecisionMap = new Map(
    afterSchedule.decisions.map((d) => [d.pass.id, d])
  );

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

  const bookedDelta =
    afterSchedule.metrics.bookedCount - beforeSchedule.metrics.bookedCount;
  const costDelta = Number(
    (afterSchedule.metrics.totalCost - beforeSchedule.metrics.totalCost).toFixed(2)
  );
  const urgentBookedDelta =
    afterSchedule.metrics.urgentBooked - beforeSchedule.metrics.urgentBooked;

  const story = buildChangeStory({
    eventLabel,
    removed,
    added,
    bookedDelta,
    costDelta,
  });

  return {
    added,
    removed,
    kept,
    hasChanges: added.length > 0 || removed.length > 0,
    bookedDelta,
    costDelta,
    urgentBookedDelta,
    story,
    beforeSchedule,
    afterSchedule,
  };
}

/**
 * Produce one plain-English sentence summarizing what changed after an event.
 */
export function buildChangeStory({
  eventLabel,
  removed,
  added,
  bookedDelta,
  costDelta,
}) {
  const prefix = eventLabel ? `${eventLabel}: ` : '';
  if (removed.length === 0 && added.length === 0) {
    return `${prefix}No bookings moved — the schedule stayed valid under the current greedy rules.`;
  }

  // Try to highlight the clearest satellite move (removed + re-added elsewhere).
  const firstRemoved = removed[0];
  const matchedAdd = firstRemoved
    ? added.find((a) => a.satelliteName === firstRemoved.booking.satelliteName)
    : null;

  const costText = `${costDelta >= 0 ? '+' : '-'}$${Math.abs(costDelta).toFixed(2)}`;

  if (firstRemoved && matchedAdd) {
    const moreCount = Math.max(0, removed.length - 1);
    const moreText =
      moreCount > 0 ? ` (${moreCount} other contact${moreCount === 1 ? '' : 's'} also shifted)` : '';
    const netText =
      bookedDelta === 0
        ? 'all contacts saved'
        : `${Math.abs(bookedDelta)} contact${Math.abs(bookedDelta) === 1 ? '' : 's'} ${bookedDelta < 0 ? 'lost' : 'added'}`;
    return `${prefix}${firstRemoved.booking.satelliteName} moved from ${firstRemoved.booking.stationName} to ${matchedAdd.stationName} (${shortTime(matchedAdd.startTime)}) because ${firstRemoved.reason.toLowerCase().replace(/\.$/, '')}${moreText} — ${netText}, cost ${costText}.`;
  }

  if (added.length > 0 && removed.length === 0) {
    const a = added[0];
    return `${prefix}Added ${a.satelliteName} (P${a.priority}) at ${a.stationName} (${shortTime(a.startTime)}) — ${added.length} new booking${added.length === 1 ? '' : 's'}, cost ${costText}.`;
  }

  if (removed.length > 0 && added.length === 0) {
    const r = removed[0];
    return `${prefix}Dropped ${r.booking.satelliteName} at ${r.booking.stationName} (${shortTime(r.booking.startTime)}) because ${r.reason.toLowerCase().replace(/\.$/, '')} — ${removed.length} lost, cost ${costText}.`;
  }

  return `${prefix}${removed.length} booking${removed.length === 1 ? '' : 's'} removed and ${added.length} rebooked — net ${bookedDelta >= 0 ? '+' : ''}${bookedDelta} contacts, cost ${costText}.`;
}

/**
 * What-If mode: simulate one station failing at `fromTimeMs` WITHOUT changing
 * the live schedule.
 */
export function simulateWhatIfOutage(
  passes,
  baseSchedule,
  options,
  { stationName, fromTimeMs }
) {
  const simulated = schedulePriority(passes, {
    ...options,
    partialOutage: { stationName, fromTimeMs },
  });

  const label = `What-if ${stationName} fails at ${shortTime(new Date(fromTimeMs).toISOString())}`;
  const diff = diffSchedules(baseSchedule, simulated, label);

  // Contacts saved = satellites that had a removed booking AND received a new replacement.
  const addedSats = new Set(diff.added.map((a) => a.satelliteName));
  const saved = diff.removed.filter((r) => addedSats.has(r.booking.satelliteName));
  const lostCount = Math.max(0, -diff.bookedDelta);

  return {
    stationName,
    fromTimeMs,
    simulated,
    diff,
    savedCount: saved.length,
    lostCount,
  };
}

/**
 * Station stress test: remove each online station one at a time and rank which
 * outage hurts the network the most (helps operators see where backup is needed).
 */
export function runStationStressTest(passes, baseSchedule, options) {
  const stations = options.stations || [];

  return stations
    .map((st) => {
      if (!st.online) {
        return {
          name: st.name,
          currentlyOnline: false,
          contactsLost: 0,
          urgentLost: 0,
          rerouted: 0,
          costDelta: 0,
          maxWaitDeltaMin: 0,
          impactScore: 0,
        };
      }

      const nextStations = stations.map((s) =>
        s.name === st.name ? { ...s, online: false } : s
      );
      const rebuilt = schedulePriority(passes, {
        ...options,
        stations: nextStations,
      });
      const diff = diffSchedules(baseSchedule, rebuilt, `${st.name} stress test`);

      const contactsLost = Math.max(0, -diff.bookedDelta);
      const urgentLost = Math.max(0, -diff.urgentBookedDelta);
      const baseMaxWait = Math.max(
        0,
        ...baseSchedule.waitTimes.map((w) => w.maxWaitMinutes)
      );
      const nextMaxWait = Math.max(
        0,
        ...rebuilt.waitTimes.map((w) => w.maxWaitMinutes)
      );
      const maxWaitDeltaMin = nextMaxWait - baseMaxWait;

      // Simple transparent impact ranking: lost urgent contacts weigh highest.
      const impactScore =
        urgentLost * 100 + contactsLost * 25 + diff.added.length * 4 + Math.max(0, diff.costDelta / 25);

      return {
        name: st.name,
        currentlyOnline: true,
        contactsLost,
        urgentLost,
        rerouted: diff.added.length,
        costDelta: diff.costDelta,
        maxWaitDeltaMin,
        impactScore: Number(impactScore.toFixed(1)),
      };
    })
    .sort((a, b) => b.impactScore - a.impactScore);
}

function calculateMetrics({
  booked,
  rejected,
  satellites,
  stations,
  passes,
  windowHours,
  waitTimes,
}) {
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
  const weatherRejections = rejected.filter(
    (r) => r.reasonCode === 'WEATHER_RISK'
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

  const urgentWaitWarnings = waitTimes
    ? waitTimes.filter((w) => w.urgentWarning).length
    : 0;

  return {
    bookedCount: booked.length,
    rejectedCount: rejected.length,
    conflictRejections,
    offlineRejections,
    weatherRejections,
    quotaSkipped,
    totalContactsRequested,
    urgentRequested,
    urgentBooked,
    urgentWaitWarnings,
    priorityPointsBooked,
    totalMinutesBooked,
    totalCost,
    avgWeatherRisk,
    avgPeakElevation,
    stationUtilization,
    satellitesSummary,
  };
}

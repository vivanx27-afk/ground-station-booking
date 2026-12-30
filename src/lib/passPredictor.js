/**
 * Pass Prediction using satellite.js (SGP4 orbital propagator).
 *
 * Simple mental model:
 *   1. Turn each satellite's two-line element (TLE) into a `satrec` object.
 *   2. Step through the next 24 hours (every 30 seconds by default).
 *   3. At each timestamp, ask: "From this ground station, how many degrees
 *      above the horizon is the satellite?" That angle is the ELEVATION.
 *   4. Whenever elevation >= the station's minimum elevation, the satellite
 *      is visible — that continuous window is one PASS.
 *   5. Use a quick binary search on the start/end edges so times are accurate
 *      to under 1 second, and record the highest angle (peak elevation).
 */

import * as satellite from 'satellite.js';

/**
 * Convert a ground station's lat/lon (degrees) to the radian object
 * that satellite.js expects for observer look angles.
 */
function stationToObserver(station) {
  return {
    longitude: satellite.degreesToRadians(station.lon),
    latitude: satellite.degreesToRadians(station.lat),
    height: 0, // sea level in km (good enough for a prototype)
  };
}

/**
 * Calculate the satellite's elevation angle (in degrees) as seen from a
 * ground station at a specific JavaScript Date.
 *
 * Returns null if SGP4 cannot compute a valid position for that time.
 */
export function getElevationAtTime(satrec, observerGd, date) {
  // 1. Propagate satellite position in ECI (Earth-Centered Inertial) frame.
  const positionAndVelocity = satellite.propagate(satrec, date);
  const positionEci = positionAndVelocity.position;
  if (!positionEci) {
    return null;
  }

  // 2. Rotate ECI coordinates into ECF (Earth-Centered Fixed) using Greenwich Sidereal Time.
  const gmst = satellite.gstime(date);
  const positionEcf = satellite.eciToEcf(positionEci, gmst);

  // 3. Compute azimuth, elevation, and range from the observer to the satellite.
  const lookAngles = satellite.ecfToLookAngles(observerGd, positionEcf);

  // 4. Convert elevation from radians to degrees.
  return satellite.radiansToDegrees(lookAngles.elevation);
}

/**
 * Refine the exact moment between `timeA` and `timeB` where elevation crosses
 * `thresholdDeg`, using binary search (8 steps shrinks 30s down to ~0.12s).
 */
function refineCrossing(satrec, observerGd, timeA, timeB, thresholdDeg) {
  let low = timeA;
  let high = timeB;

  const elevLow = getElevationAtTime(satrec, observerGd, new Date(low));
  const rising = elevLow !== null && elevLow < thresholdDeg;

  for (let i = 0; i < 8; i++) {
    const mid = (low + high) / 2;
    const elevMid = getElevationAtTime(satrec, observerGd, new Date(mid));
    if (elevMid === null) break;

    const isBelow = elevMid < thresholdDeg;
    if ((rising && isBelow) || (!rising && !isBelow)) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return Math.round((low + high) / 2);
}

/**
 * Predict all satellite-to-station passes over a time window.
 *
 * @param {Array} satellites - Validated satellites from dataValidator.js
 * @param {Array} stations   - Validated stations from dataValidator.js
 * @param {Object} options
 *   - startTime: Date (default: now)
 *   - durationHours: number (default: 24)
 *   - stepSeconds: number (default: 30)
 *
 * @returns {{ passes: Array, windowStart: Date, windowEnd: Date, warnings: Array }}
 */
export function predictPasses(satellites, stations, options = {}) {
  const startDate = options.startTime ? new Date(options.startTime) : new Date();
  const durationHours = options.durationHours ?? 24;
  const stepSeconds = options.stepSeconds ?? 30;

  const windowStartMs = startDate.getTime();
  const windowEndMs = windowStartMs + durationHours * 60 * 60 * 1000;
  const stepMs = stepSeconds * 1000;

  const passes = [];
  const warnings = [];

  for (const sat of satellites) {
    const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
    if (!satrec || satrec.error) {
      warnings.push(`Skipped ${sat.name}: invalid TLE (error ${satrec?.error}).`);
      continue;
    }

    for (const station of stations) {
      const observerGd = stationToObserver(station);
      const minElev = station.minElevation;

      let inPass = false;
      let passStartMs = 0;
      let peakElevation = -90;
      let peakTimeMs = 0;
      let prevTimeMs = windowStartMs;
      let prevElev = null;

      for (let t = windowStartMs; t <= windowEndMs; t += stepMs) {
        const elev = getElevationAtTime(satrec, observerGd, new Date(t));

        if (elev === null) {
          warnings.push(
            `Propagation failed for ${sat.name} at ${new Date(t).toISOString()}.`
          );
          break;
        }

        const isVisible = elev >= minElev;

        if (isVisible && !inPass) {
          // Satellite just rose above the minimum elevation threshold.
          inPass = true;
          passStartMs =
            prevElev !== null && prevElev < minElev
              ? refineCrossing(satrec, observerGd, prevTimeMs, t, minElev)
              : t;
          peakElevation = elev;
          peakTimeMs = t;
        } else if (isVisible && inPass) {
          // Satellite is still visible — update peak elevation if higher.
          if (elev > peakElevation) {
            peakElevation = elev;
            peakTimeMs = t;
          }
        } else if (!isVisible && inPass) {
          // Satellite just dropped below the minimum elevation threshold.
          const passEndMs = refineCrossing(
            satrec,
            observerGd,
            prevTimeMs,
            t,
            minElev
          );

          passes.push(
            buildPassRecord({
              sat,
              station,
              startMs: passStartMs,
              endMs: passEndMs,
              peakElevation,
              peakTimeMs,
            })
          );

          inPass = false;
          peakElevation = -90;
        }

        prevTimeMs = t;
        prevElev = elev;
      }

      // If the satellite is still above the horizon when the 24h window ends,
      // close the pass at windowEndMs so it is not lost.
      if (inPass) {
        passes.push(
          buildPassRecord({
            sat,
            station,
            startMs: passStartMs,
            endMs: windowEndMs,
            peakElevation,
            peakTimeMs,
          })
        );
      }
    }
  }

  // Sort passes chronologically by start time, then by satellite name.
  passes.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return a.satelliteName.localeCompare(b.satelliteName);
  });

  return {
    passes,
    windowStart: new Date(windowStartMs),
    windowEnd: new Date(windowEndMs),
    warnings,
  };
}

/**
 * Create a clean, self-contained pass object. Every number is directly
 * calculated from the orbital pass and the loaded station/satellite data.
 */
function buildPassRecord({
  sat,
  station,
  startMs,
  endMs,
  peakElevation,
  peakTimeMs,
}) {
  const durationMinutes = Math.max(0, (endMs - startMs) / 60000);
  const roundedDuration = Number(durationMinutes.toFixed(2));
  const roundedPeak = Number(peakElevation.toFixed(1));
  const estimatedCost = Number((durationMinutes * station.pricePerMin).toFixed(2));

  return {
    id: `${sat.name}|${station.name}|${new Date(startMs).toISOString()}`,
    satelliteName: sat.name,
    priority: sat.priority,
    contactsNeeded: sat.contactsNeeded,
    stationName: station.name,
    stationOnline: station.online,
    weatherRisk: station.weatherRisk,
    pricePerMin: station.pricePerMin,
    minElevation: station.minElevation,
    startMs,
    endMs,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    durationMinutes: roundedDuration,
    peakElevation: roundedPeak,
    peakTime: new Date(peakTimeMs).toISOString(),
    estimatedCost,
  };
}

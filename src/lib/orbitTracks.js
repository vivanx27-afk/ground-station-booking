/**
 * Computes satellite ground tracks (latitude / longitude paths) using
 * satellite.js so the dashboard globe can plot real orbital trajectories.
 *
 * No hard-coded coordinates: every point comes from SGP4 propagation of the
 * loaded TLEs.
 */

import * as satellite from 'satellite.js';

/**
 * Convert a satellite's TLE + Date to geodetic { lat, lon, altKm }.
 * Returns null if SGP4 fails to propagate.
 */
export function getSubSatellitePoint(satrec, date) {
  const pv = satellite.propagate(satrec, date);
  if (!pv.position) return null;

  const gmst = satellite.gstime(date);
  const gd = satellite.eciToGeodetic(pv.position, gmst);

  return {
    lat: satellite.degreesLat(gd.latitude),
    lon: satellite.degreesLong(gd.longitude),
    altKm: gd.height,
  };
}

/**
 * Compute full real telemetry for a single satellite directly from its TLE
 * using satellite.js. Every number is calculated — zero hard-coded values.
 */
export function getSatelliteTelemetry(sat, date = new Date()) {
  const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
  if (!satrec || satrec.error) return null;

  const pv = satellite.propagate(satrec, date);
  if (!pv.position || !pv.velocity) return null;

  const gmst = satellite.gstime(date);
  const gd = satellite.eciToGeodetic(pv.position, gmst);

  // Velocity magnitude in km/s from the ECI velocity vector (vx, vy, vz)
  const speedKmS = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);

  // Inclination (rad -> deg) and orbital period (min) from mean motion (rad/min)
  const inclinationDeg = satellite.radiansToDegrees(satrec.inclo);
  const periodMin = satrec.no > 0 ? (2 * Math.PI) / satrec.no : null;
  const revsPerDay = periodMin ? 1440 / periodMin : null;

  // Approximate eccentricity & NORAD catalog ID directly from TLE satrec
  const eccentricity = satrec.ecco;
  const catalogNumber = satrec.satnum;

  return {
    name: sat.name,
    priority: sat.priority,
    contactsNeeded: sat.contactsNeeded,
    catalogNumber,
    lat: Number(satellite.degreesLat(gd.latitude).toFixed(2)),
    lon: Number(satellite.degreesLong(gd.longitude).toFixed(2)),
    altKm: Number(gd.height.toFixed(1)),
    speedKmS: Number(speedKmS.toFixed(2)),
    inclinationDeg: Number(inclinationDeg.toFixed(2)),
    periodMin: periodMin ? Number(periodMin.toFixed(1)) : null,
    revsPerDay: revsPerDay ? Number(revsPerDay.toFixed(2)) : null,
    eccentricity: Number(eccentricity.toFixed(5)),
    tleLine1: sat.tleLine1,
    tleLine2: sat.tleLine2,
  };
}

/**
 * Compute one ~95-minute ground track around `centerTime` for every loaded
 * satellite, plus its exact position at `centerTime`.
 */
export function computeSatelliteTracks(
  satellites,
  centerTime = new Date(),
  durationMinutes = 96,
  stepMinutes = 2
) {
  const centerMs = centerTime.getTime();
  const halfMs = (durationMinutes / 2) * 60 * 1000;
  const stepMs = stepMinutes * 60 * 1000;

  const tracks = [];

  for (const sat of satellites) {
    const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
    if (!satrec || satrec.error) continue;

    const current = getSubSatellitePoint(satrec, centerTime);
    if (!current) continue;

    const points = [];
    for (let t = centerMs - halfMs; t <= centerMs + halfMs; t += stepMs) {
      const pt = getSubSatellitePoint(satrec, new Date(t));
      if (pt) points.push(pt);
    }

    tracks.push({
      name: sat.name,
      priority: sat.priority,
      current,
      points,
    });
  }

  return tracks;
}

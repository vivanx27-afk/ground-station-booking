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

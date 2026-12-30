/**
 * Computes satellite ground tracks, sub-solar day/night point, visibility
 * flags, and ground-station sky look angles (azimuth + elevation) using
 * satellite.js. Every number is mathematically computed from real TLEs & UTC time.
 */

import * as satellite from 'satellite.js';

function stationToObserver(station) {
  return {
    longitude: satellite.degreesToRadians(station.lon),
    latitude: satellite.degreesToRadians(station.lat),
    height: 0,
  };
}

/**
 * Approximate real sub-solar point (lat, lon in degrees) for a given UTC Date.
 * Used to shade the real Day & Night terminator line on the 3D Earth.
 */
export function getSubSolarPoint(date = new Date()) {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (date.getTime() - startOfYear) / 86400000;
  // Solar declination (~ -23.44° winter solstice to +23.44° summer solstice)
  const declDeg = -23.44 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));
  // Sub-solar longitude moves 15° west every UTC hour (noon UTC = 0° lon)
  const utcHours =
    date.getUTCHours() +
    date.getUTCMinutes() / 60 +
    date.getUTCSeconds() / 3600;
  let lonDeg = (12 - utcHours) * 15;
  if (lonDeg > 180) lonDeg -= 360;
  if (lonDeg < -180) lonDeg += 360;
  return { lat: declDeg, lon: lonDeg };
}

/**
 * Convert a satellite's satrec + Date to geodetic { lat, lon, altKm }.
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
 * Compute azimuth (0..360°), elevation (-90..90°), and range (km) of a
 * satellite as seen from a ground station at a specific time.
 */
export function getLookAngles(satrec, station, date) {
  const pv = satellite.propagate(satrec, date);
  if (!pv.position) return null;

  const gmst = satellite.gstime(date);
  const positionEcf = satellite.eciToEcf(pv.position, gmst);
  const look = satellite.ecfToLookAngles(stationToObserver(station), positionEcf);

  let azimuthDeg = satellite.radiansToDegrees(look.azimuth);
  if (azimuthDeg < 0) azimuthDeg += 360;
  return {
    azimuthDeg,
    elevationDeg: satellite.radiansToDegrees(look.elevation),
    rangeKm: look.rangeSat,
  };
}

/**
 * Compute each satellite's next ~90-minute ground track starting at `startTime`,
 * tagging every point with `visible` (true when ANY online station sees it).
 */
export function computeSatelliteTracks(
  satellites,
  startTime = new Date(),
  durationMinutes = 90,
  stepMinutes = 2,
  stations = []
) {
  const startMs = startTime.getTime();
  const stepMs = stepMinutes * 60 * 1000;
  const onlineStations = stations.filter((s) => s.online);
  const tracks = [];

  for (const sat of satellites) {
    const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
    if (!satrec || satrec.error) continue;

    const current = getSubSatellitePoint(satrec, startTime);
    if (!current) continue;

    const points = [];
    for (let m = 0; m <= durationMinutes; m += stepMinutes) {
      const t = new Date(startMs + m * 60 * 1000);
      const pv = satellite.propagate(satrec, t);
      if (!pv.position) continue;
      const gmst = satellite.gstime(t);
      const gd = satellite.eciToGeodetic(pv.position, gmst);
      const posEcf = satellite.eciToEcf(pv.position, gmst);

      // Check if any online ground station has line-of-sight right here.
      let visible = false;
      for (const st of onlineStations) {
        const look = satellite.ecfToLookAngles(stationToObserver(st), posEcf);
        if (satellite.radiansToDegrees(look.elevation) >= st.minElevation) {
          visible = true;
          break;
        }
      }

      points.push({
        lat: satellite.degreesLat(gd.latitude),
        lon: satellite.degreesLong(gd.longitude),
        altKm: gd.height,
        visible,
      });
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

/**
 * Full real-time telemetry for a single satellite directly from its TLE.
 */
export function getSatelliteTelemetry(sat, date = new Date()) {
  const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
  if (!satrec || satrec.error) return null;

  const pv = satellite.propagate(satrec, date);
  if (!pv.position || !pv.velocity) return null;

  const gmst = satellite.gstime(date);
  const gd = satellite.eciToGeodetic(pv.position, gmst);
  const speedKmS = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
  const inclinationDeg = satellite.radiansToDegrees(satrec.inclo);
  const periodMin = satrec.no > 0 ? (2 * Math.PI) / satrec.no : null;
  const revsPerDay = periodMin ? 1440 / periodMin : null;

  return {
    name: sat.name,
    priority: sat.priority,
    contactsNeeded: sat.contactsNeeded,
    catalogNumber: satrec.satnum,
    lat: Number(satellite.degreesLat(gd.latitude).toFixed(2)),
    lon: Number(satellite.degreesLong(gd.longitude).toFixed(2)),
    altKm: Number(gd.height.toFixed(1)),
    speedKmS: Number(speedKmS.toFixed(2)),
    inclinationDeg: Number(inclinationDeg.toFixed(2)),
    periodMin: periodMin ? Number(periodMin.toFixed(1)) : null,
    revsPerDay: revsPerDay ? Number(revsPerDay.toFixed(2)) : null,
    eccentricity: Number(satrec.ecco.toFixed(5)),
    tleLine1: sat.tleLine1,
    tleLine2: sat.tleLine2,
  };
}

/**
 * Sample a sky-radar arc (azimuth, elevation points) for a pass window so the
 * Station Radar can draw the satellite smoothly crossing overhead.
 */
export function computePassSkyArc(sat, station, startMs, endMs, steps = 28) {
  const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
  if (!satrec || satrec.error) return [];

  const arc = [];
  for (let i = 0; i <= steps; i++) {
    const t = new Date(startMs + ((endMs - startMs) * i) / steps);
    const look = getLookAngles(satrec, station, t);
    if (look && look.elevationDeg >= -2) {
      arc.push({ ...look, timeMs: t.getTime() });
    }
  }
  return arc;
}

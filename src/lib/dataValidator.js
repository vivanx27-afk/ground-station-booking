/**
 * Validates and normalizes satellite and ground station JSON data.
 *
 * Accepts either:
 *   - A plain JSON array: [ { ... }, { ... } ]
 *   - A wrapper object:   { isSample: true, label: "...", satellites: [ ... ] }
 *                         { isSample: true, label: "...", stations: [ ... ] }
 *
 * This keeps sample data clearly labeled while also letting users upload
 * simple JSON arrays following the hackathon format.
 */

import * as satellite from 'satellite.js';

/**
 * Helper: pick the first defined property from a list of possible key names.
 * Example: pick(obj, ['tleLine1', 'tle1', 'line1'])
 */
function pick(obj, keys) {
  for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null) {
      return obj[key];
    }
  }
  return undefined;
}

/**
 * Parse and validate a satellites JSON payload.
 * Returns { items, isSample, label, errors }.
 */
export function parseSatellitesJson(rawData) {
  const errors = [];

  const isArray = Array.isArray(rawData);
  const rawList = isArray
    ? rawData
    : rawData && Array.isArray(rawData.satellites)
      ? rawData.satellites
      : null;

  if (!rawList) {
    return {
      items: [],
      isSample: false,
      label: '',
      errors: [
        'Satellites JSON must be an array or an object with a "satellites" array.',
      ],
    };
  }

  const items = [];
  const seenNames = new Set();

  rawList.forEach((entry, index) => {
    const row = index + 1;
    const name = String(pick(entry, ['name']) ?? '').trim();
    const tleLine1 = String(
      pick(entry, ['tleLine1', 'tle1', 'tle_line_1', 'line1']) ?? ''
    ).trim();
    const tleLine2 = String(
      pick(entry, ['tleLine2', 'tle2', 'tle_line_2', 'line2']) ?? ''
    ).trim();
    const priority = Number(pick(entry, ['priority']));
    const contactsNeeded = Number(
      pick(entry, ['contactsNeeded', 'contacts_needed', 'contacts'])
    );

    if (!name) {
      errors.push(`Satellite #${row}: missing "name".`);
      return;
    }
    if (seenNames.has(name)) {
      errors.push(`Satellite #${row} (${name}): duplicate name.`);
      return;
    }
    if (!tleLine1.startsWith('1 ') || tleLine1.length < 69) {
      errors.push(
        `Satellite #${row} (${name}): TLE line 1 must start with "1 " and be 69 characters.`
      );
      return;
    }
    if (!tleLine2.startsWith('2 ') || tleLine2.length < 69) {
      errors.push(
        `Satellite #${row} (${name}): TLE line 2 must start with "2 " and be 69 characters.`
      );
      return;
    }

    // Quick sanity check with satellite.js to catch malformed TLE numbers.
    const satrec = satellite.twoline2satrec(tleLine1, tleLine2);
    if (!satrec || satrec.error) {
      errors.push(
        `Satellite #${row} (${name}): satellite.js could not parse the TLE (error code ${satrec?.error ?? 'unknown'}).`
      );
      return;
    }

    if (!Number.isInteger(priority) || priority < 1 || priority > 3) {
      errors.push(
        `Satellite #${row} (${name}): priority must be a whole number from 1 to 3.`
      );
      return;
    }
    if (!Number.isInteger(contactsNeeded) || contactsNeeded < 1) {
      errors.push(
        `Satellite #${row} (${name}): contactsNeeded must be a whole number >= 1.`
      );
      return;
    }

    seenNames.add(name);
    items.push({ name, tleLine1, tleLine2, priority, contactsNeeded });
  });

  return {
    items,
    isSample: !isArray && Boolean(rawData.isSample),
    label: !isArray && rawData.label ? String(rawData.label) : '',
    errors,
  };
}

/**
 * Parse and validate a stations JSON payload.
 * Returns { items, isSample, label, errors }.
 */
export function parseStationsJson(rawData) {
  const errors = [];

  const isArray = Array.isArray(rawData);
  const rawList = isArray
    ? rawData
    : rawData && Array.isArray(rawData.stations)
      ? rawData.stations
      : null;

  if (!rawList) {
    return {
      items: [],
      isSample: false,
      label: '',
      errors: [
        'Stations JSON must be an array or an object with a "stations" array.',
      ],
    };
  }

  const items = [];
  const seenNames = new Set();

  rawList.forEach((entry, index) => {
    const row = index + 1;
    const name = String(pick(entry, ['name']) ?? '').trim();
    const lat = Number(pick(entry, ['lat', 'latitude']));
    const lon = Number(pick(entry, ['lon', 'lng', 'longitude']));
    const minElevation = Number(
      pick(entry, [
        'minElevation',
        'minimumElevation',
        'min_elevation',
        'minimum_elevation',
      ])
    );
    const pricePerMin = Number(
      pick(entry, [
        'pricePerMin',
        'pricePerMinute',
        'price_per_min',
        'price_per_minute',
      ])
    );
    const onlineRaw = pick(entry, ['online', 'isOnline', 'is_online', 'status']);
    const weatherRisk = Number(
      pick(entry, ['weatherRisk', 'weather_risk', 'weather'])
    );

    if (!name) {
      errors.push(`Station #${row}: missing "name".`);
      return;
    }
    if (seenNames.has(name)) {
      errors.push(`Station #${row} (${name}): duplicate name.`);
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      errors.push(`Station #${row} (${name}): latitude must be -90 to 90.`);
      return;
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      errors.push(`Station #${row} (${name}): longitude must be -180 to 180.`);
      return;
    }
    if (!Number.isFinite(minElevation) || minElevation < 0 || minElevation > 90) {
      errors.push(
        `Station #${row} (${name}): minElevation must be 0 to 90 degrees.`
      );
      return;
    }
    if (!Number.isFinite(pricePerMin) || pricePerMin < 0) {
      errors.push(
        `Station #${row} (${name}): pricePerMin must be 0 or greater.`
      );
      return;
    }
    if (!Number.isFinite(weatherRisk) || weatherRisk < 0 || weatherRisk > 100) {
      errors.push(
        `Station #${row} (${name}): weatherRisk must be 0 to 100.`
      );
      return;
    }

    // Accept boolean true/false or string "online"/"offline".
    let online = true;
    if (typeof onlineRaw === 'boolean') {
      online = onlineRaw;
    } else if (typeof onlineRaw === 'string') {
      const normalized = onlineRaw.trim().toLowerCase();
      if (normalized === 'offline' || normalized === 'false') {
        online = false;
      } else if (normalized === 'online' || normalized === 'true') {
        online = true;
      } else {
        errors.push(
          `Station #${row} (${name}): online must be true/false or "online"/"offline".`
        );
        return;
      }
    } else {
      errors.push(`Station #${row} (${name}): missing online/offline status.`);
      return;
    }

    seenNames.add(name);
    items.push({
      name,
      lat,
      lon,
      minElevation,
      pricePerMin,
      online,
      weatherRisk,
    });
  });

  return {
    items,
    isSample: !isArray && Boolean(rawData.isSample),
    label: !isArray && rawData.label ? String(rawData.label) : '',
    errors,
  };
}

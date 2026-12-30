/**
 * Live CelesTrak TLE fetcher (no API key needed, public NORAD GP feed).
 * Falls back gracefully with a clear error message if offline or blocked.
 * Never fabricates live data.
 */

import { parseSatellitesJson } from './dataValidator.js';

// Well-known active LEO satellites with NORAD catalog IDs.
const LIVE_TARGETS = [
  { catnr: 25544, label: 'ISS (ZARYA)', priority: 3, contactsNeeded: 2 },
  { catnr: 40697, label: 'SENTINEL-2A', priority: 3, contactsNeeded: 3 },
  { catnr: 33591, label: 'NOAA 19', priority: 2, contactsNeeded: 3 },
  { catnr: 49260, label: 'LANDSAT 9', priority: 2, contactsNeeded: 2 },
  { catnr: 25338, label: 'NOAA 15', priority: 1, contactsNeeded: 2 },
  { catnr: 20580, label: 'HUBBLE (HST)', priority: 1, contactsNeeded: 2 },
];

/**
 * Fetch a single satellite's 3-line TLE from CelesTrak.
 */
async function fetchOneTle(target) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?CATNR=${target.catnr}&FORMAT=TLE`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${target.label}`);
  }
  const text = (await res.text()).trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 3 || !lines[1].startsWith('1 ') || !lines[2].startsWith('2 ')) {
    throw new Error(`Invalid TLE format returned for ${target.label}`);
  }

  return {
    name: lines[0].slice(0, 18).trim(),
    tleLine1: lines[1],
    tleLine2: lines[2],
    priority: target.priority,
    contactsNeeded: target.contactsNeeded,
  };
}

/**
 * Fetch live satellites from CelesTrak and validate them with dataValidator.js.
 * Returns { items, fetchedAt, failedNames, error }.
 */
export async function fetchLiveSatellites() {
  const results = await Promise.allSettled(LIVE_TARGETS.map(fetchOneTle));
  const rawSats = [];
  const failedNames = [];

  results.forEach((result, idx) => {
    if (result.status === 'fulfilled') {
      rawSats.push(result.value);
    } else {
      failedNames.push(LIVE_TARGETS[idx].label);
    }
  });

  if (rawSats.length === 0) {
    return {
      items: [],
      fetchedAt: null,
      failedNames,
      error:
        'Could not reach CelesTrak right now (offline, rate-limited, or blocked by browser CORS). Keeping current loaded data.',
    };
  }

  const parsed = parseSatellitesJson({
    isSample: false,
    label: `Live CelesTrak GP feed (${new Date().toISOString().slice(11, 16)} UTC)`,
    satellites: rawSats,
  });

  if (parsed.items.length === 0) {
    return {
      items: [],
      fetchedAt: null,
      failedNames,
      error: parsed.errors[0] || 'Fetched TLEs failed validation.',
    };
  }

  return {
    items: parsed.items,
    fetchedAt: new Date().toISOString(),
    label: parsed.label,
    failedNames,
    error: null,
  };
}

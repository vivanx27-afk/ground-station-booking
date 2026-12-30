/**
 * Quick terminal check for Step 1 (Pass Prediction).
 * Run with: npm run test:passes
 *
 * Reads the same JSON files from public/data/ and prints a summary of
 * predicted passes over the next 24 hours so you can verify the math
 * without even opening a browser.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseSatellitesJson, parseStationsJson } from '../src/lib/dataValidator.js';
import { predictPasses } from '../src/lib/passPredictor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'public', 'data');

const satRaw = JSON.parse(await readFile(path.join(dataDir, 'satellites.json'), 'utf8'));
const staRaw = JSON.parse(await readFile(path.join(dataDir, 'stations.json'), 'utf8'));

const satParsed = parseSatellitesJson(satRaw);
const staParsed = parseStationsJson(staRaw);

if (satParsed.errors.length || staParsed.errors.length) {
  console.error('Validation errors:', [...satParsed.errors, ...staParsed.errors]);
  process.exit(1);
}

const startTime = new Date();
const result = predictPasses(satParsed.items, staParsed.items, {
  startTime,
  durationHours: 24,
  stepSeconds: 30,
});

console.log(`Window: ${result.windowStart.toISOString()} -> ${result.windowEnd.toISOString()}`);
console.log(`Loaded: ${satParsed.items.length} satellites, ${staParsed.items.length} stations`);
console.log(`Total predicted passes: ${result.passes.length}`);

if (result.warnings.length > 0) {
  console.log('Warnings:', result.warnings);
}

// Count passes per satellite
const bySat = {};
for (const p of result.passes) {
  bySat[p.satelliteName] = (bySat[p.satelliteName] || 0) + 1;
}
console.log('Passes per satellite:', bySat);

// Count passes per station
const bySta = {};
for (const p of result.passes) {
  bySta[p.stationName] = (bySta[p.stationName] || 0) + 1;
}
console.log('Passes per station:', bySta);

// Count how many passes overlap in time on the same station (shows conflicts for Step 2!)
let stationOverlaps = 0;
for (let i = 0; i < result.passes.length; i++) {
  for (let j = i + 1; j < result.passes.length; j++) {
    const a = result.passes[i];
    const b = result.passes[j];
    if (b.startMs >= a.endMs) break;
    if (a.stationName === b.stationName) stationOverlaps++;
  }
}
console.log(`Overlapping pass pairs at the same station: ${stationOverlaps}`);

console.log('\nFirst 10 predicted passes:');
for (const p of result.passes.slice(0, 10)) {
  console.log(
    `  ${p.satelliteName.padEnd(10)} P${p.priority} | ${p.stationName.padEnd(10)} | ` +
      `${p.startTime.slice(11, 19)} -> ${p.endTime.slice(11, 19)} UTC | ` +
      `${p.durationMinutes.toFixed(1).padStart(4)}m | peak ${p.peakElevation.toFixed(1).padStart(4)}°`
  );
}

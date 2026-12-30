import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { parseSatellitesJson, parseStationsJson } from './lib/dataValidator.js';
import { predictPasses } from './lib/passPredictor.js';
import {
  DEFAULT_MAX_WEATHER_RISK,
  compareSchedules,
  diffSchedules,
  runStationStressTest,
  schedulePriority,
} from './lib/scheduler.js';
import { scheduleToCsv, downloadCsv } from './lib/csvExport.js';
import { fetchLiveSatellites } from './lib/celestrak.js';
import { buildMissionBrief, downloadJsonFile } from './lib/missionBrief.js';

import GlobeCanvas from './components/GlobeCanvas.jsx';
import SatelliteInfoPanel from './components/SatelliteInfoPanel.jsx';
import StationRadar from './components/StationRadar.jsx';
import ReplayBar from './components/ReplayBar.jsx';
import BeforeAfterWipe from './components/BeforeAfterWipe.jsx';
import OpsInsightsPanel from './components/OpsInsightsPanel.jsx';
import AlgorithmCard from './components/AlgorithmCard.jsx';
import PassTimeline from './components/PassTimeline.jsx';
import ControlsPanel from './components/ControlsPanel.jsx';
import ComparisonCard from './components/ComparisonCard.jsx';
import DecisionsTable from './components/DecisionsTable.jsx';
import UtilizationPanel from './components/UtilizationPanel.jsx';
import DiffBanner from './components/DiffBanner.jsx';
import LandingPage from './components/LandingPage.jsx';

// Lazy-load Three.js 3D Earth after initial dashboard UI renders (faster on phones).
const RealEarth3D = lazy(() => import('./components/RealEarth3D.jsx'));

const WINDOW_HOURS = 24;
const REPLAY_DURATION_MS = 20000; // 24 hours plays back in 20 seconds

/**
 * Ground Station Booking — OrbitX Hackathon (PS-7)
 *
 * Deterministic greedy round-robin scheduler (fast & explainable — NOT a
 * global ILP solver) with live failure simulation, What-If mode, station
 * stress test, wait-time meter, operator lock overrides, 24h replay,
 * before/after timeline wipe, day/night 3D Earth, and station sky radar.
 */
export default function App() {
  const [view, setView] = useState(() =>
    window.location.hash === '#dashboard' ? 'dashboard' : 'home'
  );
  const [satellites, setSatellites] = useState([]);
  const [stations, setStations] = useState([]);
  const [satMeta, setSatMeta] = useState({ isSample: false, label: '' });
  const [staMeta, setStaMeta] = useState({ isSample: false, label: '' });

  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState([]);
  const [windowStart, setWindowStart] = useState(() => new Date());

  // Scheduling policy state
  const [maxWeatherRisk, setMaxWeatherRisk] = useState(DEFAULT_MAX_WEATHER_RISK);
  const [costWeight, setCostWeight] = useState(25);
  const [lockedPassIds, setLockedPassIds] = useState([]);

  // UI view state
  const [strategy, setStrategy] = useState('priority');
  const [filterMode, setFilterMode] = useState('BOOKED');
  const [selectedPassId, setSelectedPassId] = useState(null);
  const [selectedSatelliteName, setSelectedSatelliteName] = useState(null);
  const [selectedStationName, setSelectedStationName] = useState(null);

  // 24-hour Schedule Replay state
  const [playing, setPlaying] = useState(false);
  const [replayOffsetMs, setReplayOffsetMs] = useState(0);

  // Live "what changed" banner, outage ripple & link draw-in state
  const [lastEvent, setLastEvent] = useState(null);
  const [lastDiff, setLastDiff] = useState(null);
  const [outageRippleEvent, setOutageRippleEvent] = useState(null);
  const [rebookedHighlightIds, setRebookedHighlightIds] = useState([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [briefCopied, setBriefCopied] = useState(false);
  const [dataSourceKind, setDataSourceKind] = useState('sample'); // 'sample' | 'live' | 'custom'
  const previousPriorityRef = useRef(null);

  const windowStartMs = windowStart.getTime();
  const activeTimeMs = windowStartMs + replayOffsetMs;

  // Load default sample JSON files from /public/data/.
  async function loadDefaultData() {
    setLoading(true);
    setErrors([]);
    setLastEvent(null);
    setLastDiff(null);
    setSelectedPassId(null);
    setSelectedSatelliteName(null);
    setSelectedStationName(null);
    setLockedPassIds([]);
    setMaxWeatherRisk(DEFAULT_MAX_WEATHER_RISK);
    setCostWeight(25);
    setPlaying(false);
    setReplayOffsetMs(0);
    setRebookedHighlightIds([]);
    previousPriorityRef.current = null;

    try {
      const [satRes, staRes] = await Promise.all([
        fetch('/data/satellites.json'),
        fetch('/data/stations.json'),
      ]);

      if (!satRes.ok) throw new Error('Could not load /data/satellites.json');
      if (!staRes.ok) throw new Error('Could not load /data/stations.json');

      const [satRaw, staRaw] = await Promise.all([satRes.json(), staRes.json()]);
      const satParsed = parseSatellitesJson(satRaw);
      const staParsed = parseStationsJson(staRaw);

      const allErrors = [...satParsed.errors, ...staParsed.errors];
      if (allErrors.length > 0) setErrors(allErrors);

      setSatellites(satParsed.items);
      setStations(staParsed.items);
      setSatMeta({ isSample: satParsed.isSample, label: satParsed.label });
      setStaMeta({ isSample: staParsed.isSample, label: staParsed.label });
      setDataSourceKind(satParsed.isSample || staParsed.isSample ? 'sample' : 'custom');
      setWindowStart(new Date());
    } catch (err) {
      setErrors([err.message || 'Failed to load default JSON files.']);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDefaultData();
  }, []);

  // Sync view with URL hash so Back / Forward works smoothly.
  useEffect(() => {
    function onHashChange() {
      setView(window.location.hash === '#dashboard' ? 'dashboard' : 'home');
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // 24-hour Schedule Replay loop (24h compressed into 20 seconds).
  useEffect(() => {
    if (!playing) return;
    let rafId;
    let last = performance.now();
    const totalWindowMs = WINDOW_HOURS * 60 * 60 * 1000;
    const speed = totalWindowMs / REPLAY_DURATION_MS;

    function tick(now) {
      const dt = Math.min(now - last, 100);
      last = now;
      setReplayOffsetMs((prev) => {
        const next = prev + dt * speed;
        return next >= totalWindowMs ? 0 : next;
      });
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing]);

  function navigateTo(nextView) {
    setView(nextView);
    window.location.hash = nextView === 'dashboard' ? '#dashboard' : '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Only re-run SGP4 pass prediction when TLEs, station coordinates, minElevation,
  // or windowStart change.
  const orbitKey = useMemo(() => {
    const satKey = satellites.map((s) => `${s.name}:${s.tleLine1}:${s.tleLine2}`).join('|');
    const staKey = stations
      .map((s) => `${s.name}:${s.lat}:${s.lon}:${s.minElevation}`)
      .join('|');
    return `${windowStartMs}|${satKey}|${staKey}`;
  }, [satellites, stations, windowStartMs]);

  const prediction = useMemo(() => {
    if (satellites.length === 0 || stations.length === 0) {
      return { passes: [], warnings: [], windowEnd: null };
    }
    return predictPasses(satellites, stations, {
      startTime: windowStart,
      durationHours: WINDOW_HOURS,
      stepSeconds: 30,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orbitKey]);

  const schedulerOptions = useMemo(
    () => ({
      satellites,
      stations,
      windowHours: WINDOW_HOURS,
      windowStartMs,
      maxWeatherRisk,
      costWeight,
      lockedPassIds,
    }),
    [satellites, stations, windowStartMs, maxWeatherRisk, costWeight, lockedPassIds]
  );

  // Run both Priority (greedy round-robin) and FCFS schedules.
  const comparison = useMemo(() => {
    return compareSchedules(prediction.passes, schedulerOptions);
  }, [prediction.passes, schedulerOptions]);

  useEffect(() => {
    previousPriorityRef.current = comparison.priority;
  }, [comparison.priority]);

  // Helper: compare previous Priority schedule with rebuilt one and record diff + change story.
  function recordScheduleChange(eventLabel, overrideOpts = {}) {
    const prev = previousPriorityRef.current;
    if (!prev) return;
    const next = schedulePriority(prediction.passes, {
      ...schedulerOptions,
      ...overrideOpts,
    });
    const diff = diffSchedules(prev, next, eventLabel);
    setLastEvent(eventLabel);
    setLastDiff(diff);
    setRebookedHighlightIds(diff.added.map((a) => a.id));
  }

  function handleToggleStation(stationName) {
    const target = stations.find((s) => s.name === stationName);
    if (!target) return;
    const nextOnline = !target.online;
    const nextStations = stations.map((s) =>
      s.name === stationName ? { ...s, online: nextOnline } : s
    );
    recordScheduleChange(
      `${stationName} turned ${nextOnline ? 'ONLINE' : 'OFFLINE'}`,
      { stations: nextStations }
    );
    if (!nextOnline) {
      setOutageRippleEvent({ stationName, id: Date.now() });
    }
    setStations(nextStations);
  }

  function handleChangeWeather(stationName, weatherRisk) {
    const nextStations = stations.map((s) =>
      s.name === stationName ? { ...s, weatherRisk } : s
    );
    recordScheduleChange(
      `${stationName} weather set to ${weatherRisk}%`,
      { stations: nextStations }
    );
    setStations(nextStations);
  }

  function handleChangeMaxWeatherRisk(value) {
    recordScheduleChange(`Weather cutoff set to ${value}%`, { maxWeatherRisk: value });
    setMaxWeatherRisk(value);
  }

  function handleChangeCostWeight(value) {
    recordScheduleChange(
      `Balance set to ${value < 35 ? 'Coverage' : value > 65 ? 'Lower Cost' : 'Balanced'} (${value}%)`,
      { costWeight: value }
    );
    setCostWeight(value);
  }

  function handleToggleLock(passId) {
    const exists = lockedPassIds.includes(passId);
    const nextLocked = exists
      ? lockedPassIds.filter((id) => id !== passId)
      : [...lockedPassIds, passId];
    recordScheduleChange(
      exists ? 'Unlocked operator override' : 'Locked booking override',
      { lockedPassIds: nextLocked }
    );
    setLockedPassIds(nextLocked);
  }

  function handleClearLocks() {
    recordScheduleChange('Cleared all operator locks', { lockedPassIds: [] });
    setLockedPassIds([]);
  }

  function handleAddUrgentRequest(satelliteName) {
    const nextSatellites = satellites.map((s) =>
      s.name === satelliteName
        ? { ...s, priority: 3, contactsNeeded: s.contactsNeeded + 1 }
        : s
    );
    recordScheduleChange(
      `Urgent request: ${satelliteName} → P3 (+1 contact)`,
      { satellites: nextSatellites }
    );
    setSatellites(nextSatellites);
  }

  // One-click Live CelesTrak TLE fetcher (safe error fallback, never fakes data).
  async function handleLoadLiveSatellites() {
    setLiveLoading(true);
    setErrors([]);
    try {
      const result = await fetchLiveSatellites();
      if (result.error) {
        setErrors([result.error]);
        return;
      }
      setSatellites(result.items);
      setSatMeta({ isSample: false, label: result.label });
      setDataSourceKind('live');
      setWindowStart(new Date());
      setReplayOffsetMs(0);
      setSelectedSatelliteName(null);
      setSelectedPassId(null);
      setLockedPassIds([]);
      setLastEvent(
        `Loaded ${result.items.length} live satellites from CelesTrak${result.failedNames.length ? ` (${result.failedNames.length} skipped)` : ''}`
      );
      setLastDiff(null);
    } finally {
      setLiveLoading(false);
    }
  }

  // One-click Demo Scenario Presets for effortless live hackathon demos.
  function handleApplyPreset(preset) {
    if (preset === 'normal') {
      const restored = stations.map((s) => ({
        ...s,
        online: true,
        weatherRisk:
          s.name === 'Santiago'
            ? 15
            : s.name === 'Bengaluru'
              ? 20
              : s.name === 'Svalbard'
                ? 35
                : s.name === 'Fairbanks'
                  ? 50
                  : Math.min(40, s.weatherRisk),
      }));
      recordScheduleChange('Preset: Normal Ops', {
        stations: restored,
        maxWeatherRisk: DEFAULT_MAX_WEATHER_RISK,
      });
      setMaxWeatherRisk(DEFAULT_MAX_WEATHER_RISK);
      setStations(restored);
      return;
    }

    if (preset === 'storm') {
      const stormNames = new Set(['Svalbard', 'Fairbanks']);
      const stormy = stations.map((s, idx) =>
        stormNames.has(s.name) || (stations.every((x) => !stormNames.has(x.name)) && idx === 0)
          ? { ...s, online: true, weatherRisk: s.name === 'Fairbanks' ? 95 : 90 }
          : s
      );
      recordScheduleChange('Preset: Arctic Storm (weather cutoff >80%)', {
        stations: stormy,
      });
      setStations(stormy);
      return;
    }

    if (preset === 'outage') {
      const target =
        stations.find((s) => s.name === 'Santiago') ||
        stations.find((s) => s.online) ||
        stations[0];
      if (!target) return;
      const nextStations = stations.map((s) =>
        s.name === target.name ? { ...s, online: false } : s
      );
      recordScheduleChange(`Preset: ${target.name} Station Outage`, {
        stations: nextStations,
      });
      setOutageRippleEvent({ stationName: target.name, id: Date.now() });
      setStations(nextStations);
    }
  }

  function handleDownloadSampleJson(type) {
    if (type === 'satellites') {
      downloadJsonFile(
        { isSample: dataSourceKind === 'sample', label: satMeta.label, satellites },
        'satellites.json'
      );
    } else {
      downloadJsonFile(
        { isSample: dataSourceKind === 'sample', label: staMeta.label, stations },
        'stations.json'
      );
    }
  }

  async function handleCopyBrief() {
    const stressTop =
      runStationStressTest(prediction.passes, comparison.priority, schedulerOptions)[0] ||
      null;
    const text = buildMissionBrief({
      schedule: activeSchedule,
      comparison,
      stressTop,
      lastDiff,
      sourceLabel:
        dataSourceKind === 'live'
          ? satMeta.label
          : usingSampleData
            ? 'Sample JSON (illustrative)'
            : 'Custom Uploaded JSON',
      predictedPassCount: prediction.passes.length,
    });
    try {
      await navigator.clipboard.writeText(text);
      setBriefCopied(true);
      window.setTimeout(() => setBriefCopied(false), 2200);
    } catch {
      setErrors(['Could not access clipboard — check browser permissions.']);
    }
  }

  async function handleFileUpload(event, type) {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const rawJson = JSON.parse(text);

      if (type === 'satellites') {
        const parsed = parseSatellitesJson(rawJson);
        if (parsed.errors.length > 0) {
          setErrors(parsed.errors);
          return;
        }
        setErrors([]);
        setSatellites(parsed.items);
        setSatMeta({
          isSample: parsed.isSample,
          label: parsed.label || `Uploaded: ${file.name}`,
        });
        setDataSourceKind(parsed.isSample ? 'sample' : 'custom');
        setLastEvent(`Loaded satellites from ${file.name}`);
        setLastDiff(null);
      } else {
        const parsed = parseStationsJson(rawJson);
        if (parsed.errors.length > 0) {
          setErrors(parsed.errors);
          return;
        }
        setErrors([]);
        setStations(parsed.items);
        setStaMeta({
          isSample: parsed.isSample,
          label: parsed.label || `Uploaded: ${file.name}`,
        });
        setLastEvent(`Loaded stations from ${file.name}`);
        setLastDiff(null);
      }
      setSelectedPassId(null);
      setSelectedSatelliteName(null);
      setSelectedStationName(null);
      setLockedPassIds([]);
    } catch (err) {
      setErrors([`Could not read ${file.name}: ${err.message}`]);
    } finally {
      event.target.value = '';
    }
  }

  const activeSchedule =
    strategy === 'fcfs' ? comparison.fcfs : comparison.priority;
  const usingSampleData = satMeta.isSample || staMeta.isSample;
  const activeLinksCount = activeSchedule.booked.filter(
    (b) => activeTimeMs >= b.startMs && activeTimeMs <= b.endMs
  ).length;

  function handleExportCsv(includeRejected) {
    const csv = scheduleToCsv(activeSchedule, includeRejected);
    const label = includeRejected ? 'decisions' : 'booked';
    downloadCsv(csv, `ground-station-${activeSchedule.strategy}-${label}.csv`);
  }

  if (view === 'home') {
    return (
      <LandingPage
        satellites={satellites}
        stations={stations}
        predictedPassCount={prediction.passes.length}
        comparison={comparison}
        windowStart={windowStart}
        usingSampleData={usingSampleData}
        onOpenDashboard={() => navigateTo('dashboard')}
      />
    );
  }

  return (
    <motion.div
      className="app-shell"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="dashboard-ambient" aria-hidden="true" />
      <header className="top-bar">
        <div>
          <p className="eyebrow">OrbitX Hackathon · PS-7 · Mission Control</p>
          <h1>Ground Station Booking</h1>
          <p className="subtitle">
            24-hour orbital pass prediction, greedy round-robin scheduling,
            explainable conflicts, What-If failure simulation, and live replay.
          </p>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm icon-btn"
            onClick={() => navigateTo('home')}
          >
            <ArrowLeft size={14} />
            <span>Front Page</span>
          </button>
          <span
            className={`sample-badge ${dataSourceKind === 'live' ? 'sample-badge--live' : usingSampleData ? '' : 'sample-badge--custom'}`}
            title={[satMeta.label, staMeta.label].filter(Boolean).join(' | ')}
          >
            {dataSourceKind === 'live'
              ? 'Live CelesTrak'
              : usingSampleData
                ? 'Sample Data Active'
                : 'Custom JSON Loaded'}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm icon-btn"
            onClick={() => {
              setWindowStart(new Date());
              setReplayOffsetMs(0);
              setLastEvent('24-hour window updated to current time');
              setLastDiff(null);
            }}
          >
            <RefreshCw size={13} />
            <span>Refresh 24h</span>
          </button>
        </div>
      </header>

      {errors.length > 0 && (
        <div className="alert alert--error" role="alert">
          <strong>Data validation issue:</strong>
          <ul>
            {errors.map((msg, i) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {prediction.warnings.length > 0 && (
        <div className="alert alert--warn">
          <strong>Prediction warnings:</strong>
          <ul>
            {prediction.warnings.map((msg, i) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Key metrics strip */}
      <section className="stats-grid" aria-label="Dashboard summary">
        <div className="stat-card">
          <div className="stat-label">Predicted Passes</div>
          <div className="stat-value">{prediction.passes.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">
            Booked ({activeSchedule.strategy === 'priority' ? 'Greedy RR' : 'FCFS'})
          </div>
          <div className="stat-value stat-value--accent">
            {activeSchedule.metrics.bookedCount}
            <span className="stat-denom">/{activeSchedule.metrics.totalContactsRequested}</span>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Urgent (P3) Booked</div>
          <div className="stat-value">
            {activeSchedule.metrics.urgentBooked}
            <span className="stat-denom">/{activeSchedule.metrics.urgentRequested}</span>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Estimated Cost</div>
          <div className="stat-value">${activeSchedule.metrics.totalCost.toFixed(2)}</div>
        </div>
      </section>

      {/* Plain-English Change Story & Diff Banner */}
      <DiffBanner
        lastEvent={lastEvent}
        diff={lastDiff}
        onDismiss={() => {
          setLastEvent(null);
          setLastDiff(null);
        }}
      />

      {loading ? (
        <section className="panel">
          <p className="muted" style={{ margin: 0 }}>
            Loading JSON files and computing orbital passes…
          </p>
        </section>
      ) : (
        <>
          {/* 24-hour Schedule Replay Control */}
          <ReplayBar
            windowStartMs={windowStartMs}
            durationHours={WINDOW_HOURS}
            activeTimeMs={activeTimeMs}
            playing={playing}
            onTogglePlay={() => setPlaying((p) => !p)}
            onScrub={(tMs) => {
              setPlaying(false);
              setReplayOffsetMs(Math.max(0, tMs - windowStartMs));
            }}
            onResetReplay={() => {
              setPlaying(false);
              setReplayOffsetMs(0);
            }}
            activeLinksCount={activeLinksCount}
          />

          {/* Main row: Lazy-loaded 3D Earth + Comparison & Utilization */}
          <div className="dashboard-grid">
            <Suspense
              fallback={
                <GlobeCanvas
                  satellites={satellites}
                  stations={stations}
                  referenceTime={windowStart}
                  mode="dashboard"
                />
              }
            >
              <RealEarth3D
                satellites={satellites}
                stations={stations}
                bookedPasses={activeSchedule.booked}
                referenceTime={windowStart}
                activeTimeMs={activeTimeMs}
                mode="dashboard"
                selectedSatelliteName={selectedSatelliteName}
                selectedStationName={selectedStationName}
                onSelectSatellite={setSelectedSatelliteName}
                onSelectStation={setSelectedStationName}
                outageRippleEvent={outageRippleEvent}
                rebookedHighlightIds={rebookedHighlightIds}
              />
            </Suspense>

            <div className="dashboard-side">
              <ComparisonCard comparison={comparison} />
              <UtilizationPanel schedule={activeSchedule} />
            </div>
          </div>

          {/* Clickable Satellite Telemetry Panel */}
          {selectedSatelliteName && (
            <SatelliteInfoPanel
              satellite={satellites.find((s) => s.name === selectedSatelliteName)}
              schedule={activeSchedule}
              referenceTime={new Date(activeTimeMs)}
              onClose={() => setSelectedSatelliteName(null)}
              onBoostUrgent={handleAddUrgentRequest}
              onInspectDecision={(decision) => setSelectedPassId(decision.pass.id)}
            />
          )}

          {/* Clickable Station Sky Radar */}
          {selectedStationName && (
            <StationRadar
              station={stations.find((s) => s.name === selectedStationName)}
              satellites={satellites}
              schedule={activeSchedule}
              activeTimeMs={activeTimeMs}
              onClose={() => setSelectedStationName(null)}
            />
          )}

          {/* Operations Lab: What-If Mode, Station Stress Test, Wait-Time Meter */}
          <OpsInsightsPanel
            passes={prediction.passes}
            baseSchedule={comparison.priority}
            schedulerOptions={schedulerOptions}
            stations={stations}
            windowStartMs={windowStartMs}
          />

          {/* Interactive Controls (incl. Presets, Live TLEs, Weather Cutoff & Balance slider) */}
          <ControlsPanel
            stations={stations}
            satellites={satellites}
            maxWeatherRisk={maxWeatherRisk}
            costWeight={costWeight}
            lockedCount={lockedPassIds.length}
            liveLoading={liveLoading}
            onLoadLiveSatellites={handleLoadLiveSatellites}
            onApplyPreset={handleApplyPreset}
            onDownloadSampleJson={handleDownloadSampleJson}
            onCopyBrief={handleCopyBrief}
            briefCopied={briefCopied}
            onChangeMaxWeatherRisk={handleChangeMaxWeatherRisk}
            onChangeCostWeight={handleChangeCostWeight}
            onClearLocks={handleClearLocks}
            onToggleStation={handleToggleStation}
            onChangeWeather={handleChangeWeather}
            onAddUrgentRequest={handleAddUrgentRequest}
            onUploadFile={handleFileUpload}
            onExportCsv={handleExportCsv}
            onReset={loadDefaultData}
          />

          {/* Before / After Timeline Wipe (appears after any failure/change) */}
          {lastDiff?.beforeSchedule && lastDiff?.afterSchedule && lastDiff.hasChanges && (
            <BeforeAfterWipe
              stations={stations}
              beforeSchedule={lastDiff.beforeSchedule}
              afterSchedule={lastDiff.afterSchedule}
              windowStartMs={windowStartMs}
              durationHours={WINDOW_HOURS}
            />
          )}

          {/* 24h Gantt-style Pass Timeline with synced Replay Playhead */}
          <PassTimeline
            stations={stations}
            schedule={activeSchedule}
            windowStart={windowStart}
            activeTimeMs={activeTimeMs}
            durationHours={WINDOW_HOURS}
            onSelectDecision={(decision) => setSelectedPassId(decision.pass.id)}
          />

          {/* Booking Decisions, Explanations & Manual Lock Overrides */}
          <DecisionsTable
            schedule={activeSchedule}
            filterMode={filterMode}
            onChangeFilterMode={setFilterMode}
            selectedPassId={selectedPassId}
            onClearSelection={() => setSelectedPassId(null)}
            strategy={strategy}
            onChangeStrategy={setStrategy}
            lockedPassIds={lockedPassIds}
            onToggleLock={handleToggleLock}
          />

          {/* 30-second transparent algorithm explainer for judge Q&A */}
          <AlgorithmCard
            maxWeatherRisk={maxWeatherRisk}
            costWeight={costWeight}
          />
        </>
      )}
    </motion.div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { parseSatellitesJson, parseStationsJson } from './lib/dataValidator.js';
import { predictPasses } from './lib/passPredictor.js';
import {
  compareSchedules,
  diffSchedules,
  schedulePriority,
} from './lib/scheduler.js';
import { scheduleToCsv, downloadCsv } from './lib/csvExport.js';

import RealEarth3D from './components/RealEarth3D.jsx';
import SatelliteInfoPanel from './components/SatelliteInfoPanel.jsx';
import PassTimeline from './components/PassTimeline.jsx';
import ControlsPanel from './components/ControlsPanel.jsx';
import ComparisonCard from './components/ComparisonCard.jsx';
import DecisionsTable from './components/DecisionsTable.jsx';
import UtilizationPanel from './components/UtilizationPanel.jsx';
import DiffBanner from './components/DiffBanner.jsx';
import LandingPage from './components/LandingPage.jsx';

/**
 * Ground Station Booking — Step 4: Full Prototype (Front Page + Dashboard)
 *
 * Loads satellite TLEs & ground stations from JSON files (never hard-coded),
 * predicts 24-hour passes with satellite.js, schedules them with both Priority
 * and First-Come-First-Served strategies, explains every decision, and rebuilds
 * live with a clear diff whenever a station goes offline, weather changes, or
 * an urgent request is added.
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

  // UI view state
  const [strategy, setStrategy] = useState('priority');
  const [filterMode, setFilterMode] = useState('BOOKED');
  const [selectedPassId, setSelectedPassId] = useState(null);
  const [selectedSatelliteName, setSelectedSatelliteName] = useState(null);

  // Live "what changed" banner state
  const [lastEvent, setLastEvent] = useState(null);
  const [lastDiff, setLastDiff] = useState(null);
  const previousPriorityRef = useRef(null);

  // Load default sample JSON files from /public/data/.
  async function loadDefaultData() {
    setLoading(true);
    setErrors([]);
    setLastEvent(null);
    setLastDiff(null);
    setSelectedPassId(null);
    setSelectedSatelliteName(null);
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

  // Keep view synced with browser hash so Back / Forward works naturally.
  useEffect(() => {
    function onHashChange() {
      setView(window.location.hash === '#dashboard' ? 'dashboard' : 'home');
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function navigateTo(nextView) {
    setView(nextView);
    window.location.hash = nextView === 'dashboard' ? '#dashboard' : '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Only re-run SGP4 orbital math when TLEs, station locations, minElevation,
  // or windowStart change. Toggling online/offline or dragging weather sliders
  // skips SGP4 so the dashboard stays instant and smooth!
  const orbitKey = useMemo(() => {
    const satKey = satellites.map((s) => `${s.name}:${s.tleLine1}:${s.tleLine2}`).join('|');
    const staKey = stations
      .map((s) => `${s.name}:${s.lat}:${s.lon}:${s.minElevation}`)
      .join('|');
    return `${windowStart.getTime()}|${satKey}|${staKey}`;
  }, [satellites, stations, windowStart]);

  const prediction = useMemo(() => {
    if (satellites.length === 0 || stations.length === 0) {
      return { passes: [], warnings: [], windowEnd: null };
    }
    return predictPasses(satellites, stations, {
      startTime: windowStart,
      durationHours: 24,
      stepSeconds: 30,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orbitKey]);

  // Run both Priority and FCFS schedules on every station/satellite update.
  const comparison = useMemo(() => {
    return compareSchedules(prediction.passes, {
      satellites,
      stations,
      windowHours: 24,
    });
  }, [prediction.passes, satellites, stations]);

  // Keep a ref to the latest Priority schedule so actions can compute a diff.
  useEffect(() => {
    previousPriorityRef.current = comparison.priority;
  }, [comparison.priority]);

  // Helper to rebuild against the current schedule and show what changed.
  function recordScheduleChange(eventLabel, nextSatellites, nextStations) {
    const prev = previousPriorityRef.current;
    if (!prev) return;
    const next = schedulePriority(prediction.passes, {
      satellites: nextSatellites,
      stations: nextStations,
      windowHours: 24,
    });
    setLastEvent(eventLabel);
    setLastDiff(diffSchedules(prev, next));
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
      satellites,
      nextStations
    );
    setStations(nextStations);
  }

  function handleChangeWeather(stationName, weatherRisk) {
    const nextStations = stations.map((s) =>
      s.name === stationName ? { ...s, weatherRisk } : s
    );
    recordScheduleChange(
      `${stationName} weather risk set to ${weatherRisk}%`,
      satellites,
      nextStations
    );
    setStations(nextStations);
  }

  function handleAddUrgentRequest(satelliteName) {
    const nextSatellites = satellites.map((s) =>
      s.name === satelliteName
        ? { ...s, priority: 3, contactsNeeded: s.contactsNeeded + 1 }
        : s
    );
    recordScheduleChange(
      `Urgent request added: ${satelliteName} → P3 (+1 contact)`,
      nextSatellites,
      stations
    );
    setSatellites(nextSatellites);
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
    } catch (err) {
      setErrors([`Could not read ${file.name}: ${err.message}`]);
    } finally {
      event.target.value = '';
    }
  }

  const activeSchedule =
    strategy === 'fcfs' ? comparison.fcfs : comparison.priority;
  const usingSampleData = satMeta.isSample || staMeta.isSample;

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
            24-hour orbital pass prediction, fair priority scheduling, conflict
            explanations, and live outage rebooking.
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
            className={`sample-badge ${usingSampleData ? '' : 'sample-badge--custom'}`}
            title={[satMeta.label, staMeta.label].filter(Boolean).join(' | ')}
          >
            {usingSampleData ? 'Sample Data Active' : 'Custom JSON Loaded'}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm icon-btn"
            onClick={() => {
              setWindowStart(new Date());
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

      {/* Key metrics strip (every value strictly computed from loaded data) */}
      <section className="stats-grid" aria-label="Dashboard summary">
        <div className="stat-card">
          <div className="stat-label">Predicted Passes</div>
          <div className="stat-value">{prediction.passes.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Booked ({activeSchedule.strategy === 'priority' ? 'Priority' : 'FCFS'})</div>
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

      {/* What-changed diff banner after outages, weather changes, or urgent requests */}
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
          {/* Main row: Real 3D Globe + Comparison & Utilization */}
          <div className="dashboard-grid">
            <RealEarth3D
              satellites={satellites}
              stations={stations}
              referenceTime={windowStart}
              mode="dashboard"
              selectedSatelliteName={selectedSatelliteName}
              onSelectSatellite={setSelectedSatelliteName}
            />

            <div className="dashboard-side">
              <ComparisonCard comparison={comparison} />
              <UtilizationPanel schedule={activeSchedule} />
            </div>
          </div>

          {/* Click-to-inspect Satellite Telemetry & Booking Panel */}
          {selectedSatelliteName && (
            <SatelliteInfoPanel
              satellite={satellites.find((s) => s.name === selectedSatelliteName)}
              schedule={activeSchedule}
              referenceTime={windowStart}
              onClose={() => setSelectedSatelliteName(null)}
              onBoostUrgent={handleAddUrgentRequest}
              onInspectDecision={(decision) => setSelectedPassId(decision.pass.id)}
            />
          )}

          {/* Interactive Controls */}
          <ControlsPanel
            stations={stations}
            satellites={satellites}
            onToggleStation={handleToggleStation}
            onChangeWeather={handleChangeWeather}
            onAddUrgentRequest={handleAddUrgentRequest}
            onUploadFile={handleFileUpload}
            onExportCsv={handleExportCsv}
            onReset={loadDefaultData}
          />

          {/* 24h Gantt-style Pass Timeline */}
          <PassTimeline
            stations={stations}
            schedule={activeSchedule}
            windowStart={windowStart}
            durationHours={24}
            onSelectDecision={(decision) => setSelectedPassId(decision.pass.id)}
          />

          {/* Booking Decisions & Explanations */}
          <DecisionsTable
            schedule={activeSchedule}
            filterMode={filterMode}
            onChangeFilterMode={setFilterMode}
            selectedPassId={selectedPassId}
            onClearSelection={() => setSelectedPassId(null)}
            strategy={strategy}
            onChangeStrategy={setStrategy}
          />
        </>
      )}
    </motion.div>
  );
}

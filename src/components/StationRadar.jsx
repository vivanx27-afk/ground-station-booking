import { useEffect, useMemo, useRef, useState } from 'react';
import { X, Radio } from 'lucide-react';
import { computePassSkyArc, getLookAngles } from '../lib/orbitTracks.js';
import * as satellite from 'satellite.js';

function shortUtc(iso) {
  return new Date(iso).toISOString().slice(11, 16) + ' UTC';
}

/**
 * Station Sky Radar (polar azimuth/elevation dome).
 *
 * Shows a ground station's overhead sky:
 *   - Center = 90° straight up (zenith)
 *   - Outer ring = 0° horizon (N / E / S / W)
 *   - Dashed cyan ring = station's minimum elevation cutoff
 *   - Arcs = satellites crossing the sky during the station's passes
 *   - Live rotating radar sweep + satellite dot at the current/replay time
 */
export default function StationRadar({
  station,
  satellites,
  schedule,
  activeTimeMs,
  onClose,
}) {
  const canvasRef = useRef(null);
  const [sweepDeg, setSweepDeg] = useState(0);

  // Smooth radar sweep rotation
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let rafId;
    let last = performance.now();
    function tick(now) {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      setSweepDeg((d) => (d + dt * 55) % 360);
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Gather station passes and compute exact sky arcs with satellite.js.
  const stationPasses = useMemo(() => {
    if (!station) return [];
    return schedule.decisions
      .filter((d) => d.pass.stationName === station.name)
      .sort((a, b) => a.pass.startMs - b.pass.startMs);
  }, [station, schedule]);

  // Prioritize active pass, then next upcoming booked pass, then up to 4 total arcs.
  const featuredArcs = useMemo(() => {
    if (!station) return [];
    const satMap = new Map(satellites.map((s) => [s.name, s]));
    const activeOrNext = stationPasses.filter((d) => d.pass.endMs >= activeTimeMs);
    const chosen = (activeOrNext.length > 0 ? activeOrNext : stationPasses).slice(0, 4);

    return chosen
      .map((d) => {
        const sat = satMap.get(d.pass.satelliteName);
        if (!sat) return null;
        return {
          decision: d,
          arc: computePassSkyArc(sat, station, d.pass.startMs, d.pass.endMs, 26),
        };
      })
      .filter(Boolean);
  }, [station, satellites, stationPasses, activeTimeMs]);

  // Live positions of any satellite currently above the horizon at activeTimeMs.
  const overheadNow = useMemo(() => {
    if (!station) return [];
    const nowDate = new Date(activeTimeMs);
    const list = [];
    for (const sat of satellites) {
      const satrec = satellite.twoline2satrec(sat.tleLine1, sat.tleLine2);
      if (!satrec || satrec.error) continue;
      const look = getLookAngles(satrec, station, nowDate);
      if (look && look.elevationDeg >= 0) {
        list.push({ name: sat.name, priority: sat.priority, ...look });
      }
    }
    return list;
  }, [station, satellites, activeTimeMs]);

  // Draw the polar sky radar on <canvas>.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !station) return;
    const ctx = canvas.getContext('2d');
    const size = 260;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const maxR = size * 0.42;

    const toXY = (azDeg, elDeg) => {
      const r = ((90 - Math.max(0, Math.min(90, elDeg))) / 90) * maxR;
      const rad = ((azDeg - 90) * Math.PI) / 180;
      return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
    };

    ctx.clearRect(0, 0, size, size);

    // Subtle background dome
    const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR);
    bg.addColorStop(0, 'rgba(34, 211, 238, 0.12)');
    bg.addColorStop(1, 'rgba(4, 9, 16, 0.92)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
    ctx.fill();

    // Sweeping radar wedge
    const sweepRad = ((sweepDeg - 90) * Math.PI) / 180;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, maxR, sweepRad - 0.55, sweepRad);
    ctx.closePath();
    ctx.fillStyle = station.online
      ? 'rgba(34, 211, 238, 0.16)'
      : 'rgba(240, 128, 128, 0.12)';
    ctx.fill();
    ctx.restore();

    // Elevation rings: 0° (horizon), 30°, 60°
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    for (const el of [0, 30, 60]) {
      const r = ((90 - el) / 90) * maxR;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crosshairs
    ctx.beginPath();
    ctx.moveTo(cx - maxR, cy);
    ctx.lineTo(cx + maxR, cy);
    ctx.moveTo(cx, cy - maxR);
    ctx.lineTo(cx, cy + maxR);
    ctx.stroke();

    // Station minimum elevation mask (dashed cyan ring)
    const minR = ((90 - station.minElevation) / 90) * maxR;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.beginPath();
    ctx.arc(cx, cy, minR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Compass labels
    ctx.fillStyle = '#8ea0b5';
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, cy - maxR - 6);
    ctx.fillText('S', cx, cy + maxR + 13);
    ctx.fillText('E', cx + maxR + 10, cy + 3);
    ctx.fillText('W', cx - maxR - 11, cy + 3);

    // Draw upcoming pass arcs
    for (const item of featuredArcs) {
      if (item.arc.length < 2) continue;
      const isBooked = item.decision.status === 'booked';
      ctx.beginPath();
      item.arc.forEach((pt, idx) => {
        const { x, y } = toXY(pt.azimuthDeg, pt.elevationDeg);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = isBooked ? '#22d3ee' : 'rgba(148, 163, 184, 0.5)';
      ctx.lineWidth = isBooked ? 2.1 : 1.2;
      ctx.stroke();

      // Mark peak point label
      const mid = item.arc[Math.floor(item.arc.length / 2)];
      if (mid) {
        const p = toXY(mid.azimuthDeg, mid.elevationDeg);
        ctx.fillStyle = isBooked ? '#67e8f9' : '#cbd5e1';
        ctx.font = '600 9px ui-monospace, Menlo, monospace';
        ctx.fillText(item.decision.pass.satelliteName.replace('SAT-', ''), p.x, p.y - 6);
      }
    }

    // Draw satellites currently above horizon
    for (const sat of overheadNow) {
      const p = toXY(sat.azimuthDeg, sat.elevationDeg);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = sat.priority === 3 ? '#22d3ee' : '#f1f5f9';
      ctx.fill();
      ctx.strokeStyle = '#040910';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }, [station, featuredArcs, overheadNow, sweepDeg]);

  if (!station) return null;

  return (
    <div className="sat-inspector radar-panel" role="region" aria-label={`${station.name} sky radar`}>
      <div className="sat-inspector-head">
        <div className="sat-inspector-title">
          <span className="sat-inspector-icon">
            <Radio size={16} />
          </span>
          <div>
            <div className="sat-inspector-name-row">
              <strong>{station.name} Sky Radar</strong>
              <span className={`pill ${station.online ? 'pill--accent' : 'pill--offline'}`}>
                {station.online ? 'Online' : 'Offline'}
              </span>
              <span className="muted mono" style={{ fontSize: '11px' }}>
                {station.lat.toFixed(2)}°, {station.lon.toFixed(2)}°
              </span>
            </div>
            <div className="muted" style={{ fontSize: '12px' }}>
              Min elev {station.minElevation}° (dashed ring) · Weather {station.weatherRisk}% · ${station.pricePerMin}/min · {overheadNow.length} satellite{overheadNow.length === 1 ? '' : 's'} overhead now
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn--ghost btn--sm icon-btn"
          onClick={onClose}
          aria-label="Close station radar"
        >
          <X size={14} />
        </button>
      </div>

      <div className="radar-layout">
        <canvas
          ref={canvasRef}
          className="radar-canvas"
          style={{ width: '260px', height: '260px' }}
          aria-label={`Polar sky radar for ${station.name}`}
        />

        <div className="radar-list">
          <div className="sat-telem-lbl" style={{ marginBottom: '8px' }}>
            Upcoming Crossing Passes
          </div>
          {featuredArcs.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              No upcoming passes in this window.
            </p>
          ) : (
            <ul className="diff-list">
              {featuredArcs.map(({ decision }) => (
                <li key={decision.pass.id} className="radar-pass-row">
                  <span className="mono">
                    {decision.pass.satelliteName} · {shortUtc(decision.pass.startTime)}
                  </span>
                  <span className={`pill ${decision.status === 'booked' ? 'pill--accent' : ''}`}>
                    {decision.status === 'booked' ? 'Booked' : decision.reasonCode.replace('_', ' ')}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {overheadNow.length > 0 && (
            <div style={{ marginTop: '14px' }}>
              <div className="sat-telem-lbl" style={{ marginBottom: '6px' }}>
                In Sky at {shortUtc(new Date(activeTimeMs).toISOString())}
              </div>
              {overheadNow.map((s) => (
                <div key={s.name} className="muted mono" style={{ fontSize: '12px' }}>
                  {s.name}: Az {s.azimuthDeg.toFixed(0)}° · El {s.elevationDeg.toFixed(1)}° · {s.rangeKm.toFixed(0)} km
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

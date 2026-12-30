import { useEffect, useMemo, useRef, useState } from 'react';
import { computeSatelliteTracks } from '../lib/orbitTracks.js';

/**
 * Simplified low-poly continent outlines (lon, lat pairs) for crisp visual
 * context on the 3D-projected orthographic globe. Zero external image files.
 */
const LAND_POLYGONS = [
  // North America
  [[-168, 66], [-150, 70], [-125, 70], [-95, 68], [-80, 62], [-60, 48], [-70, 42], [-80, 25], [-90, 20], [-82, 9], [-92, 14], [-105, 20], [-115, 32], [-125, 42], [-135, 57], [-162, 58]],
  // Greenland
  [[-52, 60], [-42, 66], [-20, 72], [-25, 82], [-58, 81], [-70, 76], [-56, 68]],
  // South America
  [[-80, 9], [-65, 10], [-50, 0], [-35, -8], [-40, -22], [-52, -34], [-66, -54], [-74, -46], [-72, -20], [-81, -4]],
  // Europe
  [[-10, 36], [0, 38], [5, 44], [15, 40], [28, 42], [40, 46], [55, 62], [32, 68], [18, 70], [6, 60], [-5, 50], [-9, 42]],
  // Africa
  [[-17, 15], [-5, 35], [10, 36], [32, 31], [42, 12], [51, 11], [40, -10], [34, -26], [20, -34], [14, -22], [10, 4], [-8, 5]],
  // Asia
  [[28, 42], [42, 46], [60, 65], [95, 73], [140, 72], [170, 66], [160, 54], [142, 50], [130, 38], [122, 30], [110, 20], [102, 4], [95, 16], [80, 8], [72, 20], [60, 25], [45, 29], [36, 36]],
  // India peninsula detail
  [[72, 20], [68, 24], [73, 15], [77, 8], [82, 16], [88, 22], [80, 22]],
  // Australia
  [[114, -22], [130, -12], [142, -12], [153, -28], [146, -38], [130, -32], [115, -34]],
  // UK & Japan tiny islands
  [[-6, 50], [-1, 51], [1, 55], [-4, 58], [-6, 54]],
  [[130, 31], [135, 34], [141, 38], [142, 43], [139, 40], [133, 35]],
];

const DEG_TO_RAD = Math.PI / 180;

/**
 * Orthographic 3D projection: maps (lat, lon) onto (x, y) on a sphere facing
 * (centerLat, centerLon). Returns { x, y, cosC, visible }.
 */
function projectPoint(lat, lon, centerLat, centerLon, radius, cx, cy) {
  const phi = lat * DEG_TO_RAD;
  const lambda = lon * DEG_TO_RAD;
  const phi0 = centerLat * DEG_TO_RAD;
  const lambda0 = centerLon * DEG_TO_RAD;
  const dLambda = lambda - lambda0;

  const cosC =
    Math.sin(phi0) * Math.sin(phi) +
    Math.cos(phi0) * Math.cos(phi) * Math.cos(dLambda);

  const x = cx + radius * Math.cos(phi) * Math.sin(dLambda);
  const y =
    cy -
    radius *
      (Math.cos(phi0) * Math.sin(phi) -
        Math.sin(phi0) * Math.cos(phi) * Math.cos(dLambda));

  return { x, y, cosC, visible: cosC >= 0 };
}

/**
 * Subdivide polygon edges so coastlines follow the curve of the Earth and
 * clip cleanly at the visible horizon without folding across the sphere.
 */
function drawClippedCoastline(ctx, poly, rotation, radius, cx, cy) {
  const SUBDIV = 5;
  ctx.beginPath();
  let drawing = false;

  for (let i = 0; i < poly.length; i++) {
    const [lonA, latA] = poly[i];
    const [lonB, latB] = poly[(i + 1) % poly.length];

    // Shortest longitude delta handles dateline cleanly.
    let dLon = lonB - lonA;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;

    for (let s = 0; s < SUBDIV; s++) {
      const t = s / SUBDIV;
      const lat = latA + (latB - latA) * t;
      const lon = lonA + dLon * t;
      const p = projectPoint(lat, lon, rotation.lat, rotation.lon, radius, cx, cy);

      if (p.visible) {
        if (!drawing) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
        drawing = true;
      } else {
        drawing = false;
      }
    }
  }

  ctx.stroke();
}

/**
 * Subtle filled landmass pass using only front-hemisphere vertices clamped to
 * the sphere rim so oceans stay dark and continents softly stand out.
 */
function drawFilledContinent(ctx, poly, rotation, radius, cx, cy) {
  let anyVisible = false;
  const projected = [];

  for (let i = 0; i < poly.length; i++) {
    const [lonA, latA] = poly[i];
    const [lonB, latB] = poly[(i + 1) % poly.length];
    let dLon = lonB - lonA;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;

    for (let s = 0; s < 4; s++) {
      const t = s / 4;
      const p = projectPoint(
        latA + (latB - latA) * t,
        lonA + dLon * t,
        rotation.lat,
        rotation.lon,
        radius,
        cx,
        cy
      );
      if (p.visible) {
        anyVisible = true;
        projected.push(p);
      } else {
        // Clamp back-side points onto the circular limb so fills never fold inward.
        const dx = p.x - cx;
        const dy = p.y - cy;
        const dist = Math.hypot(dx, dy) || 1;
        projected.push({ x: cx + (dx / dist) * radius, y: cy + (dy / dist) * radius });
      }
    }
  }

  if (!anyVisible || projected.length < 3) return;

  ctx.beginPath();
  ctx.moveTo(projected[0].x, projected[0].y);
  for (let i = 1; i < projected.length; i++) {
    ctx.lineTo(projected[i].x, projected[i].y);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Interactive 3D-projected Earth globe on HTML5 <canvas>.
 *   - mode="hero": large atmospheric rotating Earth for the front page
 *   - mode="dashboard": compact interactive panel (auto-spin off by default
 *     so the dashboard uses minimal CPU; user can toggle spin anytime)
 */
export default function GlobeCanvas({
  satellites = [],
  stations = [],
  referenceTime,
  selectedStation = 'ALL',
  selectedSatellite = 'ALL',
  mode = 'dashboard',
}) {
  const isHero = mode === 'hero';
  const canvasRef = useRef(null);
  const dragRef = useRef({ active: false, lastX: 0, lastY: 0 });

  const [rotation, setRotation] = useState(
    isHero ? { lat: 18, lon: 42 } : { lat: 24, lon: 55 }
  );
  const [autoSpin, setAutoSpin] = useState(isHero);
  const [pulsePhase, setPulsePhase] = useState(0);

  // Precompute satellite ground tracks only when satellites or referenceTime change.
  const tracks = useMemo(() => {
    if (!satellites.length) return [];
    return computeSatelliteTracks(satellites, referenceTime || new Date(), 96, 2);
  }, [satellites, referenceTime]);

  // Smooth rotation loop (only runs when autoSpin is ON and respects reduced motion).
  useEffect(() => {
    if (!autoSpin) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let rafId;
    let lastTime = performance.now();

    function tick(now) {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      if (!dragRef.current.active) {
        setRotation((prev) => ({
          ...prev,
          lon: ((prev.lon + dt * (isHero ? 7.5 : 4) + 180) % 360) - 180,
        }));
      }
      if (isHero) {
        setPulsePhase((p) => (p + dt * 1.4) % 1);
      }
      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [autoSpin, isHero]);

  // Render the globe whenever rotation, data, or pulse updates.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || (isHero ? 480 : 420);
    const height = canvas.clientHeight || (isHero ? 480 : 360);

    if (
      canvas.width !== Math.round(width * dpr) ||
      canvas.height !== Math.round(height * dpr)
    ) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(width, height) * (isHero ? 0.37 : 0.41);

    // 1. Subtle outer atmospheric glow
    const halo = ctx.createRadialGradient(cx, cy, radius * 0.85, cx, cy, radius * 1.28);
    halo.addColorStop(0, isHero ? 'rgba(34, 211, 238, 0.24)' : 'rgba(34, 211, 238, 0.14)');
    halo.addColorStop(0.55, 'rgba(34, 211, 238, 0.06)');
    halo.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.28, 0, Math.PI * 2);
    ctx.fill();

    // 2. Hero decorative tilted orbital ring (behind top-right arc)
    if (isHero) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.34);
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.2)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.22, radius * 0.42, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Ocean sphere gradient (subtle 3D key light from top-left)
    const sphereGrad = ctx.createRadialGradient(
      cx - radius * 0.35,
      cy - radius * 0.35,
      radius * 0.08,
      cx,
      cy,
      radius
    );
    sphereGrad.addColorStop(0, '#16283d');
    sphereGrad.addColorStop(0.65, '#0b1421');
    sphereGrad.addColorStop(1, '#050910');
    ctx.fillStyle = sphereGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    // 4. Subtle lat/lon graticule grid
    ctx.strokeStyle = 'rgba(142, 160, 181, 0.11)';
    ctx.lineWidth = 0.8;

    for (let lat = -60; lat <= 60; lat += 30) {
      ctx.beginPath();
      let drawing = false;
      for (let lon = -180; lon <= 180; lon += 6) {
        const p = projectPoint(lat, lon, rotation.lat, rotation.lon, radius, cx, cy);
        if (p.visible) {
          if (!drawing) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
          drawing = true;
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
    }

    for (let lon = -180; lon < 180; lon += 30) {
      ctx.beginPath();
      let drawing = false;
      for (let lat = -84; lat <= 84; lat += 6) {
        const p = projectPoint(lat, lon, rotation.lat, rotation.lon, radius, cx, cy);
        if (p.visible) {
          if (!drawing) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
          drawing = true;
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
    }

    // 5. Continents (soft limb-clamped fill + clean horizon-clipped coastline stroke)
    ctx.fillStyle = 'rgba(26, 49, 71, 0.72)';
    for (const poly of LAND_POLYGONS) {
      drawFilledContinent(ctx, poly, rotation, radius, cx, cy);
    }
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.34)';
    ctx.lineWidth = 0.9;
    for (const poly of LAND_POLYGONS) {
      drawClippedCoastline(ctx, poly, rotation, radius, cx, cy);
    }

    // 6. Real satellite ground tracks (from satellite.js)
    for (const track of tracks) {
      const isHighlighted =
        selectedSatellite === 'ALL' || selectedSatellite === track.name;
      ctx.strokeStyle = isHighlighted
        ? track.priority === 3
          ? 'rgba(34, 211, 238, 0.88)'
          : 'rgba(34, 211, 238, 0.38)'
        : 'rgba(142, 160, 181, 0.14)';
      ctx.lineWidth = isHighlighted && track.priority === 3 ? 1.8 : 1.1;

      ctx.beginPath();
      let drawing = false;
      let prevPoint = null;
      for (const pt of track.points) {
        const p = projectPoint(pt.lat, pt.lon, rotation.lat, rotation.lon, radius, cx, cy);
        const jumpTooBig =
          prevPoint && Math.hypot(p.x - prevPoint.x, p.y - prevPoint.y) > radius * 0.4;
        if (p.visible && !jumpTooBig) {
          if (!drawing) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
          drawing = true;
        } else {
          drawing = false;
        }
        prevPoint = p;
      }
      ctx.stroke();
    }

    // 7. Subtle dark limb shading for crisp spherical depth
    const edgeShade = ctx.createRadialGradient(
      cx - radius * 0.18,
      cy - radius * 0.18,
      radius * 0.55,
      cx,
      cy,
      radius
    );
    edgeShade.addColorStop(0, 'rgba(0,0,0,0)');
    edgeShade.addColorStop(1, 'rgba(3, 7, 13, 0.58)');
    ctx.fillStyle = edgeShade;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // 8. Outer crisp cyan rim
    ctx.strokeStyle = isHero ? 'rgba(34, 211, 238, 0.52)' : 'rgba(34, 211, 238, 0.4)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    // 9. Hero decorative foreground orbital arc
    if (isHero) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.34);
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.22, radius * 0.42, 0, 0, Math.PI);
      ctx.stroke();
      ctx.restore();
    }

    // 10. Ground station markers
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    for (const st of stations) {
      const p = projectPoint(st.lat, st.lon, rotation.lat, rotation.lon, radius, cx, cy);
      if (!p.visible) continue;

      const dimmed = selectedStation !== 'ALL' && selectedStation !== st.name;

      // Subtle animated pulse ring on the hero globe only
      if (isHero && st.online) {
        const ringR = 6 + pulsePhase * 16;
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(34, 211, 238, ${(1 - pulsePhase) * 0.55})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
        ctx.strokeStyle = st.online
          ? dimmed
            ? 'rgba(34, 211, 238, 0.14)'
            : 'rgba(34, 211, 238, 0.42)'
          : 'rgba(240, 128, 128, 0.4)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = st.online ? (dimmed ? '#386d78' : '#22d3ee') : '#0e1520';
      ctx.fill();
      if (!st.online) {
        ctx.strokeStyle = '#f08080';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      if (!isHero) {
        ctx.fillStyle = st.online
          ? dimmed
            ? 'rgba(230, 237, 245, 0.45)'
            : '#e6edf5'
          : '#f08080';
        ctx.fillText(st.name, p.x + 8, p.y + 4);
      }
    }

    // 11. Satellite position markers
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    for (const track of tracks) {
      const p = projectPoint(
        track.current.lat,
        track.current.lon,
        rotation.lat,
        rotation.lon,
        radius,
        cx,
        cy
      );
      if (!p.visible) continue;
      if (selectedSatellite !== 'ALL' && selectedSatellite !== track.name) continue;

      ctx.beginPath();
      ctx.rect(p.x - 3.5, p.y - 3.5, 7, 7);
      ctx.fillStyle = track.priority === 3 ? '#22d3ee' : '#e6edf5';
      ctx.fill();
      ctx.strokeStyle = '#070b11';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (!isHero) {
        ctx.fillStyle = track.priority === 3 ? '#22d3ee' : '#cbd5e1';
        ctx.fillText(track.name.replace('SAT-', ''), p.x + 7, p.y + 3);
      }
    }
  }, [rotation, tracks, stations, selectedStation, selectedSatellite, isHero, pulsePhase]);

  function onPointerDown(e) {
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;

    setRotation((prev) => ({
      lon: ((prev.lon - dx * 0.4 + 180) % 360) - 180,
      lat: Math.max(-75, Math.min(75, prev.lat + dy * 0.4)),
    }));
  }

  function onPointerUp() {
    dragRef.current.active = false;
  }

  // Hero mode renders just the frameless interactive Earth canvas.
  if (isHero) {
    return (
      <div className="hero-globe-wrap">
        <canvas
          ref={canvasRef}
          className="hero-globe-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          aria-label="Rotating 3D Earth showing ground stations and orbital satellite tracks"
        />
      </div>
    );
  }

  return (
    <section className="panel globe-panel">
      <div className="panel-header">
        <div>
          <h2>Orbital View</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            Drag to rotate · {satellites.length} live tracks ·{' '}
            {stations.filter((s) => s.online).length}/{stations.length} stations online
          </p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => setAutoSpin((v) => !v)}
        >
          {autoSpin ? 'Pause Spin' : 'Auto Spin'}
        </button>
      </div>

      <div className="globe-wrap">
        <canvas
          ref={canvasRef}
          className="globe-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          aria-label="Interactive 3D globe showing ground stations and satellite tracks"
        />
      </div>

      <div className="legend-row">
        <span className="legend-item">
          <span className="legend-dot legend-dot--cyan" /> Online station
        </span>
        <span className="legend-item">
          <span className="legend-dot legend-dot--offline" /> Offline station
        </span>
        <span className="legend-item">
          <span className="legend-sq legend-sq--cyan" /> Urgent sat (P3)
        </span>
        <span className="legend-item">
          <span className="legend-sq" /> Standard sat (P1–P2)
        </span>
      </div>
    </section>
  );
}

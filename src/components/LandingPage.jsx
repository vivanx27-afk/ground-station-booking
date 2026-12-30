import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  motion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import {
  ArrowRight,
  Radio,
  Satellite,
  ShieldCheck,
  Zap,
  Orbit,
  ChevronDown,
  Activity,
} from 'lucide-react';
import DecryptedText from './animations/DecryptedText.jsx';
import SpotlightCard from './animations/SpotlightCard.jsx';

// Lazy-load Three.js 3D Earth AFTER initial page paint so mobile loads fast.
const RealEarth3D = lazy(() => import('./RealEarth3D.jsx'));

/**
 * Premium Landing Page with:
 *   - Real photorealistic WebGL 3D Earth (NASA Blue Marble + atmosphere shader + live orbits)
 *   - Framer Motion scroll-linked parallax zoom, tilt, and pipeline progress bar
 *   - React Bits–style DecryptedText & SpotlightCard hover glow
 *   - Zero hard-coded fake metrics — every number is calculated live from loaded JSON
 */
export default function LandingPage({
  satellites,
  stations,
  predictedPassCount,
  comparison,
  windowStart,
  usingSampleData,
  onOpenDashboard,
}) {
  const heroStageRef = useRef(null);
  const pipelineRef = useRef(null);

  const [navScrolled, setNavScrolled] = useState(false);
  const [heroScrollValue, setHeroScrollValue] = useState(0);

  // Global scroll progress bar at the very top of the viewport.
  const { scrollYProgress: globalScroll } = useScroll();
  const smoothGlobal = useSpring(globalScroll, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  // Scroll-linked hero parallax (Earth stays centered & zooms gracefully as copy scrolls).
  const { scrollYProgress: heroScroll } = useScroll({
    target: heroStageRef,
    offset: ['start start', 'end start'],
  });
  const heroCopyY = useTransform(heroScroll, [0, 1], [0, -110]);
  const heroCopyOpacity = useTransform(heroScroll, [0, 0.55], [1, 0]);
  const earthScale = useTransform(heroScroll, [0, 0.85, 1], [1, 1.12, 0.92]);
  const earthY = useTransform(heroScroll, [0, 1], [0, 48]);

  // Scroll-linked glowing progress line for the 4-step pipeline section.
  const { scrollYProgress: pipeScroll } = useScroll({
    target: pipelineRef,
    offset: ['start 80%', 'end 60%'],
  });
  const pipeScale = useSpring(pipeScroll, { stiffness: 120, damping: 24 });

  useEffect(() => {
    const unsub = heroScroll.on('change', (v) => setHeroScrollValue(v));
    return () => unsub();
  }, [heroScroll]);

  useEffect(() => {
    function onScroll() {
      setNavScrolled(window.scrollY > 40);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const prio = comparison?.priority?.metrics;
  const fcfs = comparison?.fcfs?.metrics;
  const deltas = comparison?.deltas;

  // Build ticker items strictly from real loaded satellites & stations.
  const tickerItems = [
    ...satellites.map((s) => `${s.name} · P${s.priority}`),
    ...stations.map(
      (st) => `${st.name} · ${st.online ? 'ONLINE' : 'OFFLINE'} · ${st.weatherRisk}% WX`
    ),
  ];

  const steps = [
    {
      num: '01',
      icon: Orbit,
      title: 'Predict 24h Passes',
      body: 'Loads satellite TLEs and ground station JSON, then runs SGP4 propagation to pinpoint exact rise, set, and peak elevation.',
    },
    {
      num: '02',
      icon: Satellite,
      title: 'Book Fairly (5-Min Gap)',
      body: 'Enforces one contact at a time per station and per satellite with a 5-minute turnaround. Ranks by priority, clear skies, and elevation.',
    },
    {
      num: '03',
      icon: ShieldCheck,
      title: 'Explain Every Conflict',
      body: 'Every rejected pass tells you the plain-English reason, the exact booking that blocked it, and the next open pass for that satellite.',
    },
    {
      num: '04',
      icon: Zap,
      title: 'Rebook Live on Failures',
      body: 'Take a station offline, drag a weather slider, or inject an urgent P3 request — the schedule rebuilds instantly and highlights what changed.',
    },
  ];

  return (
    <div className="landing-v2">
      {/* Top cyan scroll progress indicator */}
      <motion.div
        className="scroll-progress-v2"
        style={{ scaleX: smoothGlobal }}
        aria-hidden="true"
      />

      {/* Sticky Glassmorphic Navigation */}
      <nav className={`nav-v2 ${navScrolled ? 'nav-v2--scrolled' : ''}`}>
        <div className="brand">
          <span className="brand-pulse" />
          <span className="brand-name">OrbitX</span>
          <span className="brand-divider">/</span>
          <span className="mono brand-tag">PS-7</span>
        </div>

        <div className="header-actions">
          <span
            className={`sample-badge ${usingSampleData ? '' : 'sample-badge--custom'}`}
          >
            {usingSampleData ? 'Sample Data Active' : 'Custom JSON'}
          </span>
          <button
            type="button"
            className="btn btn--glow btn--sm icon-btn"
            onClick={onOpenDashboard}
          >
            <span>Open Dashboard</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </nav>

      {/* Atmospheric ambient glow gradients (pure CSS radial, super fast) */}
      <div className="ambient-glow ambient-glow--top" aria-hidden="true" />
      <div className="ambient-glow ambient-glow--mid" aria-hidden="true" />

      {/* =================================================================
          HERO STAGE (Sticky Parallax 3D Real Earth)
         ================================================================= */}
      <section ref={heroStageRef} className="hero-stage">
        <div className="hero-sticky">
          {/* Real WebGL 3D Earth (lazy-loaded after initial paint) */}
          <motion.div
            className="hero-earth-backdrop"
            style={{ scale: earthScale, y: earthY }}
          >
            <Suspense fallback={<div className="earth-placeholder" aria-hidden="true" />}>
              <RealEarth3D
                satellites={satellites}
                stations={stations}
                referenceTime={windowStart}
                mode="hero"
                scrollProgress={heroScrollValue}
              />
            </Suspense>
          </motion.div>

          {/* Foreground Hero Copy */}
          <motion.div
            className="hero-content"
            style={{ y: heroCopyY, opacity: heroCopyOpacity }}
          >
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              className="hero-pill"
            >
              <Activity size={13} className="accent-text" />
              <span className="mono">
                {predictedPassCount} LIVE PASSES · {stations.length} GROUND STATIONS
              </span>
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              className="hero-headline"
            >
              <DecryptedText text="Every pass planned." speedMs={22} />
              <br />
              <span className="headline-gradient">
                <DecryptedText text="Every conflict explained." speedMs={26} />
              </span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="hero-sub"
            >
              Shared ground stations collide when satellites pass overhead at once.
              We predict 24-hour orbital windows with{' '}
              <span className="mono accent-text">satellite.js</span>, book fairly by
              priority, weather, and elevation, and rebook live when anything fails.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="hero-actions-v2"
            >
              <button
                type="button"
                className="btn btn--glow btn--lg icon-btn"
                onClick={onOpenDashboard}
              >
                <span>Launch Mission Control</span>
                <ArrowRight size={16} />
              </button>
              <a href="#pipeline" className="btn btn--glass btn--lg icon-btn">
                <span>Explore Architecture</span>
                <ChevronDown size={16} />
              </a>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.8, delay: 0.36 }}
              className="scroll-hint mono"
            >
              <span>SCROLL TO EXPLORE ORBIT</span>
              <ChevronDown size={14} className="bounce-slow" />
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Live Telemetry Marquee Strip (real loaded objects only) */}
      {tickerItems.length > 0 && (
        <div className="ticker-wrap" aria-label="Loaded satellites and stations">
          <div className="ticker-track mono">
            {[...tickerItems, ...tickerItems].map((label, i) => (
              <span key={i} className="ticker-item">
                <span className="ticker-dot" />
                {label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================
          SCROLL-LINKED 4-STEP PIPELINE
         ================================================================= */}
      <section id="pipeline" ref={pipelineRef} className="section-v2">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          className="section-intro"
        >
          <p className="eyebrow">Mission Pipeline</p>
          <h2 className="section-title-v2">
            From raw TLEs to a conflict-free schedule — in real time.
          </h2>
        </motion.div>

        {/* Horizontal glowing connector bar driven by scroll position */}
        <div className="pipe-rail" aria-hidden="true">
          <motion.div className="pipe-rail-fill" style={{ scaleX: pipeScale }} />
        </div>

        <div className="bento-grid">
          {steps.map((step, i) => {
            const Icon = step.icon;
            return (
              <motion.div
                key={step.num}
                initial={{ opacity: 0, y: 36 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  duration: 0.6,
                  delay: i * 0.08,
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                <SpotlightCard className="bento-card">
                  <div className="bento-top">
                    <span className="bento-icon">
                      <Icon size={18} />
                    </span>
                    <span className="mono bento-num">{step.num}</span>
                  </div>
                  <h3>{step.title}</h3>
                  <p className="muted">{step.body}</p>
                </SpotlightCard>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* =================================================================
          LIVE COMPARISON SHOWCASE (Zero fake numbers)
         ================================================================= */}
      {prio && fcfs && (
        <section className="section-v2">
          <motion.div
            initial={{ opacity: 0, y: 32, scale: 0.98 }}
            whileInView={{ opacity: 1, y: 0, scale: 1 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          >
            <SpotlightCard className="showcase-card">
              <div className="showcase-header">
                <div>
                  <p className="eyebrow">Computed Live in Your Browser</p>
                  <h2 className="section-title-v2" style={{ marginBottom: '8px' }}>
                    Priority scheduling vs First-Come-First-Served
                  </h2>
                  <p className="muted" style={{ maxWidth: '580px', margin: 0 }}>
                    Evaluated right now across{' '}
                    <span className="mono accent-text">{predictedPassCount}</span>{' '}
                    predicted passes with the exact same 5-minute gap constraint.
                  </p>
                </div>

                <div className="live-chip mono">
                  <span className="brand-pulse" />
                  {usingSampleData ? 'SAMPLE JSON' : 'UPLOADED JSON'}
                </div>
              </div>

              <div className="showcase-grid">
                <div className="showcase-metric">
                  <div className="stat-label">Avg Weather Risk</div>
                  <div className="showcase-val mono accent-text">
                    {prio.avgWeatherRisk ?? '—'}%
                  </div>
                  <div className="compare-bar">
                    <motion.div
                      className="compare-fill compare-fill--cyan"
                      initial={{ width: 0 }}
                      whileInView={{
                        width: `${Math.min(100, prio.avgWeatherRisk ?? 0)}%`,
                      }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                  <div className="compare-bar compare-bar--sub">
                    <motion.div
                      className="compare-fill"
                      initial={{ width: 0 }}
                      whileInView={{
                        width: `${Math.min(100, fcfs.avgWeatherRisk ?? 0)}%`,
                      }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.85, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                  <div className="muted mono" style={{ fontSize: '12px' }}>
                    FCFS: {fcfs.avgWeatherRisk ?? '—'}%{' '}
                    {deltas?.avgWeatherRisk !== null && (
                      <span className="accent-text">
                        ({deltas.avgWeatherRisk > 0 ? '+' : ''}
                        {deltas.avgWeatherRisk}%)
                      </span>
                    )}
                  </div>
                </div>

                <div className="showcase-metric">
                  <div className="stat-label">Avg Peak Elevation</div>
                  <div className="showcase-val mono accent-text">
                    {prio.avgPeakElevation ?? '—'}°
                  </div>
                  <div className="compare-bar">
                    <motion.div
                      className="compare-fill compare-fill--cyan"
                      initial={{ width: 0 }}
                      whileInView={{
                        width: `${Math.min(100, ((prio.avgPeakElevation ?? 0) / 90) * 100)}%`,
                      }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                  <div className="compare-bar compare-bar--sub">
                    <motion.div
                      className="compare-fill"
                      initial={{ width: 0 }}
                      whileInView={{
                        width: `${Math.min(100, ((fcfs.avgPeakElevation ?? 0) / 90) * 100)}%`,
                      }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.85, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </div>
                  <div className="muted mono" style={{ fontSize: '12px' }}>
                    FCFS: {fcfs.avgPeakElevation ?? '—'}°{' '}
                    {deltas?.avgPeakElevation !== null && (
                      <span className="accent-text">
                        ({deltas.avgPeakElevation > 0 ? '+' : ''}
                        {deltas.avgPeakElevation}°)
                      </span>
                    )}
                  </div>
                </div>

                <div className="showcase-metric">
                  <div className="stat-label">Estimated Total Cost</div>
                  <div className="showcase-val mono">
                    ${prio.totalCost.toFixed(2)}
                  </div>
                  <div className="showcase-pair mono">
                    <span>
                      <Radio size={12} /> {prio.bookedCount}/{prio.totalContactsRequested}{' '}
                      booked
                    </span>
                    <span>
                      <Zap size={12} /> {prio.urgentBooked}/{prio.urgentRequested} P3
                    </span>
                  </div>
                  <div className="muted mono" style={{ fontSize: '12px', marginTop: '8px' }}>
                    FCFS cost: ${fcfs.totalCost.toFixed(2)}
                  </div>
                </div>
              </div>
            </SpotlightCard>
          </motion.div>
        </section>
      )}

      {/* =================================================================
          FINAL CTA
         ================================================================= */}
      <section className="section-v2 final-cta-section">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          className="final-cta-box"
        >
          <p className="eyebrow">Ready to Test Failure Scenarios?</p>
          <h2 className="final-cta-title">
            Take a station offline and watch it rebook live.
          </h2>
          <button
            type="button"
            className="btn btn--glow btn--lg icon-btn"
            onClick={onOpenDashboard}
          >
            <span>Launch Mission Control</span>
            <ArrowRight size={16} />
          </button>
        </motion.div>
      </section>

      <footer className="landing-footer-v2">
        <span className="muted mono">
          Ground Station Booking · OrbitX Hackathon PS-7 · 100% Client-Side Prototype
        </span>
      </footer>
    </div>
  );
}

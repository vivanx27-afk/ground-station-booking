import { useState } from 'react';
import { ChevronDown, ChevronUp, Cpu } from 'lucide-react';

/**
 * Collapsible 30-second algorithm explainer for hackathon Q&A.
 * Openly states that this is a greedy round-robin heuristic (not a global ILP solver).
 */
export default function AlgorithmCard({ maxWeatherRisk, costWeight }) {
  const [open, setOpen] = useState(false);

  return (
    <section className="panel algo-panel">
      <button
        type="button"
        className="algo-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="algo-toggle-left">
          <Cpu size={15} className="accent-text" />
          <strong>How the scheduler works (30-second judge brief)</strong>
        </span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {open && (
        <div className="algo-body">
          <div className="algo-grid">
            <div>
              <div className="sat-telem-lbl">1. Hard Rules</div>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: '13px' }}>
                One contact at a time per station and per satellite with a{' '}
                <strong>5-minute turnaround gap</strong>. Offline stations and
                passes above <strong>{maxWeatherRisk}% weather risk</strong> are
                rejected with plain-English reasons and next free pass.
              </p>
            </div>

            <div>
              <div className="sat-telem-lbl">2. Round-Robin Fairness</div>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: '13px' }}>
                Runs tier by tier (<strong>P3 → P2 → P1</strong>). Within each
                tier, round 1 tries to give every satellite 1 contact before
                round 2 gives any satellite a second contact.
              </p>
            </div>

            <div>
              <div className="sat-telem-lbl">3. Scoring Formula</div>
              <pre className="tle-block mono" style={{ marginTop: '6px' }}>
                {`quality = 0.65*(weather/100) + 0.35*(1 - elev/90)\nscore   = quality*(1 - ${((costWeight ?? 25) / 100).toFixed(2)}) + (price/maxPrice)*${((costWeight ?? 25) / 100).toFixed(2)}`}
              </pre>
            </div>

            <div>
              <div className="sat-telem-lbl">4. Honest Trade-Off</div>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: '13px' }}>
                This is a <strong>deterministic greedy heuristic</strong> — it
                runs in milliseconds in the browser with no backend and explains
                every step, but it does <em>not</em> backtrack like a global ILP
                solver. We benchmark it live against FCFS so the gain is measurable.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

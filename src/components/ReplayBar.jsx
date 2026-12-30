import { Play, Pause, RotateCcw } from 'lucide-react';

/**
 * 24-hour Schedule Replay bar: plays 24 hours in 20 seconds, syncing the
 * 3D Earth day/night line, satellite positions, active contact links,
 * Station Sky Radar, and Pass Timeline playhead.
 */
export default function ReplayBar({
  windowStartMs,
  durationHours = 24,
  activeTimeMs,
  playing,
  onTogglePlay,
  onScrub,
  onResetReplay,
  activeLinksCount = 0,
}) {
  const totalMs = durationHours * 60 * 60 * 1000;
  const progress = Math.max(0, Math.min(1, (activeTimeMs - windowStartMs) / totalMs));
  const label = new Date(activeTimeMs).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

  return (
    <section className="panel replay-bar" aria-label="24-hour schedule replay">
      <div className="replay-left">
        <button
          type="button"
          className="btn btn--sm icon-btn"
          onClick={onTogglePlay}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
          <span>{playing ? 'Pause' : 'Play 24h (20s)'}</span>
        </button>

        <button
          type="button"
          className="btn btn--ghost btn--sm icon-btn"
          onClick={onResetReplay}
          title="Jump back to window start"
        >
          <RotateCcw size={13} />
        </button>
      </div>

      <div className="replay-slider-wrap">
        <input
          type="range"
          min="0"
          max="1000"
          value={Math.round(progress * 1000)}
          onChange={(e) => onScrub(windowStartMs + (Number(e.target.value) / 1000) * totalMs)}
          aria-label="Replay timeline position"
        />
        <div className="replay-meta mono">
          <span>{label}</span>
          <span className={activeLinksCount > 0 ? 'accent-text' : 'muted'}>
            {activeLinksCount} active link{activeLinksCount === 1 ? '' : 's'}
          </span>
        </div>
      </div>
    </section>
  );
}

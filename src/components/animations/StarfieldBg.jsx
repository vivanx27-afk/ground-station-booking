import { useMemo } from 'react';

/**
 * Lightweight CSS starfield backdrop used ONLY on the landing page.
 * Never mounted on the dashboard so mission-control stays blazing fast.
 */
export default function StarfieldBg({ count = 58 }) {
  const stars = useMemo(() => {
    // Deterministic pseudo-random layout so stars don't jump on re-render.
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    return Array.from({ length: count }, (_, i) => ({
      id: i,
      left: `${(rand() * 100).toFixed(2)}%`,
      top: `${(rand() * 100).toFixed(2)}%`,
      size: rand() > 0.8 ? 2.2 : 1.3,
      opacity: (0.22 + rand() * 0.55).toFixed(2),
      delay: `${(rand() * 5).toFixed(2)}s`,
      duration: `${(3.5 + rand() * 4).toFixed(2)}s`,
    }));
  }, [count]);

  return (
    <div className="starfield" aria-hidden="true">
      {stars.map((s) => (
        <span
          key={s.id}
          className="star"
          style={{
            left: s.left,
            top: s.top,
            width: `${s.size}px`,
            height: `${s.size}px`,
            opacity: s.opacity,
            animationDelay: s.delay,
            animationDuration: s.duration,
          }}
        />
      ))}
    </div>
  );
}

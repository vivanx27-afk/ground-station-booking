import { useRef } from 'react';

/**
 * React Bits–style SpotlightCard (zero external libraries).
 * Tracks the pointer to move a subtle cyan radial spotlight inside the card.
 * Pure CSS variables — zero React re-renders on mouse move!
 */
export default function SpotlightCard({ children, className = '' }) {
  const cardRef = useRef(null);

  function handleMouseMove(e) {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    el.style.setProperty('--spot-x', `${x}px`);
    el.style.setProperty('--spot-y', `${y}px`);
  }

  return (
    <div
      ref={cardRef}
      className={`spotlight-card ${className}`}
      onMouseMove={handleMouseMove}
    >
      {children}
    </div>
  );
}

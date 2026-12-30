import { useEffect, useState } from 'react';

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#/+=*';

/**
 * React Bits–style DecryptedText animation (zero external libraries).
 * Scrambles letters briefly on mount and locks them into the final text
 * from left to right. Respects `prefers-reduced-motion`.
 */
export default function DecryptedText({ text, className = '', speedMs = 28 }) {
  const [displayText, setDisplayText] = useState(text);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setDisplayText(text);
      return;
    }

    let revealed = 0;
    const total = text.length;

    const timer = window.setInterval(() => {
      revealed += 1;
      const next = text
        .split('')
        .map((ch, idx) => {
          if (ch === ' ' || ch === '.' || ch === '—' || ch === '\n') return ch;
          if (idx < revealed) return text[idx];
          return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
        })
        .join('');

      setDisplayText(next);

      if (revealed >= total) {
        window.clearInterval(timer);
        setDisplayText(text);
      }
    }, speedMs);

    return () => window.clearInterval(timer);
  }, [text, speedMs]);

  return (
    <span className={className} aria-label={text}>
      {displayText}
    </span>
  );
}

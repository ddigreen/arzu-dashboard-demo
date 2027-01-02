import { useEffect, useRef, useState } from 'react';

const MS = 420;

/** A headline number that counts to its new value, so the eye sees what has changed. */
export function Rolling({ value, format }: { value: number; format: (v: number) => string }) {
  const [shown, setShown] = useState(value);
  const at = useRef(value);
  useEffect(() => {
    const from = at.current;
    if (from === value) return;
    const finish = () => { at.current = value; setShown(value); };
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const k = Math.min(1, Math.max(0, (now - start) / MS));
      if (k >= 1) { finish(); return; }
      at.current = Math.round(from + (value - from) * (1 - (1 - k) ** 3));
      setShown(at.current);
      frame = requestAnimationFrame(step);
    });
    // Frames stop in a tab that goes to the background: the number must still arrive.
    const timer = setTimeout(() => { cancelAnimationFrame(frame); finish(); }, MS + 120);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [value]);
  // Screen readers hear the final value once, not every step.
  return <><span aria-hidden="true">{format(shown)}</span><span className="sr-only">{format(value)}</span></>;
}

'use client';

import { useEffect, useRef } from 'react';
import { GlassLayer } from '@/vendor/liquid-glass/glass-layer';
import { SPRINGS, stepSpring, type Spring } from '@/vendor/liquid-glass/engine';

const ICONS = [
  'M4 6h16v10H7l-3 3V6z',
  'M8 11a4 4 0 1 1 8 0 4 4 0 0 1-8 0zm-3 9a6 6 0 0 1 14 0',
  'M4 8h16v11H4zM8 8V6a4 4 0 0 1 8 0v2',
  'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm0 4v4l3 2',
  'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-6 8a6 6 0 0 1 12 0',
];

export function TabBar({
  labels,
  index,
  progress,
  badges,
  onSelect,
  onProgress,
}: {
  labels: string[];
  index: number;
  progress: number;
  badges: number[];
  onSelect: (i: number) => void;
  onProgress: (p: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const spring = useRef<Spring>({ x: index, v: 0 });
  const target = useRef(index);
  const drag = useRef<{ pointer: number; origin: number; last: number; lastT: number; v: number } | null>(null);
  const reduced = useRef(false);
  const pill = useRef<HTMLDivElement>(null);

  useEffect(() => {
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  useEffect(() => {
    if (drag.current) return;
    target.current = progress;
  }, [progress]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = spring.current;
      const springing = !drag.current;
      if (springing) {
        const spec = reduced.current ? { omega: 28, zeta: 1 } : SPRINGS.slide;
        stepSpring(s, target.current, spec, dt);
      }
      const el = pill.current;
      const host = bar.current;
      if (el && host) {
        const count = labels.length;
        const slot = host.clientWidth / count;
        const width = Math.max(48, slot - 10);
        const max = count - 1;
        const x = Math.max(-0.35, Math.min(max + 0.35, s.x));
        const stretch = reduced.current ? 1 : 1 + Math.min(0.22, Math.abs(s.v) * 0.035);
        const squash = reduced.current ? 1 : 1 - Math.min(0.12, Math.abs(s.v) * 0.02);
        el.style.width = `${width}px`;
        el.style.transform = `translateX(${6 + x * slot}px) scale(${stretch}, ${squash})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [labels.length]);

  function rubber(x: number) {
    const max = labels.length - 1;
    if (x < 0) return -0.55 * (1 - 1 / (1 + -x));
    if (x > max) return max + 0.55 * (1 - 1 / (1 + (x - max)));
    return x;
  }

  function onPointerDown(e: React.PointerEvent) {
    const host = bar.current;
    if (!host) return;
    host.setPointerCapture(e.pointerId);
    const slot = host.clientWidth / labels.length;
    const local = (e.clientX - host.getBoundingClientRect().left) / slot - 0.5;
    drag.current = { pointer: e.pointerId, origin: local - spring.current.x, last: local, lastT: performance.now(), v: 0 };
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    const host = bar.current;
    if (!d || !host || e.pointerId !== d.pointer) return;
    const slot = host.clientWidth / labels.length;
    const local = (e.clientX - host.getBoundingClientRect().left) / slot - 0.5;
    const now = performance.now();
    const dt = Math.max(8, now - d.lastT);
    d.v = ((local - d.last) / dt) * 16;
    d.last = local;
    d.lastT = now;
    const x = rubber(local - d.origin);
    spring.current = { x, v: d.v };
    onProgress(x);
  }
  function onPointerUp(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    const projected = spring.current.x + spring.current.v * 0.45;
    const next = Math.max(0, Math.min(labels.length - 1, Math.round(projected)));
    target.current = next;
    spring.current.v += (next - spring.current.x) * 2;
    onSelect(next);
  }

  return (
    <div className="tabbar-wrap">
      <div
        className="tabbar"
        ref={bar}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="tabbar-fallback" data-glass-fallback />
        <div data-glass-host style={{ position: 'absolute', inset: 0, borderRadius: 999 }}>
          <GlassLayer material="clear" blur={14} tint={0.55} swell={false} pull={false} live />
        </div>
        <div className="pill" ref={pill} />
        <div className="tabs" role="tablist" aria-label="Primary">
          {labels.map((label, i) => (
            <button
              key={label}
              role="tab"
              aria-selected={i === index}
              onClick={() => {
                target.current = i;
                onSelect(i);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                <path d={ICONS[i]} />
              </svg>
              <span>{label}</span>
              {badges[i] > 0 ? <span className="badge">{badges[i]}</span> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

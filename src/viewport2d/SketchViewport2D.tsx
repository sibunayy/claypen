import { useEffect, useRef, useState } from 'react';
import { useUIStore } from '../store/uiStore';
import { measurePaneInsets, type PaneInsets } from '../ui/measureObstruction';
import styles from './SketchViewport2D.module.css';

export function SketchViewport2D() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const panelOpen = useUIStore((s) => s.panelOpen);
  const compact = useUIStore((s) => s.compact);
  const viewMode = useUIStore((s) => s.viewMode);
  const compactFocus = useUIStore((s) => s.compactFocus);
  const orientation = useUIStore((s) => s.orientation);
  const splitRatio = useUIStore((s) => s.splitRatio);

  const [insets, setInsets] = useState<PaneInsets>({ top: 0, right: 0, left: 0 });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const cs = getComputedStyle(document.documentElement);
      const bg = cs.getPropertyValue('--bg-sketch').trim() || '#131417';
      const dotColor = cs.getPropertyValue('--sketch-dot').trim() || 'rgba(255,255,255,0.12)';
      const axisColor = cs.getPropertyValue('--sketch-axis').trim() || 'rgba(255,255,255,0.08)';

      const w = rect.width;
      const h = rect.height;
      const cx = w / 2;

      // Ground
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Faint dot grid centred on canvas
      const step = 24;
      const offsetX = cx % step;
      const offsetY = (h / 2) % step;
      ctx.fillStyle = dotColor;
      for (let x = offsetX; x < w; x += step) {
        for (let y = offsetY; y < h; y += step) {
          ctx.beginPath();
          ctx.arc(x, y, 1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Subtle symmetry axis (X = 0)
      ctx.strokeStyle = axisColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, h);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.restore();
    };

    draw();

    const resizeObserver = new ResizeObserver(() => {
      draw();
    });
    resizeObserver.observe(container);

    const themeObserver = new MutationObserver(() => {
      draw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-reduce-transparency'],
    });

    const mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
    mediaQuery.addEventListener('change', draw);

    return () => {
      resizeObserver.disconnect();
      themeObserver.disconnect();
      mediaQuery.removeEventListener('change', draw);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const next = measurePaneInsets(el);
      setInsets((prev) =>
        prev.top === next.top && prev.right === next.right && prev.left === next.left ? prev : next,
      );
    };

    const id = requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    observer.observe(el);

    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
    };
  }, [panelOpen, compact, viewMode, compactFocus, orientation, splitRatio]);

  return (
    <div ref={containerRef} className={styles.root} data-testid="sketch-pane">
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        role="img"
        aria-label="2D Sketch Canvas — empty front view plate"
      />

      <div
        className={styles.stageOverlay}
        style={{
          paddingTop: `calc(var(--safe-top) + ${insets.top}px)`,
          paddingRight: `calc(var(--safe-right) + ${insets.right}px)`,
          paddingLeft: `calc(var(--safe-left) + ${insets.left}px)`,
        }}
        aria-hidden="true"
      >
        <div className={styles.guideRing} />
        <p className={styles.hintTitle}>Sketch a shape</p>
        <p className={`${styles.hintSub} tabular-nums`}>Front view · 100 mm plate</p>
      </div>

      <div className={`${styles.viewCaption} tabular-nums`}>2D Sketch · XY · 100 mm</div>
    </div>
  );
}

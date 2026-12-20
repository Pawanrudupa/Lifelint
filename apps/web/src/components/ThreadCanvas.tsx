"use client";

import React, { useEffect, useRef } from "react";
import { PALETTE } from "@/lib/palette";
import { createPrng } from "@/lib/prng";

const THREAD_COUNT = 14;
const POINT_COUNT = 40;
const CONSTRAINT_ITERS = 2;
const REPEL_RADIUS = 120;

interface ThreadPoint {
  x: number;
  y: number;
  oldX: number;
  oldY: number;
  baseY: number;
  pinned: boolean;
}

interface SnagAnchor {
  threadIdx: number;
  pointIdx: number;
  label: string;
}

export function ThreadCanvas({
  className = "",
  snagLabels = ["Snag 1", "Snag 2"],
}: {
  className?: string;
  snagLabels?: [string, string];
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const labelA = snagLabels[0];
  const labelB = snagLabels[1];

  useEffect(() => {
    const heroSnags: SnagAnchor[] = [
      { threadIdx: 4, pointIdx: 24, label: labelA },
      { threadIdx: 9, pointIdx: 16, label: labelB },
    ];
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const inkColor = styles.getPropertyValue("--ink").trim() || PALETTE.ink;
    const apricotColor = styles.getPropertyValue("--apricot-deep").trim() || PALETTE.apricotDeep;
    const snagColor = styles.getPropertyValue("--snag").trim() || PALETTE.snag;
    const paperColor = styles.getPropertyValue("--paper").trim() || PALETTE.paper;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const prng = createPrng(20261201);

    let width = 640;
    let height = 440;
    let dpr = 1;
    let segLen = width / (POINT_COUNT - 1);
    let chains: ThreadPoint[][] = [];
    const phases = Array.from({ length: THREAD_COUNT }, () => prng() * Math.PI * 2);

    const pointer = { x: -9999, y: -9999, active: false };
    let rafId = 0;
    let isVisible = true;
    let isTabActive = !document.hidden;

    const pillFont = '600 12px "Spline Sans Mono", ui-monospace, monospace';
    const snagThreadSet = new Set(heroSnags.map((s) => s.threadIdx));
    const pillWidths: number[] = [];

    const measureSnagPills = () => {
      ctx.font = pillFont;
      pillWidths.length = 0;
      for (const snag of heroSnags) {
        pillWidths.push(Math.max(66, Math.ceil(ctx.measureText(snag.label).width) + 14));
      }
    };

    const initChains = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(280, Math.round(rect.width || 640));
      height = Math.max(260, Math.round(rect.height || 440));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      measureSnagPills();

      segLen = width / (POINT_COUNT - 1);
      const topMargin = height * 0.12;
      const usableHeight = height * 0.76;

      chains = Array.from({ length: THREAD_COUNT }, (_, tIdx) => {
        const y = topMargin + (tIdx / (THREAD_COUNT - 1)) * usableHeight;
        return Array.from({ length: POINT_COUNT }, (__, pIdx) => {
          const x = pIdx * segLen;
          const sag = Math.sin((pIdx / (POINT_COUNT - 1)) * Math.PI) * 3.5;
          return {
            x,
            y: y + sag,
            oldX: x,
            oldY: y + sag,
            baseY: y,
            pinned: pIdx === 0 || pIdx === POINT_COUNT - 1,
          };
        });
      });
    };

    const stepPhysics = (timeSec: number) => {
      for (let t = 0; t < THREAD_COUNT; t++) {
        const chain = chains[t];
        const phase = phases[t];

        for (let i = 1; i < POINT_COUNT - 1; i++) {
          const p = chain[i];
          const vx = (p.x - p.oldX) * 0.92;
          const vy = (p.y - p.oldY) * 0.92;
          p.oldX = p.x;
          p.oldY = p.y;

          // Zero gravity; gentle sine wave drift keeps threads alive.
          const drift = Math.sin(timeSec * 0.9 + phase + i * 0.18) * 0.14;
          const restoreY = (p.baseY - p.y) * 0.022;
          const restoreX = (i * segLen - p.x) * 0.025;

          p.x += vx + restoreX;
          p.y += vy + drift + restoreY;

          if (pointer.active) {
            const dx = p.x - pointer.x;
            const dy = p.y - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < REPEL_RADIUS * REPEL_RADIUS && distSq > 0.001) {
              const dist = Math.sqrt(distSq);
              const falloff = 1 - dist / REPEL_RADIUS;
              const force = falloff * falloff * 5.2;
              p.x += (dx / dist) * force;
              p.y += (dy / dist) * force;
            }
          }
        }

        for (let iter = 0; iter < CONSTRAINT_ITERS; iter++) {
          for (let i = 0; i < POINT_COUNT - 1; i++) {
            const a = chain[i];
            const b = chain[i + 1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 0.001;
            const diff = (d - segLen) / d;
            if (!a.pinned && !b.pinned) {
              a.x += dx * diff * 0.5;
              a.y += dy * diff * 0.5;
              b.x -= dx * diff * 0.5;
              b.y -= dy * diff * 0.5;
            } else if (a.pinned && !b.pinned) {
              b.x -= dx * diff;
              b.y -= dy * diff;
            } else if (!a.pinned && b.pinned) {
              a.x += dx * diff;
              a.y += dy * diff;
            }
          }
        }
      }
    };

    const drawFrame = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = "round";
      ctx.lineWidth = 1.5;

      const traceChain = (chain: ThreadPoint[]) => {
        ctx.moveTo(chain[0].x, chain[0].y);
        for (let i = 1; i < POINT_COUNT - 1; i++) {
          const xc = (chain[i].x + chain[i + 1].x) * 0.5;
          const yc = (chain[i].y + chain[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(chain[i].x, chain[i].y, xc, yc);
        }
        const last = chain[POINT_COUNT - 1];
        ctx.lineTo(last.x, last.y);
      };

      // Batch stroke calls into 3 groups (base ink, warm persimmon accents, snagged red)
      ctx.strokeStyle = inkColor;
      ctx.globalAlpha = 0.82;
      ctx.beginPath();
      for (let t = 0; t < THREAD_COUNT; t++) {
        if (snagThreadSet.has(t) || t === 2 || t === 7 || t === 12) continue;
        traceChain(chains[t]);
      }
      ctx.stroke();

      ctx.strokeStyle = apricotColor;
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      for (const t of [2, 7, 12]) {
        if (!snagThreadSet.has(t) && chains[t]) traceChain(chains[t]);
      }
      ctx.stroke();

      ctx.strokeStyle = snagColor;
      ctx.globalAlpha = 0.96;
      ctx.beginPath();
      for (const snag of heroSnags) {
        if (chains[snag.threadIdx]) traceChain(chains[snag.threadIdx]);
      }
      ctx.stroke();

      // Draw two red snag knots with three frayed strands.
      ctx.globalAlpha = 1;
      for (let sIdx = 0; sIdx < heroSnags.length; sIdx++) {
        const snag = heroSnags[sIdx];
        const pt = chains[snag.threadIdx]?.[snag.pointIdx];
        if (!pt) continue;
        ctx.strokeStyle = snagColor;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x - 10, pt.y - 8);
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x + 11, pt.y - 6);
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x + 6, pt.y + 10);
        ctx.stroke();

        ctx.fillStyle = snagColor;
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Compact time pill using cached font metrics measured in initChains / fonts.ready
        const pillWidth = pillWidths[sIdx] ?? 66;
        ctx.fillStyle = paperColor;
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = 1.3;
        ctx.fillRect(pt.x + 12, pt.y - 21, pillWidth, 20);
        ctx.strokeRect(pt.x + 12, pt.y - 21, pillWidth, 20);
        ctx.fillStyle = snagColor;
        ctx.fillText(snag.label, pt.x + 18, pt.y - 7);
      }
    };

    const loop = (nowMs: number) => {
      if (!isVisible || !isTabActive || reducedMotion) {
        rafId = 0;
        return;
      }
      stepPhysics(nowMs * 0.001);
      drawFrame();
      rafId = window.requestAnimationFrame(loop);
    };

    const syncHeavyAttr = () => {
      canvas.dataset.heavyActive = isVisible && isTabActive && !reducedMotion ? "true" : "false";
    };

    const startLoop = () => {
      syncHeavyAttr();
      if (reducedMotion || rafId !== 0 || !isVisible || !isTabActive) return;
      rafId = window.requestAnimationFrame(loop);
    };

    const stopLoop = () => {
      syncHeavyAttr();
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    initChains();
    drawFrame();
    syncHeavyAttr();
    if (!reducedMotion) {
      startLoop();
    }

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = clientX - rect.left;
      pointer.y = clientY - rect.top;
      pointer.active = true;
    };

    const onPointerMove = (e: PointerEvent) => updatePointer(e.clientX, e.clientY);
    const onPointerLeave = () => {
      pointer.active = false;
    };

    const onVisibility = () => {
      isTabActive = !document.hidden;
      if (isTabActive) startLoop();
      else stopLoop();
    };

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
        if (isVisible) startLoop();
        else stopLoop();
      },
      { threshold: 0.05 }
    );

    const onResize = () => {
      initChains();
      drawFrame();
    };

    let disposed = false;
    void document.fonts?.ready.then(() => {
      if (!disposed) {
        measureSnagPills();
        drawFrame();
      }
    });

    observer.observe(canvas);
    canvas.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      disposed = true;
      stopLoop();
      observer.disconnect();
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", onResize);
    };
  }, [labelA, labelB]);

  return (
    <div className={`relative w-full ${className}`}>
      <canvas
        ref={canvasRef}
        className="h-[340px] w-full touch-pan-y md:h-[420px]"
        aria-label="Interactive threads showing two snagged commitments"
      />
    </div>
  );
}

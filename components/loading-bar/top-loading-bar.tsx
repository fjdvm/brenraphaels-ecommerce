"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";

import {
  getLoadingSnapshot, getServerLoadingSnapshot, navigationArrived, subscribeLoading,
} from "@/lib/loading-bar/store";
import { NO_DARK, type TopEdge, readTopEdge, sameTopEdge } from "@/lib/loading-bar/surface";

/** Work that settles faster than this never shows the bar, so quick saves do not flicker. */
export const SHOW_DELAY_MS = 120;
/** A short gap between one piece of work ending and the next starting (URL commit, then skeleton) keeps one bar. */
export const SETTLE_MS = 150;
export const FINISH_MS = 350;
const TRICKLE_MS = 250;
const START_WIDTH = 0.08;
/** Without measured progress the bar eases toward this and waits there until the work is done. */
const TRICKLE_CEILING = 0.9;

/** `resume` is where the bar was before it started finishing, so work that starts again picks up there. */
interface Bar { shown: boolean; finishing: boolean; width: number; resume: number }
const HIDDEN: Bar = { shown: false, finishing: false, width: 0, resume: 0 };

/** The thin bar across the top of every page while real work is pending: navigations, saves, fetches. */
export function TopLoadingBar() {
  return (
    <>
      <LoadingBarView />
      <Suspense fallback={null}>
        <NavigationArrival />
      </Suspense>
    </>
  );
}

/** Ends the pending navigation once the new URL is on screen. */
function NavigationArrival() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString();

  useEffect(() => {
    navigationArrived();
  }, [pathname, search]);

  return null;
}

function LoadingBarView() {
  const { pending, progress } = useSyncExternalStore(subscribeLoading, getLoadingSnapshot, getServerLoadingSnapshot);
  const active = pending > 0;
  const [bar, setBar] = useState<Bar>(HIDDEN);
  const [edge, setEdge] = useState<TopEdge>(NO_DARK);

  // Show after a short delay; when the work is done, run to the end and fade out.
  useEffect(() => {
    if (active) {
      if (bar.shown && !bar.finishing) return;
      const show = setTimeout(
        () => setBar((b) => {
          const width = b.shown ? b.resume : START_WIDTH;
          return { shown: true, finishing: false, width, resume: width };
        }),
        bar.shown ? 0 : SHOW_DELAY_MS,
      );
      return () => clearTimeout(show);
    }
    if (!bar.shown) return;
    if (bar.finishing) {
      const hide = setTimeout(() => setBar(HIDDEN), FINISH_MS);
      return () => clearTimeout(hide);
    }
    const finish = setTimeout(() => setBar((b) => ({ ...b, finishing: true, width: 1, resume: b.width })), SETTLE_MS);
    return () => clearTimeout(finish);
  }, [active, bar.shown, bar.finishing]);

  // Move forward: to the measured progress when there is one, otherwise a slowing trickle.
  useEffect(() => {
    if (!active || !bar.shown || bar.finishing) return;
    if (progress !== null) {
      if (progress <= bar.width) return;
      const step = setTimeout(() => setBar((b) => ({ ...b, width: Math.max(b.width, progress) })), 0);
      return () => clearTimeout(step);
    }
    if (bar.width >= TRICKLE_CEILING - 0.005) return;
    const step = setTimeout(
      () => setBar((b) => ({ ...b, width: b.width + (TRICKLE_CEILING - b.width) * 0.12 })),
      TRICKLE_MS,
    );
    return () => clearTimeout(step);
  }, [active, bar.shown, bar.finishing, bar.width, progress]);

  // Read which parts of the top edge are dark while the bar shows: on show, as it moves, and on scroll or resize.
  useEffect(() => {
    if (!bar.shown) return;
    let frame = 0;
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = readTopEdge();
        setEdge((current) => (sameTopEdge(current, next) ? current : next));
      });
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, [bar.shown, bar.width]);

  if (!bar.shown) return null;

  const fill = `h-full origin-left motion-reduce:[transition:none] ${
    bar.finishing
      ? "opacity-0 [transition:transform_200ms_ease-out,opacity_200ms_ease_150ms]"
      : "opacity-100 [transition:transform_200ms_ease-out]"
  }`;
  const transform = `scaleX(${bar.width})`;

  return (
    <div
      role="progressbar"
      aria-label="Loading"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
      aria-busy={!bar.finishing}
      data-state={bar.finishing ? "finishing" : "loading"}
      className="pointer-events-none fixed inset-x-0 top-0 z-[9999] h-[3px]"
    >
      <div className={`${fill} bg-primary shadow-[0_0_8px_var(--primary)]`} style={{ transform }} />
      {/* Over a dark surface the bar turns white: a white copy of the same bar, shown only across that stretch. */}
      {edge.dark.map(([left, right]) => (
        <div
          key={`${left}-${right}`}
          data-surface="dark"
          className="absolute inset-y-0 overflow-hidden"
          style={{ left, width: right - left }}
        >
          <div className="absolute inset-y-0" style={{ left: -left, width: edge.width }}>
            <div className={`${fill} bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]`} style={{ transform }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A stretch of the top edge, in viewport pixels, where the page shows a dark surface. */
export type Range = readonly [left: number, right: number];

/** How far apart the top edge is sampled. */
export const SAMPLE_STEP_PX = 16;

/** Dark surfaces carry `data-theme="dark"` (banner, transparent header, heroes, brand panels); the nearest marker wins. */
export const isDarkSurface = (el: Element | null) =>
  el?.closest("[data-theme]")?.getAttribute("data-theme") === "dark";

/**
 * Where the top edge of the page is dark, sampled every `step` px with `hit(x)` (the element showing at x).
 * Neighbouring dark samples merge into one range, so the bar can turn white over exactly those stretches.
 */
export function darkRanges(width: number, hit: (x: number) => Element | null, step = SAMPLE_STEP_PX): Range[] {
  const ranges: Range[] = [];
  let start: number | null = null;
  for (let x = 0; x < width; x += step) {
    const dark = isDarkSurface(hit(Math.min(x + step / 2, width - 1)));
    if (dark && start === null) start = x;
    if (!dark && start !== null) {
      ranges.push([start, x]);
      start = null;
    }
  }
  if (start !== null) ranges.push([start, width]);
  return ranges;
}

/** The top edge as it is on screen now: its width (the bar's, scrollbar excluded) and its dark stretches. */
export interface TopEdge { width: number; dark: Range[] }
export const NO_DARK: TopEdge = { width: 0, dark: [] };

/** Reads the very top of the page; nothing dark where the browser cannot tell. */
export function readTopEdge(): TopEdge {
  if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") return NO_DARK;
  const width = document.documentElement.clientWidth;
  return { width, dark: darkRanges(width, (x) => document.elementFromPoint(x, 1)) };
}

export const sameTopEdge = (a: TopEdge, b: TopEdge) =>
  a.width === b.width && a.dark.length === b.dark.length && a.dark.every(([l, r], i) => l === b.dark[i][0] && r === b.dark[i][1]);

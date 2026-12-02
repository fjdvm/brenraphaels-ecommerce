// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/products", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import { FINISH_MS, SETTLE_MS, SHOW_DELAY_MS, TopLoadingBar } from "@/components/loading-bar/top-loading-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { useTrackedTransition } from "@/hooks/use-loading-bar";
import {
  MAX_LOADING_MS, beginLoading, getLoadingSnapshot, navigationArrived, navigationStarted, reportLoadingProgress, trackLoading,
} from "@/lib/loading-bar/store";
import { onRouterTransitionStart } from "@/instrumentation-client";
import { darkRanges } from "@/lib/loading-bar/surface";

const bar = () => screen.queryByRole("progressbar", { name: "Loading" });
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
/** Begin and end inside act, so the bar re-renders before the clock moves. */
const begin = () => {
  let end!: () => void;
  act(() => { end = beginLoading(); });
  return () => act(() => end());
};
/** Let the bar finish: settle, then run to the end and fade (two timers, one after the other). */
const finish = () => { advance(SETTLE_MS); advance(FINISH_MS); };

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/products");
});
afterEach(() => {
  cleanup();
  navigationArrived();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("the pending-work store", () => {
  it("counts pending work, and ending twice ends once", () => {
    const a = beginLoading();
    const b = beginLoading();
    expect(getLoadingSnapshot().pending).toBe(2);
    a(); a();
    expect(getLoadingSnapshot().pending).toBe(1);
    b();
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("ends tracked work when it succeeds and when it fails", async () => {
    await trackLoading(Promise.resolve(1));
    await trackLoading(Promise.reject(new Error("refused"))).catch(() => undefined);
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("drops work left open too long, so the bar never sticks", () => {
    beginLoading();
    vi.advanceTimersByTime(MAX_LOADING_MS);
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("keeps measured progress only while something is pending", () => {
    reportLoadingProgress(0.5);
    expect(getLoadingSnapshot().progress).toBeNull();
    const end = beginLoading();
    reportLoadingProgress(0.5);
    expect(getLoadingSnapshot().progress).toBe(0.5);
    end();
    expect(getLoadingSnapshot().progress).toBeNull();
  });
});

describe("navigations", () => {
  it("start on every router transition and end when the new URL is on screen", () => {
    onRouterTransitionStart("/cart", "push");
    expect(getLoadingSnapshot().pending).toBe(1);
    navigationArrived();
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("a link to the page already shown does not start the bar", () => {
    navigationStarted("/products", "push");
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("back and forward always start it, since the URL has already changed", () => {
    navigationStarted("/products", "traverse");
    expect(getLoadingSnapshot().pending).toBe(1);
  });

  it("a second navigation replaces the first instead of stacking", () => {
    navigationStarted("/cart", "push");
    navigationStarted("/profile", "push");
    expect(getLoadingSnapshot().pending).toBe(1);
  });
});

describe("the bar over dark and light surfaces", () => {
  const surface = (theme?: "dark" | "light") => {
    const outer = document.createElement("div");
    if (theme) outer.setAttribute("data-theme", theme);
    const inner = document.createElement("span");
    outer.append(inner);
    return inner;
  };

  it("finds the dark stretches of the top edge, by the nearest data-theme marker", () => {
    const dark = surface("dark");
    const light = surface();
    expect(darkRanges(1280, () => light)).toEqual([]);
    expect(darkRanges(1280, () => dark)).toEqual([[0, 1280]]);
    expect(darkRanges(1280, (x) => (x < 640 ? dark : light))).toEqual([[0, 640]]);
    expect(darkRanges(1280, (x) => (x >= 320 && x < 960 ? dark : null))).toEqual([[320, 960]]);
    expect(darkRanges(1280, () => surface("light"))).toEqual([]);
  });

  const showOver = (hit: (x: number) => Element | null) => {
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1280 });
    render(<TopLoadingBar />);
    begin();
    advance(SHOW_DELAY_MS);
    advance(20);
  };
  afterEach(() => {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    delete (document.documentElement as { clientWidth?: unknown }).clientWidth;
  });

  it("turns white across a dark surface and stays purple across a light one", () => {
    const dark = surface("dark");
    const light = surface();
    showOver((x) => (x < 640 ? dark : light));
    const segments = bar()!.querySelectorAll<HTMLElement>('[data-surface="dark"]');
    expect(segments).toHaveLength(1);
    expect(segments[0].style.left).toBe("0px");
    expect(segments[0].style.width).toBe("640px");
    expect(segments[0].querySelector(".bg-white")).not.toBeNull();
    expect(bar()!.querySelector(":scope > .bg-primary")).not.toBeNull();
  });

  it("stays purple everywhere on a light page", () => {
    const light = surface();
    showOver(() => light);
    expect(bar()!.querySelector('[data-surface="dark"]')).toBeNull();
    expect(bar()!.querySelector(":scope > .bg-primary")).not.toBeNull();
  });
});

describe("the bar", () => {
  it("stays hidden for quick work, so it never flickers", () => {
    render(<TopLoadingBar />);
    const end = begin();
    advance(SHOW_DELAY_MS - 20);
    end();
    advance(SHOW_DELAY_MS);
    expect(bar()).toBeNull();
  });

  it("shows while work is pending, then completes and hides when it is done", () => {
    render(<TopLoadingBar />);
    const end = begin();
    advance(SHOW_DELAY_MS);
    expect(bar()?.getAttribute("data-state")).toBe("loading");
    advance(5_000);
    expect(bar()).not.toBeNull();
    end();
    advance(SETTLE_MS);
    expect(bar()?.getAttribute("data-state")).toBe("finishing");
    advance(FINISH_MS);
    expect(bar()).toBeNull();
  });

  it("follows measured progress when the work reports it", () => {
    render(<TopLoadingBar />);
    begin();
    advance(SHOW_DELAY_MS);
    act(() => reportLoadingProgress(0.42));
    expect(bar()?.getAttribute("aria-valuenow")).toBe("42");
  });

  it("stays on from the click, through the URL change, until the page's skeleton is replaced", () => {
    const view = render(<TopLoadingBar />);
    act(() => onRouterTransitionStart("/cart", "push"));
    advance(SHOW_DELAY_MS);
    expect(bar()).not.toBeNull();

    nav.pathname = "/cart";
    view.rerender(<><Skeleton className="h-4" /><TopLoadingBar /></>);
    advance(SETTLE_MS * 3);
    expect(bar()?.getAttribute("data-state")).toBe("loading");

    view.rerender(<TopLoadingBar />);
    finish();
    expect(bar()).toBeNull();
    nav.pathname = "/products";
  });
});

describe("saves", () => {
  function Save({ action }: { action: () => Promise<unknown> }) {
    const [pending, start] = useTrackedTransition();
    return <button type="button" onClick={() => start(async () => { await action(); })}>{pending ? "Saving…" : "Save"}</button>;
  }

  it("keep the bar on until the Server Action answers, also when it refuses", async () => {
    let refuse!: (e: Error) => void;
    const action = () => new Promise((_, reject) => { refuse = reject; }).catch(() => undefined);
    render(<><Save action={action} /><TopLoadingBar /></>);

    act(() => screen.getByRole("button").click());
    advance(SHOW_DELAY_MS);
    expect(getLoadingSnapshot().pending).toBe(1);
    expect(bar()).not.toBeNull();

    await act(async () => { refuse(new Error("refused")); });
    expect(getLoadingSnapshot().pending).toBe(0);
    finish();
    expect(bar()).toBeNull();
  });
});

describe("every transition drives the bar", () => {
  const roots = ["app", "components", "hooks", "lib"];
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

  it("no file uses React's useTransition directly; useTrackedTransition reports to the bar", () => {
    const offenders = roots.flatMap(files)
      .filter((path) => path !== join("hooks", "use-loading-bar.ts") && !path.includes(".test."))
      .filter((path) => /\buseTransition\b/.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });
});

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

/**
 * Browser code must never import the database (the build fails on postgres's `fs`, `net` and `tls`). fjdvm/epic-crms#841
 * broke the container build that way: the sign-up form's schema reached the audit helper. This follows every value import
 * from each "use client" file (server actions are a boundary) and fails on a path to lib/db or lib/audit/record.
 */
const root = path.resolve(import.meta.dirname, "..");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(file);
  }
  return out;
};
const resolve = (from: string, spec: string) => {
  const base = spec.startsWith("@/") ? path.join(root, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx"), base]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
};
const source = (file: string) => fs.readFileSync(file, "utf8");
const imports = (file: string) => [...source(file).matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm)]
  .map((match) => resolve(file, match[1] ?? match[2])).filter((found): found is string => found !== null);
const serverOnly = new Set([path.join(root, "lib/db/index.ts"), path.join(root, "lib/audit/record.ts")]);

test("no browser code reaches the database", () => {
  const files = ["app", "components", "lib"].flatMap((dir) => walk(path.join(root, dir)));
  const leaks: string[] = [];
  for (const start of files.filter((file) => /^\s*["']use client["']/.test(source(file)))) {
    const from = new Map<string, string | null>([[start, null]]);
    const queue = [start];
    while (queue.length) {
      const file = queue.shift()!;
      if (serverOnly.has(file)) {
        const chain: string[] = [];
        for (let at: string | null = file; at; at = from.get(at) ?? null) chain.unshift(path.relative(root, at));
        leaks.push(chain.join(" -> "));
        break;
      }
      if (file !== start && /^\s*["']use server["']/.test(source(file))) continue;
      for (const next of imports(file)) if (!from.has(next)) { from.set(next, file); queue.push(next); }
    }
  }
  expect(leaks).toEqual([]);
});

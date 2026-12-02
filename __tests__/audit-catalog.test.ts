import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { ECOMMERCE_ACTIONS } from "@/lib/audit/catalog";

/**
 * fjdvm/epic-crms#841: the audit-logs service refuses an Action it does not list with 400, so an unlisted Action is lost.
 * Every Action the storefront can send must be in the copy of the catalog in lib/audit/catalog.ts (and so in the service).
 * Careers belongs to HRMS and is not scanned.
 */
const root = path.resolve(import.meta.dirname, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "node_modules" && !rel.includes("(careers)") && rel !== "lib/careers") walk(rel, out); }
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const DOTTED = /^[a-z_]+\.[a-z_]+$/;
/** Helpers that take the Action as a plain argument. */
const AUDIT_CALL = /^(recordCustomerAudit|recordAccountAudit|recordJobRun|recordProfileUpdated|queueAudit)$/;
/** Actions built at runtime, with every value they can take. A new template fails until it is listed here. */
const TEMPLATES: Record<string, string[]> = {
  "${}.${}": ["refund.succeeded", "refund.failed", "payout.succeeded", "payout.failed"],
};
/** Files whose `action:` keys are not Audit Events (stock moves, notification kinds, and the like). */
const NOT_AUDIT_FILES = new Set(["lib/orders/stock.ts"]);

type Found = { file: string; action: string };

function scan(): { literals: Found[]; templates: Found[] } {
  const literals: Found[] = [];
  const templates: Found[] = [];
  const collect = (file: string, node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (DOTTED.test(node.text)) literals.push({ file, action: node.text });
    } else if (ts.isTemplateExpression(node)) {
      const shape = node.head.text + node.templateSpans.map((s) => "${}" + s.literal.text).join("");
      // Only Action-shaped templates; descriptions are templates too.
      if (/^[a-z_${}]+\.[a-z_${}]+$/.test(shape)) templates.push({ file, action: shape });
    } else if (ts.isConditionalExpression(node)) {
      collect(file, node.whenTrue);
      collect(file, node.whenFalse);
    } else if (ts.isParenthesizedExpression(node)) collect(file, node.expression);
  };
  for (const file of ["lib", "app"].flatMap((dir) => walk(dir)).filter((f) => !NOT_AUDIT_FILES.has(f))) {
    const source = readFileSync(path.join(root, file), "utf8");
    // Only files that write Audit Events: they name the outbox or the audit helpers.
    if (!/AuditEvent|recordAudit|queueAudit|recordCustomerAudit|recordAccountAudit|recordJobRun|recordProfileUpdated|kind: "audit"/.test(source)) continue;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "action" && !file.startsWith("lib/audit/")) collect(file, node.initializer);
      if (ts.isCallExpression(node)) {
        const callee = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
        if (AUDIT_CALL.test(callee)) for (const arg of node.arguments) collect(file, arg);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { literals, templates };
}

const { literals, templates } = scan();

describe("storefront Audit Event Actions are in the audit-logs catalog", () => {
  it("scans the real source (guards the guard)", () => {
    const actions = literals.map((f) => f.action);
    expect(actions).toContain("customer.signed_in");
    expect(actions).toContain("payment.completed");
    expect(actions).toContain("support_ticket.opened");
    expect(actions).toContain("delivery.status_changed");
  });

  it("every literal Action is listed", () => {
    expect([...new Set(literals.filter((f) => !ECOMMERCE_ACTIONS.has(f.action)).map((f) => `${f.file}: ${f.action}`))]).toEqual([]);
  });

  it("every Action built at runtime is a known template whose values are listed", () => {
    expect([...new Set(templates.map((t) => t.action).filter((shape) => !(shape in TEMPLATES)))]).toEqual([]);
    expect(Object.values(TEMPLATES).flat().filter((action) => !ECOMMERCE_ACTIONS.has(action))).toEqual([]);
  });

  it("refuses the earlier names the service never accepted", () => {
    for (const old of ["registration", "profile_updated", "account_deleted", "order.cancel_request_made"]) expect(ECOMMERCE_ACTIONS.has(old)).toBe(false);
  });
});

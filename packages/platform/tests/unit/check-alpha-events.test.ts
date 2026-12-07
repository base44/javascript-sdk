import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";

const script = path.join(__dirname, "../../scripts/check-alpha-events.mjs");

function check(maturity: Record<string, string>, ...args: string[]) {
  const dir = mkdtempSync(path.join(tmpdir(), "alpha-events-"));
  const module = path.join(dir, "webhooks.events.generated.js");
  writeFileSync(module, `export const WEBHOOK_EVENT_MATURITY = ${JSON.stringify(maturity)};\n`);
  try {
    const stdout = execFileSync(process.execPath, [script, "--module", module, ...args], { encoding: "utf8", stdio: "pipe" });
    return { status: 0, output: stdout };
  } catch (error) {
    const { status, stdout, stderr } = error as { status: number; stdout: string; stderr: string };
    return { status, output: stdout + stderr };
  }
}

describe("check-alpha-events", () => {
  test("passes when no event is alpha", () => {
    const result = check({ "app.created.v1": "beta", "app.published.v1": "ga" });
    expect(result).toEqual({ status: 0, output: "No alpha webhook events in the build (2 event types).\n" });
  });

  test("fails and names every alpha event", () => {
    const result = check({ "app.created.v1": "beta", "app.archived.v1": "alpha", "app.renamed.v1": "alpha" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("::error::The build includes alpha webhook events: app.archived.v1, app.renamed.v1.");
  });

  test("passes with --allow, still naming them", () => {
    const result = check({ "app.archived.v1": "alpha" }, "--allow");
    expect(result).toEqual({ status: 0, output: "::warning::Publishing alpha webhook events, as allowed: app.archived.v1\n" });
  });
});

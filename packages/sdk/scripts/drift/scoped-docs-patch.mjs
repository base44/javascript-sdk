#!/usr/bin/env node
/**
 * Applies the diff between two generated `docs/content` trees (before and after
 * an SDK change) to the published pages in a mintlify-docs checkout: English and
 * every locale mirror. Modified pages only; added or removed pages need the full
 * pipeline (docs.json nav), so they are refused, as is a patch that does not
 * apply cleanly. A copy whose changed pages already match the generated pages
 * exactly (as when they were published by hand with `create-docs-local`) is left
 * alone; when every copy matches, there is nothing to publish.
 *
 * Usage:
 *   node packages/sdk/scripts/drift/scoped-docs-patch.mjs --base <content-dir> --head <content-dir> \
 *     --target <mintlify-docs root> [--apply] [--summary <path>]
 *
 * Exit codes: 0 applied, nothing to apply, or already published; 1 validation/apply failure.
 * When GITHUB_OUTPUT is set, emits `changed` and `files`.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SDK_DOCS_PATH = "developers/references/sdk/docs";
// Never published by the copy pipeline.
const IGNORED = new Set(["README.mdx"]);
const MAX_PATCH_IN_SUMMARY = 20_000;

class PatchError extends Error {}

function parseArgs(argv) {
  const opts = { base: null, head: null, target: null, apply: false, summary: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new PatchError(`${arg} requires a value`);
      return resolve(argv[++i]);
    };
    switch (arg) {
      case "--base": opts.base = next(); break;
      case "--head": opts.head = next(); break;
      case "--target": opts.target = next(); break;
      case "--summary": opts.summary = next(); break;
      case "--apply": opts.apply = true; break;
      default: throw new PatchError(`Unknown argument: ${arg}`);
    }
  }
  for (const k of ["base", "head", "target"]) {
    if (!opts[k]) throw new PatchError(`--${k} is required`);
    if (!existsSync(opts[k]) || !statSync(opts[k]).isDirectory()) throw new PatchError(`--${k} is not a directory: ${opts[k]}`);
  }
  if (!existsSync(join(opts.target, "docs.json"))) throw new PatchError(`${opts.target} has no docs.json; is it a mintlify-docs checkout?`);
  return opts;
}

/** Run git; `okCodes` lists exit codes that are not failures (diff exits 1 on differences). */
function git(args, { cwd, okCodes = [0] } = {}) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    if (okCodes.includes(err.status)) return err.stdout ?? "";
    throw new PatchError(`git ${args.join(" ")} failed (exit ${err.status}):\n${(err.stderr || "").trim()}`);
  }
}

/**
 * Copy both generated trees into one scratch dir as `base/` and `head/` so git
 * sees short relative paths. That fixes the patch headers to `a/base/<file>`
 * and `b/head/<file>`, which `git apply -p2` reduces to `<file>`.
 */
function stageTrees(base, head) {
  const work = mkdtempSync(join(tmpdir(), "scoped-docs-"));
  cpSync(base, join(work, "base"), { recursive: true });
  cpSync(head, join(work, "head"), { recursive: true });
  return work;
}

/** Files that differ between `base/` and `head/` in the scratch dir, as {status, path}. */
function diffTrees(work) {
  const out = git(["diff", "--no-index", "--name-status", "--", "base", "head"], { cwd: work, okCodes: [0, 1] });
  const entries = [];
  for (const line of out.split("\n").filter(Boolean)) {
    const [status, ...paths] = line.split("\t");
    const rel = paths[paths.length - 1].replace(/^(head|base)\//, "");
    if (IGNORED.has(rel)) continue;
    entries.push({ status: status[0], path: rel });
  }
  return entries;
}

function localePrefixes(target) {
  const docs = JSON.parse(readFileSync(join(target, "docs.json"), "utf8"));
  const languages = docs.navigation?.languages;
  if (!Array.isArray(languages) || languages.length === 0) {
    throw new PatchError("docs.json has no navigation.languages; the locale layout this script expects is gone");
  }
  const locales = languages.filter((l) => !l.default).map((l) => l.language);
  if (locales.length === 0) throw new PatchError("docs.json lists no non-default locales; expected mirrors like de/, es/");
  return ["", ...locales.map((l) => `${l}/`)];
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const work = stageTrees(opts.base, opts.head);
  const entries = diffTrees(work);
  const summaryLines = [];
  const emit = (kv) => {
    if (!process.env.GITHUB_OUTPUT) return;
    appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(kv).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  };
  const finish = (text) => {
    if (opts.summary) writeFileSync(opts.summary, text);
    process.stdout.write(text);
  };

  if (entries.length === 0) {
    emit({ changed: "false", files: "" });
    finish("No generated reference page differs between the two SDK states, so there is nothing to publish.\n");
    return 0;
  }

  const notModified = entries.filter((e) => e.status !== "M");
  if (notModified.length > 0) {
    throw new PatchError(
      "This change adds or removes reference pages, which also needs a docs.json nav update. " +
        "Run `npm run create-docs-local` and open that PR by hand instead:\n  " +
        notModified.map((e) => `${e.status} ${e.path}`).join("\n  "),
    );
  }

  // Per-file patch with `a/base/<file>` / `b/head/<file>` headers; `git apply -p2` reduces them to `<file>`.
  const relPatch = entries
    .map((e) => git(["diff", "--no-index", "--", `base/${e.path}`, `head/${e.path}`], { cwd: work, okCodes: [0, 1] }))
    .join("");
  const patchPath = join(work, "changes.patch");
  writeFileSync(patchPath, relPatch);

  const prefixes = localePrefixes(opts.target);
  const label = (prefix) => (prefix ? `\`${prefix.slice(0, -1)}\`` : "English");
  // Exact match only: a patch check can match the new lines somewhere else on the page.
  const matchesHead = (prefix, page) => {
    const published = join(opts.target, `${prefix}${SDK_DOCS_PATH}`, page);
    return existsSync(published) && readFileSync(published, "utf8") === readFileSync(join(work, "head", page), "utf8");
  };
  const pending = [], published = [], failures = [];
  for (const prefix of prefixes) {
    const matching = entries.filter((e) => matchesHead(prefix, e.path)).length;
    if (matching === entries.length) {
      published.push(prefix);
      continue;
    }
    // Patching the pages that already match could change a repeated block a second time.
    if (matching > 0) {
      failures.push(`${prefix || "(en)"}: ${matching} of the ${entries.length} pages already match the generated page, the others don't`);
      continue;
    }
    try {
      git(["apply", "--check", "-p2", `--directory=${prefix}${SDK_DOCS_PATH}`, patchPath], { cwd: opts.target });
      pending.push(prefix);
    } catch (err) {
      failures.push(`${prefix || "(en)"}: ${err.message.split("\n").slice(1).join(" ").trim()}`);
    }
  }
  if (failures.length > 0) {
    throw new PatchError(
      "The change does not apply cleanly to the published docs. The published page probably has " +
        "unpublished drift in the same lines, or some of this change's pages were published by hand and others weren't. " +
        "Regenerate with `npm run create-docs-local` and open that PR by hand.\n  " +
        failures.join("\n  "),
    );
  }

  if (pending.length === 0) {
    emit({ changed: "false", files: "" });
    finish(`The published pages already match this change (${prefixes.map(label).join(", ")}), so there is nothing to publish.\n`);
    return 0;
  }

  if (opts.apply) {
    for (const prefix of pending) {
      git(["apply", "-p2", `--directory=${prefix}${SDK_DOCS_PATH}`, patchPath], { cwd: opts.target });
    }
    const touched = git(["status", "--porcelain", "--", SDK_DOCS_PATH, `*/${SDK_DOCS_PATH}/*`], { cwd: opts.target })
      .split("\n").filter(Boolean).length;
    const expected = entries.length * pending.length;
    if (touched !== expected) {
      throw new PatchError(`Expected ${expected} modified files after applying (${entries.length} page(s) x ${pending.length} locale dirs), found ${touched}`);
    }
  }

  emit({ changed: "true", files: entries.map((e) => e.path).join(",") });
  summaryLines.push(`**Pages changed (${entries.length}):**`);
  for (const e of entries) summaryLines.push(`- \`${SDK_DOCS_PATH}/${e.path}\``);
  summaryLines.push("");
  summaryLines.push(`Applied to ${pending.map(label).join(", ")}. Only the lines this SDK change produced are included; other unpublished reference drift is left alone.`);
  if (published.length > 0) summaryLines.push("", `Already on the published pages, so left alone: ${published.map(label).join(", ")}.`);
  summaryLines.push("");
  summaryLines.push(`<details><summary>Change applied to ${pending.length === prefixes.length ? "each copy" : "each of those copies"}</summary>`);
  summaryLines.push("");
  summaryLines.push("~~~~diff");
  summaryLines.push(relPatch.length > MAX_PATCH_IN_SUMMARY ? relPatch.slice(0, MAX_PATCH_IN_SUMMARY) + "\n... (truncated)" : relPatch.trimEnd());
  summaryLines.push("~~~~");
  summaryLines.push("");
  summaryLines.push("</details>");
  finish(summaryLines.join("\n") + "\n");
  if (!opts.apply) console.error("dry run: pass --apply to write into the target");
  return 0;
}

// Only run as a CLI when executed directly, so tests can import the functions.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main());
  } catch (err) {
    if (err instanceof PatchError) {
      console.error(`error: ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
}

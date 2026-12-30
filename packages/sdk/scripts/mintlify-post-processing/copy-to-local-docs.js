#!/usr/bin/env node

/**
 * Local docs copy script - copies SDK docs to a local mintlify-docs repo.
 * 
 * Usage:
 *   node copy-to-local-docs.js [--target <path-to-mintlify-docs>]
 * 
 * Options:
 *   --target <path>  Path to the mintlify-docs repo. Defaults to ../mintlify-docs
 *                    (assumes both repos are in the same parent folder)
 * 
 * Examples:
 *   node copy-to-local-docs.js
 *   node copy-to-local-docs.js --target ~/Projects/mintlify-docs
 *   npm run copy-docs-local
 *   npm run copy-docs-local -- --target ~/Projects/mintlify-docs
 */

import fs from "fs";
import path from "path";
import { packagePaths } from "./package-paths.js";

console.debug = () => {}; // Disable debug logging. Comment this out to enable debug logging.

const { docsDir, configDir, target: TARGET } = packagePaths();
const DOCS_SOURCE_PATH = path.join(docsDir, "content");
const CATEGORY_MAP_PATH = path.join(configDir, "category-map.json");

// Default: assume mintlify-docs is a sibling directory to javascript-sdk
const SDK_ROOT = path.join(import.meta.dirname, "../..");
const DEFAULT_TARGET = path.join(SDK_ROOT, "../../../mintlify-docs");

function parseArgs() {
  const args = process.argv.slice(2);
  let target = DEFAULT_TARGET;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if ((arg === "--target" || arg === "-t") && i + 1 < args.length) {
      target = args[++i];
      // Expand ~ to home directory
      if (target.startsWith("~")) {
        target = path.join(process.env.HOME, target.slice(1));
      }
      // Resolve to absolute path
      target = path.resolve(target);
    }

    if (arg === "--help" || arg === "-h") {
      console.log(`
Local docs copy script - copies SDK docs to a local mintlify-docs repo.

Usage:
  node copy-to-local-docs.js [--target <path-to-mintlify-docs>]

Options:
  --target, -t <path>  Path to the mintlify-docs repo. 
                       Defaults to ../mintlify-docs (sibling directory)
  --package-dir <dir>  Package to copy the docs of. Defaults to packages/sdk.
  --help, -h           Show this help message

Examples:
  node copy-to-local-docs.js
  node copy-to-local-docs.js --target ~/Projects/mintlify-docs
  npm run copy-docs-local
  npm run copy-docs-local -- --target ~/Projects/mintlify-docs
`);
      process.exit(0);
    }
  }

  return { target };
}

// Target location within mintlify-docs for the reference docs
const SDK_DOCS_TARGET_PATH = TARGET.path;

function scanSdkDocs(sdkDocsDir) {
  const result = {};

  // Get a list of all the subdirectories in the sdkDocsDir
  const subdirectories = fs
    .readdirSync(sdkDocsDir)
    .filter((file) => fs.statSync(path.join(sdkDocsDir, file)).isDirectory());
  console.log(`Subdirectories: ${subdirectories}`);

  for (const subdirectory of subdirectories) {
    const subdirectoryPath = path.join(sdkDocsDir, subdirectory);
    const files = fs
      .readdirSync(subdirectoryPath)
      .filter((file) => file.endsWith(".mdx"));
    result[subdirectory] = files.map((file) => path.basename(file, ".mdx"));
  }
  return result;
}

function updateDocsJson(repoDir, sdkFiles) {
  const docsJsonPath = path.join(repoDir, "docs.json");
  let categoryMap = {};
  try {
    categoryMap = JSON.parse(fs.readFileSync(CATEGORY_MAP_PATH, "utf8"));
  } catch (e) {
    console.error(`Error: Category map file not found: ${CATEGORY_MAP_PATH}`);
    process.exit(1);
  }

  console.log(`Reading docs.json from ${docsJsonPath}...`);
  const docsContent = fs.readFileSync(docsJsonPath, "utf8");
  const docs = JSON.parse(docsContent);

  // Build the SDK Reference groups. `prefix` is "" for the default (English)
  // language and "<locale>/" for every other locale. The generated reference
  // mdx is English-only, but each locale gets its OWN prefixed page paths
  // (e.g. es/developers/references/sdk/docs/...) pointing at English-content
  // copies written into that locale's directory. UNIQUE per-locale paths are
  // essential: pointing multiple locales at the same un-prefixed English path
  // creates duplicate page records and makes Mintlify emit each SDK page N times
  // in llms-full.txt. They also make the language switcher resolve to the
  // in-locale SDK page instead of falling back to the Documentation tab.
  const basePath = SDK_DOCS_TARGET_PATH;

  const buildSdkReferencePages = (prefix) => {
    const groupMap = new Map(); // group name -> pages array
    const addToGroup = (groupName, pages) => {
      if (!groupName || pages.length === 0) return;
      if (!groupMap.has(groupName)) groupMap.set(groupName, []);
      groupMap.get(groupName).push(...pages);
    };
    const p = (kind, file) => `${prefix}${basePath}/${kind}/${file}`;

    // Groups follow the category map's key order. A key that names one page, such as
    // "functions/useChat", moves that page out of its kind's group into its own.
    const pageGroups = Object.entries(categoryMap).filter(([key]) => key.includes("/"));
    const movedPages = new Set(pageGroups.map(([key]) => key));
    for (const [kind, group] of Object.entries(categoryMap)) {
      if (kind.includes("/")) {
        const [pageKind, file] = kind.split("/");
        if (sdkFiles[pageKind]?.includes(file)) addToGroup(group, [p(pageKind, file)]);
        continue;
      }
      const files = (sdkFiles[kind] ?? []).filter((f) => !movedPages.has(`${kind}/${f}`));
      if (files.length > 0) addToGroup(group, files.map((f) => p(kind, f)));
    }

    // An optional "groupOrder" list sets the order of the groups it names. Groups it doesn't
    // name keep their order, after the named ones. Keep in sync with generateDocsJson.
    const order = Array.isArray(categoryMap.groupOrder) ? categoryMap.groupOrder : [];
    const rank = ([group]) => (order.includes(group) ? order.indexOf(group) : order.length);
    return Array.from(groupMap.entries()).sort((a, b) => rank(a) - rank(b)).map(([group, pages]) => ({
      group,
      expanded: false,
      // Sort by basename, not full path: a plain .sort() groups all
      // "interfaces/..." entries before "type-aliases/..." entries (since
      // "i" < "t"), instead of interleaving both kinds alphabetically by
      // module name. Keep in sync with the same fix in
      // file-processing/file-processing.js's generateDocsJson.
      pages: pages.sort((a, b) => a.split("/").pop().localeCompare(b.split("/").pop())),
    }));
  };

  // docs.json supports three navigation shapes we've seen in the wild:
  //   1. top-level tabs (legacy)                navigation.tabs
  //   2. top-level tabs with dropdowns/anchors  navigation.tabs[].dropdowns | .anchors
  //   3. i18n layout (current)                  navigation.languages[].tabs[]...
  // We iterate per language so we know each one's locale prefix, and only touch
  // the SDK Reference group WITHIN that language (matched by its own prefixed
  // sdk/docs paths). The translated group/subgroup labels are preserved.
  const languageEntries = docs.navigation.languages
    ? docs.navigation.languages.map((l) => ({
        prefix: l.default ? "" : `${l.language}/`,
        tabs: l.tabs,
      }))
    : [{ prefix: "", tabs: docs.navigation.tabs }];

  if (languageEntries.every((e) => !e.tabs)) {
    console.error("Could not find navigation.tabs or navigation.languages in docs.json");
    process.exit(1);
  }

  let updatedCount = 0;
  for (const { prefix, tabs } of languageEntries) {
    if (!Array.isArray(tabs)) continue;
    const localePathPrefix = `${prefix}${basePath}/`;
    const groupReferencesSdkDocs = (group) =>
      JSON.stringify(group).includes(localePathPrefix);
    const isGroup = (node) => node !== null && typeof node === "object" && "group" in node;
    // The reference group holds the generated subgroups, and those hold only pages.
    const holdsOnlyPagesInSubgroups = (group) =>
      (group.pages ?? []).every(
        (page) => !isGroup(page) || (page.pages ?? []).every((leaf) => !isGroup(leaf))
      );
    // The nav can nest the reference group inside a group per SDK, as the SDKs dropdown does,
    // so look through the groups that wrap it.
    const findReferenceGroup = (groups) => {
      for (const group of groups) {
        if (!isGroup(group) || !groupReferencesSdkDocs(group)) continue;
        if (holdsOnlyPagesInSubgroups(group)) return group;
        const nested = findReferenceGroup(group.pages ?? []);
        if (nested) return nested;
      }
      return null;
    };
    const sdkReferencePages = buildSdkReferencePages(prefix);

    for (const tab of tabs) {
      const sdkAnchor =
        tab.dropdowns?.find((d) => d.dropdown === TARGET.dropdown) ??
        tab.anchors?.find((a) => a.anchor === TARGET.dropdown);
      if (!sdkAnchor?.groups) continue;

      let existing = findReferenceGroup(sdkAnchor.groups);
      if (!existing && TARGET.group) {
        existing = { group: TARGET.group, icon: TARGET.icon, pages: [] };
        sdkAnchor.groups.push(existing);
      }
      if (!existing) continue;

      // Preserve existing subgroup labels (translated per locale). A subgroup keeps the label
      // of the existing subgroup that already holds one of its pages, so a new subgroup
      // added between others doesn't take a neighbor's label. A subgroup with no pages
      // there yet falls back to the English category-map label.
      const existingSubgroups = Array.isArray(existing.pages) ? existing.pages : [];
      const labelFor = (g) =>
        existingSubgroups.find((s) => (s.pages ?? []).some((page) => g.pages.includes(page)))?.group ?? g.group;
      const localizedPages = sdkReferencePages.map((g) => ({ ...g, group: labelFor(g) }));

      existing.icon = existing.icon ?? "brackets-curly";
      existing.expanded = true;
      existing.pages = localizedPages;
      updatedCount++;
    }
  }

  if (updatedCount === 0) {
    console.error(
      "Could not find any SDK Reference navigation group to update (looked for groups whose pages reference '/sdk/docs/')"
    );
    process.exit(1);
  }

  // Write updated docs.json
  console.log(`Writing updated docs.json to ${docsJsonPath} (${updatedCount} locale(s))...`);
  fs.writeFileSync(docsJsonPath, JSON.stringify(docs, null, 2) + "\n", "utf8");

  console.log("Successfully updated docs.json");
}

function main() {
  const { target } = parseArgs();

  console.log(`Source: ${DOCS_SOURCE_PATH}`);
  console.log(`Target: ${target}`);

  // Validate source exists
  if (
    !fs.existsSync(DOCS_SOURCE_PATH) ||
    !fs.statSync(DOCS_SOURCE_PATH).isDirectory()
  ) {
    console.error(`Error: docs directory does not exist: ${DOCS_SOURCE_PATH}`);
    console.error("Have you run 'npm run create-docs' first?");
    process.exit(1);
  }

  // Validate target exists and looks like a mintlify-docs repo
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    console.error(`Error: target directory does not exist: ${target}`);
    process.exit(1);
  }

  const docsJsonPath = path.join(target, "docs.json");
  if (!fs.existsSync(docsJsonPath)) {
    console.error(
      `Error: docs.json not found in ${target}. Is this a mintlify-docs repo?`
    );
    process.exit(1);
  }

  try {
    // Remove the existing SDK docs directory at the new location
    const sdkDocsTarget = path.join(target, SDK_DOCS_TARGET_PATH);
    if (fs.existsSync(sdkDocsTarget)) {
      console.log(`Removing existing SDK docs directory at ${SDK_DOCS_TARGET_PATH}...`);
      fs.rmSync(sdkDocsTarget, { recursive: true, force: true });
    }

    // Ensure parent directories exist
    fs.mkdirSync(sdkDocsTarget, { recursive: true });

    // Copy the docs directory to the target
    console.log(`Copying docs to ${sdkDocsTarget}...`);
    fs.cpSync(DOCS_SOURCE_PATH, sdkDocsTarget, { recursive: true });

    // Remove README.mdx - it's not used in the docs navigation
    const readmePath = path.join(sdkDocsTarget, "README.mdx");
    if (fs.existsSync(readmePath)) {
      fs.rmSync(readmePath, { force: true });
    }

    // Mirror the English reference into every non-default locale directory as
    // English-content copies (see reference-i18n.json, mode "english-copy").
    // The switcher needs a real page at each locale-prefixed path; the content
    // stays English so there is no translation drift on regeneration. Mintlify
    // translation must be disabled for these paths (dashboard exclusion).
    const docsForLocales = JSON.parse(fs.readFileSync(docsJsonPath, "utf8"));
    const locales = (docsForLocales.navigation?.languages ?? [])
      .filter((l) => !l.default)
      .map((l) => l.language);
    for (const locale of locales) {
      const localeTarget = path.join(target, locale, SDK_DOCS_TARGET_PATH);
      fs.rmSync(localeTarget, { recursive: true, force: true });
      fs.mkdirSync(localeTarget, { recursive: true });
      fs.cpSync(DOCS_SOURCE_PATH, localeTarget, { recursive: true });
      const localeReadme = path.join(localeTarget, "README.mdx");
      if (fs.existsSync(localeReadme)) fs.rmSync(localeReadme, { force: true });
    }
    if (locales.length > 0) {
      console.log(`Mirrored SDK reference into ${locales.length} locale(s): ${locales.join(", ")}`);
    }

    // Scan the sdk-docs directory
    const sdkFiles = scanSdkDocs(sdkDocsTarget);
    console.debug(`SDK files: ${JSON.stringify(sdkFiles, null, 2)}`);

    // Update the docs.json file
    updateDocsJson(target, sdkFiles);

    // Also remove the old sdk-docs location if it exists (migration cleanup)
    const oldSdkDocsLocation = path.join(target, "sdk-docs");
    if (fs.existsSync(oldSdkDocsLocation)) {
      console.log(`Removing old sdk-docs directory at root level...`);
      fs.rmSync(oldSdkDocsLocation, { recursive: true, force: true });
    }

    console.log("\n✅ Successfully copied SDK docs to local mintlify-docs repo");
    console.log(`   Target: ${SDK_DOCS_TARGET_PATH}`);
    console.log(`\nTo preview the docs, run 'mintlify dev' in ${target}`);
  } catch (e) {
    console.error(`Error: Failed to copy docs: ${e}`);
    process.exit(1);
  }
}

main();

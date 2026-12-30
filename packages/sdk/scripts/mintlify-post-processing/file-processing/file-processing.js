#!/usr/bin/env node

/**
 * Post-processing script for TypeDoc-generated MDX files
 *
 * TypeDoc now emits .mdx files directly, so this script:
 * 1. Processes links to make them Mintlify-compatible
 * 2. Removes files for linked types that should be suppressed
 * 3. Cleans up the temporary linked types tracking file
 * 4. Generates docs.json with navigation structure
 * 5. Copies styling.css to docs directory
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { packagePaths } from "../package-paths.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { docsDir: DOCS_DIR, configDir: CONFIG_DIR } = packagePaths();
const CONTENT_DIR = path.join(DOCS_DIR, "content");
const LINKED_TYPES_FILE = path.join(CONTENT_DIR, ".linked-types.json");
const TEMPLATE_PATH = path.join(__dirname, "docs-json-template.json");
const STYLING_CSS_PATH = path.join(__dirname, "styling.css");
const CATEGORY_MAP_PATH = path.join(CONFIG_DIR, "category-map.json");
const TYPES_TO_EXPOSE_PATH = path.join(CONFIG_DIR, "types-to-expose.json");
const TYPES_TO_DELETE_PATH = path.join(CONFIG_DIR, "types-to-delete-after-processing.json");
const APPENDED_ARTICLES_PATH = path.join(CONFIG_DIR, "appended-articles.json");
const METHOD_ORDER_PATH = path.join(CONFIG_DIR, "method-order.json");
const OVERLOAD_PRESENTATION_PATH = path.join(CONFIG_DIR, "overload-presentation.json");
const PAGE_SECTIONS_PATH = path.join(CONFIG_DIR, "page-sections.json");

// Controlled via env var so we can re-enable Panel injection when needed.
const PANELS_ENABLED = process.env.MINTLIFY_INCLUDE_PANELS === "true";

/**
 * Converts a PascalCase module name to kebab-case.
 * E.g., "AgentsModule" -> "agents", "AppLogsModule" -> "app-logs"
 *
 * @param {string} name - The PascalCase name (e.g., "AgentsModule")
 * @returns {string | null} - The kebab-case name, or null if not a module name
 */
function deriveModuleRename(name) {
  if (!name.endsWith("Module")) {
    return null;
  }

  // Remove "Module" suffix
  const withoutModule = name.slice(0, -6);

  // Convert PascalCase to kebab-case
  // Insert hyphen before each capital letter (except the first), then lowercase
  const kebabCase = withoutModule
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase();

  return kebabCase;
}

/**
 * Checks if a name is a module name (ends with "Module") and returns its renamed version.
 * Uses the derived rename algorithm.
 *
 * @param {string} name - The name to check
 * @returns {string | null} - The renamed version, or null if not a module
 */
function getModuleRename(name) {
  return deriveModuleRename(name);
}

/**
 * Checks if a name is a renamed module (kebab-case) and returns its original name.
 *
 * @param {string} name - The kebab-case name to check
 * @returns {string | null} - The original PascalCase module name, or null if not found
 */
function getReverseModuleRename(name) {
  // Convert kebab-case back to PascalCase and add "Module" suffix
  const pascalCase = name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

  return `${pascalCase}Module`;
}

/**
 * Get list of linked type names that should be suppressed
 */
function getLinkedTypeNames() {
  try {
    if (fs.existsSync(LINKED_TYPES_FILE)) {
      const content = fs.readFileSync(LINKED_TYPES_FILE, "utf-8");
      return new Set(JSON.parse(content));
    }
  } catch (e) {
    // If file doesn't exist or can't be read, return empty set
  }
  return new Set();
}

/**
 * Load allow-listed type names that should remain in the docs output
 */
function getTypesToExpose() {
  try {
    const content = fs.readFileSync(TYPES_TO_EXPOSE_PATH, "utf-8");
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed)) {
      throw new Error("types-to-expose.json must be an array of strings");
    }
    return new Set(parsed);
  } catch (e) {
    console.error(
      `Error: Unable to read types-to-expose file: ${TYPES_TO_EXPOSE_PATH}`
    );
    console.error(e.message);
    process.exit(1);
  }
}

/**
 * Process links in a file to make them Mintlify-compatible
 */
function processLinksInFile(filePath) {
  let content = fs.readFileSync(filePath, "utf-8");
  let modified = false;

  // Rename "Type Declaration" to "Type Declarations" (TypeDoc outputs singular)
  if (content.includes("## Type Declaration\n")) {
    content = content.replace(
      "## Type Declaration\n",
      "## Type Declarations\n"
    );
    modified = true;
  }

  // Remove undesirable type-alias definition lines like:
  //   > **IntegrationsModule** = `object` & `object`
  //   > **EntitiesModule** = `TypedEntitiesModule` & `DynamicEntitiesModule`
  //   > **ActorsModule** = `{ [K in AllActorNames]: ... }` & `Record`\<`string`, `ActorClient`\>
  // These appear in type alias files using intersection types and are not useful in docs.
  const typeDefinitionRegex = /^> \*\*\w+Module\*\* = .+\s*$/m;
  if (typeDefinitionRegex.test(content)) {
    content = content.replace(typeDefinitionRegex, "");
    modified = true;
  }

  // Manually add Indexable section if missing for IntegrationsModule
  if (
    filePath.includes("integrations.mdx") &&
    !content.includes("## Indexable")
  ) {
    const indexableSection = `
## Indexable

\\[\`packageName\`: \`string\`\\]: [\`IntegrationPackage\`](IntegrationPackage)

Access to additional integration packages.
`;
    // Append it before the "Type Declarations" or "Core" section if possible, or just at the end before methods if any
    // Finding a good insertion point
    const typeDeclarationIndex = content.indexOf("## Type Declarations");
    if (typeDeclarationIndex !== -1) {
      content =
        content.slice(0, typeDeclarationIndex) +
        indexableSection +
        "\n" +
        content.slice(typeDeclarationIndex);
      modified = true;
    } else {
      // If no Type Declarations, maybe append after the main description?
      // Look for the first horizontal rule or similar
      const firstHR = content.indexOf("***", 10); // skip first few chars
      if (firstHR !== -1) {
        content =
          content.slice(0, firstHR) +
          indexableSection +
          "\n" +
          content.slice(firstHR);
        modified = true;
      }
    }
  }

  // Remove .md and .mdx extensions from markdown links
  // This handles both relative and absolute paths
  // Regex breakdown:
  // \[([^\]]+)\] : Match [LinkText]
  // \( : Match opening (
  // ([^)]+) : Match path (Group 2)
  // (\.mdx?)? : Optionally match .md or .mdx extension (Group 3), making it optional to catch links that might have already lost extension or never had it if inconsistent
  // \) : Match closing )
  const linkRegex = /\[([^\]]+)\]\(([^)]+?)(\.mdx?)?\)/g;
  let newContent = content.replace(
    linkRegex,
    (match, linkText, linkPath, ext) => {
      modified = true;

      // Check if the link points to a renamed module
      const pathParts = linkPath.split("/");
      const filename = pathParts[pathParts.length - 1];

      // If filename has extension, strip it for checking map
      const nameWithoutExt = filename.replace(/\.mdx?$/, "");

      const moduleRename = getModuleRename(nameWithoutExt);
      if (moduleRename) {
        pathParts[pathParts.length - 1] = moduleRename;
        linkPath = pathParts.join("/");
      }

      // Handle relative links that might be missing context (basic cleanup)
      // e.g. if linkPath is just "entities" but it should be relative

      return `[${linkText}](${linkPath})`;
    }
  );

  // Also check for links that might have already been processed (no extension)
  // or if the above regex missed them (though it matches .mdx?)
  // The regex requires .md or .mdx extension. If links are already extensionless, this won't run.
  // But TypeDoc usually outputs links with extensions.

  if (modified) {
    fs.writeFileSync(filePath, newContent, "utf-8");
    return true;
  }

  return false;
}

/**
 * Renames module files and updates their titles
 */
function performModuleRenames(dir) {
  if (!fs.existsSync(dir)) return;

  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      performModuleRenames(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const nameWithoutExt = path.basename(
        entry.name,
        path.extname(entry.name)
      );

      // Check if it's a renamed file or one that needs renaming
      // e.g. "EntitiesModule" needs renaming. "entities" might need title update.

      let targetName = nameWithoutExt;
      let needsRename = false;

      const moduleRename = getModuleRename(nameWithoutExt);
      if (moduleRename) {
        targetName = moduleRename;
        needsRename = true;
      } else if (nameWithoutExt.match(/^[a-z]+(-[a-z]+)*$/)) {
        // It's already in kebab-case (e.g. "entities", "app-logs"), might be a renamed module
        // Check if we can derive an original module name from it
        const possibleOriginal = getReverseModuleRename(nameWithoutExt);
        if (possibleOriginal) {
          targetName = nameWithoutExt;
        }
      }

      // Process if it needs renaming OR if it looks like a module file (for title updates)
      const isModuleFile = needsRename || nameWithoutExt.match(/^[a-z]+(-[a-z]+)*$/);
      if (isModuleFile) {
        const newPath = path.join(dir, `${targetName}.mdx`); // Always use .mdx

        let content = fs.readFileSync(entryPath, "utf-8");

        // Update title in frontmatter
        const titleRegex = /^title:\s*["']?([^"'\n]+)["']?/m;
        if (titleRegex.test(content)) {
          // Force the title to be the target name
          content = content.replace(titleRegex, `title: "${targetName}"`);
        }

        // Write to new path (if renaming) or overwrite (if just updating title)
        fs.writeFileSync(newPath, content, "utf-8");

        // Delete old file if name is different
        if (entryPath !== newPath) {
          fs.unlinkSync(entryPath);
          console.log(`Renamed module: ${entry.name} -> ${targetName}.mdx`);
        } else {
          // If we just updated the title in place
          // console.log(`Updated title for: ${targetName}`);
        }
      }
    }
  }
}

/**
 * Scan docs content directory and build navigation structure
 */
function scanDocsContent() {
  const result = {
    functions: [],
    interfaces: [],
    classes: [],
    typeAliases: [],
    variables: [],
  };

  const sections = ["functions", "interfaces", "classes", "type-aliases", "variables"];

  for (const section of sections) {
    const sectionDir = path.join(CONTENT_DIR, section);
    if (!fs.existsSync(sectionDir)) continue;

    const files = fs.readdirSync(sectionDir);
    const mdxFiles = files
      .filter((file) => file.endsWith(".mdx"))
      .map((file) => path.basename(file, ".mdx"))
      .sort()
      .map((fileName) => `content/${section}/${fileName}`);

    const key = section === "type-aliases" ? "typeAliases" : section;
    result[key] = mdxFiles;
  }

  return result;
}

/**
 * Get group name for a section, using category map or default
 */
function getGroupName(section, categoryMap) {
  if (categoryMap[section]) {
    return categoryMap[section];
  }

  return section;
}

/**
 * Generate docs.json from template and scanned content
 */
function generateDocsJson(docsContent) {
  const template = JSON.parse(fs.readFileSync(TEMPLATE_PATH, "utf-8"));
  let categoryMap = {};
  try {
    categoryMap = JSON.parse(fs.readFileSync(CATEGORY_MAP_PATH, "utf-8"));
  } catch (e) {
    // If file doesn't exist or can't be read, return empty object
    console.error(`Error: Category map file not found: ${CATEGORY_MAP_PATH}`);
  }

  const groups = [];

  if (docsContent.functions.length > 0 && categoryMap.functions) {
    groups.push({
      group: getGroupName("functions", categoryMap),
      expanded: true,
      pages: docsContent.functions,
    });
  }

  if (docsContent.interfaces.length > 0 && categoryMap.interfaces) {
    groups.push({
      group: getGroupName("interfaces", categoryMap),
      expanded: true,
      pages: docsContent.interfaces,
    });
  }

  if (docsContent.classes.length > 0 && categoryMap.classes) {
    groups.push({
      group: getGroupName("classes", categoryMap),
      expanded: true,
      pages: docsContent.classes,
    });
  }

  if (docsContent.typeAliases.length > 0 && categoryMap["type-aliases"]) {
    // Merge into existing group if name matches
    const groupName = getGroupName("type-aliases", categoryMap);
    // "type-aliases" key in categoryMap is "Modules", so groupName is "Modules".
    const existingGroup = groups.find((g) => g.group === groupName);

    if (existingGroup) {
      existingGroup.pages.push(...docsContent.typeAliases);
      // Sort by basename, not full path: a plain .sort() would group all
      // "interfaces/..." entries before "type-aliases/..." entries (since
      // "i" < "t"), instead of interleaving both kinds alphabetically by
      // module name.
      existingGroup.pages.sort((a, b) =>
        a.split("/").pop().localeCompare(b.split("/").pop())
      );
    } else {
      groups.push({
        group: groupName,
        expanded: true,
        pages: docsContent.typeAliases,
      });
    }
  }

  // Constants, such as APPLE_PURCHASE_SCHEMAS, join their category map group like type aliases.
  if (docsContent.variables.length > 0 && categoryMap.variables) {
    const groupName = getGroupName("variables", categoryMap);
    const existingGroup = groups.find((g) => g.group === groupName);
    if (existingGroup) {
      existingGroup.pages.push(...docsContent.variables);
      existingGroup.pages.sort((a, b) =>
        a.split("/").pop().localeCompare(b.split("/").pop())
      );
    } else {
      groups.push({ group: groupName, expanded: true, pages: docsContent.variables });
    }
  }

  // A category map key that names one page, such as "functions/useChat", moves that page out of
  // its kind's group into its own, after the kind groups.
  for (const [key, groupName] of Object.entries(categoryMap)) {
    if (!key.includes("/") || typeof groupName !== "string") continue;
    for (const group of groups) {
      const index = group.pages.findIndex((page) => page.endsWith(`/${key}`));
      if (index === -1) continue;
      const [page] = group.pages.splice(index, 1);
      const target = groups.find((g) => g.group === groupName) ?? groups[groups.push({ group: groupName, expanded: true, pages: [] }) - 1];
      target.pages.push(page);
    }
  }
  for (let i = groups.length - 1; i >= 0; i--) if (groups[i].pages.length === 0) groups.splice(i, 1);

  // An optional "groupOrder" list in the category map sets the order of the groups it names.
  // Groups it doesn't name keep their order, after the named ones.
  if (Array.isArray(categoryMap.groupOrder)) {
    const rank = (group) => {
      const index = categoryMap.groupOrder.indexOf(group.group);
      return index === -1 ? categoryMap.groupOrder.length : index;
    };
    groups.sort((a, b) => rank(a) - rank(b));
  }

  // Find or create SDK Reference tab
  let sdkTab = template.navigation.tabs.find(
    (tab) => tab.tab === "SDK Reference"
  );
  if (!sdkTab) {
    sdkTab = { tab: "SDK Reference", groups: [] };
    template.navigation.tabs.push(sdkTab);
  }

  sdkTab.groups = groups;

  const docsJsonPath = path.join(DOCS_DIR, "docs.json");
  fs.writeFileSync(
    docsJsonPath,
    JSON.stringify(template, null, 2) + "\n",
    "utf-8"
  );
  console.log(`Generated docs.json`);
}

/**
 * Copy styling.css to docs directory
 */
function copyStylingCss() {
  const targetPath = path.join(DOCS_DIR, "styling.css");
  fs.copyFileSync(STYLING_CSS_PATH, targetPath);
  console.log(`Copied styling.css`);
}

/**
 * Recursively process all MDX files
 */
function isTypeDocPath(relativePath) {
  const normalized = relativePath.split(path.sep).join("/");
  return (
    normalized.startsWith("content/interfaces/") ||
    normalized.startsWith("content/type-aliases/") ||
    normalized.startsWith("content/classes/") ||
    // Also check root level for when fallback processing happens
    normalized.startsWith("interfaces/") ||
    normalized.startsWith("type-aliases/") ||
    normalized.startsWith("classes/")
  );
}

/**
 * Recursively process all MDX files
 */
function processAllFiles(dir, linkedTypeNames, exposedTypeNames) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      processAllFiles(entryPath, linkedTypeNames, exposedTypeNames);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      // Extract the type name from the file path
      // e.g., "docs/interfaces/LoginViaEmailPasswordResponse.mdx" -> "LoginViaEmailPasswordResponse"
      const fileName = path.basename(entryPath, path.extname(entryPath));
      const relativePath = path.relative(DOCS_DIR, entryPath);
      const isTypeDoc = isTypeDocPath(relativePath);

      // Check if exposed. Handle renamed modules by deriving the original name.
      // Use both the raw filename and any potential original name
      // If the filename is kebab-case, it might be a renamed module
      const possibleOriginalModule = fileName.match(/^[a-z]+(-[a-z]+)*$/)
        ? getReverseModuleRename(fileName)
        : null;
      const originalName = possibleOriginalModule || fileName;

      // If it's a renamed module (e.g. "entities"), treat it as exposed if "EntitiesModule" is exposed
      const isRenamedModule = !!possibleOriginalModule;

      const isExposedType =
        !isTypeDoc ||
        exposedTypeNames.has(originalName) ||
        exposedTypeNames.has(fileName) ||
        isRenamedModule;

      // Remove any type doc files that are not explicitly exposed
      if (isTypeDoc && !isExposedType) {
        fs.unlinkSync(entryPath);
        console.log(`Removed (not exposed): ${relativePath}`);
        continue;
      }

      // Remove suppressed linked type files (legacy behavior) as long as they aren't exposed
      if (linkedTypeNames.has(fileName) && !exposedTypeNames.has(fileName)) {
        fs.unlinkSync(entryPath);
        console.log(`Removed (suppressed): ${relativePath}`);
      } else {
        // Process links in the file
        if (processLinksInFile(entryPath)) {
          console.log(`Processed links: ${relativePath}`);
        }
      }
    }
  }
}

function loadAppendedArticlesConfig() {
  try {
    const content = fs.readFileSync(APPENDED_ARTICLES_PATH, "utf-8");
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object") {
      const normalized = {};
      for (const [host, value] of Object.entries(parsed)) {
        if (Array.isArray(value)) {
          normalized[host] = value;
        } else if (typeof value === "string" && value.trim()) {
          normalized[host] = [value];
        }
      }
      return normalized;
    }
  } catch (e) {
    // Missing or invalid config is not fatal; simply skip appends
  }
  return {};
}

function stripFrontMatter(content) {
  if (!content.startsWith("---")) {
    return { title: null, content: content.trimStart() };
  }
  const endIndex = content.indexOf("\n---", 3);
  if (endIndex === -1) {
    return { title: null, content: content.trimStart() };
  }
  const frontMatter = content.slice(0, endIndex + 4);
  const rest = content.slice(endIndex + 4).trimStart();
  const titleMatch = frontMatter.match(/title:\s*["']?([^"'\n]+)["']?/i);
  return {
    title: titleMatch ? titleMatch[1].trim() : null,
    content: rest,
  };
}

function removeFirstPanelBlock(content) {
  const panelStart = content.indexOf("<Panel>");
  const panelEnd = content.indexOf("</Panel>");
  if (panelStart === -1 || panelEnd === -1 || panelEnd < panelStart) {
    return content;
  }
  const before = content.slice(0, panelStart);
  const after = content.slice(panelEnd + "</Panel>".length);
  return (before + after).trimStart();
}

function normalizeHeadings(content) {
  const lines = content.split("\n");
  const headingRegex = /^(#{1,6})\s+(.*)$/;
  let minLevel = Infinity;
  for (const line of lines) {
    const match = line.match(headingRegex);
    if (match) {
      minLevel = Math.min(minLevel, match[1].length);
    }
  }
  if (minLevel === Infinity) {
    return { content: content.trim(), headings: [] };
  }
  const baseLevel = 2; // clamp appended content so its top-level headings render as H2
  const headings = [];
  const adjusted = lines.map((line) => {
    const match = line.match(headingRegex);
    if (!match) {
      return line;
    }
    const originalLevel = match[1].length;
    let newLevel = originalLevel - minLevel + baseLevel;
    newLevel = Math.max(baseLevel, Math.min(6, newLevel));
    const text = match[2].trim();
    headings.push({ text, level: newLevel });
    return `${"#".repeat(newLevel)} ${text}`;
  });
  return { content: adjusted.join("\n").trim(), headings };
}

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/[`~!@#$%^&*()+={}\[\]|\\:;"'<>,.?]/g, "")
    .replace(/\s+/g, "-");
}

function ensurePanelSpacing(content) {
  const panelRegex = /(<Panel>[\s\S]*?)(\n*)(<\/Panel>)/;
  return content.replace(panelRegex, (match, body, newlineSection, closing) => {
    const trimmedBody = body.replace(/\s+$/, "");
    return `${trimmedBody}\n\n${closing}`;
  });
}

function updatePanelWithHeadings(hostContent, headings) {
  if (!PANELS_ENABLED) {
    return hostContent;
  }
  if (!headings || headings.length === 0) {
    return ensurePanelSpacing(hostContent);
  }
  const panelStart = hostContent.indexOf("<Panel>");
  if (panelStart === -1) {
    return ensurePanelSpacing(hostContent);
  }
  const panelEnd = hostContent.indexOf("</Panel>", panelStart);
  if (panelEnd === -1) {
    return ensurePanelSpacing(hostContent);
  }
  const beforePanel = hostContent.slice(0, panelStart);
  const panelBlock = hostContent.slice(panelStart, panelEnd);
  const afterPanel = hostContent.slice(panelEnd);

  const panelLines = panelBlock.split("\n");
  const existingSlugs = new Set();
  const slugMatchRegex = /- \[[^\]]+\]\(#([^)]+)\)/;
  for (const line of panelLines) {
    const match = line.match(slugMatchRegex);
    if (match) {
      existingSlugs.add(match[1]);
    }
  }

  const newEntries = [];
  for (const heading of headings) {
    const text = heading.text.trim();
    if (!text) continue;
    const slug = slugifyHeading(text);
    if (existingSlugs.has(slug)) {
      continue;
    }
    existingSlugs.add(slug);
    newEntries.push(`- [${text}](#${slug})`);
  }

  if (newEntries.length === 0) {
    return ensurePanelSpacing(hostContent);
  }

  const insertion =
    (panelBlock.endsWith("\n") ? "" : "\n") + newEntries.join("\n");
  const updatedPanelBlock = panelBlock + insertion;
  const updatedContent = beforePanel + updatedPanelBlock + afterPanel;
  return ensurePanelSpacing(updatedContent);
}

// A renamed module's page is titled with its slug, so pass `heading` to title its section with
// the interface name instead, which page-sections.json `typesWithOwnMethods` can then rename.
function prepareAppendedSection(appendPath, heading = null) {
  const rawContent = fs.readFileSync(appendPath, "utf-8");
  const { title: frontMatterTitle, content: withoutFrontMatter } = stripFrontMatter(rawContent);
  const title = heading ?? frontMatterTitle;
  const withoutPanel = removeFirstPanelBlock(withoutFrontMatter);
  const { content: normalizedContent, headings } =
    normalizeHeadings(withoutPanel);
  const fileTitle =
    title || path.basename(appendPath, path.extname(appendPath));
  const sectionHeading = `## ${fileTitle.trim()}`;
  const trimmedContent = normalizedContent ? `\n\n${normalizedContent}` : "";
  const section = `${sectionHeading}${trimmedContent}\n`;
  const headingList = [{ text: fileTitle.trim(), level: 2 }, ...headings];
  return { section, headings: headingList };
}

function applyAppendedArticles(appendedArticles, inlinedTypeNames = new Set()) {
  const hosts = Object.keys(appendedArticles);
  if (hosts.length === 0) {
    return;
  }

  for (const hostKey of hosts) {
    const appendList = appendedArticles[hostKey];
    if (!Array.isArray(appendList) || appendList.length === 0) {
      continue;
    }

    // Check if host was renamed (derives rename automatically for *Module names)
    let effectiveHostKey = hostKey;
    const pathParts = hostKey.split("/");
    const hostName = pathParts[pathParts.length - 1];
    const hostModuleRename = getModuleRename(hostName);
    if (hostModuleRename) {
      pathParts[pathParts.length - 1] = hostModuleRename;
      effectiveHostKey = pathParts.join("/");
    }

    const hostPath = path.join(CONTENT_DIR, `${effectiveHostKey}.mdx`);
    if (!fs.existsSync(hostPath)) {
      // Try checking if it exists as .md just in case, though we standardized on .mdx
      console.warn(
        `Warning: Host article not found for append: ${hostKey} (checked ${effectiveHostKey}.mdx)`
      );
      continue;
    }

    let hostContent = fs.readFileSync(hostPath, "utf-8");
    let combinedSections = "";
    const collectedHeadings = PANELS_ENABLED ? [] : null;
    const mergedTypeNames = [];

    for (const appendKey of appendList) {
      // Check if appended file was renamed (derives rename automatically for *Module names)
      let effectiveAppendKey = appendKey;
      const appendParts = appendKey.split("/");
      const appendName = appendParts[appendParts.length - 1];
      // Its values are in the fields that use it, so it gets no section of its own.
      if (inlinedTypeNames.has(appendName)) continue;
      mergedTypeNames.push(appendName);
      const appendModuleRename = getModuleRename(appendName);
      if (appendModuleRename) {
        appendParts[appendParts.length - 1] = appendModuleRename;
        effectiveAppendKey = appendParts.join("/");
      }

      // Try looking in CONTENT_DIR with .mdx (default)
      let appendPath = path.join(CONTENT_DIR, `${effectiveAppendKey}.mdx`);
      let foundExtension = ".mdx";

      if (!fs.existsSync(appendPath)) {
        // Try .md in CONTENT_DIR
        appendPath = path.join(CONTENT_DIR, `${effectiveAppendKey}.md`);
        foundExtension = ".md";

        if (!fs.existsSync(appendPath)) {
          // Try looking in DOCS_DIR directly (for un-moved files)
          // Assuming the key (e.g. interfaces/EntityHandler) is relative to DOCS_DIR too
          appendPath = path.join(DOCS_DIR, `${effectiveAppendKey}.mdx`);
          foundExtension = ".mdx";

          if (!fs.existsSync(appendPath)) {
            appendPath = path.join(DOCS_DIR, `${effectiveAppendKey}.md`);
            foundExtension = ".md";

            if (!fs.existsSync(appendPath)) {
              console.warn(
                `Warning: Appended article not found: ${appendKey} (checked content/ and docs/ roots)`
              );
              continue;
            }
          }
        }
      }

      const { section, headings } = prepareAppendedSection(
        appendPath,
        appendModuleRename ? appendName : null
      );
      combinedSections += `\n\n${section}`;
      if (PANELS_ENABLED && collectedHeadings) {
        collectedHeadings.push(...headings);
      }

      try {
        fs.unlinkSync(appendPath);
        console.log(
          `Appended ${effectiveAppendKey}${foundExtension} -> ${effectiveHostKey}.mdx`
        );
      } catch (e) {
        console.warn(
          `Warning: Unable to remove appended article ${effectiveAppendKey}${foundExtension}`
        );
      }
    }

    if (!combinedSections) {
      continue;
    }

    hostContent = hostContent.trimEnd() + combinedSections + "\n";
    hostContent = updatePanelWithHeadings(hostContent, collectedHeadings);

    // An appended module links back to the host's methods by the host's type name, which is
    // this page too.
    const linkedTypeNames = hostModuleRename ? [hostName, ...mergedTypeNames] : mergedTypeNames;
    hostContent = linkMergedTypesInPage(hostContent, linkedTypeNames);
    fs.writeFileSync(hostPath, hostContent, "utf-8");
  }
}

/**
 * Types merged onto a page no longer have their own file, so any link that still points at one —
 * a `{@link Type.member}` cross-reference TypeDoc resolved to `.../Type.mdx#member`, or a plain
 * `{@link Type}` resolved to `.../Type` with no fragment at all — now 404s. Rewrites every such
 * link to a same-page anchor: `#member` when TypeDoc kept a fragment, otherwise
 * `#<lowercased type name>` (Mintlify's own heading slug for a single-word PascalCase heading has
 * no inserted hyphens).
 */
function linkMergedTypesInPage(content, typeNames) {
  for (const typeName of typeNames) {
    // A renamed module's links already use its slug, such as `service-role-payments`.
    const rename = getModuleRename(typeName);
    const linkRegex = new RegExp(
      `\\]\\((?:\\.\\./(?:interfaces|type-aliases|classes|functions|variables)/)?(?:${typeName}${rename ? `|${rename}` : ""})(?:\\.mdx|\\.md)?(#[\\w-]*)?\\)`,
      "g"
    );
    content = content.replace(
      linkRegex,
      (_match, anchor) => `](${anchor || `#${typeName.toLowerCase()}`})`
    );
  }
  return content;
}

/**
 * Clean up method signatures and type parameter sections:
 * 1. Replace truncated generics (e.g., Pick<..., ...> → Pick<T, K>)
 * 2. Simplify resolved keyof constraints (string | number | symbol → keyof T)
 * 3. Break long signature lines into multi-line blockquote format
 * 4. Remove method-level Type Parameters sections (redundant with signature + param docs)
 * 4b. Remove page-level ## Type Parameters sections (not useful in docs)
 * 5. Clean up broken function-return-type sections (e.g., () => void returns)
 * 7. Simplify field-selection generics: remove \<K\> from signatures, Pick<T,K> → T, K[] → (keyof T)[]
 */
function cleanupSignatures(content) {
  let modified = false;

  // Fix 7: Simplify field-selection generic K out of signatures.
  // K is a TypeScript implementation detail for field selection (Pick<T, K>).
  // In docs it's confusing — replace with clearer types.

  // 7a: Annotate \<`K`\> with its constraint → \<`K extends keyof T`\>
  if (content.includes("\\<`K`\\>")) {
    content = content.replace(/\\<`K`\\>/g, "\\<`K extends keyof T`\\>");
    modified = true;
  }

  // 7b: Expand truncated `Pick`\<..., ...\> to `Pick`\<`T`, `K`\>
  if (content.includes("`Pick`\\<..., ...\\>")) {
    content = content.replace(/`Pick`\\<\.\.\., \.\.\.\\>/g, "`Pick`\\<`T`, `K`\\>");
    modified = true;
  }

  // 7c: Replace type="K[]" with type="(keyof T)[]" in ParamField elements
  if (content.includes('type="K[]"')) {
    content = content.replace(/type="K\[\]"/g, 'type="(keyof T)[]"');
    modified = true;
  }

  // 7d: Expand truncated `EntityPage`\<...\[...\]\> to `EntityPage`\<`T`\[`K`\]\>.
  // Same class of bug as 7b (TypeDoc truncates a generic it can't fully render),
  // but for an indexed access type (T[K], from the list()/filter() overload that
  // returns distinct field values) instead of Pick<T, K>.
  if (content.includes("EntityPage`\\<...\\[...\\]\\>")) {
    // The link href can be the bare un-linked form, the original un-rewritten
    // `(EntityPage)`, or the same-page `(#entitypage)` anchor the merged-link
    // rewrite above produces — match any of them and leave the href alone.
    content = content.replace(
      /(`EntityPage`|\[`EntityPage`\]\([^)]*\))\\<\.\.\.\\\[\.\.\.\\\]\\>/g,
      "$1\\<`T`\\[`K`\\]\\>"
    );
    modified = true;
  }

  // 7e: Expand truncated `(keyof T & string) | (keyof T & string)[]` (and the
  // bare `keyof T & string` form). TypeDoc can't render this union-of-an-
  // intersection-with-its-own-array-form and truncates it in both ParamField
  // type attributes and inline property signatures.
  if (content.includes('type="any & string | ... & ...[]"')) {
    content = content.replace(
      /type="any & string \| \.\.\. & \.\.\.\[\]"/g,
      'type="(keyof T & string) | (keyof T & string)[]"'
    );
    modified = true;
  }
  if (content.includes('type="... & ..."')) {
    content = content.replace(/type="\.\.\. & \.\.\."/g, 'type="keyof T & string"');
    modified = true;
  }
  if (content.includes("keyof ... & `string` | ... & ...[]")) {
    content = content.replace(
      /keyof \.\.\. & `string` \| \.\.\. & \.\.\.\[\]/g,
      "(keyof `T` & `string`) | (keyof `T` & `string`)[]"
    );
    modified = true;
  }
  if (content.includes("**field**: ... & ...")) {
    content = content.replace(
      /\*\*field\*\*: \.\.\. & \.\.\./g,
      "**field**: keyof `T` & `string`"
    );
    modified = true;
  }
  if (content.includes("**countDistinct**: keyof ... & `string`")) {
    content = content.replace(
      /\*\*countDistinct\*\*: keyof \.\.\. & `string`/g,
      "**countDistinct**: keyof `T` & `string`"
    );
    modified = true;
  }

  // 7f: Expand truncated EntityFilterQuery declaration and its $and/$or/$nor
  // fields. TypeDoc can't fully render the mapped type `{ [K in keyof T]?:
  // EntityFilterValue<T[K]> }` or the self-referential `EntityFilterQuery<T>[]`
  // array fields, and truncates both to `(...)`.
  if (content.includes("{ [K in keyof (...)]?: EntityFilterValue<(...)> }")) {
    content = content.replace(
      /\{ \[K in keyof \(\.\.\.\)\]\?: EntityFilterValue<\(\.\.\.\)> \}/g,
      "{ [K in keyof T]?: EntityFilterValue<T[K]> }"
    );
    modified = true;
  }
  if (content.includes('**$and**: ...[]')) {
    // Must stay inside backticks with escaped angle brackets, matching how
    // every other generic shows up in these signature lines (e.g.
    // `Record`\<`string`, `any`\>[]) — raw `<T>` outside a code span is
    // unclosed JSX as far as the MDX parser is concerned and breaks the
    // whole page.
    content = content.replace(
      /\*\*(\$and|\$or|\$nor)\*\*: \.\.\.\[\]/g,
      "**$1**: `EntityFilterQuery`\\<`T`\\>[]"
    );
    modified = true;
  }

  // 7g: Fix nested inline property breakdowns (e.g. the Accordion under
  // aggregate()'s "spec", or dateBucket's own nested properties). When an
  // interface parameter's own properties get expanded inline this way, our
  // parameters-parsing code re-parses the already-rendered markdown rather
  // than reading the original comment, and for a `keyof T & string` field it
  // drops any {@linkcode} link entirely and mis-resolves the type to
  // `any & string`. Patch both symptoms directly rather than the parser.
  if (content.includes("matching EntityFilterQuery. Defaults to all records.")) {
    content = content.replace(
      /matching EntityFilterQuery\. Defaults to all records\./g,
      "matching [`EntityFilterQuery`](#entityfilterquery). Defaults to all records."
    );
    modified = true;
  }
  if (content.includes('type="any & string"')) {
    content = content.replace(
      /(<ParamField body="\w+" type=")any & string(")/g,
      "$1keyof T & string$2"
    );
    modified = true;
  }

  // 7h: Expand `Promise<Pick<..., ...>[]>` (list()/filter()'s legacy array
  // overload). The nested generic (Promise wrapping a Pick that TypeDoc
  // already can't render fully) defeats extractSignatureInfo's single-level
  // regex, which falls back to TypeDoc's own `Pick<..., ...>` truncation
  // crammed into one code span instead of the usual per-identifier backtick
  // style every other signature on the page uses.
  if (content.includes("`Promise<Pick\\<..., ...\\>[]>`")) {
    content = content.replace(
      /`Promise<Pick\\<\.\.\., \.\.\.\\>\[\]>`/g,
      "`Promise`\\<`Pick`\\<`T`, `K`\\>[]\\>"
    );
    modified = true;
  }

  // Fix 5: Clean up broken function-return-type patterns.
  // When a method returns a function (e.g., () => void), TypeDoc generates a stray
  // function signature and an empty Accordion in the Returns section. Remove them.
  // Pattern: "> (): `void`" followed by empty Accordion with "Returns" ResponseField.
  content = content.replace(
    /\n> \(\): `void`\n\n<Accordion title="Properties">\n\n<ResponseField name="Returns" type="void" required>\n\n<\/ResponseField>\n<\/Accordion>\n/g,
    () => {
      modified = true;
      return "\n";
    }
  );

  // Fix 6: Clean up truncated EntityRecord mapped type signature.
  // TypeDoc renders `EntityTypeRegistry[K]` as `(...)[(...)]`.
  content = content.replace(
    /\(\.\.\.\)\[\(\.\.\.\)\]\s*&\s*ServerEntityFields/g,
    () => {
      modified = true;
      return "EntityTypeRegistry[K] & ServerEntityFields";
    }
  );

  const lines = content.split("\n");

  // Collect page-level type parameter names from ## Type Parameters section.
  // Before heading demotion, these are ### headings (e.g., ### T).
  const pageTypeParams = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === "## Type Parameters") {
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].startsWith("## ") && lines[j].trim() !== "## Type Parameters")
          break;
        const paramMatch = lines[j].match(/^#{3,5}\s+(\w+)\s*$/);
        if (paramMatch) {
          pageTypeParams.push(paramMatch[1]);
        }
      }
      break;
    }
  }

  const result = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    // Fix 1: Replace `string` | `number` | `symbol` with keyof `T`
    // TypeDoc resolves `keyof T` to `string | number | symbol` when T is unconstrained.
    if (line.includes("`string` | `number` | `symbol`")) {
      const defaultMatch = line.match(/= keyof `(\w+)`/);
      const typeName =
        defaultMatch ? defaultMatch[1] : pageTypeParams[0] || "T";
      line = line.replace(
        /`string` \| `number` \| `symbol`( = keyof `\w+`)?/,
        "keyof `" + typeName + "`"
      );
      modified = true;
    }

    // Fix 4b: Remove page-level ## Type Parameters sections.
    // These are not useful in docs — generic type params are an implementation detail.
    // Skip from "## Type Parameters" until the next "## " heading.
    if (line.trim() === "## Type Parameters") {
      let j = i + 1;
      while (j < lines.length) {
        const upcoming = lines[j].trim();
        if (upcoming.startsWith("## ") && upcoming !== "## Type Parameters") break;
        j++;
      }
      // Skip trailing blank lines
      while (j > i + 1 && lines[j - 1].trim() === "") {
        j--;
      }
      i = j - 1;
      modified = true;
      continue;
    }

    // Fix 4: Remove method-level Type Parameters sections.
    // These are redundant — the info is already in the signature and parameter docs.
    // Matches "#### Type Parameters" for a plain method, or "##### Type
    // Parameters" for one overload's own nested Call Signature block, and
    // stops at the next heading at the same depth or shallower.
    const typeParamsMatch = line.trim().match(/^(#{4,6}) Type Parameters$/);
    if (typeParamsMatch) {
      const ownLevel = typeParamsMatch[1].length;
      let j = i + 1;
      while (j < lines.length) {
        const headingMatch = lines[j].trim().match(/^(#+)\s/);
        if (headingMatch && headingMatch[1].length <= ownLevel) break;
        j++;
      }
      // Also skip any trailing blank lines
      while (j > i + 1 && lines[j - 1].trim() === "") {
        j--;
      }
      i = j - 1; // -1 because the loop will increment
      modified = true;
      continue;
    }

    // Fix 2 & 3: Signatures starting with > **methodName**
    if (line.startsWith("> **") && line.includes("(")) {
      // Extract method-level type params from signature (e.g., \<`K`\>)
      const methodTypeParams = [];
      const typeParamMatch = line.match(/\\<`(\w+)`\\>/);
      if (typeParamMatch) {
        methodTypeParams.push(typeParamMatch[1]);
      }

      // Replace truncated generics: \<..., ...\> → \<`T`, `K`\>
      if (line.includes("\\<..., ...\\>")) {
        const allTypeParams = [...pageTypeParams, ...methodTypeParams];
        if (allTypeParams.length >= 2) {
          line = line.replace(
            /\\<\.\.\., \.\.\.\\>/g,
            "\\<`" + allTypeParams[0] + "`, `" + allTypeParams[1] + "`\\>"
          );
          modified = true;
        }
      }

      // Break long signatures into multi-line blockquote format.
      // Each line ends with two trailing spaces to force a hard line break
      // in Mintlify's Markdown renderer (otherwise blockquote lines get joined).
      if (line.length > 85) {
        const openParen = line.indexOf("(");
        const returnMarker = line.lastIndexOf("): ");

        if (openParen > -1 && returnMarker > openParen) {
          const prefix = line.slice(0, openParen);
          const params = line.slice(openParen + 1, returnMarker);
          const returnType = line.slice(returnMarker + 1);

          const paramList = params.split(", ");
          if (paramList.length >= 3) {
            result.push(prefix + "(  ");
            for (let j = 0; j < paramList.length; j++) {
              const comma = j < paramList.length - 1 ? "," : "";
              result.push(">   " + paramList[j] + comma + "  ");
            }
            result.push("> )" + returnType);
            modified = true;
            continue;
          }
        }
      }
    }

    result.push(line);
  }

  // Fix 6: Enrich bare type names in Returns sections with generics from signatures.
  // E.g., `ImportResult` → `ImportResult<T>` when the signature shows ImportResult\<T\>.
  for (let i = 0; i < result.length; i++) {
    const line = result[i];
    // Match a standalone backtick-wrapped type name (only content on the line)
    const bareTypeMatch = line.match(/^`([A-Z]\w+)`$/);
    if (!bareTypeMatch) continue;
    const typeName = bareTypeMatch[1];

    // Verify this follows a Returns heading (scan back past blank lines)
    let isInReturns = false;
    for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
      if (result[j].trim() === "") continue;
      if (/^#{2,5} Returns/.test(result[j])) {
        isInReturns = true;
      }
      break;
    }
    if (!isInReturns) continue;

    // Scan backwards for the nearest signature line
    for (let j = i - 1; j >= Math.max(0, i - 30); j--) {
      const sigLine = result[j];
      if (!sigLine.startsWith("> **") && !sigLine.startsWith("> )")) continue;
      // Look for TypeName\<`GenericParam`\> in the signature
      const genericPattern = new RegExp(
        "`" + typeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        "`\\\\<`(\\w+)`\\\\>"
      );
      const genMatch = sigLine.match(genericPattern);
      if (genMatch) {
        result[i] = "`" + typeName + "<" + genMatch[1] + ">`";
        modified = true;
      }
      break;
    }
  }

  return { content: result.join("\n"), modified };
}

function applySignatureCleanup(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applySignatureCleanup(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = cleanupSignatures(content);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Cleaned up signatures: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Transforms deprecated method sections:
 * 1. Removes ~~strikethrough~~ and prepends a warning emoji to the heading
 * 2. Extracts the #### Deprecated block, removes it, and re-inserts it as a
 *    <Danger> callout between the heading and the signature blockquote
 */
function processDeprecatedMethods(content) {
  const lines = content.split("\n");
  let modified = false;
  let inFence = false;

  // First pass: find all deprecated sections and collect their info
  const deprecatedSections = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (trimmed === "#### Deprecated") {
      const start = i;
      let end = i + 1;
      let message = "";
      // The first non-empty line after "#### Deprecated" is the deprecation message.
      // Any subsequent lines are description text that TypeDoc misplaced here.
      while (end < lines.length) {
        const t = lines[end].trim();
        if (t.startsWith("#### ") || t.startsWith("### ") || t.startsWith("## ") || t === "***") break;
        if (!message && t) {
          message = t;
        }
        end++;
      }
      deprecatedSections.push({ start, end, message });
    }
  }

  if (deprecatedSections.length === 0) {
    return { content, modified: false };
  }

  // Remove deprecated sections bottom-up so indices stay valid
  for (let s = deprecatedSections.length - 1; s >= 0; s--) {
    const { start, end } = deprecatedSections[s];
    lines.splice(start, end - start);
    modified = true;
  }

  // Second pass: transform headings and insert Danger callouts
  inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // Match deprecated heading: ### ~~methodName()~~ (TypeDoc wraps deprecated names in ~~)
    const headingMatch = trimmed.match(/^###\s+~~(.+?)~~\s*$/);
    if (!headingMatch) continue;

    // Remove strikethrough and prepend warning emoji
    lines[i] = lines[i].replace(
      /^(###\s+)~~(.+?)~~\s*$/,
      "$1\u26A0\uFE0F $2"
    );
    modified = true;

    // Find the matching deprecated message by method name
    const methodName = headingMatch[1].replace(/\(\)$/, "");
    const section = deprecatedSections.find((sec) =>
      sec.message.toLowerCase().includes(methodName.toLowerCase()) ||
      deprecatedSections.length === 1
    ) || deprecatedSections.shift();

    if (!section || !section.message) continue;

    // Insert Danger callout right after the heading (before the signature)
    const dangerBlock = [
      "",
      "<Danger>",
      `**Deprecated:** ${section.message}`,
      "</Danger>",
      "",
    ];
    lines.splice(i + 1, 0, ...dangerBlock);
  }

  return { content: lines.join("\n"), modified };
}

function applyDeprecatedMethodProcessing(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyDeprecatedMethodProcessing(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = processDeprecatedMethods(content);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Processed deprecated methods: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

function demoteNonCallableHeadings(content) {
  const lines = content.split("\n");
  let inFence = false;
  let modified = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    // Demote ### headings that don't have parentheses (not methods) to ####
    if (line.startsWith("### ")) {
      const headingText = line.slice(4).trim();
      if (!headingText.includes("(")) {
        lines[i] = `#### ${headingText}`;
        modified = true;
      }
    }
    // Demote ## Example/Examples headings for type definitions to ####
    // These appear after type definitions (EntityRecord, SortField, etc.)
    // and should not show in TOC
    if (line.startsWith("## Example")) {
      const headingText = line.slice(3).trim();
      if (headingText === "Example" || headingText === "Examples") {
        lines[i] = `#### ${headingText}`;
        modified = true;
      }
    }
  }
  return { content: lines.join("\n"), modified };
}

function applyHeadingDemotion(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyHeadingDemotion(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = demoteNonCallableHeadings(content);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(`Adjusted headings: ${path.relative(DOCS_DIR, entryPath)}`);
      }
    }
  }
}

/**
 * Link type names in the Type Declarations section to their corresponding ## headings on the page
 */
function linkTypeDeclarationToSections(content) {
  // Find all ## headings on the page (these are potential link targets)
  const sectionHeadingRegex = /^## (\w+)\s*$/gm;
  const sectionNames = new Set();
  let match;
  while ((match = sectionHeadingRegex.exec(content)) !== null) {
    sectionNames.add(match[1]);
  }

  if (sectionNames.size === 0) {
    return { content, modified: false };
  }

  // Find the Type Declarations section
  const typeDeclarationStart = content.indexOf("## Type Declarations");
  if (typeDeclarationStart === -1) {
    return { content, modified: false };
  }

  // Find the end of Type Declarations section (next ## heading or end of file)
  const afterTypeDeclaration = content.slice(
    typeDeclarationStart + "## Type Declarations".length
  );
  const nextSectionMatch = afterTypeDeclaration.match(/\n## /);
  const typeDeclarationEnd = nextSectionMatch
    ? typeDeclarationStart +
      "## Type Declarations".length +
      nextSectionMatch.index
    : content.length;

  const beforeSection = content.slice(0, typeDeclarationStart);
  const typeDeclarationSection = content.slice(
    typeDeclarationStart,
    typeDeclarationEnd
  );
  const afterSection = content.slice(typeDeclarationEnd);

  // In the Type Declarations section, find type names in backticks on blockquote lines
  // Pattern: > **propertyName**: `TypeName`
  let modified = false;
  const updatedSection = typeDeclarationSection.replace(
    /^(>\s*\*\*\w+\*\*:\s*)`(\w+)`/gm,
    (match, prefix, typeName) => {
      if (sectionNames.has(typeName)) {
        modified = true;
        const anchor = typeName.toLowerCase();
        return `${prefix}[\`${typeName}\`](#${anchor})`;
      }
      return match;
    }
  );

  if (!modified) {
    return { content, modified: false };
  }

  return {
    content: beforeSection + updatedSection + afterSection,
    modified: true,
  };
}

/**
 * Apply type declarations linking to all files
 */
function applyTypeDeclarationLinking(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyTypeDeclarationLinking(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } =
        linkTypeDeclarationToSections(content);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Linked type declarations: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Interfaces that are appended to a module page and have methods of their own.
 * Each keeps its own `## ` heading with its methods directly underneath, so the
 * generic `## Methods` heading that follows it is dropped, along with any
 * `## Properties` section. The value renames the heading, or is null to keep the
 * interface name.
 */
// Appended types whose methods get their own section, by section title, and groups of appended
// types nested under "## Type Definitions" (the first type of a group starts the section). A group
// is a list of type names, or `{ "title": "...", "types": [...] }` for another section heading.
// A function's return type in `returnedState` also gets its properties a section, by title, in
// place of the function's Returns: one heading per property, as its methods have. A type in
// `inlineTypes` moves into the field that uses it, and a group's `intro` type opens its section
// with no heading of its own.
const {
  typesWithOwnMethods: TYPES_WITH_OWN_METHODS = {},
  returnedState: RETURNED_STATE = {},
  inlineTypes: INLINE_TYPES = [],
  typeDefinitionGroups: TYPE_DEFINITION_GROUPS = [],
} = fs.existsSync(PAGE_SECTIONS_PATH) ? JSON.parse(fs.readFileSync(PAGE_SECTIONS_PATH, "utf-8")) : {};

/**
 * Group intro sections (like "Built-in User Entity", "Generated Types") under an "Overview" heading
 * The Overview heading goes at the top of the page content, and intro paragraph becomes part of Overview
 */
function groupIntroSections(content) {
  const lines = content.split("\n");
  let modified = false;
  
  // Find where to insert "## Overview" - after the frontmatter and initial separator
  // Look for the line after the closing --- of frontmatter
  let insertIndex = -1;
  let inFrontmatter = false;
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    
    if (line === "---") {
      if (!inFrontmatter) {
        inFrontmatter = true;
      } else {
        // Found closing ---, next content line is where we insert
        // Skip any *** separators or blank lines
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j].trim() !== "" && lines[j].trim() !== "***") {
            insertIndex = j;
            break;
          }
        }
        break;
      }
    }
  }
  
  if (insertIndex === -1) {
    return { content, modified: false };
  }
  
  // Find the first main section heading (Methods, EntityHandler, Properties, etc.)
  // These mark the end of intro/overview sections
  // The first type of a type definition group starts its section, so it ends the intro too.
  const groupStarts = TYPE_DEFINITION_GROUPS.map((group) => (Array.isArray(group) ? group : group.types)[0]);
  const mainSectionNames = ["Methods", "Properties", "Type Definitions", ...Object.keys(TYPES_WITH_OWN_METHODS), ...groupStarts];
  let mainSectionIndex = -1;
  
  for (let i = insertIndex; i < lines.length; i++) {
    const line = lines[i].trim();
    for (const sectionName of mainSectionNames) {
      if (line === `## ${sectionName}`) {
        mainSectionIndex = i;
        break;
      }
    }
    if (mainSectionIndex !== -1) break;
  }
  
  if (mainSectionIndex === -1) {
    // No main section found, nothing to group
    return { content, modified: false };
  }
  
  // Find all ## headings between insert point and main section (these are intro sections). A
  // function page whose return has its own sections keeps its Parameters and Returns beside them.
  const hasReturnedState = Object.keys(RETURNED_STATE).some((type) => lines.includes(`## ${type}`));
  const keptHeadings = hasReturnedState ? ["## Parameters", "## Returns"] : [];
  const introHeadingIndices = [];
  for (let i = insertIndex; i < mainSectionIndex; i++) {
    const line = lines[i].trim();
    if (line.startsWith("## ") && !line.startsWith("### ") && !keptHeadings.includes(line)) {
      introHeadingIndices.push(i);
    }
  }
  
  // Insert "## Overview" at the beginning of content
  lines.splice(insertIndex, 0, "## Overview", "");
  modified = true;
  
  // Demote all intro headings from ## to ### (adjust indices after insertion)
  for (let i = 0; i < introHeadingIndices.length; i++) {
    const adjustedIndex = introHeadingIndices[i] + 2; // +2 because we inserted 2 lines
    const line = lines[adjustedIndex];
    if (line.startsWith("## ")) {
      lines[adjustedIndex] = "###" + line.slice(2);
    }
  }
  
  return { content: lines.join("\n"), modified };
}

/**
 * Apply intro section grouping to module files
 */
function applyIntroSectionGrouping(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyIntroSectionGrouping(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = groupIntroSections(content);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Grouped intro sections: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Group type definition sections under a parent heading.
 *
 * Each group in page-sections.json must list every entry from appended-articles.json for that
 * module except the one that gets absorbed into the "## ... Methods" section
 * (typically named `*Module` or `*Handler`, e.g. EntityHandler) — otherwise
 * the appended type keeps its original `##` heading and renders as a sibling
 * of "Type Definitions" instead of nested under it.
 */
function groupTypeDefinitions(content) {
  const typeGroups = TYPE_DEFINITION_GROUPS.map((group) => {
    const { title = "Type Definitions", types, nested = [] } = Array.isArray(group) ? { types: group } : group;
    return { types, nested, indicator: types[0], title };
  });

  // A page can hold several groups, such as its type definitions and then its errors. Each group
  // covers the stretch from its first type to the next group's first type.
  const matched = typeGroups
    .map((group) => ({ ...group, index: content.search(new RegExp(`^## ${group.indicator}$`, "m")) }))
    .filter((group) => group.index !== -1)
    .sort((a, b) => a.index - b.index);
  if (matched.length === 0) {
    return { content, modified: false };
  }

  let updatedContent = content.slice(0, matched[0].index);
  matched.forEach((group, i) => {
    let section = content.slice(group.index, i + 1 < matched.length ? matched[i + 1].index : content.length);
    for (const typeName of group.types) {
      section = section.replace(new RegExp(`^## ${typeName}$`, "m"), `### ${typeName}`);
    }
    section = nestUnderGroupTypes(section, new Set(group.types));
    // Any "##" heading still left in this slice belongs to one of the types
    // above it (e.g. "## Properties" from an appended interface with members,
    // since normalizeHeadings() clamps an appended article's own headings to
    // the same H2 floor as its title). Bump these so they nest under their
    // now-H3 type heading instead of rendering as a sibling of it.
    section = section.replace(/^## (.+)$/gm, "#### $1");
    updatedContent += `## ${group.title}\n\n` + section;
  });

  return { content: updatedContent, modified: true };
}

/**
 * Inside a group, a type's own methods arrive at the level of the types themselves: a "## Methods"
 * label, then "### method()" with its "#### Parameters" and "#### Returns". Nest them under their
 * type instead. A "###" heading that isn't one of the group's types belongs to the type above it,
 * so it moves down a level with everything under it, and the bare "Methods" label goes.
 */
function nestUnderGroupTypes(section, typeNames) {
  const lines = section.split("\n");
  const result = [];
  let inFence = false;
  let inMember = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith("```")) inFence = !inFence;
    const heading = inFence ? null : line.match(/^(#{2,6}) (.+)$/);
    if (!heading) {
      result.push(line);
      continue;
    }
    const level = heading[1].length;
    if (level <= 3) inMember = false;
    if (level === 3 && typeNames.has(heading[2])) {
      result.push(line);
      continue;
    }
    if (level === 2 && heading[2] === "Methods") {
      if (lines[i + 1]?.trim() === "") i++;
      continue;
    }
    if (level === 3) inMember = true;
    result.push(inMember && level < 6 ? `#${line}` : line);
  }
  return result.join("\n");
}

/**
 * Rename and merge method sections for better TOC organization
 * - EntityHandler → Entity Handler Methods
 * - First ## Methods in integrations → Core Integrations Methods
 * - CustomIntegrationsModule → Custom Integrations Methods
 * - Create Type Definitions section with Core, custom, and Indexable
 */
function mergeSectionWithMethods(content, filePath) {
  const lines = content.split("\n");
  let modified = false;
  const isIntegrations = filePath && filePath.includes("integrations.mdx");
  const isConnectors = filePath && filePath.includes("connectors.mdx");
  let firstMethodsFound = false;
  
  // Storage for extracted content
  let coreDescription = null;
  let customDescription = null;
  let indexableContent = [];
  let customIntegrationsModuleDescription = [];

  // For connectors.mdx: remove the appended UserConnectorsModule intro section and
  // fold connectAppUser/disconnectAppUser into the existing ## Methods section.
  if (isConnectors) {
    let userConnectorsStart = -1;
    let appendedMethodsStart = -1;

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === "## UserConnectorsModule") {
        userConnectorsStart = i;
      } else if (userConnectorsStart !== -1 && lines[i].trim() === "## Methods") {
        appendedMethodsStart = i;
        break;
      }
    }

    if (userConnectorsStart !== -1 && appendedMethodsStart !== -1) {
      // Extract the method lines (everything after the appended ## Methods heading)
      const methodLines = lines.splice(appendedMethodsStart + 1);
      // Remove the appended ## UserConnectorsModule section (intro + ## Methods heading)
      lines.splice(userConnectorsStart, lines.length - userConnectorsStart);

      // ## Type Definitions doesn't exist yet at this stage — groupTypeDefinitions
      // creates it later from ## ConnectorIntegrationType. Insert before that heading
      // so the methods land in ## Methods and the types remain in ## Type Definitions.
      let insertBefore = lines.findIndex((l) => l.trim() === "## ConnectorIntegrationType");
      if (insertBefore === -1) {
        // Fallback: append to end
        lines.push(...methodLines);
      } else {
        lines.splice(insertBefore, 0, ...methodLines);
      }
      modified = true;
    }
  }

  // First pass: extract type descriptions and remove sections in integrations
  if (isIntegrations) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      
      // Rename ## Type Declaration to ## Type Definitions
      if (line === "## Type Declaration") {
        lines[i] = "## Type Definitions";
        modified = true;
      }
      
      // Remove ## Index Signature section (redundant with Indexable in Type Definitions)
      if (line === "## Index Signature") {
        let endIndex = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j].trim();
          if (nextLine.startsWith("##")) {
            endIndex = j;
            break;
          }
        }
        lines.splice(i, endIndex - i);
        modified = true;
        i--;
        continue;
      }
      
      // Remove ### Type Declarations and ### CoreIntegrations sections in Overview
      if (line === "### Type Declarations" || line === "### CoreIntegrations") {
        // Find the end of this section (next ## heading)
        let endIndex = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j].trim();
          if (nextLine.startsWith("##")) {
            endIndex = j;
            break;
          }
        }
        
        // Extract coreDescription if this is CoreIntegrations
        if (line === "### CoreIntegrations") {
          for (let j = i + 1; j < endIndex && j < i + 10; j++) {
            const descLine = lines[j].trim();
            if (descLine && descLine !== "***" && !descLine.startsWith("#")) {
              coreDescription = descLine;
              break;
            }
          }
        }
        
        // Remove lines from i to endIndex
        lines.splice(i, endIndex - i);
        modified = true;
        i--;
        continue;
      }
      
      // Extract and remove #### Core subsection (from old structure)
      if (line === "#### Core") {
        // Extract description
        for (let j = i + 1; j < lines.length && j < i + 10; j++) {
          const descLine = lines[j].trim();
          if (descLine && descLine !== ">" && !descLine.startsWith(">") && !descLine.startsWith("#")) {
            if (!coreDescription) coreDescription = descLine;
            break;
          }
        }
        
        // Find end of subsection
        let endIndex = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j].trim();
          if (nextLine.startsWith("####") || nextLine.startsWith("##")) {
            endIndex = j;
            break;
          }
        }
        
        lines.splice(i, endIndex - i);
        modified = true;
        i--;
        continue;
      }
      
      // Extract and remove #### custom subsection
      if (line === "#### custom") {
        // Extract description
        for (let j = i + 1; j < lines.length && j < i + 10; j++) {
          const descLine = lines[j].trim();
          if (descLine && descLine !== ">" && !descLine.startsWith(">") && !descLine.startsWith("#")) {
            customDescription = descLine;
            break;
          }
        }
        
        // Find end of subsection
        let endIndex = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j].trim();
          if (nextLine.startsWith("####") || nextLine.startsWith("##")) {
            endIndex = j;
            break;
          }
        }
        
        lines.splice(i, endIndex - i);
        modified = true;
        i--;
        continue;
      }
      
      // Extract and remove first ### Indexable (in Overview)
      if (line === "### Indexable" && indexableContent.length === 0) {
        // Extract the entire Indexable section
        let endIndex = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j].trim();
          if (nextLine.startsWith("##")) {
            endIndex = j;
            break;
          }
        }
        
        // Save the content (excluding the heading)
        indexableContent = lines.slice(i + 1, endIndex);
        
        // Remove this section
        lines.splice(i, endIndex - i);
        modified = true;
        i--;
        continue;
      }
      
      // Extract and remove second ## Indexable (before Custom Integrations Methods)
      if (line === "## Indexable") {
        // Extract the custom integrations module description that follows
        let endIndex = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j].trim();
          if (nextLine.startsWith("###") || nextLine.startsWith("## Methods")) {
            endIndex = j;
            break;
          }
        }
        
        // Extract description lines (skip the duplicate indexable definition)
        let foundSeparator = false;
        for (let j = i + 1; j < endIndex; j++) {
          const descLine = lines[j].trim();
          if (descLine === "***") {
            foundSeparator = true;
            continue;
          }
          if (foundSeparator && descLine && !descLine.startsWith(">") && !descLine.startsWith("[")) {
            customIntegrationsModuleDescription.push(lines[j]);
          }
        }
        
        // Remove this section
        lines.splice(i, endIndex - i);
        modified = true;
        i--;
        continue;
      }
    }
  }
  
  // Second pass: handle method section renaming and add descriptions
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    
    // Handle interfaces with their own methods (see TYPES_WITH_OWN_METHODS): drop the
    // generic ## Methods heading so the methods sit directly under the interface.
    const typeName = line.startsWith("## ") ? line.slice(3) : "";
    if (Object.hasOwn(TYPES_WITH_OWN_METHODS, typeName)) {
      // Look ahead to the next ## Methods heading, noting a ## Properties heading on the way
      let methodsIndex = -1;
      let propertiesIndex = -1;
      for (let j = i + 1; j < lines.length; j++) {
        const nextLine = lines[j].trim();
        if (nextLine === "## Properties") {
          propertiesIndex = j;
        } else if (nextLine.startsWith("## ")) {
          if (nextLine === "## Methods") {
            methodsIndex = j;
          }
          break;
        }
      }

      if (methodsIndex !== -1 && Object.hasOwn(RETURNED_STATE, typeName) && propertiesIndex !== -1) {
        // A returned type's two groups become two sections, each opened by its
        // @groupDescription: the properties' text, whose fields returnedStateSections()
        // fills in from the function's Returns, and the methods. The type's own comment
        // stays on the type.
        const firstProperty = lines.findIndex((l, j) => j > propertiesIndex && j < methodsIndex && /^#{3,6} /.test(l));
        const propertiesIntro = lines.slice(propertiesIndex + 1, firstProperty === -1 ? methodsIndex : firstProperty);
        lines.splice(i, methodsIndex - i + 1,
          `## ${RETURNED_STATE[typeName]}`, ...propertiesIntro, `## ${TYPES_WITH_OWN_METHODS[typeName] ?? typeName}`);
        modified = true;
      } else if (methodsIndex !== -1) {
        lines[i] = `## ${TYPES_WITH_OWN_METHODS[typeName] ?? typeName}`;
        // Drop the ## Properties section too: the heading and its content sit
        // between the type heading and ## Methods.
        const removeFrom = propertiesIndex !== -1 ? propertiesIndex : methodsIndex;
        lines.splice(removeFrom, methodsIndex - removeFrom + 1);
        modified = true;
      }
    }
    
    // Handle integrations module
    if (isIntegrations) {
      // First ## Methods → Core Integrations Methods
      if (line === "## Methods" && !firstMethodsFound) {
        lines[i] = "## Core Integrations Methods";
        firstMethodsFound = true;
        modified = true;
        
        // Add Core description after the heading
        if (coreDescription) {
          lines.splice(i + 1, 0, "", coreDescription, "");
        }
      }
      // Remove any remaining ## Methods (after Custom Integrations Methods)
      else if (line === "## Methods" && firstMethodsFound) {
        // This is a duplicate Methods heading, remove it
        lines.splice(i, 1);
        modified = true;
        i--;
        continue;
      }
      // CustomIntegrationsModule section
      else if (line === "## CustomIntegrationsModule") {
        // Replace with Custom Integrations Methods
        lines[i] = "## Custom Integrations Methods";
        modified = true;
        
        // Add custom integrations module description after the heading
        if (customIntegrationsModuleDescription.length > 0) {
          lines.splice(i + 1, 0, "", ...customIntegrationsModuleDescription, "");
        }
      }
    }
  }
  
  // Third pass: Add Type Definitions section at the end for integrations
  if (isIntegrations && (coreDescription || customDescription)) {
    lines.push("");
    lines.push("## Type Definitions");
    lines.push("");
    
    // Add Core
    if (coreDescription) {
      lines.push("### Core");
      lines.push("");
      lines.push("> **Core**: `CoreIntegrations`");
      lines.push("");
      lines.push(coreDescription);
      lines.push("");
      lines.push("#### Example");
      lines.push("");
      lines.push("<CodeGroup>");
      lines.push("");
      lines.push("```typescript Invoke an LLM");
      lines.push("const response = await base44.integrations.Core.InvokeLLM({");
      lines.push("  prompt: 'Explain quantum computing',");
      lines.push("  model: 'gpt-4'");
      lines.push("});");
      lines.push("```");
      lines.push("");
      lines.push("</CodeGroup>");
      lines.push("");
    }
    
    // Add custom
    if (customDescription) {
      lines.push("### custom");
      lines.push("");
      lines.push("> **custom**: `CustomIntegrationsModule`");
      lines.push("");
      lines.push(customDescription);
      lines.push("");
      lines.push("#### Example");
      lines.push("");
      lines.push("<CodeGroup>");
      lines.push("");
      lines.push("```typescript Call a custom integration");
      lines.push("const result = await base44.integrations.custom.call(");
      lines.push("  'github',");
      lines.push("  'get:/repos/{owner}/{repo}',");
      lines.push("  { pathParams: { owner: 'myorg', repo: 'myrepo' } }");
      lines.push(");");
      lines.push("```");
      lines.push("");
      lines.push("</CodeGroup>");
      lines.push("");
    }
    
    modified = true;
  }
  
  return { content: lines.join("\n"), modified };
}

/**
 * Apply section + methods merging to relevant files
 */
function applySectionMethodsMerging(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applySectionMethodsMerging(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = mergeSectionWithMethods(content, entryPath);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Merged section with methods: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Apply type definition grouping to relevant files
 */
function applyTypeDefinitionGrouping(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyTypeDefinitionGrouping(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      // Apply to all files - the function checks internally if it has type definitions
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = groupTypeDefinitions(content);
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Grouped type definitions: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Remove links to types that are not in the exposed types list.
 * Converts [TypeName](path) or [`TypeName`](path) to just TypeName or `TypeName`.
 */
function removeNonExposedTypeLinks(content, exposedTypeNames, deletedTypeNames = new Set()) {
  // Match markdown links where the link text is a type name (with or without backticks)
  // Pattern: [TypeName](some/path/TypeName) or [`TypeName`](some/path/TypeName)
  const linkRegex = /\[(`?)([A-Z][A-Za-z0-9]*)\1\]\(([^)]+)\)/g;

  let modified = false;
  const updatedContent = content.replace(
    linkRegex,
    (match, backtick, typeName, linkPath) => {
      // Preserve external links (e.g. MDN docs) — only strip internal type refs
      if (/^https?:\/\//.test(linkPath)) {
        return match;
      }

      // Check if this looks like a type doc link (path ends with the type name)
      const pathEnd = linkPath
        .split("/")
        .pop()
        .replace(/\.mdx?$/, "");

      // If the link path ends with a type name that's NOT exposed, remove the link
      if (pathEnd === typeName && !exposedTypeNames.has(typeName)) {
        modified = true;
        // Keep the type name with backticks if it had them, otherwise plain
        return backtick ? `\`${typeName}\`` : typeName;
      }

      return match;
    }
  );

  // A type deleted after processing has no page, whatever the link's text says.
  const withoutDeletedLinks = updatedContent.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (match, text, linkPath) => {
      if (/^https?:\/\//.test(linkPath)) return match;
      const pathEnd = linkPath.split("#")[0].split("/").pop().replace(/\.mdx?$/, "");
      if (!deletedTypeNames.has(pathEnd)) return match;
      modified = true;
      return text;
    }
  );

  return { content: withoutDeletedLinks, modified };
}

/**
 * Apply non-exposed type link removal to all files
 */
function applyNonExposedTypeLinkRemoval(dir, exposedTypeNames, deletedTypeNames) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyNonExposedTypeLinkRemoval(entryPath, exposedTypeNames, deletedTypeNames);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = removeNonExposedTypeLinks(
        content,
        exposedTypeNames,
        deletedTypeNames
      );
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Removed non-exposed type links: ${path.relative(
            DOCS_DIR,
            entryPath
          )}`
        );
      }
    }
  }
}

/**
 * Add clickable links for types in ParamFields that reference types on the same page
 */
function addTypeLinksToParamFields(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      addTypeLinksToParamFields(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      let content = fs.readFileSync(entryPath, "utf-8");
      let modified = false;

      // Integrate clickable link into the description for SortField type
      // Pattern: <ParamField ... type="SortField<T>">\n\nSort parameter, ...
      // Replace with: <ParamField ... type="SortField<T>">\n\nA [`SortField<T>`](#sortfield) specifying sort order, ...
      const paramFieldPattern = /(<ParamField [^>]*type=")(SortField<([^>]*)>)("[^>]*>\n\n)Sort parameter,/g;
      
      content = content.replace(paramFieldPattern, (match, prefix, fullType, generic, suffix) => {
        modified = true;
        return `${prefix}${fullType}${suffix}A [\`${fullType}\`](#sortfield) specifying sort order,`;
      });

      if (modified) {
        fs.writeFileSync(entryPath, content, "utf-8");
        console.log(`Added type links to ParamFields: ${path.relative(DOCS_DIR, entryPath)}`);
      }
    }
  }
}

/**
 * Clean up SortField type signature to be more readable
 */
function cleanupSortFieldSignature(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      cleanupSortFieldSignature(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      let content = fs.readFileSync(entryPath, "utf-8");
      let modified = false;

      // Replace the complex SortField signature with a cleaner version
      // Match: > **SortField**\<`T`\> = ... & ... | `` `+${(...) & (...)}` `` | `` `-${(...) & (...)}` ``
      // Replace with: > **SortField**\<`T`\> = `string` | `` `+${string}` `` | `` `-${string}` ``
      const sortFieldSignaturePattern = /> \*\*SortField\*\*\\<`T`\\> = \.\.\. & \.\.\. \| `` `\+\$\{\(\.\.\.\) & \(\.\.\.\)\}` `` \| `` `-\$\{\(\.\.\.\) & \(\.\.\.\)\}` ``/;
      
      if (sortFieldSignaturePattern.test(content)) {
        content = content.replace(
          sortFieldSignaturePattern,
          "> **SortField**\\<`T`\\> = `keyof T` | `` `+${keyof T}` `` | `` `-${keyof T}` ``"
        );
        modified = true;
      }

      if (modified) {
        fs.writeFileSync(entryPath, content, "utf-8");
        console.log(`Cleaned SortField signature: ${path.relative(DOCS_DIR, entryPath)}`);
      }
    }
  }
}

/**
 * Fix truncated or collapsed types in ParamField and ResponseField type attributes.
 * TypeDoc renders (Partial<T> & { id: string })[] as "Partial<...> & object[]".
 */
function cleanupTruncatedParamTypes(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      cleanupTruncatedParamTypes(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      let content = fs.readFileSync(entryPath, "utf-8");
      let modified = false;

      if (content.includes('type="Partial<...> & object[]"')) {
        content = content.replace(
          /type="Partial<\.\.\.> & object\[\]"/g,
          'type="(Partial<T> & { id: string })[]"'
        );
        modified = true;
      }

      // TypeDoc collapses ConnectorApiRequest.query's value union to "... | ... | ...".
      if (content.includes('<ParamField body="query" type="Record<string, ... | ... | ... | ... | ...>"')) {
        content = content.replace(
          /(<ParamField body="query" type=)"Record<string, \.\.\. \| \.\.\. \| \.\.\. \| \.\.\. \| \.\.\.>"/g,
          '$1"Record<string, string | number | boolean | (string | number)[]>"'
        );
        modified = true;
      }

      // AppPublicSettings ends in `| string`, so TypeScript reduces it to plain
      // `string` and TypeDoc renders the public_settings field as "string".
      if (content.includes('<ResponseField name="public_settings" type="string"')) {
        content = content.replace(
          /(<ResponseField name="public_settings" type=)"string"/g,
          '$1"AppPublicSettings"'
        );
        modified = true;
      }

      if (modified) {
        fs.writeFileSync(entryPath, content, "utf-8");
        console.log(`Cleaned truncated param type: ${path.relative(DOCS_DIR, entryPath)}`);
      }
    }
  }
}

/**
 * A type alias page for a union of string literals, such as `type Status = "ready" | "error"`, as
 * its values and its comment minus the first paragraph. The first paragraph sums up the type, and a
 * field that uses the type has its own summary. Anything else, including a union whose comment
 * documents each value as a field and so has no signature line, is null.
 */
function parseStringUnion(content, typeName) {
  const signature = content.match(new RegExp(`^> \\*\\*${typeName}\\*\\* = (.+)$`, "m"));
  if (!signature) return null;
  const values = signature[1].split(" | ").map((part) => part.trim().match(/^`"([^"`]*)"`$/)?.[1]);
  if (values.some((value) => value === undefined)) return null;
  const comment = content.slice(signature.index + signature[0].length).trim();
  return { values, details: comment.split(/\n\s*\n/).slice(1).join("\n\n").trim() };
}

/**
 * The type labels that carry a string union's values, and how a field with that label names them:
 * the union itself, or a list or a map of it.
 */
function stringUnionTypeForms(typeName) {
  return [
    { pattern: `${typeName}|\\[${typeName}\\]\\([^)]*\\)`, lead: "It's" },
    { pattern: `(?:readonly )?${typeName}\\[\\]|(?:Readonly)?Array<${typeName}>`, lead: "Each item is" },
    { pattern: `(?:Readonly<|Partial<)?Record<string, ${typeName}>>?`, lead: "Each value is" },
  ];
}

/**
 * A field whose type is the union, or a list or map of it, with the union's comment after the
 * field's own description. The type label keeps the union's name, for the import. A comment that
 * doesn't name every value in backticks gets a line that lists them.
 */
function inlineStringUnions(content, unions) {
  let modified = false;
  for (const [typeName, { values, details }] of unions) {
    for (const { pattern, lead } of stringUnionTypeForms(typeName)) {
      const field = new RegExp(
        `(<(ResponseField|ParamField) [^>]*type=")(${pattern})("[^>]*>)([\\s\\S]*?)\\n*(</\\2>)`,
        "g"
      );
      content = content.replace(field, (_match, open, _tag, label, attributes, description, close) => {
        modified = true;
        const namesEvery = values.every((value) => new RegExp(`\`'?${value}'?\``).test(details));
        const quoted = values.map((value) => `\`'${value}'\``);
        const valueLine = namesEvery
          ? ""
          : `${lead} ${quoted.length > 2 ? `${quoted.slice(0, -1).join(", ")}, or ${quoted.at(-1)}` : quoted.join(" or ")}.`;
        const added = [details, valueLine].filter(Boolean).join("\n\n");
        // A link to the union's removed page becomes its plain name.
        const type = label.replace(/^\[([^\]]+)\]\([^)]*\)$/, "$1");
        return `${open}${type}${attributes}\n\n${[description.trim(), added].filter(Boolean).join("\n\n")}\n\n${close}`;
      });
    }
  }
  return { content, modified };
}

/**
 * The string unions that some field uses, read from TypeDoc's pages before anything is removed.
 * Their pages go, so their values show only in the fields, and the returned map lets the fields
 * take them in once every field on a page has its final form.
 */
function collectInlinedStringUnions(contentDir) {
  const aliasDir = path.join(contentDir, "type-aliases");
  if (!fs.existsSync(aliasDir)) return new Map();
  const unions = new Map();
  for (const file of fs.readdirSync(aliasDir)) {
    if (!file.endsWith(".mdx")) continue;
    const typeName = path.basename(file, ".mdx");
    const union = parseStringUnion(fs.readFileSync(path.join(aliasDir, file), "utf-8"), typeName);
    if (union) unions.set(typeName, union);
  }

  const used = new Set();
  const scan = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(entryPath);
      else if (entry.name.endsWith(".mdx")) {
        const content = fs.readFileSync(entryPath, "utf-8");
        for (const typeName of unions.keys()) {
          // A field's type attribute, or a property's signature line before it becomes a field.
          const forms = stringUnionTypeForms(typeName).map(({ pattern }) => pattern).join("|");
          const usage = new RegExp(
            `type="(?:${forms})"|^> \\*\\*[\\w$]+\\*\\*\\??: (?:\\[\`?${typeName}\`?\\]\\([^)]*\\)|\`${typeName}\`)\\s*$`,
            "m"
          );
          if (usage.test(content)) used.add(typeName);
        }
      }
    }
  };
  scan(contentDir);

  const inlined = new Map([...unions].filter(([typeName]) => used.has(typeName)));
  for (const typeName of inlined.keys()) {
    fs.unlinkSync(path.join(aliasDir, `${typeName}.mdx`));
    console.log(`Removed (inlined into its fields): content/type-aliases/${typeName}.mdx`);
  }
  return inlined;
}

function applyStringUnionInlining(dir, unions, appendedArticles) {
  if (unions.size === 0) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyStringUnionInlining(entryPath, unions, appendedArticles);
    else if (entry.name.endsWith(".mdx")) {
      const result = inlineStringUnions(fs.readFileSync(entryPath, "utf-8"), unions);
      if (!result.modified) continue;
      // The comments come from TypeDoc's type-alias pages, so their links still carry the file
      // extension and point at types this page may have merged in.
      const hostKey = path.relative(CONTENT_DIR, entryPath).replace(/\.mdx$/, "");
      const merged = Object.entries(appendedArticles)
        .filter(([host]) => host === hostKey || host.replace(/[^/]+$/, (name) => getModuleRename(name) ?? name) === hostKey)
        .flatMap(([, list]) => list.map((key) => key.split("/").pop()));
      const content = linkMergedTypesInPage(result.content.replace(/\]\(([^)#]+?)\.mdx?(#[^)]*)?\)/g, "]($1$2)"), merged);
      fs.writeFileSync(entryPath, content, "utf-8");
      console.log(`Inlined string unions: ${path.relative(DOCS_DIR, entryPath)}`);
    }
  }
}

/**
 * Main function
 */
/** The types listed in types-to-delete-after-processing.json. */
function loadTypesToDelete() {
  try {
    const parsed = JSON.parse(fs.readFileSync(TYPES_TO_DELETE_PATH, "utf-8"));
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch (e) {
    // No types to delete, that's fine
    return new Set();
  }
}

/**
 * Delete types that should not appear in navigation but were needed for inline rendering.
 * These types are listed in types-to-delete-after-processing.json
 */
function deleteTypesAfterProcessing(docsDir) {
  const typesToDelete = loadTypesToDelete();

  if (typesToDelete.size === 0) {
    return;
  }

  const contentDir = path.join(docsDir, "content");
  const sections = ["functions", "interfaces", "classes", "type-aliases", "variables"];

  for (const section of sections) {
    const sectionDir = path.join(contentDir, section);
    if (!fs.existsSync(sectionDir)) continue;

    const files = fs.readdirSync(sectionDir);
    for (const file of files) {
      if (!file.endsWith(".mdx") && !file.endsWith(".md")) continue;
      
      const fileName = path.basename(file, path.extname(file));
      if (typesToDelete.has(fileName)) {
        const filePath = path.join(sectionDir, file);
        fs.unlinkSync(filePath);
        console.log(`Removed (after processing): content/${section}/${file}`);
      }
    }
  }
}

/**
 * Load method-order.json config.
 * Keys are MDX base filenames (e.g. "entities"), values are ordered method name arrays.
 */
function loadMethodOrderConfig() {
  if (!fs.existsSync(METHOD_ORDER_PATH)) return {};
  return JSON.parse(fs.readFileSync(METHOD_ORDER_PATH, "utf-8"));
}

/**
 * Reorder method blocks inside an MDX file according to a given ordered list.
 *
 * The file is split on `***` horizontal-rule separators into sections. Sections
 * whose first `### name()` heading matches an entry in `orderedNames` are
 * reordered accordingly; unlisted method sections keep their relative order
 * and appear after explicitly ordered ones.
 *
 * Type-definition sections that are displaced between the `## ... Methods`
 * heading and the first method are relocated to after the footer (where
 * `## Type Definitions` lives), so they appear under the correct TOC group.
 */
function reorderMethods(content, orderedNames) {
  const sections = content.split(/\n*\*{3}\n*/);
  const HR = "\n\n***\n\n";

  const methodRe = /^### (\w+)\(\)/m;
  const methodsHeadingRe = /^## .+ Methods$/m;

  const tagged = sections.map((text) => ({
    text,
    methodName: (text.match(methodRe) || [])[1] || null,
    hasMethodsHeading: methodsHeadingRe.test(text),
  }));

  const firstMethodIdx = tagged.findIndex((t) => t.methodName);
  if (firstMethodIdx === -1) return { content, modified: false };

  let lastMethodIdx = -1;
  for (let i = tagged.length - 1; i >= 0; i--) {
    if (tagged[i].methodName) {
      lastMethodIdx = i;
      break;
    }
  }

  const headingIdx = tagged.findIndex((t) => t.hasMethodsHeading);
  const displacedStart = headingIdx !== -1 ? headingIdx + 1 : firstMethodIdx;

  const header = tagged.slice(0, displacedStart);
  const displaced = tagged.slice(displacedStart, firstMethodIdx);
  const middle = tagged.slice(firstMethodIdx, lastMethodIdx + 1);
  const footer = tagged.slice(lastMethodIdx + 1);

  const methods = middle.filter((t) => t.methodName);
  const stray = middle.filter((t) => !t.methodName);

  const orderMap = new Map(orderedNames.map((n, i) => [n, i]));
  const origOrder = methods.map((m) => m.methodName).join(",");

  methods.sort((a, b) => {
    const ai = orderMap.has(a.methodName)
      ? orderMap.get(a.methodName)
      : orderedNames.length + methods.indexOf(a);
    const bi = orderMap.has(b.methodName)
      ? orderMap.get(b.methodName)
      : orderedNames.length + methods.indexOf(b);
    return ai - bi;
  });

  const newOrder = methods.map((m) => m.methodName).join(",");
  if (origOrder === newOrder && displaced.length === 0 && stray.length === 0) {
    return { content, modified: false };
  }

  const ordered = [
    ...header,
    ...methods,
    ...footer,
    ...displaced,
    ...stray,
  ];

  return { content: ordered.map((t) => t.text).join(HR), modified: true };
}

/**
 * Apply method ordering to MDX files whose base name matches a key in method-order.json.
 */
function applyMethodOrdering(dir) {
  const config = loadMethodOrderConfig();
  if (Object.keys(config).length === 0) return;

  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyMethodOrdering(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const baseName = path.basename(entry.name, path.extname(entry.name));
      const orderedNames = config[baseName];
      if (!orderedNames) continue;

      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = reorderMethods(
        content,
        orderedNames
      );
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Reordered methods: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Load overload-presentation.json config.
 * Keys are MDX base filenames (e.g. "entities"), values map method name ->
 * { intro, labels }. See that file for the format and when to add an entry:
 * any method with more than one "#### Call Signature" block (i.e. TypeScript
 * overloads) benefits from this, since TypeDoc renders overloads as bare,
 * visually-identical signature blocks with no shared context between them.
 */
function loadOverloadPresentationConfig() {
  if (!fs.existsSync(OVERLOAD_PRESENTATION_PATH)) return {};
  return JSON.parse(fs.readFileSync(OVERLOAD_PRESENTATION_PATH, "utf-8"));
}

/**
 * Slugify an overload label the same way Mintlify slugs a heading: lowercase,
 * drop punctuation, collapse runs of non-alphanumerics to one hyphen.
 */
function slugifyOverloadLabel(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * For one method with multiple overloads, insert a lead-in sentence plus a
 * bulleted summary (one bullet per overload, linking to it) right after its
 * "### name()" heading, and replace each "#### Call Signature" heading with
 * an anchor and a bold label from `overloads`, in source declaration order.
 *
 * "#### Call Signature" is demoted to an anchored bold label rather than
 * relabeled in place: TypeDoc nests everything under an overload's own
 * signature one heading level deeper than a plain method's ("##### Parameters"
 * instead of "#### Parameters", etc., since it all sits inside that "####
 * Call Signature"). Left alone, that one extra level of nesting makes an
 * overloaded method's Parameters/Returns/Examples render at a visibly
 * different (smaller) heading size than every other method's. Demoting
 * "Call Signature" off the heading hierarchy entirely, and promoting
 * everything under it back up by one level, makes them land on the exact
 * same heading depth as a non-overloaded method — "#### Parameters" either
 * way — while the anchored bold label still visually separates the
 * overloads and gives the intro bullets something to link to.
 */
function presentOverloads(content, methodConfig) {
  const lines = content.split("\n");
  const result = [];
  let modified = false;
  let labelIndex = -1; // -1 = not currently inside the target method's block
  let overloadsRemaining = [];
  let methodName = "";
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^### \w+\(\)$/.test(line.trim())) {
      result.push(line);
      methodName = line.trim().slice(4, -2);
      if (methodConfig[methodName]) {
        labelIndex = 0;
        overloadsRemaining = methodConfig[methodName].overloads;
        const bullets = overloadsRemaining
          .map((o) => {
            const anchor = `${methodName}-${slugifyOverloadLabel(o.label)}`;
            return `- [**${o.label}**](#${anchor}): ${o.description}`;
          })
          .join("\n");
        result.push("", methodConfig[methodName].leadIn, bullets);
        modified = true;
      } else {
        labelIndex = -1;
      }
      continue;
    }

    if (labelIndex === -1) {
      result.push(line);
      continue;
    }

    // Leaving the method's block entirely (next method, or Type Definitions).
    if (/^## /.test(line.trim())) {
      labelIndex = -1;
      result.push(line);
      continue;
    }

    if (line.trim().startsWith("```")) inFence = !inFence;

    if (!inFence && line.trim() === "#### Call Signature" && labelIndex < overloadsRemaining.length) {
      const label = overloadsRemaining[labelIndex].label;
      const anchor = `${methodName}-${slugifyOverloadLabel(label)}`;
      result.push(`<a id="${anchor}" />`, "", `**${label}**`);
      labelIndex++;
      modified = true;
      continue;
    }

    // Demote every other heading in this overload's block by one level, now
    // that "Call Signature" no longer occupies a level of its own.
    if (!inFence) {
      const headingMatch = line.match(/^(#{3,})(\s.*)$/);
      if (headingMatch && headingMatch[1].length >= 5) {
        result.push(`${headingMatch[1].slice(1)}${headingMatch[2]}`);
        modified = true;
        continue;
      }
    }

    result.push(line);
  }

  return { content: result.join("\n"), modified };
}

/**
 * Apply overload presentation (intro + signature labels) to MDX files whose
 * base name matches a key in overload-presentation.json.
 */
function applyOverloadPresentation(dir) {
  const config = loadOverloadPresentationConfig();
  if (Object.keys(config).length === 0) return;

  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      applyOverloadPresentation(entryPath);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".mdx") || entry.name.endsWith(".md"))
    ) {
      const baseName = path.basename(entry.name, path.extname(entry.name));
      const methodConfig = config[baseName];
      if (!methodConfig) continue;

      const content = fs.readFileSync(entryPath, "utf-8");
      const { content: updated, modified } = presentOverloads(
        content,
        methodConfig
      );
      if (modified) {
        fs.writeFileSync(entryPath, updated, "utf-8");
        console.log(
          `Presented overloads: ${path.relative(DOCS_DIR, entryPath)}`
        );
      }
    }
  }
}

/**
 * Tidy the generated actors page: drops a duplicate `unsubscribe()` block under `subscribe()` if
 * the ActorSubscription return type was inlined there.
 */
function restructureActorsPage() {
  const file = path.join(DOCS_DIR, "content", "type-aliases", "actors.mdx");
  if (!fs.existsSync(file)) return;

  const duplicateUnsubscribe = /\n## Methods\n\n### unsubscribe\(\)[\s\S]*?<\/CodeGroup>\n/;
  const content = fs.readFileSync(file, "utf-8");
  const tidied = content
    .replace(duplicateUnsubscribe, "\n");
  if (tidied !== content) fs.writeFileSync(file, tidied, "utf-8");
}

/** Class pages: no "Extends Error", which tells a reader nothing. */
function cleanupClassPage(content) {
  return content.replace(/^### Extends\n\n(- .*\n)+\n?/m, "");
}

/**
 * A class page's ## Properties, and any #### Properties (a type under Type Definitions), as
 * ResponseFields, the component Returns and Parameters use, without TypeDoc's inheritance notes.
 */
function propertiesAsFields(content, classPage) {
  const fieldsOf = (body) => body.split(/^\*{3}$/m).map((block) => {
    const signature = block.match(/^> (.*)$/m)?.[1] ?? "";
    const name = block.match(/^#### (.+?)\??$/m)?.[1]?.replace(/\\/g, "");
    if (!name) return "";
    const type = signature.split(/\*\*: /)[1]?.replace(/`/g, "").trim() ?? "";
    const description = block.replace(/^#### .*$/m, "").replace(/^> .*$/m, "").trim();
    const required = signature.includes("`optional`") ? "" : " required";
    return `<ResponseField name="${name}" type="${type.replace(/"/g, "'")}"${required}>\n\n${description}\n\n</ResponseField>`;
  }).filter(Boolean).join("\n\n");
  return content
    .replace(/^#### Inherited from\n\n.*\n\n?/gm, "")
    .replace(/^#### Extends\n\n(- .*\n)+\n?/gm, "")
    .replace(classPage ? /^## Properties\n([\s\S]*?)(?=^## |(?![\s\S]))/m : /(?!)/, (section, body) => `## Properties\n\n${fieldsOf(body)}\n\n`)
    // A type's properties end at its first method ("name()"), which keeps its heading.
    .replace(/^#### Properties\n([\s\S]*?)(?=^#{1,3} |^#{4,6} \S+\(\)$|(?![\s\S]))/gm, (section, body) => `${fieldsOf(body)}\n\n`);
}

/** The outermost ResponseFields in a piece of a page, as name, type, and the markup inside each. */
function topLevelResponseFields(text) {
  const fields = [];
  let depth = 0;
  let start = 0;
  let attributes = "";
  for (const match of text.matchAll(/<ResponseField ([^>]*)>|<\/ResponseField>/g)) {
    if (match[1] !== undefined) {
      if (depth === 0) {
        start = match.index + match[0].length;
        attributes = match[1];
      }
      depth++;
    } else if (--depth === 0) {
      fields.push({
        name: attributes.match(/name="([^"]*)"/)?.[1] ?? "",
        type: attributes.match(/type="([^"]*)"/)?.[1] ?? "",
        inner: text.slice(start, match.index).trim(),
      });
    }
  }
  return fields;
}

/**
 * A function whose return type is in page-sections.json `returnedState` returns an object of state
 * and actions, and its page shows them as two sections instead of a Returns section: the
 * properties under their own heading each, and the methods, which `typesWithOwnMethods` already
 * gives a section. Each property keeps what Returns showed for it, its type and description and
 * any fields of its own, and the Returns example moves to the end of the Overview.
 */
function returnedStateSections(content) {
  for (const [typeName, title] of Object.entries(RETURNED_STATE)) {
    if (!content.includes(`\n## ${title}\n`)) continue;
    const returns = content.match(new RegExp(`^## Returns\\n\\n\`${typeName}\`\\n[\\s\\S]*?(?=^## )`, "m"));
    if (!returns) continue;
    const exampleAt = returns[0].search(/^#{3,4} Examples?$/m);
    const example = exampleAt === -1 ? "" : returns[0].slice(exampleAt).trim().replace(/^#{3,4} /, "### ");
    const unescaped = (type) => type.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const properties = topLevelResponseFields(exampleAt === -1 ? returns[0] : returns[0].slice(0, exampleAt))
      .map(({ name, type, inner }) => `### ${name}\n\n\`${unescaped(type)}\`\n\n${inner}`)
      .join("\n\n***\n\n");

    content = content.replace(returns[0], "");
    content = content.replace(
      new RegExp(`^## ${title}\\n[\\s\\S]*?(?=^## )`, "m"),
      (section) => `${section.trimEnd()}\n\n${properties}\n\n`
    );
    if (example) {
      content = content.replace(/^## Overview\n[\s\S]*?(?=^## )/m, (overview) => `${overview.trimEnd()}\n\n${example}\n\n`);
    }
  }
  return content;
}

function applyReturnedStateSections(dir) {
  if (Object.keys(RETURNED_STATE).length === 0) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyReturnedStateSections(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const converted = returnedStateSections(content);
      if (converted !== content) fs.writeFileSync(entryPath, converted, "utf-8");
    }
  }
}

/**
 * A type's section, from its heading to the next heading at its level or above: the heading
 * level, the section's text, and where it starts.
 */
function typeSection(content, typeName) {
  const heading = content.match(new RegExp(`^(#{2,3}) ${typeName}\\n`, "m"));
  if (!heading) return null;
  const level = heading[1].length;
  const rest = content.slice(heading.index + heading[0].length);
  const end = rest.search(new RegExp(`^#{1,${level}} `, "m"));
  return { level, index: heading.index, text: content.slice(heading.index, heading.index + heading[0].length + (end === -1 ? rest.length : end)) };
}

/**
 * Each type in page-sections.json `inlineTypes` that a field on the page uses, as `type="T"` or
 * `type="T[]"`, moves into that field as a Properties accordion, the way Returns shows a nested
 * type, and its own section goes. The field describes it, so the type's comment goes too.
 */
function inlineTypesIntoFields(content, typeNames = INLINE_TYPES) {
  for (const typeName of typeNames) {
    const section = typeSection(content, typeName);
    if (!section) continue;
    const fieldsAt = section.text.indexOf("<ResponseField ");
    if (fieldsAt === -1) continue;
    const fields = section.text.slice(fieldsAt).trim();
    const user = new RegExp(`(<ResponseField [^>]*type="${typeName}(?:\\[\\])?"[^>]*>)([\\s\\S]*?)\\n*(</ResponseField>)`);
    const field = content.match(user);
    // Only a field with no fields of its own takes the type in.
    if (!field || field[2].includes("<ResponseField ")) continue;
    content = content.replace(section.text, "");
    content = content.replace(user, (_m, open, body, close) =>
      `${open}${body.trimEnd()}\n\n<Accordion title="Properties">\n\n${fields}\n\n</Accordion>\n\n${close}`);
  }
  return content;
}

/**
 * A type definition group's `intro` type opens the group's section: its heading goes, so its text
 * follows the section heading, and each type its signature names that has a heading on the page
 * is linked to it.
 */
function groupIntroTypes(content, groups = TYPE_DEFINITION_GROUPS) {
  for (const group of groups) {
    const intro = !Array.isArray(group) && group.intro;
    if (!intro) continue;
    const section = typeSection(content, intro);
    if (!section) continue;
    const headings = new Set([...content.matchAll(/^#{2,4} (\w+)$/gm)].map((m) => m[1]));
    const text = section.text
      .replace(/^#{2,3} .*\n+(?:\*{3}\n+)?/, "")
      .replace(new RegExp(`^> \\*\\*${intro}\\*\\* = .*$`, "m"), (signature) =>
        signature.replace(/`(\w+)`/g, (code, name) => (headings.has(name) && name !== intro ? `[\`${name}\`](#${name.toLowerCase()})` : code)));
    content = content.replace(section.text, text);
  }
  return content;
}

/**
 * In a grouped type's signature, such as `AppleProduct = AppleConsumableProduct | ...`, a type
 * that has its own heading on the page links to it.
 */
function linkGroupedTypeSignatures(content) {
  const headings = new Set([...content.matchAll(/^#{2,4} (\w+)$/gm)].map((m) => m[1]));
  for (const group of TYPE_DEFINITION_GROUPS) {
    for (const typeName of Array.isArray(group) ? group : group.types) {
      if (!headings.has(typeName)) continue;
      content = content.replace(new RegExp(`^> \\*\\*${typeName}\\*\\* = .*$`, "m"), (signature) =>
        signature.replace(/(?<!\[)`(\w+)`/g, (code, name) =>
          (headings.has(name) && name !== typeName ? `[\`${name}\`](#${name.toLowerCase()})` : code)));
    }
  }
  return content;
}

function applyInlineTypesAndGroupIntros(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyInlineTypesAndGroupIntros(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const converted = linkGroupedTypeSignatures(groupIntroTypes(inlineTypesIntoFields(content)));
      if (converted !== content) fs.writeFileSync(entryPath, converted, "utf-8");
    }
  }
}

function applyPropertiesAsFields(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyPropertiesAsFields(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const converted = propertiesAsFields(content, path.basename(dir) === "classes");
      if (converted !== content) fs.writeFileSync(entryPath, converted, "utf-8");
    }
  }
}

/**
 * TypeDoc writes one Throws heading per `@throws` tag. Consecutive Throws sections become one
 * heading with a bullet per error, so a method with several errors doesn't repeat the heading.
 */
function mergeThrowsSections(content) {
  const lines = content.split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const heading = lines[i].match(/^(#{2,6}) Throws\s*$/);
    if (!heading) {
      out.push(lines[i++]);
      continue;
    }
    const bodies = [];
    while (i < lines.length && lines[i].trim() === `${heading[1]} Throws`) {
      i++;
      const body = [];
      while (i < lines.length && !/^#{1,6} /.test(lines[i]) && lines[i].trim() !== "***") body.push(lines[i++]);
      bodies.push(body.map((line) => line.trim()).filter(Boolean).join(" "));
    }
    out.push(`${heading[1]} Throws`, "");
    if (bodies.length === 1) out.push(bodies[0], "");
    else out.push(...bodies.map((body) => `- ${body}`), "");
  }
  return out.join("\n");
}

/**
 * A group's nested types, such as an error's code list, move into an accordion under the `code`
 * field of the type before them, the way Returns and options show their properties. `nested` maps
 * each such type to its accordion title. This runs after the properties become fields, so the
 * `code` field exists to attach to.
 */
function nestGroupedTypes(content) {
  let nested = content;
  for (const group of TYPE_DEFINITION_GROUPS) {
    if (Array.isArray(group) || !group.nested) continue;
    let host = null;
    for (const typeName of group.types) {
      const title = group.nested[typeName];
      if (!title) {
        host = typeName;
        continue;
      }
      const heading = new RegExp(`^### ${typeName}\\n`, "m");
      const start = nested.search(heading);
      if (start === -1 || !host) continue;
      const rest = nested.slice(start).replace(heading, "");
      const next = rest.search(/^#{1,3} /m);
      const body = (next === -1 ? rest : rest.slice(0, next)).replace(/^\s*\*\*\*\s*/, "").trim();
      nested = nested.slice(0, start) + (next === -1 ? "" : rest.slice(next));
      const hostStart = nested.search(new RegExp(`^### ${host}$`, "m"));
      const field = nested.indexOf('<ResponseField name="code"', hostStart);
      const fieldEnd = field === -1 ? -1 : nested.indexOf("</ResponseField>", field);
      if (hostStart === -1 || fieldEnd === -1) continue;
      const insertAt = fieldEnd + "</ResponseField>".length;
      // Accordions for one field go after any already added there.
      let after = insertAt;
      while (nested.startsWith("\n\n<Accordion title=", after)) {
        after = nested.indexOf("</Accordion>", after) + "</Accordion>".length;
      }
      nested = nested.slice(0, after) + `\n\n<Accordion title="${title}">\n\n${body}\n\n</Accordion>` + nested.slice(after);
      // The type no longer has its own section, so a link to it would go nowhere.
      nested = nested.replaceAll(`[${typeName}](#${typeName.toLowerCase()})`, typeName);
    }
  }
  return nested;
}

function applyGroupedTypeNesting(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyGroupedTypeNesting(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const nested = nestGroupedTypes(content);
      if (nested !== content) fs.writeFileSync(entryPath, nested, "utf-8");
    }
  }
}

function applyThrowsMerging(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyThrowsMerging(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const merged = mergeThrowsSections(content);
      if (merged !== content) fs.writeFileSync(entryPath, merged, "utf-8");
    }
  }
}

function applyClassPageCleanup(dir) {
  const classesDir = path.join(dir, "content", "classes");
  if (!fs.existsSync(classesDir)) return;
  for (const file of fs.readdirSync(classesDir).filter((name) => name.endsWith(".mdx"))) {
    const filePath = path.join(classesDir, file);
    fs.writeFileSync(filePath, cleanupClassPage(fs.readFileSync(filePath, "utf-8")), "utf-8");
  }
}

/**
 * A Returns type line such as `ChatSession` becomes a link when the same page documents that type:
 * its methods section (page-sections.json `typesWithOwnMethods`) or its own ### heading.
 */
function linkReturnTypes(content) {
  const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const anchors = new Map();
  for (const [type, title] of Object.entries(TYPES_WITH_OWN_METHODS)) {
    if (content.includes(`\n## ${title}\n`)) anchors.set(type, slug(title));
  }
  for (const [, type] of content.matchAll(/^### (\w+)$/gm)) anchors.set(type, slug(type));
  // The section a type heads, with no separator under its heading, and its description.
  const descriptions = new Map();
  const headings = [...Object.entries(TYPES_WITH_OWN_METHODS).map(([type, title]) => [type, `## ${title}`]),
    ...[...anchors.keys()].map((type) => [type, `### ${type}`])];
  for (const [type, heading] of headings) {
    // Interface sections have a *** under the heading; type alias sections have none.
    const separated = `\n${heading}\n\n***\n\n`;
    const plain = `\n${heading}\n\n`;
    let start = content.indexOf(separated);
    if (start !== -1) content = content.replace(separated, plain);
    else start = content.indexOf(plain);
    if (start === -1) continue;
    // A type alias section opens with its `> **Name** = ...` declaration, which isn't description.
    const body = content.slice(start + plain.length).replace(/^> \*\*.*\n\n/, "");
    descriptions.set(type, body.slice(0, body.search(/\n(#|> |<|```)/)).trim());
  }
  return content.replace(/(^#{4,5} Returns\n\n)`(\w+)`$/gm, (match, heading, type) =>
    anchors.has(type) ? `${heading}[\`${type}\`](#${anchors.get(type)})` : match)
    // A linked Returns points at the type's own description; don't repeat it there.
    .replace(/(^#{4,5} Returns\n\n\[`(\w+)`\]\(#[^)]+\)\n\n)([\s\S]*?)(?=\n#|\n<)/gm, (match, head, type, rest) => {
      const description = descriptions.get(type);
      const text = rest.replace(/``/g, "`");
      return description && text.includes(description) ? head + text.replace(description, "").trimStart() : match;
    });
}

/**
 * The anchor Mintlify gives a heading: lowercase, with backticks and parentheses dropped, dots and
 * spaces as hyphens, and underscores kept, so `pull_request.changed` becomes `pull_request-changed`.
 */
function headingAnchor(text) {
  return text
    .toLowerCase()
    .replace(/[`()]/g, "")
    .replace(/[.\s]+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Mintlify's anchor for a ParamField or ResponseField, without the `param-` prefix. Unlike a heading's,
 * it splits camelCase words and turns underscores into hyphens: `onAppCreated` → `on-app-created`.
 */
function fieldAnchor(name) {
  return headingAnchor(name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-"));
}

/**
 * Point every in-page link at a heading or explicit anchor that exists. A type whose section was renamed
 * (page-sections.json `typesWithOwnMethods`) is linked by its new heading. A link to anything
 * else the page no longer has, such as a property now shown as a field, keeps its text and loses
 * the link, so it can't jump nowhere.
 */
function fixInPageAnchors(content) {
  const anchors = new Set();
  // Mintlify numbers a repeated heading's anchor in page order: `throws`, then `throws-2`.
  const headingCounts = new Map();
  let inFence = false;
  for (const line of content.split("\n")) {
    if (line.trim().startsWith("```")) inFence = !inFence;
    if (inFence) continue;
    const heading = line.match(/^#{1,6} (.+)$/);
    if (heading) {
      const anchor = headingAnchor(heading[1]);
      const count = (headingCounts.get(anchor) ?? 0) + 1;
      headingCounts.set(anchor, count);
      anchors.add(count === 1 ? anchor : `${anchor}-${count}`);
    }
    // An explicit anchor, such as an overload's <a id="..." /> label
    for (const [, id] of line.matchAll(/\bid="([^"]+)"/g)) anchors.add(id);
  }
  // Mintlify anchors a field as `param-<name>`. Only a name that one field on the page uses is
  // a safe target, because a repeated name gets numbered anchors in page order.
  const fieldCounts = new Map();
  for (const [, name] of content.matchAll(/<(?:ResponseField|ParamField) (?:name|body)="([^"]+)"/g)) {
    fieldCounts.set(name, (fieldCounts.get(name) ?? 0) + 1);
  }
  const renamed = new Map([
    ...Object.entries(TYPES_WITH_OWN_METHODS).map(([type, title]) => [headingAnchor(type), headingAnchor(title ?? type)]),
    // A group's intro type has no heading of its own, so a link to it goes to the group's.
    ...TYPE_DEFINITION_GROUPS.filter((group) => !Array.isArray(group) && group.intro && group.title)
      .map((group) => [headingAnchor(group.intro), headingAnchor(group.title)]),
  ]);
  return content.replace(/\[([^\]]+)\]\(#([^)\s]+)\)/g, (link, text, anchor) => {
    if (anchors.has(anchor)) return link;
    const target = renamed.get(anchor);
    if (target && anchors.has(target)) return `[${text}](#${target})`;
    const field = [...fieldCounts].find(([name, count]) => count === 1 && headingAnchor(name) === anchor);
    if (field) return `[${text}](#param-${fieldAnchor(field[0])})`;
    return text;
  });
}

/**
 * TypeDoc links a page in the same folder by its bare name, as in `[auth](auth)`. Mintlify doesn't
 * resolve a bare name against the page's folder, so the link 404s. Spell it out as
 * `../<folder>/<name>`, the form TypeDoc already uses for a page in another folder.
 */
function qualifySiblingLinks(content, folder) {
  return content.replace(
    /\]\(([A-Za-z][\w-]*)(#[^)\s]*)?\)/g,
    (link, name, fragment = "") => `](../${folder}/${name}${fragment})`
  );
}

function applyInPageAnchorFixes(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyInPageAnchorFixes(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const fixed = qualifySiblingLinks(fixInPageAnchors(content), path.basename(dir));
      if (fixed !== content) fs.writeFileSync(entryPath, fixed, "utf-8");
    }
  }
}

function applyReturnTypeLinks(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) applyReturnTypeLinks(entryPath);
    else if (entry.name.endsWith(".mdx")) {
      const content = fs.readFileSync(entryPath, "utf-8");
      const linked = linkReturnTypes(content);
      if (linked !== content) fs.writeFileSync(entryPath, linked, "utf-8");
    }
  }
}

function main() {
  console.log("Processing TypeDoc MDX files for Mintlify...\n");

  if (!fs.existsSync(DOCS_DIR)) {
    console.error(`Error: Documentation directory not found: ${DOCS_DIR}`);
    console.error('Please run "npm run docs:generate" first.');
    process.exit(1);
  }

  // Get list of linked types to suppress
  const linkedTypeNames = getLinkedTypeNames();
  const exposedTypeNames = getTypesToExpose();

  // Read the string unions that fields use before their pages are removed or appended
  const inlinedUnions = collectInlinedStringUnions(CONTENT_DIR);

  // First, perform module renames (EntitiesModule -> entities, etc.)
  performModuleRenames(DOCS_DIR);

  // Process all files (remove suppressed ones and fix links)
  processAllFiles(DOCS_DIR, linkedTypeNames, exposedTypeNames);

  // Append configured articles
  const appendedArticles = loadAppendedArticlesConfig();
  applyAppendedArticles(appendedArticles, new Set(inlinedUnions.keys()));

  // Add clickable links for types in ParamFields
  addTypeLinksToParamFields(DOCS_DIR);

  // Clean up SortField signature specifically (before general signature cleanup)
  cleanupSortFieldSignature(DOCS_DIR);

  // Fix truncated intersection types in ParamField type attributes
  cleanupTruncatedParamTypes(DOCS_DIR);

  // Clean up signatures: fix truncated generics, simplify keyof constraints, break long lines
  applySignatureCleanup(DOCS_DIR);

  // Transform deprecated methods: add badge to heading, move deprecation notice to Warning callout
  applyDeprecatedMethodProcessing(DOCS_DIR);

  applyHeadingDemotion(DOCS_DIR);

  // Group intro sections (Built-in User Entity, Generated Types, etc.) under Overview
  applyIntroSectionGrouping(DOCS_DIR);

  // Merge section headings with immediately following ## Methods
  applySectionMethodsMerging(DOCS_DIR);

  // Group type definitions under a parent heading
  applyTypeDefinitionGrouping(DOCS_DIR);

  applyClassPageCleanup(DOCS_DIR);
  applyPropertiesAsFields(DOCS_DIR);
  applyThrowsMerging(DOCS_DIR);
  applyGroupedTypeNesting(DOCS_DIR);

  // Reorder methods according to method-order.json
  applyMethodOrdering(DOCS_DIR);

  // Add an intro blurb and distinguishing labels to overloaded methods
  // listed in overload-presentation.json
  applyOverloadPresentation(DOCS_DIR);

  // Restructure the actors page so its table of contents matches other module pages
  restructureActorsPage();

  // Link type names in Type Declarations sections to their corresponding headings
  applyTypeDeclarationLinking(DOCS_DIR);

  // Put each string union's values in the fields that use it, now that every field has its final form
  applyStringUnionInlining(CONTENT_DIR, inlinedUnions, appendedArticles);

  // A returned object of state and actions: its properties take the place of the function's
  // Returns. After the inlining, so each property keeps the values its field was given.
  applyReturnedStateSections(DOCS_DIR);

  // Types inlined into the field that uses them, and groups that open with their intro type
  applyInlineTypesAndGroupIntros(DOCS_DIR);

  // Remove links to types that aren't exposed (would 404)
  applyNonExposedTypeLinkRemoval(
    DOCS_DIR,
    exposedTypeNames,
    new Set([...loadTypesToDelete(), ...inlinedUnions.keys()])
  );

  // Delete types that should not appear in navigation but were needed for inline rendering
  deleteTypesAfterProcessing(DOCS_DIR);

  // Link a Returns type to where the same page documents it. Last: it drops the *** separators
  // that method ordering splits on.
  applyReturnTypeLinks(DOCS_DIR);

  // Last, so every heading the page ends up with counts
  applyInPageAnchorFixes(DOCS_DIR);

  // Clean up the linked types file
  try {
    if (fs.existsSync(LINKED_TYPES_FILE)) {
      fs.unlinkSync(LINKED_TYPES_FILE);
    }
  } catch (e) {
    // Ignore errors
  }

  // Scan content and generate docs.json
  const docsContent = scanDocsContent();
  generateDocsJson(docsContent);

  // Copy styling.css
  copyStylingCss();

  console.log(`\n✓ Post-processing complete!`);
  console.log(`  Documentation directory: ${DOCS_DIR}`);
}

// Run as a script; tests import the helpers without processing anything.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename)) {
  main();
}

export {
  fixInPageAnchors,
  qualifySiblingLinks,
  groupIntroTypes,
  inlineTypesIntoFields,
  inlineStringUnions,
  nestUnderGroupTypes,
  parseStringUnion,
  propertiesAsFields,
  removeNonExposedTypeLinks,
  topLevelResponseFields,
};

/**
 * TypeDoc plugin for Mintlify MDX output
 * Hooks into TypeDoc's markdown renderer to customize output for Mintlify
 */

import { MarkdownPageEvent } from "typedoc-plugin-markdown";
import { Converter, ReflectionKind, RendererEvent } from "typedoc";
import * as fs from "fs";
import * as path from "path";
import ts from "typescript";
import {
  convertFunctionParameters,
  convertInterfaceMethodParameters,
  convertClassMethodParameters,
} from "./typedoc-mintlify-parameters.js";
import {
  convertFunctionReturns,
  convertInterfaceMethodReturns,
  convertClassMethodReturns,
} from "./typedoc-mintlify-returns.js";
import {
  convertExamplesToCodeGroup,
  addMintlifyFrontmatter,
  addHeadingsToCodeGroups,
  nameCallableProperties,
} from "./typedoc-mintlify-content.js";

// Shared flag with the post-processing script so Panel output can be toggled.
const PANELS_ENABLED = process.env.MINTLIFY_INCLUDE_PANELS === "true";

/**
 * Plugin load function called by TypeDoc
 */
// Track interfaces that are linked types and should be suppressed
const linkedTypeNames = new Set();

/**
 * The `maxTypeConversionDepth` option cuts types off after a few levels, which keeps signatures
 * short. A combined type listed under `flattenedTypes` in page-sections.json shows the fields of
 * all its parts, so it needs them all: convert its type again, without the limit, once the
 * project is converted.
 */
function convertFlattenedTypesInFull(app) {
  const sectionsPath = path.resolve(process.cwd(), "scripts/mintlify-post-processing/page-sections.json");
  const names = fs.existsSync(sectionsPath)
    ? new Set(JSON.parse(fs.readFileSync(sectionsPath, "utf-8")).flattenedTypes ?? [])
    : new Set();
  if (names.size === 0) return;

  const converted = [];
  app.converter.on(Converter.EVENT_CREATE_DECLARATION, (context, reflection) => {
    if (reflection.kind !== ReflectionKind.TypeAlias || !names.has(reflection.name)) return;
    const declaration = context.getSymbolFromReflection(reflection)?.getDeclarations()?.find((d) => d.type);
    if (!declaration) return;
    // The option can't be changed during conversion, so shadow the converter's getter.
    Object.defineProperty(app.converter, "maxTypeConversionDepth", { get: () => 20, configurable: true });
    try {
      converted.push({ reflection, type: context.converter.convertType(context.withScope(reflection), declaration.type) });
    } finally {
      delete app.converter.maxTypeConversionDepth;
    }
  });
  // TypeDoc sets the alias's own, cut-off type after this event, so replace it once conversion ends.
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => {
    for (const { reflection, type } of converted) reflection.type = type;
  });
}

/**
 * A parameter typed as an inline object shows each of its properties as a field, so the cut-off
 * from `maxTypeConversionDepth` leaves a property's union as `... | ...`. Convert such a parameter's
 * type again, without the limit. The signature line only names the parameter, so it stays short.
 */
function convertInlineObjectParametersInFull(app) {
  const converted = [];
  app.converter.on(Converter.EVENT_CREATE_PARAMETER, (context, reflection) => {
    const typeNode = context.getSymbolFromReflection(reflection)?.valueDeclaration?.type;
    if (!typeNode || !ts.isTypeLiteralNode(typeNode)) return;
    Object.defineProperty(app.converter, "maxTypeConversionDepth", { get: () => 20, configurable: true });
    try {
      converted.push({ reflection, type: context.converter.convertType(context.withScope(reflection), typeNode) });
    } finally {
      delete app.converter.maxTypeConversionDepth;
    }
  });
  // TypeDoc sets the parameter's own, cut-off type after this event, so replace it once conversion ends.
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => {
    for (const { reflection, type } of converted) reflection.type = type;
  });
}

/**
 * Load function called by TypeDoc
 */
export function load(app) {
  console.log("Loading Mintlify TypeDoc plugin...");

  convertFlattenedTypesInFull(app);
  convertInlineObjectParametersInFull(app);

  app.renderer.on(MarkdownPageEvent.END, (page) => {
    if (!page.contents) return;

    let content = page.contents;

    // Determine what kind of page this is.
    const isFunction = page.model?.kind === ReflectionKind.Function;
    const isClass = page.model?.kind === ReflectionKind.Class;
    const isInterface = page.model?.kind === ReflectionKind.Interface;

    // A constant's description says what its value holds, so TypeDoc's heading-by-heading list of
    // the value's shape goes, up to the next section at the same level.
    if (page.model?.kind === ReflectionKind.Variable) {
      content = content.replace(/^(#+) Type Declarations?\n[\s\S]*?(?=^\1 (?!#)|(?![\s\S]))/m, "");
    }

    // 1. Remove breadcrumbs navigation
    content = content.replace(/^\[.*?\]\(.*?\)\s*\n+/m, "");

    // 2. Convert parameters to ParamField components and returns to ResponseField components
    // Functions: ## Parameters/Returns with ### field names
    // Interface methods: #### Parameters/Returns with ##### field names
    // Class methods: #### Parameters/Returns with ##### field names
    const writeLinkedTypesFile = createWriteLinkedTypesFile(app);

    if (isFunction) {
      content = convertFunctionParameters(
        content,
        app,
        page,
        linkedTypeNames,
        writeLinkedTypesFile
      );
      content = convertFunctionReturns(
        content,
        app,
        page,
        linkedTypeNames,
        writeLinkedTypesFile
      );
    } else if (isInterface) {
      content = convertInterfaceMethodParameters(content, app, page);
      content = convertInterfaceMethodReturns(
        content,
        app,
        page,
        linkedTypeNames,
        writeLinkedTypesFile
      );
    } else if (isClass) {
      content = convertClassMethodParameters(content, app, page);
      content = convertClassMethodReturns(
        content,
        app,
        page,
        linkedTypeNames,
        writeLinkedTypesFile
      );
    }

    // 2a. A property whose type is a function is a property, not a method. After step 2, which
    // finds Parameters and Returns at their usual levels.
    content = nameCallableProperties(content, page.model);

    // 2a. Document each value of a literal union; typedoc-plugin-markdown drops their comments
    if (page.model?.kind === ReflectionKind.TypeAlias) {
      content = appendUnionValueFields(content, page.model.type);
    }

    // 3. Convert code examples to CodeGroup
    content = convertExamplesToCodeGroup(content);

    // 3a. Add headings to CodeGroups that don't have them
    content = addHeadingsToCodeGroups(content);

    // 4. Remove auto-generated type links from signatures (keep manual doc links)
    content = stripAutoGeneratedTypeLinks(content);

    // 5. Remove .md and .mdx extensions from links
    content = content.replace(/\[([^\]]+)\]\(([^)]+)\.mdx?\)/g, "[$1]($2)");

    // 6. Add on-page navigation panel
    content = addOnThisPagePanel(content, page);

    // 7. Add frontmatter
    content = addMintlifyFrontmatter(content, page);

    // 8. Fix escaped characters in type signatures that shouldn't be escaped in MDX
    content = fixEscapedTypeCharacters(content);

    page.contents = content;
  });

  // Write linked types file once at the end of all processing
  app.renderer.on(MarkdownPageEvent.END, () => {
    // This will run after all pages are processed
    // We'll write the file in a different event
  });

  // Write linked types file after all pages are processed
  app.renderer.on(RendererEvent.END, () => {
    const writeLinkedTypesFile = createWriteLinkedTypesFile(app);
    writeLinkedTypesFile();
  });
}

/**
 * Write linked types file
 */
function createWriteLinkedTypesFile(app) {
  return () => {
    if (!app || !app.options) {
      return;
    }
    const outputDir = app.options.getValue("out") || "docs";
    const resolvedOutputDir = path.resolve(outputDir);
    const linkedTypesFile = path.join(resolvedOutputDir, ".linked-types.json");
    try {
      // Ensure content directory exists
      if (!fs.existsSync(resolvedOutputDir)) {
        fs.mkdirSync(resolvedOutputDir, { recursive: true });
      }
      fs.writeFileSync(
        linkedTypesFile,
        JSON.stringify(Array.from(linkedTypeNames)),
        "utf-8"
      );
    } catch (e) {
      // Ignore errors writing the file
      console.warn("Warning: Could not write linked types file:", e.message);
    }
  };
}

/**
 * Insert a Mintlify Panel with links to method headings (###) for type docs
 */
function addOnThisPagePanel(content, page) {
  if (!PANELS_ENABLED) {
    return content;
  }
  const links = getPanelLinksForPage(page, content);
  if (!links || links.length === 0) {
    return content;
  }
  if (content.includes('<Icon icon="align-left" /> **On this page**')) {
    return content;
  }

  const panelLines = [
    "<Panel>",
    "",
    '<Icon icon="align-left" /> **On this page**',
    "",
    ...links.map(({ heading, anchor }) => `- [${heading}](#${anchor})`),
    "",
    "</Panel>",
    "",
  ];

  const panelBlock = panelLines.join("\n");
  const firstSectionIndex = content.indexOf("\n## ");
  if (firstSectionIndex === -1) {
    return `${content}\n\n${panelBlock}`;
  }
  const insertionPoint = firstSectionIndex + 1;
  return `${content.slice(0, insertionPoint)}${panelBlock}${content.slice(
    insertionPoint
  )}`;
}

function getPanelLinksForPage(page, content) {
  if (!page?.model || !page.url) {
    return null;
  }
  if (isTypeDoc(page)) {
    return extractHeadings(content, /^###\s+(.+?)\s*$/gm);
  }
  if (isFunctionDoc(page)) {
    return extractHeadings(content, /^##\s+(.+?)\s*$/gm);
  }
  return null;
}

function isTypeDoc(page) {
  const allowedKinds = new Set([
    ReflectionKind.Interface,
    ReflectionKind.Class,
  ]);
  return (
    allowedKinds.has(page.model.kind) &&
    (page.url.startsWith("interfaces/") || page.url.startsWith("classes/"))
  );
}

function isFunctionDoc(page) {
  return (
    page.model.kind === ReflectionKind.Function &&
    page.url.startsWith("functions/")
  );
}

function extractHeadings(content, regex) {
  const headings = [];
  let match;
  while ((match = regex.exec(content)) !== null) {
    const heading = match[1].trim();
    if (!heading) {
      continue;
    }
    headings.push({ heading, anchor: slugifyHeading(heading) });
  }
  return headings;
}

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/[`~!@#$%^&*()+={}\[\]|\\:;"'<>,.?]/g, "")
    .replace(/\s+/g, "-");
}

function stripAutoGeneratedTypeLinks(content) {
  return content.replace(/^>\s*\*\*.*$/gm, (line) => {
    const withoutCodeLinks = line.replace(/\[`([^`]+)`\]\([^)]+\)/g, "`$1`");
    return withoutCodeLinks.replace(/\[([A-Za-z0-9_.]+)\]\(([^)]+)\)/g, "$1");
  });
}

function fixEscapedTypeCharacters(content) {
  // Fix escaped pipes - TypeDoc escapes | as \| in the output
  // This is visible in the rendered Mintlify pages
  // Simply replace all instances of \| with | in the entire content
  return content.replace(/\\\|/g, "|");
}

function appendUnionValueFields(content, type) {
  const summaries = type?.type === "union" ? type.elementSummaries : undefined;
  if (!summaries || !type.types.every((t) => t.type === "literal")) return content;
  const fields = type.types.map((t, i) => {
    const text = (summaries[i] ?? []).map((part) => part.text).join("").trim();
    return `<ResponseField name="${t.value}">\n\n${text}\n\n</ResponseField>`;
  });
  // Each value is listed below with its comment, so the one-line union signature only repeats them.
  const withoutSignature = content.replace(/^> \*\*\w+\*\* = .*\n+/m, "");
  return `${withoutSignature.trimEnd()}\n\n${fields.join("\n\n")}\n`;
}

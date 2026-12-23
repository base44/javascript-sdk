import { describe, test, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { syncModels, syncToolStatus, syncConnectors, previewNote, staleNote, CONNECTOR_ROW_RE, SyncError } from "../../../scripts/drift/sync-sdk.mjs";

const EXTRACT = fileURLToPath(new URL("../../../scripts/drift/extract_apper.py", import.meta.url));

const INTEGRATIONS = [
  "export interface InvokeLLMParams {",
  "  /** Model.",
  "   *",
  '   * Options: `"a"`, `"old"`',
  "   */",
  "  model?: 'a' | 'old';",
  "}",
].join("\n");

const AGENTS = [
  "export interface Other {",
  '  status: "x";',
  "}",
  "export interface AgentMessageToolCall {",
  '  status: "running" | "success";',
  "}",
].join("\n");

const CONNECTORS = [
  " * ## Available connectors",
  " *",
  " * | Service | Type identifier |",
  " * |---|---|",
  " * | Airtable | `airtable` |",
  " * | Slack | `slack` |",
  " * | Zoom | `zoom` |",
  " *",
].join("\n");

describe("syncModels", () => {
  test("adds offered models, keeps retired ones in the union, and lists only offered ones as options", () => {
    const { text, added, retired } = syncModels(INTEGRATIONS, ["a", "b", "c"]);
    expect(text).toContain("model?: 'a' | 'b' | 'c' | 'old';");
    expect(text).toContain('Options: `"a"`, `"b"`, `"c"`');
    expect(added).toEqual(["b", "c"]);
    expect(retired).toEqual(["old"]);
  });

  test("refuses values that would break the TS literal and suspiciously short lists", () => {
    expect(() => syncModels(INTEGRATIONS, ["a", "b", "bad'quote"])).toThrow(SyncError);
    expect(() => syncModels(INTEGRATIONS, ["a"])).toThrow(SyncError);
  });
});

describe("previewNote", () => {
  test("names only the added models that are launch previews", () => {
    expect(previewNote(["a", "b"], ["b", "c"])).toContain("`b` is still open per app owner under a launch flag");
    expect(previewNote(["a", "b"], ["b", "c"])).not.toContain("`a`");
  });

  test("is empty when no added model is a launch preview, or the extract has no preview list", () => {
    expect(previewNote(["a"], ["b"])).toBeNull();
    expect(previewNote(["a"])).toBeNull();
  });
});

describe("syncToolStatus", () => {
  test("appends new values only inside AgentMessageToolCall", () => {
    const { text, added, retired } = syncToolStatus(AGENTS, ["running", "error"]);
    expect(text).toContain('  status: "running" | "success" | "error";');
    expect(text).toContain('  status: "x";');
    expect(added).toEqual(["error"]);
    expect(retired).toEqual(["success"]);
  });
});

describe("syncConnectors", () => {
  test("inserts new connectors alphabetically, applies display-name overrides, removes dropped ones", () => {
    const { text, added, removed } = syncConnectors(CONNECTORS, [
      { type: "airtable", name: "Airtable" },
      { type: "github", name: "GitHub API" },
      { type: "zoom", name: "Zoom" },
    ]);
    const rows = text.split("\n").filter((l: string) => l.startsWith(" * | ") && l.includes("`"));
    expect(rows).toEqual([" * | Airtable | `airtable` |", " * | GitHub | `github` |", " * | Zoom | `zoom` |"]);
    expect(added).toEqual([{ name: "GitHub", type: "github" }]);
    expect(removed).toEqual(["slack"]);
  });

  test("refuses a catalog that suddenly lists far fewer connectors", () => {
    expect(() => syncConnectors(CONNECTORS, [{ type: "airtable", name: "Airtable" }])).toThrow(SyncError);
  });

  const ALIASED = CONNECTORS.replace(" * | Slack |", " * | Facebook Pages | `facebook_pages` |\n * | Slack |");
  const SEED = [
    { type: "airtable", name: "Airtable" },
    { type: "facebook", name: "Facebook" },
    { type: "slack", name: "Slack" },
    { type: "zoom", name: "Zoom" },
  ];
  const withFacebook = (...types: string[]) => [
    ...SEED.filter((c) => c.type !== "facebook"),
    ...types.map((type) => ({ type, name: "Facebook" })),
  ];

  test("keeps a row listed under its alias while the seed lists either type, and adds neither", () => {
    for (const seed of [SEED, withFacebook("facebook", "facebook_pages")]) {
      expect(syncConnectors(ALIASED, seed)).toMatchObject({ text: ALIASED, added: [], removed: [], stale: [] });
    }
  });

  test("removes an aliased row when the seed lists neither type", () => {
    expect(syncConnectors(ALIASED, withFacebook())).toMatchObject({ text: CONNECTORS, removed: ["facebook_pages"], stale: [] });
  });

  test("adds a connector back once, under the table's type, not the seed's", () => {
    for (const seed of [SEED, withFacebook("facebook", "facebook_pages"), withFacebook("facebook_pages", "facebook")]) {
      const { text, added } = syncConnectors(CONNECTORS, seed);
      expect(text).toBe(ALIASED);
      expect(added).toEqual([{ name: "Facebook Pages", type: "facebook_pages" }]);
    }
  });

  test("reports an alias once the seed lists the table's type instead of its own", () => {
    const { text, stale } = syncConnectors(ALIASED, withFacebook("facebook_pages"));
    expect(text).toBe(ALIASED);
    expect(stale).toEqual(["facebook_pages"]);
    expect(staleNote(stale)).toContain("now uses the table's type identifier for `facebook_pages`. Remove it from");
    expect(staleNote([])).toBeNull();
  });

  test("the SDK's own table needs no change against a seed that names Facebook Pages `facebook`", () => {
    const ts = readFileSync(fileURLToPath(new URL("../../../src/modules/connectors.types.ts", import.meta.url)), "utf8");
    const types = ts.split("\n").flatMap((l) => CONNECTOR_ROW_RE.exec(l)?.[2] ?? []);
    expect(types).toContain("facebook_pages");
    const seed = types.map((t) => ({ type: t === "facebook_pages" ? "facebook" : t, name: t }));
    expect(syncConnectors(ts, seed)).toMatchObject({ text: ts, added: [], removed: [], stale: [] });
  });
});

describe("extract_apper.py", () => {
  function apper(files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), "apper-"));
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    return root;
  }
  const extract = (root: string, check: string) =>
    JSON.parse(execFileSync("python3", [EXTRACT, "--apper", root, check], { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }));

  test("offered models leave out legacy models and automatic", () => {
    const root = apper({
      "backend/app/integrations/core/runtime_model_config.py": [
        "class RuntimeModel(str, Enum):",
        '    AUTOMATIC = "automatic"',
        '    NEW = "new_model"',
        '    OLD = "old_model"',
        "_LEGACY_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.OLD})",
      ].join("\n"),
    });
    expect(extract(root, "models")).toEqual({ offered: ["new_model"], preview: [] });
  });

  test("launch previews are offered and also listed under preview", () => {
    const root = apper({
      "backend/app/integrations/core/runtime_model_config.py": [
        "class RuntimeModel(str, Enum):",
        '    AUTOMATIC = "automatic"',
        '    NEW = "new_model"',
        '    PREVIEW = "preview_model"',
        '    OLD = "old_model"',
        "_LEGACY_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.OLD})",
        "_LAUNCH_PREVIEW_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.PREVIEW})",
      ].join("\n"),
    });
    expect(extract(root, "models")).toEqual({ offered: ["new_model", "preview_model"], preview: ["preview_model"] });
  });

  const MODELS_FILE = "backend/app/integrations/core/runtime_model_config.py";
  const GATED = "_GATED_RUNTIME_MODELS = _LAUNCH_PREVIEW_RUNTIME_MODELS | STAFF_RUNTIME_MODELS";
  const gatedModels = ({ gated = GATED, extra = [] as string[] } = {}) =>
    apper({
      [MODELS_FILE]: [
        "class RuntimeModel(str, Enum):",
        '    AUTOMATIC = "automatic"',
        '    NEW = "new_model"',
        '    PREVIEW = "preview_model"',
        "    # Open only to apps whose owner is staff.",
        '    HAIKU = "staff_model"',
        '    OLD = "old_model"',
        "_LEGACY_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.OLD})",
        "_LAUNCH_PREVIEW_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.PREVIEW})",
        "STAFF_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.HAIKU})",
        gated,
        "def _is_unlisted(model):",
        '    """Hide legacy and gated models."""',
        "    return model in _LEGACY_RUNTIME_MODELS or model in _GATED_RUNTIME_MODELS",
        ...extra,
      ].join("\n"),
    });
  const extractError = (root: string) => {
    try {
      execFileSync("python3", [EXTRACT, "--apper", root, "models"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    } catch (e) {
      return String((e as { stderr: string }).stderr);
    }
    throw new Error("extract_apper.py didn't fail");
  };

  test("staff-only models are not offered", () => {
    expect(extract(gatedModels(), "models")).toEqual({ offered: ["new_model", "preview_model"], preview: ["preview_model"] });
  });

  test("a staff set naming a member RuntimeModel doesn't have stops the run", () => {
    const root = apper({
      [MODELS_FILE]: [
        "class RuntimeModel(str, Enum):",
        '    NEW = "new_model"',
        "_LEGACY_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.NEW})",
        "STAFF_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset({RuntimeModel.GONE})",
      ].join("\n"),
    });
    expect(extractError(root)).toContain("STAFF_RUNTIME_MODELS names members RuntimeModel doesn't have: ['GONE']");
  });

  test("a gate name the check doesn't handle stops the run", () => {
    expect(extractError(gatedModels({ extra: ["def is_staff_owner(app):", "    return app.owner.is_staff"] }))).toContain(
      "gate names this check doesn't handle: ['is_staff', 'is_staff_owner']",
    );
  });

  test("a gated set the check doesn't handle stops the run", () => {
    const root = gatedModels({
      gated: `${GATED} | _BETA_RUNTIME_MODELS`,
      extra: ["_BETA_RUNTIME_MODELS: frozenset[RuntimeModel] = frozenset()"],
    });
    expect(extractError(root)).toContain("_GATED_RUNTIME_MODELS includes sets this check doesn't handle: ['_BETA_RUNTIME_MODELS']");
  });

  test("tool statuses come from the Literal inside Annotated", () => {
    const root = apper({
      "backend/app/ai/models/message.py": [
        "class ToolCall(BaseModel):",
        "    status: Annotated[",
        '        Literal["running", "success"], _PUBLIC,',
        '    ] = Field(default="running")',
      ].join("\n"),
    });
    expect(extract(root, "tool-status")).toEqual({ values: ["running", "success"] });
  });

  test("flagged and beta connectors are counted, not named", () => {
    const root = apper({
      "backend/app/external_auth/integrations/config/connectors.json": JSON.stringify([
        { integration_type: "slack", display: { display_name: "Slack" } },
        { integration_type: "secret", display: { display_name: "Secret" } },
        { integration_type: "early", display: { display_name: "Early", display_status: "beta" } },
      ]),
      "backend/app/external_auth/models/constants.py": 'INTEGRATION_FEATURE_FLAGS: dict[str, FeatureFlag] = {"secret": FeatureFlag.X}',
    });
    expect(extract(root, "connectors")).toEqual({ connectors: [{ type: "slack", name: "Slack" }], gated: 2 });
  });
});

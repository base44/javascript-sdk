import { describe, expect, test } from "vitest";
// @ts-expect-error: a plain .mjs build script, with no type declarations
import { dataSchema, maturities } from "../../scripts/webhook-maturity.mjs";

const message = (name: string, key: string, maturity?: string) => ({
  name,
  summary: "App renamed",
  payload: { $ref: `#/components/schemas/${key}Event` },
  ...(maturity ? { "x-base44-event": { maturity, audience: ["app"] } } : {}),
});

const asyncapi = {
  components: {
    messages: {
      AppCreatedV1: message("app.created.v1", "AppCreatedV1", "beta"),
      AppRenamedV1: message("app.renamed.v1", "AppRenamedV1", "alpha"),
    },
    schemas: {
      CloudEvent: { type: "object" },
      AppRenamedV1Event: {
        allOf: [
          { $ref: "#/components/schemas/CloudEvent" },
          { type: "object", properties: { data: { $ref: "#/components/schemas/AppRenamedV1" } } },
        ],
      },
      AppRenamedV1: {
        type: "object",
        properties: {
          name: { type: "string" },
          owner: { $ref: "#/components/schemas/Owner" },
        },
      },
      Owner: { type: "object", properties: { kind: { $ref: "#/components/schemas/OwnerKind" } } },
      OwnerKind: { enum: ["user", "team"] },
      Unrelated: { type: "string" },
    },
  },
};

describe("maturities", () => {
  test("each listed event gets its maturity, alpha included", () => {
    expect(maturities(asyncapi)).toEqual({ "app.created.v1": "beta", "app.renamed.v1": "alpha" });
  });

  test("a type that left the document keeps its last maturity; a listed one is updated", () => {
    const previous = { "app.renamed.v1": "beta", "app.retired.v1": "ga" };
    expect(maturities(asyncapi, previous)).toEqual({
      "app.retired.v1": "ga",
      "app.created.v1": "beta",
      "app.renamed.v1": "alpha",
    });
  });

  test("an event with no maturity is an error", () => {
    const bare = { components: { messages: { A: message("a.v1", "A") } } };
    expect(() => maturities(bare)).toThrow("a.v1 has no x-base44-event.maturity");
  });
});

describe("dataSchema", () => {
  test("is the data schema, with every schema it refers to in $defs", () => {
    expect(dataSchema(asyncapi, "app.renamed.v1")).toEqual({
      type: "object",
      title: "app.renamed.v1",
      description: "App renamed.",
      properties: { name: { type: "string" }, owner: { $ref: "#/$defs/Owner" } },
      $defs: {
        Owner: { type: "object", properties: { kind: { $ref: "#/$defs/OwnerKind" } } },
        OwnerKind: { enum: ["user", "team"] },
      },
    });
  });

  test("an event the document doesn't list is an error", () => {
    expect(() => dataSchema(asyncapi, "app.gone.v1")).toThrow("app.gone.v1 is not in the AsyncAPI document");
  });
});

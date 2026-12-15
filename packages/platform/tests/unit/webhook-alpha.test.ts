import { describe, expect, test } from "vitest";
// @ts-expect-error: a plain .mjs build script, with no type declarations
import { alphaEvents, dataSchema } from "../../scripts/webhook-alpha.mjs";

const webhook = (key: string, summary: string) => ({
  post: { summary, requestBody: { content: { "application/json": { schema: { $ref: `#/components/schemas/${key}Event` } } } } },
});

const alphaSpec = {
  webhooks: {
    "app.archived.v1": webhook("AppArchivedV1", "App archived"),
    "app.created.v1": webhook("AppCreatedV1", "App created"),
  },
  components: {
    schemas: {
      AppArchivedV1Event: { type: "object", properties: { data: { $ref: "#/components/schemas/AppArchivedV1Data" } } },
      AppArchivedV1Data: {
        title: "app.archived.v1",
        description: "The `data` object of `app.archived.v1`.",
        type: "object",
        properties: { app_id: { type: "string" }, owner: { $ref: "#/components/schemas/AppArchivedV1Owner" } },
      },
      AppArchivedV1Owner: { type: "object", properties: { kind: { $ref: "#/components/schemas/AppArchivedV1OwnerKind" } } },
      AppArchivedV1OwnerKind: { enum: ["user", "team"] },
      Unrelated: { type: "string" },
    },
  },
};

describe("alphaEvents", () => {
  test("adds the alpha spec's events, leaving out any the public spec lists", () => {
    expect(alphaEvents(["app.created.v1"], alphaSpec, [])).toEqual(["app.archived.v1"]);
  });

  test("drops a promoted event and keeps one the alpha spec no longer lists", () => {
    const previous = ["app.renamed.v1", "app.retired.v1"];
    expect(alphaEvents(["app.created.v1", "app.renamed.v1"], alphaSpec, previous)).toEqual([
      "app.retired.v1",
      "app.archived.v1",
    ]);
  });

  test("with no alpha spec, keeps the previous ones that aren't public", () => {
    expect(alphaEvents(["app.renamed.v1"], null, ["app.renamed.v1", "app.archived.v1"])).toEqual(["app.archived.v1"]);
  });
});

describe("dataSchema", () => {
  test("is the data schema, with the summary and every schema it refers to in $defs", () => {
    expect(dataSchema(alphaSpec, "app.archived.v1")).toEqual({
      title: "app.archived.v1",
      description: "The `data` object of `app.archived.v1`. App archived.",
      type: "object",
      properties: { app_id: { type: "string" }, owner: { $ref: "#/$defs/AppArchivedV1Owner" } },
      $defs: {
        AppArchivedV1Owner: { type: "object", properties: { kind: { $ref: "#/$defs/AppArchivedV1OwnerKind" } } },
        AppArchivedV1OwnerKind: { enum: ["user", "team"] },
      },
    });
  });

  test("an event the spec doesn't list is an error", () => {
    expect(() => dataSchema(alphaSpec, "app.gone.v1")).toThrow("app.gone.v1 is not in the spec's webhooks");
  });
});

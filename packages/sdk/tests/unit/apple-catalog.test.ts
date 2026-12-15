import { Buffer } from "node:buffer";
import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppleProductCatalog } from "../../src/modules/payments/iap/catalog.js";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const config = {
  appAppleId: 123456789, issuerId: "team-issuer", keyId: "team-key",
  signingKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};
const apple = "https://api.appstoreconnect.apple.com";
const app = { data: { type: "apps", id: "123456789" } };
const group = { type: "subscriptionGroups", id: "2145" };
const membership = { name: "Monthly", productId: "shop.monthly", groupId: group.id, period: "ONE_MONTH" } as const;
const server = vi.fn<typeof fetch>();
const catalog = createAppleProductCatalog(config);

describe("owner setup in App Store Connect", () => {
  beforeEach(() => { vi.stubGlobal("fetch", server.mockReset()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ["Consumable", { inAppPurchaseType: "CONSUMABLE" }],
    ["Non-Consumable", { inAppPurchaseType: "NON_CONSUMABLE", familySharable: false }],
  ] as const)(
    "creates a %s in the configured app with a signed, short-lived team token",
    async (type, attributes) => {
      const product = { name: "Starter pack", productId: "shop.starter" };
      server.mockResolvedValueOnce(Response.json({ data: { type: "inAppPurchases", id: "823654" } }, { status: 201 }));
      const now = Math.floor(Date.now() / 1000);
      await expect(catalog.createProduct({ ...product, type })).resolves.toEqual({ id: "823654", productId: product.productId });
      const [[url, request]] = server.mock.calls;
      expect(url).toBe(apple + "/v2/inAppPurchases");
      expect(request).toMatchObject({ method: "POST", redirect: "error", signal: expect.any(AbortSignal) });
      expect(JSON.parse(String(request?.body))).toEqual({
        data: {
          type: "inAppPurchases", attributes: { ...product, ...attributes },
          relationships: { app },
        },
      });
      const headers = new Headers(request?.headers);
      expect(headers.get("content-type")).toBe("application/json");
      const [scheme, jwt] = headers.get("authorization")!.split(" ");
      expect(scheme).toBe("Bearer");
      const [header, payload, signature] = jwt.split(".");
      expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: config.keyId, typ: "JWT" });
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      expect(claims).toEqual({ iss: config.issuerId, iat: expect.any(Number), exp: expect.any(Number), aud: "appstoreconnect-v1" });
      expect(claims.iat).toBeGreaterThanOrEqual(now);
      expect(claims.exp - claims.iat).toBe(120);
      expect(verify("sha256", Buffer.from(header + "." + payload),
        { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
    },
  );

  it("creates a group and checks its membership in this app before adding an auto-renewable plan", async () => {
    server.mockResolvedValueOnce(Response.json({ data: group }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ data: [], links: { next: apple + "/v1/apps/123456789/subscriptionGroups?cursor=second" } }))
      .mockResolvedValueOnce(Response.json({ data: [group] }))
      .mockResolvedValueOnce(Response.json({ data: { type: "subscriptions", id: "1234" } }, { status: 201 }));
    const created = await catalog.createSubscriptionGroup({ name: "Membership" });
    expect(created.id).toBe(group.id);
    const plan = await catalog.createSubscription({ ...membership, groupId: created.id });
    expect(plan).toEqual({ id: "1234", productId: membership.productId });
    expect(server.mock.calls.map(([url, request]) => [request?.method, url])).toEqual([
      ["POST", apple + "/v1/subscriptionGroups"],
      ["GET", apple + "/v1/apps/123456789/subscriptionGroups?limit=200"],
      ["GET", apple + "/v1/apps/123456789/subscriptionGroups?limit=200&cursor=second"],
      ["POST", apple + "/v1/subscriptions"],
    ]);
    expect(JSON.parse(String(server.mock.calls[0][1]?.body))).toEqual({
      data: { type: "subscriptionGroups", attributes: { referenceName: "Membership" }, relationships: { app } },
    });
    expect(JSON.parse(String(server.mock.calls[3][1]?.body))).toEqual({
      data: {
        type: "subscriptions", relationships: { group: { data: group } },
        attributes: { name: "Monthly", productId: "shop.monthly", subscriptionPeriod: "ONE_MONTH", familySharable: false },
      },
    });
  });

  it("refuses to add a plan to another app's group even with a team-wide key", async () => {
    server.mockResolvedValueOnce(Response.json({ data: [{ ...group, id: "12345" }] }));
    await expect(catalog.createSubscription(membership)).rejects.toThrow("configured app");
    expect(server.mock.calls.map(([, request]) => request?.method)).toEqual(["GET"]);
  });

  it("reports conflicts without retrying or echoing Apple's response body", async () => {
    server.mockResolvedValueOnce(Response.json({ errors: [{ detail: "private details" }] }, { status: 409 }));
    const result = catalog.createProduct({ productId: "shop.credits", name: "Credits", type: "Consumable" });
    await expect(result).rejects.toThrow(/conflict/i);
    await expect(result).rejects.not.toThrow("private details");
    expect(server).toHaveBeenCalledTimes(1);
  });

  it("does not reserve a product ID with an invalid product definition", async () => {
    await expect(catalog.createProduct({ productId: "bad id", name: "Credits", type: "Consumable" })).rejects.toThrow(TypeError);
    await expect(catalog.createSubscription({ ...membership, period: "P1M" as never })).rejects.toThrow(TypeError);
    expect(server).not.toHaveBeenCalled();
  });
});

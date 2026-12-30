import { Buffer } from "node:buffer";
import { vi } from "vitest";
import * as apple from "../../../src/modules/payments/iap/apple-roots.js";
import fixture from "./apple-notifications.json";

// Each synthetic chain has its own test root. No private keys are stored.
export function trustFixtures(...headers: { x5c: string[] }[]) {
  const roots = headers.map(header => Buffer.from(header.x5c[2], "base64"));
  vi.spyOn(apple, "appleTrust").mockReturnValue({ roots, online: false });
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jws = (header: object, claims: object, signature: string) => [encode(header), encode(claims), signature].join(".");

export function signedSample(header: object, sample: { claims: object; signature: string }, base?: object) {
  return jws(header, { ...base, ...sample.claims }, sample.signature);
}

export function purchase(key: keyof typeof fixture.device) {
  return { signedTransaction: signedSample(fixture.header, fixture.device[key]) };
}

export function signedNotification(key: keyof typeof fixture.samples) {
  const sample = fixture.samples[key];
  const signedTransactionInfo = "transaction" in sample
    ? jws(fixture.header, { ...fixture.transaction, ...sample.transaction }, sample.transactionSignature)
    : undefined;
  const data = { ...fixture.app, signedTransactionInfo };
  return jws(fixture.header, { ...sample.notification, version: "2.0", data }, sample.signature);
}

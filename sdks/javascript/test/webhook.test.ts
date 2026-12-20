import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyWebhook, verifyWebhookSignature } from "../src/index";

const SECRET = "whsec_test";
const body = JSON.stringify({ event: "capture.completed", data: { id: "cap_1" } });
const nowSec = 1_800_000_000;
const now = nowSec * 1000;
const TS = String(nowSec);

function sign(ts: number | string, b: string | Buffer = body, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(`${ts}.${b}`).digest("hex")}`;
}

describe("verifyWebhookSignature", () => {
  it("accepts a valid signature over a string body within the tolerance", async () => {
    await expect(
      verifyWebhookSignature(body, sign(nowSec - 10), nowSec - 10, SECRET, { now }),
    ).resolves.toBe(true);
  });

  it("accepts Uint8Array, Buffer and ArrayBuffer payloads", async () => {
    const buf = Buffer.from(body);
    const u8 = new Uint8Array(buf);
    for (const payload of [buf, u8, u8.buffer.slice(0)]) {
      await expect(verifyWebhookSignature(payload, sign(TS), TS, SECRET, { now })).resolves.toBe(
        true,
      );
    }
  });

  it("is tolerant of header case and whitespace", async () => {
    const sig = sign(TS).replace("sha256=", "SHA256=").toUpperCase();
    await expect(
      verifyWebhookSignature(body, `  ${sig}  `, ` ${TS} `, SECRET, { now }),
    ).resolves.toBe(true);
  });

  it.each([
    ["wrong secret", () => sign(TS, body, "other")],
    ["tampered body", () => sign(TS, body + " ")],
    ["missing prefix", () => sign(TS).slice("sha256=".length)],
    ["other algorithm", () => sign(TS).replace("sha256", "sha1")],
    ["non-hex digest", () => "sha256=zz"],
    ["odd-length digest", () => "sha256=abc"],
    ["empty digest", () => "sha256="],
    ["truncated digest", () => sign(TS).slice(0, -2)],
    [
      "body-only signature",
      () => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`,
    ],
  ])("rejects %s", async (_name, header) => {
    await expect(verifyWebhookSignature(body, header(), TS, SECRET, { now })).resolves.toBe(false);
  });

  it.each([null, undefined, ""])("rejects a missing signature (%j)", async (header) => {
    await expect(verifyWebhookSignature(body, header, TS, SECRET, { now })).resolves.toBe(false);
  });

  it.each([null, undefined, "", "12abc"])(
    "rejects a missing or malformed timestamp (%j)",
    async (ts) => {
      await expect(verifyWebhookSignature(body, sign(TS), ts, SECRET, { now })).resolves.toBe(
        false,
      );
    },
  );

  it("rejects an empty secret", async () => {
    await expect(verifyWebhookSignature(body, sign(TS, body, ""), TS, "", { now })).resolves.toBe(
      false,
    );
  });

  it("validates the payload only as a raw body (re-serialized JSON fails)", async () => {
    const raw = '{"b":1,  "a":2}';
    const reserialized = JSON.stringify(JSON.parse(raw));
    await expect(
      verifyWebhookSignature(reserialized, sign(TS, raw), TS, SECRET, { now }),
    ).resolves.toBe(false);
  });

  it("rejects a signature older or newer than the tolerance", async () => {
    for (const ts of [nowSec - 301, nowSec + 301]) {
      await expect(verifyWebhookSignature(body, sign(ts), ts, SECRET, { now })).resolves.toBe(
        false,
      );
    }
    const old = nowSec - 3000;
    await expect(
      verifyWebhookSignature(body, sign(old), old, SECRET, { toleranceSeconds: 3600, now }),
    ).resolves.toBe(true);
    await expect(
      verifyWebhookSignature(body, sign(old), old, SECRET, { toleranceSeconds: null, now }),
    ).resolves.toBe(true);
  });

  it("rejects a swapped timestamp (replay with a fresh timestamp)", async () => {
    await expect(
      verifyWebhookSignature(body, sign(nowSec - 1000), nowSec, SECRET, { now }),
    ).resolves.toBe(false);
  });
});

describe("verifyWebhook", () => {
  it("reads the headers from a plain object or a Headers instance", async () => {
    const ts = Math.floor(Date.now() / 1000);
    const nodeHeaders = {
      "x-pixelhook-timestamp": String(ts),
      "x-pixelhook-signature-v2": sign(ts),
      "x-pixelhook-delivery-id": "dlv_1",
    };
    await expect(verifyWebhook(body, nodeHeaders, SECRET)).resolves.toBe(true);
    await expect(verifyWebhook(body, new Headers(nodeHeaders), SECRET)).resolves.toBe(true);
    await expect(
      verifyWebhook(body, { ...nodeHeaders, "x-pixelhook-signature-v2": sign(ts - 1) }, SECRET),
    ).resolves.toBe(false);
    await expect(verifyWebhook(body, {}, SECRET)).resolves.toBe(false);
  });
});

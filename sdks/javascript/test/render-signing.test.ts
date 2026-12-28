import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PixelhookClient,
  createSignedRenderUrl,
  type RenderSigningCredentials,
} from "../src/index";

// Contract test vector (shared by the server and both SDKs).
const VECTOR = {
  secret: "prs_test_secret",
  kid: "rsk_testkey000000001",
  projectId: "proj_123",
  url: "https://example.com/",
  exp: 1893456000,
  canonical:
    "v2|rsk_testkey000000001|proj_123|https://example.com/|png|desktop|0|light|86400|1893456000",
  sig: "9c89898199c42119244550dfbbaf2e5cb0f0cfa70681c7ef6a227e5b0802befa",
};
// 2029-06-01: the vector's exp (2030-01-01) is in the future and within 400 days.
const NOW = Date.UTC(2029, 5, 1);

const credentials: RenderSigningCredentials = {
  projectId: VECTOR.projectId,
  keyId: VECTOR.kid,
  signingSecret: VECTOR.secret,
};

const hmac = (canonical: string) =>
  createHmac("sha256", VECTOR.secret).update(canonical).digest("hex");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createSignedRenderUrl", () => {
  it("reproduces the contract test vector", async () => {
    expect(hmac(VECTOR.canonical)).toBe(VECTOR.sig);
    const out = await createSignedRenderUrl(
      { url: VECTOR.url, expiresAt: VECTOR.exp, now: NOW },
      credentials,
    );
    const u = new URL(out.signedUrl);
    expect(u.origin + u.pathname).toBe("https://pixelhook.dev/api/v1/render");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      projectId: "proj_123",
      url: "https://example.com/",
      format: "png",
      deviceProfile: "desktop",
      fullPage: "0",
      colorScheme: "light",
      cacheTtl: "86400",
      exp: "1893456000",
      sv: "2",
      kid: "rsk_testkey000000001",
      sig: VECTOR.sig,
    });
    expect(out.relativePath).toBe(`/api/v1/render?${u.searchParams.toString()}`);
    expect(out.exp).toBe(VECTOR.exp);
    expect(out.expiresAt).toBe("2030-01-01T00:00:00.000Z");
    expect(out.htmlEmbed).toContain(`src="${out.signedUrl.replace(/&/g, "&amp;")}"`);
  });

  it("produces the same signature from the explicit defaults", async () => {
    const out = await createSignedRenderUrl(
      {
        url: VECTOR.url,
        format: "png",
        deviceProfile: "desktop",
        fullPage: false,
        colorScheme: "light",
        cacheTtl: 86400,
        expiresAt: new Date(VECTOR.exp * 1000),
        now: NOW,
      },
      credentials,
    );
    expect(new URL(out.signedUrl).searchParams.get("sig")).toBe(VECTOR.sig);
  });

  it("refuses values the server always refuses", async () => {
    const sign = (options: object, creds: object = {}) =>
      createSignedRenderUrl(
        { url: VECTOR.url, now: NOW, ...options },
        { ...credentials, ...creds },
      );
    await expect(sign({ url: "https://example.com/?a=1|2" })).rejects.toThrow(/%7C/);
    await expect(sign({ deviceProfile: "desktop|1" })).rejects.toThrow(/deviceProfile/);
    await expect(sign({}, { projectId: "proj|1" })).rejects.toThrow(/projectId/);
    const base = "https://example.com/";
    const url = base + "a".repeat(2000 - base.length);
    await expect(sign({ url })).resolves.toHaveProperty("signedUrl");
    await expect(sign({ url: `${url}a` })).rejects.toThrow(/at most 2000/);
    await expect(sign({ url: "https://example.com/?a=1%7C2" })).resolves.toHaveProperty(
      "signedUrl",
    );
  });

  it("defaults the expiry to 30 days from now", async () => {
    const out = await createSignedRenderUrl({ url: VECTOR.url, now: NOW }, credentials);
    expect(out.exp).toBe(NOW / 1000 + 30 * 86400);
    const sig = new URL(out.signedUrl).searchParams.get("sig");
    expect(sig).toBe(
      hmac(`v2|${VECTOR.kid}|proj_123|https://example.com/|png|desktop|0|light|86400|${out.exp}`),
    );
  });

  it("honors expiresInSeconds", async () => {
    const out = await createSignedRenderUrl(
      { url: VECTOR.url, expiresInSeconds: 3600, now: NOW },
      credentials,
    );
    expect(out.exp).toBe(NOW / 1000 + 3600);
  });

  it("signs every option, with resizeWidth and redact appended in the fixed order", async () => {
    const out = await createSignedRenderUrl(
      {
        url: "https://example.com/a b?x=1&y=ü",
        format: "avif",
        deviceProfile: "iphone_15_pro",
        fullPage: true,
        colorScheme: "dark",
        cacheTtl: 0,
        resizeWidth: 1200,
        // Deliberately out of order and with a disabled key.
        redaction: { tokens: true, emails: true, phones: false, ssn: true, creditCards: true },
        expiresAt: VECTOR.exp,
        now: NOW,
      },
      { ...credentials, baseUrl: "https://render.example.com/" },
    );
    const u = new URL(out.signedUrl);
    expect(u.origin).toBe("https://render.example.com");
    const q = Object.fromEntries(u.searchParams);
    expect(q.url).toBe("https://example.com/a b?x=1&y=ü");
    expect(q.redact).toBe("emails,creditCards,ssn,tokens");
    expect(q.resizeWidth).toBe("1200");
    expect(q.sig).toBe(
      hmac(
        "v2|rsk_testkey000000001|proj_123|https://example.com/a b?x=1&y=ü|avif|iphone_15_pro|1|dark|0|1893456000|w=1200|r=emails,creditCards,ssn,tokens",
      ),
    );
  });

  it("orders all five redact keys as emails,phones,creditCards,ssn,tokens", async () => {
    const out = await createSignedRenderUrl(
      {
        url: VECTOR.url,
        redaction: { ssn: true, tokens: true, creditCards: true, phones: true, emails: true },
        expiresAt: VECTOR.exp,
        now: NOW,
      },
      credentials,
    );
    expect(new URL(out.signedUrl).searchParams.get("redact")).toBe(
      "emails,phones,creditCards,ssn,tokens",
    );
  });

  it("omits redact when no redaction key is enabled", async () => {
    const out = await createSignedRenderUrl(
      { url: VECTOR.url, redaction: { emails: false }, expiresAt: VECTOR.exp, now: NOW },
      credentials,
    );
    const q = new URL(out.signedUrl).searchParams;
    expect(q.has("redact")).toBe(false);
    expect(q.get("sig")).toBe(VECTOR.sig);
  });

  it("makes no network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await createSignedRenderUrl({ url: VECTOR.url }, credentials);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ url: "ftp://example.com/" }, /http/],
    [{ url: "javascript:alert(1)" }, /http/],
    [{ url: "/relative" }, /http/],
    [{ url: "" }, /url/],
    [{ url: VECTOR.url, format: "webp" as "png" }, /format/],
    [{ url: VECTOR.url, colorScheme: "blue" as "light" }, /colorScheme/],
    [{ url: VECTOR.url, cacheTtl: -1 }, /cacheTtl/],
    [{ url: VECTOR.url, resizeWidth: 8 }, /resizeWidth/],
    [{ url: VECTOR.url, expiresInSeconds: 0 }, /expiresInSeconds/],
    [{ url: VECTOR.url, expiresInSeconds: 401 * 86400 }, /expiresInSeconds/],
    [{ url: VECTOR.url, expiresAt: NOW / 1000 - 1 }, /future/],
    [{ url: VECTOR.url, expiresAt: NOW / 1000 }, /future/],
    [{ url: VECTOR.url, expiresAt: NOW / 1000 + 400 * 86400 + 1 }, /400 days/],
    [{ url: VECTOR.url, expiresAt: 1.5 }, /expiresAt/],
  ])("rejects invalid options %j", async (options, message) => {
    await expect(createSignedRenderUrl({ now: NOW, ...options }, credentials)).rejects.toThrow(
      message,
    );
  });

  it("accepts an expiry exactly 400 days ahead", async () => {
    const exp = NOW / 1000 + 400 * 86400;
    await expect(
      createSignedRenderUrl({ url: VECTOR.url, expiresAt: exp, now: NOW }, credentials),
    ).resolves.toMatchObject({ exp });
  });

  it.each([
    [{ projectId: "" }, /projectId/],
    [{ keyId: "" }, /keyId/],
    [{ signingSecret: "" }, /signingSecret/],
    [{ keyId: "prs_swapped" }, /key id/],
    [{ baseUrl: "http://pixelhook.dev" }, /https/],
  ])("rejects invalid credentials %j", async (override, message) => {
    await expect(
      createSignedRenderUrl({ url: VECTOR.url, now: NOW }, { ...credentials, ...override }),
    ).rejects.toThrow(message);
  });
});

describe("PixelhookClient.createSignedRenderUrl", () => {
  it("signs with the configured renderSigningKey and the client's baseUrl", async () => {
    const client = new PixelhookClient({
      apiKey: "ph_live_x",
      baseUrl: "http://localhost:3000/",
      renderSigningKey: { keyId: VECTOR.kid, secret: VECTOR.secret },
    });
    const out = await client.createSignedRenderUrl({
      projectId: VECTOR.projectId,
      url: VECTOR.url,
      expiresAt: VECTOR.exp,
      now: NOW,
    });
    expect(out.signedUrl.startsWith("http://localhost:3000/api/v1/render?")).toBe(true);
    expect(new URL(out.signedUrl).searchParams.get("sig")).toBe(VECTOR.sig);
  });

  it("uses renderSigningKey.projectId by default", async () => {
    const client = new PixelhookClient({
      apiKey: "ph_live_x",
      renderSigningKey: { keyId: VECTOR.kid, secret: VECTOR.secret, projectId: "proj_123" },
    });
    const out = await client.createSignedRenderUrl({
      url: VECTOR.url,
      expiresAt: VECTOR.exp,
      now: NOW,
    });
    expect(new URL(out.signedUrl).searchParams.get("sig")).toBe(VECTOR.sig);
  });

  it("rejects without a signing key or a projectId", async () => {
    await expect(
      new PixelhookClient({ apiKey: "k" }).createSignedRenderUrl({
        url: VECTOR.url,
        projectId: "p",
      }),
    ).rejects.toThrow(/renderSigningKey/);
    await expect(
      new PixelhookClient({
        apiKey: "k",
        renderSigningKey: { keyId: VECTOR.kid, secret: VECTOR.secret },
      }).createSignedRenderUrl({ url: VECTOR.url }),
    ).rejects.toThrow(/projectId/);
  });

  it("validates renderSigningKey in the constructor", () => {
    expect(
      () => new PixelhookClient({ apiKey: "k", renderSigningKey: { keyId: "", secret: "s" } }),
    ).toThrow(/keyId/);
  });
});

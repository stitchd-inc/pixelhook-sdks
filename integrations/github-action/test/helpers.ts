import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { type Config, parseInputs } from "../src/inputs.js";
import type { Client } from "../src/types.js";

export const tmp = () => mkdtempSync(path.join(tmpdir(), "pixelhook-action-"));

export function config(inputs: Record<string, string> = {}, eventUrl?: string): Config {
  return parseInputs((name) => ({ "api-key": "phk_test", ...inputs })[name] ?? "", eventUrl);
}

type Fn = (...args: any[]) => unknown;

/** A client whose methods are all spies; pass implementations to override them. */
export function mockClient(overrides: Partial<Record<keyof Client, Fn>> = {}) {
  const impl: Record<keyof Client, Fn> = {
    capture: async () => undefined,
    downloadArtifact: async () => new Uint8Array([137, 80, 78, 71]),
    getCapture: async () => undefined,
    runFlow: async () => undefined,
    audit: async () => undefined,
    compare: async () => undefined,
    ...overrides,
  };
  const spies = Object.fromEntries(Object.entries(impl).map(([k, f]) => [k, vi.fn(f)]));
  return spies as unknown as Client & Record<keyof Client, ReturnType<typeof vi.fn>>;
}

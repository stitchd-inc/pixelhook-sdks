import type { PixelhookClient } from "@pixelhook/sdk";

/** The SDK methods the action uses (a subset, so tests can mock it). */
export type Client = Pick<PixelhookClient, "capture" | "downloadArtifact" | "getCapture" | "runFlow" | "audit" | "compare">;

export interface Result {
  url: string;
  device: string;
  id: string | null;
  status: string;
  /** Paths of the saved files, relative to the workspace (they start with output-dir). */
  files: string[];
  creditsCharged: number;
  errorCode: string | null;
  errorMessage?: string;
}

export const isOk = (r: Result) => r.status === "completed" && !r.errorCode;

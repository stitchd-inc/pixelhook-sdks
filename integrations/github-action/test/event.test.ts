import { describe, expect, it } from "vitest";
import { deploymentState, deploymentUrl } from "../src/event.js";

describe("deploymentUrl", () => {
  it("reads environment_url, then target_url, only for deployment_status", () => {
    const both = { deployment_status: { state: "success", environment_url: "https://app.dev", target_url: "https://logs.dev" } };
    expect(deploymentUrl("deployment_status", both)).toBe("https://app.dev");
    expect(deploymentUrl("deployment_status", { deployment_status: { target_url: "https://t.dev", environment_url: "" } })).toBe("https://t.dev");
    expect(deploymentUrl("deployment_status", {})).toBeUndefined();
    expect(deploymentUrl("push", both)).toBeUndefined();
    expect(deploymentState("deployment_status", both)).toBe("success");
    expect(deploymentState("push", both)).toBeUndefined();
  });
});

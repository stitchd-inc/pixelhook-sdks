interface DeploymentStatusPayload {
  deployment_status?: { state?: string; target_url?: string | null; environment_url?: string | null };
}

/**
 * The deployed URL of a deployment_status event: `environment_url` (the app), else `target_url`.
 * Returns undefined for other events.
 */
export function deploymentUrl(eventName: string, payload: unknown): string | undefined {
  if (eventName !== "deployment_status") return undefined;
  const status = (payload as DeploymentStatusPayload)?.deployment_status;
  return status?.environment_url || status?.target_url || undefined;
}

export function deploymentState(eventName: string, payload: unknown): string | undefined {
  if (eventName !== "deployment_status") return undefined;
  return (payload as DeploymentStatusPayload)?.deployment_status?.state;
}

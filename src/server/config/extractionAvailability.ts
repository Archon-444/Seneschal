export type ExtractionMode = "anthropic" | "gemini" | "mock" | "disabled";

/** Deployment policy shared by the UI, job creation and worker. Never expose the allowlist. */
export function extractionModeForWorkspace(
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
): ExtractionMode {
  const provider = env.EXTRACTION_PROVIDER;
  if (provider === "mock") {
    return env.E2E === "1" || env.NODE_ENV === "test" ||
      (env.NODE_ENV === "development" && env.EXTRACTION_DEMO_FIXTURES === "true")
      ? "mock" : "disabled";
  }
  if (provider !== "anthropic" && provider !== "gemini") return "disabled";
  const key = provider === "anthropic" ? env.ANTHROPIC_API_KEY : env.GEMINI_API_KEY;
  const approved = (env.EXTRACTION_APPROVED_WORKSPACE_IDS ?? "").split(",").map((id) => id.trim());
  if (!workspaceId || !key?.trim() || env.EXTRACTION_EXTERNAL_ENABLED !== "true" || !approved.includes(workspaceId)) {
    return "disabled";
  }
  return provider;
}

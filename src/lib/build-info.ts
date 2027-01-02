/**
 * Non-sensitive build metadata exposed for deployment verification.
 *
 * The deployment platform may provide a commit SHA through one of the common
 * variables. `ALLIANCE_BUILD_COMMIT` is the preferred explicit value because
 * it is stable across Code Lite preview and production deployments. No secret
 * or user data belongs in this module.
 */
export const allianceBuildInfo = {
  commit:
    process.env.ALLIANCE_BUILD_COMMIT ||
    process.env.COZE_GIT_COMMIT_SHA ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    "source-unknown",
  builtAt: process.env.ALLIANCE_BUILD_TIME || "build-time-unknown",
  source: "github-master",
  app: "shixuzhi-alliance-platform",
} as const;

import "server-only";

export type AuthDatabaseMode = "legacy" | "isolated";

/** 联盟认证切换开关。未明确设置 isolated 时继续兼容旧交易站。 */
export function getAuthDatabaseMode(): AuthDatabaseMode {
  return process.env.ALLIANCE_DB_MODE === "isolated" ? "isolated" : "legacy";
}

export function isAllianceIsolatedMode(): boolean {
  return getAuthDatabaseMode() === "isolated";
}

export function authTableName(): "members" | "alliance_members" {
  return isAllianceIsolatedMode() ? "alliance_members" : "members";
}

export function isolatedAuthUnavailableMessage(): string {
  return "联盟认证迁移未完成，请先执行 20270103_alliance_auth.sql";
}

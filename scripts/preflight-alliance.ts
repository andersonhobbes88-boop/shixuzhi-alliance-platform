import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const allowMissingExternal = process.argv.includes("--allow-missing-external");
const checks: { name: string; ok: boolean; detail: string }[] = [];

function check(name: string, ok: boolean, detail: string) { checks.push({ name, ok, detail }); }

for (const file of [
  "migrations/20270101_alliance_catalog.sql",
  "migrations/20270101_alliance_core.sql",
  "migrations/20270101_alliance_identity.sql",
  "migrations/20270101_alliance_ledger_orders.sql",
  "migrations/20270103_alliance_auth.sql",
  "local/catalog/alliance-catalog.json",
]) check(file, fs.existsSync(path.join(root, file)), fs.existsSync(path.join(root, file)) ? "present" : "missing");

try {
  const snapshotPath = path.join(root, "local/catalog/alliance-catalog.json");
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as { summary: { materialCount: number; equipmentCount: number; priceCount: number } };
  const summary = snapshot;
  check("catalog.materials", summary.summary.materialCount > 0, String(summary.summary.materialCount));
  check("catalog.equipment", summary.summary.equipmentCount > 0, String(summary.summary.equipmentCount));
  check("catalog.prices", summary.summary.priceCount > 0 || allowMissingExternal, summary.summary.priceCount > 0 ? String(summary.summary.priceCount) : "waiting for readonly source credentials");
} catch (error) { check("catalog.snapshot", false, error instanceof Error ? error.message : "unavailable"); }

const kookConfigured = Boolean(process.env.KOOK_CLIENT_ID && process.env.KOOK_CLIENT_SECRET && process.env.KOOK_REDIRECT_URI && process.env.KOOK_GUILD_ID);
check("KOOK OAuth", kookConfigured || allowMissingExternal, kookConfigured ? "configured" : "waiting for KOOK credentials");
check("Supabase runtime", Boolean(process.env.COZE_SUPABASE_URL && (process.env.COZE_SUPABASE_SERVICE_ROLE_KEY || process.env.COZE_SUPABASE_ANON_KEY)) || allowMissingExternal, process.env.COZE_SUPABASE_URL ? "configured" : "waiting for Coze environment variables");
check("field encryption", Boolean(process.env.COZE_FIELD_ENC_KEY || process.env.COZE_SENSITIVE_SECRET || process.env.COZE_SUPABASE_SERVICE_ROLE_KEY) || allowMissingExternal, "server-side secret required for identity and KOOK ciphertext");
const captchaConfigured = Boolean(process.env.COZE_CAPTCHA_SECRET || process.env.COZE_SENSITIVE_SECRET);
check(
  "captcha signing",
  captchaConfigured || allowMissingExternal,
  captchaConfigured
    ? (process.env.COZE_CAPTCHA_SECRET ? "dedicated CAPTCHA secret configured" : "using COZE_SENSITIVE_SECRET compatibility fallback")
    : "waiting for COZE_CAPTCHA_SECRET (or COZE_SENSITIVE_SECRET compatibility fallback)",
);
const isolatedMode = process.env.ALLIANCE_DB_MODE === "isolated";
const modeAwareAuthFiles = [
  "src/lib/auth/admin.ts",
  "src/lib/auth/permissions.ts",
  "src/app/api/auth/register/route.ts",
  "src/app/api/auth/session/route.ts",
  "src/app/api/alliance/points/route.ts",
];
const missingAuthModeGuards = modeAwareAuthFiles.filter((file) => {
  try {
    return !/isAllianceIsolatedMode/.test(fs.readFileSync(path.join(root, file), "utf8")) && file !== "src/app/api/alliance/points/route.ts";
  } catch {
    return true;
  }
});
check(
  "isolated auth boundary",
  !isolatedMode || missingAuthModeGuards.length === 0,
  isolatedMode
    ? missingAuthModeGuards.length === 0
      ? "auth/session/register/permissions use explicit isolated table branches"
      : `blocked: missing isolated mode guard in ${missingAuthModeGuards.join(", ")}`
    : "compatibility mode, legacy members branches remain available",
);

for (const item of checks) console.log(`${item.ok ? "PASS" : "BLOCK"} ${item.name} :: ${item.detail}`);
if (checks.some((item) => !item.ok)) process.exitCode = 1;


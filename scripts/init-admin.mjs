// 初始化管理员默认密码与默认利润率（幂等：仅在不存在时写入）
//
// 密码来源（避免在源码/仓库中留明文）：
//   - 管理员登录密码：环境变量 COZE_ADMIN_INIT_PASSWORD，未设置时随机生成并打印一次（仅 stdout，不落库明文）
//   - 敏感操作密码：环境变量 COZE_SENSITIVE_INIT_PASSWORD，未设置时随机生成并打印一次
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

config({ path: ".env" });

if (!process.env.COZE_SUPABASE_URL) {
  const py = `
from coze_workload_identity import Client
c = Client()
for e in c.get_project_env_vars():
    print(f"{e.key}={e.value}")
c.close()
`;
  try {
    const out = execSync(`python3 -c '${py.replace(/'/g, "'\"'\"'")}'`, { encoding: "utf-8", timeout: 15000 });
    for (const line of out.trim().split("\n")) {
      const i = line.indexOf("=");
      if (i > 0) process.env[line.slice(0, i)] = line.slice(i + 1);
    }
  } catch (e) {
    console.error("workload identity 获取凭证失败", e?.message ?? e);
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

// 随机强密码：16 位含大小写字母+数字（避免易混淆字符），仅打印一次
function randomPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(16);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

const url = process.env.COZE_SUPABASE_URL;
const key = process.env.COZE_SUPABASE_SERVICE_ROLE_KEY ?? process.env.COZE_SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error("缺少 COZE_SUPABASE_URL / COZE_SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const client = createClient(url, key, { auth: { persistSession: false } });

// 管理员登录密码（旧版冗余 admin_password_hash key 已废弃，不再写入）
const adminPassword = process.env.COZE_ADMIN_INIT_PASSWORD || randomPassword();
const sensitivePassword = process.env.COZE_SENSITIVE_INIT_PASSWORD || randomPassword();

const defaults = [
  { key: "guild_markup", value: 0.3 },
  { key: "reseller_markup", value: 0.55 },
  { key: "market_markup", value: 0.65 },
];

for (const row of defaults) {
  const { data: existing } = await client
    .from("app_settings")
    .select("key")
    .eq("key", row.key)
    .maybeSingle();
  if (existing) {
    console.log(`skip ${row.key} (已存在)`);
    continue;
  }
  const { error } = await client
    .from("app_settings")
    .insert({ ...row, updated_at: new Date().toISOString() });
  if (error) {
    console.error(`写入 ${row.key} 失败:`, error.message);
    process.exit(1);
  }
  console.log(`inserted ${row.key}`);
}

// 管理员账号初始密码写入 members.password_hash（scrypt），app_settings 旧 key 不再维护
const { data: admin } = await client.from("members").select("id,password_hash").eq("id", 1).maybeSingle();
if (admin && !admin.password_hash) {
  await client.from("members").update({ password_hash: hashPassword(adminPassword) }).eq("id", 1);
  console.log("已写入管理员初始密码（见上方随机密码或 COZE_ADMIN_INIT_PASSWORD）");
} else {
  console.log("skip 管理员密码 (已存在或账号不存在)");
}

const { data: sens } = await client.from("app_settings").select("key").eq("key", "admin_sensitive_password").maybeSingle();
if (!sens) {
  const { error } = await client
    .from("app_settings")
    .insert({ key: "admin_sensitive_password", value: hashPassword(sensitivePassword), description: "管理员敏感操作二次验证密码（与登录密码独立）", updated_at: new Date().toISOString() });
  if (error) {
    console.error("写入 admin_sensitive_password 失败:", error.message);
    process.exit(1);
  }
  console.log("inserted admin_sensitive_password");
} else {
  console.log("skip admin_sensitive_password (已存在)");
}

console.log("完成。本次初始密码（仅显示一次，请立即登录修改）：");
if (!process.env.COZE_ADMIN_INIT_PASSWORD) console.log("  管理员登录密码: " + adminPassword);
if (!process.env.COZE_SENSITIVE_INIT_PASSWORD) console.log("  敏感操作密码: " + sensitivePassword);

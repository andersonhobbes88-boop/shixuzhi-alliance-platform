// 在已完成联盟迁移的生产 Supabase 中创建最小权限测试账号。
// 只从环境变量读取连接信息，密码随机生成并仅在本次命令输出一次。
// 该脚本幂等运行。已存在的 login_name 不会重置密码或覆盖资料。
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

config({ path: ".env" });

function loadCozeEnv() {
  if (process.env.COZE_SUPABASE_URL) return;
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
      if (i > 0 && !process.env[line.slice(0, i)]) process.env[line.slice(0, i)] = line.slice(i + 1);
    }
  } catch (error) {
    throw new Error(`无法读取 Code Lite 环境变量：${error instanceof Error ? error.message : String(error)}`);
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

function randomPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(20);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

const accounts = [
  { loginName: "alliance-admin", displayName: "联盟管理员（测试）", role: "admin", accountKind: "system", guild: "平台管理", note: "TEST_ACCOUNT_ONLY · 管理后台验收账号" },
  { loginName: "alliance-personal", displayName: "个人用户（测试）", role: "member", accountKind: "member", guild: "个人用户", note: "TEST_ACCOUNT_ONLY · 个人服务使用方/提供方验收账号" },
  { loginName: "alliance-team", displayName: "组织用户（测试）", role: "member", accountKind: "team", guild: "测试组织", note: "TEST_ACCOUNT_ONLY · 团队采购和多人交付验收账号" },
  { loginName: "alliance-service", displayName: "服务侧（测试）", role: "member", accountKind: "service", guild: "自由服务者", note: "TEST_ACCOUNT_ONLY · 服务市场接单和交付验收账号" },
];

loadCozeEnv();
const url = process.env.COZE_SUPABASE_URL;
const key = process.env.COZE_SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("需要 COZE_SUPABASE_URL 和 COZE_SUPABASE_SERVICE_ROLE_KEY，不能使用 anon key 写入生产账号");

const client = createClient(url, key, { auth: { persistSession: false } });
const created = [];
const existing = [];

for (const spec of accounts) {
  const lookup = await client
    .from("alliance_members")
    .select("id,display_name,login_name,role,active,must_change_password")
    .eq("login_name", spec.loginName)
    .maybeSingle();
  if (lookup.error) throw new Error(`查询 ${spec.loginName} 失败：${lookup.error.message}`);
  if (lookup.data) {
    existing.push({ loginName: spec.loginName, id: lookup.data.id, active: lookup.data.active, role: lookup.data.role });
    continue;
  }

  const password = randomPassword();
  const memberInsert = await client
    .from("alliance_members")
    .insert({
      display_name: spec.displayName,
      login_name: spec.loginName,
      role: spec.role,
      active: true,
      password_hash: hashPassword(password),
      must_change_password: true,
      balance: 0,
      credit_limit: 0,
      can_recycle: spec.role === "admin",
      is_super_admin: spec.role === "admin",
      admin_permissions: spec.role === "admin" ? ["*"] : [],
      guild: spec.guild,
      note: spec.note,
    })
    .select("id,login_name,display_name,role")
    .single();
  if (memberInsert.error || !memberInsert.data) throw new Error(`创建 ${spec.loginName} 失败：${memberInsert.error?.message ?? "没有返回成员"}`);

  const memberId = memberInsert.data.id;
  const account = await client
    .from("alliance_accounts")
    .insert({ account_id: `member:${memberId}`, member_id: memberId, account_kind: spec.accountKind, status: "active" })
    .select("account_id,member_id,account_kind,status")
    .single();
  if (account.error) throw new Error(`创建 ${spec.loginName} 的业务账户失败：${account.error.message}`);

  created.push({ loginName: spec.loginName, displayName: spec.displayName, role: spec.role, accountKind: spec.accountKind, password });
}

console.log(JSON.stringify({
  ok: true,
  warning: "以下密码只显示一次。登录后应立即修改，脚本不会再次显示已存在账号的密码。",
  created,
  existing,
}, null, 2));

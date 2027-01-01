import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

// 这是一个离线静态安全门禁，不连接 Supabase、KOOK，也不读取生产凭据。
const orderRoute = read("src/app/api/alliance/orders/route.ts");
assert.match(orderRoute, /orderNo 是客户端生成的幂等键/);
assert.match(orderRoute, /eq\("order_no", parsed\.data\.orderNo\)/);
assert.match(orderRoute, /rejectCrossOriginRequest\(request\)/);

const orderActionRoute = read("src/app/api/alliance/orders/[id]/route.ts");
assert.match(orderActionRoute, /eq\("updated_at", row\.updated_at\)/);
assert.match(orderActionRoute, /eq\("revision", revision\)/);
assert.match(orderActionRoute, /订单包含重复物品行编号/);
assert.match(orderActionRoute, /verifyKookGuildMembership\(session\.id\)/);

const ledgerMigration = read("migrations/20270101_alliance_ledger_orders.sql");
assert.match(ledgerMigration, /pg_advisory_xact_lock/);
assert.match(ledgerMigration, /idempotency conflict/);
assert.match(ledgerMigration, /alliance_complete_service_order/);
assert.match(ledgerMigration, /grant execute on function public\.alliance_complete_service_order/);
assert.match(ledgerMigration, /revision = current_order\.revision \+ 1/);

const identityRoute = read("src/app/api/alliance/identity/route.ts");
assert.match(identityRoute, /encryptField\(evidenceDataUrl\)/);
assert.match(identityRoute, /isSupportedEvidence/);

const secret = read("src/lib/auth/server-secret.ts");
assert.match(secret, /COZE_FIELD_ENC_KEY/);
assert.match(secret, /COZE_SENSITIVE_SECRET/);
assert.match(secret, /COZE_SUPABASE_SERVICE_ROLE_KEY/);

const kook = read("src/lib/alliance/kook.ts");
assert.match(kook, /OAuth token 过期/);
assert.match(kook, /24 \* 60 \* 60 \* 1000/);

const config = read("next.config.ts");
assert.match(config, /object-src 'none'/);
assert.match(config, /form-action 'self'/);
assert.match(config, /X-Permitted-Cross-Domain-Policies/);

const uploadRoute = read("src/app/api/tmp-upload-goods/route.ts");
assert.match(uploadRoute, /requirePermission\("equipment"\)/);
assert.match(uploadRoute, /文件内容与扩展名不匹配/);
assert.doesNotMatch(uploadRoute, /saved\.push\(fp\)/);

const adminLogin = read("src/app/api/admin/login/route.ts");
assert.match(adminLogin, /admin-login:ip/);
assert.match(adminLogin, /rejectCrossOriginRequest\(request\)/);

console.log("PASS security static gates for CSRF, idempotency, ledger RPC, encryption, KOOK freshness and headers");

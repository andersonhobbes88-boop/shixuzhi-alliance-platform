import fs from "node:fs";
import assert from "node:assert/strict";

const source = fs.readFileSync("src/lib/alliance/kook-worker.ts", "utf8");
const route = fs.readFileSync("src/app/api/kook/bot-status/route.ts", "utf8");
for (const marker of ["gateway/index?compress=0", "Authorization: `Bot ${token}`", "heartbeat_interval", "KOOK Gateway 要求重新连接", "KOOK Gateway 心跳未收到 pong", "session_id"]) {
  assert.ok(source.includes(marker), `worker missing ${marker}`);
}
assert.ok(route.includes("tokenConfigured"), "status should expose only token presence");
assert.ok(!route.includes("KOOK_BOT_TOKEN"), "status route must not read or expose token");
assert.ok(!source.includes('import "server-only"'), "worker must stay compatible with Code Lite custom server bundling");
console.log("KOOK worker static protocol assertions passed");

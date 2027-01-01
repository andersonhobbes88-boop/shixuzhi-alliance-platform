import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getServerSecret } from "@/lib/auth/server-secret";

/**
 * 滑动验证（防恶意注册）
 *
 * 流程：
 * 1. 前端滑块拖到底后，请求 GET /api/auth/captcha 换取一次性签名 token
 * 2. token 随注册请求提交（captchaToken 字段）
 * 3. 服务端校验 HMAC 签名 / 10 分钟时效 / 单次使用
 *
 * 纯自托管实现，零第三方依赖、零费用。
 */

const CAPTCHA_MAX_AGE_MS = 10 * 60_000;
/** 已消费 token 的内存登记表（id -> 消费时间），防重放 */
const consumedIds = new Map<string, number>();

function sign(body: string): string {
  return createHmac("sha256", getServerSecret()).update(body).digest("base64url");
}

/** 签发一个一次性滑动验证 token：`{id}.{issuedAt(base36)}.{hmac}` */
export function issueCaptchaToken(): string {
  const id = randomBytes(12).toString("base64url");
  const issuedAt = Date.now().toString(36);
  const body = `${id}.${issuedAt}`;
  return `${body}.${sign(body)}`;
}

/** 校验签名与时效（不消费，可在表单预检时调用） */
export function verifyCaptchaToken(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [id, issuedAt, sig] = parts;
  if (!id || !issuedAt || !sig) return false;
  const expected = sign(`${id}.${issuedAt}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  const ts = parseInt(issuedAt, 36);
  if (!Number.isFinite(ts)) return false;
  const age = Date.now() - ts;
  return age >= 0 && age <= CAPTCHA_MAX_AGE_MS;
}

/** 消费 token（单次使用；成功注册前调用，防重放）。返回 false 表示已使用/无效。 */
export function consumeCaptchaToken(token: string): boolean {
  if (!verifyCaptchaToken(token)) return false;
  const id = token.split(".")[0];
  if (consumedIds.has(id)) return false;
  consumedIds.set(id, Date.now());
  // 容量兜底清理，防止内存无限增长
  if (consumedIds.size > 10_000) {
    const now = Date.now();
    for (const [k, at] of consumedIds) {
      if (now - at > CAPTCHA_MAX_AGE_MS) consumedIds.delete(k);
    }
  }
  return true;
}

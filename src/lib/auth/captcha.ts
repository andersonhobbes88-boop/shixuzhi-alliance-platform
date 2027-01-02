import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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
const CAPTCHA_TOKEN_VERSION = "register-v1";
const CAPTCHA_MAX_TOKEN_LENGTH = 512;
/** 已消费 token 的内存登记表（id -> 消费时间），防重放 */
const consumedIds = new Map<string, number>();

export interface CaptchaContext {
  /** 由同一个可信反向代理解析出的客户端地址。令牌会绑定到该地址。 */
  ip: string;
}

function getCaptchaSecret(): string {
  // CAPTCHA 优先使用独立密钥。生产环境不把字段加密密钥或
  // Supabase service_role key 直接复用给验证码，避免单一密钥泄露扩大影响面。
  const dedicated = process.env.COZE_CAPTCHA_SECRET?.trim();
  if (dedicated) return getServerSecret(dedicated);
  const sensitive = process.env.COZE_SENSITIVE_SECRET?.trim();
  if (sensitive) return getServerSecret(sensitive);
  if (process.env.NODE_ENV !== "production") return getServerSecret();
  throw new Error("缺少验证码专用密钥：请配置 COZE_CAPTCHA_SECRET");
}

function sign(body: string): string {
  return createHmac("sha256", getCaptchaSecret()).update(body).digest("base64url");
}

function bindIp(ip: string): string {
  return createHash("sha256").update(`${CAPTCHA_TOKEN_VERSION}:${ip}`).digest("base64url");
}

/** 签发一个一次性滑动验证 token。令牌包含版本、随机 ID、时间和客户端地址绑定。 */
export function issueCaptchaToken(context: CaptchaContext): string {
  const id = randomBytes(12).toString("base64url");
  const issuedAt = Date.now().toString(36);
  const binding = bindIp(context.ip);
  const body = `${CAPTCHA_TOKEN_VERSION}.${id}.${issuedAt}.${binding}`;
  return `${id}.${issuedAt}.${binding}.${sign(body)}`;
}

/** 校验签名与时效（不消费，可在表单预检时调用） */
export function verifyCaptchaToken(token: string, context: CaptchaContext): boolean {
  if (typeof token !== "string" || token.length > CAPTCHA_MAX_TOKEN_LENGTH) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [id, issuedAt, binding, sig] = parts;
  if (!id || !issuedAt || !binding || !sig) return false;
  if (binding !== bindIp(context.ip)) return false;
  const expected = sign(`${CAPTCHA_TOKEN_VERSION}.${id}.${issuedAt}.${binding}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  const ts = parseInt(issuedAt, 36);
  if (!Number.isFinite(ts)) return false;
  const age = Date.now() - ts;
  return age >= 0 && age <= CAPTCHA_MAX_AGE_MS;
}

/** 消费 token（单次使用；成功注册前调用，防重放）。返回 false 表示已使用/无效。 */
export function consumeCaptchaToken(token: string, context: CaptchaContext): boolean {
  if (!verifyCaptchaToken(token, context)) return false;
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

import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getServerSecret } from "@/lib/auth/server-secret";

/**
 * 字段级加密（AES-256-GCM）。
 * 用于加密存储敏感隐私信息：数据库中只存密文，仅管理员经敏感操作验证后可解密查看。
 *
 * 密钥来源（优先级从高到低），均为服务端机密，绝不下发、不落库：
 *  1. 环境变量 COZE_FIELD_ENC_KEY
 *  2. 环境变量 COZE_SENSITIVE_SECRET
 *  3. 平台注入的高熵 Supabase service_role key（兜底，避免硬编码弱密钥）
 */
const ALGO = "aes-256-gcm";
const VERSION = "v1";

let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = getServerSecret(
    process.env.COZE_FIELD_ENC_KEY || process.env.COZE_SENSITIVE_SECRET,
  );
  // 以 SHA-256 派生稳定的 32 字节密钥
  cachedKey = createHash("sha256").update(raw, "utf8").digest();
  return cachedKey;
}

/**
 * 加密明文，返回自描述字符串：v1.<iv>.<tag>.<cipherText>（均 base64url）。
 * 每次加密使用随机 IV，相同明文密文不同。
 */
export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

/** 解密；密文损坏/被篡改（GCM 校验失败）时返回 null，不抛出。 */
export function decryptField(blob: string | null | undefined): string | null {
  if (!blob) return null;
  try {
    const [ver, ivB64, tagB64, dataB64] = blob.split(".");
    if (ver !== VERSION || !ivB64 || !tagB64 || !dataB64) return null;
    const decipher = createDecipheriv(ALGO, getKey(), Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return null;
  }
}

/** 判断字符串是否为本模块产出的密文（避免把历史明文当密文解密）。 */
export function isEncryptedField(blob: string | null | undefined): boolean {
  return typeof blob === "string" && blob.startsWith(`${VERSION}.`) && blob.split(".").length === 4;
}

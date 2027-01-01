import "server-only";

/**
 * 服务端签名/加密密钥统一来源（server-only，绝不下发前端）。
 *
 * 优先级：
 *  1. 该用途的专用环境变量（如 COZE_SENSITIVE_SECRET / COZE_FIELD_ENC_KEY）
 *  2. 高熵的 Supabase service_role key（平台注入的长随机 JWT，适合作为 HMAC/AES 派生密钥）
 *
 * 不使用硬编码密钥。
 * 若所有密钥均缺失则直接 fail-fast，避免以弱密钥静默运行。
 */
export function getServerSecret(preferred?: string): string {
  const key =
    (preferred && preferred.trim()) ||
    process.env.COZE_SENSITIVE_SECRET ||
    process.env.COZE_FIELD_ENC_KEY ||
    process.env.COZE_SUPABASE_SERVICE_ROLE_KEY ||
    "";
  if (!key) {
    throw new Error(
      "缺少服务端密钥：请配置 COZE_SUPABASE_SERVICE_ROLE_KEY 或对应专用密钥环境变量",
    );
  }
  return key;
}

import "server-only";
import { sanitizePasswordInput } from "@/lib/input-sanitize";

/**
 * 服务端密码/敏感输入清洗，实现复用同构工具 `lib/input-sanitize`。
 * 包一层 server-only 以明确仅服务端调用。
 */
export function sanitizePassword(raw: unknown): string {
  return sanitizePasswordInput(raw);
}

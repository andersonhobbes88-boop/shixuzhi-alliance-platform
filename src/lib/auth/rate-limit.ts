import "server-only";

/**
 * 轻量进程内滑动窗口限流器。
 * 适用于单实例/低并发部署，防止登录爆破、注册灌水、AI 录单高频调用等。
 * 多实例部署应替换为 Redis/数据库计数；当前沙箱为单实例，内存计数足够。
 */

interface Bucket {
  hits: number[];
  blockedUntil?: number;
}

const buckets = new Map<string, Bucket>();

// 周期性清理，避免内存无限增长
let lastSweep = 0;
function sweep(now: number): void {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, b] of buckets) {
    const valid = b.hits.filter((t) => now - t < 5 * 60_000);
    if (valid.length === 0 && (!b.blockedUntil || b.blockedUntil < now)) {
      buckets.delete(key);
    } else {
      b.hits = valid;
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimitOptions {
  /** 时间窗口（毫秒） */
  windowMs: number;
  /** 窗口内允许的最大次数 */
  max: number;
  /** 触发限流后的封禁时长（毫秒），默认与窗口相同 */
  blockMs?: number;
}

export function checkRateLimit(
  key: string,
  { windowMs, max, blockMs }: RateLimitOptions,
): RateLimitResult {
  const now = Date.now();
  sweep(now);
  const blockFor = blockMs ?? windowMs;

  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }

  // 封禁期内直接拒绝
  if (bucket.blockedUntil && bucket.blockedUntil > now) {
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((bucket.blockedUntil - now) / 1000) };
  }

  // 清除窗口外的旧命中
  bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
  if (bucket.hits.length >= max) {
    bucket.blockedUntil = now + blockFor;
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil(blockFor / 1000) };
  }

  bucket.hits.push(now);
  return { allowed: true, remaining: max - bucket.hits.length, retryAfterSec: 0 };
}

/**
 * 清空某个限流键的计数与封禁（用于敏感密码/登录验证成功后）。
 * 这样只有"连续失败"才会触发限流，成功一次即归零，避免正常操作累计被封。
 */
export function resetRateLimit(key: string): void {
  buckets.delete(key);
}

/** 从请求中取客户端 IP（信任平台代理注入的标准头） */
export function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

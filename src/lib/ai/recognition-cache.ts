import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// 材料回收识图去重缓存：按「会员 + 图片指纹」缓存识别结果，30 分钟内重复截图直接命中，
// 既避免同一批/同一会员重复录入，又省掉重复的 AI 调用（省算力）。
//
// 用文件系统而非进程内存：Next dev 下 route 模块内存不保证跨请求持久，文件缓存在
// dev / 单实例生产都可靠，并天然支持 TTL（按文件 mtime）。落系统临时目录，重启可清。

const TTL_MS = 30 * 60 * 1000; // 30 分钟
const CACHE_DIR = join(tmpdir(), "guild_recycle_cache");
const MAX_FILES = 2000; // 兜底：最多保留的缓存文件数，防止无限增长

export interface CacheEntry {
  items: unknown;
  at: number;
}

function ensureDir() {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
  } catch {
    // 忽略目录已存在等错误
  }
}

/** 计算图片 data URI 的稳定指纹（同一文件多次读取结果一致）。 */
export function fingerprintDataUri(dataUri: string): string {
  const b64 = dataUri.includes(",") ? dataUri.slice(dataUri.indexOf(",") + 1) : dataUri;
  return createHash("sha256").update(b64).digest("hex");
}

function fileOf(memberId: number, fingerprint: string): string {
  return join(CACHE_DIR, `${memberId}_${fingerprint}.json`);
}

/** 偶尔清扫过期/超额文件。 */
function sweep(now: number) {
  try {
    const files = readdirSync(CACHE_DIR);
    const metas: { name: string; mtime: number }[] = [];
    for (const name of files) {
      if (!name.endsWith(".json")) continue;
      try {
        metas.push({ name, mtime: statSync(join(CACHE_DIR, name)).mtimeMs });
      } catch {
        // 忽略读取失败的文件
      }
    }
    // 删除已过期
    for (const m of metas) if (now - m.mtime > TTL_MS) safeUnlink(m.name);
    // 超额时按最旧优先删除
    const alive = metas
      .filter((m) => now - m.mtime <= TTL_MS)
      .sort((a, b) => a.mtime - b.mtime);
    if (alive.length > MAX_FILES) {
      for (const m of alive.slice(0, alive.length - MAX_FILES)) safeUnlink(m.name);
    }
  } catch {
    // 目录不存在等情况下忽略
  }
}

function safeUnlink(name: string) {
  try {
    unlinkSync(join(CACHE_DIR, name));
  } catch {
    // 忽略删除失败
  }
}

/** 命中缓存则返回识别结果；否则返回 null。 */
export function getRecognitionCache(memberId: number, fingerprint: string): CacheEntry | null {
  const path = fileOf(memberId, fingerprint);
  if (!existsSync(path)) return null;
  try {
    const st = statSync(path);
    if (Date.now() - st.mtimeMs > TTL_MS) {
      safeUnlink(`${memberId}_${fingerprint}.json`);
      return null;
    }
    const parsed = JSON.parse(readFileSync(path, "utf8")) as CacheEntry;
    return parsed && "items" in parsed ? parsed : null;
  } catch {
    return null;
  }
}

/** 写入缓存（文件 mtime 即创建时间，30 分钟过期）。 */
export function setRecognitionCache(memberId: number, fingerprint: string, items: unknown): void {
  ensureDir();
  try {
    writeFileSync(fileOf(memberId, fingerprint), JSON.stringify({ items, at: Date.now() } satisfies CacheEntry), "utf8");
    sweep(Date.now());
  } catch {
    // 缓存写入失败不影响主流程
  }
}

/** 清除该会员的全部识别缓存。
 * 时机：用户主动「清空重填」/ 删除最后一张缩略图（DELETE /api/recycle/recognize）
 * 与回收单提交成功（POST /api/recycle/orders）。这三个节点意味着上一批识别
 * 内容的生命周期已结束，同图重新上传属于新一批录入，必须重新识别、重新计数，
 * 否则会被「30 分钟内同图」缓存命中而整体跳过，导致网格空白 / 数量缺失。 */
export function clearRecognitionCacheByMember(memberId: number): void {
  try {
    const files = readdirSync(CACHE_DIR);
    const prefix = `${memberId}_`;
    for (const name of files) {
      if (name.startsWith(prefix) && name.endsWith(".json")) safeUnlink(name);
    }
  } catch {
    // 目录不存在等情况下忽略
  }
}

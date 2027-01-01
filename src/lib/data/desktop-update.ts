import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";
import { S3Storage } from "coze-coding-dev-sdk";
import crypto from "node:crypto";
import {
  mkdirSync,
  writeFileSync,
  statSync,
  readFileSync,
  openSync,
  writeSync,
  closeSync,
  rmSync,
} from "node:fs";

/**
 * 桌面端更新托管（参照 desktop-packaging-guide）
 * 索引 + 签名密钥存 app_settings(key=desktop_update / desktop_sign，value 为 text，须 JSON.parse)
 * 文件存对象存储 desktop/*（经 S3Storage）
 */

const INDEX_KEY = "desktop_update";
const SIGN_KEY = "desktop_sign";
const KEEP = 5; // 保留版本数
const MAX_TOTAL = 5 * 1024 * 1024 * 1024; // 整包占用兜底 5GB

async function getSetting(key: string) {
  const supabase = getSupabase();
  const { data } = await supabase.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (!data || data.value == null) return undefined;
  try {
    return JSON.parse(data.value);
  } catch {
    return undefined;
  }
}

async function setSetting(key: string, value: unknown) {
  const supabase = getSupabase();
  const { error } = await supabase.from("app_settings").upsert(
    { key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
    { onConflict: "key" }
  );
  if (error) throw new Error("写 app_settings 失败: " + error.message);
  return value;
}

// ---------------------------------------------------------------- 签名
let signKeyPair: { publicKey: crypto.KeyObject; privateKey: crypto.KeyObject } | null = null;
// 模块级单飞锁
let signPromise: Promise<{ publicKey: crypto.KeyObject; privateKey: crypto.KeyObject }> | null = null;

function ensureSignKey() {
  if (signKeyPair) return Promise.resolve(signKeyPair);
  if (signPromise) return signPromise;
  signPromise = loadOrCreateSignKey().finally(() => { signPromise = null; });
  return signPromise;
}

async function loadOrCreateSignKey() {
  const { generateKeyPairSync, createPublicKey } = crypto;
  const existing = await getSetting(SIGN_KEY);
  let privPem: string;
  if (existing?.privateKey) {
    privPem = existing.privateKey;
  } else {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    // 只增不覆盖：写入后重读一致
    await setSetting(SIGN_KEY, { privateKey: privPem, publicKey: pubPem });
    const back = await getSetting(SIGN_KEY);
    if (!back?.privateKey || String(back.privateKey) !== String(privPem)) {
      throw new Error("签名密钥写入后重读不一致，中止以避免覆盖");
    }
  }
  const priv = crypto.createPrivateKey(privPem);
  const pub = crypto.createPublicKey({ key: privPem, format: "pem" });
  const publicKeyPem = pub.export({ type: "spki", format: "pem" }).toString();
  signKeyPair = { publicKey: createPublicKey(publicKeyPem), privateKey: priv };
  return signKeyPair;
}

async function getPublicKeyPem() {
  const kp = await ensureSignKey();
  return kp.publicKey.export({ type: "spki", format: "pem" }).toString();
}

function signBuffer(buf: Buffer): string {
  return crypto.sign(null, buf, signKeyPair!.privateKey).toString("base64");
}

// ---------------------------------------------------------------- S3
function getS3() {
  return new S3Storage({
    endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
    accessKey: "",
    secretKey: "",
    bucketName: process.env.COZE_BUCKET_NAME,
    region: "cn-beijing",
  });
}

function sha8(s: string) {
  return crypto.createHash("sha256").update(s).digest("hex").slice(0, 8);
}

export interface DesktopManifest {
  version: string;
  notes?: string;
  mainJs: { url: string; sha256: string; size: number; signature: string };
  zipDownloadUrl: string;
  zipVersion: string;
}

export interface DesktopIndex {
  current?: {
    version: string;
    notes?: string;
    mainKey: string;
    mainSha256: string;
    mainSignature: string;
    zipKey: string;
    zipSize?: number;
    uploadedAt: string;
  };
  history: Array<Record<string, unknown> & { version: string }>;
}

// ---------------------------------------------------------------- 读/写索引
async function readIndex(): Promise<DesktopIndex> {
  const v = await getSetting(INDEX_KEY);
  if (!v || typeof v !== "object") return { history: [] };
  return { current: v.current, history: Array.isArray(v.history) ? v.history : [] };
}
async function writeIndex(idx: DesktopIndex) {
  await setSetting(INDEX_KEY, idx);
}

// ---------------------------------------------------------------- 对外接口
export async function getManifest(): Promise<DesktopManifest | null> {
  const index = await readIndex();
  const c = index.current;
  if (!c) return null;
  // COZE_PROJECT_DOMAIN_DEFAULT 实际可能已带协议前缀，防御性归一，避免拼出 https://https://
  const raw = (process.env.COZE_PROJECT_DOMAIN_DEFAULT || "").replace(/\/+$/, "");
  const base = /^https?:\/\//.test(raw) ? raw : raw ? `https://${raw}` : "";
  return {
    version: c.version,
    notes: c.notes,
    mainJs: {
      url: `${base}/api/desktop/download/main`,
      sha256: c.mainSha256,
      size: c.zipSize || 0,
      signature: c.mainSignature,
    },
    zipDownloadUrl: `${base}/api/desktop/download/zip`,
    zipVersion: c.version,
  };
}

export async function uploadMain(mainJsSrc: string, version: string, notes?: string) {
  const idx = await readIndex();
  const key = `desktop/main-${version}_${sha8(mainJsSrc)}.js`;
  const buf = Buffer.from(mainJsSrc, "utf8");
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  const storage = getS3();
  const actualKey = await storage.uploadFile({
    fileContent: buf,
    fileName: key.split("/").pop()!,
    contentType: "application/javascript",
  });
  const kp = await ensureSignKey();
  const signature = signBuffer(buf);
  const mainKey = actualKey;

  // 更新索引（保留 prev 全字段进历史）
  const prev = idx;
  const history = (idx.history || []).filter((h) => h.version !== version);
  const newCurrent = {
    version,
    notes: notes || "",
    mainKey,
    mainSha256: sha,
    mainSignature: signature,
    zipKey: prev.current?.zipKey || "",
    zipSize: prev.current?.zipSize,
    uploadedAt: new Date().toISOString(),
  };
  if (prev.current) history.unshift(prev.current);
  await writeIndex({ current: newCurrent, history: history.slice(0, KEEP) });
  return { sha256: sha, publicKeyPem: await getPublicKeyPem(), mainKey };
}

export async function uploadZipChunk(opts: {
  version: string;
  uploadId: string;
  index: number;
  total: number;
  totalSize: number;
  body: Buffer;
}): Promise<{ done: boolean }> {
  const tmpDir = `/tmp/desktop-upload`;
  mkdirSync(tmpDir, { recursive: true });
  const file = `${tmpDir}/${opts.uploadId}.bin`;
  // 首片覆写，续片追加
  if (opts.index === 0) writeFileSync(file, opts.body);
  else {
    const fd = openSync(file, "a");
    writeSync(fd, opts.body);
    closeSync(fd);
  }
  if (opts.index < opts.total - 1) return { done: false };
  // 收齐：校验大小
  const size = statSync(file).size;
  if (opts.totalSize > 0 && size !== opts.totalSize) {
    rmSync(file, { force: true });
    throw new Error(`整包大小校验失败: ${size} != ${opts.totalSize}`);
  }
  const buf = readFileSync(file);
  const zipKey = `desktop/TieTieForge-Portable-${opts.version}_${sha8(buf.toString("utf8"))}.zip`;
  const storage = getS3();
  const actualKey = await storage.uploadFile({
    fileContent: buf,
    fileName: zipKey.split("/").pop()!,
    contentType: "application/zip",
  });
  rmSync(file, { force: true });

  // 写 zipKey 进当前版 + GC
  const idx = await readIndex();
  if (idx.current && idx.current.version === opts.version) {
    idx.current.zipKey = actualKey;
    idx.current.zipSize = size;
    await writeIndex(idx);
  }
  // GC：按上传时间保留 KEEP 版，成对删除旧 main+zip；整包占用超限继续删最旧
  await gc();
  return { done: true };
}

async function gc() {
  try {
    const s3 = getS3();
    const idx = await readIndex();
    const versions = (idx.history || []).map((h) => h).sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
    // 从 history 中淘汰超过 KEEP 的（当前版始终保留）
    const all = (idx.current ? [idx.current, ...(idx.history || [])] : [...(idx.history || [])]);
    const sorted = all.slice().sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
    const keep = sorted.slice(0, KEEP);
    const drop = sorted.slice(KEEP);
    for (const d of drop) {
      for (const k of [String(d.mainKey || ""), String(d.zipKey || "")]) if (k) await s3.deleteFile({ fileKey: k }).catch(() => undefined);
    }
    idx.history = keep.filter((x) => idx.current && x.version !== idx.current.version);
    await writeIndex(idx);
  } catch (e) {
    console.error("[desktop] GC 失败:", e instanceof Error ? e.message : e);
  }
}

export interface DesktopAdminState {
  current: DesktopIndex["current"] | null;
  history: DesktopIndex["history"];
  publicKeyPem: string;
  keepVersions: number;
}

export async function getAdminState(): Promise<DesktopAdminState> {
  const idx = await readIndex();
  return {
    current: idx.current || null,
    history: idx.history || [],
    publicKeyPem: await getPublicKeyPem(),
    keepVersions: KEEP,
  };
}

export async function rollback(version: string) {
  const idx = await readIndex();
  const target = (idx.history || []).find((h) => h.version === version);
  if (!target) throw new Error("未找到该历史版本");
  const prevCurrent = idx.current;
  const history = (idx.history || []).filter((h) => h.version !== version);
  if (prevCurrent) history.unshift(prevCurrent);
  await writeIndex({ current: target as unknown as NonNullable<DesktopIndex["current"]>, history: history.slice(0, KEEP) });
  return getAdminState();
}

export async function removeVersion(version: string) {
  const idx = await readIndex();
  if (idx.current && idx.current.version === version) throw new Error("当前版本不可删除，请先回滚");
  const target = (idx.history || []).find((h) => h.version === version);
  if (!target) return getAdminState();
  const s3 = getS3();
  for (const k of [String(target.mainKey || ""), String(target.zipKey || "")]) if (k) await s3.deleteFile({ fileKey: k }).catch(() => undefined);
  idx.history = (idx.history || []).filter((h) => h.version !== version);
  await writeIndex(idx);
  return getAdminState();
}

export async function getDownloadUrl(kind: "main" | "zip", version?: string) {
  const idx = await readIndex();
  let entry = idx.current;
  if (version) {
    const h = (idx.history || []).find((x) => x.version === version);
    if (h) entry = h as unknown as NonNullable<DesktopIndex["current"]>;
  }
  if (!entry) return null;
  const s3 = getS3();
  const key = kind === "main" ? entry.mainKey : entry.zipKey;
  if (!key) return null;
  return s3.generatePresignedUrl({ key, expireTime: 3600 });
}
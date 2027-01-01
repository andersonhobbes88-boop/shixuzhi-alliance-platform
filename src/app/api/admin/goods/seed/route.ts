import { NextRequest, NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import sharp from "sharp";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { upsertGoodsBatch, type GoodsInput } from "@/lib/data/goods-admin";
import { parseName } from "@/lib/parse/goods-name";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface ReportItem {
  cat1?: string;
  cat2?: string;
  raw?: string;
  name?: string;
  level?: number | null;
  quality?: string;
  src?: string;
  seq?: number;
  [k: string]: unknown;
}

interface SeedItem {
  cat1: string;
  cat2: string;
  raw: string;
  name: string;
  level: number | null;
  quality: string;
  iconUrl: string;
  source: string;
  sort: number;
}

const CROPS_DIR = "/tmp/goods-pipeline-crops";
const SEED_JSON_PATH = path.join(process.cwd(), "assets", "goods-seed.json");
const REPORT_PATH = path.join(process.cwd(), "scripts", "GOODS_PIPELINE_REPORT.json");

async function cropToDataUri(file: string): Promise<string> {
  const raw = await fs.readFile(path.join(CROPS_DIR, file));
  const small = await sharp(raw).resize(170, 170, { fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
  return `data:image/jpeg;base64,${small.toString("base64")}`;
}

async function loadSeedInputs(): Promise<{ inputs: GoodsInput[]; source: "builtin" | "pipeline" }> {
  // 优先：内置 seed 数据（assets/goods-seed.json，随部署分发，生产可用）
  try {
    const seed = JSON.parse(await fs.readFile(SEED_JSON_PATH, "utf8"));
    const items: SeedItem[] = Array.isArray(seed?.items) ? seed.items : [];
    if (items.length) {
      return {
        inputs: items
          .filter((it) => it.cat1 && it.cat2 && it.raw)
          .map((it) => ({
            cat1: String(it.cat1).trim(),
            cat2: String(it.cat2).trim(),
            raw: String(it.raw).trim(),
            name: String(it.name ?? "").trim(),
            level: it.level != null && Number.isFinite(Number(it.level)) ? Number(it.level) : null,
            quality: String(it.quality ?? "").trim(),
            iconUrl: String(it.iconUrl ?? ""),
            source: String(it.source ?? "").slice(0, 120),
            sort: Number(it.sort) || 0,
          })),
        source: "builtin",
      };
    }
  } catch {
    /* 内置文件缺失 → 回退管线产物 */
  }

  // 回退：品货管线产物（report + /tmp crops，仅开发沙箱可用）
  const report = JSON.parse(await fs.readFile(REPORT_PATH, "utf8"));
  const items: ReportItem[] = report.items ?? [];
  if (!items.length) return { inputs: [], source: "pipeline" };

  const patchMap: { test: (src: string) => boolean; file: string }[] = [
    { test: (s) => s.includes("野猪"), file: "g_patch_负重坐骑.jpg" },
    { test: (s) => s.includes("吞天狼王"), file: "g_patch_速度坐骑.jpg" },
  ];

  const missingIcons: string[] = [];
  let oi = 0; // 原始索引 → g_NNN
  const inputs: GoodsInput[] = [];
  for (const it of items) {
    const raw = String(it.raw ?? "").trim();
    const cat1 = String(it.cat1 ?? "").trim();
    const cat2 = String(it.cat2 ?? "").trim();
    if (!raw || !cat1 || !cat2) continue;
    const src = String(it.src ?? "");
    let iconUrl = "";
    if (src.includes("补图")) {
      const patch = patchMap.find((p) => p.test(src));
      if (patch) {
        try {
          iconUrl = await cropToDataUri(patch.file);
        } catch {
          missingIcons.push(raw);
        }
      } else {
        missingIcons.push(raw);
      }
    } else {
      const file = `g_${String(oi).padStart(3, "0")}.jpg`;
      try {
        iconUrl = await cropToDataUri(file);
      } catch {
        missingIcons.push(raw);
      }
      oi += 1;
    }
    const parsed = parseName(raw);
    inputs.push({
      cat1,
      cat2,
      raw,
      name: String(it.name ?? "").trim() || parsed.name,
      level: it.level != null ? Number(it.level) : parsed.level,
      quality: String(it.quality ?? "").trim() || (parsed.variant === "异色" ? "异色" : parsed.quality),
      iconUrl,
      source: src.slice(0, 120),
      sort: Number(it.seq ?? inputs.length + 1) || inputs.length + 1,
    });
  }
  return { inputs, source: "pipeline" };
}

/**
 * 物品库初始化：优先读内置 assets/goods-seed.json（随部署分发，生产可用），
 * 回退品货管线产物（report + /tmp crops）。
 * 防呆：缺图 > 0 时拒绝真跑（防止无图覆盖有图数据），需显式 force:true 才放行。
 */
export async function POST(request: NextRequest) {
  let admin;
  try {
    admin = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const dryRun = Boolean(body?.dryRun);
    const force = Boolean(body?.force);

    const { inputs, source } = await loadSeedInputs();
    if (!inputs.length) return NextResponse.json({ error: "初始化数据为空（内置 seed 与管线产物均不可用）" }, { status: 400 });
    const missingIcons = inputs.filter((i) => !i.iconUrl).map((i) => i.raw);
    const withIcons = inputs.length - missingIcons.length;

    if (dryRun) {
      return NextResponse.json({
        data: {
          total: inputs.length,
          withIcons,
          missingIcons,
          source,
          canCommit: missingIcons.length === 0,
        },
      });
    }

    // 防呆：缺图时禁止覆盖式初始化（防止无图数据覆盖库内已有图标）
    if (missingIcons.length > 0 && !force) {
      return NextResponse.json(
        {
          error: `初始化数据中有 ${missingIcons.length} 条缺图标（共 ${inputs.length} 条），拒绝覆盖写入。请先补齐 seed 数据，或确认后带 force:true 重试。`,
          data: { total: inputs.length, withIcons, missingIcons },
        },
        { status: 422 }
      );
    }

    // 分批写入（单批 payload 控制在 ~1MB 内）
    const BATCH = 50;
    let written = 0;
    for (let i = 0; i < inputs.length; i += BATCH) {
      const res = await upsertGoodsBatch(inputs.slice(i, i + BATCH));
      written += res.total;
    }
    await writeAuditLog({ admin, action: "goods.seed", detail: { written, missingIcons: missingIcons.length, source }, req: request }).catch(() => {});
    return NextResponse.json({ data: { written, total: inputs.length, missingIcons, source } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "初始化失败" }, { status: 500 });
  }
}

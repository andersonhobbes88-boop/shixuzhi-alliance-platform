"use client";
import {recognitionFetch} from "@/lib/ui/recognition";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ImagePlus,
  Loader2,
  RotateCcw,
  Trash2,
  Pencil,
  X,
  MapPin,
  Clock,
  ListChecks,
} from "lucide-react";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { formatNumber } from "@/lib/format";
import { gameName } from "@/lib/ai/game-materials";
import { RecycleLinesChips } from "@/components/shared/recycle-lines-chips";
import { useSession } from "@/lib/session-client";
import { ensureSensitiveByPolicy, forceEnsureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import {
  RECYCLE_PAYOUT_METHODS,
  DELIVERY_PLACES,
  DELIVERY_TIMES,
} from "@/lib/calc/recycle-options";

const MATERIALS = ["木", "铁", "石", "棉", "皮"];
// 单价取自 /api/recycle（服务端已按市价 ×0.8 返回收单价），前端不再二次折算
const RATE = 1;
const MAX_IMAGES = 3;
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 单张 < 2MB

type RecycleKind = "raw" | "semi";

interface Line {
  kind: RecycleKind;
  material: string;
  tier: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

interface RecOrder {
  id: number;
  order_no: string;
  member_id: number;
  member_name: string;
  lines: Line[];
  total: number;
  payout_method: string;
  status: string;
  balance_applied: boolean;
  operator_name: string;
  note: string;
  delivery_place: string;
  delivery_time: string;
  cancel_reason: string;
  created_at: string;
}

interface Props {
  materials?: Array<{ kind?: RecycleKind; material: string; tier: string; price: number }>;
  returnTab?: string;
  full?: boolean;
  /** 管理员后台模式：只读 + 审批，不显示提交表单 */
  adminMode?: boolean;
  onChanged?: () => void;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  pending: { label: "待管理员确认", cls: "bg-warning/15 text-warning" },
  confirmed: { label: "已确认待完成", cls: "bg-info/15 text-info" },
  done: { label: "已完成", cls: "bg-success/15 text-success" },
  cancelled: { label: "已取消", cls: "bg-ink-2/10 text-ink-2" },
};

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

/** 0.8 → "80%"，1 → "100%"，0.85 → "85%" */
function fmtRate(rate: number): string {
  return `${Math.round(rate * 10000) / 100}%`;
}

export function RecyclePanel({ materials: propMaterials, returnTab = "recycle", adminMode = false, onChanged }: Props) {
  const { session } = useSession();
  const isAdmin = session?.role === "admin";

  const [materials, setMaterials] = useState<Props["materials"]>(propMaterials || []);
  const priceMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const row of materials || []) {
      if (row?.tier) m[`${row.kind ?? "raw"}|${row.material}|${row.tier}`] = Number(row.price) || 0;
    }
    return m;
  }, [materials]);

  // 开放收购的品类（来自服务端单价表）：raw 原材料 / semi 半成品
  const openKinds = useMemo(() => {
    const set = new Set<RecycleKind>();
    for (const row of materials || []) set.add(row.kind === "semi" ? "semi" : "raw");
    return set;
  }, [materials]);

  // 当前网格品类（仅影响表格显示；识别结果按 kind 自动落到对应品类格）
  const [gridKind, setGridKind] = useState<RecycleKind>("raw");
  useEffect(() => {
    if (!openKinds.has(gridKind)) {
      setGridKind(openKinds.has("raw") ? "raw" : openKinds.has("semi") ? "semi" : "raw");
    }
  }, [openKinds, gridKind]);

  // 表格网格：key = kind|material|tier → qty
  const [grid, setGrid] = useState<Record<string, number>>({});
  const [payout, setPayout] = useState<string>("silver");
  const [place, setPlace] = useState<string>(DELIVERY_PLACES[0]);
  const [dtime, setDtime] = useState<string>(DELIVERY_TIMES[0]);
  const [note, setNote] = useState("");
  const [recognizing, setRecognizing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [orders, setOrders] = useState<RecOrder[]>([]);
  const [thumbs, setThumbs] = useState<
    Array<{
      src: string;
      deltas: Array<{ kind: RecycleKind; material: string; tier: string; quantity: number }>;
      dedupedCount?: number;
    }>
  >([]);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // 编辑中的订单
  const [editingId, setEditingId] = useState<number | null>(null);

  // 回收比例（原材料/半成品分别折算市价的比例），由服务端下发、与后台「等级与定价 → 回收比例」实时同步
  const [rates, setRates] = useState<{ raw: number; semi: number }>({ raw: 0.8, semi: 1 });

  // 草稿持久化：刷新/返回后自动恢复回收选择与表单偏好（guild_recycle_draft）
  const draftLoadedRef = useRef(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem("guild_recycle_draft");
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const d = parsed as {
            grid?: Record<string, unknown>;
            payout?: unknown;
            place?: unknown;
            dtime?: unknown;
            note?: unknown;
          };
          if (d.grid && typeof d.grid === "object") {
            const clean: Record<string, number> = {};
            for (const [k, v] of Object.entries(d.grid)) {
              const [kind, material, tier] = k.split("|");
              if (
                (kind === "raw" || kind === "semi") &&
                (MATERIALS as readonly string[]).includes(material) &&
                (MATERIAL_TIERS as readonly string[]).includes(tier) &&
                typeof v === "number" &&
                v > 0
              ) {
                clean[k] = v;
              }
            }
            if (Object.keys(clean).length > 0) setGrid(clean);
          }
          if (typeof d.payout === "string" && (d.payout === "silver" || d.payout === "balance")) setPayout(d.payout);
          if (typeof d.place === "string" && (DELIVERY_PLACES as readonly string[]).includes(d.place)) setPlace(d.place);
          if (typeof d.dtime === "string" && (DELIVERY_TIMES as readonly string[]).includes(d.dtime)) setDtime(d.dtime);
          if (typeof d.note === "string") setNote(d.note.slice(0, 200));
        }
      }
    } catch {
      // 草稿损坏时静默放弃
    }
    draftLoadedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 草稿变化实时落盘（恢复完成后才写，避免用空初值覆盖既有草稿）
  useEffect(() => {
    if (!draftLoadedRef.current) return;
    try {
      localStorage.setItem("guild_recycle_draft", JSON.stringify({ grid, payout, place, dtime, note }));
    } catch {
      // 存储不可用时忽略
    }
  }, [grid, payout, place, dtime, note]);

  const loadPrices = useCallback(async () => {
    if ((propMaterials?.length || 0) > 0) return;
    try {
      const r = await fetch("/api/recycle");
      const d = await r.json();
      if (!r.ok) throw new Error();
      setMaterials(d?.data || []);
      const rt = d?.rates;
      if (rt && Number.isFinite(Number(rt.raw)) && Number.isFinite(Number(rt.semi))) {
        setRates({ raw: Number(rt.raw), semi: Number(rt.semi) });
      }
    } catch {
      setMaterials([]);
    }
  }, [propMaterials]);

  useEffect(() => {
    loadPrices();
  }, [loadPrices]);

  // 窗口重新聚焦 / 页签切回时刷新单价与比例，保持与后台配置同步
  useEffect(() => {
    const onFocus = () => loadPrices();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [loadPrices]);

  const loadOrders = useCallback(async () => {
    if (!session) return;
    const r = await fetch(`/api/recycle/orders${isAdmin ? "?scope=all" : ""}`);
    const d = await r.json();
    if (r.ok) setOrders(d?.data || []);
  }, [session, isAdmin]);

  useEffect(() => {
    if (session) loadOrders();
  }, [session, loadOrders]);

  // 网格 → 明细行（qty>0）
  const lines: Line[] = useMemo(() => {
    const out: Line[] = [];
    for (const [key, qty] of Object.entries(grid)) {
      if (!qty || qty <= 0) continue;
      const [kind, material, tier] = key.split("|") as [RecycleKind, string, string];
      const unit = (priceMap[key] ?? 0) * RATE;
      out.push({ kind: kind === "semi" ? "semi" : "raw", material, tier, quantity: qty, unitPrice: unit, subtotal: unit * qty });
    }
    return out;
  }, [grid, priceMap]);
  const total = lines.reduce((s, l) => s + l.subtotal, 0);

  function setCell(material: string, tier: string, value: string, kind: RecycleKind = "raw") {
    const q = Math.floor(Number(value) || 0);
    const key = `${kind}|${material}|${tier}`;
    setGrid((prev) => {
      const next = { ...prev };
      if (q > 0) next[key] = Math.min(q, 9_999_999);
      else delete next[key];
      return next;
    });
  }

  // 人工纠错：把某行的数量整体迁移到新的 品类/材料/档位 键（AI 识别判错时当场改，单价即时重算）
  function updateLineKey(l: Line, patch: { kind?: RecycleKind; material?: string; tier?: string }) {
    const nk = { kind: patch.kind ?? l.kind, material: patch.material ?? l.material, tier: patch.tier ?? l.tier };
    const oldKey = `${l.kind}|${l.material}|${l.tier}`;
    const newKey = `${nk.kind}|${nk.material}|${nk.tier}`;
    if (oldKey === newKey) return;
    setGrid((prev) => {
      const qty = prev[oldKey] ?? 0;
      if (qty <= 0) return prev;
      const next = { ...prev };
      delete next[oldKey];
      next[newKey] = Math.min((next[newKey] ?? 0) + qty, 9_999_999);
      return next;
    });
  }

  // 人工纠错：删除误判行
  function removeLine(l: Line) {
    const key = `${l.kind}|${l.material}|${l.tier}`;
    setGrid((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function clearForm() {
    setGrid({});
    setNote("");
    setThumbs([]);
  }

  // 合并识别结果到网格（服务端已按品类+材料+档位聚合）；无档位列单独提示手动选档
  function mergeRecognized(
    items: Array<{ kind?: RecycleKind; material: string; tier?: string | null; quantity: number }>,
    skippedList: Array<{ kind?: RecycleKind; material: string; quantity: number }> = [],
  ) {
    setGrid((prev) => {
      const next = { ...prev };
      let added = 0;
      for (const it of items) {
        if (!MATERIALS.includes(it.material) || !(it.quantity > 0)) continue;
        const tr =
          it.tier && (MATERIAL_TIERS as readonly string[]).includes(it.tier)
            ? it.tier
            : null;
        if (!tr) continue;
        const kd: RecycleKind = it.kind === "semi" ? "semi" : "raw";
        const key = `${kd}|${it.material}|${tr}`;
        next[key] = (next[key] ?? 0) + it.quantity;
        added += 1;
      }
      const skipped = skippedList
        .filter((s) => MATERIALS.includes(s.material) && s.quantity > 0)
        .map((s) => `${s.material}×${s.quantity}`);
      setErr(added === 0
        ? "未识别到带档位的有效材料，请在表格中手动选择档位与数量"
        : skipped.length > 0
          ? `已填入识别结果；以下材料未识别到档位，请在表格手动补选：${skipped.join("、")}`
          : null);
      return next;
    });
  }

  // 按「图」应用识别增量，同步计算每张图新增的 delta（供删除图片时精确回退），并一次性更新 grid。
  // 使用后端 perImage（按图返回）而不是聚合 items，以便删除某张图时能回退其数量（问题2）。
  function applyRecognitionPerImage(
    perImage: Array<{
      index: number;
      items: Array<{ kind?: RecycleKind; material: string; tier?: string | null; quantity: number }>;
      skipped?: Array<{ kind?: RecycleKind; material: string; quantity: number }>;
      duplicated?: boolean;
    }>,
    skippedTotal: Array<{ kind?: RecycleKind; material: string; quantity: number }> = [],
  ): { deltas: Record<number, Array<{ kind: RecycleKind; material: string; tier: string; quantity: number }>>; message: string | null } {
    const deltas: Record<number, Array<{ kind: RecycleKind; material: string; tier: string; quantity: number }>> = {};
    let added = 0;
    const skippedMap = new Map<string, number>();
    const next: Record<string, number> = { ...grid };
    for (const img of perImage) {
      if (img.duplicated) continue; // 缓存命中的重复截图：不重复累加（问题1）
      const per: Array<{ kind: RecycleKind; material: string; tier: string; quantity: number }> = [];
      for (const it of img.items ?? []) {
        if (!MATERIALS.includes(it.material) || !(it.quantity > 0)) continue; // 问题4：无法识别的材料自动忽略
        const tr =
          it.tier && (MATERIAL_TIERS as readonly string[]).includes(it.tier) ? it.tier : null;
        if (!tr) continue;
        const kd: RecycleKind = it.kind === "semi" ? "semi" : "raw";
        const key = `${kd}|${it.material}|${tr}`;
        next[key] = (next[key] ?? 0) + it.quantity;
        per.push({ kind: kd, material: it.material, tier: tr, quantity: it.quantity });
        added += 1;
      }
      if (per.length > 0) deltas[img.index] = per;
      for (const s of img.skipped ?? []) {
        if (s.material && s.quantity > 0) {
          const k = `${s.kind === "semi" ? "半成品" : ""}${s.material}`;
          skippedMap.set(k, (skippedMap.get(k) ?? 0) + s.quantity);
        }
      }
    }
    for (const s of skippedTotal) {
      if (s.material && s.quantity > 0) {
        const k = `${s.kind === "semi" ? "半成品" : ""}${s.material}`;
        skippedMap.set(k, (skippedMap.get(k) ?? 0) + s.quantity);
      }
    }
    setGrid(next);
    const skippedStr = Array.from(skippedMap.entries()).map(([m, q]) => `${m}×${q}`);
    const message =
      added === 0
        ? "未识别到带档位的有效材料，请在表格中手动选择档位与数量"
        : skippedStr.length > 0
          ? `已填入识别结果；以下材料未识别到档位，请在表格手动补选：${skippedStr.join("、")}`
          : null;
    return { deltas, message };
  }

  // 删除某张缩略图时，将该图识别出的数量从网格中回退（问题2）
  function removeThumb(idx: number) {
    const target = thumbs[idx];
    if (!target) return;
    setGrid((g) => {
      const next = { ...g };
      for (const d of target.deltas) {
        const key = `${d.kind}|${d.material}|${d.tier}`;
        const cur = next[key] ?? 0;
        const v = cur - d.quantity;
        if (v <= 0) delete next[key];
        else next[key] = v;
      }
      return next;
    });
    const isLastThumb = thumbs.length === 1;
    setThumbs((prev) => prev.filter((_, i) => i !== idx));
    if (isLastThumb) {
      // 删到最后一张 = 本批识别结果全部作废：同步清除服务端「最近识别序列」，
      // 避免下次全新一批的开头与旧序列尾部巧合相同而被误判为重叠。
      fetch("/api/recycle/recognize", { method: "DELETE" }).catch(() => {});
    }
  }

  async function handleFiles(fileList: FileList | File[]) {
    setErr(null);
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      setErr("请选择图片文件");
      return;
    }
    // 单张 < 2MB
    for (const f of files) {
      if (f.size > MAX_FILE_BYTES) {
        setErr(`「${f.name}」超过 2MB，请压缩后再上传`);
        return;
      }
    }
    // 最多 3 张（含已选）
    const remain = MAX_IMAGES - thumbs.length;
    if (files.length > remain) {
      setErr(`同一批最多上传 ${MAX_IMAGES} 张截图，当前还可添加 ${remain} 张`);
      return;
    }
    setRecognizing(true);
    try {
      const dataUris: string[] = [];
      const previews: string[] = [];
      for (const f of files) {
        const uri = await readFileAsDataURL(f);
        dataUris.push(uri);
        previews.push(uri);
      }
      const res = await recognitionFetch("/api/recycle/recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: dataUris }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "识别失败");
      const payload = data?.data ?? {};
      const items: Array<{ kind?: RecycleKind; material: string; tier?: string | null; quantity: number }> =
        payload.items || data?.items || [];
      const perImage: Array<{
        index: number;
        items: Array<{ kind?: RecycleKind; material: string; tier?: string | null; quantity: number }>;
        skipped?: Array<{ kind?: RecycleKind; material: string; quantity: number }>;
        duplicated?: boolean;
        dedupedCount?: number;
        anomalies?: Array<{ material: string; quantity: number }>;
      }> = Array.isArray(payload.perImage) ? payload.perImage : [];
      // 重复内容去重提示：区分「与近 30 分钟内完全相同的截图」「本批内内容重复」
      // 与「截图之间存在部分重叠区域（条目级连续一致）」
      const cacheDup = Math.max(0, (payload.duplicated ?? 0) - (payload.batchDuplicated ?? 0));
      const batchDup = payload.batchDuplicated ?? 0;
      const overlapDup = payload.overlapDeduped ?? 0;
      const dupParts: string[] = [];
      if (cacheDup > 0) dupParts.push(`${cacheDup} 张与近 30 分钟内上传过的截图完全相同`);
      if (batchDup > 0) dupParts.push(`${batchDup} 张与本次其他图片识别内容完全重复`);
      let dedupNote = "";
      if (dupParts.length > 0) {
        dedupNote = `检测到${dupParts.join("、")}，已自动去重，未重复计入数量`;
      }
      if (overlapDup > 0) {
        const seg = `截图之间存在重叠区域（${overlapDup} 条材料排列/档位/数量连续一致），重叠部分已自动去重，仅计算一次`;
        dedupNote = dedupNote ? `${dedupNote}；${seg}` : seg;
      }
      if (dedupNote) setOk(dedupNote);
      // 数量异常硬校验提示：单格数量超过游戏单组堆叠上限 999 的条目一律不采信（宁少勿多），
      // 提醒用户核对原图后在表格中手动补填，防止识别数字多读一位造成多算。
      const notes: string[] = Array.isArray(payload.review) && payload.review.length
        ? ["有 " + payload.review.length + " 项未计入，请核对原图。" + payload.review.slice(0, 4).join("，")] : [];
      const anomalyEntries = perImage.flatMap((p) => (p.anomalies ?? []).map((a) => ({ ...a, img: p.index })));
      if (anomalyEntries.length > 0) {
        const detail = anomalyEntries
          .slice(0, 5)
          .map((a) => `${a.material}×${a.quantity}(第${a.img + 1}图)`)
          .join("、");
        notes.push(
          `有 ${anomalyEntries.length} 格材料数量超过单组上限 999，疑似识别误差，已忽略不计算（${detail}${anomalyEntries.length > 5 ? " 等" : ""}）。如属实请核对后在表格手动补填`
        );
      }
      if (perImage.length > 0) {
        // 逐图应用并记录每张图的增量，供删除图片时回退（问题2）
        const { deltas, message } = applyRecognitionPerImage(perImage, payload.skipped || []);
        if (message && !(!items.length && dedupNote)) notes.push(message);
        if (notes.length) setErr(notes.join("。"));
        // 记录每张缩略图及其识别增量与去重条数；后端 perImage.index 对应 images 顺序，与 previews 一一对应
        setThumbs((prev) => {
          const merged = [...prev];
          previews.forEach((src, i) => {
            merged.push({
              src,
              deltas: deltas[i] ?? [],
              dedupedCount: perImage[i]?.dedupedCount,
            });
          });
          return merged.slice(-MAX_IMAGES);
        });
      } else {
        // 兼容旧响应：聚合 items 一次合并，删除时不回退
        mergeRecognized(items, payload.skipped || []);
        setThumbs((prev) => {
          const merged = [...prev];
          previews.forEach((src) => merged.push({ src, deltas: [] }));
          return merged.slice(-MAX_IMAGES);
        });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "识别失败");
    } finally {
      setRecognizing(false);
      if (fileRef.current) fileRef.current.value = "";
      setDragOver(false);
    }
  }

  async function submit() {
    if(lines.some(l=>!(l.unitPrice>0))){setErr("有材料待询价，请联系店主或暂时移除对应数量");return;}
    if (lines.length === 0) {
      setErr("请先在表格中填写需要回收的材料数量");
      return;
    }
    setErr(null);
    setOk(null);
    setSubmitting(true);
    // 问题3：识别后用户可能有手动调整，把「与 AI 识别结果不一致」的行作为提示写入备注，
    // 供回收订单（管理员审批 / 会员我的回收单）处展示。
    const aiAdjusted = lines
      .filter((l) => {
        const key = `${l.kind}|${l.material}|${l.tier}`;
        const base = thumbs.reduce(
          (s, t) => s + t.deltas.reduce((ss, d) => (d.kind === l.kind && d.material === l.material && d.tier === l.tier ? ss + d.quantity : ss), 0),
          0,
        );
        return base > 0 && grid[key] !== base;
      })
      .map((l) => gameName(l.material, l.tier, l.kind) || `${l.kind === "semi" ? "半成品" : ""}${l.material}${l.tier}`);
    const finalNote = aiAdjusted.length > 0 ? `(已手动调整识别数量：${aiAdjusted.join("、")}) ${note ?? ""}`.trim() : note;
    try {
      const res = await fetch("/api/recycle/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: lines.map((l) => ({ kind: l.kind, material: l.material, tier: l.tier, quantity: l.quantity, expectedUnit:l.unitPrice })), 
          payoutMethod: payout,
          deliveryPlace: place,
          deliveryTime: dtime,
          note: finalNote,
        }),
      });
      const data = await res.json();
      if (data.reprice) await loadPrices();
      if (!res.ok) throw new Error(data.error || "提交失败");
      setOk("回收单已提交，等待管理员确认");
      clearForm();
      await loadOrders();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelOrder(id: number) {
    const reason = window.prompt("取消原因（可留空）", "") ?? "";
    const res = await fetch(`/api/recycle/orders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel", cancelReason: reason }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d?.error || "取消失败");
    else {
      setOk("已取消该回收单");
      loadOrders();
    }
  }

  function startEdit(o: RecOrder) {
    const g: Record<string, number> = {};
    for (const l of o.lines) g[`${l.kind === "semi" ? "semi" : "raw"}|${l.material}|${l.tier}`] = l.quantity;
    setGrid(g);
    setPayout(o.payout_method);
    setPlace(o.delivery_place || DELIVERY_PLACES[0]);
    setDtime(o.delivery_time || DELIVERY_TIMES[0]);
    setNote(o.note || "");
    setEditingId(o.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submitEdit() {
    if(lines.some(l=>!(l.unitPrice>0))){setErr("有材料待询价，请联系店主或暂时移除对应数量");return;}
    if (editingId == null || lines.length === 0) return;
    setSubmitting(true);
    setErr(null);
    try {
      const res = await fetch(`/api/recycle/orders/${editingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          lines: lines.map((l) => ({ kind: l.kind, material: l.material, tier: l.tier, quantity: l.quantity, expectedUnit:l.unitPrice })), 
          payoutMethod: payout,
          deliveryPlace: place,
          deliveryTime: dtime,
          note,
        }),
      });
      const d = await res.json();
      if (d.reprice) await loadPrices();
      if (!res.ok) throw new Error(d.error || "修改失败");
      setOk("回收单已修改");
      setEditingId(null);
      clearForm();
      loadOrders();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "修改失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function setOrderStatus(id: number, status: string) {    let stoken: string | null = null;
    if (status === "done" || status === "confirmed" || status === "cancelled") {
      stoken = await ensureSensitiveByPolicy("recycle.approve", "回收单流转属于敏感操作，请输入敏感操作密码");
      if (stoken === null) return;
    }
    const res = await fetch(`/api/recycle/orders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(stoken ? { "X-Sensitive-Token": stoken } : {}) },
      body: JSON.stringify({ status }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d?.error || "更新失败");
    else {
      setOrders((prev) => prev.map((o) => (o.id === id ? (d.data as RecOrder) : o)));
      onChanged?.();
    }
  }

  // 物理删除回收单：会员可删本人待确认/已取消单；管理员可删任意单（已入账自动冲回）
  async function deleteOrder(o: RecOrder) {
    const settled =
      isAdmin && o.status === "done" && o.payout_method === "balance" && o.balance_applied
        ? `\n\n该单 ${formatNumber(o.total)} 银币已充入余额，删除后将自动等额冲回。`
        : "";
    const ok = await confirmDialog({
      title: "删除回收单",
      description: `确定删除回收单 ${o.order_no} 吗？\n\n删除后将从你的记录与铁铁后台同步移除，不可恢复。${settled}`,
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    let stoken: string | null = null;
    if (isAdmin) {
      stoken = await forceEnsureSensitiveByPolicy("recycle.delete", "删除回收单属于高危操作，请输入敏感操作密码，每次删除均需重新验证");
      if (stoken === null) return;
    }
    const res = await fetch(`/api/recycle/orders/${o.id}`, {
      method: "DELETE",
      headers: stoken ? { "X-Sensitive-Token": stoken } : undefined,
    });
    const d = await res.json();
    if (!res.ok) setErr(d?.error || "删除失败");
    else {
      setOrders((prev) => prev.filter((x) => x.id !== o.id));
      setOk(d?.data?.reversed ? "回收单已删除，已冲回会员余额" : "回收单已删除");
      onChanged?.();
    }
  }

  // 未登录
  if (!session) {
    return (
      <section className="card p-5 space-y-3">
        <h3 className="text-[17px] font-semibold">材料回收</h3>
        <p className="text-[13px] text-ink-2">登录后即可批量出售材料，提交后需管理员确认。</p>
        <a className="btn-primary h-10 inline-flex items-center" href={`/login?next=${encodeURIComponent(`/?tab=${returnTab}`)}`}>
          登录 / 注册
        </a>
      </section>
    );
  }

  return (
    <section className="card p-5 space-y-5">
      <div className="flex items-center justify-between">
        <div className="space-y-0.5">
          <h3 className="text-[17px] font-semibold">{adminMode ? "回收单审批" : "材料回收"}</h3>
          <p className="text-[13px] text-ink-2">在表格中直接填写各材料各档位数量，可一次提交多种。</p>
        </div>
        {!adminMode && Object.keys(grid).length > 0 && (
          <button
            className="btn-ghost text-[13px]"
            onClick={() => {
              clearForm();
              setEditingId(null);
              // 清空识别批次时同步清除服务端「最近识别序列」，新一批不再与旧内容做重叠去重
              fetch("/api/recycle/recognize", { method: "DELETE" }).catch(() => {});
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" /> 清空
          </button>
        )}
      </div>

      {/* ============ 提交/编辑表单（非管理员后台模式） ============ */}
      {!adminMode && (
        <>
          {/* 数量录入表格（品类切换：原材料/半成品，仅显示已开放收购的品类） */}
          {openKinds.size > 1 && (
            <div className="inline-flex rounded-lg border border-line bg-black/[0.02] p-0.5">
              {(Array.from(openKinds) as RecycleKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setGridKind(k)}
                  className={`h-7 rounded-md px-3 text-[12px] font-medium transition-colors ${
                    gridKind === k ? "bg-accent text-accent-fg" : "text-ink-2 hover:text-ink-1"
                  }`}
                >
                  {k === "semi" ? "半成品" : "原材料"}
                </button>
              ))}
            </div>
          )}
          {/* 回收比例（服务端实时下发，与后台「等级与定价 → 回收比例」同步） */}
          {!adminMode && (
            <div className="flex flex-wrap items-stretch gap-x-6 gap-y-2 rounded-lg border border-line bg-accent/[0.06] px-3 py-2 text-[13px]">
              {openKinds.has("raw") && (
                <span className={gridKind === "raw" ? "flex flex-col" : "flex flex-col text-ink-2"}>
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold leading-none tabular-nums text-ink">
                      {fmtRate(rates.raw)}
                    </span>
                    <span className="text-[11px]">原材料回收比例</span>
                  </span>
                  <span className="mt-1 text-[11px] leading-snug text-ink-3">
                    按望帝市均价 8 折估算回收价
                  </span>
                </span>
              )}
              {openKinds.has("semi") && (
                <span className={gridKind === "semi" ? "flex flex-col" : "flex flex-col text-ink-2"}>
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold leading-none tabular-nums text-ink">
                      {fmtRate(rates.semi)}
                    </span>
                    <span className="text-[11px]">半成品回收比例</span>
                  </span>
                  <span className="mt-1 text-[11px] leading-snug text-ink-3">
                    按原材料加工所需数量足额回收
                  </span>
                </span>
              )}
            </div>
          )}
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-black/[0.03] text-ink-2">
                  <th className="sticky left-0 bg-black/[0.03] px-2 py-2 text-left font-medium">
                    {gridKind === "semi" ? "半成品 ＼ 档位" : "材料 ＼ 档位"}
                  </th>
                  {MATERIAL_TIERS.map((t) => (
                    <th key={t} className="px-1 py-2 text-center font-medium whitespace-nowrap">{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATERIALS.map((m) => (
                  <tr key={m} className="border-t border-line">
                    <td className="sticky left-0 bg-white px-2 py-1.5 font-medium whitespace-nowrap">{m}</td>
                    {MATERIAL_TIERS.map((t) => {
                      const key = `${gridKind}|${m}|${t}`;
                      const v = grid[key] ?? "";
                      return (
                        <td key={t} className="border-l border-line/60 px-0.5 py-1">
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={v}
                            placeholder={priceMap[key] ? "-" : "询价"}
                              title={priceMap[key] ? "回收单价 "+priceMap[key] : "暂无可靠单价，请联系店主"}
                            onChange={(e) => setCell(m, t, e.target.value, gridKind)}
                            className="w-full min-w-[52px] h-8 bg-transparent px-1 text-center tabular-nums outline-none focus:bg-accent/5"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[12px] text-ink-3">在对应格子填入数量即可，留空或 0 表示不出售该档物品；单价按上方回收比例自动计算。</p>

          {/* 截图识别：单击选中 / 双击选择文件，选中后 Ctrl+V 粘贴 / 拖拽，最多 3 张 */}
          <div
            role="button"
            tabIndex={0}
            aria-label="上传背包截图"
            className={`cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition-colors focus:outline-none ${
              dragOver ? "border-accent bg-accent/5" : "border-line hover:border-accent/50 hover:bg-accent/[0.03] focus:border-accent focus:bg-accent/5"
            }`}
            onClick={(e) => {
              // 单击=选中区域（聚焦后可直接 Ctrl+V 粘贴），不弹文件框；区域内按钮（移除截图）不处理
              if ((e.target as HTMLElement).closest("button")) return;
              (e.currentTarget as HTMLElement).focus();
            }}
            onDoubleClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
              if (files.length > 0) {
                e.preventDefault();
                void handleFiles(files);
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="flex flex-col items-center gap-1.5 py-1">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/10 text-accent">
                <ImagePlus className="w-4.5 h-4.5" />
              </span>
              <p className="text-[13px] font-medium">
                {recognizing ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="w-4 h-4 animate-spin" /> 识别中…
                  </span>
                ) : (
                  "单击选中，双击选择截图"
                )}
              </p>
              <p className="text-[11.5px] text-ink-3">
                选中后可直接 Ctrl+V 粘贴，或拖拽图片到这里；最多 {MAX_IMAGES} 张，单张 &lt; 2MB{thumbs.length > 0 ? `（已选 ${thumbs.length}/${MAX_IMAGES}）` : ""}
              </p>
            </div>
            {thumbs.length > 0 && (
              <div className="mt-2 flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                {thumbs.map((t, i) => (
                  <div key={i} className="relative group">
                    <img src={t.src} alt={`截图${i + 1}`} className="w-14 h-14 rounded-md object-cover border border-line" />
                    {(t.dedupedCount ?? 0) > 0 && (
                      <span
                        className="absolute -bottom-1 -left-1 px-1 rounded bg-accent text-[10px] leading-4 text-white font-medium"
                        title="该图与前图/上次识别内容重叠，已去重的条目数"
                      >
                        去重{t.dedupedCount}
                      </span>
                    )}
                    <button
                      className="absolute -top-1.5 -right-1.5 hidden group-hover:flex h-4 w-4 items-center justify-center rounded-full bg-danger text-white"
                      onClick={() => removeThumb(i)}
                      aria-label="移除"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 回收方式 + 交付地点 + 时间段 */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="field">
              <span className="field-label">回收方式</span>
              <select className="input" value={payout} onChange={(e) => setPayout(e.target.value)}>
                {RECYCLE_PAYOUT_METHODS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <span className="field-label inline-flex items-center gap-1"><MapPin className="w-3 h-3" />交付地点</span>
              <select className="input" value={place} onChange={(e) => setPlace(e.target.value)}>
                {DELIVERY_PLACES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <span className="field-label inline-flex items-center gap-1"><Clock className="w-3 h-3" />可交付时间段</span>
              <select className="input" value={dtime} onChange={(e) => setDtime(e.target.value)}>
                {DELIVERY_TIMES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <span className="field-label">备注（可选）</span>
            <input className="input" value={note} maxLength={255} onChange={(e) => setNote(e.target.value)} placeholder="其他需要说明的交付信息" />
          </div>

          {err && <p className="text-[13px] text-danger">{err}</p>}

          {/* 明细 + 合计 + 提交 */}
          {lines.length > 0 && (
            <div className="space-y-2">
              <div className="max-h-64 overflow-auto rounded-xl border border-line">
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-white">
                    <tr className="text-ink-2 [&>th]:font-medium">
                      <th className="px-2 py-1.5 text-left">品类</th>
                      <th className="px-2 py-1.5 text-left">材料</th>
                      <th className="px-2 py-1.5 text-left">档位</th>
                      <th className="px-3 py-1.5 text-right">回收单价</th>
                      <th className="px-3 py-1.5 text-right">数量</th>
                      <th className="px-3 py-1.5 text-right">小计</th>
                      <th className="px-2 py-1.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="[&>tr]:border-t [&>tr]:border-line">
                    {lines.map((l) => (
                      <tr key={`${l.kind}|${l.material}|${l.tier}`}>
                        <td className="px-2 py-1">
                          <select
                            className="h-7 rounded border border-line bg-transparent px-1 text-[12px] text-ink"
                            value={l.kind}
                            onChange={(e) => updateLineKey(l, { kind: e.target.value as RecycleKind })}
                          >
                            <option value="raw">原材料</option>
                            <option value="semi">半成品</option>
                          </select>
                        </td>
                        <td className="px-2 py-1">
                          <select
                            className="h-7 rounded border border-line bg-transparent px-1 text-[12px] text-ink"
                            value={l.material}
                            onChange={(e) => updateLineKey(l, { material: e.target.value })}
                          >
                            {MATERIALS.map((m) => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                          </select>
                          <div className="mt-0.5 whitespace-nowrap text-[10px] text-ink-3">
                            {gameName(l.material, l.tier, l.kind) || l.material}
                          </div>
                        </td>
                        <td className="px-2 py-1">
                          <select
                            className="h-7 rounded border border-line bg-transparent px-1 text-[12px] text-ink tabular-nums"
                            value={l.tier}
                            onChange={(e) => updateLineKey(l, { tier: e.target.value })}
                          >
                            {MATERIAL_TIERS.map((t) => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{l.unitPrice>0 ? formatNumber(l.unitPrice) : "待询价"}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatNumber(l.quantity)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{l.unitPrice>0 ? formatNumber(l.subtotal) : "—"}</td>
                        <td className="px-2 py-1.5 text-right">
                          <button
                            className="text-ink-3 transition-colors hover:text-danger"
                            title="删除该行（误判时删除后可在表格手动补填）"
                            onClick={() => removeLine(l)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                <div className="text-[13px] text-ink-2">
                  共 {lines.length} 项 · 预计合计 <b className="text-ink text-[15px]">{formatNumber(total)}</b> 银币
                  <div className="mt-0.5 text-[11px] text-ink-3">AI 识别可能判错品类/材料，发现不对直接在表格里改，单价会即时重算</div>
                </div>
                {editingId != null ? (
                  <div className="flex gap-2">
                    <button
                      className="btn-ghost h-10"
                      onClick={() => {
                        setEditingId(null);
                        clearForm();
                      }}
                    >
                      取消编辑
                    </button>
                    <button className="btn-primary h-10" disabled={submitting} onClick={submitEdit}>
                      {submitting && <Loader2 className="w-4 h-4 animate-spin" />}保存修改
                    </button>
                  </div>
                ) : (
                  <button className="btn-primary h-10" disabled={submitting} onClick={submit}>
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    提交回收单
                  </button>
                )}
              </div>
            </div>
          )}
          {ok && <p className="text-[13px] text-success">{ok}</p>}
        </>
      )}

      {/* ============ 回收单列表 ============ */}
      {orders.length > 0 && (
        <div className="space-y-2 pt-1">
          <h4 className="text-[14px] font-semibold inline-flex items-center gap-1.5">
            <ListChecks className="w-4 h-4" />
            {isAdmin ? "全部回收单" : "我的回收单"}
          </h4>
          {orders.map((o) => {
            const meta = STATUS_META[o.status] || STATUS_META.pending;
            const own = o.member_id === session.id;
            const memberCanEdit = !isAdmin && own && o.status === "pending";
            return (
              <div key={o.id} className="rounded-xl border border-line p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium">{o.order_no}</span>
                  <span className={`text-[12px] px-2 py-0.5 rounded-full ${meta.cls}`}>{meta.label}</span>
                </div>
                {isAdmin && (
                  <div className="text-[12px] text-ink-2">
                    提交人：<b className="text-ink">{o.member_name}</b>
                    {o.status !== "pending" && o.operator_name ? (
                      <span className="ml-3">
                        审批人：<b className="text-ink">{o.operator_name}</b>
                      </span>
                    ) : null}
                  </div>
                )}
                <div className="text-[12px] text-ink-2 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>{RECYCLE_PAYOUT_METHODS.find((p) => p.value === o.payout_method)?.label || o.payout_method}</span>
                  {o.delivery_place && <span className="inline-flex items-center gap-0.5"><MapPin className="w-3 h-3" />{o.delivery_place}</span>}
                  {o.delivery_time && <span className="inline-flex items-center gap-0.5"><Clock className="w-3 h-3" />{o.delivery_time}</span>}
                </div>
                <div className="text-[12px] text-ink-2">
                  {o.lines.length} 项材料 · 合计 <b className="text-ink tabular-nums">{formatNumber(o.total)}</b> 银币
                  {o.payout_method === "balance" && o.balance_applied && <span className="text-success ml-1">（已入账）</span>}
                </div>
                {o.note && <div className="text-[12px] text-ink-3">备注：{o.note}</div>}
                {o.status === "cancelled" && o.cancel_reason && (
                  <div className="text-[12px] text-danger">取消原因：{o.cancel_reason}</div>
                )}
                <details className="text-[12px]">
                  <summary className="cursor-pointer text-ink-3">查看材料明细</summary>
                  <div className="mt-1.5">
                    <RecycleLinesChips lines={o.lines} />
                  </div>
                </details>

                {/* 会员本人：待确认可修改 / 取消；待确认与已取消可删除 */}
                {memberCanEdit && (
                  <div className="flex items-center gap-1.5 pt-1">
                    {editingId !== o.id && (
                      <button className="btn-secondary h-8 text-[13px]" onClick={() => startEdit(o)}>
                        <Pencil className="w-3.5 h-3.5" /> 修改
                      </button>
                    )}
                    <button className="btn-ghost h-8 text-[13px] text-danger" onClick={() => cancelOrder(o.id)}>
                      <Trash2 className="w-3.5 h-3.5" /> 取消订单
                    </button>
                    <button className="btn-ghost h-8 text-[13px] text-danger border border-danger/30" onClick={() => deleteOrder(o)}>
                      <Trash2 className="w-3.5 h-3.5" /> 删除
                    </button>
                  </div>
                )}
                {!isAdmin && own && !memberCanEdit && o.status === "cancelled" && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <button className="btn-ghost h-8 text-[13px] text-danger border border-danger/30" onClick={() => deleteOrder(o)}>
                      <Trash2 className="w-3.5 h-3.5" /> 删除
                    </button>
                  </div>
                )}

                {/* 管理员：审批 + 删除（任意状态） */}
                <div className="flex items-center gap-1.5 pt-1">
                  {isAdmin && o.status !== "cancelled" && o.status !== "done" && (
                    <>
                      {o.status === "pending" && (
                        <button className="btn-secondary h-8 text-[13px]" onClick={() => setOrderStatus(o.id, "confirmed")}>确认</button>
                      )}
                      <button className="btn-primary h-8 text-[13px]" onClick={() => setOrderStatus(o.id, "done")}>完成结付</button>
                      <button className="btn-ghost h-8 text-[13px] text-danger" onClick={() => setOrderStatus(o.id, "cancelled")}>取消</button>
                    </>
                  )}
                  {isAdmin && (
                    <button className="btn-ghost h-8 text-[13px] text-danger border border-danger/30" onClick={() => deleteOrder(o)}>
                      <Trash2 className="w-3.5 h-3.5" /> 删除
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

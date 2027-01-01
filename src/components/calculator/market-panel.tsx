"use client";
import {recognitionFetch} from "@/lib/ui/recognition";

// 黑市计算（军需行利润率）——上传军需行求购截图 → AI 识别 → 匹配制造成本 → 利润率排序/过滤
// 口径：档位 = 基础等级(图标罗马数字).附魔等级(角标+N)；利润率 = (单价−成本)/成本 × 100%
// 权限：登录 + 黄金及以上会员（后台可配免费等级），或付费开通（包月 / 单次限时）

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  Crown,
  Clock,
  Coins,
  ImagePlus,
  Loader2,
  LogIn,
  PackagePlus,
  RefreshCw,
  Download,
  Trash2,
  X,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { centerToast } from "@/components/notify/center-toast";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { clearMarketSession,idbAllImages, idbClearImages, idbDeleteImage, idbPutImages, type MarketStoredImage } from "@/lib/idb";
import { EQUIPMENT_LEVELS, type Equipment } from "@/lib/calc/types";

const MAX_IMAGES = 10;

interface AccessData {
  memberId:number;
  allowed: boolean;
  freeAccess: boolean;
  reason: string;
  reasonText: string;
  expiresAt: string | null;

}

export interface MarketAnalysisItem {
  name: string;
  rawName?: string;
  baseLevel: number;
  enchant: number;
  quantity: number;
  unitPrice: number;
  isEquipment: boolean;
  /** 分析结果：匹配到的装备 id（unmatched 为 null；前端手动修正后写回） */
  equipmentId?: number | null;
  level: string | null;
  status: "ok" | "unmatched" | "cannotMake" | "notEquipment";
  cannotReason?: string;
  equipmentName?: string | null;
  matchConfidence?: "high" | "low" | "manual" | null;
  cost?: number | null;
  profit?: number | null;
  profitRate?: number | null;
  notReady?: boolean;
  warnings?: string[];
  /** 服务端：来源截图下标集合（0 基） */
  srcIdxs?: number[];
  /** 服务端：各来源截图贡献的数量（key=下标字符串） */
  qtyBySrc?: Record<string, number>;
  /** 前端：来源截图 id（IndexedDB 主键），由 srcIdxs 映射；删图联动依据 */
  srcImageIds?: string[];
  /** 前端：各来源截图贡献的数量（key=截图 id）；undefined 表示数量已手动编辑、删图只删来源不减量 */
  qtyByImage?: Record<string, number>;
  /** 价格口径：mfg=制造成本（管理员/核心管理员/制造类）；member=装备价格（会员价，倒卖差价口径） */
  priceBasis?: "mfg" | "member";
}

interface MarketSummary {
  total: number;
  ok: number;
  unmatched: number;
  cannotMake: number;
  notEquipment: number;
  notReady: number;
  bestRate: number | null;
  avgRate: number | null;
  weightedRate?: number | null;
}

/**
 * 备货单行：按「物品+档位」合并为一行（2026-10-07 用户确认：军需行分开加入，但备货单同装备合并算总）。
 * quantity 为合计筹备数量（可编辑）；prices 记录各笔军需单价（去重，展示/导出用）；unitPrice 为最近一次加入的单价（兼容旧结构）。
 */
export interface MarketCartItem {
  key: string;
  name: string;
  rawName?: string;
  level: string;
  equipmentId: number | null;
  equipmentName: string | null;
  quantity: number;
  unitPrice: number;
  prices: number[];
  costPerUnit: number;
  addedAt: number;
}

const CART_STORAGE_KEY = "market_cart_v1";

/** 备货单行 key：物品+档位——同装备合并为一行、数量累计，各笔军需单价记录在 prices */
function cartItemKey(name: string, level: string): string {
  return `${name}|${level}`;
}

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function fmtCoins(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("zh-CN");
}

function fmtRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  // 2026-10-07 用户要求：利润率显示四舍五入取整，不带小数（阈值/排序仍按原始小数计算）
  return `${Math.round(rate)}%`;
}

function rateColor(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return "text-ink-3";
  if (rate >= 50) return "text-success";
  if (rate >= 20) return "text-info";
  if (rate >= 0) return "text-warning";
  return "text-danger";
}

/** 阈值输入解析：纯数字原样；支持 w/万 后缀（10w / 10万 → 100000），非法返回 null */
function parseThresholdText(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(w|万)?\s*$/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  return Math.round(m[2] ? v * 10000 : v);
}

const STATUS_META: Record<MarketAnalysisItem["status"], { label: string; cls: string }> = {
  ok: { label: "已匹配", cls: "bg-success/15 text-success" },
  unmatched: { label: "未匹配", cls: "bg-warning/15 text-warning" },
  cannotMake: { label: "无法制造", cls: "bg-danger/15 text-danger" },
  notEquipment: { label: "非装备", cls: "bg-ink-2/10 text-ink-2" },
};

type SortKey = "rate" | "profit" | "price" | "cost";

/** 截图/识别结果的本地持久化 key（手动清空前一直保留） */
const ITEMS_KEY = "market_items_v1";
const SUMMARY_KEY = "market_summary_v1";

function genImageId(seed: number): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${seed}-${Math.random().toString(36).slice(2, 8)}`;
}

export function MarketPanel({ equipment }: { equipment: Equipment[] }) {
  const router = useRouter();
  const [access, setAccess] = useState<AccessData | null>(null);
  const [accessLoading, setAccessLoading] = useState(true);
  const [items, setItems] = useState<MarketAnalysisItem[]>([]);
  const [summary, setSummary] = useState<MarketSummary | null>(null);
  const [thumbs, setThumbs] = useState<MarketStoredImage[]>([]);
  const [resultHydrated, setResultHydrated] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("rate");
  const [minRateText, setMinRateText] = useState("");
  const [bulkRateText, setBulkRateText] = useState("");
  const [cart, setCart] = useState<MarketCartItem[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pastedAtRef = useRef(0);
  const cartRef = useRef<HTMLDivElement>(null);

  const loadAccess = useCallback(async () => {
    setAccessLoading(true);
    try {
      const res = await fetch("/api/market/access", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setAccess(null);
        if (res.status !== 401) setErr(json.error ?? "加载失败");
      } else {
        if(json.data?.allowed){
          try{
            const id=String(json.data.memberId)
            if(localStorage.getItem('market_owner')!==id)await clearMarketSession()
            localStorage.setItem('market_owner',id)
          }catch{}
        }
        setAccess(json.data as AccessData);
        setErr(null);
      }
    } catch {
      setAccess(null);
    } finally {
      setAccessLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const minRate = useMemo(() => {
    // 阈值口径跟随排序维度：排序=利润额时按利润额（金币）过滤，否则按利润率（%）
    const v = parseThresholdText(minRateText);
    return minRateText.trim() !== "" && v != null ? v : null;
  }, [minRateText]);
  /** 阈值当前口径是否为利润额（金币） */
  const thresholdByProfit = sortKey === "profit";

  /* ---------- 备货单（localStorage 持久化） ---------- */
  useEffect(() => {
    if(!access?.allowed)return
    try {
      const raw = window.localStorage.getItem(CART_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // 旧版行 key 含军需单价（同装备不同单价各自成行）；新版按「物品+档位」合并数量、单价分笔记录——恢复时统一重组合并
          const grouped = new Map<string, MarketCartItem>();
          for (const x of parsed) {
            if (!x || typeof x !== "object") continue;
            const it = x as MarketCartItem;
            if (typeof it.name !== "string" || typeof it.level !== "string") continue;
            const price = Math.max(0, Math.round(Number(it.unitPrice) || 0));
            const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
            // 新版数据自带 prices（多笔单价），旧版只有 unitPrice——统一并入种子集合
            const seedPrices =
              Array.isArray(it.prices) && it.prices.length > 0
                ? Array.from(new Set(it.prices.map((p) => Math.max(0, Math.round(Number(p) || 0)))))
                : [price];
            if (!seedPrices.includes(price)) seedPrices.push(price);
            const key = cartItemKey(it.name, it.level);
            const exist = grouped.get(key);
            if (exist) {
              exist.quantity += qty;
              for (const p of seedPrices) if (!exist.prices.includes(p)) exist.prices.push(p);
            } else {
              grouped.set(key, {
                key,
                name: it.name,
                rawName: it.rawName,
                level: it.level,
                equipmentId: it.equipmentId ?? null,
                equipmentName: it.equipmentName ?? null,
                quantity: qty,
                unitPrice: price,
                prices: seedPrices,
                costPerUnit: Math.max(0, Number(it.costPerUnit) || 0),
                addedAt: Number(it.addedAt) || Date.now(),
              });
            }
          }
          setCart(Array.from(grouped.values()));
        }
      }
    } catch {
      // 忽略损坏的本地缓存
    }
    setCartHydrated(true);
  }, [access?.allowed,access?.memberId]);

  useEffect(() => {
    if (!cartHydrated) return;
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // 存储满时静默失败
    }
  }, [cart, cartHydrated]);

  /* ---------- 截图（IndexedDB）与识别结果（localStorage）持久化：手动清空前一直保留 ---------- */
  useEffect(() => {
    if(!access?.allowed)return
    let alive = true;
    (async () => {
      const stored = await idbAllImages();
      if (!alive) return;
      // 按加入时间排序（id 内含时间语义不可靠，用存储顺序回放即可）
      setThumbs(stored);
      try {
        const rawItems = window.localStorage.getItem(ITEMS_KEY);
        if (rawItems) {
          const parsed: unknown = JSON.parse(rawItems);
          if (Array.isArray(parsed)) setItems(parsed.filter((x): x is MarketAnalysisItem => !!x && typeof x === "object" && typeof (x as MarketAnalysisItem).name === "string"));
        }
        const rawSummary = window.localStorage.getItem(SUMMARY_KEY);
        if (rawSummary) setSummary(JSON.parse(rawSummary) as MarketSummary);
      } catch {
        // 忽略损坏的本地缓存
      }
      setResultHydrated(true);
    })();
    return () => {
      alive = false;
    };
  }, [access?.allowed,access?.memberId]);

  const thumbsSig = thumbs.map((t) => t.id).join(",");
  useEffect(() => {
    if (!resultHydrated) return;
    void idbPutImages(thumbs).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbsSig, resultHydrated]);

  useEffect(() => {
    if (!resultHydrated) return;
    try {
      window.localStorage.setItem(ITEMS_KEY, JSON.stringify(items));
      if (summary) window.localStorage.setItem(SUMMARY_KEY, JSON.stringify(summary));
    } catch {
      // 存储满时静默失败
    }
  }, [items, summary, resultHydrated]);

  /** 删除一张截图：联动删除/回退其来源的计算行 */
  const removeThumb = useCallback((id: string) => {
    setThumbs((prev) => prev.filter((t) => t.id !== id));
    void idbDeleteImage(id).catch(() => undefined);
    setItems((prev) =>
      prev
        .map((it) => {
          if (!it.srcImageIds?.includes(id)) return it;
          const ids = it.srcImageIds.filter((x) => x !== id);
          const qty = { ...(it.qtyByImage ?? {}) };
          delete qty[id];
          const dec = it.qtyByImage ? (it.qtyByImage[id] ?? 0) : 0;
          return {
            ...it,
            srcImageIds: ids,
            qtyByImage: it.qtyByImage ? qty : undefined,
            quantity: it.qtyByImage ? Math.max(0, it.quantity - dec) : it.quantity,
          };
        })
        .filter((it) => !(Array.isArray(it.srcImageIds) && it.srcImageIds.length === 0))
    );
  }, []);

  /** 手动清空：截图 + 识别结果全部移除（备货单不受影响） */
  const clearResults = useCallback(async () => {
    const ok = await confirmDialog({ title: "清空本次识别结果", description: "将移除全部已上传截图与计算结果，备货单保留。确定清空吗？", actionText: "确认清空", danger: true });
    if (!ok) return;
    setItems([]);
    setSummary(null);
    setThumbs([]);
    void idbClearImages().catch(() => undefined);
    try {
      window.localStorage.removeItem(ITEMS_KEY);
      window.localStorage.removeItem(SUMMARY_KEY);
    } catch {
      // 忽略
    }
  }, []);

  const addToCart = useCallback((it: MarketAnalysisItem) => {
    if (it.status !== "ok" || !it.level || it.cost == null) return;
    const level = it.level;
    const cost = it.cost;
    const key = cartItemKey(it.name, level);
    const price = Math.max(0, Math.round(it.unitPrice || 0));
    const qty = it.quantity || 1;
    setCart((prev) => {
      const exist = prev.find((x) => x.key === key);
      if (exist) {
        // 同装备已有行：数量累计 + 记录新军需单价（不同单价的军需行合并算总，用户确认口径）
        return prev.map((x) =>
          x.key === key
            ? {
                ...x,
                quantity: x.quantity + qty,
                unitPrice: price,
                prices: x.prices.includes(price) ? x.prices : [...x.prices, price],
                costPerUnit: cost,
                rawName: it.rawName ?? x.rawName,
              }
            : x
        );
      }
      return [
        ...prev,
        {
          key,
          name: it.name,
          rawName: it.rawName,
          level,
          equipmentId: it.equipmentId ?? null,
          equipmentName: it.equipmentName ?? null,
          quantity: qty,
          unitPrice: price,
          prices: [price],
          costPerUnit: cost,
          addedAt: Date.now(),
        },
      ];
    });
  }, []);

  const bulkAddToCart = useCallback(() => {
    // 阈值口径跟随排序维度：排序=利润额时按利润额（金币，支持 10w/10万 写法），否则按利润率（%）
    const v = parseThresholdText(bulkRateText);
    if (bulkRateText.trim() === "" || v == null) {
      centerToast({ kind: "err", message: thresholdByProfit ? "请先填写利润额阈值，例如 10w 或 100000" : "请先填写利润率阈值，例如 50 表示 50%" });
      return;
    }
    const targets = items.filter((x) =>
      thresholdByProfit
        ? x.status === "ok" && x.level != null && x.profit != null && x.profit >= v
        : x.status === "ok" && x.level != null && x.profitRate != null && x.profitRate >= v,
    );
    if (targets.length === 0) {
      centerToast({ kind: "err", message: thresholdByProfit ? `没有利润额 ≥ ${fmtCoins(v)} 的可计算装备` : `没有利润率 ≥ ${v}% 的可计算装备` });
      return;
    }
    let merged = 0;
    let added = 0;
    setCart((prev) => {
      let next = [...prev];
      for (const t of targets) {
        const key = cartItemKey(t.name, t.level as string);
        const price = Math.max(0, Math.round(t.unitPrice || 0));
        const qty = t.quantity || 1;
        const idx = next.findIndex((x) => x.key === key);
        if (idx >= 0) {
          const cur = next[idx];
          next[idx] = {
            ...cur,
            quantity: cur.quantity + qty,
            unitPrice: price,
            prices: cur.prices.includes(price) ? cur.prices : [...cur.prices, price],
            costPerUnit: t.cost ?? cur.costPerUnit,
          };
          merged += 1;
        } else {
          next = [
            ...next,
            {
              key,
              name: t.name,
              rawName: t.rawName,
              level: t.level as string,
              equipmentId: t.equipmentId ?? null,
              equipmentName: t.equipmentName ?? null,
              quantity: qty,
              unitPrice: price,
              prices: [price],
              costPerUnit: t.cost ?? 0,
              addedAt: Date.now(),
            },
          ];
          added += 1;
        }
      }
      return next;
    });
    centerToast({ kind: "ok", message: `已加入备货单：新增 ${added} 项${merged > 0 ? `，合并 ${merged} 笔（数量累计）` : ""}` });
  }, [bulkRateText, items, thresholdByProfit]);

  const patchCartItem = useCallback((key: string, patch: Partial<MarketCartItem>) => {
    setCart((prev) => prev.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  }, []);

  /** 备货单索引：key（物品|档位）→ 行，供「已在备货单」判定 */
  const cartIndex = useMemo(() => new Map(cart.map((x) => [x.key, x])), [cart]);

  const cartSummary = useMemo(() => {
    const totalQty = cart.reduce((a, x) => a + x.quantity, 0);
    return { count: cart.length, totalQty };
  }, [cart]);

  const exportCart = useCallback(async () => {
    if (cart.length === 0) return;
    setExporting(true);
    try {
      const res = await fetch("/api/market/cart/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: cart }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        centerToast({ kind: "err", message: j.error ?? "导出失败" });
        return;
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      a.href = url;
      a.download = `黑市备货单-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
      centerToast({ kind: "ok", message: "备货单已导出" });
    } catch {
      centerToast({ kind: "err", message: "网络异常，导出失败" });
    } finally {
      setExporting(false);
    }
  }, [cart]);

  // 展示行：非装备/无法制造/未匹配始终可见（灰显），ok 行按阈值过滤（口径跟随排序维度：利润额或利润率）；
  // 保留原数组下标避免排序后 patch 错位
  const visibleItems = useMemo(() => {
    const list = items.map((item, srcIndex) => ({ item, srcIndex }));
    list.sort((a, b) => {
      const val = (x: MarketAnalysisItem) =>
        sortKey === "rate" ? (x.profitRate ?? -Infinity) : sortKey === "profit" ? (x.profit ?? -Infinity) : sortKey === "price" ? x.unitPrice : (x.cost ?? -Infinity);
      return val(b.item) - val(a.item);
    });
    if (minRate == null) return list;
    return list.filter((x) => {
      if (x.item.status !== "ok") return true;
      if (thresholdByProfit) return x.item.profit != null && x.item.profit >= minRate;
      return x.item.profitRate != null && x.item.profitRate >= minRate;
    });
  }, [items, sortKey, minRate, thresholdByProfit]);

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!access?.allowed) return;
      const arr = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (arr.length === 0) return;
      const oversize = arr.filter((f) => f.size > 16 * 1024 * 1024);
      if (oversize.length > 0) {
        centerToast({ kind: "warn", message: `有 ${oversize.length} 张截图超过 16MB，请压缩后再上传` });
        return;
      }
      const room = MAX_IMAGES - thumbs.length;
      if (room <= 0) {
        centerToast({ kind: "warn", message: `一次最多上传 ${MAX_IMAGES} 张截图` });
        return;
      }
      const picked = arr.slice(0, room);
      setAnalyzing(true);
      setErr(null);
      try {
        const dataUris = await Promise.all(picked.map(readFileAsDataURL));
        const known = new Set(thumbs.map(t => t.dataUri));
        const unique = dataUris.filter(uri => {
          if (known.has(uri)) return false;
          known.add(uri);
          return true;
        });
        if (!unique.length) { setErr("截图已在清单内，未重复计数"); return; }
        const batch: MarketStoredImage[] = unique.map((dataUri, i) => ({ id: genImageId(i), dataUri }));
        const res = await recognitionFetch("/api/market/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ images: unique }),
        });
        const json = await res.json();
        if (!res.ok) {
          setErr(json.error ?? "识别失败");
        } else {
          const notes: string[] = Array.isArray(json.data?.review) ? json.data.review : [];
          if (unique.length !== dataUris.length) notes.push("已跳过重复截图");
          if (notes.length) setErr(notes.slice(0, 5).join("。") + (notes.length > 5 ? "（共 " + notes.length + " 条提示）" : ""));
          // 服务端返回的行带 srcIdxs/qtyBySrc（本批截图下标）→ 映射为本批截图 id
          const incoming = ((json.data?.items ?? []) as MarketAnalysisItem[]).map((it) => ({
            ...it,
            srcImageIds: (it.srcIdxs ?? []).map((i) => batch[i]?.id).filter((x): x is string => Boolean(x)),
            qtyByImage: Object.fromEntries(
              Object.entries(it.qtyBySrc ?? {})
                .map(([k, v]) => [batch[Number(k)]?.id, v] as const)
                .filter(([k]) => Boolean(k))
            ),
          }));
          // 追加合并到现有结果（同名称+同档位+同单价 由服务端去重，前端再按键合并一次；来源截图集合与各图数量一并累加）
          setItems((prev) => {
            const map = new Map<string, MarketAnalysisItem>();
            for (const it of [...prev, ...incoming]) {
              const key = JSON.stringify([it.name, it.baseLevel, it.enchant, it.unitPrice, it.isEquipment]);
              const old = map.get(key);
              if (old) {
                const qty: Record<string, number> = { ...(old.qtyByImage ?? {}) };
                for (const [k, v] of Object.entries(it.qtyByImage ?? {})) qty[k] = (qty[k] ?? 0) + v;
                old.quantity += it.quantity;
                old.srcImageIds = [...new Set([...(old.srcImageIds ?? []), ...(it.srcImageIds ?? [])])];
                old.qtyByImage = Object.keys(qty).length > 0 ? qty : undefined;
              } else {
                map.set(key, { ...it });
              }
            }
            return [...map.values()];
          });
          if (json.data?.summary) setSummary(json.data.summary as MarketSummary);
          setThumbs((prev) => [...prev, ...batch].slice(0, MAX_IMAGES));
          centerToast({ kind: "ok", message: `识别完成，共 ${json.data?.summary?.ok ?? 0} 项可计算` });
        }
      } catch {
        setErr("识别请求失败，请重试");
      } finally {
        setAnalyzing(false);
      }
    },
    [access?.allowed, thumbs],
  );

  const recalc = useCallback(async () => {
    if (items.length === 0) return;
    setAnalyzing(true);
    setErr(null);
    try {
      const res = await fetch("/api/market/recalc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((it) => ({
            name: it.name,
            rawName: it.rawName,
            baseLevel: it.baseLevel,
            enchant: it.enchant,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            isEquipment: it.isEquipment,
            equipmentId: it.equipmentId ?? undefined,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) setErr(json.error ?? "重算失败");
      else {
        // 重算结果按请求顺序回填来源截图字段（recalc 不改 name/level/price 绑定，逐行 zip 保留删图联动）
        setItems(
          ((json.data?.items ?? []) as MarketAnalysisItem[]).map((it, i) => ({
            ...it,
            srcImageIds: items[i]?.srcImageIds,
            qtyByImage: items[i]?.qtyByImage,
          })),
        );
        setSummary(json.data?.summary ?? null);
        centerToast({ kind: "ok", message: "已按修正内容重算" });
      }
    } catch {
      setErr("重算请求失败，请重试");
    } finally {
      setAnalyzing(false);
    }
  }, [items]);

  const patchItem = useCallback((index: number, patch: Partial<MarketAnalysisItem>) => {
    // 手动改数量/装备/单价后，删图联动数量将不再精确——解除数量与截图的精确绑定（仅保留来源记录用于删行）
    const detachQty = patch.quantity !== undefined;
    setItems((prev) =>
      prev.map((it, i) => (i === index ? { ...it, ...patch, ...(detachQty ? { qtyByImage: undefined } : {}) } : it)),
    );
  }, []);

  const onPaste = useCallback(
    (e: React.ClipboardEvent) => {
      if (!access?.allowed) return;
      const now = Date.now();
      if (now - pastedAtRef.current < 800) return;
      pastedAtRef.current = now;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (files.length > 0) {
        e.preventDefault();
        void handleFiles(files);
      }
    },
    [access?.allowed, handleFiles],
  );

  if(!access?.allowed)return <section className="card p-6 text-center text-[14px]">{accessLoading?"正在确认权限…":"请联系游戏网站管理员开通"}</section>

  /* ───────────── 已授权：识别 + 结果 ───────────── */
  return (
    <section className="space-y-4">
      {/* 授权状态条 */}
      {access && (
        <div className="card flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12px]">
          <span className="inline-flex items-center gap-1.5 text-ink-3">
            <Crown className="h-3.5 w-3.5 text-warning" />
            {access.freeAccess ? access.reasonText : (
              <>付费开通生效中，到期：<b className="text-foreground">{access.expiresAt ? new Date(access.expiresAt).toLocaleString("zh-CN") : "—"}</b></>
            )}
          </span>
          <span className="text-ink-3">
            口径：档位 = 等级.附魔（如 6 级+附魔2 → T6.2）；利润率 = (军需单价−{items[0]?.priceBasis === "member" ? "装备价格" : "成本"}) ÷ {items[0]?.priceBasis === "member" ? "装备价格" : "成本"}
          </span>
        </div>
      )}

      {/* 截图识别区：单击选中 / 双击选择文件，选中后 Ctrl+V 粘贴 / 拖拽，最多 10 张 */}
      <div
        role="button"
        tabIndex={0}
        aria-label="上传军需行截图"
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
        onPaste={onPaste}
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
            <ImagePlus className="h-4.5 w-4.5" />
          </span>
          <p className="text-[13px] font-medium">
            {analyzing ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-4 w-4 animate-spin" /> 识别计算中…
              </span>
            ) : (
              "单击选中，双击选择截图"
            )}
          </p>
          <p className="text-[11.5px] text-ink-3">
            选中后可直接 Ctrl+V 粘贴，或拖拽图片到这里；最多 {MAX_IMAGES} 张，上传游戏内标准截图{thumbs.length > 0 ? `（已选 ${thumbs.length}/${MAX_IMAGES}）` : ""}
          </p>
        </div>
        {thumbs.length > 0 && (
          <div className="mt-2 flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {thumbs.map((t, i) => (
              <div key={t.id} className="group relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={t.dataUri} alt={`截图${i + 1}`} className="h-14 w-14 rounded-md border border-line object-cover" />
                <button
                  className="absolute -right-1.5 -top-1.5 hidden h-4 w-4 items-center justify-center rounded-full bg-danger text-white group-hover:flex"
                  onClick={() => removeThumb(t.id)}
                  title="删除此截图（其对应识别行将一并移除/扣减）"
                  aria-label="移除"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {err && <p className="text-[13px] text-danger">{err}</p>}

      {items.length > 0 && (
        <>
          {/* 汇总 + 排序 + 过滤 */}
          <div className="card flex flex-wrap items-center gap-3 px-4 py-3">
            {summary && (
              <span className="text-[13px] text-ink-3">
                共 {summary.total} 行 · 可计算 <b className="text-foreground">{summary.ok}</b>
                {summary.unmatched > 0 && <> · 未匹配 {summary.unmatched}</>}
                {summary.cannotMake > 0 && <> · 无法制造 {summary.cannotMake}</>}
                {summary.notEquipment > 0 && <> · 非装备 {summary.notEquipment}</>}
                {summary.weightedRate != null && <> · 按投入加权 <b className={rateColor(summary.weightedRate)}>{fmtRate(summary.weightedRate)}</b></>}
              {summary.notReady > 0 && <> · 待询价 {summary.notReady}</>}
              {summary.bestRate != null && (
                  <>
                    {" "}· 平均利润率 <b className={rateColor(summary.avgRate)}>{fmtRate(summary.avgRate)}</b> · 最高{" "}
                    <b className={rateColor(summary.bestRate)}>{fmtRate(summary.bestRate)}</b>
                  </>
                )}
              </span>
            )}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <label className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] text-ink-3">
                排序
                <select className="input h-8 w-auto py-0 text-[12px]" value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
                  <option value="rate">利润率</option>
                  <option value="profit">利润额</option>
                  <option value="price">单价</option>
                  <option value="cost">成本</option>
                </select>
              </label>
              <label className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] text-ink-3">
                {thresholdByProfit ? "仅显示利润额 ≥" : "仅显示利润率 ≥"}
                <input
                  className="input h-8 w-16 py-0 text-[12px]"
                  inputMode="decimal"
                  placeholder={thresholdByProfit ? "10w" : "%"}
                  value={minRateText}
                  onChange={(e) => setMinRateText(e.target.value)}
                />
              </label>
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] text-ink-3">
                {thresholdByProfit ? "一键加入利润额 ≥" : "一键加入 ≥"}
                <input
                  className="input h-8 w-16 py-0 text-[12px]"
                  inputMode="decimal"
                  placeholder={thresholdByProfit ? "10w" : "%"}
                  value={bulkRateText}
                  onChange={(e) => setBulkRateText(e.target.value)}
                />
              </span>
              <button
                className="btn-secondary inline-flex shrink-0 items-center gap-1 whitespace-nowrap"
                onClick={bulkAddToCart}
                title={thresholdByProfit ? "把所有利润额达到阈值的可计算装备加入备货单（支持 10w 写法）" : "把所有利润率达到阈值的可计算装备加入备货单"}
              >
                <PackagePlus className="h-3.5 w-3.5" />
                加入备货
              </button>
              {cart.length > 0 && (
                <button
                  className="btn-secondary inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap px-3 text-[12px]"
                  onClick={() => cartRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  title="跳转到下方备货单"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  备货单
                </button>
              )}
              <button className="btn-secondary inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap px-3 text-[12px]" disabled={analyzing} onClick={() => void recalc()} title="手动修正档位/装备/单价后重算">
                {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                重算
              </button>
              <button
                className="btn-secondary inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap px-3 text-[12px] text-danger hover:bg-danger/10"
                disabled={analyzing}
                onClick={() => void clearResults()}
                title="清空全部截图与计算结果（备货单保留）"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空
              </button>
            </div>
          </div>
        </>
      )}

      {items.length > 0 && (
        <>
        {/* 结果表 */}
        <div className="card overflow-x-auto p-0">
            <table className="w-full min-w-[1000px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line-soft text-[12px] text-ink-3">
                  <th className="px-3 py-2 font-medium">物品</th>
                  <th className="px-2 py-2 font-medium">档位</th>
                  <th className="px-2 py-2 font-medium">匹配装备</th>
                  <th className="px-2 py-2 text-right font-medium">数量</th>
                  <th className="px-2 py-2 text-right font-medium">军需单价</th>
                  <th className="px-2 py-2 text-right font-medium">{items[0]?.priceBasis === "member" ? "装备价格" : "制造成本"}</th>
                  <th className="px-2 py-2 text-right font-medium">利润额</th>
                  <th className="px-2 py-2 text-right font-medium">利润率</th>
                  <th className="px-3 py-2 font-medium">状态</th>
                  <th className="px-3 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map(({ item: it, srcIndex }) => {
                  const meta = STATUS_META[it.status];
                  const cartEntry = it.status === "ok" && it.level != null ? cartIndex.get(cartItemKey(it.name, it.level)) : undefined;
                  const exactInCart = cartEntry != null && cartEntry.prices.includes(Math.max(0, Math.round(it.unitPrice || 0)));
                  return (
                    <tr key={`${it.name}-${it.baseLevel}-${it.enchant}-${it.unitPrice}-${srcIndex}`} className={`border-b border-line-soft/60 last:border-0 ${it.status !== "ok" ? "opacity-60" : ""}`}>
                      <td className="px-3 py-2">
                        <div className="font-medium">{it.name}</div>
                        {it.rawName && it.rawName !== it.name && <div className="text-[11px] text-ink-3">{it.rawName}</div>}
                      </td>
                      <td className="px-2 py-2">
                        {it.status === "notEquipment" ? (
                          <span>—</span>
                        ) : (
                          <select
                            className="input h-8 w-auto py-0 text-[12px]"
                            value={it.level ?? ""}
                            onChange={(e) => {
                              const lv = e.target.value;
                              const major = Number(lv.slice(1, lv.indexOf(".")));
                              const minor = Number(lv.slice(lv.indexOf(".") + 1));
                              patchItem(srcIndex, { level: lv, baseLevel: major, enchant: minor });
                            }}
                          >
                            {!it.level && <option value="">T{it.baseLevel}.{it.enchant}（超范围）</option>}
                            {EQUIPMENT_LEVELS.map((lv) => (
                              <option key={lv} value={lv}>
                                {lv}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        {it.status === "ok" ? (
                          <span className="inline-flex items-center gap-1">
                            {it.equipmentName}
                            {it.matchConfidence === "low" && <span className="text-[11px] text-warning" title="模糊匹配置信度较低，建议核对">低置信</span>}
                          </span>
                        ) : it.status === "unmatched" ? (
                          <select
                            className="input h-8 w-auto max-w-40 py-0 text-[12px]"
                            value=""
                            onChange={(e) => {
                              const id = Number(e.target.value);
                              const eq = equipment.find((x) => x.id === id);
                              if (eq) patchItem(srcIndex, { equipmentId: id, equipmentName: eq.display_name });
                            }}
                          >
                            <option value="">手动选择装备…</option>
                            {equipment.map((eq) => (
                              <option key={eq.id} value={eq.id}>
                                {eq.display_name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-[12px] text-ink-3">{it.cannotReason ?? "—"}</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{it.quantity || 1}</td>
                      <td className="px-2 py-2 text-right">
                        <input
                          className="input h-8 w-24 py-0 text-right text-[12px] tabular-nums"
                          inputMode="numeric"
                          value={it.unitPrice}
                          onChange={(e) => patchItem(srcIndex, { unitPrice: Math.max(0, Math.round(Number(e.target.value.replace(/[^\d]/g, "")) || 0)) })}
                        />
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtCoins(it.cost)}</td>
                      <td className={`px-2 py-2 text-right tabular-nums ${it.profit != null ? (it.profit >= 0 ? "text-success" : "text-danger") : ""}`}>
                        {fmtCoins(it.profit)}
                      </td>
                      <td className={`px-2 py-2 text-right font-semibold tabular-nums ${rateColor(it.profitRate)}`}>{fmtRate(it.profitRate)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col gap-1">
                          {!it.notReady && <span className={`inline-flex w-fit rounded-full px-2 py-0.5 text-[11px] ${meta.cls}`}>{meta.label}</span>}
                          {it.notReady && (
                            <span className="inline-flex w-fit items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] text-warning" title={it.warnings?.join("；")}>
                              <TriangleAlert className="h-3 w-3" /> 材料或神器待询价
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {it.status === "ok" && !it.notReady && it.level != null ? (
                          exactInCart ? (
                            <span className="text-[12px] text-ink-3" title="该物品同档位同军需单价的行已在备货单">已在备货单</span>
                          ) : (
                            <button
                              className="btn-secondary h-7 px-2 text-[12px]"
                              title={cartEntry ? `同装备已有 ${cartEntry.quantity} 件在备货单，加入将合并数量并记录新军需单价` : "把这一行加入备货单（同物品同档位合并为一行，数量累计）"}
                              onClick={() => {
                                addToCart(it);
                                centerToast({ kind: "ok", message: `「${it.name}」${it.level} 已加入备货单` });
                              }}
                            >
                              <PackagePlus className="h-3.5 w-3.5" />
                              加入
                            </button>
                          )
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[12px] text-ink-3">
            提示：档位与装备可下拉修正，单价可直接编辑，改完点「重算」刷新利润率；「无法制造」的行不计入统计。
          </p>
        </>
      )}

      {/* 备货单：加入后本地持久化，与识别结果独立 */}
      <div ref={cartRef} className="scroll-mt-16">
        <div className="card h-full p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold">备货单</h3>
          {cart.length > 0 ? (
            <span className="text-[12px] text-ink-3">
              {cartSummary.count} 项 · 共 <b className="text-foreground">{cartSummary.totalQty}</b> 件
            </span>
          ) : (
            <span className="text-[12px] text-ink-3">在计算结果中选择要备货的装备（同物品同档位合并为一行、数量累计，不同军需单价分笔记录在行内），清单保存在本机</span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button className="btn-primary h-8 px-3 text-[12px]" disabled={cart.length === 0 || exporting} onClick={() => void exportCart()}>
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              导出 Excel
            </button>
            <button
              className="btn-secondary h-8 px-3 text-[12px]"
              disabled={cart.length === 0}
              onClick={async () => {
                const ok = await confirmDialog({ title: "清空备货单", description: `确定清空备货单中的 ${cart.length} 项物品？`, actionText: "清空", danger: true });
                if (ok) setCart([]);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空
            </button>
          </div>
        </div>

        {cart.length === 0 ? (
          <div className="rounded-md border border-dashed border-line py-6 text-center text-[13px] text-ink-3">备货单为空</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line-soft text-[12px] text-ink-3">
                  <th className="px-3 py-2 font-medium">物品</th>
                  <th className="px-2 py-2 font-medium">档位</th>
                  <th className="px-2 py-2 font-medium">匹配装备</th>
                  <th className="px-2 py-2 text-right font-medium">筹备数量</th>
                  <th className="px-3 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {cart.map((c) => {
                  const prices = c.prices && c.prices.length > 0 ? c.prices : [c.unitPrice];
                  return (
                    <tr key={c.key} className="border-b border-line-soft/60 last:border-0">
                      <td className="px-3 py-2">
                        <div className="font-medium">{c.name}</div>
                        <div className="text-[11px] text-ink-3">
                          {c.rawName && c.rawName !== c.name ? `${c.rawName} · ` : ""}军需 {prices.map((p) => fmtCoins(p)).join(" / ")}
                          {prices.length > 1 ? `（${prices.length} 笔）` : ""}
                        </div>
                      </td>
                      <td className="px-2 py-2 tabular-nums">{c.level}</td>
                      <td className="px-2 py-2 text-[12px]">{c.equipmentName ?? "—"}</td>
                      <td className="px-2 py-2 text-right">
                        <input
                          className="input h-8 w-20 py-0 text-right text-[12px] tabular-nums"
                          inputMode="numeric"
                          value={c.quantity}
                          onChange={(e) => patchCartItem(c.key, { quantity: Math.max(1, Math.round(Number(e.target.value.replace(/[^\d]/g, "")) || 1)) })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <button
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-3 hover:bg-danger/10 hover:text-danger"
                          title="从备货单移除"
                          onClick={() => setCart((prev) => prev.filter((x) => x.key !== c.key))}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </div>

      {items.length === 0 && !analyzing && (
        <div className="card p-8 text-center text-[13px] text-ink-3">
          上传军需行求购列表截图后，自动识别每行的物品与单价，匹配本店装备并按利润率排序。
        </div>
      )}
    </section>
  );
}
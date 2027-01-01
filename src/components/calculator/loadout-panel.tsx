"use client";
import { standardName } from "@/lib/catalog/lookup";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ThumbsUp,
  ThumbsDown,
  Star,
  Copy,
  ShoppingCart,
  Pencil,
  Trash2,
  Plus,
  Globe,
  Lock,
  X,
  Sword,
  Clock,
  Crown,
  Pin,
  PinOff,
  Calculator,
  Loader2,
  Search,
  AlertTriangle,
  ArrowDownUp,
  GitCompareArrows,
  Package,
  List,
  LayoutGrid,
  Share2,
  HandCoins,
  CheckCircle2,
} from "lucide-react";
import type { Equipment, EquipmentLevel } from "@/lib/calc/types";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";
import type { QuoteLine } from "@/lib/calc/cart";
import { fetchQuotes } from "@/lib/quote-client";
import { pLevelCandidates } from "@/lib/parse/fuzzy-match";
import type { SessionUser } from "@/lib/session-client";
import { EquipmentGrid } from "./equipment-grid";
import { LoadoutEditor, type LoadoutDraft } from "./loadout-editor";
import { SlotEditorModal } from "./slot-editor-modal";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import {
  LOADOUT_SLOTS,
  LOADOUT_TAGS,
  slotMatchesEquipment,
  isPurchasableSlot,
  isGoodsSlotKey,
  type BackpackItem,
  type LoadoutSlotKey,
  type LoadoutSlots,
  type LoadoutSlotRef,
  type LoadoutTag,
  type LoadoutGoodsLite,
} from "@/lib/loadout-shared";

interface LoadoutView {
  id: number;
  memberId: number;
  memberName: string;
  name: string;
  tag: string;
  tags?: string[];
  description: string;
  isPublic: boolean;
  slots: LoadoutSlots;
  backpack: BackpackItem[];
  likes: number;
  dislikes: number;
  favorites: number;
  liked: boolean;
  disliked: boolean;
  favorited: boolean;
  /** 累计被打赏银币（其他用户打赏合计） */
  tipsTotal?: number;
  adminPinned: boolean;
  polishCount?: number;
  maskedWords?: string[];
  /** 曾被管理员下架（修改后无违禁词才可重新共享） */
  adminUnshared?: boolean;
  usedAt: string | null;
  createdAt: string;
  /** 最近一次修改时间（内容被编辑过则 > createdAt） */
  updatedAt: string;
}

type Draft = LoadoutDraft;

type CartRow = { equipmentId: number; level: EquipmentLevel; quantity: number; line: QuoteLine };

interface Precheck {
  loadoutId: number;
  name: string;
  okRows: CartRow[];
  skipped: QuoteLine[];
}

interface Props {
  equipment: Equipment[];
  session: SessionUser | null;
  onRequireAuth: (mode: "login" | "register") => void;
  onToast: (msg: string) => void;
  onAddRows: (rows: { equipmentId: number; level: EquipmentLevel; quantity: number; line: QuoteLine }[]) => void;
  /** 分享链接参数（/?tab=loadout&share=<id>）：未登录亦可查看，定位并高亮该方案 */
  shareId?: string;
}

const DEFAULT_LEVEL = "T6.1";
/** 套改 P 级选项：不含 P10（P10=T6.4 成本异常，自动配最低价时不参与，用户明确指定 T6.4 仍可用具体档位） */
const P_LEVEL_OPTIONS = [5, 6, 7, 8, 9];
const money = (n: number): string => Math.round(n).toLocaleString("zh-CN");

function emptyDraft(): Draft {
  return { name: "", tags: ["其他"], description: "", isPublic: false, slots: {}, backpack: [], polishUsed: 0 };
}

function slotLabel(key: string): string {
  return LOADOUT_SLOTS.find((s) => s.key === key)?.label ?? key;
}

export function LoadoutPanel({ equipment, session, onRequireAuth, onToast, onAddRows, shareId }: Props) {
  const loggedIn = !!session;
  // 精选置顶为独立授权项：超管恒可，其余管理员需被授予 loadoutPin
  const adminPerms = session?.adminPermissions ?? [];
  const canPin = !!session && (session.isSuperAdmin === true || adminPerms.includes("loadoutPin") || adminPerms.includes("*"));
  // B4 未登录浏览：配装方案默认展示「共享配装方案」广场（登录与否一致），「个人配装方案」需登录
  const [page, setPage] = useState<"mine" | "shared">("shared");
  const [mine, setMine] = useState<LoadoutView[]>([]);
  const [favorites, setFavorites] = useState<LoadoutView[]>([]);
  const [shared, setShared] = useState<LoadoutView[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [editingSlot, setEditingSlot] = useState<LoadoutSlotKey | null>(null);
  const [slotPick, setSlotPick] = useState<string>(""); // 装备 id、物品库 id（g 前缀）或 label 文本
  const [slotLevel, setSlotLevel] = useState<string>(DEFAULT_LEVEL);
  /** 物品库候选（坐骑/食物/药水/充能药油）：槽位弹窗打开时加载 */
  const [goodsCandidates, setGoodsCandidates] = useState<LoadoutGoodsLite[]>([]);
  const goodsCandidatesLoadedRef = useRef(false);
  /** 物品库条目（按 goodsId 索引）：方案网格渲染槽位图标用 */
  const [goodsById, setGoodsById] = useState<Map<number, LoadoutGoodsLite>>(new Map());
  const [busyId, setBusyId] = useState<number | null>(null);
  const [pinBusyId, setPinBusyId] = useState<number | null>(null);
  const [polishBusy, setPolishBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  // 转发分享：通过链接打开时高亮目标方案数秒
  const [highlightId, setHighlightId] = useState<number | null>(null);
  // 方案详情弹窗：bar 记录打开入口（共享/收藏/个人），底部交互栏随入口变化
  const [detailLoadout, setDetailLoadout] = useState<LoadoutView | null>(null);
  const [detailBar, setDetailBar] = useState<"owner" | "fav" | "reaction">("reaction");

  function openLoadoutDetail(l: LoadoutView, bar: "owner" | "fav" | "reaction" = "reaction") {
    setDetailBar(bar);
    setDetailLoadout(l);
  }

  // ---- A3 广场搜索 / 筛选 / 排序 ----
  const [q, setQ] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [sortKey, setSortKey] = useState<"top" | "new" | "likes" | "favorites">("top");

  // ---- A1 方案报价快照 + 档位套改 ----
  const [quotes, setQuotes] = useState<Record<number, { total: number; ok: number; skipped: number }>>({});
  const [quoteBusyId, setQuoteBusyId] = useState<number | null>(null);
  const [retargetPick, setRetargetPick] = useState("");
  const [retargetBusy, setRetargetBusy] = useState(false);

  // ---- A2 加购预检弹卡 ----
  const [precheck, setPrecheck] = useState<Precheck | null>(null);
  // B1 对比模式：最多同时勾选 2 个方案
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  // 内容协议 + 展示视图（卡片/列表）
  const [agreed, setAgreed] = useState(false);
  const [viewMode, setViewMode] = useState<"card" | "list">("card");
  // 视图/排序偏好记忆：刷新/返回后保持上次的展示方式
  useEffect(() => {
    try {
      const v = localStorage.getItem("guild_loadout_view");
      if (v === "card" || v === "list") setViewMode(v);
      const s = localStorage.getItem("guild_loadout_sort");
      if (s === "top" || s === "new" || s === "likes" || s === "favorites") setSortKey(s);
    } catch {
      // 存储不可用时忽略
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("guild_loadout_view", viewMode);
      localStorage.setItem("guild_loadout_sort", sortKey);
    } catch {
      // 存储不可用时忽略
    }
  }, [viewMode, sortKey]);
  // 个人方案页搜索 / 筛选（与广场的 q/tagFilter 独立，避免互相干扰）
  const [mineQ, setMineQ] = useState("");
  const [mineTag, setMineTag] = useState("");

  // ---- 打赏：储值银币打赏他人公开方案，金额全额入作者余额（平台不抽成） ----
  const TIP_PRESETS = [520, 666, 888, 1314, 66666, 88888];
  const [tipTarget, setTipTarget] = useState<LoadoutView | null>(null);
  const [tipAmount, setTipAmount] = useState("");
  const [tipMsg, setTipMsg] = useState("");
  const [tipBusy, setTipBusy] = useState(false);
  const [tipOk, setTipOk] = useState<{ amount: number; toName: string; message: string } | null>(null);

  function openTip(l: LoadoutView) {
    if (!requireLogin()) return;
    if (session && l.memberId === session.id) {
      onToast("不能打赏自己发布的方案");
      return;
    }
    setTipAmount("");
    setTipMsg("");
    setTipOk(null);
    setTipTarget(l);
  }

  async function submitTip() {
    if (!tipTarget || tipBusy) return;
    const amt = Math.round(Number(tipAmount));
    if (!Number.isFinite(amt) || amt < 100) {
      onToast("打赏金额最低 100 银币");
      return;
    }
    setTipBusy(true);
    try {
      const res = await fetch(`/api/loadouts/${tipTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tip", amount: amt, message: tipMsg.trim() || undefined }),
      });
      const json = (await res.json()) as { data?: { tipsTotal: number; amount: number }; error?: string };
      if (!res.ok || !json.data) {
        onToast(json.error ?? "打赏失败，请稍后重试");
        return;
      }
      const total = json.data.tipsTotal;
      const apply = (list: LoadoutView[]) => list.map((x) => (x.id === tipTarget.id ? { ...x, tipsTotal: total } : x));
      setShared(apply);
      setFavorites(apply);
      setTipOk({ amount: amt, toName: tipTarget.memberName, message: tipMsg.trim() });
      setTipTarget(null);
    } catch {
      onToast("打赏失败，请稍后重试");
    } finally {
      setTipBusy(false);
    }
  }
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [pendingPublic, setPendingPublic] = useState(false);
  const [agreementChecked, setAgreementChecked] = useState(false);
  // 协议版本化：弹窗展示服务端当前生效版本（电子签章后不可改/不可撤）
  const [agreementDoc, setAgreementDoc] = useState<{ title: string; version: number; content: string } | null>(null);

  // 打开协议弹窗时拉取当前生效版本
  useEffect(() => {
    if (!agreementOpen || agreementDoc) return;
    void (async () => {
      try {
        const res = await fetch("/api/agreements?kind=loadout_share");
        const json = (await res.json()) as { data?: { title: string; version: number; content: string } };
        if (json.data) setAgreementDoc(json.data);
      } catch {
        // 拉取失败保留 null，弹窗提示稍后重试
      }
    })();
  }, [agreementOpen, agreementDoc]);

  const loadMine = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/loadouts?scope=mine", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { mine?: LoadoutView[]; favorites?: LoadoutView[]; agreed?: boolean } };
      setMine(json.data?.mine ?? []);
      setFavorites(json.data?.favorites ?? []);
      setAgreed(Boolean(json.data?.agreed));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadShared = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/loadouts?scope=shared", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { shared?: LoadoutView[] } };
      setShared(json.data?.shared ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (page === "mine") {
      if (!loggedIn) return;
      void loadMine();
    } else {
      // 广场未登录也可浏览
      void loadShared();
    }
  }, [page, loggedIn, loadMine, loadShared]);

  // ---- 物品库图标：方案列表变化后按引用的 goodsId 精确拉取（补齐缺失项） ----
  useEffect(() => {
    const ids = new Set<number>();
    for (const l of [...shared, ...favorites, ...mine]) {
      for (const ref of Object.values(l.slots ?? {})) {
        if (ref?.goodsId) ids.add(ref.goodsId);
      }
    }
    const missing = [...ids].filter((id) => !goodsById.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/goods?ids=${missing.join(",")}`);
        if (!res.ok) return;
        const data = (await res.json()) as { data?: LoadoutGoodsLite[] };
        if (cancelled || !data.data?.length) return;
        setGoodsById((prev) => {
          const next = new Map(prev);
          for (const g of data.data ?? []) next.set(g.id, g);
          return next;
        });
      } catch {
        /* 渲染降级：图标缺失仅影响观感 */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared, favorites, mine]);

  // ---- 转发分享链接：定位并高亮目标方案 ----
  useEffect(() => {
    const id = Number(shareId);
    if (!shareId || !Number.isFinite(id) || id <= 0) return;
    setPage("shared");
    if (shared.some((l) => l.id === id)) {
      setHighlightId(id);
      // 等 DOM 渲染完成后滚动定位
      const t = window.setTimeout(() => {
        document.getElementById(`loadout-card-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 120);
      const clear = window.setTimeout(() => setHighlightId(null), 6000);
      return () => {
        window.clearTimeout(t);
        window.clearTimeout(clear);
      };
    }
  }, [shareId, shared]);

  function shareLink(l: LoadoutView): void {
    const url = `${window.location.origin}/l/${l.id}`;
    const done = () => onToast("分享链接已复制，打开即为该方案的独立页面，无需登录即可查看");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(done, () => {
        // 剪贴板不可用（非 https / 权限）时降级提示链接本身
        onToast(`复制失败，请手动复制：${url}`);
      });
    } else {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        done();
      } catch {
        onToast(`复制失败，请手动复制：${url}`);
      } finally {
        document.body.removeChild(ta);
      }
    }
  }

  function requireLogin(): boolean {
    if (!loggedIn) {
      onRequireAuth("login");
      onToast("请先登录后使用配装方案");
      return false;
    }
    return true;
  }

  // ---- 方案保存 / 删除 ----
  async function saveDraft(agree = false) {
    if (!draft) return;
    if (!draft.name.trim()) {
      onToast("请填写方案名称");
      return;
    }
    if (draft.name.trim().length > 20) {
      onToast("方案名称最长 20 个字符");
      return;
    }
    if (draft.description.length > 600) {
      onToast("配装思路简介最长 600 个字");
      return;
    }
    setSaving(true);
    try {
      const isNew = draft.id == null;
      const payload = {
        name: draft.name,
        tags: draft.tags,
        tag: draft.tags[0] ?? "其他",
        description: draft.description,
        isPublic: draft.isPublic,
        slots: draft.slots,
        backpack: draft.backpack,
        agree,
      };
      const res = await fetch(isNew ? "/api/loadouts" : `/api/loadouts/${draft.id}`, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isNew ? payload : { action: "update", ...payload }),
      });
      const json = (await res.json()) as {
        error?: string;
        needAgreement?: boolean;
        masked?: boolean;
        maskedCount?: number;
        maskedHits?: number;
        maskedWords?: string[];
      };
      if (!res.ok) {
        if (res.status === 403 && json.needAgreement) {
          // 首次公开共享：弹出上传须知，同意后带 agree=true 重新提交
          setPendingPublic(true);
          setAgreementOpen(true);
          return;
        }
        if (res.status === 422 && json.masked) {
          // 被管理员下架的方案：内容仍有违禁词，不允许重新共享（保留编辑器供继续修改）
          const words = (json.maskedWords ?? []).join("、");
          centerNotify({
            kind: "err",
            title: "无法重新共享",
            message: `${json.error ?? "该方案已被管理员下架，内容仍包含违禁词。"}命中内容：${words || "违禁内容"}。请修改名称与简介后再开启共享。`,
          });
          return;
        }
        onToast(json.error ?? "保存失败");
        return;
      }
      if (json.masked) {
        const words = (json.maskedWords ?? []).join("、");
        // 重要通知：居中弹窗，明确告知被屏蔽的内容是什么
        centerNotify({
          kind: "warn",
          title: "内容中包含违禁词",
          message: `已屏蔽相关词汇处理（${json.maskedCount ?? json.maskedHits ?? 1} 处），相关语句已替换为 * 号后保存。命中内容：${words || "违禁内容"}。可编辑方案修改后再分享。`,
        });
      } else {
        onToast(isNew ? "配装方案已保存" : "配装方案已更新");
      }
      setDraft(null);
      setAgreementOpen(false);
      setPendingPublic(false);
      await loadMine();
      await loadShared();
    } finally {
      setSaving(false);
    }
  }

  // ---- AI 润色简介（每套方案限 3 次，需已保存） ----
  async function polishDraft() {
    if (!draft) return;
    setPolishBusy(true);
    try {
      let desc = "";
      let used = draft.polishUsed + 1;
      if (draft.id == null) {
        // 未保存草稿：走草稿润色接口（不扣方案次数，按人每日限 5 次）
        const items = draft.slots
          ? Object.entries(draft.slots)
              .filter(([, v]) => v?.id && typeof v.id === "number" && v.id > 0)
              .map(([k, v]) => {
                const eq = equipment.find((e) => e.id === v!.id);
                return eq ? `${eq.display_name}${v!.level ? "（" + v!.level + "）" : ""}` : "";
              })
              .filter(Boolean)
          : [];
        const res = await fetch("/api/loadouts/polish-draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: draft.name, description: draft.description, items }),
        });
        const json = (await res.json()) as { data?: { description?: string }; error?: string };
        if (!res.ok || !json.data?.description) {
          onToast(json.error ?? "AI 润色失败，请稍后重试");
          return;
        }
        desc = json.data.description;
        used = draft.polishUsed; // 草稿不扣方案次数
      } else {
        const res = await fetch(`/api/loadouts/${draft.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "polish", description: draft.description }),
        });
        const json = (await res.json()) as { data?: { description?: string; polishCount?: number }; error?: string };
        if (!res.ok || !json.data?.description) {
          onToast(json.error ?? "AI 润色失败，请稍后重试");
          return;
        }
        desc = json.data.description;
        used = json.data.polishCount ?? draft.polishUsed + 1;
      }
      setDraft((cur) => (cur ? { ...cur, description: desc, polishUsed: used } : cur));
      onToast("AI 润色完成，确认无误后点保存生效");
    } finally {
      setPolishBusy(false);
    }
  }

  // ---- AI 审核：检查内容是否合规（共享前必须通过） ----
  async function reviewDraft(): Promise<boolean> {
    if (!draft) return false;
    if (!draft.name.trim()) {
      onToast("请先填写方案名称");
      return false;
    }
    setReviewBusy(true);
    try {
      const items = draft.slots
        ? Object.entries(draft.slots)
            .filter(([, v]) => v?.id && typeof v.id === "number" && v.id > 0)
            .map(([, v]) => {
              const eq = equipment.find((e) => e.id === v!.id);
              return eq ? `${eq.display_name}${v!.level ? "（" + v!.level + "）" : ""}` : "";
            })
            .filter(Boolean)
        : [];
      const res = await fetch("/api/loadouts/review-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: draft.name, description: draft.description, items, tags: draft.tags }),
      });
      const json = (await res.json()) as {
        data?: { passed: boolean; level: string; summary: string; issues: string[]; advice: string };
        error?: string;
      };
      if (!res.ok || !json.data) {
        onToast(json.error ?? "AI 审核失败，请稍后重试");
        return false;
      }
      const { passed, summary, issues, advice } = json.data;
      if (passed) {
        setDraft((cur) => (cur ? { ...cur, reviewPassed: true } : cur));
        centerNotify({ kind: "ok", title: "AI 审核通过", message: "内容合规，可以开启共享。" });
        return true;
      } else {
        setDraft((cur) => (cur ? { ...cur, reviewPassed: false } : cur));
        const issueList = issues.length > 0 ? issues.map((i) => `• ${i}`).join("\n") : "";
        centerNotify({
          kind: "err",
          title: "AI 审核未通过",
          message: `${summary}\n\n${issueList}\n\n${advice}`.trim(),
        });
        return false;
      }
    } finally {
      setReviewBusy(false);
    }
  }

  /** 勾选共享但未审核 → 弹窗引导 */
  function handleReviewGuide() {
    confirmDialog({
      title: "共享前需 AI 审核",
      description: "为保障社区内容安全，共享到方案广场前需先通过 AI 审核。是否立即审核？",
      actionText: "立即审核",
    }).then((ok) => {
      if (ok) void reviewDraft();
    });
  }

  async function removeLoadout(id: number) {
    const ok = await confirmDialog({ title: "删除配装方案", description: "确认删除该配装方案？删除后不可恢复。", actionText: "删除", danger: true });
    if (!ok) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/loadouts/${id}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(json.error ?? "删除失败");
        return;
      }
      onToast("方案已删除");
      await loadMine();
    } finally {
      setBusyId(null);
    }
  }

  // ---- 互动：赞 / 踩 / 藏 ----
  async function react(l: LoadoutView, kind: "like" | "dislike" | "favorite") {
    if (!requireLogin()) return;
    const active = kind === "like" ? !l.liked : kind === "dislike" ? !l.disliked : !l.favorited;
    setBusyId(l.id);
    try {
      const res = await fetch(`/api/loadouts/${l.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "react", kind, active }),
      });
      const json = (await res.json()) as { data?: LoadoutView; error?: string };
      if (!res.ok || !json.data) {
        onToast(json.error ?? "操作失败");
        return;
      }
      const fresh = json.data;
      const apply = (list: LoadoutView[]) => list.map((x) => (x.id === fresh.id ? fresh : x));
      setMine(apply);
      setFavorites(apply);
      setShared(apply);
      if (kind === "favorite") await loadMine();
    } finally {
      setBusyId(null);
    }
  }

  // ---- 管理员精选置顶（需 loadoutPin 授权） ----
  async function pinToggle(l: LoadoutView) {
    if (!canPin) return;
    setPinBusyId(l.id);
    try {
      const res = await fetch(`/api/loadouts/${l.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pin", pinned: !l.adminPinned }),
      });
      const json = (await res.json()) as { data?: LoadoutView; error?: string };
      if (!res.ok || !json.data) {
        onToast(json.error ?? "操作失败");
        return;
      }
      const fresh = json.data;
      const apply = (list: LoadoutView[]) => list.map((x) => (x.id === fresh.id ? fresh : x));
      setShared(apply);
      setMine(apply);
      setFavorites(apply);
      onToast(fresh.adminPinned ? `已将「${fresh.name}」设为精选置顶` : `已取消「${fresh.name}」的精选置顶`);
    } finally {
      setPinBusyId(null);
    }
  }

  // ---- 一键复制（他人方案 → 自己的私有副本） ----
  async function copyLoadout(l: LoadoutView) {
    if (!requireLogin()) return;
    setBusyId(l.id);
    try {
      const res = await fetch(`/api/loadouts/${l.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "copy" }),
      });
      const json = (await res.json()) as { data?: LoadoutView; error?: string };
      if (!res.ok || !json.data) {
        onToast(json.error ?? "复制失败");
        return;
      }
      setPage("mine");
      await loadMine();
      onToast("已复制为我的配装方案（副本），可在个人方案中修改");
    } finally {
      setBusyId(null);
    }
  }

  // ---- 可购槽位抽取（加购 / 报价 / 套改共用） ----
  function purchasableEntries(l: { slots: LoadoutSlots }): { key: LoadoutSlotKey; ref: { id: number; level: string } }[] {
    return LOADOUT_SLOTS.map((s) => ({ key: s.key as LoadoutSlotKey, ref: l.slots[s.key] })).filter(
      (e): e is { key: LoadoutSlotKey; ref: { id: number; level: string } } =>
        isPurchasableSlot(e.key) && !!e.ref && typeof e.ref.id === "number" && e.ref.id > 0,
    );
  }

  /** 收集方案中全部可打造行：装备槽（数量 1）+ 背包携带物品（各自数量）。自定义物品（负 id）无装备售价，不进打造申请 */
  function collectCartRows(l: LoadoutView): { equipmentId: number; level: EquipmentLevel; quantity: number }[] {
    const slotRows = purchasableEntries(l).map((e) => ({
      equipmentId: e.ref.id,
      level: e.ref.level as EquipmentLevel,
      quantity: 1,
    }));
    const bagRows = (l.backpack ?? [])
      .filter((it) => !it.custom && it.id > 0)
      .map((it) => ({
        equipmentId: it.id,
        level: it.level as EquipmentLevel,
        quantity: it.quantity,
      }));
    return [...slotRows, ...bagRows];
  }

  // ---- A1 方案报价快照：按当前登录人等级估算全套价 ----
  async function quoteLoadout(l: LoadoutView) {
    const rows = collectCartRows(l);
    if (rows.length === 0) {
      onToast("该方案没有可打造的装备");
      return;
    }
    setQuoteBusyId(l.id);
    try {
      const data = await fetchQuotes(rows);
      const ok = data.lines.filter((line) => !line.notReady && !line.saleBlocked);
      const total = ok.reduce((sum, line) => sum + line.priceTotal, 0);
      setQuotes((prev) => ({
        ...prev,
        [l.id]: { total, ok: ok.length, skipped: data.lines.length - ok.length },
      }));
    } catch {
      onToast("报价失败，请稍后重试");
    } finally {
      setQuoteBusyId(null);
    }
  }

  // ---- A1 档位套改：把全部已填可购槽位改成目标档 / P 级自动选最低价档 ----
  async function applyRetarget() {
    if (!draft || !retargetPick) return;
    const slots = LOADOUT_SLOTS.filter((s) => isPurchasableSlot(s.key as LoadoutSlotKey))
      .map((s) => ({ key: s.key as LoadoutSlotKey, ref: draft.slots[s.key] }))
      .filter((e): e is { key: LoadoutSlotKey; ref: { id: number; level: string } } => !!e.ref && typeof e.ref.id === "number" && e.ref.id > 0);
    if (slots.length === 0) {
      onToast("方案里还没有已选装备的打造槽位");
      return;
    }
    if (retargetPick.startsWith("P")) {
      // P 级：按候选档批量报价，每件装备取价格最低的可售档
      const p = Number(retargetPick.slice(1));
      const candidates = pLevelCandidates(p);
      if (candidates.length === 0) {
        onToast(`P${p} 没有可用的销售档位`);
        return;
      }
      setRetargetBusy(true);
      try {
        const rows = slots.flatMap((e) => candidates.map((lv) => ({ equipmentId: e.ref.id, level: lv, quantity: 1 })));
        const data = await fetchQuotes(rows);
        const buyable = data.lines.filter((line) => !line.notReady && !line.saleBlocked);
        const best = new Map<string, { level: EquipmentLevel; price: number }>();
        for (const line of buyable) {
          const k = `${line.equipment.id}`;
          const cur = best.get(k);
          if (!cur || line.priceTotal < cur.price) best.set(k, { level: line.level, price: line.priceTotal });
        }
        const next: LoadoutSlots = { ...draft.slots };
        let changed = 0;
        for (const e of slots) {
          const hit = best.get(String(e.ref.id));
          if (hit) {
            next[e.key] = { ...e.ref, level: hit.level };
            changed += 1;
          }
        }
        setDraft({ ...draft, slots: next });
        onToast(changed > 0 ? `已按 P${p} 为 ${changed} 件装备自动匹配最低价档位，保存方案后生效` : `P${p} 候选档位均不可售或材料未维护`);
      } catch {
        onToast("P 级自动配档失败，请稍后重试");
      } finally {
        setRetargetBusy(false);
      }
      return;
    }
    // 具体档：直接套改
    const target = retargetPick as EquipmentLevel;
    const next: LoadoutSlots = { ...draft.slots };
    let changed = 0;
    for (const e of slots) {
      if (e.ref.level !== target) {
        next[e.key] = { ...e.ref, level: target };
        changed += 1;
      }
    }
    setDraft({ ...draft, slots: next });
    onToast(changed > 0 ? `已将 ${changed} 件装备套改为 ${target}，保存方案后生效` : "全部装备已是该档位");
  }

  // ---- B1 方案对比：勾选 2 个方案并排对比槽位与总价 ----
  function toggleCompare(l: LoadoutView) {
    setCompareIds((prev) => {
      if (prev.includes(l.id)) return prev.filter((id) => id !== l.id);
      if (prev.length >= 2) {
        onToast("最多同时对比 2 个方案，请先取消一个");
        return prev;
      }
      return [...prev, l.id];
    });
  }

  const allLoadouts = useMemo(() => [...shared, ...mine, ...favorites], [shared, mine, favorites]);
  const comparePair = useMemo(
    () => compareIds.map((id) => allLoadouts.find((l) => l.id === id)).filter((l): l is LoadoutView => !!l),
    [compareIds, allLoadouts],
  );

  async function openCompare() {
    if (comparePair.length < 2) {
      onToast("请先勾选 2 个方案");
      return;
    }
    setCompareOpen(true);
  }

  // ---- A2 一键加入打造申请（带预检弹卡） ----
  async function addLoadoutToCart(l: LoadoutView) {
    if (!requireLogin()) return;
    const rows = collectCartRows(l);
    if (rows.length === 0) {
      onToast("该方案没有可打造的装备");
      return;
    }
    setBusyId(l.id);
    try {
      const data = await fetchQuotes(
        rows.map((r) => ({ equipmentId: r.equipmentId, level: r.level, quantity: r.quantity })),
      );
      const okRows: CartRow[] = data.lines
        .filter((line) => !line.notReady && !line.saleBlocked)
        .map((line) => ({
          equipmentId: line.equipment.id,
          level: line.level,
          quantity: line.quantity,
          line,
        }));
      const skipped = data.lines.filter((line) => line.notReady || line.saleBlocked);
      if (okRows.length === 0) {
        onToast("方案中的装备当前均无法下单（材料未维护或档位不在销售范围）");
        return;
      }
      if (skipped.length > 0) {
        setPrecheck({ loadoutId: l.id, name: l.name, okRows, skipped });
        return;
      }
      await commitAdd(l.id, okRows);
    } catch {
      onToast("加入打造申请失败，请稍后重试");
    } finally {
      setBusyId(null);
    }
  }

  async function commitAdd(loadoutId: number, okRows: CartRow[]) {
    // 刷新共享计时（30 天无人使用自动取消共享）
    void fetch(`/api/loadouts/${loadoutId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "use" }),
    });
    onAddRows(okRows);
    onToast(`配装方案已加入打造申请（${okRows.length} 项），已切换到打造申请`);
    setPrecheck(null);
  }

  // ---- 槽位编辑 ----
  async function ensureGoodsCandidates(): Promise<void> {
    if (goodsCandidatesLoadedRef.current) return;
    goodsCandidatesLoadedRef.current = true;
    try {
      const res = await fetch("/api/goods?cats=" + encodeURIComponent("坐骑,补给品"));
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { data?: LoadoutGoodsLite[] };
      const items = (data.data ?? []).filter((g) => g && g.iconUrl);
      setGoodsCandidates(items);
      setGoodsById((prev) => {
        const next = new Map(prev);
        for (const g of items) next.set(g.id, g);
        return next;
      });
    } catch {
      goodsCandidatesLoadedRef.current = false; // 失败允许下次重试
    }
  }

  function openSlotEditor(key: LoadoutSlotKey) {
    const ref = draft?.slots[key];
    const eqId = ref && typeof ref.id === "number" ? ref.id : 0;
    if (eqId > 0) setSlotPick(String(eqId));
    else if (ref?.goodsId) setSlotPick(`g${ref.goodsId}`);
    else setSlotPick(ref?.label ?? "");
    setSlotLevel(ref?.level ?? DEFAULT_LEVEL);
    setEditingSlot(key);
    if (isGoodsSlotKey(key)) void ensureGoodsCandidates();
  }

  function confirmSlot() {
    if (!draft || !editingSlot) return;
    const goodsMatch = /^g(\d+)$/.exec(slotPick.trim());
    const numeric = Number(slotPick);
    const isEq = slotPick !== "" && Number.isInteger(numeric) && numeric > 0;
    const next: LoadoutSlots = { ...draft.slots };
    if (isEq) {
      next[editingSlot] = { id: numeric, level: slotLevel };
    } else if (goodsMatch) {
      // 选自物品库：goodsId 引用条目（图标/名称由 goodsById 渲染），label 兜底存完整名称
      const gid = Number(goodsMatch[1]);
      const gd = goodsCandidates.find((g) => g.id === gid);
      next[editingSlot] = { id: null, level: "", goodsId: gid, label: (gd?.raw || gd?.name || "").slice(0, 64) };
    } else if (slotPick.trim()) {
      // 暂无库数据的槽位：允许手填物品名，仅展示
      next[editingSlot] = { id: null, level: "", label: slotPick.trim().slice(0, 64) };
    } else {
      delete next[editingSlot];
    }
    setDraft({ ...draft, slots: next });
    setEditingSlot(null);
  }

  function eqById(id: number | null | undefined): Equipment | null {
    if (!id) return null;
    return equipment.find((e) => e.id === id) ?? null;
  }

  /** 槽位引用的展示名：装备 display_name → 物品库完整名称（goodsId）→ 手填 label */
  function slotRefName(ref: LoadoutSlotRef | null | undefined): string {
    if (!ref) return "";
    if (typeof ref.id === "number") return eqById(ref.id)?.display_name ?? ref.label ?? "";
    if (ref.goodsId) return goodsById.get(ref.goodsId)?.raw || ref.label || "";
    return ref.label ?? "";
  }

  /** 解析背包项为展示信息：自定义物品（负 id/手填名）返回手填名称+单价+等级；装备返回库内名称+档位 */
  interface BagDisplay {
    name: string;
    level: string;
    price: number | null;
    custom: boolean;
    /** 选自物品库的条目（负 id + goodsId），卡片清单显示「物品库」徽章 */
    goods?: boolean;
  }
  function resolveBagItem(it: { id: number; level: string; quantity: number; custom?: boolean; name?: string; price?: number; goodsId?: number }): BagDisplay | null {
    if (it.custom || it.id <= 0) {
      if (it.goodsId) {
        return { name: it.name || `物品#${it.goodsId}`, level: it.level || "", price: it.price ?? 0, custom: true, goods: true };
      }
      return { name: it.name || `自定义物品#${-it.id}`, level: it.level || "", price: it.price ?? 0, custom: true };
    }
    const eq = eqById(it.id);
    return eq ? { name: eq.display_name, level: it.level, price: null, custom: false } : null;
  }

  // ---- A3 广场过滤 / 排序（精选置顶恒排最前） ----
  const filteredShared = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const list = shared.filter((l) => {
      const tags = l.tags && l.tags.length ? l.tags : [l.tag];
      if (tagFilter && !tags.includes(tagFilter)) return false;
      if (!kw) return true;
      const slotText = LOADOUT_SLOTS.map((s) => {
        const ref = l.slots[s.key];
        if (!ref) return "";
        return slotRefName(ref);
      }).join(" ");
      return `${l.name} ${l.memberName} ${l.description} ${slotText}`.toLowerCase().includes(kw);
    });
    const rank = (l: LoadoutView): number => (l.adminPinned ? 1 : 0);
    const sorted = [...list].sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(b) - rank(a);
      if (sortKey === "new") return b.createdAt.localeCompare(a.createdAt);
      if (sortKey === "likes") return b.likes - a.likes;
      if (sortKey === "favorites") return b.favorites - a.favorites;
      return b.favorites - a.favorites || b.likes - a.likes;
    });
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared, q, tagFilter, sortKey, equipment]);

  // ---- 渲染片段 ----
  function SlotThumb({ l }: { l: LoadoutView }) {
    const bagItems = (l.backpack ?? [])
      .map((it) => resolveBagItem(it))
      .filter((n): n is BagDisplay => n !== null);
    return (
      <div>
        <div className="mx-auto max-w-[360px]">
          <EquipmentGrid slots={l.slots} equipment={equipment} goodsById={goodsById} size="sm" />
        </div>
        {bagItems.length > 0 ? (
          <div
            className="mt-1.5 flex items-start gap-1 text-[12px] leading-snug text-ink-2"
            title={bagItems.map((b) => `${b.name}${b.level ? " " + b.level : ""}${b.custom && b.price ? ` ¥${b.price}` : ""}`).join("、")}
          >
            <Package className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div className="line-clamp-2">
              <span className="text-ink-3">背包：</span>
              {bagItems.map((b, i) => (
                <span key={i}>
                  {b.name}
                  {b.level ? <span className="text-accent">{b.level}</span> : null}
                  {b.custom && b.price ? <span className="text-warning"> ¥{b.price}</span> : null}
                  {i < bagItems.length - 1 ? <span className="text-ink-3">、</span> : null}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  function slotSummary(l: LoadoutView): string {
    return LOADOUT_SLOTS
      .map((s) => {
        const ref = l.slots[s.key];
        const nm = slotRefName(ref);
        if (!nm) return null;
        return `${s.label}${nm}${ref?.level ? ref.level.replace("T", "") : ""}`;
      })
      .filter((v): v is string => !!v)
      .join(" · ");
  }

  function LoadoutListRow({ l, bar }: { l: LoadoutView; bar: "owner" | "fav" | "reaction" }) {
    return (
      <div
        id={`loadout-card-${l.id}`}
        className={`card p-3 transition-shadow ${highlightId === l.id ? "ring-2 ring-accent ring-offset-2 ring-offset-background" : ""}`}
      >
        <div className="flex items-center gap-3">
          <div
            className="min-w-0 flex-1 cursor-pointer rounded-control transition hover:bg-accent/[0.06]"
            onClick={() => openLoadoutDetail(l, bar)}
            title="点击查看方案详情"
          >
            <div className="flex flex-wrap items-center gap-2">
              {l.adminPinned ? <Crown className="h-4 w-4 shrink-0 text-warning" /> : null}
              <span className="truncate text-[14px] font-semibold">{l.name}</span>
              {(l.tags && l.tags.length ? l.tags : [l.tag]).map((t) => (
                <span key={t} className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[11px] text-accent">{t}</span>
              ))}
              <PinBadge l={l} />
            </div>
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-ink-3">{l.memberName} · {slotSummary(l) || "暂未配置装备"}</p>
          </div>
        </div>
        <div className="mt-2 border-t border-line-soft pt-2">
          {bar === "owner" ? <OwnerBar l={l} compact /> : bar === "fav" ? <FavBar l={l} compact /> : <ReactionBar l={l} compact />}
        </div>
      </div>
    );
  }

  function PriceLine({ l }: { l: LoadoutView }) {
    const q = quotes[l.id];
    return (
      <div className="mb-2.5 mt-2 flex items-center gap-2">
        {q ? (
          <span className="num text-[12.5px] font-semibold text-ink">
            全套约 ¥{money(q.total)}
            <span className="ml-1.5 font-normal text-ink-3">
              （{q.ok} 件可购{q.skipped > 0 ? `，${q.skipped} 件暂不可购` : ""}）
            </span>
          </span>
        ) : null}
        <button
          type="button"
          disabled={quoteBusyId === l.id}
          onClick={() => void quoteLoadout(l)}
          className="ml-auto flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] text-accent transition hover:bg-accent/10 disabled:opacity-60"
        >
          {quoteBusyId === l.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Calculator className="h-3.5 w-3.5" />}
          {q ? "刷新报价" : "查看报价"}
        </button>
      </div>
    );
  }

  function PinBadge({ l }: { l: LoadoutView }) {
    if (!l.adminPinned) return null;
    return (
      <span className="flex items-center gap-1 rounded-pill bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
        <Crown className="h-3 w-3" /> 铁铁精选
      </span>
    );
  }

  function PinButton({ l }: { l: LoadoutView }) {
    if (!canPin) return null;
    return (
      <button
        type="button"
        disabled={pinBusyId === l.id}
        onClick={() => void pinToggle(l)}
        className={`flex h-7 w-7 items-center justify-center rounded-pill transition ${
          l.adminPinned ? "bg-warning/15 text-warning" : "text-ink-3 hover:bg-black/[0.05] hover:text-ink-2"
        }`}
        title={l.adminPinned ? "取消精选置顶" : "设为精选置顶（分享广场置顶展示）"}
      >
        {pinBusyId === l.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : l.adminPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
      </button>
    );
  }

  /** 方案卡底部操作条：第一行=点赞/点踩/收藏 + 加入打造申请（突出）；第二行=对比/打赏/分享（带文字名辅助理解） */
  function ReactionBar({ l, compact }: { l: LoadoutView; compact?: boolean }) {
    const inCompare = compareIds.includes(l.id);
    const wrapper = compact ? "" : "mt-auto border-t border-line-soft pt-2.5";
    // 第一行：核心互动（更大、更突出）
    const row1Btn = (active: boolean, activeCls: string) =>
      `flex h-8 items-center gap-1 rounded-pill px-2.5 text-[13px] transition ${active ? activeCls : "text-ink-2 hover:bg-black/[0.05]"}`;
    // 第二行：次要操作（带文字名，更小）
    const row2Btn = (active: boolean, activeCls: string) =>
      `flex h-6.5 items-center gap-1 rounded-pill px-2 text-[11.5px] transition ${active ? activeCls : "text-ink-3 hover:bg-black/[0.05]"}`;
    return (
      <div className={wrapper}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={busyId === l.id}
            onClick={() => void react(l, "like")}
            className={row1Btn(l.liked, "bg-accent/15 font-medium text-accent")}
            title="觉得有用"
          >
            <ThumbsUp className="h-4 w-4" /> <span className="num">{l.likes}</span>
          </button>
          <button
            type="button"
            disabled={busyId === l.id}
            onClick={() => void react(l, "dislike")}
            className={row1Btn(l.disliked, "bg-danger/10 font-medium text-danger")}
            title="有待改进"
          >
            <ThumbsDown className="h-4 w-4" /> <span className="num">{l.dislikes}</span>
          </button>
          <button
            type="button"
            disabled={busyId === l.id}
            onClick={() => void react(l, "favorite")}
            className={row1Btn(l.favorited, "bg-warning/15 font-medium text-warning")}
            title="收藏方案"
          >
            <Star className={`h-4 w-4 ${l.favorited ? "fill-warning/60" : ""}`} /> <span className="num">{l.favorites}</span>
          </button>
          <button
            type="button"
            disabled={busyId === l.id}
            onClick={() => void addLoadoutToCart(l)}
            className="ml-auto flex h-8 shrink-0 items-center gap-1.5 rounded-pill bg-accent px-3.5 text-[13px] font-medium text-white transition hover:bg-accent/85 disabled:opacity-50"
          >
            <ShoppingCart className="h-4 w-4" /> 加入打造申请
          </button>
        </div>
        <div className="mt-1 flex items-center gap-1">
          <button
            type="button"
            onClick={() => toggleCompare(l)}
            className={`${row2Btn(inCompare, "bg-accent/15 font-medium text-accent")}`}
            title="勾选 2 个方案进行对比"
          >
            <GitCompareArrows className="h-3.5 w-3.5" /> 对比
          </button>
          <button
            type="button"
            onClick={() => openTip(l)}
            className={row2Btn((l.tipsTotal ?? 0) > 0, "bg-warning/10 font-medium text-warning hover:bg-warning/15")}
            title="用储值银币打赏作者，金额全额到账"
          >
            <HandCoins className="h-3.5 w-3.5" /> 打赏
            {(l.tipsTotal ?? 0) > 0 ? <span className="num">{money(l.tipsTotal ?? 0)}</span> : null}
          </button>
          {l.isPublic && (
            <button type="button" onClick={() => shareLink(l)} className={row2Btn(false, "")} title="复制分享链接，他人无需登录即可查看该方案">
              <Share2 className="h-3.5 w-3.5" /> 分享
            </button>
          )}
          <PinButton l={l} />
        </div>
      </div>
    );
  }

  function OwnerBar({ l, compact }: { l: LoadoutView; compact?: boolean }) {
    return (
      <div className={compact ? "flex flex-wrap items-center gap-1.5" : "mt-auto flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-2.5"}>
        <span className={`mr-auto flex items-center gap-1 text-[11.5px] ${l.isPublic ? "text-success" : "text-ink-3"}`}>
          {l.isPublic ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {l.isPublic ? "公开分享中" : l.adminUnshared ? "管理员已下架" : "仅自己可见"}
        </span>
        {l.isPublic ? (
          <button
            type="button"
            onClick={() => shareLink(l)}
            className="flex items-center gap-1 rounded-pill border border-line-soft px-2.5 py-1 text-[12px] text-ink-2 transition hover:border-accent/40 hover:bg-accent/5 hover:text-accent"
            title="复制分享链接，他人无需登录即可查看该方案"
          >
            <Share2 className="h-3.5 w-3.5" /> 分享
          </button>
        ) : (
          <button
            type="button"
            disabled
            className="flex cursor-not-allowed items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] text-ink-3/60"
            title={l.adminUnshared ? "方案被管理员下架期间无法分享，修改内容后重新共享即可" : "开启共享后即可复制链接分享给他人"}
          >
            <Share2 className="h-3.5 w-3.5" /> 分享
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            setDraft({
              id: l.id,
              name: l.name,
              tags: (l.tags && l.tags.length ? l.tags : [l.tag]) as LoadoutTag[],
              description: l.description,
              isPublic: l.isPublic,
              slots: l.slots ?? {},
              backpack: l.backpack ?? [],
              polishUsed: l.polishCount ?? 0,
              adminUnshared: l.adminUnshared,
            })
          }
          className="flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] text-ink-2 transition hover:bg-black/[0.05]"
        >
          <Pencil className="h-3.5 w-3.5" /> 编辑
        </button>
        <button
          type="button"
          disabled={busyId === l.id}
          onClick={() => void removeLoadout(l.id)}
          className="flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] text-danger/80 transition hover:bg-danger/10 hover:text-danger"
        >
          <Trash2 className="h-3.5 w-3.5" /> 删除
        </button>
        <button
          type="button"
          disabled={busyId === l.id}
          onClick={() => void addLoadoutToCart(l)}
          className="flex items-center gap-1 rounded-pill bg-accent px-3 py-1 text-[12px] font-medium text-white transition hover:bg-accent/85 disabled:opacity-50"
        >
          <ShoppingCart className="h-3.5 w-3.5" /> 加入打造申请
        </button>
      </div>
    );
  }

  function FavBar({ l, compact }: { l: LoadoutView; compact?: boolean }) {
    return (
      <div className={compact ? "flex flex-wrap items-center gap-1.5" : "mt-auto flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-2.5"}>
        <span className="mr-auto max-w-[110px] truncate text-[12px] text-ink-3">by {l.memberName}</span>
        <button
          type="button"
          disabled={busyId === l.id}
          onClick={() => void react(l, "favorite")}
          className="flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] text-danger/80 transition hover:bg-danger/10"
        >
          <Star className="h-3.5 w-3.5 fill-warning/60 text-warning" /> 取消收藏
        </button>
        <button
          type="button"
          disabled={busyId === l.id}
          onClick={() => void copyLoadout(l)}
          className="flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] text-ink-2 transition hover:bg-black/[0.05]"
        >
          <Copy className="h-3.5 w-3.5" /> 一键复制
        </button>
        <button
          type="button"
          onClick={() => openTip(l)}
          className={`flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] transition ${
            (l.tipsTotal ?? 0) > 0 ? "bg-warning/10 font-medium text-warning hover:bg-warning/15" : "text-ink-2 hover:bg-black/[0.05]"
          }`}
          title="用储值银币打赏作者，金额全额到账"
        >
          <HandCoins className="h-3.5 w-3.5" />
          {(l.tipsTotal ?? 0) > 0 ? money(l.tipsTotal ?? 0) : "打赏"}
        </button>
        <button
          type="button"
          disabled={busyId === l.id}
          onClick={() => void addLoadoutToCart(l)}
          className="flex items-center gap-1 rounded-pill bg-accent px-3 py-1 text-[12px] font-medium text-white transition hover:bg-accent/85 disabled:opacity-50"
        >
          <ShoppingCart className="h-3.5 w-3.5" /> 加入打造申请
        </button>
      </div>
    );
  }

  function LoadoutCard({ l, bar }: { l: LoadoutView; bar: "owner" | "fav" | "reaction" }) {
    return (
      <div
        id={`loadout-card-${l.id}`}
        className={`card flex flex-col p-4 transition-shadow ${highlightId === l.id ? "ring-2 ring-accent ring-offset-2 ring-offset-background" : ""}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 cursor-pointer" onClick={() => openLoadoutDetail(l, bar)} title="点击查看方案详情">
            <p className="truncate text-[14.5px] font-semibold transition hover:text-accent">{l.name}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {(l.tags && l.tags.length ? l.tags : [l.tag]).map((t) => (
                <span key={t} className="rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">{t}</span>
              ))}
              <PinBadge l={l} />
              <span className="max-w-[90px] truncate text-[11px] text-ink-3">by {l.memberName}</span>
              {(l.maskedWords?.length ?? 0) > 0 && (
                <span
                  className="flex cursor-help items-center gap-0.5 rounded-pill bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning"
                  title={`保存时命中违禁内容，相关语句已替换为 * 号。命中内容：${l.maskedWords!.join("、")}`}
                >
                  <AlertTriangle className="h-3 w-3" /> 已屏蔽内容
                </span>
              )}
              <span className="flex items-center gap-0.5 text-[11px] text-ink-3">
                <Clock className="h-3 w-3" />
                {l.updatedAt && l.updatedAt > l.createdAt
                  ? `修改于 ${new Date(l.updatedAt).toLocaleDateString("zh-CN")}`
                  : `创建于 ${new Date(l.createdAt).toLocaleDateString("zh-CN")}`}
              </span>
            </div>
          </div>
        </div>
        {l.description ? (
          <div className="mt-2 cursor-pointer" onClick={() => openLoadoutDetail(l, bar)}>
            <p className="line-clamp-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">{l.description}</p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLoadoutDetail(l, bar);
              }}
              className="mt-0.5 text-[11px] text-accent hover:underline"
            >
              展开全文
            </button>
          </div>
        ) : null}
        <div className="mt-3 cursor-pointer" onClick={() => openLoadoutDetail(l, bar)} title="点击查看方案详情">
          <SlotThumb l={l} />
        </div>
        <PriceLine l={l} />
        {bar === "owner" ? <OwnerBar l={l} /> : bar === "fav" ? <FavBar l={l} /> : <ReactionBar l={l} />}
      </div>
    );
  }


  // ---- 方案详情弹窗：列表行/卡片点击打开，展示完整装备栏与简介 ----
  function LoadoutDetailModal({ l, bar }: { l: LoadoutView; bar: "owner" | "fav" | "reaction" }) {
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setDetailLoadout(null);
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, []);
    const bagItems = (l.backpack ?? [])
      .map((it) => resolveBagItem(it))
      .filter((n): n is BagDisplay => n !== null);
    return (
      <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onClick={() => setDetailLoadout(null)}>
        <div className="card w-full max-w-[560px] max-h-[86vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 text-[15px] font-semibold leading-snug">{l.name}</p>
            <button
              type="button"
              onClick={() => setDetailLoadout(null)}
              className="shrink-0 rounded-control p-1 text-ink-3 transition hover:bg-black/[0.06] hover:text-ink"
              title="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] text-ink-3">{l.memberName}</span>
            {(l.tags && l.tags.length ? l.tags : [l.tag]).map((t) => (
              <span key={t} className="rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">{t}</span>
            ))}
            <PinBadge l={l} />
            {(l.maskedWords?.length ?? 0) > 0 && (
              <span
                className="flex cursor-help items-center gap-0.5 rounded-pill bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning"
                title={`保存时命中违禁内容，相关语句已替换为 * 号。命中内容：${l.maskedWords!.join("、")}`}
              >
                <AlertTriangle className="h-3 w-3" /> 已屏蔽内容
              </span>
            )}
            <span className="flex items-center gap-0.5 text-[11px] text-ink-3">
                <Clock className="h-3 w-3" />
                {l.updatedAt && l.updatedAt > l.createdAt
                  ? `修改于 ${new Date(l.updatedAt).toLocaleDateString("zh-CN")}`
                  : `创建于 ${new Date(l.createdAt).toLocaleDateString("zh-CN")}`}
              </span>
          </div>
          {l.description ? <p className="mt-2.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">{l.description}</p> : null}
          <div className="mt-3 rounded-control border border-line-soft bg-black/[0.02] p-3">
            <div className="mx-auto max-w-[440px]">
              <EquipmentGrid slots={l.slots} equipment={equipment} goodsById={goodsById} size="md" />
            </div>
            {bagItems.length > 0 ? (
              <div className="mt-2.5 flex items-start gap-1.5">
                <Package className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
                <div className="flex flex-wrap gap-x-1.5 gap-y-0.5 text-[13px] leading-snug text-ink">
                  {bagItems.map((b, i) => (
                    <span key={i} className="flex items-baseline gap-0.5">
                      {i > 0 && <span className="text-ink-3">、</span>}
                      <span className="font-medium text-ink">{b.name}</span>
                      {b.level ? (
                        <span className="rounded bg-accent/12 px-1 text-[10.5px] font-bold leading-4 text-accent">{b.level}</span>
                      ) : null}
                      {b.custom && b.price ? <span className="text-[12px] font-medium text-warning">¥{b.price}</span> : null}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <PriceLine l={l} />
          {bar === "owner" ? <OwnerBar l={l} /> : bar === "fav" ? <FavBar l={l} /> : <ReactionBar l={l} />}
        </div>
      </div>
    );
  }

  function PrecheckModal() {
    if (!precheck) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => setPrecheck(null)}>
        <div className="card w-full max-w-md p-4" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-[14.5px] font-semibold">
              <AlertTriangle className="h-4 w-4 text-warning" /> 部分装备暂时无法下单
            </p>
            <button type="button" onClick={() => setPrecheck(null)} className="text-ink-3 hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1.5 text-[12.5px] text-ink-2">
            方案「{precheck.name}」有 {precheck.skipped.length} 件装备无法加入打造申请：
          </p>
          <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto rounded-control border border-line-soft p-2">
            {precheck.skipped.map((line, i) => (
              <div key={`${line.equipment.id}-${line.level}-${i}`} className="flex items-start justify-between gap-2 text-[12.5px]">
                <span className="min-w-0 truncate text-ink">
                  {line.equipment.display_name}
                  <span className="num ml-1 text-ink-3">{line.level}</span>
                </span>
                <span className="shrink-0 text-right text-[11.5px] text-warning">
                  {line.notReady ? "材料或神器待询价" : line.saleBlockReason ?? "档位不可销售"}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] text-ink-3">
            材料或神器待询价的装备请联系铁铁补充价格；档位不可销售的请回方案中修改档位（普通装备 .0 档仅可查看价格）。
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => void commitAdd(precheck.loadoutId, precheck.okRows)}
              className="btn-primary flex-1"
            >
              跳过这 {precheck.skipped.length} 件，加入 {precheck.okRows.length} 件
            </button>
            <button type="button" onClick={() => setPrecheck(null)} className="btn-ghost">
              先不加
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---- B1 对比弹窗：两方案逐槽位对齐 + 各自实时总价 ----
  function CompareDialog() {
    const [totals, setTotals] = useState<Record<number, { total: number; ok: number; skipped: number }>>({});
    const [loadingTotals, setLoadingTotals] = useState(false);

    useEffect(() => {
      let alive = true;
      void (async () => {
        setLoadingTotals(true);
        try {
          const next: Record<number, { total: number; ok: number; skipped: number }> = {};
          for (const l of comparePair) {
            const entries = purchasableEntries(l);
            if (entries.length === 0) continue;
            const rows = entries.map((e) => ({ equipmentId: e.ref.id, level: e.ref.level as EquipmentLevel, quantity: 1 }));
            const data = await fetchQuotes(rows);
            const ok = data.lines.filter((line) => !line.notReady && !line.saleBlocked);
            next[l.id] = {
              total: ok.reduce((sum, line) => sum + line.priceTotal, 0),
              ok: ok.length,
              skipped: data.lines.length - ok.length,
            };
          }
          if (alive) setTotals(next);
        } catch {
          if (alive) onToast("对比报价拉取失败，请稍后重试");
        } finally {
          if (alive) setLoadingTotals(false);
        }
      })();
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [comparePair]);

    const [a, b] = comparePair;
    const rows = LOADOUT_SLOTS.map((s) => {
      const ra = a?.slots[s.key] ?? null;
      const rb = b?.slots[s.key] ?? null;
      const nameA = ra ? slotRefName(ra) || "空" : "空";
      const nameB = rb ? slotRefName(rb) || "空" : "空";
      const lvA = ra?.level ?? "";
      const lvB = rb?.level ?? "";
      return {
        key: s.key,
        label: s.label,
        purchasable: isPurchasableSlot(s.key as LoadoutSlotKey),
        same: nameA === nameB && lvA === lvB,
        a: { name: nameA, level: lvA },
        b: { name: nameB, level: lvB },
      };
    });
    const diffCount = rows.filter((r) => !r.same).length;

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => { setCompareOpen(false); setCompareIds([]); }}>
        <div className="card w-full max-w-2xl p-4" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-[14.5px] font-semibold">
              <GitCompareArrows className="h-4 w-4 text-accent" /> 方案对比
              <span className="text-[12px] font-normal text-ink-3">{diffCount} 处差异</span>
            </p>
            <button type="button" onClick={() => { setCompareOpen(false); setCompareIds([]); }} className="text-ink-3 hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            {[a, b].map((l, i) =>
              l ? (
                <div key={l.id} className={`rounded-control border p-2.5 ${i === 0 ? "border-line-soft" : "border-line-soft"}`}>
                  <p className="truncate text-[13px] font-semibold">{l.name}</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-3">
                    {l.tag} · by {l.memberName} · 赞 {l.likes} / 藏 {l.favorites}
                  </p>
                  <p className="num mt-1.5 text-[15px] font-bold text-accent">
                    {loadingTotals ? <Loader2 className="inline h-3.5 w-3.5 animate-spin" /> : totals[l.id] ? `¥${totals[l.id].total.toLocaleString()}` : "—"}
                    {totals[l.id] && totals[l.id].skipped > 0 ? <span className="ml-1 text-[11px] font-normal text-warning">+{totals[l.id].skipped} 件不可购</span> : null}
                  </p>
                </div>
              ) : (
                <div key={i} className="rounded-control border border-dashed border-line-soft p-2.5 text-[12px] text-ink-3">未选择</div>
              ),
            )}
          </div>

          <div className="mt-3 max-h-72 overflow-y-auto rounded-control border border-line-soft">
            {rows.map((r) => (
              <div key={r.key} className={`grid grid-cols-[84px_1fr_1fr] items-center gap-2 border-b border-line-soft px-2.5 py-1.5 text-[12px] last:border-b-0 ${!r.same && r.purchasable ? "bg-accent/[0.06]" : ""}`}>
                <span className="flex items-center gap-1 text-ink-3">
                  {r.label}
                  {!r.purchasable && <span className="text-[10px] text-ink-3/70">仅展示</span>}
                </span>
                <span className="min-w-0 truncate">
                  {r.a.name}
                  {r.a.level && <span className="num ml-1 text-ink-3">{r.a.level}</span>}
                </span>
                <span className="min-w-0 truncate">
                  {r.b.name}
                  {r.b.level && <span className="num ml-1 text-ink-3">{r.b.level}</span>}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] text-ink-3">高亮行为打造槽位差异；「仅展示」槽位不参与价格计算。总价按你当前的会员等级实时估算。</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => { setCompareOpen(false); setCompareIds([]); }} className="btn-ghost flex-1">
              关闭对比
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        {loggedIn ? (
          <div className="flex rounded-pill bg-black/[0.05] p-1">
            {([["shared", "共享配装方案"], ["mine", "个人配装方案"]] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPage(id)}
                className={`rounded-pill px-4 py-1.5 text-[13px] font-medium transition ${page === id ? "bg-white text-ink shadow-sm" : "text-ink-2 hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
            <Globe className="h-4 w-4" /> 游客模式 · 可浏览广场与查看报价，登录后可收藏、复制和一键加购
            <button type="button" onClick={() => onRequireAuth("login")} className="btn-primary !py-1.5 !text-[12px]">
              登录
            </button>
          </div>
        )}
        {page === "mine" && (
          <button type="button" onClick={() => { if (requireLogin()) setDraft(emptyDraft()); }} className="btn-primary flex items-center gap-1.5 !py-2 !text-[13px]">
            <Plus className="h-4 w-4" /> 新建配装方案
          </button>
        )}
      </div>

      {page === "mine" && loggedIn ? (
        <>
          {draft ? (
            <LoadoutEditor
              draft={draft}
              equipment={equipment}
              goodsById={goodsById}
              saving={saving}
              retargetPick={retargetPick}
              retargetBusy={retargetBusy}
              polishBusy={polishBusy}
              reviewBusy={reviewBusy}
              onChange={(next) => {
                // 内容变更（name/description/tags）自动重置审核状态，强制重新审核
                if (draft && (next.name !== draft.name || next.description !== draft.description || JSON.stringify(next.tags) !== JSON.stringify(draft.tags))) {
                  setDraft({ ...next, reviewPassed: false });
                } else {
                  setDraft(next);
                }
              }}
              onClose={() => setDraft(null)}
              onSave={() => void saveDraft(false)}
              onPolish={() => void polishDraft()}
              onReview={() => void reviewDraft()}
              onReviewGuide={handleReviewGuide}
              onSlotClick={openSlotEditor}
              onRetargetPick={setRetargetPick}
              onApplyRetarget={() => void applyRetarget()}
              onBackpackChange={(items) => draft && setDraft({ ...draft, backpack: items })}
            />
          ) : null}
          {loading ? (
            <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
          ) : (
            <>
              <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
                <div className="relative min-w-[210px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
                  <input
                    value={mineQ}
                    onChange={(e) => setMineQ(e.target.value)}
                    className="input !py-1.5 !pl-9 !text-[12.5px]"
                    placeholder="搜索方案名 / 装备名 / 简介"
                  />
                </div>
                <select value={mineTag} onChange={(e) => setMineTag(e.target.value)} className="input !w-auto !py-1.5 !pl-3 !pr-8 !text-[12.5px]">
                  <option value="">全部用途</option>
                  {LOADOUT_TAGS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <div className="flex overflow-hidden rounded-control border border-line-soft">
                  <button
                    type="button"
                    onClick={() => setViewMode("card")}
                    title="卡片展示"
                    className={`flex h-[34px] w-[34px] items-center justify-center transition-colors ${viewMode === "card" ? "bg-accent text-accent-fg" : "bg-card text-ink-3 hover:text-ink"}`}
                  >
                    <LayoutGrid className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("list")}
                    title="列表展示"
                    className={`flex h-[34px] w-[34px] items-center justify-center border-l border-line-soft transition-colors ${viewMode === "list" ? "bg-accent text-accent-fg" : "bg-card text-ink-3 hover:text-ink"}`}
                  >
                    <List className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {(() => {
                const q = mineQ.trim().toLowerCase();
                const match = (l: LoadoutView) => {
                  const hitQ =
                    !q ||
                    l.name.toLowerCase().includes(q) ||
                    (l.description ?? "").toLowerCase().includes(q) ||
                    LOADOUT_SLOTS.some((s) => {
                      const ref = l.slots?.[s.key];
                      return slotRefName(ref).toLowerCase().includes(q);
                    }) ||
                    (l.backpack ?? []).some((it) => {
                      const eq = eqById(it.id);
                      const customName = (it.name || "").toLowerCase();
                      return (!!eq && (eq.display_name.toLowerCase().includes(q) || standardName(eq.display_name).toLowerCase().includes(q))) || customName.includes(q);
                    });
                  const tags = l.tags && l.tags.length ? l.tags : [l.tag];
                  return hitQ && (!mineTag || tags.includes(mineTag));
                };
                const mineFiltered = mine.filter(match);
                const favFiltered = favorites.filter(match);
                return (
                  <>
                    {viewMode === "card" ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        {mineFiltered.map((l) => (
                          <LoadoutCard key={l.id} l={l} bar="owner" />
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {mineFiltered.map((l) => (
                          <LoadoutListRow key={l.id} l={l} bar="owner" />
                        ))}
                      </div>
                    )}
                    {mineFiltered.length === 0 && mine.length > 0 && (
                      <p className="p-6 text-center text-[12.5px] text-ink-3">没有匹配的方案，换个关键词或用途试试。</p>
                    )}
                    {mine.length === 0 && (
                      <div className="card flex flex-col items-center gap-2 p-8 text-center">
                        <Calculator className="h-6 w-6 text-ink-3" />
                        <p className="text-[13px] text-ink-3">还没有配装方案。可以点击右上角「新建配装方案」，或在打造申请把已选装备一键存为方案。</p>
                        <button type="button" onClick={() => setPage("shared")} className="btn-ghost !py-1.5 !text-[12px]">
                          去方案广场逛逛
                        </button>
                      </div>
                    )}

                    <p className="mb-2 mt-6 flex items-center gap-1.5 px-1 text-[13.5px] font-semibold">
                      <Star className="h-4 w-4 text-warning" /> 我的收藏
                    </p>
                    {viewMode === "card" ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        {favFiltered.map((l) => (
                          <LoadoutCard key={l.id} l={l} bar="fav" />
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {favFiltered.map((l) => (
                          <LoadoutListRow key={l.id} l={l} bar="fav" />
                        ))}
                      </div>
                    )}
                    {favFiltered.length === 0 && favorites.length > 0 && (
                      <p className="p-6 text-center text-[12.5px] text-ink-3">没有匹配的收藏。</p>
                    )}
                    {favorites.length === 0 && <p className="p-6 text-center text-[12.5px] text-ink-3">暂无收藏，去「共享配装方案」看看其他会员的配装。</p>}
                  </>
                );
              })()}
            </>
          )}
        </>
      ) : (
        <>
          <div className="card mb-3 flex flex-wrap items-center gap-2 p-3">
            <div className="relative min-w-[210px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="input !py-1.5 !pl-9 !text-[12.5px]"
                placeholder="搜索方案名 / 分享人 / 装备名"
              />
            </div>
            <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className="input !w-auto !py-1.5 !pl-3 !pr-8 !text-[12.5px]">
              <option value="">全部用途</option>
              {LOADOUT_TAGS.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <div className="relative">
              <ArrowDownUp className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
              <select value={sortKey} onChange={(e) => setSortKey(e.target.value as typeof sortKey)} className="input !w-auto !py-1.5 !pl-9 !pr-8 !text-[12.5px]">
                <option value="top">精选 + 最热</option>
                <option value="new">最新分享</option>
                <option value="likes">点赞最多</option>
                <option value="favorites">收藏最多</option>
              </select>
            </div>
            <div className="flex overflow-hidden rounded-control border border-line-soft">
              <button
                type="button"
                onClick={() => setViewMode("card")}
                title="卡片展示"
                className={`flex h-[34px] w-[34px] items-center justify-center transition-colors ${viewMode === "card" ? "bg-accent text-accent-fg" : "bg-card text-ink-3 hover:text-ink"}`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                title="列表展示"
                className={`flex h-[34px] w-[34px] items-center justify-center border-l border-line-soft transition-colors ${viewMode === "list" ? "bg-accent text-accent-fg" : "bg-card text-ink-3 hover:text-ink"}`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>
          {loading ? (
            <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
          ) : (
            <>
              {viewMode === "card" ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {filteredShared.map((l) => (
                    <LoadoutCard key={l.id} l={l} bar="reaction" />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {filteredShared.map((l) => (
                    <LoadoutListRow key={l.id} l={l} bar="reaction" />
                  ))}
                </div>
              )}
              {filteredShared.length === 0 && (
                <p className="p-8 text-center text-[13px] text-ink-3">{shared.length === 0 ? "暂无公开分享的配装方案。" : "没有符合条件的方案，换个关键词试试。"}</p>
              )}
            </>
          )}
        </>
      )}

      {editingSlot && draft ? (
        <SlotEditorModal
          slot={editingSlot}
          slotLabelText={slotLabel(editingSlot)}
          equipment={equipment}
          goods={goodsCandidates}
          pick={slotPick}
          level={slotLevel}
          current={draft.slots[editingSlot]}
          onPick={setSlotPick}
          onLevel={setSlotLevel}
          onConfirm={confirmSlot}
          onClose={() => setEditingSlot(null)}
        />
      ) : null}
      <PrecheckModal />
      {detailLoadout && <LoadoutDetailModal l={detailLoadout} bar={detailBar} />}

      {/* 打赏弹窗：快速金额 + 自定义金额 + 留言 */}
      {tipTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4"
          onClick={() => {
            if (!tipBusy) setTipTarget(null);
          }}
        >
          <div
            className="w-full max-w-[380px] rounded-2xl border border-line-soft bg-background p-5 shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 text-[15px] font-semibold">
                  <HandCoins className="h-4 w-4 text-warning" /> 打赏作者
                </h3>
                <p className="mt-1 truncate text-[12.5px] text-ink-3">
                  「{tipTarget.name}」 by {tipTarget.memberName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTipTarget(null)}
                className="rounded-pill p-1 text-ink-3 transition hover:bg-black/[0.05]"
                disabled={tipBusy}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-warning/[0.07] px-3 py-2.5 text-[12px] leading-relaxed text-ink-2">
              打赏金额将全额存入作者余额，平台不抽成；你的打赏与作者的收款都会记入双方储值流水。
              {session && session.balance !== null && session.balance !== undefined && (
                <span className="mt-0.5 block">
                  当前余额：<span className="num font-semibold">{money(session.balance)}</span> 银币（仅储值可打赏，不支持欠款）
                </span>
              )}
            </div>

            <p className="mt-4 mb-2 text-[12.5px] font-medium text-ink-2">快捷金额</p>
            <div className="flex flex-wrap gap-1.5">
              {TIP_PRESETS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTipAmount(String(v))}
                  className={`rounded-pill border px-3 py-1.5 text-[12.5px] transition ${
                    tipAmount === String(v)
                      ? "border-warning bg-warning/15 font-semibold text-warning"
                      : "border-line-soft text-ink-2 hover:border-warning/40 hover:bg-warning/5"
                  }`}
                >
                  <span className="num">{v.toLocaleString("zh-CN")}</span>
                </button>
              ))}
            </div>

            <label className="mt-3 block text-[12.5px] font-medium text-ink-2">自定义金额（银币，最低 100）</label>
            <input
              type="number"
              min={100}
              step={1}
              value={tipAmount}
              onChange={(e) => setTipAmount(e.target.value)}
              placeholder="如 8888"
              className="num mt-1.5 w-full rounded-xl border border-line-soft bg-transparent px-3 py-2 text-[14px] outline-none focus:border-warning/50"
            />

            <label className="mt-3 block text-[12.5px] font-medium text-ink-2">留言（可选）</label>
            <input
              type="text"
              maxLength={50}
              value={tipMsg}
              onChange={(e) => setTipMsg(e.target.value)}
              placeholder="给作者捎句话（50 字以内）"
              className="mt-1.5 w-full rounded-xl border border-line-soft bg-transparent px-3 py-2 text-[13px] outline-none focus:border-warning/50"
            />

            <button
              type="button"
              disabled={tipBusy || !tipAmount}
              onClick={() => void submitTip()}
              className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-warning px-4 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-warning/85 disabled:opacity-50"
            >
              {tipBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <HandCoins className="h-4 w-4" />}
              打赏 {tipAmount ? money(Number(tipAmount) || 0) : ""} 银币
            </button>
          </div>
        </div>
      )}

      {/* 打赏成功感谢语 */}
      {tipOk && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4"
          onClick={() => setTipOk(null)}
        >
          <div
            className="w-full max-w-[380px] rounded-2xl border border-line-soft bg-background p-6 text-center shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-pill bg-warning/12">
              <CheckCircle2 className="h-7 w-7 text-warning" />
            </div>
            <h3 className="mt-3 text-[17px] font-semibold">感谢打赏！</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
              你的 <b className="num text-warning">{money(tipOk.amount)}</b> 银币心意已送达
              <b>「{tipOk.toName}」</b>的账户
            </p>
            {tipOk.message && (
              <p className="mt-2 rounded-xl bg-black/[0.04] px-3 py-2 text-[12.5px] text-ink-2">留言：{tipOk.message}</p>
            )}
            <p className="mt-2 text-[12px] text-ink-3">全额入账作者余额，你的支持是他们持续创作的动力。</p>
            <button
              type="button"
              onClick={() => setTipOk(null)}
              className="mt-4 w-full rounded-xl bg-warning px-4 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-warning/85"
            >
              好的
            </button>
          </div>
        </div>
      )}
      {agreementOpen ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl bg-card shadow-2xl">
            <div className="flex items-center justify-between border-b border-line-soft px-5 py-3.5">
              <h3 className="text-[15px] font-semibold">
                共享上传须知
                {agreementDoc ? <span className="ml-2 text-[12px] font-normal text-ink-3">v{agreementDoc.version}</span> : null}
              </h3>
              <button
                type="button"
                onClick={() => { setAgreementOpen(false); setAgreementChecked(false); }}
                className="rounded-full p-1 text-ink-3 hover:bg-black/5 hover:text-ink"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-y-auto whitespace-pre-wrap px-5 py-4 text-[12.5px] leading-relaxed text-ink-2">
              {agreementDoc ? agreementDoc.content : "正在加载协议内容…"}
            </pre>
            <label className="flex cursor-pointer items-center gap-2 border-t border-line-soft px-5 py-3 text-[13px]">
              <input
                type="checkbox"
                checked={agreementChecked}
                onChange={(e) => setAgreementChecked(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              我已阅读并同意《配装方案共享上传须知》
            </label>
            <div className="flex justify-end gap-2 px-5 pb-4">
              <button
                type="button"
                onClick={() => { setAgreementOpen(false); setAgreementChecked(false); }}
                className="btn-ghost !py-1.5 !text-[13px]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!agreementChecked || saving}
                onClick={() => void saveDraft(true)}
                className="btn-primary !py-1.5 !text-[13px] disabled:opacity-50"
              >
                {saving ? "提交中…" : "同意并共享"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {compareIds.length > 0 && !compareOpen && (
        <div className="fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <div className="flex items-center gap-2 rounded-xl border border-line-soft bg-background/95 px-4 py-2 shadow-lg backdrop-blur">
            <GitCompareArrows className="h-4 w-4 text-accent" />
            <span className="text-[12.5px] text-ink-2">已选 {compareIds.length}/2 个方案</span>
            <button
              type="button"
              onClick={() => setCompareIds([])}
              className="rounded-pill px-2.5 py-1 text-[12px] text-ink-3 hover:bg-black/[0.05]"
            >
              清空
            </button>
            <button
              type="button"
              onClick={() => void openCompare()}
              disabled={compareIds.length < 2}
              className="btn-primary !py-1.5 !text-[12px] disabled:opacity-50"
            >
              开始对比
            </button>
          </div>
        </div>
      )}
      {compareOpen && <CompareDialog />}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { ensureSensitiveByPolicy, forceEnsureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { useSession } from "@/lib/session-client";
import {
  Search,
  Plus,
  Wallet,
  SlidersHorizontal,
  UserPlus,
  X,
  KeySquare,
  Crown,
  Tags,
  Trash2,
  Filter,
} from "lucide-react";
import { formatNumber } from "@/lib/format";
import { formatDiscountFold } from "@/lib/calc/discount";
import { LevelBadge } from "@/components/shared/level-badge";
import { centerNotify } from "@/components/notify/center-notify";
import { centerToast } from "@/components/notify/center-toast";
import { confirmDialog } from "@/components/ui/confirm-dialog";

interface Level {
  id: number;
  name: string;
  markup: string;
  creditLimit: string;
  active: boolean;
  sortOrder: number;
  isDefault?: boolean;
}
interface Tag {
  id: number;
  name: string;
  color: string;
}
interface Member {
  id: number;
  name: string;
  loginName: string | null;
  role: string;
  active: boolean;
  guild: string | null;
  note: string | null;
  balance: number;
  levelId: number | null;
  levelName: string | null;
  levelSortOrder?: number | null;
  levelIconUrl?: string | null;
  tags: { id: number; name: string; color: string }[];
}
interface Txn {
  id: number;
  type: string;
  amount: number;
  balanceAfter: number;
  remark: string | null;
  operatorName: string | null;
  createdAt: string;
}
interface OrderItemRow {
  equipment_name: string | null;
  level: string | null;
  quantity: number | null;
  line_price: number | null;
  status: string | null;
}
interface OrderRow {
  id: number;
  no: string;
  total_price: number;
  status: string;
  payment_method: string | null;
  level_name: string | null;
  operator_name: string | null;
  created_at: string;
  order_items: OrderItemRow[] | null;
}
interface RecycleRow {
  id: number;
  no: string;
  total: number;
  status: string;
  method: string | null;
  operator_name: string | null;
  created_at: string;
}
interface MemberDetail extends Member {
  transactions: Txn[];
  orders: OrderRow[];
  recycles: RecycleRow[];
}

// 合并记录行：储值流水 / 装备打造申请 / 材料回收单，统一时间倒序展示
type LedgerRow =
  | { kind: "txn"; time: string; type: string; summary: string; operator: string; delta: number; balance: number; id: number }
  | { kind: "order"; time: string; status: string; summary: string; operator: string; delta: number; id: number }
  | { kind: "recycle"; time: string; status: string; summary: string; operator: string; delta: number; id: number };

const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: "待处理",
  completed: "已完成",
  cancelled: "已取消",
};
const RECYCLE_STATUS_LABEL: Record<string, string> = {
  pending: "待确认",
  processing: "待确认",
  confirmed: "已确认",
  done: "已完成",
  cancelled: "已取消",
};

function buildLedger(detail: MemberDetail): LedgerRow[] {
  const rows: LedgerRow[] = [];
  for (const t of detail.transactions) {
    rows.push({
      kind: "txn",
      id: t.id,
      time: t.createdAt,
      type: t.type,
      summary: t.remark ?? "—",
      operator: t.operatorName ?? "系统",
      delta: t.amount,
      balance: t.balanceAfter,
    });
  }
  for (const o of detail.orders ?? []) {
    const items = (o.order_items ?? []).filter((it) => it.status !== "cancelled");
    const head = items.slice(0, 2).map((it) => `${it.equipment_name ?? "装备"}${it.level ? `·${it.level}` : ""}×${it.quantity ?? 1}`).join("、");
    const summary = `单号 ${o.no}｜${head || "（无有效明细）"}${items.length > 2 ? ` 等${items.length}件` : ""}`;
    rows.push({
      kind: "order",
      id: o.id,
      time: o.created_at,
      status: o.status,
      summary,
      operator: o.operator_name ?? "本人下单",
      delta: o.status === "cancelled" ? 0 : -Number(o.total_price ?? 0),
    });
  }
  for (const r of detail.recycles ?? []) {
    rows.push({
      kind: "recycle",
      id: r.id,
      time: r.created_at,
      status: r.status,
      summary: `单号 ${r.no}｜${r.method === "balance" ? "结算至储值余额" : r.method === "silver" ? "游戏内银币" : "结算"}`,
      operator: r.operator_name ?? "系统",
      delta: r.status === "cancelled" ? 0 : Number(r.total ?? 0),
    });
  }
  rows.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
  return rows;
}

const TXN_LABEL: Record<string, string> = {
  recharge: "代客储值",
  consume: "代客消费",
  refund: "退款",
  adjust: "调账",
  promo: "推广奖励",
};

export function MembersPanel() {
  const { session } = useSession();
  const isSuperAdmin = !!session?.isSuperAdmin;
  const [keyword, setKeyword] = useState("");
  const [levelFilter, setLevelFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [members, setMembers] = useState<Member[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<MemberDetail | null>(null);
  const [levels, setLevels] = useState<Level[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMembers = useCallback(async () => {
    const res = await fetch(
      `/api/admin/members?keyword=${encodeURIComponent(keyword)}&levelId=${encodeURIComponent(levelFilter)}&tagId=${encodeURIComponent(tagFilter)}&page=${page}&pageSize=50`,
    );
    const json = (await res.json()) as { data?: Member[]; total?: number };
    setMembers(json.data ?? []);
    setTotal(json.total ?? 0);
  }, [keyword, levelFilter, tagFilter, page]);

  const loadDetail = useCallback(async (id: number) => {
    const res = await fetch(`/api/admin/members/${id}`);
    const json = (await res.json()) as {
      data?: { member: Member; transactions: Txn[]; orders?: OrderRow[]; recycles?: RecycleRow[] };
    };
    if (json.data) {
      const m = json.data.member as Member & {
        login_name?: string;
        must_change_password?: boolean;
        level_id?: number | null;
        created_at?: string;
      };
      setDetail({
        id: m.id,
        name: m.name,
        loginName: m.loginName ?? m.login_name ?? null,
        role: m.role,
        active: m.active,
        guild: m.guild ?? null,
        note: m.note,
        balance: Number(m.balance),
        levelId: m.levelId ?? m.level_id ?? null,
        levelName: m.levelName ?? null,
        levelSortOrder: m.levelSortOrder ?? null,
        levelIconUrl: m.levelIconUrl ?? null,
        tags: m.tags ?? [],
        transactions: json.data.transactions,
        orders: json.data.orders ?? [],
        recycles: json.data.recycles ?? [],
      });
    }
    else setDetail(null);
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    fetch("/api/admin/levels").then((r) => r.json()).then((j) => setLevels(j.data ?? []));
    fetch("/api/admin/tags").then((r) => r.json()).then((j) => setTags(j.data ?? []));
  }, []);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  async function updateProfile(id: number, body: Record<string, unknown>) {
    const token = await ensureSensitiveByPolicy("member.profile", "修改会员资料属于敏感操作，请输入敏感操作密码");
    if (token === null) return false;
    const res = await fetch(`/api/admin/members/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
      body: JSON.stringify({ action: "profile", ...body }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error ?? "保存失败");
      return false;
    }
    await Promise.all([loadMembers(), loadDetail(id)]);
    return true;
  }

  // 单独设置等级（手动指定）
  async function updateLevel(id: number, levelId: number | null) {
    const token = await ensureSensitiveByPolicy("member.level", "修改会员等级属于敏感操作，请输入敏感操作密码");
    if (token === null) return false;
    const res = await fetch(`/api/admin/members/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
      body: JSON.stringify({ action: "level", levelId }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error ?? "保存等级失败");
      return false;
    }
    setError(null);
    await Promise.all([loadMembers(), loadDetail(id)]);
    return true;
  }

  // 调整标签（仅作分类标记，不改动等级）
  async function updateTags(id: number, tagIds: number[]) {
    const token = await ensureSensitiveByPolicy("member.tags", "调整会员标签属于敏感操作，请输入敏感操作密码");
    if (token === null) return false;
    const res = await fetch(`/api/admin/members/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
      body: JSON.stringify({ action: "tags", tagIds }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error ?? "保存标签失败");
      return false;
    }
    setError(null);
    await Promise.all([loadMembers(), loadDetail(id)]);
    return true;
  }

  async function changeBalance(type: "recharge" | "consume" | "refund" | "adjust", amount: number, remark: string) {
    if (!detail) return;
    const token = await ensureSensitiveByPolicy("member.fund", "代客变动储值属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    const res = await fetch(`/api/admin/members/${detail.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
      body: JSON.stringify({ action: "fund", type, amount, remark }),
    });
    const json = (await res.json()) as { data?: { balanceAfter: number }; error?: string };
    if (!res.ok) {
      setError(json.error ?? "操作失败");
      return;
    }
    setError(null);
    await Promise.all([loadMembers(), loadDetail(detail.id)]);
  }

  // 删除会员账号：仅核心超级管理员店主（id=1）可用；每次删除都强制敏感操作密码验证
  async function removeMember(id: number, name: string) {
    const ok = await confirmDialog({
      title: "删除会员",
      description: `确定删除会员「${name}」吗？\n\n将一并清除该会员的订单、明细、流水、回收单与标签，此操作不可恢复。`,
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    const token = await forceEnsureSensitiveByPolicy("member.delete", "删除会员属于高危操作，请输入敏感操作密码，每次删除均需重新验证");
    if (token === null) return;
    const res = await fetch(`/api/admin/members/${id}`, {
      method: "DELETE",
      headers: { ...(token ? { "X-Sensitive-Token": token } : {}) },
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error ?? "删除失败");
      return;
    }
    setError(null);
    setSelectedId(null);
    setDetail(null);
    await loadMembers();
  }

  // 删除单条储值流水（仅核心管理员；会同步回退余额与后续流水快照）
  async function removeTransaction(txId: number) {
    const ok = await confirmDialog({
      title: "删除储值流水",
      description: "确定删除该条储值流水吗？\n\n系统会自动回退该会员余额，并同步修正其后所有流水的余额快照，此操作不可恢复。",
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/admin/transactions/${txId}`, { method: "DELETE" });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error ?? "删除流水失败");
      return;
    }
    setError(null);
    if (detail) await loadDetail(detail.id);
    await loadMembers();
  }

  return (
    <div className="member-panes grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start">
      <section className="card p-4 lg:sticky lg:top-20">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <input
              value={keyword}
              onChange={(e) => {
                setPage(1);
                setKeyword(e.target.value);
              }}
              placeholder="搜姓名或登录名"
              className="input h-9 pl-9"
            />
          </div>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="btn-primary !h-9 !px-3 !text-[13px]"
            >
              <UserPlus className="mr-1 h-4 w-4" /> 新建
            </button>
          )}
        </div>

        <div className="mt-2 flex items-center gap-2">
          <Filter className="h-4 w-4 shrink-0 text-ink-3" />
          <select
            value={levelFilter}
            onChange={(e) => {
              setPage(1);
              setLevelFilter(e.target.value);
            }}
            className="input h-9 min-w-0 flex-1 !py-0 text-[13px]"
          >
            <option value="all">全部等级</option>
            {[...levels]
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((lv) => (
                <option key={lv.id} value={String(lv.id)}>{lv.name}</option>
              ))}
          </select>
          <select
            value={tagFilter}
            onChange={(e) => {
              setPage(1);
              setTagFilter(e.target.value);
            }}
            className="input h-9 min-w-0 flex-1 !py-0 text-[13px]"
            aria-label="按标签筛选"
          >
            <option value="all">全部标签</option>
            {tags.map((t) => (
              <option key={t.id} value={String(t.id)}>{t.name}</option>
            ))}
          </select>
        </div>

        <div className="mt-3 max-h-[520px] space-y-1 overflow-y-auto">
          {members.length === 0 && <p className="py-8 text-center text-[13px] text-ink-3">没有匹配的会员</p>}
          {members.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setSelectedId(m.id)}
              className={`member-line flex w-full items-center justify-between gap-2 rounded-control px-3 py-2.5 text-left transition-colors ${
                selectedId === m.id ? "bg-accent/10" : "hover:bg-black/[0.03]"
              }`}
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 truncate text-[14px] font-medium">
                  <span title={m.name} className="truncate">{m.name}</span>
                  {m.role === "admin" && (
                    <span className="shrink-0 rounded-pill bg-accent px-1.5 py-0.5 text-[10px] text-white">管理员</span>
                  )}
                  {!m.active && <span className="text-[10px] text-ink-3">已停用</span>}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {m.levelName ? (
                    <LevelBadge name={m.levelName} sortOrder={m.levelSortOrder} iconUrl={m.levelIconUrl} size="xs" />
                  ) : (
                    <span className="text-[11px] text-ink-3">未分级</span>
                  )}
                  {m.tags.map((t) => (
                    <span
                      key={t.id}
                      className="inline-flex items-center rounded-pill px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: `${t.color}1A`, color: t.color }}
                    >
                      {t.name}
                    </span>
                  ))}
                </div>
              </div>
              <span className={`num shrink-0 text-[14px] font-semibold ${m.balance < 0 ? "text-danger" : ""}`}>
                {formatNumber(m.balance)}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11.5px] text-ink-3">共 {total} 名会员</p>
      </section>

      <section>
        {error && <p className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{error}</p>}
        {!detail ? (
          <div className="card p-12 text-center text-[13px] text-ink-3">选择会员查看详情、储值与流水</div>
        ) : (
          <DetailPanel
            key={detail.id}
            detail={detail}
            levels={levels}
            tags={tags}
            isSuperAdmin={isSuperAdmin}
            currentAdminId={session?.id ?? null}
            onProfile={(body) => updateProfile(detail.id, body)}
            onLevel={(levelId) => updateLevel(detail.id, levelId)}
            onTags={(tagIds) => updateTags(detail.id, tagIds)}
            onBalance={changeBalance}
            onDelete={() => removeMember(detail.id, detail.name)}
            onDeleteTx={(txId) => removeTransaction(txId)}
          />
        )}
      </section>

      {showCreate && isSuperAdmin && (
        <CreateModal
          levels={levels}
          onClose={() => setShowCreate(false)}
          onCreated={async () => {
            setShowCreate(false);
            await loadMembers();
          }}
        />
      )}
    </div>
  );
}

function DetailPanel({
  detail,
  levels,
  tags,
  isSuperAdmin,
  currentAdminId,
  onProfile,
  onLevel,
  onTags,
  onBalance,
  onDelete,
  onDeleteTx,
}: {
  detail: MemberDetail;
  levels: Level[];
  tags: Tag[];
  isSuperAdmin: boolean;
  currentAdminId: number | null;
  onProfile: (body: Record<string, unknown>) => Promise<boolean>;
  onLevel: (levelId: number | null) => Promise<boolean>;
  onTags: (tagIds: number[]) => Promise<boolean>;
  onBalance: (type: "recharge" | "consume" | "refund" | "adjust", amount: number, remark: string) => Promise<void>;
  onDelete: () => void;
  onDeleteTx: (txId: number) => Promise<void>;
}) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(detail.name);
  const [loginName, setLoginName] = useState(detail.loginName ?? "");
  const [note, setNote] = useState(detail.note ?? "");
  const [active, setActive] = useState(detail.active);

  const [amount, setAmount] = useState("");
  const [remark, setRemark] = useState("");
  const [plainPwd, setPlainPwd] = useState<string | null>(null);
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdError, setPwdError] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);

  async function doBalance(type: "recharge" | "consume" | "refund" | "adjust") {
    const n = Number(amount);
    if (!Number.isFinite(n) || n === 0) return;
    // adjust 可正可负；其余金额取绝对值由后端定符号
    await onBalance(type, type === "adjust" ? n : Math.abs(n), remark.trim());
    setAmount("");
    setRemark("");
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-semibold">{detail.name}</h2>
            <p className="mt-1 text-[12.5px] text-ink-3">
              {detail.loginName ? `登录名 ${detail.loginName}` : "使用姓名登录"} · ID {detail.id}
              {detail.guild ? ` · 公会 ${detail.guild}` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {detail.levelName && (
                <LevelBadge name={detail.levelName} sortOrder={detail.levelSortOrder} iconUrl={detail.levelIconUrl} size="sm" />
              )}
              {detail.tags.map((t) => (
                <span
                  key={t.id}
                  className="rounded-pill px-2 py-0.5 text-[11.5px] font-medium"
                  style={{ backgroundColor: `${t.color}1A`, color: t.color }}
                >
                  {t.name}
                </span>
              ))}
            </div>
          </div>
          <div className="text-right">
            <p className="text-[12px] text-ink-3">储值余额（银币）</p>
            <p className={`num text-[30px] font-semibold ${detail.balance < 0 ? "text-danger" : ""}`}>
              {formatNumber(detail.balance)}
            </p>
          </div>
        </div>

        {!edit ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => setEdit(true)} className="btn-secondary !h-9 !text-[13px]">
              <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" /> 编辑资料 / 等级 / 标签
            </button>
            {currentAdminId === 1 && detail.role !== "admin" && detail.id !== 1 && (
              <button
                type="button"
                onClick={onDelete}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-danger/30 px-3 text-[13px] font-medium text-danger transition-colors hover:bg-danger/10"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除账号
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-3 border-t border-line-soft pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[12.5px] text-ink-2">
                姓名
                <input value={name} onChange={(e) => setName(e.target.value)} className="input mt-1" />
              </label>
              <label className="text-[12.5px] text-ink-2">
                登录名（留空用姓名）
                <input value={loginName} onChange={(e) => setLoginName(e.target.value)} className="input mt-1" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[12.5px] text-ink-2">
                备注
                <input value={note} onChange={(e) => setNote(e.target.value)} className="input mt-1" />
              </label>
              <div className="flex items-end">
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4" />
                  账号启用（停用后无法登录与结算）
                </label>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await onProfile({
                    action: "profile",
                    name: name.trim(),
                    loginName: loginName.trim() || null,
                    note: note.trim() || "",
                    active,
                  });
                  if (ok) setEdit(false);
                }}
                className="btn-primary !h-9 !text-[13px]"
              >
                保存资料
              </button>
              <button type="button" onClick={() => setEdit(false)} className="btn-secondary !h-9 !text-[13px]">
                取消
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 会员等级（单独设置） */}
      <div className="card p-5">
        <p className="mb-1 flex items-center gap-1.5 text-[15px] font-semibold">
          <Crown className="h-4 w-4 text-accent" /> 会员等级
        </p>
        <p className="mb-3 text-[12px] text-ink-3">
          手动指定等级即设定其当前档位；若该会员储值/消费达到更高档阈值，仍会自动晋升（只升不降）。
        </p>
        <LevelPicker levels={levels} value={detail.levelId ?? null} onSave={onLevel} />
      </div>

      {/* 会员标签（仅作分类标记，不改动等级） */}
      <div className="card p-5">
        <p className="mb-1 flex items-center gap-1.5 text-[15px] font-semibold">
          <Tags className="h-4 w-4 text-accent" /> 会员标签
        </p>
        <p className="mb-3 text-[12px] text-ink-3">标签仅作分类标记，不影响会员等级或权限。</p>
        <TagPicker tags={tags} initial={detail.tags.map((t) => t.id)} onSave={onTags} />
      </div>

      <div className="card p-5">
        <p className="mb-3 flex items-center gap-1.5 text-[15px] font-semibold">
          <KeySquare className="h-4 w-4 text-accent" /> 密码管理（需敏感操作密码）
        </p>        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={pwdLoading}
            onClick={async () => {
              const token = await forceEnsureSensitiveByPolicy("member.password", "查看会员密码属于敏感操作，请输入敏感操作密码，每次查看均需重新验证");
              if (!token) return;
              setPwdLoading(true);
              try {
                const res = await fetch(`/api/admin/members/${detail.id}?reveal=1`, {
                  headers: { "X-Sensitive-Token": token },
                });
                const json = (await res.json()) as { data?: { member?: { plain_password?: string } }; error?: string };
                if (!res.ok) {
                  setPlainPwd(json.error ?? null);
                } else {
                  setPlainPwd(json.data?.member?.plain_password || "（暂无记录）");
                }
              } finally {
                setPwdLoading(false);
              }
            }}
            className="btn-secondary !h-9 !text-[13px]"
          >
            {pwdLoading ? "验证中…" : "查看当前密码"}
          </button>
          <button
            type="button"
            onClick={() => {
              setNewPwd("");
              setConfirmPwd("");
              setPwdError("");
              setPwdModalOpen(true);
            }}
            className="btn-primary !h-9 !text-[13px]"
          >
            修改密码
          </button>
          {plainPwd !== null && (
            <span className="rounded-pill bg-black/[0.05] px-3 py-1 text-[13px]">
              当前密码：<span className="num font-semibold">{plainPwd}</span>
            </span>
          )}
        </div>
        <p className="mt-2 text-[11.5px] text-ink-3">
          查看 / 修改密码均为敏感操作，需要输入敏感操作密码二次确认后执行。
        </p>
      </div>

      {pwdModalOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-card shadow-2xl">
            <div className="flex items-center justify-between border-b border-line-soft px-5 py-3.5">
              <h3 className="text-[15px] font-semibold">修改密码</h3>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="rounded-full p-1 text-ink-3 hover:bg-black/5 hover:text-ink"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              <p className="text-[12.5px] text-ink-3">为会员「{detail.name}」设置新的登录密码。</p>
              <div>
                <label className="mb-1 block text-[12.5px] text-ink-2">新密码</label>
                <input
                  type="text"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  maxLength={32}
                  autoFocus
                  placeholder="至少 6 位，不能含空格"
                  className="input w-full !text-[13px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12.5px] text-ink-2">确认新密码</label>
                <input
                  type="text"
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  maxLength={32}
                  placeholder="再次输入新密码"
                  className="input w-full !text-[13px]"
                />
              </div>
              {pwdError ? <p className="text-[12.5px] text-danger">{pwdError}</p> : null}
            </div>
            <div className="flex justify-end gap-2 px-5 pb-4">
              <button type="button" onClick={() => setPwdModalOpen(false)} className="btn-ghost !py-1.5 !text-[13px]">
                取消
              </button>
              <button
                type="button"
                disabled={pwdSaving}
                onClick={async () => {
                  const pwd = newPwd.trim();
                  if (pwd.length < 6 || /\s/.test(pwd)) {
                    setPwdError("密码至少 6 位且不能含空格");
                    return;
                  }
                  if (pwd !== confirmPwd.trim()) {
                    setPwdError("两次输入的密码不一致");
                    return;
                  }
                  setPwdError("");
                  const token = await forceEnsureSensitiveByPolicy("member.password", "修改会员密码属于敏感操作，请输入敏感操作密码");
                  if (!token) return;
                  setPwdSaving(true);
                  try {
                    const res = await fetch(`/api/admin/members/${detail.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json", "X-Sensitive-Token": token },
                      body: JSON.stringify({ action: "password", newPassword: pwd, confirmPassword: pwd, mustChange: false }),
                    });
                    const json = (await res.json()) as { error?: string };
                    if (!res.ok) {
                      setPwdError(json.error ?? "修改失败");
                      return;
                    }
                    setPlainPwd(pwd);
                    setPwdModalOpen(false);
                  } finally {
                    setPwdSaving(false);
                  }
                }}
                className="btn-primary !py-1.5 !text-[13px] disabled:opacity-50"
              >
                {pwdSaving ? "提交中…" : "确认修改"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="card p-5">
        <p className="mb-3 flex items-center gap-1.5 text-[15px] font-semibold">
          <Wallet className="h-4 w-4 text-accent" /> 代客变动银币（全程记录操作人）
        </p>
        {!isSuperAdmin && currentAdminId === detail.id ? (
          <p className="rounded-control bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
            非核心管理员不能修改自己账户的余额信息。
          </p>
        ) : (
        <div className="grid gap-2 sm:grid-cols-[140px_1fr_1fr]">
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="金额（调账可负）"
            inputMode="decimal"
            className="input h-10"
          />
          <input
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder="备注（如：微信收款 100）"
            className="input h-10"
          />
          <div className="flex gap-1.5">
            <button type="button" onClick={() => doBalance("recharge")} className="flex-1 rounded-pill bg-positive/15 px-2 py-2 text-[12px] font-medium text-positive hover:bg-positive/25">
              储值
            </button>
            <button type="button" onClick={() => doBalance("consume")} className="flex-1 rounded-pill bg-black/[0.06] px-2 py-2 text-[12px] font-medium hover:bg-black/10">
              消费
            </button>
            <button type="button" onClick={() => doBalance("refund")} className="flex-1 rounded-pill bg-accent/10 px-2 py-2 text-[12px] font-medium text-accent hover:bg-accent/20">
              退款
            </button>
            <button type="button" onClick={() => doBalance("adjust")} className="flex-1 rounded-pill bg-warning/15 px-2 py-2 text-[12px] font-medium text-warning hover:bg-warning/25">
              调账
            </button>
          </div>
        </div>
        )}
      </div>

      <div className="card p-2">
        <p className="px-3 py-2 text-[13px] font-semibold">
          储值与流水记录（{detail.transactions.length + (detail.orders?.length ?? 0) + (detail.recycles?.length ?? 0)}）
          <span className="ml-2 font-normal text-ink-3">储值流水 + 装备打造申请 + 材料回收单，全部交易记录</span>
        </p>
        {(() => {
          const ledger = buildLedger(detail);
          if (ledger.length === 0) {
            return <p className="px-3 py-8 text-center text-[13px] text-ink-3">暂无流水</p>;
          }
          return (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-[12.5px]">
                <thead>
                  <tr className="text-left text-[11.5px] text-ink-3">
                    <th className="px-3 py-2 font-normal">时间</th>
                    <th className="px-3 py-2 font-normal">类型</th>
                    <th className="px-3 py-2 font-normal">摘要</th>
                    <th className="px-3 py-2 font-normal">操作人</th>
                    <th className="px-3 py-2 text-right font-normal">金额</th>
                    <th className="px-3 py-2 text-right font-normal">余额</th>
                    {isSuperAdmin && <th className="px-3 py-2 text-right font-normal">操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((row) => {
                    const isTxn = row.kind === "txn";
                    const cancelled = row.kind !== "txn" && row.status === "cancelled";
                    const typeBadge =
                      row.kind === "order" ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="rounded-pill bg-accent/10 px-2 py-0.5 text-[11.5px] font-medium text-accent">装备打造</span>
                          <span className={`text-[11px] ${cancelled ? "text-ink-3" : "text-ink-2"}`}>{ORDER_STATUS_LABEL[row.status] ?? row.status}</span>
                        </span>
                      ) : row.kind === "recycle" ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="rounded-pill bg-positive/12 px-2 py-0.5 text-[11.5px] font-medium text-positive">材料回收</span>
                          <span className={`text-[11px] ${cancelled ? "text-ink-3" : "text-ink-2"}`}>{RECYCLE_STATUS_LABEL[row.status] ?? row.status}</span>
                        </span>
                      ) : (
                        <span className={`rounded-pill px-2 py-0.5 text-[11.5px] font-medium ${
                          row.type === "recharge" ? "bg-positive/12 text-positive"
                          : row.type === "refund" ? "bg-accent/10 text-accent"
                          : row.type === "adjust" ? "bg-warning/12 text-warning"
                          : "bg-black/[0.06]"}`}
                        >
                          {TXN_LABEL[row.type] ?? row.type}
                        </span>
                      );
                    return (
                      <tr key={`${row.kind}-${row.id}`} className={`border-t border-line-soft ${cancelled ? "opacity-55" : ""}`}>
                        <td className="whitespace-nowrap px-3 py-2 text-ink-3">
                          {new Date(row.time).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">{typeBadge}</td>
                        <td className="max-w-[260px] truncate px-3 py-2 text-ink-2" title={row.summary}>{row.summary}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-ink-3">{row.operator}</td>
                        <td className={`num whitespace-nowrap px-3 py-2 text-right font-medium ${row.delta > 0 ? "text-success" : row.delta < 0 ? "text-danger" : "text-ink-3"}`}>
                          {isTxn || row.kind === "recycle" ? (row.delta >= 0 ? "+" : "−") : row.delta < 0 ? "−" : ""}
                          {formatNumber(Math.abs(row.delta))}
                        </td>
                        <td className={`num px-3 py-2 text-right ${isTxn && row.balance < 0 ? "text-danger" : ""}`}>
                          {isTxn ? formatNumber(row.balance) : "—"}
                        </td>
                        {isSuperAdmin && (
                          <td className="px-3 py-2 text-right">
                            {isTxn ? (
                              <button
                                type="button"
                                onClick={() => void onDeleteTx(row.id)}
                                className="rounded px-2 py-0.5 text-[12px] text-danger/80 transition hover:bg-danger/10 hover:text-danger"
                                title="删除该条流水并回退余额"
                              >
                                删除
                              </button>
                            ) : (
                              <span className="text-[12px] text-ink-3">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })()}
      </div>
    </div>
  );
}

function CreateModal({
  levels,
  onClose,
  onCreated,
}: {
  levels: Level[];
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [levelId, setLevelId] = useState<number | "">(() => {
    // 默认选中「默认档」（后台标记 is_default，通常为铜牌），与前台自助注册口径一致
    const def = levels.find((l) => l.active && l.isDefault) ?? levels.find((l) => l.active) ?? null;
    return def ? def.id : ("" as const);
  });
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = await forceEnsureSensitiveByPolicy("member.password", "新建会员属于敏感操作，请输入敏感操作密码，每次提交均需重新验证");
    if (!token) return;
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/admin/members", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Sensitive-Token": token },
      body: JSON.stringify({
        name: name.trim(),
        loginName: loginName.trim() || null,
        password: password || null,
        levelId: levelId || null,
        note: note.trim() || null,
      }),
    });
    const json = (await res.json()) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setErr(json.error ?? "创建失败");
      return;
    }
    await onCreated();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 px-4 py-4" onClick={onClose}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={submit} className="card my-auto max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto p-6">
        <div className="flex items-center justify-between">
          <p className="text-[16px] font-semibold">新建会员</p>
          <button type="button" onClick={onClose} aria-label="关闭" className="text-ink-3 hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="会员姓名 *" required className="input" />
        <input value={loginName} onChange={(e) => setLoginName(e.target.value)} placeholder="登录用户名（可留空）" className="input" />
        <input
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="初始密码（留空则使用姓名，首次登录须改密）"
          className="input"
        />
        <select value={levelId} onChange={(e) => setLevelId(e.target.value ? Number(e.target.value) : "")} className="input">
          <option value="">未分级（市场散客）</option>
          {levels.filter((l) => l.active).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="备注" className="input" />
        {err && <p className="text-[12.5px] text-danger">{err}</p>}
        <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
          <Plus className="mr-1.5 h-4 w-4" /> {busy ? "创建中…" : "创建会员"}
        </button>
      </form>
    </div>
  );
}

// 单独设置会员等级（手动指定）
function LevelPicker({
  levels,
  value,
  onSave,
}: {
  levels: Level[];
  value: number | null;
  onSave: (levelId: number | null) => Promise<boolean>;
}) {
  const [levelId, setLevelId] = useState<number | "">(value ?? "");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 切换会员 / 详情刷新时下拉跟随服务端最新值（避免上一会员的选择残留造成「看似已改」的误判）
  useEffect(() => {
    setLevelId(value ?? "");
  }, [value]);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const ok = await onSave(levelId === "" ? null : levelId);
      setMsg(ok ? { ok: true, text: "等级已按手动指定生效" } : { ok: false, text: "保存失败" });
      // 失败时用居中弹窗强提醒（小字容易被忽略，造成「保存了但没生效」的困惑）
      if (!ok) centerNotify({ kind: "err", title: "等级未保存", message: "等级修改未生效：敏感验证被取消或服务端校验失败，请重试并留意弹窗提示。" });
    } catch {
      setMsg({ ok: false, text: "保存失败" });
      centerNotify({ kind: "err", title: "等级未保存", message: "等级修改未生效：请求异常，请重试。" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select value={levelId} onChange={(e) => setLevelId(e.target.value ? Number(e.target.value) : "")} className="input h-9 min-w-0 flex-1 !text-[13px] sm:min-w-[200px] sm:max-w-[24rem]">
        <option value="">未分级（市场散客）</option>
        {levels.filter((l) => l.active).map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}（市场 {formatDiscountFold(Number(l.markup))}）
          </option>
        ))}
      </select>
      <button type="button" onClick={save} disabled={saving} className="btn-primary !h-9 !text-[13px] disabled:opacity-60">
        {saving ? "保存中…" : "保存等级"}
      </button>
      {msg && <span className={`text-[12px] ${msg.ok ? "text-emerald-600" : "text-danger"}`}>{msg.text}</span>}
    </div>
  );
}

// 调整会员标签（仅作分类标记，不影响等级）
function TagPicker({
  tags,
  initial,
  onSave,
}: {
  tags: Tag[];
  initial: number[];
  onSave: (tagIds: number[]) => Promise<boolean>;
}) {
  const [tagIds, setTagIds] = useState<number[]>(initial);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 切换会员 / 详情刷新时勾选跟随服务端最新值（与 LevelPicker 同规律）
  useEffect(() => {
    setTagIds(initial);
  }, [initial]);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const ok = await onSave(tagIds);
      setMsg(ok ? { ok: true, text: "标签已保存" } : { ok: false, text: "保存失败" });
    } catch {
      setMsg({ ok: false, text: "保存失败" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {tags.map((t) => {
          const on = tagIds.includes(t.id);
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTagIds((prev) => (on ? prev.filter((x) => x !== t.id) : [...prev, t.id]))}
              className="rounded-pill px-2.5 py-1 text-[12px] font-medium transition-all"
              style={{ backgroundColor: on ? t.color : `${t.color}14`, color: on ? "#fff" : t.color }}
            >
              {t.name}
            </button>
          );
        })}
        {tags.length === 0 && <span className="text-[12px] text-ink-3">暂无标签，先到「等级与标签」创建</span>}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={save} disabled={saving} className="btn-primary !h-9 !text-[13px] disabled:opacity-60">
          {saving ? "保存中…" : "保存标签"}
        </button>
        {msg && <span className={`text-[12px] ${msg.ok ? "text-emerald-600" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}

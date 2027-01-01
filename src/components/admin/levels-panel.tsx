"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2, Save, Loader2, Tags, Layers, ArrowUp, ArrowDown, Star, GripVertical, Wand2 } from "lucide-react";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { notifyCompress } from "@/lib/image/compress-notice";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";

interface Level {
  id: number;
  name: string;
  markup: number | string;
  creditLimit: number | string;
  sortOrder: number;
  active: boolean;
  isDefault?: boolean;
  inPromotion?: boolean;
  rechargeThreshold?: number | string;
  consumeThreshold?: number | string;
  memberCount: number;
  iconUrl?: string | null;
}
interface Tag {
  id: number;
  name: string;
  color: string;
  memberCount: number;
  isRecycle?: boolean | null;
  is_recycle?: boolean | null;
}

const COLORS = ["#0071E3", "#34C759", "#FF9500", "#AF52DE", "#FF3B30", "#5AC8FA", "#8E8E93"];

export function LevelsPanel() {
  const [levels, setLevels] = useState<Level[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const [lr, tr] = await Promise.all([fetch("/api/admin/levels"), fetch("/api/admin/tags")]);
    const lj = (await lr.json()) as { data?: Level[] };
    const tj = (await tr.json()) as { data?: Tag[] };
    setLevels(lj.data ?? []);
    setTags(tj.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveLevel(id: number | null, body: Partial<Level>) {
    const payload: Record<string, unknown> = { ...body };
    if (body.markup !== undefined) {
      const markupNum = Number(body.markup);
      if (Number.isNaN(markupNum) || markupNum < 0) {
        setMsg("加成率需为不小于 0 的数字");
        return;
      }
      payload.markup = markupNum;
    }
    if (body.creditLimit !== undefined) {
      const creditNum = Number(body.creditLimit);
      if (Number.isNaN(creditNum) || creditNum < 0) {
        setMsg("欠款额度需为非负数字");
        return;
      }
      payload.creditLimit = creditNum;
    }
    if (body.rechargeThreshold !== undefined) {
      const v = Number(body.rechargeThreshold);
      if (Number.isNaN(v) || v < 0) {
        setMsg("储值晋升阈值需为非负数字");
        return;
      }
      payload.rechargeThreshold = v;
    }
    if (body.consumeThreshold !== undefined) {
      const v = Number(body.consumeThreshold);
      if (Number.isNaN(v) || v < 0) {
        setMsg("消费晋升阈值需为非负数字");
        return;
      }
      payload.consumeThreshold = v;
    }
    if (body.inPromotion !== undefined) payload.inPromotion = body.inPromotion;
    setBusy(true);
    setMsg(null);
    try {
      const token = await ensureSensitiveByPolicy("level.write", "修改等级/加成配置属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/levels", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ ...(id ? { id } : {}), ...payload }),
      });
      const json = (await res.json()) as { error?: string; notice?: string };
      if (!res.ok) setMsg(json.error ?? "保存失败");
      else {
        notifyCompress(json);
        if (json.notice) centerNotify({ kind: "info", title: "等级图标", message: json.notice, duration: 4000 });
        await load();
      }
    } finally {
      setBusy(false);
    }
  }

  async function removeLevel(id: number) {
    const ok = await confirmDialog({ title: "删除等级", description: "删除该等级？已在此等级的会员需要重新分配等级。", actionText: "删除", danger: true });
    if (!ok) return;
    const token = await ensureSensitiveByPolicy("level.write", "删除等级属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    setBusy(true);
    const res = await fetch(`/api/admin/levels?id=${id}`, {
      method: "DELETE",
      headers: { ...(token ? { "X-Sensitive-Token": token } : {}) },
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) setMsg(json.error ?? "删除失败");
    else await load();
    setBusy(false);
  }

  async function patchLevelAction(body: { action: "default" | "move"; id: number; targetId?: number }) {
    setBusy(true);
    setMsg(null);
    try {
      const token = await ensureSensitiveByPolicy("level.write", "调整默认等级/排序属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/levels", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { error?: string; data?: Level[] };
      if (!res.ok) setMsg(json.error ?? "操作失败");
      else if (json.data) setLevels(json.data);
    } finally {
      setBusy(false);
    }
  }

  // AI 生成/重新生成等级图标（按等级名称自动适配图案）
  async function genIconFor(id: number) {
    setBusy(true);
    setMsg(null);
    try {
      const token = await ensureSensitiveByPolicy("level.write", "生成等级图标属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/levels", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ action: "genIcon", id }),
      });
      const json = (await res.json()) as { error?: string; data?: Level[] };
      if (!res.ok) setMsg(json.error ?? "图标生成失败");
      else if (json.data) setLevels(json.data);
    } finally {
      setBusy(false);
    }
  }

  // 拖拽排序：本地立即重排并提交新顺序
  function reorderLocal(srcId: number, dstId: number): Level[] {
    const next = [...levels];
    const from = next.findIndex((l) => l.id === srcId);
    const to = next.findIndex((l) => l.id === dstId);
    if (from === -1 || to === -1 || from === to) return next;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  }

  async function handleDropOn(dstId: number) {
    if (dragId === null || dragId === dstId) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const srcId = dragId;
    const next = reorderLocal(srcId, dstId);
    setLevels(next);
    setDragId(null);
    setOverId(null);
    setMsg(null);
    setBusy(true);
    try {
      const token = await ensureSensitiveByPolicy("level.write", "调整等级排序属于敏感操作，请输入敏感操作密码");
      if (token === null) {
        await load();
        return;
      }
      const res = await fetch("/api/admin/levels", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ action: "reorder", orderedIds: next.map((l) => l.id) }),
      });
      const json = (await res.json()) as { error?: string; data?: Level[] };
      if (!res.ok) {
        setMsg(json.error ?? "排序失败");
        await load();
      } else if (json.data) setLevels(json.data);
    } finally {
      setBusy(false);
    }
  }

  async function addTag() {
    const name = prompt("标签名称");
    if (!name?.trim()) return;
    const color = COLORS[tags.length % COLORS.length];
    const token = await ensureSensitiveByPolicy("tag.write", "新增标签属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    const res = await fetch("/api/admin/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
      body: JSON.stringify({ name: name.trim(), color }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) setMsg(json.error ?? "创建失败");
    else await load();
  }
  async function removeTag(id: number) {
    const ok = await confirmDialog({ title: "删除标签", description: "删除该标签？", actionText: "删除", danger: true });
    if (!ok) return;
    const token = await ensureSensitiveByPolicy("tag.write", "删除标签属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    const res = await fetch(`/api/admin/tags?id=${id}`, {
      method: "DELETE",
      headers: { ...(token ? { "X-Sensitive-Token": token } : {}) },
    });
    if (res.ok) await load();
  }

  if (loading) return <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>;

  return (
    <div className="space-y-6">
      {msg && <p className="rounded-control bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{msg}</p>}

      <section className="card p-5">
        <p className="mb-1 flex items-center gap-1.5 text-[15px] font-semibold">
          <Layers className="h-4 w-4 text-accent" /> 会员等级与定价
        </p>
        <p className="mb-4 text-[12.5px] text-ink-3">
          结算价 = 成本 × (1 + 加成率)（界面按「折扣率」展示，即相对市场价 80% 基准的折算率）；欠款额度为该等级允许的最大负余额（0 表示不可欠款）。
          <br />
          晋升体系：勾选「纳入晋升」的等级才会参与会员自动晋升；储值/消费阈值为会员累计达标后自动晋升到该档的门槛（0 表示该项不触发）。
          <br />
          等级图标由 AI 按等级名称自动生成并匹配图案（新建等级时自动生成）；点击行首圆形图标位可随时重新生成。
          <br />
          <span className="inline-flex items-center gap-1">
            <Star className="h-3 w-3 text-amber-500" /> 标记为默认等级的档位是新会员注册后固定进入的等级（默认铜牌，不受顺序影响）；可直接拖拽
            <GripVertical className="h-3 w-3" /> 手柄调整顺序，也可用
            <ArrowUp className="h-3 w-3" />
            <ArrowDown className="h-3 w-3" /> 微调。
          </span>
        </p>
        <div className="space-y-2">
          {levels.map((lv, idx) => (
            <LevelRow
              key={lv.id}
              level={lv}
              busy={busy}
              canUp={idx > 0}
              canDown={idx < levels.length - 1}
              dragging={dragId === lv.id}
              dragOver={overId === lv.id && dragId !== null && dragId !== lv.id}
              onSave={(body) => saveLevel(lv.id, body)}
              onRemove={() => removeLevel(lv.id)}
              onSetDefault={() => patchLevelAction({ action: "default", id: lv.id })}
              onMove={(dir) => {
                const neighbor = levels[idx + (dir === "up" ? -1 : 1)];
                if (neighbor) void patchLevelAction({ action: "move", id: lv.id, targetId: neighbor.id });
              }}
              onDragStart={() => setDragId(lv.id)}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
              onDragEnter={() => {
                if (dragId !== null && dragId !== lv.id) setOverId(lv.id);
              }}
              onDrop={() => void handleDropOn(lv.id)}
              onGenIcon={genIconFor}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            saveLevel(null, {
              name: `新等级 ${levels.length + 1}`,
              markup: 0.3,
              creditLimit: 0,
              sortOrder: levels.length + 1,
              inPromotion: true,
              rechargeThreshold: 0,
              consumeThreshold: 0,
            })
          }
          disabled={busy}
          className="btn-secondary mt-3 !h-9 !text-[13px] disabled:opacity-60"
        >
          <Plus className="mr-1 h-4 w-4" /> 新增等级
        </button>
      </section>

      <section className="card p-5">
        <div className="mb-3 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-[15px] font-semibold">
            <Tags className="h-4 w-4 text-accent" /> 会员标签
          </p>
          <button type="button" onClick={addTag} className="btn-secondary !h-9 !text-[13px]">
            <Plus className="mr-1 h-4 w-4" /> 新增标签
          </button>
        </div>
        <p className="-mt-1 mb-3 text-[12px] leading-relaxed text-ink-3">
          标签仅作分类标记，不会改变会员等级或权限。
        </p>
        <div className="flex flex-wrap gap-2">
          {tags.length === 0 && <p className="text-[13px] text-ink-3">暂无标签</p>}
          {tags.map((t) => (
              <span
                key={t.id}
                className="group inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-[12.5px] font-medium"
                style={{
                  backgroundColor: `${t.color}1A`,
                  color: t.color,
                }}
              >
                {t.name}
                <span className="text-[11px] opacity-70" title="被打上该标签的会员人数">
                  {t.memberCount} 人
                </span>
                <button
                  type="button"
                  aria-label="删除标签"
                  onClick={() => removeTag(t.id)}
                  className="opacity-0 transition-opacity group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
        </div>
      </section>
    </div>
  );
}

function LevelRow({
  level,
  busy,
  canUp,
  canDown,
  dragging,
  dragOver,
  onSave,
  onRemove,
  onSetDefault,
  onMove,
  onDragStart,
  onDragEnd,
  onDragEnter,
  onDrop,
  onGenIcon,
}: {
  level: Level;
  busy: boolean;
  canUp: boolean;
  canDown: boolean;
  dragging: boolean;
  dragOver: boolean;
  onSave: (body: Partial<Level>) => void;
  onRemove: () => void;
  onSetDefault: () => void;
  onMove: (dir: "up" | "down") => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragEnter: () => void;
  onDrop: () => void;
  onGenIcon: (id: number) => Promise<void>;
}) {
  const [name, setName] = useState(level.name);
  const [markup, setMarkup] = useState(String(level.markup));
  const [credit, setCredit] = useState(String(level.creditLimit));
  const [active, setActive] = useState(level.active);
  const [inPromotion, setInPromotion] = useState(level.inPromotion ?? true);
  const [recharge, setRecharge] = useState(String(level.rechargeThreshold || "0"));
  const [consume, setConsume] = useState(String(level.consumeThreshold || "0"));
  const [iconUrl, setIconUrl] = useState<string | null>(level.iconUrl ?? null);
  const [genBusy, setGenBusy] = useState(false);

  // 同步外部 level 变化（切档/保存后重新填充）
  useEffect(() => {
    setInPromotion(level.inPromotion ?? true);
    setRecharge(String(level.rechargeThreshold || "0"));
    setConsume(String(level.consumeThreshold || "0"));
    setIconUrl(level.iconUrl ?? null);
  }, [level.id, level.inPromotion, level.rechargeThreshold, level.consumeThreshold, level.iconUrl]);

  async function genIcon() {
    setGenBusy(true);
    try {
      await onGenIcon(level.id);
    } finally {
      setGenBusy(false);
    }
  }

  return (
    <div
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      className={`flex flex-wrap items-center gap-2 rounded-control border bg-black/[0.02] p-3 transition-all ${
        dragging ? "border-accent opacity-40" : "border-transparent"
      } ${dragOver ? "border-accent shadow-[0_0_0_2px_var(--color-accent)]" : ""}`}
    >
      <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        title="拖拽调整等级顺序"
        className="flex cursor-grab touch-none items-center self-stretch px-0.5 text-ink-3/60 hover:text-accent active:cursor-grabbing"
      >
        <GripVertical className="h-4 w-4" />
      </div>
      <div className="flex flex-col">
        <button
          type="button"
          onClick={() => onMove("up")}
          disabled={busy || !canUp}
          aria-label="上移"
          title="上移（调整等级顺序）"
          className="text-ink-3 transition-colors hover:text-accent disabled:opacity-20"
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onMove("down")}
          disabled={busy || !canDown}
          aria-label="下移"
          title="下移（调整等级顺序）"
          className="text-ink-3 transition-colors hover:text-accent disabled:opacity-20"
        >
          <ArrowDown className="h-3.5 w-3.5" />
        </button>
      </div>
      <button
        type="button"
        title={level.iconUrl ? "等级图标（AI 按等级名称生成，点击重新生成）" : "生成图标（AI 按等级名称自动适配图案）"}
        onClick={genIcon}
        disabled={genBusy || busy}
        aria-label="生成等级图标"
        className="group relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-dashed border-ink-3/40 bg-black/[0.03] transition-colors hover:border-accent disabled:opacity-60"
      >
        {genBusy ? (
          <span className="flex h-full w-full items-center justify-center text-accent">
            <Loader2 className="h-4 w-4 animate-spin" />
          </span>
        ) : iconUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={iconUrl} alt={name} className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-ink-3/70 group-hover:text-accent">
            <Wand2 className="h-4 w-4" />
          </span>
        )}
      </button>
      <label
        onClick={(e) => e.stopPropagation()}
        title={level.isDefault ? "默认【新人注册】等级" : "勾选为新会员注册时的默认等级（唯一）"}
        className={`flex cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11.5px] ${
          level.isDefault ? "bg-amber-500/15 text-amber-600" : "text-ink-3 hover:bg-black/[0.04] hover:text-ink-2"
        }`}
      >
        <input
          type="radio"
          name="defaultMemberLevel"
          checked={level.isDefault}
          onChange={onSetDefault}
          disabled={busy}
          className="h-3.5 w-3.5 accent-amber-500"
        />
        <span>{level.isDefault ? "新人默认" : "设为默认"}</span>
      </label>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="input h-9 w-32"
        aria-label="等级名称"
      />
      <label className="flex items-center gap-1 text-[12.5px] text-ink-2">
        加成
        <input
          value={markup}
          onChange={(e) => setMarkup(e.target.value)}
          className="input h-9 w-24 text-right"
          inputMode="decimal"
        />
      </label>
      <label className="flex items-center gap-1 text-[12.5px] text-ink-2">
        欠款额度
        <input
          value={credit}
          onChange={(e) => setCredit(e.target.value)}
          className="input h-9 w-28 text-right"
          inputMode="decimal"
        />
      </label>
      <label className="flex items-center gap-1 text-[12.5px] text-ink-2" title="纳入会员自动晋升体系（不勾则该档不参与自动晋升）">
        <input
          type="checkbox"
          checked={inPromotion}
          onChange={(e) => setInPromotion(e.target.checked)}
          className="h-4 w-4"
        />
        纳入晋升
      </label>
      <label className="flex items-center gap-1 text-[12.5px] text-ink-2" title="累计储值达到此值自动晋升到该档（0=不触发）">
        储值≥
        <input
          value={recharge}
          onChange={(e) => setRecharge(e.target.value)}
          className="input h-9 w-28 text-right"
          inputMode="decimal"
        />
      </label>
      <label className="flex items-center gap-1 text-[12.5px] text-ink-2" title="累计消费达到此值自动晋升到该档（0=不触发）">
        消费≥
        <input
          value={consume}
          onChange={(e) => setConsume(e.target.value)}
          className="input h-9 w-28 text-right"
          inputMode="decimal"
        />
      </label>
      <label className="flex items-center gap-1 text-[12.5px] text-ink-2">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4" />
        启用
      </label>
      <span
        className="rounded-pill bg-black/5 px-2 py-1 text-[11px] text-ink-3"
        title="当前处于该等级的会员人数"
      >
        当前 {level.memberCount} 人
      </span>
      <div className="ml-auto flex items-center gap-1">
        <button
          type="button"
          onClick={() =>
            onSave({
              name: name.trim(),
              markup,
              creditLimit: credit,
              active,
              inPromotion,
              rechargeThreshold: recharge,
              consumeThreshold: consume,
            })
          }
          disabled={busy}
          className="flex h-9 w-9 items-center justify-center rounded-control text-accent hover:bg-accent/10 disabled:opacity-50"
          aria-label="保存等级"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="flex h-9 w-9 items-center justify-center rounded-control text-danger/70 hover:bg-danger/10 hover:text-danger"
          aria-label="删除等级"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

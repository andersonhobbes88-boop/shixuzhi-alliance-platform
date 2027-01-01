"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Trash2, Upload, X, ShieldCheck, Image as ImageIcon } from "lucide-react";
import { notifyCompress } from "@/lib/image/compress-notice";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { centerToast } from "@/components/notify/center-toast";
import { ALL_ADMIN_PERMISSIONS, PERMISSION_LABELS } from "@/lib/auth/permission-meta";

export type AdminTemplate = {
  id: number;
  name: string;
  iconUrl?: string | null;
  description?: string;
  permissions: string[];
};

type Props = {
  onTemplatesChange?: (templates: AdminTemplate[]) => void;
};

export default function AdminTemplatesPanel({ onTemplatesChange }: Props) {
  const [templates, setTemplates] = useState<AdminTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<AdminTemplate | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/templates");
      const j = await r.json();
      const list = j && Array.isArray(j.data) ? j.data : [];
      setTemplates(list);
      onTemplatesChange?.(list);
    } catch {
      setTemplates([]);
      onTemplatesChange?.([]);
    }
  }, [onTemplatesChange]);

  useEffect(() => {
    load();
  }, [load]);

  const onDelete = async (t: AdminTemplate) => {
    const ok = await confirmDialog({ title: "删除权限模板", description: `确认删除权限模板「${t.name}」？不影响已授权管理员。`, actionText: "删除", danger: true });
    if (!ok) return;
    try {
      const r = await fetch("/api/admin/templates", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: t.id }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        centerToast({ kind: "err", message: j.error || "删除模板失败" });
        return;
      }
      load();
    } catch {
      centerToast({ kind: "err", message: "删除模板失败，请重试" });
    }
  };

  return (
    <div className="rounded-xl border border-border bg-surface/60 p-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <ShieldCheck className="h-4 w-4 text-primary" />
          管理员权限模板
        </h3>
        <button
          type="button"
          onClick={() =>
            setEditing({ id: 0, name: "", iconUrl: null, description: "", permissions: [] })
          }
          className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-3.5 w-3.5" />
          新增模板
        </button>
      </div>
      <p className="mt-1 text-xs text-ink-3">预设不同的管理员默认权限，授权时可直接选用或继续自定义。</p>

      {editing && (
        <TemplateForm
          key={editing.id}
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      {loading && <div className="mt-3 text-xs text-ink-3">加载中…</div>}

      {!loading && templates.length === 0 && (
        <button
          type="button"
          onClick={() =>
            setEditing({ id: 0, name: "", iconUrl: null, description: "", permissions: [] })
          }
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/40 bg-primary/5 p-3 text-xs font-medium text-primary hover:bg-primary/10"
        >
          <Plus className="h-3.5 w-3.5" />
          暂无模板，点击这里立即创建第一个模板
        </button>
      )}

      {templates.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {templates.map((t) => (
            <div
              key={t.id}
              className="flex items-center gap-2 rounded-lg border border-border bg-surface p-2"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[10px] text-muted-foreground">
                {t.iconUrl ? (
                  <img src={t.iconUrl} alt={t.name} className="h-full w-full object-cover" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-ink">{t.name}</div>
                <div className="truncate text-[11px] text-ink-3">
                  {t.permissions.length ? t.permissions.join("、") : "无权限"}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditing(t)}
                  className="rounded-md px-2 py-1 text-xs text-primary hover:bg-muted"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(t)}
                  className="rounded-md p-1 text-red-500 hover:bg-muted"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TemplateForm({
  initial,
  onClose,
  onSaved,
}: {
  initial: AdminTemplate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [desc, setDesc] = useState(initial.description ?? "");
  const [iconUrl, setIconUrl] = useState<string | null>(initial.iconUrl ?? null);
  const [permissions, setPermissions] = useState<string[]>(initial.permissions);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [selected, setSelected] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const ALL: string[] = [...ALL_ADMIN_PERMISSIONS];

  const readImage = useCallback((f: File) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(f.type)) {
      setErr("仅支持 PNG/JPG/WebP/GIF 图片");
      return;
    }
    if (f.size > 400 * 1024) {
      setErr("图标不能超过 400KB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setIconUrl(String(reader.result));
      setErr("");
    };
    reader.readAsDataURL(f);
  }, []);

  const onPaste = useCallback(
    (e: React.ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith("image/"));
      if (f) {
        e.preventDefault();
        readImage(f);
      }
    },
    [readImage],
  );

  const togglePerm = (p: string) =>
    setPermissions((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));

  const save = async () => {
    if (!name.trim()) {
      setErr("请填写模板名称");
      return;
    }
    setSaving(true);
    setErr("");
    const payload = { name: name.trim(), description: desc.trim(), iconUrl: iconUrl ?? null, permissions };
    try {
      const r = await fetch("/api/admin/templates", {
        method: initial.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(initial.id ? { ...payload, id: initial.id } : payload),
      });
      const j = await r.json();
      if (!r.ok) {
        setErr(j.error || "保存失败");
        setSaving(false);
        return;
      }
      notifyCompress(j);
      onSaved();
    } catch {
      setErr("保存失败，请重试");
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-primary/30 bg-surface p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm font-semibold text-ink">{initial.id ? "编辑模板" : "新增模板"}</div>
        <button type="button" onClick={onClose} className="rounded p-1 text-ink-3 hover:bg-muted">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        {/* 图标上传：单击选中、双击上传、粘贴、拖拽 */}
        <div className="flex flex-col items-center gap-1">
          <div
            className={`relative flex h-16 w-16 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 ${
              selected ? "border-primary ring-2 ring-primary/30" : "border-dashed border-border"
            }`}
            onClick={() => {
              setSelected(true);
              setErr("");
            }}
            onDoubleClick={() => fileRef.current?.click()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer?.files?.[0];
              if (f) readImage(f);
            }}
            onDragOver={(e) => e.preventDefault()}
            onPaste={onPaste}
            title="单击选中，双击上传（也支持粘贴/拖拽）"
          >
            {iconUrl ? (
              <img src={iconUrl} alt="icon" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon className="h-6 w-6 text-ink-3" />
            )}
            <span className="absolute bottom-0 inset-x-0 bg-black/50 py-0.5 text-center text-[9px] text-white">
              双击上传
            </span>
            {iconUrl && (
              <button
                type="button"
                className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"
                onClick={(e) => {
                  e.stopPropagation();
                  setIconUrl(null);
                }}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) readImage(f);
              e.target.value = "";
            }}
          />
          <span className="text-[10px] text-ink-3">单击选中 · 双击上传 · 可粘贴</span>
        </div>

        <div className="min-w-0 flex-1">
          <label className="block text-xs text-ink-3">模板名称</label>
          <input
            className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-primary"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：价格运营、回收专员"
          />
          <label className="mt-2 block text-xs text-ink-3">描述（可选）</label>
          <input
            className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-primary"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="说明该模板适用场景"
          />
        </div>
      </div>

      <div className="mt-3">
        <div className="mb-1 text-xs text-ink-3">默认权限（可多选）</div>
        <div className="flex flex-wrap gap-1.5">
          {ALL.map((p) => (
            <button
              key={p}
              type="button"
              title={PERMISSION_LABELS[p as keyof typeof PERMISSION_LABELS] ?? p}
              onClick={() => togglePerm(p)}
              className={`rounded-full px-2.5 py-1 text-xs transition ${
                permissions.includes(p)
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/70"
              }`}
            >
              {PERMISSION_LABELS[p as keyof typeof PERMISSION_LABELS] ?? p}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="mt-2 text-xs text-red-500">{err}</div>}

      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3 py-1.5 text-xs text-ink-3 hover:bg-muted"
        >
          取消
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
        >
          <Upload className="h-3.5 w-3.5" />
          {saving ? "保存中…" : "保存模板"}
        </button>
      </div>
    </div>
  );
}
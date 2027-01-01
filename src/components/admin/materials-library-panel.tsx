"use client";
import { previewImport } from "./preview-import";
import { FileDropInput } from "@/components/ui/file-drop-input";
import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { gameName } from "@/lib/ai/game-materials";
import { MaterialsAiImporter } from "./materials-ai-importer";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { notifyCompress } from "@/lib/image/compress-notice";

/** 材料库：原材料库 + 半成品库（T2.0~T8.4 全档参考截图，仅管理员）。
 * 单击选定（可 Ctrl/⌘+V 粘贴）、双击打开文件选择、支持拖拽上传。
 * 「收购范围」勾选控制材料回收是否收购对应品类（AI 识别同步按范围识别）。 */
const MAT_LABEL: Record<string, string> = { 木: "木料", 铁: "铁矿", 石: "石料", 棉: "棉料", 皮: "皮革" };
const SEMI_MAT_LABEL: Record<string, string> = { 木: "木半成品", 铁: "铁半成品", 石: "石半成品", 棉: "棉半成品", 皮: "皮半成品" };
const MAT_KEYS = ["木", "铁", "石", "棉", "皮"];

type LibKind = "raw" | "semi";

type MatImg = { material: string; tier: string; kind: string; imageUrl: string };

type ImgStore = Record<LibKind, Record<string, Record<string, string>>>;

function emptyStore(): ImgStore {
  return {
    raw: Object.fromEntries(MAT_KEYS.map((m) => [m, {}])),
    semi: Object.fromEntries(MAT_KEYS.map((m) => [m, {}])),
  };
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("图片读取失败"));
    r.readAsDataURL(file);
  });
}

export function MaterialsLibraryPanel({ canAi = false }: { canAi?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState<ImgStore>(emptyStore);
  const [libKind, setLibKind] = useState<LibKind>("raw");
  // 收购范围开关（保存到 app_settings，回收识别与计价按此生效）
  const [scope, setScope] = useState<{ acceptRaw: boolean; acceptSemi: boolean } | null>(null);
  const [scopeBusy, setScopeBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pending = useRef<{ material: string; tier: string } | null>(null);
  // 当前"选定"目标：单击选定（高亮，可直接 Ctrl/⌘+V 粘贴上传）；双击才打开文件选择
  const [selected, setSelected] = useState<{ material: string; tier: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/material-images");
      const data = await res.json();
      const store = emptyStore();
      for (const img of (data.data as MatImg[]) || []) {
        const kind: LibKind = img.kind === "semi" ? "semi" : "raw";
        if (!store[kind][img.material]) store[kind][img.material] = {};
        if (img.imageUrl) store[kind][img.material][img.tier] = img.imageUrl;
      }
      setImages(store);
    } catch {
      /* ignore */
    }
    try {
      const res = await fetch("/api/admin/recycle-scope");
      const data = await res.json();
      if (res.ok && data?.data) setScope({ acceptRaw: !!data.data.acceptRaw, acceptSemi: !!data.data.acceptSemi });
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // 选定后监听全局粘贴：直接把剪贴板图片传到选定格
  useEffect(() => {
    async function onGlobalPaste(ev: ClipboardEvent) {
      if (!selected) return;
      const target = ev.target as HTMLElement | null;
      // 正在输入框输入时不拦截
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const f = ev.clipboardData?.files?.[0];
      if (!f || !f.type.startsWith("image/")) return;
      ev.preventDefault();
      const url = await fileToDataUrl(f);
      await save(selected.material, selected.tier, url);
    }
    window.addEventListener("paste", onGlobalPaste);
    return () => window.removeEventListener("paste", onGlobalPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, libKind]);

  const save = async (material: string, tier: string, imageUrl: string) => {
    const token = await ensureSensitiveByPolicy("material.image", "上传材料参考图属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/material-images", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ material, tier, kind: libKind, imageUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || "保存失败");
      notifyCompress(data);
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const saveScope = async (next: { acceptRaw: boolean; acceptSemi: boolean }) => {
    if (!next.acceptRaw && !next.acceptSemi) {
      alert("至少需要收购一个品类（原材料或半成品）");
      return;
    }
    setScopeBusy(true);
    try {
      const token = await ensureSensitiveByPolicy("price.write", "调整收购范围影响回收识别与计价，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/recycle-scope", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify(next),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || "保存失败");
      setScope(next);
    } catch (e) {
      alert(e instanceof Error ? e.message : "保存失败");
    } finally {
      setScopeBusy(false);
    }
  };

  const selectCell = (material: string, tier: string) => {
    setSelected({ material, tier });
  };
  const openFilePicker = (material: string, tier: string) => {
    pending.current = { material, tier };
    setSelected({ material, tier });
    inputRef.current?.click();
  };
  const onFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    ev.target.value = "";
    if (!f || !pending.current) return;
    const { material, tier } = pending.current;
    pending.current = null;
    const url = await fileToDataUrl(f);
    await save(material, tier, url);
  };
  const onDrop = async (ev: React.DragEvent, material: string, tier: string) => {
    ev.preventDefault();
    const f = ev.dataTransfer?.files?.[0];
    if (!f) return;
    const url = await fileToDataUrl(f);
    await save(material, tier, url);
  };
  const onPaste = async (ev: React.ClipboardEvent, material: string, tier: string) => {
    const f = ev.clipboardData?.files?.[0];
    if (!f) return;
    const url = await fileToDataUrl(f);
    await save(material, tier, url);
  };
  const clear = (material: string, tier: string) => save(material, tier, "");

  const [notice,setNotice]=useState("");
  async function importLibrary(file:File){
    const token=await ensureSensitiveByPolicy("material.image","请验证图库导入权限");
    if(token===null)return;
    try{
      const fd=new FormData();fd.set("file",file);
      const res=await previewImport("/api/admin/material-images/excel",{method:"POST",body:fd,headers:token?{"X-Sensitive-Token":token}:{}});
      if(!res)return;
      const j=await res.json();
      setNotice(res.ok?"已更新 "+j.data.total+" 张图片":j.error);
      if(res.ok)await load();
    }catch{setNotice("导入失败，请核对模板")}
  }
  const current = images[libKind];

  return (
    <div className="space-y-5">
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <a className="btn-secondary" href="/api/admin/material-images/excel">导出材料图库</a>
        <FileDropInput accept=".xlsx" triggerLabel="导入图库 · 预览" onChange={file=>void importLibrary(file)} />
        <span className="text-sm text-ink-3" role="status">{notice || "本站图库模板含原料及半成品图片，空图保留原值。"}</span>
      </div>
      {/* 收购范围：勾选后材料回收开放对应品类，AI 识别同步按范围识别 */}
      <div className="card space-y-3 p-5">
        <div>
          <h2 className="text-[16px] font-semibold">收购范围</h2>
          <p className="mt-1 text-[12.5px] text-ink-2">
            勾选后材料回收即开放对应品类：AI 识别只识别并计价已勾选的品类，未勾选的不识别、不可提交。
            仅勾选半成品时只识别半成品；同时勾选则两类都可识别收购。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13.5px]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={scope?.acceptRaw ?? true}
              disabled={scopeBusy || !scope}
              onChange={(e) => saveScope({ acceptRaw: e.target.checked, acceptSemi: scope?.acceptSemi ?? false })}
            />
            收购原材料
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13.5px]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={scope?.acceptSemi ?? false}
              disabled={scopeBusy || !scope}
              onChange={(e) => saveScope({ acceptRaw: scope?.acceptRaw ?? true, acceptSemi: e.target.checked })}
            />
            收购半成品
          </label>
          <span className="text-[11.5px] text-ink-3">
            当前生效：{(scope?.acceptRaw ?? true) && "原材料"}{(scope?.acceptRaw ?? true) && (scope?.acceptSemi ?? false) && " + "}
            {(scope?.acceptSemi ?? false) && "半成品"}
            {!(scope?.acceptRaw ?? true) && !(scope?.acceptSemi ?? false) ? "未开启" : ""}
          </span>
        </div>
      </div>

      <div className="card space-y-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[16px] font-semibold">{libKind === "semi" ? "半成品库" : "原材料库"}</h2>
              <div className="inline-flex rounded-lg border border-line bg-black/[0.02] p-0.5">
                {(["raw", "semi"] as LibKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLibKind(k)}
                    className={`h-7 rounded-md px-3 text-[12px] font-medium transition-colors ${
                      libKind === k ? "bg-accent text-accent-fg" : "text-ink-2 hover:text-ink-1"
                    }`}
                  >
                    {k === "semi" ? "半成品库" : "原材料库"}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-1 text-[12.5px] text-ink-2">
              {libKind === "semi"
                ? "上传 T2.0~T8.4 各档半成品参考截图（5 材料 × 27 档），用于收购半成品时 AI 识别对照。"
                : "每个原材料的每个档位（T3.0/T5.0/T5.1/T5.2 等）维护专属参考截图，用于材料识别。"}
              <span className="font-medium text-ink-1">单击格子=选定（再 Ctrl/⌘+V 粘贴图片），双击=打开文件选择上传</span>，也支持直接拖拽文件到格子。
            </p>
          </div>
          <div className="flex items-center gap-3">
            {selected && (
              <span className="rounded-pill bg-accent/10 px-2.5 py-1 text-[11.5px] text-accent">
                已选定{" "}
                {`${gameName(selected.material, selected.tier, libKind)}（${libKind === "semi" ? SEMI_MAT_LABEL[selected.material] : selected.material}·${selected.tier}）`}
                ，可粘贴图片
              </span>
            )}
            {canAi && <MaterialsAiImporter onSaved={load} />}
            <button type="button" onClick={load} className="btn-ghost text-[12px]" disabled={busy}>
              刷新
            </button>
          </div>
        </div>
        <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
        {MAT_KEYS.map((key) => (
          <div key={key} className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-black/[0.05] text-[11px] text-ink-2">
                {key}
              </span>
              {(libKind === "semi" ? SEMI_MAT_LABEL : MAT_LABEL)[key]}
              <span className="text-[11px] font-normal text-ink-3">{MATERIAL_TIERS.length} 个档位</span>
              <span className="text-[11px] font-normal text-ink-3">
                游戏名：{[2, 3, 4, 5, 6, 7, 8].map((g) => gameName(key, `T${g}.0`, libKind)).join("/")}
              </span>
            </h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-2">
              {MATERIAL_TIERS.map((tier) => {
                const url = current[key]?.[tier];
                return (
                  <div
                    key={tier}
                    role="button"
                    tabIndex={0}
                    title={`单击选定 ${gameName(key, tier, libKind)}（${libKind === "semi" ? SEMI_MAT_LABEL[key] : key}·${tier}）（可粘贴）；双击上传文件`}
                    onClick={() => selectCell(key, tier)}
                    onDoubleClick={() => openFilePicker(key, tier)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter") openFilePicker(key, tier);
                    }}
                    onDrop={(ev) => onDrop(ev, key, tier)}
                    onPaste={(ev) => onPaste(ev, key, tier)}
                    onDragOver={(ev) => ev.preventDefault()}
                    className={`group relative aspect-square cursor-pointer overflow-hidden rounded-control border bg-black/[0.03] transition-colors ${
                      selected?.material === key && selected?.tier === tier
                        ? "border-accent ring-2 ring-accent/40"
                        : "border-line-soft hover:border-accent/60"
                    }`}
                  >
                    {url ? (
                      <>
                        <img src={url} alt={`${key} ${tier}`} className="block h-full w-full object-cover object-center" />
                        <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 py-0.5 text-center text-[9px] font-medium text-white">
                          {gameName(key, tier, libKind)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            clear(key, tier);
                          }}
                          className="absolute right-0 top-0 rounded-bl-md bg-danger/85 p-1 text-white opacity-0 transition-opacity hover:opacity-100"
                          aria-label={`删除 ${key} ${tier} 图`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-ink-3">
                        <ImagePlus className="h-4 w-4" />
                        <span className="max-w-full truncate px-0.5 text-[9px] leading-tight" title={tier}>
                          {gameName(key, tier, libKind)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

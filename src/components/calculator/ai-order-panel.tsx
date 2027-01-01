"use client";
import {recognitionFetch} from "@/lib/ui/recognition";
import {searchNames} from "@/lib/catalog/lookup";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import {
  Sparkles,
  ImagePlus,
  FileUp,
  Mic,
  Loader2,
  Search,
  AlertTriangle,
  CheckCircle2,
  ShoppingBasket,
  UploadCloud,
  X,
} from "lucide-react";
import type { Equipment, EquipmentLevel } from "@/lib/calc/types";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";
import type { ParsedOrderItem } from "@/lib/parse/fuzzy-match";
import type { QuoteLine } from "@/lib/calc/cart";
import { fetchQuotes } from "@/lib/quote-client";

interface Props {
  equipment: Equipment[];
  isAdmin: boolean;
  loggedIn: boolean;
  onAdd: (rows: { equipmentId: number; level: EquipmentLevel; quantity: number; line: QuoteLine }[]) => void;
  onGoCart: () => void;
}

interface DraftRow extends Omit<ParsedOrderItem, "level" | "equipmentId"> {
  key: string;
  level: EquipmentLevel | null;
  equipmentId: number | null;
}

const EXAMPLES = ["帮我买5件平八的转转斧", "2把T7.2断罪斧", "来3件北境鞋 T6.1", "打造P7远征甲", "平7北境头来2件"];

// 非管理员上传文件大小上限 2MB
const NON_ADMIN_MAX_BYTES = 2 * 1024 * 1024;

export function AiOrderPanel({ equipment, isAdmin, loggedIn, onAdd, onGoCart }: Props) {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [imageName, setImageName] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // 录单草稿持久化：粘贴的长文本与解析出的草稿行在刷新/返回后不丢失
  useEffect(() => {
    try {
      const raw = localStorage.getItem("guild_ai_order_draft");
      if (!raw) return;
      const parsed = JSON.parse(raw) as { text?: unknown; rows?: unknown };
      if (typeof parsed.text === "string") setText(parsed.text);
      if (Array.isArray(parsed.rows)) {
        setRows(
          parsed.rows.filter(
            (r): r is DraftRow =>
              !!r && typeof r === "object" && typeof (r as DraftRow).key === "string" && typeof (r as DraftRow).equipmentName === "string",
          ),
        );
      }
    } catch {
      // 草稿损坏时静默丢弃
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("guild_ai_order_draft", JSON.stringify({ text, rows }));
    } catch {
      // 存储不可用时忽略
    }
  }, [text, rows]);

  async function recognize(payload: {
    text?: string;
    image?: string;
    audio?: string;
    fileBase64?: string;
    fileMime?: string;
    fileName?: string;
  },cloud=false) {
    setLoading(true);
    setError(null);
    try {
      const res = await (payload.text&&!cloud?fetch:recognitionFetch)("/api/parse-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        data?: {
          items: {
            equipmentId: number | null;
            equipmentName: string;
            level: string | null;
            pLevel?: number | null;
            autoMatched?: boolean;
            note?: string | null;
            quantity: number;
            matched: boolean;
          }[];
          usedAi: boolean;
        };
        error?: string;
      };
      if (!res.ok || !json.data) {
        setError(json.error ?? "识别失败，请换种说法或手动选装备");
        return;
      }
      setFallback(!json.data.usedAi);
      const drafts: DraftRow[] = json.data.items.map((it, i) => ({
        key: `${Date.now()}-${i}`,
        equipmentId: it.equipmentId,
        equipmentName: it.equipmentName,
        level: (it.level as EquipmentLevel | null) ?? null,
        pLevel: it.pLevel ?? undefined,
        levelExplicit: it.autoMatched ? false : undefined,
        note: it.note ?? undefined,
        quantity: it.quantity,
        confidence: it.matched ? "high" : "low",
        candidates: [],
      }));
      setRows(drafts);
      if (drafts.length === 0) setError("没有识别出任何装备，请补充装备名和等级");
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }

  function checkSize(file: File | Blob): boolean {
    if (!isAdmin && file.size > NON_ADMIN_MAX_BYTES) {
      setError("文件不能超过 2MB，请压缩后再上传（如需更大额度请联系铁铁）");
      return false;
    }
    return true;
  }

  /** 未登录仅允许文字识别，截图/文件/语音均需登录 */
  function ensureLoggedIn(feature: string): boolean {
    if (loggedIn) return true;
    setError(`${feature}需先登录会员账号，未登录仅支持文字识别`);
    return false;
  }

  async function handleImage(file: File | Blob, name?: string) {
    if (!ensureLoggedIn("上传截图")) return;
    if (!checkSize(file)) return;
    setImageName(name ?? "截图");
    setFileName(null);
    const dataUrl = await fileToDataUrl(file);
    await recognize({ image: dataUrl, text: text.trim() || undefined });
  }

  /** 上传 Excel/Word/PDF 等文档，交给服务端解析后再识别 */
  async function handleFile(file: File, name?: string) {
    if (!ensureLoggedIn("上传文件")) return;
    if (!checkSize(file)) return;
    setFileName(name ?? file.name);
    setImageName(null);
    const b64 = await fileToBase64(file);
    await recognize({
      text: text.trim() || undefined,
      fileBase64: b64,
      fileMime: file.type || "application/octet-stream",
      fileName: name ?? file.name,
    });
  }

  /** 粘贴图片（截图后 Ctrl/Cmd+V）或文档直接识别 */
  async function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    const items = Array.from(e.clipboardData?.items ?? []);
    const item = items.find((it) => it.type.startsWith("image/") || !it.type.startsWith("text/"));
    if (!item) return;
    e.preventDefault();
    const file = item.getAsFile();
    if (!file) return;
    if (item.type.startsWith("image/")) await handleImage(file, file.name || "粘贴截图");
    else await handleFile(file, file.name || "粘贴文档");
  }

  /** 拖拽文件进录入框直接识别 */
  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type.startsWith("image/")) await handleImage(file, file.name);
    else await handleFile(file, file.name);
  }
  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
  }

  async function toggleVoice() {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!ensureLoggedIn("语音录入")) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      chunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" });
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = String(reader.result);
          const b64 = dataUrl.split(",")[1];
          await recognize({ text: text.trim() || undefined, audio: b64 });
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      setRecording(true);
    } catch {
      setError("无法访问麦克风，请检查浏览器权限");
    }
  }

  function patchRow(key: string, patch: Partial<DraftRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch, ...(patch.quantity?{note:undefined}:{}) } : r)));
  }
  function removeRow(key: string) {
    setRows((prev) => prev.filter((r) => r.key !== key));
  }

  const [check,setCheck]=useState<{rows:DraftRow[];lines:Map<string,QuoteLine>;error?:string}>()
  useEffect(()=>{
    let active=true
    const items=rows.filter(r=>r.equipmentId&&r.level)
    if(!items.length)return
    const t=setTimeout(()=>{
      void fetchQuotes(items.map(r=>({equipmentId:r.equipmentId!,level:r.level!,quantity:r.quantity}))).then(q=>{
        if(active)setCheck({rows,lines:new Map(items.map((r,i)=>[r.key,q.lines[i]]))})
      }).catch(()=>{if(active)setCheck({rows,lines:new Map(),error:"暂无法核价，请重试"})})
    },180)
    return ()=>{active=false;clearTimeout(t)}
  },[rows])
  const verified=check?.rows===rows?check:undefined
  const validRows=rows.filter(r=>{const q=verified?.lines.get(r.key);return q&&!q.saleBlocked&&!q.notReady&&q.pricePerUnit>0})
  const pendingRows=rows.filter(r=>!validRows.includes(r))

  async function addValid() {
    if (validRows.length === 0) return;
    try {
    const quotes = await fetchQuotes(
      validRows.map((r) => ({
        equipmentId: r.equipmentId!,
        level: r.level!,
        quantity: r.quantity,
      })),
    );
    // 命中销售档位限制（采集非 .0 / 普通 .0）或材料未维护的行不加入打造申请
    const bad = quotes.lines.find((l) => l.saleBlocked || l.notReady);
    if (bad) {
      setError(
        bad.saleBlocked
          ? (bad.saleBlockReason ?? "存在不在销售档位的装备，请修改档位")
          : "存在材料市价未维护的装备，无法加入打造申请，请删除或联系铁铁补充原材料价格",
      );
      return;
    }
    onAdd(
      validRows.map((r, i) => ({
        equipmentId: r.equipmentId!,
        level: r.level!,
        quantity: r.quantity,
        line: quotes.lines[i],
      })),
    );
    setRows(pendingRows);
    } catch {setError("无法复核报价，请稍后重试")}
  }

  return (
    <div className="mx-auto max-w-none space-y-4">
      <div
        className={`card p-5 transition-colors ${dragOver ? "border-accent bg-accent-soft/60" : ""}`}
        onPaste={(e) => void handlePaste(e)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={handleDragLeave}
        onDrop={(e) => void handleDrop(e)}
      >
        <p className="field-label mb-2 flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-accent" /> 口语化打造需求
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder="例如：来 2 把 T7.2 断罪斧，3 件 T6.1 远征甲…"
          className="input resize-none leading-relaxed"
        />

        <div className="draft-actions mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => recognize({ text: text.trim() })}
            disabled={loading || !text.trim()}
            className="btn-primary disabled:opacity-50"
          >
            {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
            AI 识别
          </button>

          <label className={`btn-secondary ${loggedIn ? "cursor-pointer" : "pointer-events-none opacity-45"}`} title={loggedIn ? undefined : "请先登录后再上传截图"}>
            <ImagePlus className="mr-1.5 h-4 w-4" />
            上传截图
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={!loggedIn}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImage(f);
                e.target.value = "";
              }}
            />
          </label>

          <label className={`btn-secondary ${loggedIn ? "cursor-pointer" : "pointer-events-none opacity-45"}`} title={loggedIn ? undefined : "请先登录后再上传文件"}>
            <FileUp className="mr-1.5 h-4 w-4" />
            上传文件<span className="hidden sm:inline">(Excel/Word)</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.docx,.doc,.pdf,.txt"
              className="hidden"
              disabled={!loggedIn}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
                e.target.value = "";
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => void toggleVoice()}
            disabled={!loggedIn}
            title={loggedIn ? undefined : "请先登录后再使用语音录入"}
            className={`${recording ? "btn-danger" : "btn-secondary"} ${loggedIn ? "" : "opacity-45"}`}
          >
            <Mic className={`mr-1.5 h-4 w-4 ${recording ? "animate-pulse" : ""}`} />
            {recording ? "停止录音（点此识别）" : "语音录入"}
          </button>

          {imageName && !loading && (
            <span className="flex items-center gap-1 text-[12px] text-ink-3">
              <UploadCloud className="h-3.5 w-3.5" />
              已识别截图：{imageName}
              <button type="button" aria-label="清除截图" onClick={() => setImageName(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
          {fileName && !loading && (
            <span className="flex items-center gap-1 text-[12px] text-ink-3">
              <UploadCloud className="h-3.5 w-3.5" />
              已识别文件：{fileName}
              <button type="button" aria-label="清除文件" onClick={() => setFileName(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
        </div>

        {dragOver && (
          <p className="mt-3 flex items-center justify-center gap-1.5 rounded-control border border-dashed border-accent bg-accent-soft/60 py-3 text-[13px] font-medium text-accent">
            <UploadCloud className="h-4 w-4" /> 松开即可识别该截图或文档
          </p>
        )}

        <p className="mt-2 flex flex-wrap items-center gap-1 text-[11.5px] text-ink-3">
          <UploadCloud className="h-3.5 w-3.5" aria-hidden />
          {loggedIn ? (
            "可直接粘贴（Ctrl/Cmd+V）、拖拽截图或表格文档到本框识别；也支持语音录入"
          ) : (
            <>
              未登录仅支持文字识别；
              <a href="/login" className="font-medium text-accent hover:underline">
                登录会员
              </a>
              后可使用上传截图、文件与语音录入
            </>
          )}
        </p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setText(ex)}
              className="rounded-pill bg-black/[0.05] px-3 py-1 text-[12px] text-ink-2 transition-colors hover:bg-black/10"
            >
              {ex}
            </button>
          ))}
        </div>

        {fallback && (
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-ink-3">
            <AlertTriangle className="h-3.5 w-3.5 text-warning" />
            已按装备库和档位规则识别，请核对草稿。{text.trim()&&<button type="button" className="shrink-0 text-accent" disabled={loading} onClick={()=>recognize({text:text.trim()},true)}>云端补识别</button>}
          </p>
        )}
        {error && (
          <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-danger">
            <AlertTriangle className="h-3.5 w-3.5" />
            {error}
          </p>
        )}
      </div>

      {rows.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-[13px] font-semibold">
              识别草稿<span className="block text-[12px] font-normal text-ink-2 sm:ml-2 sm:inline">{validRows.length} 项可加入 · {pendingRows.length} 项待确认</span>
            </p>
            <button
              type="button"
              onClick={() => void addValid()}
              disabled={validRows.length === 0}
              className="btn-primary disabled:opacity-50"
            >
              <ShoppingBasket className="mr-1.5 h-4 w-4" />
              加入打造申请
            </button>
          </div>

          {rows.map((row) => (
            <DraftCard
              key={row.key}
              line={verified?.lines.get(row.key)}
              failed={!!verified?.error}
              row={row}
              equipment={equipment}
              onChange={(patch) => patchRow(row.key, patch)}
              onRemove={() => removeRow(row.key)}
            />
          ))}

          <div className="pt-1">
            <button type="button" onClick={onGoCart} className="text-[13px] font-medium text-accent hover:underline">
              前往打造申请核对结算 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function DraftCard({
  line,failed,row,
  equipment,
  onChange,
  onRemove,
}: {
  line?: QuoteLine;failed:boolean;row: DraftRow;
  equipment: Equipment[];
  onChange: (patch: Partial<DraftRow>) => void;
  onRemove: () => void;
}) {
  const matched = row.equipmentId !== null && row.level !== null;
  return (
    <div
      className={`rounded-card border p-4 shadow-card ${
        matched ? "border-line-soft bg-white" : "border-warning/30 bg-warning/[0.06]"
      }`}
    >
      <div className="draft-fields">
        <EquipmentSearch
          equipment={equipment}
          value={row.equipmentId}
          rawName={row.equipmentName}
          onChange={(id) => onChange({ equipmentId: id,note:undefined })}
        />
        <LevelSelect
          value={row.level}
          placeholder={row.pLevel ? `P${row.pLevel} 待选档` : undefined}
          onChange={(lv) => onChange({ level: lv, pLevel: undefined, levelExplicit: true, note: undefined })}
        />
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="减少数量"
            onClick={() => onChange({ quantity: Math.max(1, row.quantity - 1) })}
            className="flex h-9 w-9 items-center justify-center rounded-control bg-black/5 text-[16px] hover:bg-black/10"
          >
            −
          </button>
          <input
            type="number"
            min={1} aria-label="数量"
            value={row.quantity}
            onChange={(e) => onChange({ quantity: Math.max(1, Math.floor(Number(e.target.value)) || 1) })}
            className="h-9 w-16 rounded-control border border-line bg-white text-center text-[14px] tabular-nums outline-none focus:border-accent"
          />
          <button
            type="button"
            aria-label="增加数量"
            onClick={() => onChange({ quantity: row.quantity + 1 })}
            className="flex h-9 w-9 items-center justify-center rounded-control bg-black/5 text-[16px] hover:bg-black/10"
          >
            +
          </button>
        </div>
        <button
          type="button"
          aria-label="删除该行"
          onClick={onRemove}
          className="ml-auto flex h-8 w-8 items-center justify-center rounded-control text-ink-3 hover:bg-danger/10 hover:text-danger"
        >
          <TrashIcon />
        </button>
      </div>
      {line&&!line.notReady&&<p className="num mt-2 text-sm text-accent [overflow-wrap:anywhere]">单价 {line.pricePerUnit.toLocaleString("zh-CN")} · 合计 {line.priceTotal.toLocaleString("zh-CN")} 银币</p>}
      <div className="mt-2 flex items-center gap-1 text-[12px] [overflow-wrap:anywhere]">
        {matched&&!line?(failed?<button className="text-warning" onClick={()=>onChange({})}>核价失败，点击重试</button>:"正在核对价格与供货…"):line?.saleBlocked||line?.notReady||line&&line.pricePerUnit<=0?<span className="text-warning">{line.saleBlocked?line.saleBlockReason:"当前档位需询价，请更换档位或联系管理员"}</span>:line?.delay?<span className="text-warning">{line.delay}，可提交申请并确认交期</span>:matched ? (
          <span className="flex items-center gap-1 text-success">
            <CheckCircle2 className="h-3.5 w-3.5" /> 已匹配，可加入打造申请
          </span>
        ) : (
          <span className="flex items-start gap-1 text-warning [&>svg]:shrink-0">
            <AlertTriangle className="h-3.5 w-3.5" />
            {row.equipmentId === null
              ? `未找到装备「${row.equipmentName}」，请搜索选择`
              : row.pLevel
                ? `用户要 P${row.pLevel} 装备，请选择具体档位`
                : "请选择装备等级"}
          </span>
        )}
      </div>
      {row.note && (
        <p className={`mt-1 text-[12px] ${matched ? "text-ink-3" : "text-warning"}`}>{row.note}</p>
      )}
    </div>
  );
}

function EquipmentSearch({
  equipment,
  value,
  rawName,
  onChange,
}: {
  equipment: Equipment[];
  value: number | null;
  rawName: string;
  onChange: (id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const selected = useMemo(() => equipment.find((e) => e.id === value), [equipment, value]);
  const results = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const list = kw
      ? equipment.filter(
          (e) =>
            (e.display_name || e.name).toLowerCase().includes(kw) ||
            e.name.toLowerCase().includes(kw) ||
            searchNames(e).some(name=>name.toLowerCase().includes(kw)),
        )
      : equipment;
    return list.slice(0, 8);
  }, [equipment, q]);

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 w-full items-center gap-2 rounded-control border border-line bg-white px-3 text-left text-[14px] outline-none focus:border-accent"
      >
        <Search className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
        <span className={'min-w-0 truncate ' + (selected ? "font-medium" : "text-ink-3")} title={selected ? selected.display_name || selected.name : rawName}>
          {selected ? selected.display_name || selected.name : rawName ? `点此搜索：${rawName}` : "搜索装备"}
        </span>
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-card border border-line-soft bg-white p-2 shadow-pop">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="输入装备名 / 系列名搜索"
            className="input mb-1.5 h-9"
          />
          <div className="max-h-[min(15rem,40dvh)] overflow-y-auto overscroll-contain">
            {results.length === 0 && <p className="px-2 py-3 text-center text-[12.5px] text-ink-3">无匹配装备</p>}
            {results.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => {
                  onChange(e.id);
                  setOpen(false);
                  setQ("");
                }}
                className="flex w-full items-center justify-between rounded-control px-2.5 py-2 text-left text-[13px] hover:bg-black/5"
              >
                <span>{e.display_name || e.name}</span>
                <span className="text-[11px] text-ink-3">{e.category}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function LevelSelect({
  value,
  onChange,
  placeholder,
}: {
  value: EquipmentLevel | null;
  onChange: (lv: EquipmentLevel) => void;
  placeholder?: string;
}) {
  return (
    <select aria-label="装备档位"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value as EquipmentLevel)}
      className={`h-10 rounded-control border bg-white px-3 text-[14px] tabular-nums outline-none focus:border-accent ${
        value ? "border-line font-medium" : "border-warning/50 text-warning"
      }`}
    >
      <option value="" disabled>
        {placeholder ?? "选择等级"}
      </option>
      {EQUIPMENT_LEVELS.map((lv) => (
        <option key={lv} value={lv}>
          {lv}
        </option>
      ))}
    </select>
  );
}

function TrashIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

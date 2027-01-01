"use client";
import { previewImport } from "./preview-import";

import { useState } from "react";
import { Download, ShieldAlert, X } from "lucide-react";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { FileDropInput } from "@/components/ui/file-drop-input";

interface Props {
  kind: "materials" | "artifacts";
  onImported: () => void;
}

export function PriceExcelBar({ kind, onImported }: Props) {
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [denied, setDenied] = useState(false);

  function downloadAll() {
    window.location.href = `/api/admin/prices/excel?type=${kind}`;
  }

  async function handleFile(file: File) {
    setUploading(true);
    setMsg(null);
    try {
      const token = await ensureSensitiveByPolicy("price.excel", "价格表 Excel 导入属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const fd = new FormData();
      fd.append("file", file);
      const res = await previewImport(`/api/admin/prices/excel?type=${kind}`, {
        method: "POST",
        body: fd,
        headers: token ? { "X-Sensitive-Token": token } : undefined,
      });
      if (!res) return;
      const json = (await res.json()) as {
        data?: { imported: number; updated?: number; skipped?: string[] };
        error?: string;
      };
      if (res.status === 401 || res.status === 403) {
        setDenied(true);
        return;
      }
      if (!res.ok) {
        setMsg({ kind: "err", text: json.error ?? "导入失败" });
      } else {
        const skipped = json.data?.skipped?.length ?? 0;
        setMsg({
          kind: "ok",
          text: `已自动匹配并导入 ${json.data?.imported ?? 0} 项${skipped ? `，跳过 ${skipped} 项` : ""}`,
        });
        onImported();
      }
    } catch {
      setMsg({ kind: "err", text: "网络错误，导入失败" });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={downloadAll} className="btn-secondary !h-9 !px-3.5 !text-[12.5px]">
        <Download className="mr-1.5 h-3.5 w-3.5" />
        导出 Excel
      </button>
      <FileDropInput
        onChange={(f) => void handleFile(f)}
        triggerLabel="导入 Excel（先预览）"
        accept=".xlsx,.xls"
        disabled={uploading}
        loading={uploading}
      />
      {msg && (
        <span className={`text-[12.5px] ${msg.kind === "ok" ? "text-success" : "text-danger"}`}>{msg.text}</span>
      )}

      {denied && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 p-4 sm:p-5" onClick={() => setDenied(false)}>
          <div
            className="animate-rise my-auto max-h-[92vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-6 text-center shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-warning/15 text-warning">
              <ShieldAlert size={24} />
            </div>
            <h3 className="text-[16px] font-semibold">无权限</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
              导入 / 导出仅管理员及被授予权限的用户可使用。如需开通，请联系铁铁。
            </p>
            <button
              type="button"
              onClick={() => setDenied(false)}
              className="btn-primary mt-5 w-full py-2.5 text-[14px]"
            >
              我知道了
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => setDenied(false)}
              className="absolute right-4 top-4 rounded-lg p-1 text-ink-3 hover:bg-black/5"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

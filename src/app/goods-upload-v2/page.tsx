"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImageUp, CheckCircle2, Loader2, XCircle } from "lucide-react";

type Status = "idle" | "uploading" | "done" | "error" | "hint";

interface UploadState {
  status: Status;
  message: string;
}

// 品货补图上传页 v2。双通道设计：
//   方式A（保底，纯 HTML 表单，不依赖任何 JS）：选文件 → 点「开始上传」→ 整页跳转后接口 303 回本页带结果。
//   方式B（快捷，JS 增强）：拖图到本页任意位置 / 截图后 Ctrl+V，自动上传。
//   页面顶部版本徽标用于确认浏览器加载的是新版（旧标签页 HMR 断连曾导致用户一直停留在旧版）。
export default function GoodsUploadV2Page() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const busyRef = useRef(false);
  const [over, setOver] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [state, setState] = useState<UploadState>({ status: "idle", message: "" });

  const upload = useCallback(async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(f.name));
    if (!imgs.length) return;
    if (busyRef.current) { setState({ status: "error", message: "正在上传中，请稍候再操作" }); return; }
    busyRef.current = true;
    setState({ status: "uploading", message: `正在上传 ${imgs.length} 张图片…` });
    try {
      const fd = new FormData();
      for (const f of imgs) fd.append("files", f);
      const res = await fetch("/api/tmp-upload-goods", {
        method: "POST",
        body: fd,
        headers: { Accept: "application/json" },
      });
      const j = await res.json();
      if (j.ok) {
        const ok = j.saved as string[];
        setSaved((prev) => [...prev, ...ok]);
        setState({ status: "done", message: `上传成功，已落盘 ${ok.length} 张${j.failed?.length ? `；失败: ${(j.failed as string[]).join("；")}` : ""}` });
      } else {
        setState({ status: "error", message: j.error || (j.failed as string[] | undefined)?.join("；") || "上传失败" });
      }
    } catch (e) {
      setState({ status: "error", message: `上传失败: ${String(e)}` });
    } finally {
      busyRef.current = false;
    }
  }, []);

  // 表单跳转回来的结果参数（方式A）：读 URL → 显示 → 清掉参数
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const ok = sp.get("ok");
    if (ok !== null) {
      setState({
        status: Number(ok) > 0 ? "done" : "error",
        message: `表单上传完成：成功 ${ok} 张${sp.get("fail") ? `，失败 ${sp.get("fail")} 张` : ""}`,
      });
      window.history.replaceState({}, "", "/goods-upload-v2");
    }
  }, []);

  // 全窗口拖拽兜底：任意位置拖入图片都自动上传（dragover 必须 preventDefault，否则浏览器会导航打开图片）
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      setOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) {
        void upload(files);
        return;
      }
      setState({
        status: "error",
        message: "拖入的内容里没有图片文件——从聊天窗口直接拖图，浏览器经常拿不到数据。请先把图片另存到电脑再拖入，或用上方「选文件上传」。",
      });
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [upload]);

  // 全窗口粘贴兜底：图片文件 / data URI / http 链接 三种来源
  useEffect(() => {
    const handler = (e: ClipboardEvent) => {
      const cd = e.clipboardData;
      if (!cd) return;
      const files: File[] = [];
      for (const it of Array.from(cd.items)) {
        if (it.kind === "file" && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        void upload(files);
        return;
      }
      const probe = `剪贴板检测到类型: ${Array.from(cd.types).join(", ") || "（空）"}`;
      const html = cd.getData("text/html") || "";
      const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
      const src = m?.[1];
      if (src?.startsWith("data:image/")) {
        const f = dataUrlToFile(src);
        if (f) { e.preventDefault(); void upload([f]); return; }
      }
      if (src && /^https?:\/\//.test(src)) {
        e.preventDefault();
        void (async () => {
          try {
            const r = await fetch(src);
            const b = await r.blob();
            await upload([new File([b], "pasted-image.png", { type: b.type || "image/png" })]);
          } catch {
            setState({ status: "error", message: `图片链接拉取失败（${probe}）。请改用截图后 Ctrl+V，或用上方「选文件上传」。` });
          }
        })();
        return;
      }
      e.preventDefault();
      setState({
        status: "error",
        message: `粘贴里取不到图片字节（${probe}）。聊天窗口里「复制图片」浏览器经常拿不到数据——请用截图工具截屏后 Ctrl+V，或用上方「选文件上传」。`,
      });
    };
    window.addEventListener("paste", handler);
    return () => window.removeEventListener("paste", handler);
  }, [upload]);

  return (
    <main style={{ minHeight: "100vh", background: "#16120c", color: "#e8dcc0", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ width: "100%", maxWidth: 560, background: "#221a10", border: "1px solid #4a3a22", borderRadius: 12, padding: 28 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
          <h1 style={{ fontSize: 18, margin: 0 }}>品货补图上传</h1>
          <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "#b8860b", color: "#16120c", fontWeight: 700 }}>v2</span>
        </div>
        <p style={{ fontSize: 12, color: "#a89468", margin: "0 0 16px" }}>
          打开后请确认右上角有 <b style={{ color: "#d8b96a" }}>v2</b> 徽标；若不是本样式，按 Ctrl+F5 强制刷新。
        </p>

        {/* 方式A：纯 HTML 表单保底（不依赖 JS，绝不会失效） */}
        <section style={{ border: "1px solid #4a3a22", borderRadius: 10, padding: 16, marginBottom: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>方式一 · 选文件上传（最稳）</div>
          <form action="/api/tmp-upload-goods" method="POST" encType="multipart/form-data" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <input
              type="file"
              name="files"
              accept="image/png,image/jpeg,image/webp"
              multiple
              required
              style={{ fontSize: 12, color: "#e8dcc0", maxWidth: 320 }}
            />
            <button
              type="submit"
              style={{ padding: "8px 18px", background: "#b8860b", color: "#fff", border: "none", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            >
              开始上传
            </button>
          </form>
          <div style={{ fontSize: 11, color: "#a89468", marginTop: 8 }}>选好图点「开始上传」，页面会自动跳回并显示结果。</div>
        </section>

        {/* 方式B：拖拽 / 粘贴（JS 增强） */}
        <section
          role="button"
          tabIndex={0}
          aria-label="快捷上传（拖拽或 Ctrl+V 粘贴，自动上传）"
          onClick={() => {
            setState({ status: "hint", message: "已选中：可直接 Ctrl+V 粘贴图片。" });
          }}
          onDoubleClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          style={{
            border: `2px dashed ${over ? "#b8860b" : "#5a4a2a"}`,
            background: over ? "rgba(184,134,11,0.12)" : "rgba(0,0,0,0.15)",
            borderRadius: 10,
            padding: "30px 20px",
            textAlign: "center",
            cursor: "pointer",
            outline: "none",
            transition: "border-color 0.15s, background 0.15s",
          }}
        >
          <ImageUp size={28} style={{ color: over ? "#b8860b" : "#7a6a45", marginBottom: 8 }} />
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>
            {over ? "松手即上传（整页任意位置均可）" : "方式二 · 快捷：图片拖到本页任意位置 / 截图后 Ctrl+V"}
          </div>
          <div style={{ fontSize: 11, color: "#a89468", marginTop: 6 }}>自动上传，无需点按钮；单击选中可粘贴，双击打开文件选择</div>
        </section>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void upload(files);
          }}
        />

        {state.status !== "idle" && (
          <div
            style={{
              marginTop: 14,
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              fontSize: 13,
              lineHeight: 1.6,
              padding: "10px 12px",
              borderRadius: 8,
              background: state.status === "done" ? "rgba(110,160,80,0.12)" : state.status === "error" ? "rgba(180,70,50,0.14)" : state.status === "hint" ? "rgba(90,130,180,0.10)" : "rgba(184,134,11,0.10)",
              color: state.status === "done" ? "#9ec786" : state.status === "error" ? "#e08a70" : state.status === "hint" ? "#8fb4d8" : "#d8b96a",
            }}
          >
            {state.status === "uploading" ? <Loader2 size={15} className="animate-spin" style={{ flexShrink: 0, marginTop: 2 }} />
              : state.status === "done" ? <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              : state.status === "error" ? <XCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              : null}
            <span>{state.message}</span>
          </div>
        )}
        {saved.length > 0 && (
          <div style={{ marginTop: 12, fontSize: 12, color: "#a89468" }}>
            <div style={{ marginBottom: 4, fontWeight: 600, color: "#9ec786" }}>已上传 {saved.length} 张：</div>
            {saved.map((s, i) => (
              <div key={i} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.split("/").pop()}</div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

function dataUrlToFile(dataUrl: string): File | null {
  try {
    const [head, b64] = dataUrl.split(",");
    if (!b64) return null;
    const mime = /data:([^;]+)/.exec(head)?.[1] || "image/png";
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], "pasted-image.png", { type: mime });
  } catch {
    return null;
  }
}

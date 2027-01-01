"use client";

import { useCallback, useRef, useState } from "react";
import { ImageUp, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface FileDropInputProps {
  /** 当前预览值变化回调：dataURL / 文件 */
  onChange?: (file: File) => void;
  /** 预览图片 dataURL（受控） */
  previewUrl?: string | null;
  /** 自定义左侧触发按钮文案（默认"上传图片"） */
  triggerLabel?: string;
  /** 是否已选（用于按钮文案 上传/更换） */
  hasFile?: boolean;
  /** accept 传给内部 file input */
  accept?: string;
  /** 自定义类名 */
  className?: string;
  /** 是否禁用（如导入中） */
  disabled?: boolean;
  /** 加载中（替换图标） */
  loading?: boolean;
}

/**
 * 统一文件/图片上传输入（全站标准，见 DESIGN.md §9.2.1）：
 *  - 单击 = 选中并聚焦（可粘贴 Ctrl/Cmd+V）
 *  - 拖拽 = 立即上传
 *  - 双击 = 打开系统文件选择器
 */
export function FileDropInput({
  onChange,
  previewUrl,
  triggerLabel = "上传图片",
  hasFile = false,
  accept = "image/*",
  className,
  disabled = false,
  loading = false,
}: FileDropInputProps) {
  const hiddenRef = useRef<HTMLInputElement | null>(null);
  const [over, setOver] = useState(false);

  const openPicker = useCallback(() => hiddenRef.current?.click(), []);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      const f = files?.[0];
      if (f) onChange?.(f);
    },
    [onChange]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setOver(false);
      handleFiles(e.dataTransfer.files);
    },
    [handleFiles]
  );

  const onPaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of Array.from(items)) {
        if (it.kind === "file") {
          const f = it.getAsFile();
          if (f) {
            e.preventDefault();
            onChange?.(f);
            return;
          }
        }
      }
    },
    [onChange]
  );

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label="上传（单击选中可粘贴、拖拽上传、双击选文件）"
      aria-disabled={disabled}
      onClick={(e) => {
        if (disabled) return;
        // 单击：选中聚焦，支持粘贴；阻止默认（不弹文件框）
        e.preventDefault();
        (e.currentTarget as HTMLElement).focus();
      }}
      onDoubleClick={(e) => {
        if (disabled) return;
        e.preventDefault();
        openPicker();
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPicker();
        }
      }}
      onPaste={disabled ? undefined : onPaste}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={disabled ? undefined : onDrop}
      className={cn(
        "inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        over
          ? "border-accent bg-accent/10 text-accent"
          : "border-line bg-black/[0.03] text-ink-2 hover:border-accent/50 hover:bg-black/[0.05] dark:bg-white/[0.03]",
        className
      )}
    >
      {loading ? <Loader2 size={16} className="animate-spin" /> : <ImageUp size={16} />}
      <span>{hasFile ? "更换（单击粘贴 / 拖拽 / 双击）" : triggerLabel}</span>
      {/* 受控预览图 */}
      {previewUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previewUrl} alt="" className="h-8 w-14 object-cover" />
      )}
      <input
        ref={hiddenRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
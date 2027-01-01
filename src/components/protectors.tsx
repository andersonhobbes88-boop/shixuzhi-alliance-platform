"use client";

import { useEffect } from "react";

/**
 * 前端轻量防抄袭：阻止右键/拖拽导出图片与选中复制，不影响输入与正常操作。
 * 仅作体验层威慑，不能替代服务端防线与限流。
 */
export default function Protectors() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    const isEditable = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      return (
        el.closest("input, textarea, select, [contenteditable=true]") !== null
      );
    };

    const onContextMenu = (e: MouseEvent) => {
      if (isEditable(e.target)) return; // 表单内保留粘贴/编辑菜单
      e.preventDefault();
    };

    const onDragStart = (e: DragEvent) => {
      if (e.target instanceof HTMLImageElement) e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // 允许在输入框内复制文本
      if (isEditable(e.target)) return;
      const key = e.key.toLowerCase();
      const isCopy =
        (e.ctrlKey || e.metaKey) && (key === "c" || key === "x" || key === "a");
      if (isCopy) e.preventDefault();
    };

    // 剪贴板事件级拦截：覆盖菜单栏复制/系统级 copy，比仅拦快捷键更可靠
    const onClipboard = (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      e.preventDefault();
      if (e.clipboardData) e.clipboardData.setData("text/plain", "");
    };

    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("dragstart", onDragStart);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("copy", onClipboard, true);
    document.addEventListener("cut", onClipboard, true);
    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("dragstart", onDragStart);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("copy", onClipboard, true);
      document.removeEventListener("cut", onClipboard, true);
    };
  }, []);

  return null;
}
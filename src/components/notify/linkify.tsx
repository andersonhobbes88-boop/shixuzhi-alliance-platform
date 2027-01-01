"use client";

import { Fragment, type ReactNode } from "react";

/** URL 匹配：协议 + URL 合法字符集（全角标点/中文天然截断） */
const URL_RE = /(https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/g;

/** 把纯文本中的 URL 渲染为可点击外链（通知全文等场景复用；无 URL 时原样返回文本） */
export function LinkifiedText({ text }: { text: string }): ReactNode {
  const parts = text.split(URL_RE);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all font-medium text-accent underline underline-offset-2 transition hover:opacity-80"
        onClick={(e) => e.stopPropagation()}
      >
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

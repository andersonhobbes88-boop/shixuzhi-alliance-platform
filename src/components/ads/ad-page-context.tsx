"use client";
import { createContext, useContext, type ReactNode } from "react";

/**
 * 当前广告「展示页面」上下文。
 * 首页四个 Tab（calc/cart/loadout/recycle）、/account、/admin 通过该上下文告知广告组件"当前在哪个页面"，
 * 广告按 pages 字段过滤——实现「位置形态 × 显示页面」解耦。
 */
const AdPageContext = createContext<string>("calc");

export function AdPageProvider({ page, children }: { page: string; children: ReactNode }) {
  return <AdPageContext.Provider value={page}>{children}</AdPageContext.Provider>;
}

export function useAdPage(): string {
  return useContext(AdPageContext);
}
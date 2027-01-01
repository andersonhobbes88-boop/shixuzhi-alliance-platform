"use client";

import type { QuoteLine } from "@/lib/calc/cart";
import { formatNumber } from "@/lib/format";
import { AlertTriangle, Ban, Loader2 } from "lucide-react";

interface MemberProps {
  line: QuoteLine | null;
  loading: boolean;
  error: string | null;
  levelName: string | null;
  /** 成本可见：管理员或制造联盟等级 */
  canSeeCost?: boolean;
}

export function ResultPanel(props: MemberProps) {
  return <MemberResult {...props} />;
}

function MemberResult({ line, loading, error, levelName, canSeeCost = false }: MemberProps) {
  if (loading && !line) {
    return (
      <div className="card flex items-center justify-center p-10 text-ink-3">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
        正在计算价格…
      </div>
    );
  }
  if (error) {
    return (
      <div className="card flex items-start gap-2 p-5 text-[13px] text-warning">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {error}
      </div>
    );
  }
  if (!line) return null;
  if (line.notReady) return (
    <section role="status" className="card space-y-2 p-5">
      <p className="font-semibold">{line.equipment.display_name} · {line.level}</p>
      <p className="text-warning">{line.saleBlocked ? "当前档位未开放" : "仅可询价"}</p>
      <p className="text-sm text-ink-2">{line.saleBlocked ? line.saleBlockReason ?? "请选择其他开放档位" : "材料、神器或配方还在核价，请联系店主确认本档价格。"}</p>
    </section>
  );

  return (
    <section className="animate-rise space-y-4">
      <div className="rounded-card bg-ink p-6 text-white shadow-card">
        <div className="flex items-start justify-between">
          <div className="flex min-w-0 items-center gap-3">
          {line.equipment.image_url && (
            <div className="aspect-square h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/10">
              <img src={line.equipment.image_url} alt={line.equipment.display_name} className="block h-full w-full object-cover object-center" />
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-[13px] text-white/60">
              {line.equipment.display_name} · {line.level}
            </p>
            <p className="mt-1 text-[13px] text-white/60">
              {line.saleBlocked ? "仅供查价" : line.levelName ? `${line.levelName}结算价` : "销售价"}
            </p>
            <p className="num mt-1 text-[40px] font-semibold leading-none tracking-tight">
              {formatNumber(line.pricePerUnit)}
            </p>
          </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[13px] text-white/60">{line.quantity} 件合计</p>
            <p className="num mt-1 text-[22px] font-semibold">{formatNumber(line.priceTotal)}</p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-[12.5px] text-white/55">
          <span>市场参考价 {formatNumber(line.marketPricePerUnit)} / 件</span>
          <span className="num">合计省 {formatNumber(line.marketPriceTotal - line.priceTotal)}</span>
        </div>
        {canSeeCost && line.costPerUnit != null && (
          <div className="mt-2 flex items-center justify-between rounded-control bg-white/10 px-3 py-2 text-[12.5px] text-amber-200/90">
            <span>成本 {formatNumber(line.costPerUnit)} / 件</span>
            <span className="num">{line.quantity} 件成本 {formatNumber(line.costTotal ?? 0)}</span>
          </div>
        )}
      </div>

      <MaterialsCard line={line} canSeeCost={canSeeCost} />

      {line.saleBlocked && <SalesBlockNotice reason={line.saleBlockReason ?? null} />}
      <Warnings warnings={line.warnings} />
    </section>
  );
}

function SalesBlockNotice({ reason }: { reason: string | null }) {
  return (
    <div className="flex items-start gap-2 rounded-control bg-warning/10 px-3.5 py-2.5 text-[12.5px] text-warning">
      <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{reason ?? "该档位不在销售范围，请修改档位"}</span>
    </div>
  );
}

function MaterialsCard({ line, canSeeCost = false }: { line: QuoteLine; canSeeCost?: boolean }) {
  return (
    <div className="rounded-card border border-line-soft bg-surface p-5 shadow-card">
      <p className="mb-3 text-[13px] font-semibold">单件报价明细（{line.levelName ? `${line.levelName}价` : "售价"}）</p>
      {line.materials.length === 0 && !line.artifact ? (
        <p className="text-[13px] text-ink-3">该等级无消耗数据</p>
      ) : (
        <div className="space-y-2">
          {line.materials.map((m) => {
            const need = m.quantity ?? m.amount ?? 1;
            const stock = canSeeCost && m.stock != null ? m.stock : null;
            const short = stock != null && stock < need;
            return (
              <div key={m.material} className="flex items-center justify-between text-[13px]">
                <span className="text-ink-2">
                  {m.material}半成品 × {need}
                  <span className="ml-2 text-ink-3">单价 {formatNumber(m.unitPrice)}</span>
                  {stock != null && (
                    <span
                      className={`ml-2 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                        short ? "bg-warning/12 text-warning" : "bg-success/12 text-success"
                      }`}
                      title={short ? "四城半成品库存合计不足本次需求" : "四城半成品库存合计"}
                    >
                      库存 {formatNumber(stock)}
                    </span>
                  )}
                </span>
                <span className="num font-medium">{formatNumber(m.subtotal)}</span>
              </div>
            );
          })}
          {(line.crafting ?? 0) > 0 && (
            <div className="flex justify-between text-[13px]">
              <span>制作费</span><span className="num font-medium">{formatNumber(line.crafting ?? 0)}</span>
            </div>
          )}
          {line.artifact && (
            <div className="flex items-center justify-between border-t border-line-soft pt-2 text-[13px]">
              <span className="text-ink-2">
                神器{line.artifact.amount && line.artifact.amount > 1 ? ` ×${line.artifact.amount}` : ""}{line.artifact.key ? ` · ${line.artifact.key}` : ""}{line.artifact.tier ? `（${line.artifact.tier.toUpperCase()}）` : ""}
                <span className="ml-2 text-ink-3">单价 {formatNumber(line.artifact.unitPrice)}</span>
              </span>
              <span className="num font-medium">{formatNumber(line.artifact.subtotal)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Warnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="space-y-2">
      {warnings.map((w, i) => (
        <div
          key={i}
          className="flex items-start gap-2 rounded-control bg-warning/10 px-3.5 py-2.5 text-[12.5px] text-warning"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{w}</span>
        </div>
      ))}
    </div>
  );
}

"use client";
import {useEffect} from "react";
import images from "@/lib/catalog/house-images.json";
import {artifactName} from "@/lib/catalog/lookup";

import { useMemo, useState } from "react";
import type { ArtifactPriceRow } from "@/lib/calc/types";

interface Props {
  rows: ArtifactPriceRow[];
  onChange: (next: ArtifactPriceRow[]) => void;
  /** 只读模式（价格查看权限无修改权时）：输入禁用 */
  readOnly?: boolean;
}

type PriceField = "price_t4" | "price_t5" | "price_t6" | "price_t7" | "price_t8";

const COLS: { field: PriceField; label: string }[] = [
  { field: "price_t4", label: "T4 价" },
  { field: "price_t5", label: "T5 价" },
  { field: "price_t6", label: "T6 价" },
  { field: "price_t7", label: "T7 价" },
  { field: "price_t8", label: "T8 价" },
];

export function ArtifactsTable({ rows, onChange, readOnly = false }: Props) {
  const [query, setQuery] = useState("");
  const [archived,setArchived]=useState(false)
  const [used,setUsed]=useState<Set<string>|null>(null)
  useEffect(()=>{void fetch("/api/bazaar?view=references").then(r=>r.ok?r.json():null).then(x=>{if(Array.isArray(x))setUsed(new Set(x))}).catch(()=>{})},[])
  const [series, setSeries] = useState<string>("全部");

  const seriesList = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => r.series && set.add(r.series));
    return ["全部", ...Array.from(set)];
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if(used&&archived===used.has(r.artifact_key))return false;
      if (series !== "全部" && r.series !== series) return false;
      if (!q) return true;
      return artifactName(r.artifact_key).toLowerCase().includes(q) || r.artifact_key.toLowerCase().includes(q) || r.series.toLowerCase().includes(q);
    });
  }, [rows, query, series, archived, used]);

  function update(key: string, field: PriceField, raw: string) {
    const value = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) return;
    onChange(rows.map((r) => (r.artifact_key === key ? { ...r, [field]: value } : r)));
  }

  return (
    <div className="rounded-card border border-line-soft bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft p-5">
        <div>
          <button className="btn-secondary" disabled={!used} onClick={()=>setArchived(!archived)}>{archived?"返回在用神器":"查看未引用归档"}</button><h2 className="text-[16px] font-semibold">神器价格</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">
            {readOnly
              ? "当前账号仅有价格查看权限（只读）；修改请联系店主授权「材料与神器市价修改」。"
              : "按装备基础等级计价。神器缺价暂按 0 银币计入报价，成本待核。"}
          </p>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索神器"
          className="h-9 w-44 rounded-pill border border-line bg-white px-3.5 text-[13px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
      </div>

      <div className="scroll-thin flex gap-1.5 overflow-x-auto border-b border-line-soft px-5 py-3">
        {seriesList.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSeries(s)}
            className={`shrink-0 rounded-pill px-3 py-1 text-[12px] font-medium transition-colors ${
              series === s ? "bg-ink text-white" : "bg-black/5 text-ink-2 hover:bg-black/10"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="scroll-thin max-h-[60vh] overflow-auto">
        <table className="w-full min-w-[880px] border-collapse text-[13px]">
          <thead className="sticky top-0 bg-white">
            <tr className="text-ink-3">
              <th className="px-5 py-3 text-left font-medium">神器（钥匙名）</th>
              <th className="px-3 py-3 text-right font-medium">系列</th>
              {COLS.map((c) => (
                <th key={c.field} className="px-3 py-3 text-right font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.artifact_key} className="border-t border-line-soft hover:bg-black/[0.015]">
                <td className="px-5 py-2 font-medium">{(images.artifact as Record<string,string>)['4级'+artifactName(r.artifact_key)]&&<img loading="lazy" alt="" className="mr-2 inline rounded" width="34" height="34" src={"/house/"+(images.artifact as Record<string,string>)['4级'+artifactName(r.artifact_key)]+".webp"}/>}{r.artifact_key}<small className="block text-ink-3">{artifactName(r.artifact_key)||(archived?"历史记录":"名称待核")}</small></td>
                <td className="px-3 py-2 text-right text-ink-3">{r.series}</td>
                {COLS.map((c) => (
                  <td key={c.field} className="px-3 py-2">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={r[c.field]}
                      disabled={readOnly}
                      onChange={(e) => update(r.artifact_key, c.field, e.target.value)}
                      className="num h-9 w-full rounded-control border border-transparent bg-black/[0.03] px-2.5 text-right text-[13px] outline-none transition-all hover:border-line focus:border-accent focus:bg-white focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:hover:border-transparent"
                    />
                  </td>
                ))}
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={COLS.length + 2} className="py-10 text-center text-ink-3">
                  没有匹配的神器
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

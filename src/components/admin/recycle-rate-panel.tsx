"use client";

import { useCallback, useEffect, useState } from "react";
import { Info, Percent, RefreshCw, Save } from "lucide-react";
import { forceEnsureSensitiveByPolicy } from "@/lib/ui/sensitive";

type Rates = { rawRate: number; semiRate: number };

/** 0.8 → "80%" */
function fmtRate(rate: number): string {
  return `${Math.round(rate * 10000) / 100}%`;
}

export function RecycleRatePanel() {
  const [rates, setRates] = useState<Rates>({ rawRate: 0.8, semiRate: 1 });
  const [rawPct, setRawPct] = useState<string>("80");
  const [semiPct, setSemiPct] = useState<string>("100");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/recycle-rate");
      const json = (await res.json()) as { data?: Rates; error?: string };
      if (!res.ok) {
        setErr(json.error ?? "读取回收比例失败");
        return;
      }
      const d = json.data ?? { rawRate: 0.8, semiRate: 1 };
      setRates(d);
      setRawPct(String(Math.round(d.rawRate * 10000) / 100));
      setSemiPct(String(Math.round(d.semiRate * 10000) / 100));
      setErr(null);
    } catch {
      setErr("读取回收比例失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const dirty = Math.round(Number(rawPct) * 100) / 100 !== Math.round(rates.rawRate * 10000) / 100
    || Math.round(Number(semiPct) * 100) / 100 !== Math.round(rates.semiRate * 10000) / 100;

  async function save() {
    const raw = Number(rawPct);
    const semi = Number(semiPct);
    if (!Number.isFinite(raw) || raw <= 0 || raw > 200) {
      setMsg("原材料回收比例需为 0 ~ 200 之间的数字（百分比）");
      return;
    }
    if (!Number.isFinite(semi) || semi <= 0 || semi > 200) {
      setMsg("半成品回收比例需为 0 ~ 200 之间的数字（百分比）");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      // 回收比例修改为强制敏感操作：每次保存都需输入敏感操作密码（不复用缓存 token）
      const token = await forceEnsureSensitiveByPolicy("recycle.rate", "修改材料回收比例属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/recycle-rate", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ rawRate: +(raw / 100).toFixed(4), semiRate: +(semi / 100).toFixed(4) }),
      });
      const json = (await res.json()) as { data?: Rates; error?: string };
      if (!res.ok) {
        setMsg(json.error ?? "保存失败");
        return;
      }
      const d = json.data ?? { rawRate: raw / 100, semiRate: semi / 100 };
      setRates(d);
      setRawPct(String(Math.round(d.rawRate * 10000) / 100));
      setSemiPct(String(Math.round(d.semiRate * 10000) / 100));
      setMsg(`已保存：原材料回收比例 ${fmtRate(d.rawRate)} · 半成品回收比例 ${fmtRate(d.semiRate)}，前台回收单价已即时生效`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-card border border-line-soft bg-surface p-6 shadow-card">
      <div className="flex items-center gap-2">
        <Percent className="h-4 w-4 text-accent" />
        <h2 className="text-[16px] font-semibold">材料回收比例</h2>
      </div>
      <p className="mt-1 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        回收单价 = 对应品类市价 × 回收比例。原材料默认 80%（8 折）、半成品默认 100%（10 折）。修改后前台材料回收页即时生效（比例与单价同步刷新），提交中的回收单在管理员确认/编辑时按最新比例重算。
      </p>

      {loading ? (
        <p className="mt-4 text-[13px] text-ink-3">加载中…</p>
      ) : err ? (
        <p className="mt-4 text-[13px] text-danger">{err}</p>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium text-ink-1">原材料回收比例（%）</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  value={rawPct}
                  onChange={(e) => setRawPct(e.target.value)}
                  className="h-10 w-32 rounded-lg border border-line bg-background px-3 text-[14px] tabular-nums outline-none focus:border-accent"
                />
                <span className="text-[12.5px] text-ink-3">当前生效 {fmtRate(rates.rawRate)}</span>
              </div>
            </label>
            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium text-ink-1">半成品回收比例（%）</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  value={semiPct}
                  onChange={(e) => setSemiPct(e.target.value)}
                  className="h-10 w-32 rounded-lg border border-line bg-background px-3 text-[14px] tabular-nums outline-none focus:border-accent"
                />
                <span className="text-[12.5px] text-ink-3">当前生效 {fmtRate(rates.semiRate)}</span>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || loading}
              onClick={save}
              className="btn-primary h-10 inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              保存回收比例
            </button>
            {dirty && <span className="text-[12.5px] text-warning">有未保存的修改</span>}
            {msg && <span className="text-[12.5px] text-ink-2">{msg}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

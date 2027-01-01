"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert, Store } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { centerToast } from "@/components/notify/center-toast";

type SwitchMap = Record<string, boolean>;

/** 销售规则开关（app_settings 持久化，与档位出售开关独立） */
interface RuleMap {
  zeroTierBan: boolean;
  notReadyBlock: boolean;
}

const RULE_ITEMS: { key: keyof RuleMap; label: string; desc: string }[] = [
  {
    key: "zeroTierBan",
    label: "普通 .0 档禁售规则",
    desc: "开启后普通装备 .0 档仅可查看价格不可下单；关闭后 .0 档正常销售，前台不再显示「本店不销售普通 .0 档装备」提示。",
  },
  {
    key: "notReadyBlock",
    label: "必需项缺价时仅询价",
    desc: "材料、神器缺价或配方未核实的装备不参加自动比价与下单。补全后重新报价。",
  },
];

const GROUP_LABELS: Record<string, string> = {
  T4: "T4 系装备",
  T5: "T5 系装备",
  T6: "T6 系装备",
  T7: "T7 系装备",
  T8: "T8 系装备",
};

/** 各等级装备出售开关：关闭后前台等级选择器红框显示「暂不出售」，下单链路服务端强制复核 */
export function SaleSwitchesPanel() {
  const [switches, setSwitches] = useState<SwitchMap>({});
  const [loading, setLoading] = useState(true);
  const [busyLevel, setBusyLevel] = useState<string | null>(null);
  const [rules, setRules] = useState<RuleMap>({ zeroTierBan: true, notReadyBlock: true });
  const [busyRule, setBusyRule] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, ruleRes] = await Promise.all([
        fetch("/api/admin/sale-switches"),
        fetch("/api/admin/rule-switches"),
      ]);
      const json = (await res.json()) as { data?: SwitchMap; error?: string };
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "读取出售开关失败" });
        return;
      }
      setSwitches(json.data);
      const ruleJson = (await ruleRes.json()) as { data?: Partial<RuleMap>; error?: string };
      if (ruleRes.ok && ruleJson.data) {
        setRules({ zeroTierBan: ruleJson.data.zeroTierBan !== false, notReadyBlock: ruleJson.data.notReadyBlock !== false });
      }
    } catch {
      centerToast({ kind: "err", message: "读取出售开关失败" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const level of Object.keys(switches)) {
      // T2/T3 前台不制造（getSalesBlock 硬规则），不提供开关配置
      if (level.startsWith("T2.") || level.startsWith("T3.")) continue;
      const group = level.split(".")[0];
      const arr = map.get(group) ?? [];
      arr.push(level);
      map.set(group, arr);
    }
    for (const arr of map.values()) arr.sort();
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [switches]);

  async function toggle(level: string, onSale: boolean) {
    if (busyLevel) return;
    setBusyLevel(level);
    // 乐观更新，失败回滚
    const prev = switches[level];
    setSwitches((s) => ({ ...s, [level]: onSale }));
    try {
      const res = await fetch("/api/admin/sale-switches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ level, onSale }),
      });
      const json = (await res.json()) as { data?: { ok: boolean }; error?: string };
      if (!res.ok || !json.data?.ok) {
        setSwitches((s) => ({ ...s, [level]: prev }));
        centerToast({ kind: "err", message: json.error ?? "保存失败" });
        return;
      }
      centerToast({ kind: "ok", message: onSale ? `${level} 已恢复出售` : `${level} 已暂不出售` });
    } catch {
      setSwitches((s) => ({ ...s, [level]: prev }));
      centerToast({ kind: "err", message: "保存失败，请重试" });
    } finally {
      setBusyLevel(null);
    }
  }

  const offCount = useMemo(
    () => Object.entries(switches).filter(([level, v]) => !v && !level.startsWith("T2.") && !level.startsWith("T3.")).length,
    [switches]
  );

  async function toggleRule(key: keyof RuleMap, enabled: boolean) {
    if (busyRule) return;
    setBusyRule(key);
    const prev = rules[key];
    setRules((r) => ({ ...r, [key]: enabled }));
    try {
      const res = await fetch("/api/admin/rule-switches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, enabled }),
      });
      const json = (await res.json()) as { data?: { ok: boolean }; error?: string };
      if (!res.ok || !json.data?.ok) {
        setRules((r) => ({ ...r, [key]: prev }));
        centerToast({ kind: "err", message: json.error ?? "保存失败" });
        return;
      }
      centerToast({ kind: "ok", message: enabled ? "规则已开启" : "规则已关闭" });
    } catch {
      setRules((r) => ({ ...r, [key]: prev }));
      centerToast({ kind: "err", message: "保存失败，请重试" });
    } finally {
      setBusyRule(null);
    }
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Store className="h-5 w-5 text-accent" />
            装备出售开关
          </h2>
          <p className="mt-1 text-[12px] text-ink-3">
            逐档独立控制是否出售：关闭后前台该档显示「暂不出售」红框标识（价格仍可查看），但无法下单；下单接口服务端强制复核。T2/T3 前台不制造，无需配置。
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[12px] text-ink-3">
            当前暂不出售 <span className="font-semibold text-danger">{offCount}</span> 档
          </span>
          <button type="button" className="btn-secondary h-9 px-3 text-[12px]" onClick={load} disabled={loading}>
            <RefreshCw className={`mr-1 inline h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-card border border-border bg-card p-10 text-center text-[13px] text-ink-3">加载中…</div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-card border border-border bg-card p-4 shadow-sm">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
              <ShieldAlert className="h-4 w-4 text-warning" />
              销售规则开关
            </h3>
            <p className="mb-3 mt-1 text-[11px] text-ink-3">
              平台内置销售规则的独立开关，关闭后对应限制与前台提示一并取消，即时生效。
            </p>
            <div className="grid gap-2 md:grid-cols-2">
              {RULE_ITEMS.map((item) => {
                const on = item.key === "notReadyBlock" || rules[item.key];
                return (
                  <div
                    key={item.key}
                    className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                      on ? "border-success/40 bg-success/8" : "border-border bg-black/[0.02]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`text-[13px] font-semibold ${on ? "text-ink" : "text-ink-3"}`}>{item.label}</div>
                      <div className="mt-0.5 text-[11px] leading-4 text-ink-3">{item.desc}</div>
                    </div>
                    <Switch checked={on} disabled={item.key === "notReadyBlock" || busyRule === item.key} onCheckedChange={(v) => toggleRule(item.key, v)} />
                  </div>
                );
              })}
            </div>
          </div>
          {groups.map(([group, levels]) => (
            <div key={group} className="rounded-card border border-border bg-card p-4 shadow-sm">
              <h3 className="mb-3 text-[13px] font-semibold text-ink-2">{GROUP_LABELS[group] ?? group}</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {levels.map((level) => {
                  const on = switches[level];
                  return (
                    <div
                      key={level}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 transition-colors ${
                        on
                          ? "border-success/40 bg-success/8"
                          : "border-danger/45 bg-danger/8"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className={`text-[14px] font-semibold ${on ? "text-ink" : "text-danger line-through decoration-danger/60"}`}>
                          {level}
                        </div>
                        <div className={`text-[11px] ${on ? "text-success" : "text-danger"}`}>{on ? "在售" : "暂不出售"}</div>
                      </div>
                      <Switch checked={on} disabled={busyLevel === level} onCheckedChange={(v) => toggle(level, v)} />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

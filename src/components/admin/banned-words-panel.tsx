"use client";

import { useEffect, useMemo, useState } from "react";
import { Bot, Check, Loader2, Pencil, Plus, Search, ShieldAlert, Sparkles, Trash2, X } from "lucide-react";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";

interface BannedWord {
  id: number;
  word: string;
  category: string;
  created_at?: string;
}

interface AiSuggestion {
  word: string;
  category: string;
  reason: string;
}

const CATEGORIES = ["违法政治", "暴恐", "色情低俗", "辱骂脏话", "赌博毒品", "诈骗引流", "广告极限词", "钱币交易", "交友外链", "游戏交易", "其他"];

export function BannedWordsPanel() {
  const [words, setWords] = useState<BannedWord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [bulkCategory, setBulkCategory] = useState("其他");
  const [q, setQ] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editWord, setEditWord] = useState("");
  const [editCat, setEditCat] = useState("其他");
  const [aiLoading, setAiLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<AiSuggestion[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [aiTopic, setAiTopic] = useState("");
  const [aiBrief, setAiBrief] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/banned-words");
      const json = (await res.json()) as { data?: BannedWord[]; error?: string };
      if (!res.ok) {
        setError(json.error ?? "加载失败");
        return;
      }
      setWords(json.data ?? []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function mutate(req: () => Promise<Response>) {
    setBusy(true);
    setError("");
    try {
      const res = await req();
      const json = (await res.json()) as { data?: BannedWord[]; error?: string };
      if (!res.ok) {
        setError(json.error ?? "操作失败");
        return;
      }
      if (json.data) setWords(json.data);
    } finally {
      setBusy(false);
    }
  }

  async function addBulk() {
    const list = bulkText
      .split(/[\n,，、;；\s]+/)
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 300);
    if (list.length === 0) {
      setError("请输入至少一个违禁词");
      return;
    }
    await mutate(() =>
      fetch("/api/admin/banned-words", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ words: list.map((word) => ({ word, category: bulkCategory })) }),
      }),
    );
    setBulkText("");
  }

  async function patchWord(id: number, patch: Partial<Pick<BannedWord, "word" | "category">>) {
    await mutate(() =>
      fetch("/api/admin/banned-words", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      }),
    );
  }

  async function removeWord(id: number) {
    const ok = await confirmDialog({ title: "删除违禁词", description: "确认删除该违禁词？删除后不再屏蔽。", actionText: "删除", danger: true });
    if (!ok) return;
    await mutate(() =>
      fetch("/api/admin/banned-words", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      }),
    );
  }

  async function fetchAiSuggestions(category: string, brief: string) {
    setAiLoading(true);
    try {
      const res = await fetch("/api/admin/banned-words/ai-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, keywords: brief.trim() || undefined }),
      });
      const json = (await res.json()) as { data?: { suggestions?: AiSuggestion[] }; error?: string };
      if (!res.ok || !json.data?.suggestions) {
        centerNotify({ kind: "err", title: "AI 补全失败", message: json.error ?? "请稍后重试" });
        return;
      }
      const existing = new Set(words.map((w) => w.word));
      const fresh = json.data.suggestions.filter((s) => s.word && !existing.has(s.word));
      setSuggestions(fresh);
      setChosen(new Set(fresh.map((s) => s.word)));
      if (fresh.length === 0) centerNotify({ kind: "info", title: "暂无新词", message: "AI 建议的词已全部在库中。" });
    } finally {
      setAiLoading(false);
    }
  }

  async function saveChosenSuggestions() {
    const list = suggestions.filter((s) => chosen.has(s.word));
    if (list.length === 0) return;
    await mutate(() =>
      fetch("/api/admin/banned-words", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ words: list.map((s) => ({ word: s.word, category: s.category || "其他" })) }),
      }),
    );
    setSuggestions([]);
    setChosen(new Set());
  }

  function startEdit(w: BannedWord) {
    setEditingId(w.id);
    setEditWord(w.word);
    setEditCat(w.category);
  }

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return words
      .filter((w) => (catFilter ? w.category === catFilter : true))
      .filter((w) => (kw ? w.word.toLowerCase().includes(kw) : true));
  }, [words, q, catFilter]);

  const topicOptions = ["违法政治敏感词与谐音变体", "辱骂脏话与恶意人身攻击", "游戏外挂/代练/脚本/卡 bug", "现金/钱币交易与私下交易", "色情低俗与擦边词", "赌博毒品与诈骗引流", "交友聊天与站外联系方式", "广告极限词与刷量引流"];

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-danger" />
          <h2 className="text-[15px] font-semibold">违禁词库</h2>
          <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11.5px] text-ink-3">共 {words.length} 条</span>
        </div>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">
          会员公开共享配装方案时，系统会对方案名称、简介自动过滤，命中词库或网址 / 手机号 / QQ /
          微信号等规则的整句话将被替换为不可复制的
          <span className="mx-0.5 select-none rounded bg-danger/10 px-1 text-danger">****</span>
          星号后再保存（不会删除或拦截）。词库仅核心超级管理员可维护，包含违法政治、辱骂脏话、钱币现金交易、外挂代练、交友外链等类别与常见谐音变体。
        </p>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <Bot className="h-4 w-4 text-accent" /> AI 辅助补全
        </h3>
        <p className="text-[12px] text-ink-3">
          选择方向或自行撰写方向描述（可两者叠加），AI 围绕它推荐可能遗漏的违禁词（含谐音、缩写、变体），勾选后批量入库；不会自动生效，需你确认。
        </p>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <select value={aiTopic} onChange={(e) => setAiTopic(e.target.value)} className="input !w-auto !py-1.5 !text-[12.5px]">
              <option value="">不限方向（综合补全）</option>
              {topicOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => {
                if (!aiTopic && !aiBrief.trim()) {
                  centerNotify({ kind: "info", title: "请先给出补全方向", message: "选择一个方向，或在下方撰写你希望 AI 关注的方向描述。" });
                  return;
                }
                void fetchAiSuggestions(aiTopic, aiBrief);
              }}
              className="btn-primary !py-1.5 !text-[12.5px] disabled:opacity-50"
            >
              {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              让 AI 推荐违禁词
            </button>
          </div>
          <textarea
            value={aiBrief}
            onChange={(e) => setAiBrief(e.target.value)}
            rows={2}
            maxLength={200}
            placeholder={"（可选）撰写补全方向，AI 将围绕它展开，例如：\n重点补充玩家用拼音缩写绕过检测的代练词，如 dl、dailian、打手接单"}
            className="input w-full resize-y !text-[12.5px]"
          />
        </div>

        {suggestions.length > 0 ? (
          <div className="rounded-xl border border-accent/25 bg-accent/[0.05] p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-semibold">AI 建议新增 {suggestions.length} 个（已勾选 {chosen.size}）</span>
              <button type="button" onClick={() => setChosen(new Set(suggestions.map((s) => s.word)))} className="text-[11.5px] text-accent hover:underline">
                全选
              </button>
              <button type="button" onClick={() => setChosen(new Set())} className="text-[11.5px] text-ink-3 hover:underline">
                全不选
              </button>
              <button
                type="button"
                disabled={busy || chosen.size === 0}
                onClick={() => void saveChosenSuggestions()}
                className="btn-primary ml-auto !py-1 !text-[12px] disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" /> 入库选中 {chosen.size > 0 ? chosen.size : ""}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((s) => {
                const on = chosen.has(s.word);
                return (
                  <button
                    key={s.word}
                    type="button"
                    title={s.reason}
                    onClick={() =>
                      setChosen((prev) => {
                        const next = new Set(prev);
                        if (next.has(s.word)) next.delete(s.word);
                        else next.add(s.word);
                        return next;
                      })
                    }
                    className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] transition ${
                      on ? "border-accent/40 bg-accent/15 text-accent" : "border-line-soft bg-card text-ink-3 hover:bg-black/[0.03]"
                    }`}
                  >
                    {on ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                    {s.word}
                    <span className="text-[10px] opacity-70">{s.category}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="card p-4">
        <h3 className="mb-2 text-[13.5px] font-semibold">手动批量添加</h3>
        <textarea
          value={bulkText}
          onChange={(e) => setBulkText(e.target.value)}
          rows={3}
          placeholder={"每行一个词，也可用逗号、顿号分隔，例如：\n代练\n加群、微信号、免费送"}
          className="input w-full resize-y !text-[13px]"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)} className="input !w-auto !py-1.5 !text-[12.5px]">
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button type="button" disabled={busy} onClick={() => void addBulk()} className="btn-primary !py-1.5 !text-[13px] disabled:opacity-50">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            添加
          </button>
          {error ? <span className="text-[12.5px] text-danger">{error}</span> : null}
        </div>
      </div>

      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} className="input !py-1.5 pl-8 !text-[12.5px]" placeholder="搜索违禁词" />
          </div>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="input !w-auto !py-1.5 !text-[12.5px]">
            <option value="">全部分类</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
        ) : filtered.length === 0 ? (
          <p className="p-8 text-center text-[13px] text-ink-3">没有符合条件的违禁词。</p>
        ) : (
          <div className="max-h-[520px] overflow-y-auto rounded-lg border border-line-soft">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-muted/60 text-left text-[12px] text-ink-3">
                <tr>
                  <th className="px-3 py-2 font-medium">违禁词</th>
                  <th className="w-32 px-3 py-2 font-medium">分类</th>
                  <th className="w-24 px-3 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((w) => (
                  <tr key={w.id} className="border-t border-line-soft">
                    <td className="px-3 py-1.5">
                      {editingId === w.id ? (
                        <input value={editWord} onChange={(e) => setEditWord(e.target.value)} maxLength={64} className="input !py-1 !text-[12.5px]" />
                      ) : (
                        <span className="select-none text-ink">{w.word}</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {editingId === w.id ? (
                        <select value={editCat} onChange={(e) => setEditCat(e.target.value)} className="input !w-full !py-1 !text-[12px]">
                          {CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[11px] text-ink-2">{w.category}</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center justify-end gap-1">
                        {editingId === w.id ? (
                          <>
                            <button
                              type="button"
                              title="保存"
                              disabled={!editWord.trim() || busy}
                              onClick={() => {
                                void patchWord(w.id, { word: editWord.trim(), category: editCat }).then(() => setEditingId(null));
                              }}
                              className="rounded p-1 text-success hover:bg-success/10 disabled:opacity-40"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                            <button type="button" title="取消" onClick={() => setEditingId(null)} className="rounded p-1 text-ink-3 hover:bg-black/5">
                              <X className="h-4 w-4" />
                            </button>
                          </>
                        ) : (
                          <button type="button" title="编辑" onClick={() => startEdit(w)} className="rounded p-1 text-ink-2 hover:bg-black/5">
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          title="删除"
                          disabled={busy}
                          onClick={() => void removeWord(w.id)}
                          className="rounded p-1 text-danger/70 hover:bg-danger/10 hover:text-danger disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

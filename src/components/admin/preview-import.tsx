"use client";

import { useState } from "react";
import { createRoot } from "react-dom/client";

interface Plan { revision: string; changes: string[]; impact: string[]; zeros: number }
function Review({ plan, close }: {plan:Plan;close:(yes:boolean)=>void}) {
  const [q,setQ]=useState("");
  const [ok,setOk]=useState(false);
  const data=[...plan.changes,...plan.impact].filter(x=>x.includes(q.trim()));
  return <div className="space-y-4 p-5">
    <h2 className="text-lg font-semibold">导入预览</h2>
    <p className="text-sm text-ink-2">直接变化 {plan.changes.length} 项 · 关联试算 {plan.impact.length} 项 · 删除 0 项</p>
    <p className="text-xs text-ink-3">空白保留原值。制造基准会影响黑市比价，30% 加成仅供比较。历史订单保持原样。</p>
    <input className="input w-full" aria-label="筛选变化" placeholder="筛选档位、材料或装备" value={q} onChange={e=>setQ(e.target.value)}/>
    <div className="max-h-[44vh] overflow-auto text-sm tabular-nums">
      {!data.length && <p className="py-4 text-ink-3">{q ? "没有匹配项" : "没有需要写入的变化"}</p>}
      {data.map((v,i)=><p className="border-b border-line-soft py-1.5" key={i}>{v}</p>)}
    </div>
    {plan.zeros>0 && <label className="flex items-center gap-2 text-sm text-danger"><input type="checkbox" checked={ok} onChange={e=>setOk(e.target.checked)}/>我确认将 {plan.zeros} 项改为 0</label>}
    <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={()=>close(false)}>关闭</button>
      <button className="btn-primary" disabled={!plan.changes.length||(!ok && plan.zeros>0)} onClick={()=>close(true)}>确认增量导入</button></div>
  </div>;
}

export async function previewImport(url:string, init: RequestInit & {body:FormData}):Promise<Response|null>{
  const first=await fetch(url,init);
  if (!first.ok) return first;
  const {preview:plan}=await first.json() as {preview:Plan};
  if (!plan?.revision) throw new Error("未收到有效预览");
  const dialog=document.createElement("dialog");
  dialog.className="m-auto w-[min(94vw,720px)] rounded-card border border-line bg-surface text-foreground shadow-card backdrop:bg-black/60";
  dialog.setAttribute("aria-label","导入预览");
  document.body.appendChild(dialog);
  const root=createRoot(dialog);
  const agreed=await new Promise<boolean>(resolve=>{
    root.render(<Review plan={plan} close={resolve}/>);
    dialog.oncancel=()=>resolve(false);
    dialog.showModal();
  });
  dialog.close(); root.unmount(); dialog.remove();
  if(!agreed) return null;
  init.body.set("revision",plan.revision);
  if(plan.zeros) init.body.set("confirmZero","1");
  return fetch(url,init);
}

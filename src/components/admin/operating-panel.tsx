"use client";
import {useCallback,useState,useEffect} from "react";
import {formatNumber} from "@/lib/format";
import {pendingLoss,type OperatingItem,type operatingWindow} from "@/lib/calc/operating-windows";
type Data={enabled:boolean;items:OperatingItem[];windows:ReturnType<typeof operatingWindow>[]};
const cities:Record<string,string>={yellow:"阿图姆",red:"丹峰城寨",green:"望帝",white:"格里"};
const api="/api/admin/operating";
export function OperatingPanel(){
  const [data,setData]=useState<Data|null>(null);
  const [msg,setMsg]=useState("");
  const [busy,setBusy]=useState(false);
  const [filter,setFilter]=useState("");
  const load=useCallback(async()=>{
    const r=await fetch(api,{cache:"no-store"});
    if(r.status===403){setData(null);return}
    if(!r.ok)throw new Error("读取失败");
    setData(await r.json());
  },[]);
  useEffect(()=>{void load().catch(()=>setMsg("经营数据暂未载入"))},[load]);
  if(!data?.enabled)return msg?<p role="status">{msg}</p>:null;
  async function submit(line:OperatingItem,form:FormData){
    setBusy(true);
    const value=String(form.get("actual")??"").trim();
    try{
      const r=await fetch(api,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        id:line.item_id,actual:value===""?null:Number(value),reserve:Number(form.get("reserve")||0),
        resolve:form.has("resolve"),note:form.get("note")
      })});
      if(!r.ok){setMsg((await r.json()).error);return}
      await load();setMsg("已更新核算记录，未更改订单金额");
    }catch{setMsg("未能核实结果，请刷新")}finally{setBusy(false)}
  }
  const risks=data.items.filter(i=>pendingLoss(i)>0);
  return <section className="card space-y-3 p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">交付利润与亏损预警 · 仅超级管理员</h2>
      <button className="btn-ghost" onClick={()=>void load().catch(()=>setMsg("刷新失败"))}>重新核算</button></div>
    {(risks.length>0 || data.windows[0].reviewCount>0) && <div role="status" className="rounded-lg bg-warning/10 p-3 text-sm">
      待交付预计亏损 {risks.length} 行 · 开工后取消待处置 {data.windows[0].reviewCount} 行
      {risks.slice(0,5).map(i=><p key={i.item_id}>{i.order_no} · {i.equipment_name} {i.level} · 预留 {formatNumber(pendingLoss(i))}</p>)}
    </div>}
    <div className="grid gap-3 md:grid-cols-2">{data.windows.map(w=><div key={w.days} className="rounded-lg border border-line p-3 text-sm">
      <strong>近 {w.days} 天　</strong><span className={w.red?"text-danger":w.warn?"text-warning":"text-success"}>{w.state}</span>
      <p>已核 {w.confirmed} 单 · 销售 {formatNumber(w.sales)} · 利润 {formatNumber(w.profit)}</p>
      <p>扣预留后利润率 {w.rate==null?"—":(w.rate*100).toFixed(2)+"%"} · 未核销售 {formatNumber(w.unpriced)}</p>
      <p>已亏 {formatNumber(w.loss)}（含核销 {formatNumber(w.writeoffs)}） · 待交预留 {formatNumber(w.reserved)} · 余量 {formatNumber(w.remaining)}</p>
    </div>)}</div>
    <p className="text-xs text-ink-3">只核算新流水。未交付取实付或下单成本估算，预留取手填与估算的较高值。已开工取消按核销日计净损失。缺成本整单待核。盈利额的 20% 可抵亏，使用达 80% 或利润率低于 15% 提醒。单件亏损超过成本 10% 需复核。提醒不改变成交和售价。</p>
    <details><summary className="cursor-pointer text-sm">预留、实耗与成本登记（{data.items.length} 行）</summary>
      <input className="input my-2" placeholder="订单号或装备" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <div className="max-h-[52vh] overflow-y-auto">{data.items.filter(i=>(i.order_no+i.equipment_name+i.level).includes(filter.trim())).map(i=>
        <details key={i.item_id+":"+i.actual+":"+i.review} className="border-t border-line-soft py-2 text-sm">
          <summary className="cursor-pointer">{i.order_no} · {i.equipment_name} {i.level} ×{i.quantity} · {i.review?"已开工取消，待处置":i.status==="cancelled"?"已核销":i.delivered_at?"已交付":i.phase==="reserved"?(i.supply_review?"需核实现货或外购":"待开工"):i.phase==="external"?"现货 / 外购":"已开工"} · {i.actual==null?"未核成本":formatNumber(i.actual)}</summary>
          <p className="my-2 text-xs">{i.picks.map(p=>cities[p.city]+" "+p.tier+p.material+"×"+p.units+" "+(p.state==="held"?"预留":p.state==="used"?"实耗":"释放")).join("，")||"暂无分仓记录"}</p>
          <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void submit(i,new FormData(e.currentTarget))}}>
            <label>{i.status==="cancelled"?"核销净损失，已收回填 0":"整行实付成本，不含推广"}<input readOnly={i.status==="cancelled"&&!i.review} name="actual" type="number" min="0" step=".01" className="input" defaultValue={i.actual??""} placeholder="留空待核"/></label>
            {!i.delivered_at&&!i.review&&<label>预计亏损预留<input name="reserve" type="number" min="0" step=".01" className="input" defaultValue={i.reserve_loss}/></label>}
            <label>处置说明<input className="input" name="note" maxLength={160} defaultValue={i.note??""}/></label>
            {i.status==="cancelled"&&!i.review&&<span>已核销</span>}
          {i.review&&<label><input type="checkbox" name="resolve"/> 已人工核销</label>}
            {(i.status==="active"||i.review)&&<button disabled={busy} className="btn-secondary" type="submit">保存</button>}
          </form>
        </details>)}</div>
    </details>
    <p role="status" className="text-sm text-ink-2">{msg}</p>
  </section>;
}

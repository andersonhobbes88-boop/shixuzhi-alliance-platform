export interface OperatingItem {
  order_id:number;order_no:string;item_id:number;equipment_name:string;level:string;quantity:number;
  quoted_cost?:number;promoted?:boolean;recorded_at?:string|null;supply_review?:boolean;
  price_total:number;promo_reward:number;phase:string;delivered_at:string|null;
  actual:number|null;reserve_loss:number;review:boolean;status:string;note:string|null;
  picks:Array<{city:string;material:string;tier:string;units:number;state:string}>;
}

// 未交付用实际登记额优先，其次用下单时的成本快照。手填预留和估算取较高者，避免重复扣减。
export function pendingLoss(i:OperatingItem) {
  if(i.status!=="active" || i.delivered_at)return 0;
  const spend = Number(i.actual ?? i.quoted_cost ?? 0);
  return Math.max(Number(i.reserve_loss),Math.round((spend-Number(i.price_total)*(i.promoted ? 0.97 : 1))*100)/100,0);
}

// 金额基于整行（含实耗、加工制造、运费和渠道费），推广另按订单扣一次。
// 缺一行实付时整单暂不计利润，也不给其它亏损单增加预算。
export function operatingWindow(items:OperatingItem[], days:7|28, now=Date.now()) {
  const start=now-days*86400000;
  const orders=new Map<number,OperatingItem[]>();
  let pending=0,reviewCount=0,writeoffs=0,reserved=0,unpriced=0,sales=0,positive=0,loss=0,confirmed=0,over=false;
  for (const i of items) {
    if(i.review){reviewCount++;continue}
    if(i.status!=="active"){
      const t=Date.parse(i.recorded_at??"");
      if(i.status==="cancelled" && i.actual!=null && t>=start && t<=now)writeoffs+=Number(i.actual);
      continue;
    }
    if(!i.delivered_at){
      const risk=pendingLoss(i);
      if(risk>0)pending++;
      reserved+=risk;
      continue;
    }
    const date=Date.parse(i.delivered_at);
    if(!Number.isFinite(date)||date<start||date>now)continue;
    if(!orders.has(i.order_id))orders.set(i.order_id,[]);
    orders.get(i.order_id)!.push(i);
  }
  for(const lines of orders.values()){
    const value=lines.reduce((a,i)=>a+Number(i.price_total),0);
    if(lines.some(i=>i.actual==null)){unpriced+=value;continue}
    confirmed++;
    sales+=value;
    const charge=Number(lines[0].promo_reward);
    const diff=value-charge-lines.reduce((a,i)=>a+Number(i.actual),0);
    if(diff>0)positive+=diff;else loss-=diff;
    if(lines.some(i=>Number(i.price_total)*(1-charge/(value||1))<Number(i.actual)*.9))over=true;
  }
  loss+=writeoffs;
  const budget=positive*.2, remaining=budget-loss-reserved;
  const profit=positive-loss, after=profit-reserved;
  const rate=sales>0?after/sales:null;
  const warn=pending>0||reviewCount>0||(budget>0&&remaining<=budget*.2)||rate===null||rate<.15||unpriced>0;
  const red=over||remaining<0||(sales>0&&after<=0);
  const state=red?"需复核亏损":warn?"待核成本或额度":"正常";
  return {days,pending,reviewCount,writeoffs,confirmed,sales,unpriced,positive,loss,reserved,profit,rate,budget,remaining,state,red,warn};
}

import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";

export const operations = process.env.SX_OPERATIONS === "1";
export async function operate<T>(action: "equipment"|"stock"|"summary"|"cost"|"place"|"change"|"receive"|"recycle", body: Record<string,unknown>): Promise<T> {
  if(!operations) throw new Error("尚未启用新订单流水");
  const {data,error}=await getSupabase().rpc("sx_store",{p_action:action,p:body});
  if(error) {
    const hint = action==="equipment" ? "装备表已变化或数据冲突，本批未保存，请重新预览" :
      error.message.includes("stock shortage") ? "可用库存不足，请补货后开工，或核实成品来源" :
      error.message.includes("legacy") ? "历史单保留原记录，不自动补写库存" :
      error.message.includes("price changed") ? "会员报价已变，请重新确认" :
      error.message.includes("cannot rewind") ? "已开工或已交付，请勿倒退订单状态" :
      error.message.includes("receipt not confirmed") ? "请先确认回收单再登记到货" :
      "提交未完成，请核对状态、库存、余额及数据库版本";
    throw Object.assign(new Error(hint),{status:409});
  }
  return data as T;
}

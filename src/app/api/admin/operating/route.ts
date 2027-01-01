import "server-only";
import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {getAdminSession} from "@/lib/auth/permissions";
import {operate,operations} from "@/lib/data/operations";
import {operatingWindow,type OperatingItem} from "@/lib/calc/operating-windows";
import {rejectCrossOriginRequest} from "@/lib/auth/request-security";
export const dynamic="force-dynamic";
const denied=()=>NextResponse.json({error:"无权限"},{status:403});
export async function GET(){
  const admin=await getAdminSession();
  if(!admin?.isSuperAdmin)return denied();
  if(!operations)return NextResponse.json({enabled:false});
  try{
    const items=await operate<OperatingItem[]>("summary",{});
    return NextResponse.json({enabled:true,items,windows:[operatingWindow(items,7),operatingWindow(items,28)]},{headers:{"Cache-Control":"private, no-store"}});
  }catch{return NextResponse.json({error:"未能读取新单核算记录，请核对增量表版本"},{status:503})}
}
const save=z.object({id:z.number().int().positive(),actual:z.number().finite().nonnegative().nullable(),
  reserve:z.number().finite().nonnegative(),resolve:z.boolean(),note:z.string().trim().max(160)})
  .refine(x=>!x.resolve||!!x.note,{message:"核销需填写处理说明"});
export async function POST(req:NextRequest){
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const admin=await getAdminSession();
  if(!admin?.isSuperAdmin)return denied();
  const data=save.safeParse(await req.json().catch(()=>null));
  if(!operations||!data.success)return NextResponse.json({error:"请核对成本、预留和处置说明"},{status:400});
  try{
    await operate("cost",{...data.data,actor:admin.id});
    return NextResponse.json({ok:true});
  }catch{return NextResponse.json({error:"未保存，请刷新记录后再试"},{status:409})}
}

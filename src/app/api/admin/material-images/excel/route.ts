import "server-only";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { z } from "zod";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { listMaterialImages } from "@/lib/data/materials";
import { getSupabase } from "@/storage/database/supabase-client";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { preview } from "@/lib/data/import-preview";
import { gameName } from "@/lib/ai/game-materials";
import { unique } from "@/lib/catalog/import-plan";
export const dynamic = "force-dynamic";
const styles=["木","铁","石","棉","皮"] as const;
const image=z.object({
  kind:z.enum(["raw","semi"]), material:z.enum(styles), tier:z.enum(MATERIAL_TIERS),
  image_url:z.string().max(20_000_000).regex(/^data:image\/(?:png|jpe?g|webp);base64,[a-zA-Z0-9+/]+=*$/)
});
export async function GET(){
  try{await requirePermission("price")}catch{return NextResponse.json({error:"无权限"},{status:403})}
  const map=new Map((await listMaterialImages()).map(x=>[x.kind+x.material+x.tier,x.imageUrl]));
  const rows=[["类型","材料系","档位","游戏原名","图片数据（每列最多 30000 字符，按顺序拼接）"]];
  for(const k of ["raw","semi"] as const)for(const m of styles)for(const t of MATERIAL_TIERS){
    const url=map.get(k+m+t)??"";
    const row=[k,m,t,gameName(m,t,k)];
    for(let i=0;i<url.length;i+=30000)row.push(url.slice(i,i+30000));
    rows.push(row);
  }
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),"材料图库");
  return new NextResponse(new Uint8Array(XLSX.write(wb,{type:"buffer",bookType:"xlsx",compression:true})),{headers:{
    "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":"attachment; filename=material-library.xlsx"
  }});
}
export async function POST(req:NextRequest){
  let admin;
  try{admin=await requirePermission("price");await gateByPolicy(req,"material.image")}
  catch{return NextResponse.json({error:"需要授权"},{status:403})}
  try{
    const form=await req.formData(), file=form.get("file");
    if(!(file instanceof File)||file.size>60*1024*1024) throw new Error("请使用本站导出的图库文件，最大 60 MB");
    const wb=XLSX.read(await file.arrayBuffer(),{type:"array"});
    const sheet=wb.Sheets["材料图库"];
    if(!sheet)throw new Error("未找到材料图库工作表");
    const [head,...rows]=XLSX.utils.sheet_to_json<string[]>(sheet,{header:1,defval:"",raw:false});
    if(head?.slice(0,4).join("|")!=="类型|材料系|档位|游戏原名")throw new Error("请保留原表头");
    const old=await listMaterialImages();
    const map=new Map(old.map(x=>[x.kind+x.material+x.tier,x.imageUrl]));
    const changes:string[]=[], seen=new Set<string>(), updates=[];
    for(const [kind,material,tier,name,...chunks] of rows){
      const value=chunks.join("").trim();
      if(!value)continue;
      const r=image.safeParse({kind,material,tier,image_url:value});
      if(!r.success||gameName(material,tier,r.data.kind)!==name)throw new Error("图片、名称或档位不匹配 "+name);
      const key=kind+material+tier;
      unique(seen,key);
      if(map.get(key)===value)continue;
      changes.push((map.get(key)?"更换 ":"新增 ")+name+" "+tier);
      updates.push(r.data);
    }
    const check=preview(form,[old,updates],changes);
    if(check)return check;
    if(updates.length){
      const {error}=await getSupabase().from("material_images").upsert(updates.map(r=>({...r,updated_at:new Date().toISOString()})),{onConflict:"material,tier,kind"});
      if(error)throw new Error("图库写入失败");
      await writeAuditLog({admin,action:"material.image.merge",detail:{count:changes.length},req}).catch(()=>{});
    }
    return NextResponse.json({data:{total:changes.length}});
  }catch(e){return NextResponse.json({error:e instanceof Error?e.message:"图库文件无效"},{status:400})}
}

import assert from "node:assert/strict"
import {database,migration,sql} from "./database.mjs"
const db=await database()
const value=async(q)=>Object.values((await db.query(q)).rows[0])[0]
const op=(a,p)=>sql(db,a,{actor:1,actorName:'模拟',...p})
await db.exec(`
 insert into member_levels(id,name,markup) values(1,'模拟等级',0.3);
 insert into members(id,name,level_id,balance) values(1,'模拟会员',1,1000),(2,'模拟邀请人',1,0);
 insert into orders(order_no,buyer_name,total_price,status) values ('PAST','历史样例',555,'completed');
 insert into city_inventory(city,kind,material,tier,quantity) values('yellow','semi','铁','T6.2',10);
`)
const old=await value("select row_to_json(o) from orders o where order_no='PAST'")
await db.exec(migration)
const place=(name,price=300,delay=false)=>op("place",{
 requestId:name,intent:{name,price},delay,floor:0,
 header:{member_id:1,buyer_name:'模拟',order_no:name.slice(-8),price_tier:'模拟',payment_method:'balance',level_id:1,
 level_name:'模拟等级',markup:.30,total_cost:price*.75,total_price:price,charged:true,source:'manual',invited_by:2},
 lines:[1,2].map((i)=>({equipment_id:i,equipment_name:'测'+i,level:'T6.2',quantity:1,material_cost:1,artifact_cost:0,
 cost_total:1,price_total:price*i/3,need:[{material:'铁',tier:'T6.2',amount:4}]}))
})
const balance=async(id=1)=>Number(await value("select balance from members where id="+id))
const held=async()=>Number(await value("select coalesce(sum(units),0) from sx_stock where state='held'"))
const inventory=async()=>Number(await value("select quantity from city_inventory where city='yellow'"))
const first=crypto.randomUUID(),second=crypto.randomUUID()
const both=await Promise.allSettled([place(first),place(second)])
assert.equal(both.filter(x=>x.status==='fulfilled').length,1)
const a=both[0].value.id
assert.equal((await place(first)).replay,true)
assert.equal(await balance(),700);assert.equal(await held(),8);assert.equal(await inventory(),10)
const b=(await place(second,300,true)).id
assert.equal(await held(),10)
await assert.rejects(()=>op('change',{id:b,status:'processing'}),/stock shortage/)
assert.equal(await inventory(),10)
await op('change',{id:b,status:'cancelled'})
assert.equal(await balance(),700);assert.equal(await held(),8)
const id1=await value("select min(id) from order_items where order_id="+a)
await op('change',{id:a,cancel:[id1]});await op('change',{id:a,cancel:[id1]})
assert.equal(await balance(),800);assert.equal(await held(),4)
await op('change',{id:a,status:'processing'})
await op('change',{id:a,status:'processing'})
assert.equal(await inventory(),6);assert.equal(await held(),0)
await op('change',{id:a,status:'completed'});await op('change',{id:a,status:'completed'})
assert.equal(await balance(2),6)
await op('cost',{id:id1+1,actual:155,reserve:0,note:'模拟实耗'})
assert.equal((await op('summary',{})).filter(x=>x.actual===155).length,1)
await op('change',{id:a,status:'cancelled'})
assert.equal(await inventory(),6);assert.equal(await balance(),1000);assert.equal(await balance(2),0)
assert.equal((await op('summary',{})).filter(x=>x.review).length,1)
await assert.rejects(()=>op('cost',{id:id1+1,actual:null,resolve:true,note:'未录入净损失'}),/check writeoff/)
await op('cost',{id:id1+1,actual:15,resolve:true,note:'扣除转入现货价值后核销'})
const resolved=await op('summary',{})
assert.equal(resolved.filter(x=>x.review).length,0)
assert.equal(resolved.filter(x=>x.status==='cancelled'&&x.actual===15&&x.recorded_at).length,1)
await assert.rejects(()=>op('cost',{id:id1+1,actual:0,resolve:true,note:'重复'}),/check writeoff/)
await assert.rejects(()=>place(crypto.randomUUID(),1500,true),/insufficient funds/)
assert.equal(await held(),0);assert.equal(await balance(),1000)
const c=(await place(crypto.randomUUID(),300,true)).id
await op('change',{id:c,status:'completed',external:true})
assert.equal(await inventory(),6);assert.equal(await held(),0)
const r=await op('recycle',{header:{member_id:1,member_name:'模拟',order_no:'REC-1',total:400,
 lines:[{kind:'raw',tier:'T5.2',material:'木',quantity:5,unitPrice:80}],payout_method:'balance',delivery_place:'测试',delivery_time:'测试'}})
await assert.rejects(()=>op('receive',{id:r.id,city:'green'}),/receipt not confirmed/)
await db.query("update recycle_orders set status='confirmed' where id=$1",[r.id])
await op('receive',{id:r.id,city:'green'});await op('receive',{id:r.id,city:'green'})
await assert.rejects(()=>op('receive',{id:r.id,city:'white'}),/city changed/)
assert.equal(await balance(),1100)
assert.equal(Number(await value("select quantity from city_inventory where city='green'")),5)
await assert.rejects(()=>op("change",{id:old.id,status:'cancelled'}),/legacy order/)
assert.deepEqual(await value("select row_to_json(o) from orders o where order_no='PAST'"),old)
console.log('PASS inventory contention, replay, delay, release, partial refund, consume, promotion, manual review, rollback, external, receipt, legacy')
const before=await value("insert into equipment(name,display_name,category,part,alias) values('例','样例','配件','配件','原名') returning to_jsonb(equipment)")
const edit={before,row:{...before,alias:'别名'}}
const stale={before:{...before,id:999},row:{...before,alias:'冲突'}}
await assert.rejects(()=>op("equipment",{rows:[edit,stale]}),/stale catalog/)
assert.equal(await value("select alias from equipment limit 1"),'原名')
assert.equal((await op("equipment",{rows:[edit]})).updated,1)
assert.equal(await value("select alias from equipment limit 1"),'别名')
console.log('PASS atomic equipment update and rollback')
await db.close()

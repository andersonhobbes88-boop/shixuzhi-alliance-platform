/** Isolated test fixture. Only implements the PostgREST operations used by local tests. */
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {randomBytes, scryptSync} from 'node:crypto'
import {catalog, database, sql} from './database.mjs'
import {seedAllianceDemo} from './alliance-demo-seed.mjs'
const ident = value => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw Error('identifier')
  return '"'+value+'"'
}
const selectFields = str => str.split(/,(?![^()]*\))/).map(s=>s.trim())
const split = (field, mark) => [field.slice(0,field.indexOf(mark)),field.slice(field.indexOf(mark)+1)]

export async function localDatabase(key, password){
  const db=await database()
  const icons=JSON.parse(await readFile(new URL('icons.json',import.meta.url),'utf8'))
  const source=structuredClone(catalog)
  for(const table of ['equipment','goods_items']){
    const images=new Map(icons[table].map(x=>[x.id,x]))
    source[table]=source[table].map(row=>({...row,...images.get(row.id)}))
  }
  source.material_images=icons.material_images
  for(const [table,rows] of Object.entries(source)){
    const cols=Object.keys(rows[0]).map(ident).join(',')
    await db.query('insert into '+ident(table)+' ('+cols+') select '+cols+' from jsonb_populate_recordset(null::'+ident(table)+',$1::jsonb)',[JSON.stringify(rows)])
    if ('id' in rows[0]) await db.query("select setval(pg_get_serial_sequence($1,'id'),max(id),true) from "+ident(table),[table])
  }
  for(const [i,name] of ['owner','buyer','staff'].entries()){
    const salt=randomBytes(16).toString('hex')
    const hash=salt+':'+scryptSync(password,salt,64).toString('hex')
    await db.query('insert into members(name,login_name,password_hash,level_id,role,level_manual,is_super_admin,can_recycle,balance) values($1,$2,$3,1,$4,true,$5,true,100000000)',[['模拟店主','模拟顾客','模拟管理员'][i],name,hash,i===1?'member':'admin',i===0])
  }
  for(const f of ['20261220_terms','20261219_bazaar','20261217_frost','20261218_materials'])await db.exec(await readFile(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../migrations/20270101_alliance_core.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../migrations/20270101_alliance_identity.sql',import.meta.url),'utf8'))
  const allianceLedger=await readFile(new URL('../migrations/20270101_alliance_ledger_orders.sql',import.meta.url),'utf8')
  await db.exec(allianceLedger.replace(/grant execute on function public\.alliance_complete_service_order\(text, integer\) to service_role;\s*/g,''))
  if(process.env.SX_DEMO_ALLIANCE==='1') await seedAllianceDemo(db)
  await db.exec("insert into member_transactions(member_id,type,amount,balance_after,operator_name,remark) values(2,'consume',-33671,123456789,'模拟操作人','打造记录 DEMO-202612171234567890-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789 核对用'),(2,'refund',33671,123490460,'模拟操作人','模拟退款 · 测试展开说明');")
  await db.exec("update members set name='模拟后台长昵称零一二三四五六七八九' where id=1")
  const tables = new Set((await db.query("select tablename from pg_tables where schemaname='public'")).rows.map(r=>r.tablename))
  const server=createServer(async(req,res)=>{
    const send=(status,value)=>{
      res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'})
      res.end(JSON.stringify(value))
    }
    let table='unknown'
    try{
      if(req.headers.apikey!==key) return send(403,{message:'local only'})
      const url=new URL(req.url,'http://127.0.0.1')
      const q=url.searchParams
      const method=req.method
      table=url.pathname.split('/').at(-1)
      const chunks=[]
      for await (const chunk of req) chunks.push(chunk)
      const data=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null
      if(url.pathname==='/rest/v1/rpc/sx21_join')return send(200,(await db.query('select public.sx21_join($1::jsonb) result',[JSON.stringify(data.p)])).rows[0].result)
      if(url.pathname==='/rest/v1/rpc/sx21')return send(200,(await db.query('select public.sx21($1,$2::jsonb) result',[data.p_action,JSON.stringify(data.p)])).rows[0].result)
      if (url.pathname==='/rest/v1/rpc/sx_store') return send(200,await sql(db,data.p_action,data.p))
      const single=req.headers.accept?.includes('vnd.pgrst.object')
      if(!tables.has(table)) {
        if(!['GET','HEAD'].includes(method)) return send(404,{message:'unsupported in demo'})
        res.setHeader('Content-Range','*/0')
        return send(200,single?null:[])
      }
      const values=[]
      const bind=v=>{values.push(v==='true'?true:v==='false'?false:v);return '$'+values.length}
      const test=(k,v)=>{
        let [op,b]=split(v,'.')
        const col=ident(k)
        const operator={eq:'=',neq:'<>',gte:'>=',lte:'<=',gt:'>',lt:'<',like:'like',ilike:'ilike'}[op]
        if(op==='not') return 'not ('+test(k,b)+')'
        if(op==='is'&&['null','true','false'].includes(b))return col+' is '+b
        if(op==='in')return col+' in ('+b.slice(1,-1).split(',').map(x=>bind(x.replace(/^"|"$/g,''))).join(',')+')'
        if(!operator)throw Error('filter')
        return col+' '+operator+' '+bind(op.endsWith('like')?b.replaceAll('*','%'):b)
      }
      const where=[]
      for(const [k,v] of q){
        if(['order','offset','limit','select','columns','on_conflict'].includes(k)) continue
        if(k==='or')where.push('('+v.slice(1,-1).split(',').map(x=>test(...split(x,'.'))).join(' or ')+')')
        else where.push(test(k,v))
      }
      const predicate=where.length?' where '+where.join(' and '):''
      const t=ident(table)
      let rows=[]
      if(method==='POST'){
        const input=Array.isArray(data)?data:[data]
        if(!input.length)return send(200,[])
        const fields=Object.keys(input[0]).map(ident)
        const col=fields.join(',')
        const conflict=q.get('on_conflict')
        const update=conflict?' on conflict ('+conflict.split(',').map(ident).join(',')+') do update set '+fields.map(f=>f+'=excluded.'+f).join(','):''
        rows=(await db.query('insert into '+t+' ('+col+') select '+col+' from jsonb_populate_recordset(null::'+t+',$1::jsonb)'+update+' returning *',[JSON.stringify(input)])).rows
      }else if(method==='PATCH'||method==='DELETE'){
        if(!predicate)throw Error('missing filter')
        const cmd=method==='PATCH'?'update '+t+' set '+Object.entries(data).map(([k,v])=>ident(k)+'='+bind(v)).join(','):'delete from '+t
        rows=(await db.query(cmd+predicate+' returning *',values)).rows
      }else{
        const order=q.get('order')?.split(',').map(e=>{
          const [name,dir]=e.split('.')
          return ident(name)+(dir==='desc'?' desc':' asc')
        }).join(',')
        rows=(await db.query('select * from '+t+predicate+(order?' order by '+order:''),values)).rows
      }
      const total=rows.length,start=Number(q.get('offset')||0)
      rows=rows.slice(start,start+Number(q.get('limit')||total))
      res.setHeader('Content-Range',(rows.length?start+'-'+(start+rows.length-1):'*')+'/'+total)
      const fields=selectFields(q.get('select')||'*')
      for(const row of rows){
        for(const f of fields){
          if(f.includes('member_levels('))row.member_levels=(await db.query('select * from member_levels where id=$1',[row.level_id])).rows[0]
          if(f.includes('members('))row.members=(await db.query('select id,name from members where id=$1',[row.member_id])).rows[0]
          if(f.includes('order_items('))row.order_items=(await db.query('select * from order_items where order_id=$1',[row.id])).rows
        }
        if(!fields.includes('*')) for(const k of Object.keys(row))if(!fields.some(f=>f===k||f.includes(k+'(')))delete row[k]
      }
      send(200,single?(rows[0]??null):rows)
    }catch(error){
      const message=error.code==='P0001'?error.message:'Unsupported operation in local fixture'
      console.warn('Fixture',/^[a-z_]+$/.test(table)?table:'invalid',error.code||'syntax',error.code==='P0001'?message:'')
      send(409,{message})
    }
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  return {url:'http://127.0.0.1:'+server.address().port,close:async()=>{server.close();server.closeAllConnections();await db.close()}}
}


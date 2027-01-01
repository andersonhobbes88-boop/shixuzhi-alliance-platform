import {PGlite} from '@electric-sql/pglite'
import {readFile} from 'node:fs/promises'
const source = path => readFile(new URL(path,import.meta.url),'utf8')
export const catalog=JSON.parse(await source('catalog.json'))
export const migration=await source('../migrations/20261216_operations.sql')
export const sql=async(db,action,p)=> (await db.query("select public.sx_store($1,$2::jsonb) data",[action,JSON.stringify(p)])).rows[0].data
export async function database(){
 const db=new PGlite()
 await db.exec(await source('mock-tables.sql'))
 // This test double is installed only in memory. The real deployment uses its existing balance RPC.
 await db.exec(`create function public.apply_balance_tx(p_member_id int,p_type text,p_amount numeric,p_order_id int,p_operator_id int,p_operator_name text,p_remark text,p_floor numeric)
 returns numeric language plpgsql as $$
 declare b numeric;
 begin
 update members set balance=balance+p_amount where id=p_member_id and (p_floor is null or balance+p_amount>=p_floor) returning balance into b;
 if not found then raise exception 'insufficient funds';end if;
 insert into member_transactions(member_id,type,amount,balance_after,order_id,operator_id,operator_name,remark) values(p_member_id,p_type,p_amount,b,p_order_id,p_operator_id,p_operator_name,p_remark);
 return b;
 end;$$;`)
 await db.exec(migration)
 return db
}

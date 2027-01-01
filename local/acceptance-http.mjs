const base='http://127.0.0.1:39167';
async function req(path, options={}) { const res=await fetch(base+path, options); const body=await res.text(); return {status:res.status, headers:Object.fromEntries(res.headers), body}; }
function cookieOf(h){ const s=h['set-cookie']||''; return s.split(';')[0]; }
let r=await req('/api/alliance/orders'); console.log('anon orders',r.status,r.body.slice(0,120));
r=await req('/api/alliance/points'); console.log('anon points',r.status,r.body.slice(0,120));
r=await req('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({loginName:'demouser',password:'DemoOnly-User-2027',scope:'member'})}); console.log('member login',r.status); const memberCookie=cookieOf(r.headers); console.log('member cookie?',Boolean(memberCookie));
r=await req('/api/alliance/points',{headers:{cookie:memberCookie}}); console.log('member points',r.status,r.body.slice(0,160));
r=await req('/api/alliance/points',{method:'POST',headers:{cookie:memberCookie,'content-type':'application/json'},body:JSON.stringify({action:'issue_silver',silver:10000,sourceRef:'audit:member',idempotencyKey:'audit:member:1'})}); console.log('member points POST',r.status,r.body.slice(0,160));
r=await req('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({loginName:'demoprovider',password:'DemoOnly-Provider-2027',scope:'member'})}); const providerCookie=cookieOf(r.headers); console.log('provider login',r.status);
r=await req('/api/alliance/orders/demo-order-expedition-001',{headers:{cookie:providerCookie}}); console.log('assigned provider completed GET',r.status,r.body.slice(0,220));
r=await req('/api/alliance/orders/demo-order-ore-001',{headers:{cookie:providerCookie}}); console.log('open public GET',r.status,r.body.slice(0,220));
r=await req('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({loginName:'demouser',password:'DemoOnly-User-2027',scope:'member'})}); const buyerCookie=cookieOf(r.headers); console.log('buyer login',r.status);
r=await req('/api/alliance/orders/demo-order-expedition-001',{headers:{cookie:buyerCookie}}); console.log('buyer completed GET',r.status,r.body.slice(0,180));

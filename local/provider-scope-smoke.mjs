const base='http://127.0.0.1:39167';
async function req(path, options={}) { const res=await fetch(base+path, options); return {status:res.status, text:await res.text()}; }
function cookie(headers){const s=headers.get('set-cookie')||'';return s.split(';')[0]}
let res=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({loginName:'demoprovider',password:'DemoOnly-Provider-2027',scope:'member'})});
const ck=cookie(res.headers); let out=await req('/api/alliance/orders?scope=provider',{headers:{cookie:ck}}); console.log('provider scope',out.status,out.text.slice(0,500));

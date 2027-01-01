"""Run the production build with disposable PostgreSQL data, no external requests."""
from pathlib import Path
from urllib.parse import urlparse
from types import SimpleNamespace
import io, os, secrets, socket, subprocess, time, uuid, json
from playwright.sync_api import sync_playwright, expect
from openpyxl import Workbook
root = Path(__file__).resolve().parent.parent
with socket.socket() as check:
    check.bind(('127.0.0.1',0))
    port = check.getsockname()[1]
base=f'http://127.0.0.1:{port}'
pw=secrets.token_hex(20)
env={**os.environ,"SX_AUTOTEST":"1","SX_DEMO_PORT":str(port),"SX_TEST_PASSWORD":pw}
srv=subprocess.Popen(["node","local/demo.mjs"],cwd=root,env=env,stdin=subprocess.PIPE)
failed=[]
out = root.parent/'本地验收' if os.getenv('SX_EVIDENCE')=='1' else None
if out:
    out.mkdir(exist_ok=True)
def verify(label, test):
    print("PASS" if test else "FAIL",label,flush=True)
    if not test: failed.append(label)
def api(api,method,path,expect_status=200,**kw):
    res=api.fetch(base+path,method=method,timeout=40000,**kw)
    data=res.json()
    if res.status!=expect_status:
        print('Unexpected response',path,res.status,str(data.get('error',''))[:130])
        raise AssertionError(path)
    return data
def tests(browser,requests=None):
    def context():
        if not browser: return SimpleNamespace(request=requests.new_context())
        ctx=browser.new_context(viewport={'width':1420,'height':950},locale='zh-CN',service_workers="block")
        ctx.route("**/*",lambda r:r.continue_() if urlparse(r.request.url).hostname=='127.0.0.1' else r.abort())
        return ctx
    guest=context()
    buyer,owner,staff=context(),context(),context()
    op='/api/admin/operating'
    for ctx,name in [(guest,None),(buyer,'buyer'),(staff,'staff'),(owner,'owner')]:
        if name:
            api(ctx.request,'POST','/api/auth/login',data={'loginName':name,'password':pw})
        r=api(ctx.request,'GET',op,200 if name=='owner' else 403)
        verify('GET permissions '+str(name), [w['days'] for w in r['windows']]==[7,28] if name=='owner' else 'items' not in r)
        if name!='owner':api(ctx.request,'POST',op,403,data={})
    def quote(rows):return api(buyer.request,'POST','/api/quote',data={'items':rows})['lines']
    item={'equipmentId':3,'level':'T6.2','quantity':1}
    x,y,z=quote([item,dict(item,equipmentId=96,level='T7.2'),dict(item,level='T6.0')])
    verify('verified public quote',abs(x['priceTotal']-395305.70*1.3)<.02 and 'costTotal' not in x)
    alt=api(buyer.request,'POST','/api/calculate',data=item)['data']
    verify('same price on both APIs',alt['priceTotal']==x['priceTotal'] and alt['crafting']==x['crafting'])
    verify('price breakdown',round(x['crafting']+sum(r['subtotal'] for r in x['materials']),2)==x['pricePerUnit'])
    verify('artifact inquiry and base level',y['notReady'] and y['priceTotal']==0 and z['saleBlocked'])
    args=dict(requestId=str(uuid.uuid4()),paymentMethod="balance",items=[dict(item,expectedPrice=x['priceTotal']-1)])
    def order(code):return api(buyer.request,'POST','/api/orders',code,data=args)
    verify('price changed',order(409).get('reprice'))
    args['items'][0]['expectedPrice']=x['priceTotal']
    verify('delay confirmation',order(409).get('needConfirm'))
    args['confirmShortage']=True
    saved=order(200)['data']
    verify('replay',order(200)['data'].get('replay'))
    verify('buyer order privacy','totalCost' not in saved and 'costTotal' not in saved['items'][0])
    verify('history privacy','totalCost' not in api(buyer.request,'GET','/api/orders')['data'][0])
    route='/api/orders/'+str(saved['id'])
    pending=api(owner.request,'GET',op)['items'][0]
    api(owner.request,'POST',op,data={'id':pending['item_id'],'actual':saved['totalPrice']+500,'reserve':0,'resolve':False,'note':'预估外购'})
    verify('advance warning',api(owner.request,'GET',op)['windows'][0]['reserved']==500)
    api(owner.request,'POST',op,data={'id':pending['item_id'],'actual':None,'reserve':0,'resolve':False,'note':'等票据'})
    api(owner.request,'PATCH',route,data={'status':'processing','external':True})
    api(owner.request,'PATCH',route,data={'status':'completed'})
    current=api(owner.request,'GET',op)
    verify('unpriced separate',current['windows'][0]['unpriced']==saved['totalPrice'])
    api(owner.request,'POST',op,data={'id':current['items'][0]['item_id'],'actual':saved['totalPrice']+1000,'reserve':0,'resolve':False,'note':'模拟外购'})
    window=api(owner.request,'GET',op)['windows'][0]
    verify('loss review',window['red'] and window['loss']==1000)
    recycle=api(buyer.request,'GET','/api/recycle')['data']
    verify('historical cells excluded',not any(r['tier']=='T7.3' or r['tier']=='T6.0' for r in recycle))
    unit=next(r['price'] for r in recycle if r['tier']=='T6.2' and r['material']=='铁' and r['kind']=='raw')
    recycle_args={'lines':[{'material':'铁','tier':'T6.2','kind':'raw','quantity':5,'expectedUnit':unit+1}],'deliveryPlace':'望帝一层','deliveryTime':'全天均可','payoutMethod':'balance'}
    verify('recycle reprice',api(buyer.request,'POST','/api/recycle/orders',409,data=recycle_args).get('reprice'))
    recycle_args['lines'][0]['expectedUnit']=unit
    receipt=api(buyer.request,'POST','/api/recycle/orders',201,data=recycle_args)['data']
    incoming='/api/recycle/orders/'+str(receipt['id'])
    api(owner.request,'PATCH',incoming,data={'status':'confirmed'})
    api(owner.request,'PATCH',incoming,422,data={'status':'done'})
    done=api(owner.request,'PATCH',incoming,data={'status':'done','city':'green'})['data']
    verify('receipt and balance',done['status']=='done' and done['balance_applied'])
    api(owner.request,'PATCH',incoming,409,data={'status':'done','city':'green'})
    def upload(path,content,**fields):
        file={"name":"local.xlsx","mimeType":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","buffer":content}
        return owner.request.post(base+path,multipart={'file':file,**fields},timeout=60000)
    choices={'prices/excel?type=materials':'01_原材料价格','material-images/excel':'02_材料图库','prices/excel?type=artifacts':'03_神器价格','equipment/excel':'04_装备库','goods/excel':'05_物品库'}
    for kind,title in choices.items():
        path='/api/admin/'+kind
        book=owner.request.get(base+path)
        if not book.ok:
            verify(kind+' export',False)
            continue
        if out:
            (out/(title+'.xlsx')).write_bytes(book.body())
            historical = root.parent.parent/'outputs/20261212_五库模板'
            source = next(historical.glob(title[:2]+'_*.xlsx'),None)
            if source and title[:2]!='02':
                old=upload(path,source.read_bytes())
                result=old.json()
                verify('historical preview '+title[:2],old.ok and 'preview' in result)
                print("Historical",title[:2],old.status,len(result.get('preview',{}).get('changes',[])),len(result.get('preview',{}).get('impact',[])),str(result.get('error',''))[:95],flush=True)
        check=upload(path,book.body())
        result=check.json()
        changes=result.get('preview',{}).get('changes')
        verify(kind+' roundtrip',changes==[])
        if changes!=[]:print('check',check.status,str(result.get('error',''))[:120],str(changes)[:135])
    def sample(head,row):
        workbook=Workbook()
        workbook.active.append(head)
        workbook.active.append(row)
        stream=io.BytesIO()
        workbook.save(stream)
        return stream.getvalue()
    eq_path='/api/admin/equipment/excel'
    change=sample(['ID','装备名','别称'],[3,None,'无敌头、试算别称'])
    before=upload(eq_path,change).json()['preview']
    verify('equipment partial preview',len(before['changes'])==1)
    eq_write=upload(eq_path,change,revision=before['revision'])
    verify('equipment transaction',eq_write.ok and eq_write.json()['data']['updated']==1)
    check=upload(eq_path,change).json()
    verify('equipment update kept original IDs',check['preview']['changes']==[])
    wb=Workbook()
    wb.active.append(['档位','铁','木'])
    wb.active.append(['T6.2',0,None])
    buf=io.BytesIO()
    wb.save(buf)
    path='/api/admin/prices/excel?type=materials'
    preview=upload(path,buf.getvalue()).json()['preview']
    verify('blank preserved, zero counted',preview['zeros']==len(preview['changes'])==1 and len(preview['impact'])>1)
    rev=preview['revision']
    verify('confirm zero required',upload(path,buf.getvalue(),revision=rev).status==422)
    verify('incremental update',upload(path,buf.getvalue(),revision=rev,confirmZero='1').ok and quote([item])[0]['notReady'])
    verify('old preview rejected',upload(path,buf.getvalue(),revision=rev,confirmZero='1').status==409)
    verify('previous order unchanged',api(owner.request,'GET',op)['items'][0]['price_total']==saved['totalPrice'])
    if not browser: return
    page=buyer.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror',lambda x:print('PageError',str(x)[:85]))
    page.goto(base+'/?tab=calc',wait_until='domcontentloaded')
    expect(page.get_by_text("装备选购",exact=True).first).to_be_visible()
    verify('customer navigation','交付利润与亏损预警' not in page.locator('body').inner_text())
    page.wait_for_load_state('networkidle')
    picker=page.get_by_text("选择装备",exact=True).first.locator('..').locator('button').first
    picker.click()
    page.wait_for_timeout(300)
    search=page.get_by_placeholder("搜索装备名 / 部件")
    for word in ['无敌头','远征骑士头盔']:
        search.fill(word)
        expect(page.get_by_text('远征骑士头盔',exact=True).first).to_be_visible()
        verify('search '+word,True)
    if out:page.screenshot(path=str(out/'装备检索.png'))
    page.keyboard.press('Escape')
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(400)
    if out:page.screenshot(path=str(out/'移动端.png'))
    verify('mobile width',page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
    admin=owner.new_page()
    admin.goto(base+'/admin?tab=dashboard',wait_until='domcontentloaded')
    admin.wait_for_timeout(1800)
    expect(admin.get_by_text("交付利润与亏损预警",exact=False).first).to_be_visible(timeout=15000)
    if out:admin.screenshot(path=str(out/'店主看板.png'))
    verify('dashboard renders','需复核亏损' in admin.locator('body').inner_text())
try:
    for _ in range(180):
        if srv.poll()!=None:raise RuntimeError('local server did not start')
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=.4): break
        except OSError: time.sleep(.4)
    with sync_playwright() as p:
        browser=None if os.getenv('SX_API_ONLY') else p.chromium.launch(channel="msedge",headless=True,args=['--disable-background-networking','--disable-sync'])
        tests(browser,p.request)
        if browser:browser.close()
    assert not failed, failed
finally:
    if srv.poll()==None:
        srv.stdin.write(b'stop\n')
        srv.stdin.flush()
        srv.wait(timeout=25)

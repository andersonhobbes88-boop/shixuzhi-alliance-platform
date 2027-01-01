import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync} from 'node:fs'
import {localDatabase} from './bridge.mjs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
if (!existsSync('.next/BUILD_ID')) throw Error('请先完成本地构建')
if (['.env','.env.production','.env.local','.env.production.local'].some(x=>existsSync(x))) throw Error('请使用无环境配置的优化副本')
const key = randomBytes(32).toString('hex')
const fixture = await localDatabase(key, process.env.SX_TEST_PASSWORD || randomBytes(32).toString('hex'))
const port=Number(process.env.SX_DEMO_PORT||39166)
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(PATH|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|HOME|LANG)$/i.test(name)))
Object.assign(env,{
  SX21_INGEST_TOKEN:(process.env.SX_TEST_PASSWORD||key)+'i',SX21_MASTERY_TOKEN:(process.env.SX_TEST_PASSWORD||key)+'m',SX21_CRON_TOKEN:(process.env.SX_TEST_PASSWORD||key)+'c',NODE_ENV:'production',SX_LOCAL_DEMO:'1',NEXT_TELEMETRY_DISABLED:'1',SX_WANGDI:'1',SX_OPERATIONS:'1',SX_DEMO_ALLIANCE:process.env.SX_DEMO_ALLIANCE==='1'?'1':'0',
  COZE_SUPABASE_URL:fixture.url,COZE_SUPABASE_ANON_KEY:key,COZE_SUPABASE_SERVICE_ROLE_KEY:key,
  COZE_SENSITIVE_SECRET:randomBytes(32).toString('hex'),COZE_PROJECT_ENV:'PROD'
})
const child=spawn(process.execPath,['--require','./local/loopback.cjs','node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{env,stdio:['ignore','inherit','inherit'],windowsHide:true})
const stop=()=>child.kill()
process.on('SIGINT',stop)
process.on('SIGTERM',stop)
if(process.env.SX_AUTOTEST==='1'){
  process.stdin.on('data',stop)
  process.stdin.on('end',stop)
}
child.once('exit',async code=>{await fixture.close();process.exit(code??0)})

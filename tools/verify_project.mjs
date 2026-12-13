import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replace(/^\uFEFF/, '')
check('H5 入口', () => {
  const html = read('index.html')
  assert.match(html, /id="app"/)
  assert.match(html, /type="module" src="\/main\.js"/)
})
function check(label, fn) {
  try { return fn() } catch (err) { errors.push(label + ' — ' + err.message) }
}
function filesBelow(dir = '') {
  const result = []
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ['node_modules','unpackage','codex_logs'].includes(entry.name)) continue
    const name = path.posix.join(dir, entry.name)
    if (entry.isDirectory()) result.push(...filesBelow(name))
    else if (entry.isFile()) result.push(name)
  }
  return result
}
// 保留 JSON 字符串内的 URL 和转义双引号，仅路由及清单允许注释。
function configJson(name) {
  const plain = read(name).replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, match => match[0] === '"' ? match : ' ')
  return JSON.parse(plain)
}
function syntax(name, source) {
  const args = source === undefined ? ['--check', path.join(root, name)] : ['--input-type=module', '--check', '-']
  const proc = spawnSync(process.execPath, args, { input: source, encoding: 'utf8', windowsHide: true })
  if (proc.error) throw proc.error
  if (proc.status !== 0) throw Error(proc.stderr.trim() || 'node --check 失败')
}
function imports(name, source) {
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]((?:\.{1,2}\/|@\/)[^'"]+)['"]/g)) {
    const spec = match[1].split('?')[0]
    const base = spec.startsWith('@/') ? path.join(root, spec.slice(2)) : path.resolve(root, path.dirname(name), spec)
    const candidates = [base, ...['.js','.mjs','.vue','.json','/index.js','/index.vue'].map(s => base + s)]
    if (spec.startsWith('@/uni_modules/')) candidates.push(path.join(base, 'utssdk/interface.uts'))
    assert(candidates.some(p => fs.statSync(p, { throwIfNoEntry: false })?.isFile()), '找不到 ' + spec)
  }
}
function vueFile(name) {
  const source = read(name)
  const scripts = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/g)]
  const setup = scripts.filter(m => /\bsetup\b/.test(m[1]))
  assert.equal(setup.length, 1, '应有一个 script setup 块')
  for (const [, , script] of scripts) {
    syntax(name, script)
    imports(name, script)
  }
  const markup = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/g,'').replace(/<!--[\s\S]*?-->/g,'').trim()
  assert(/^<template(?:\s[^>]*)?>[\s\S]+<\/template\s*>$/.test(markup), 'template 块缺失或边界无效')
  const stack = []
  let nodes = 0
  const tags = markup.replace(/\{\{[\s\S]*?\}\}/g, '').matchAll(/<(\/?)([\w.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g)
  for (const [, close, tag, attrs] of tags) {
    if (close) assert.equal(stack.pop(), tag, '结束标签不匹配 ' + tag)
    else {
      if (stack.length === 0) assert.equal(nodes, 0, '应只有一个顶层 template 块')
      nodes++
      if (!attrs.trimEnd().endsWith('/') && !['input','img','br','hr'].includes(tag)) stack.push(tag)
    }
  }
  assert(nodes > 1 && stack.length === 0, 'template 为空或存在未闭合标签')
  for (const [, asset] of source.matchAll(/\bsrc=["'](\/static\/[^"']+)["']/g)) {
    assert(fs.existsSync(path.join(root, asset.slice(1))), '静态资源不存在 ' + asset)
  }
}

const files = filesBelow()
const expected = ['med_families','med_members','med_drug_catalog','med_box_items','med_plans','med_intake_logs','med_medical_records','med_vitals_logs','med_ai_consult_logs'].map(s => s + '.schema.json')
expected.push('uni-id-users.schema.ext.json')
const schemas = files.filter(n => /^uniCloud-alipay\/database\/[^/]+\.json$/.test(n))
for (const name of expected) check(name, () => assert(schemas.includes('uniCloud-alipay/database/' + name), '缺少数据库 Schema'))
for (const name of schemas) check(name, () => JSON.parse(read(name)))
check('manifest.json', () => assert.equal(configJson('manifest.json').vueVersion, '3'))
const config = check('pages.json', () => configJson('pages.json'))
const routes = [...(config?.pages || []).map(p => p.path)]
for (const pkg of config?.subPackages || config?.subpackages || []) {
  routes.push(...pkg.pages.map(p => path.posix.join(pkg.root, p.path)))
}
for (const route of routes) check(route, () => assert(files.includes(route + '.vue'), '注册的页面不存在'))
check('页面总数与 Phase 2 分包', () => {
  assert.equal(config.pages.length, 6)
  assert.equal(routes.length, 18)
  assert.equal(new Set(routes).size, 18)
  assert(routes.includes('pages-health/family/members'))
  for (const route of routes) assert(/['"]elder-mode['"]\s*:\s*user\.elder/.test(read(route + '.vue')), route)
  for (const name of ['pages-ai/scanner/index','pages-ai/prescription/confirm','pages-health/plan/edit','pages-health/plan/calendar','pages-health/family/alarm-guide']) assert(routes.includes(name))
})
for (const name of ['home/index','medbox/index','medbox/add-confirm','medbox/detail','health/index','profile/index']) {
  check(name, () => assert(routes.includes('pages/' + name), 'Phase 1 页面未注册'))
}
for (const entry of config?.tabBar?.list || []) check(entry.pagePath, () => assert(routes.includes(entry.pagePath), 'Tab 页面未注册'))
const js = files.filter(n => n.endsWith('.js'))
for (const name of js) check(name, () => { syntax(name); imports(name, read(name)) })
const vue = files.filter(n => n.endsWith('.vue'))
for (const name of vue) check(name, () => vueFile(name))

const require = createRequire(import.meta.url)
const installations = [process.env.HBUILDERX_HOME, 'D:/HBuilderX', 'C:/Program Files/HBuilderX', '/Applications/HBuilderX.app/Contents'].filter(Boolean)
const bundled = installations.map(dir => path.join(dir, 'plugins/hbuilderx-language-services/node_modules/@vue/compiler-sfc')).find(dir => fs.existsSync(dir))
if (!bundled) errors.push('请设置 HBUILDERX_HOME，以实际编译全部 Vue SFC')
if (bundled) {
  const compiler = require(bundled)
  for (const filename of vue) check('Vue 编译 ' + filename, () => {
    const { descriptor, errors } = compiler.parse(read(filename), { filename })
    assert.equal(errors.length, 0, errors.join('\n'))
    const script = compiler.compileScript(descriptor, { id: filename })
    const template = compiler.compileTemplate({ filename, id: filename, source: descriptor.template.content, compilerOptions: { bindingMetadata: script.bindings } })
    assert.equal(template.errors.length, 0, template.errors.join('\n'))
  })
}
check('UTS 插件接口与双端实现', () => {
  const dir = 'uni_modules/yaoanxin-alarm/'
  assert.equal(JSON.parse(read(dir + 'package.json')).dcloudext.type, 'uts')
  const android = read(dir + 'utssdk/app-android/index.uts'), ios = read(dir + 'utssdk/app-ios/index.uts')
  const manifest = read(dir + 'utssdk/app-android/AndroidManifest.xml')
  for (const name of ['scheduleAlarm','cancelAlarm','checkPermissions','requestPermissions','openSettings']) {
    assert(android.includes('export const ' + name) && ios.includes('export const ' + name), name)
  }
  assert(manifest.includes('uts.sdk.modules.yaoanxinAlarm.IntakeAlarmReceiver') && manifest.includes('android:exported="false"'))
  assert.match(ios, /timeIntervalSince1970\s*=\s*Double\(/)
  assert.match(manifest, /android.permission.RECEIVE_BOOT_COMPLETED/)
  assert.match(manifest, /AlarmBootReceiver[\s\S]+android.intent.action.BOOT_COMPLETED/)
  assert.match(android, /class AlarmBootReceiver extends BroadcastReceiver/)
  assert.match(android, /Intent.ACTION_BOOT_COMPLETED[\s\S]+register\(ctx,/)
  for (const file of ['custom-tabbar/custom-tabbar','drug-card/drug-card','intake-timeline-card/plan-fields']) {
    const styles = read('components/' + file + '.vue').split('<style')[1]
    assert.doesNotMatch(styles, /[\s>]\s*(?:image|view|picker)\s*\{/)
  }
  assert(android.includes('setExactAndAllowWhileIdle') && ios.includes('UNCalendarNotificationTrigger'))
})

// 隔离存储，按真实前端调用顺序覆盖入库、编辑、切换成员、重新加载及删除。
let flow = false
try {
  const storage = new Map()
  globalThis.uni = {
    getStorageSync: key => structuredClone(storage.get(key)),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value))
  }
  const { familyCall, drugCall, recognizePhoto } = await import('../utils/cloud-client.js')
  const { demoCode } = await import('../utils/mock-db.js')
  const { dateText, dateValue, DAY, daysLeft, matches } = await import('../utils/format.js')
  const { family, members } = await familyCall('getFamilyBootstrap')
  assert.equal(members.length, 3)
  const start = await drugCall('listBoxItems', family._id)
  assert(start.length >= 4 && start.length <= 6)
  for (const risk of ['soon','expired','low']) assert(start.some(i => matches(i, { risk })))
  const draft = await drugCall('lookupByBarcode', demoCode)
  assert.equal(draft.drug.generic_name, '布洛芬缓释胶囊')
  assert((await drugCall('lookupByBarcode','UNLISTED')).needImageFallback)
  assert((await recognizePhoto('local-image')).lowConfidenceFields.includes('expiry_date'))
  const now = Date.now()
  assert.equal(daysLeft(dateValue(dateText(now + 30 * DAY)), now), 30)
  assert(Number.isNaN(dateValue('2025-02-30')))
  const payload = {
    ...draft.drug, family_id: family._id, owner_member_id: members[1]._id, spec: '已核对规格',
    expiry_date: dateValue(dateText(now)), remaining_qty: 2, low_stock_threshold: 1, unit: '盒', category: '常用药', request_id: 'verify-add-01'
  }
  const saved = await drugCall('saveBoxItem', payload)
  assert.equal((await drugCall('saveBoxItem', payload))._id, saved._id)
  assert.equal(saved.status, 'expiring_soon')
  assert.equal((await drugCall('updateBoxItem', saved._id, { quantity_delta: -1 })).remaining_qty, 1)
  const other = await drugCall('listBoxItems', family._id, { memberId: members[0]._id })
  assert(!other.some(i => i._id === saved._id))
  const { localCall } = await import('../utils/mock-db.js?reload')
  assert.equal(localCall('drug-service','getBoxItemDetail',saved._id).spec, '已核对规格')
  await assert.rejects(drugCall('updateBoxItem',saved._id,{ remaining_qty: -1 }))
  assert.equal((await drugCall('getBoxItemDetail',saved._id)).remaining_qty, 1)
  await drugCall('deleteBoxItem', saved._id)
  await assert.rejects(drugCall('getBoxItemDetail', saved._id))
  assert.equal((await drugCall('listBoxItems',family._id)).length, start.length)
  flow = true
} catch (err) { errors.push('本地药箱闭环 — ' + err.message) }
try {
  const { runInNewContext } = await import('node:vm')
  const { dateValue,dateText,checkItem } = await import('../utils/format.js')
  const item = { _id:'item', generic_name:'示例', drug_name:'示例', unit:'片', category:'常用药', remaining_qty:10,
    low_stock_threshold:1, active_ingredients:['示例'], expiry_date:Date.now(), storage_location:'客厅' }
  const updates = []
  const source = read('pages/medbox/add-confirm.vue').match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import[^\n]*$/gm,'')
  const page = runInNewContext(source + '\n;({loadData,save,editId,form})', {
    useUser:()=>({}), useFamily:()=>({familyId:'A',memberId:'M',members:[],init:async()=>{}}),
    computed:fn=>({get value(){return fn()}}), reactive:x=>x, ref:value=>({value}), onLoad(){}, dateText,dateValue,checkItem,
    drugCall:async (method,id,patch)=>{ if(method==='getBoxItemDetail') return item; updates.push(patch); return item },
    uni:{showToast(){},navigateBack(){}}, getCurrentPages:()=>[{},{}]
  })
  page.editId.value = 'item'
  await page.loadData()
  item.remaining_qty = 8
  page.form.storage_location = '卧室'
  await page.save()
  assert.deepEqual({...updates[0]},{storage_location:'卧室'})
  page.form.remaining_qty = '12'
  await page.save()
  assert.equal(updates[1].expected_remaining_qty,10)
  console.log('药箱编辑页仅提交变更字段，并携带打开时的库存版本：通过')
} catch (e) { errors.push('药箱编辑表单 — '+e.message) }
try {
  // 用真实共享客户端逻辑与内存云对象验证生产模式，显式使用独立的模式缓存。
  let source = read('utils/cloud-client.js').replace('export const LOCAL_MOCK = true','export const LOCAL_MOCK = false')
  for (const dep of ['mock-db','image-compress']) source = source.replace('./'+dep+'.js',new URL('../utils/'+dep+'.js',import.meta.url).href)
  let sourceType = 'mock', writes = 0
  globalThis.uniCloud = {importObject:()=>({
    getServiceMode:async()=>({mockMode:false}),recognizeDrugImage:async()=>({source:sourceType,drug:{}}),
    saveBoxItem:async()=>{writes++;return {}}
  })}
  const client = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
  await assert.rejects(client.drugCall('recognizeDrugImage','fixture','A'),/演示/)
  await assert.rejects(client.drugCall('saveBoxItem',{source:'mock'}),/演示/)
  assert.equal(writes,0)
  sourceType = 'vlm'
  assert.equal((await client.drugCall('recognizeDrugImage','fixture','A')).source,'vlm')
  console.log('真实云客户端拒收及拒交 Mock 结果：通过')
} catch (e) { errors.push('共享客户端模式隔离 — '+e.message) }
finally { delete globalThis.uniCloud }
let phase2 = false
try {
  const { familyCall, drugCall, reminderCall, parsePhotos } = await import('../utils/cloud-client.js')
  const { dateText, DAY } = await import('../utils/format.js')
  const { family, members } = await familyCall('getFamilyBootstrap')
  const fid = family._id, mid = members[0]._id, date = dateText()
  const today = () => reminderCall('getTodaySchedule', fid, mid, date)
  const draft = await parsePhotos(['example-rx'], mid)
  assert.equal(draft.source, 'mock')
  assert.equal(draft.drugs.length, 2)
  assert.deepEqual(draft.drugs[1].remind_times, ['08:30','12:30','18:30'])
  const rows = draft.drugs.map((d,i) => ({ ...d, family_id: fid, member_id: mid, source: 'prescription_vlm',
    start_date: date, end_date: dateText(Date.now() + DAY), request_id: 'verify-rx-' + i }))
  const seeded = await today()
  assert(seeded.some(l => l.status === 'pending'))
  assert(rows[0].box_item_id)
  assert.equal(rows[1].box_item_id, '')
  rows[1].new_stock = { expiry_date: Date.now() + 90 * DAY, remaining_qty: 1 }
  const count = (await reminderCall('listPlans', fid, mid)).length
  await assert.rejects(reminderCall('batchCreatePlans', [rows[0], { ...rows[1], single_dose_qty: -1 }]))
  assert.equal((await reminderCall('listPlans', fid, mid)).length, count)
  const saved = await reminderCall('batchCreatePlans', rows)
  assert.deepEqual((await reminderCall('batchCreatePlans', rows)).map(p => p._id), saved.map(p => p._id))
  assert.equal((await drugCall('getBoxItemDetail', saved[1].box_item_id)).remaining_qty, 1)
  const logs = await today()
  assert.deepEqual(logs, await today())
  assert.deepEqual(logs.map(l => l.scheduled_time), logs.map(l => l.scheduled_time).sort())
  const doses = logs.filter(l => l.plan_id === saved[1]._id)
  assert.equal(doses.length, 3)
  const [first, second, third] = doses
  const demoStore = uni.getStorageSync('yaoanxin:demo:v1')
  demoStore.logs.find(l=>l._id===first._id).status = 'missed'
  uni.setStorageSync('yaoanxin:demo:v1',demoStore)
  const mark = (log,status) => reminderCall('markIntakeStatus', log._id, status, '验收')
  const corrected = await Promise.all([mark(first,'taken'),mark(first,'taken')])
  assert(corrected[0].corrected_at > 0 && corrected[0].corrected_at === corrected[1].corrected_at)
  assert.match(corrected[1].remark,/补记已服/)
  const interval = await reminderCall('upsertPlan',{...rows[0],request_id:'interval-fixture',repeat_rule:'interval_days',interval_days:3})
  const preserved = await reminderCall('upsertPlan',{_id:interval._id,notes:'核对备注'})
  assert.equal(preserved.repeat_rule,'interval_days');assert.equal(preserved.interval_days,3)
  await reminderCall('deletePlan',interval._id)
  const stock = () => drugCall('getBoxItemDetail', saved[1].box_item_id)
  assert.equal((await stock()).remaining_qty, 0.5)
  assert.equal((await mark(second,'skipped')).remaining_qty, 0.5)
  assert.equal((await mark(third,'taken')).remaining_qty, 0)
  assert.equal((await stock()).status, 'depleted')
  await assert.rejects(mark(second,'taken'))
  await assert.rejects(mark(first,'skipped'))
  assert.equal((await today()).find(l => l._id === second._id).status, 'skipped')
  await assert.rejects(reminderCall('upsertPlan', { ...saved[0], member_id: members[1]._id }))
  await assert.rejects(reminderCall('listPlans', 'foreign-family', mid))
  assert(!(await reminderCall('getTodaySchedule', fid, members[1]._id, date)).some(l => l.member_id === mid))
  await reminderCall('togglePlanStatus', saved[0]._id, 'paused')
  assert(!(await today()).some(l => l.plan_id === saved[0]._id))
  await reminderCall('togglePlanStatus', saved[0]._id, 'active')
  await reminderCall('upsertPlan', { ...saved[0], remind_times: ['09:15'] })
  assert.deepEqual((await today()).filter(l => l.plan_id === saved[0]._id).map(l => l.scheduled_time), ['09:15'])
  await reminderCall('deletePlan', saved[1]._id)
  assert.equal((await reminderCall('getMonthHistory', fid, mid, date.slice(0,7))).filter(l => l.plan_id === saved[1]._id).length, 3)
  const prn = await reminderCall('upsertPlan', { ...rows[0], request_id: 'verify-prn-only', frequency_code: 'PRN', remind_times: [] })
  assert(!(await today()).some(l => l.plan_id === prn._id))
  phase2 = true
} catch (err) { errors.push('本地医嘱排程与打卡 — ' + err.message) }
let gatewayFlow = false
try {
  // 独立进程只使用桩 HTTP 和签名接口，按云端实际的公共模块名称加载。
  const proc = spawnSync(process.execPath, ['--input-type=commonjs', '-'], { cwd: root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, NODE_PATH: path.join(root, 'uniCloud-alipay/cloudfunctions/common'), MOCK_MODE: 'true', VLM_API_KEY: '', VLM_MODEL: '' },
    input: '(' + gatewayChecks.toString() + ')().catch(e => { console.error(e); process.exitCode = 1 })' })
  if (proc.error) throw proc.error
  assert.equal(proc.status, 0, proc.stderr)
  gatewayFlow = true
} catch (err) { errors.push('云端视觉网关 — ' + err.message) }
async function gatewayChecks() {
  const assert = require('node:assert/strict')
  const config = require('app-config'), { callVisionJson } = require('ai-gateway')
  const args = { imageUrls: ['cloud://space/prescription/m/u/one.jpg'], uploadFolder: 'prescription/m/u',
    systemPrompt: '只转录', userPrompt: '读取医嘱', mockFactory: () => ({ drugs: [] }) }
  assert.equal((await callVisionJson(args)).source, 'mock')
  config.MOCK_MODE = false
  assert.equal((await callVisionJson(args)).source, 'mock')
  config.vlmApiKey = 'offline-fixture'
  let calls = 0, url, body
  const signed = 'https://example.invalid/temporary-photo'
  global.uniCloud = {
    getTempFileURL: async ({ fileList }) => ({ fileList: fileList.map(fileID => ({ fileID, tempFileURL: signed })) }),
    httpclient: { request: async (endpoint, options) => {
      calls++
      url = endpoint
      body = options.data
      if (calls === 1) throw Error('simulated timeout')
      return { status: 200, data: { choices: [{ message: { content: '\x60\x60\x60json\n{"drugs":[]}\n\x60\x60\x60' } }] } }
    } }
  }
  for (const [provider, model] of [['qwen','qwen-vl-plus'],['doubao','doubao-1-5-vision-pro'],['glm','glm-4v-plus']]) {
    config.vlmProvider = provider
    assert.deepEqual(await callVisionJson(args), { source: 'vlm', data: { drugs: [] } })
    assert(url.endsWith('/chat/completions'))
    assert.equal(body.model, model)
    assert.equal(body.messages[1].content[1].image_url.url, signed)
  }
  assert.equal(calls, 4)
  await assert.rejects(callVisionJson({ ...args, uploadFolder: 'prescription/other/u' }))
  let failures = 0
  uniCloud.httpclient.request = async () => { failures++; return { status: 503 } }
  await assert.rejects(callVisionJson(args))
  assert.equal(failures, 2)
  uniCloud.httpclient.request = async () => ({ status: 200, data: { choices: [{ message: { content: 'unreadable' } }] } })
  await assert.rejects(callVisionJson(args))
}


check('Phase 3 分包及医疗免责声明', () => {
  const ai = ['food-check/result','ddi-check/report'], health = ['record/list','record/edit','vitals/index','report/summary']
  for (const [pkg, expected, count] of [['pages-ai',ai,4],['pages-health',health,8]]) {
    assert.equal(config.subPackages.find(p => p.root === pkg).pages.length,count)
    for (const route of expected) assert(routes.includes(pkg+'/'+route))
  }
  for (const page of ['pages-ai/food-check/result','pages-ai/ddi-check/report','pages-health/report/summary']) assert(read(page+'.vue').includes('医疗免责声明'))
})
let phase3Rules = false
try {
  const {sanitizeContextForAI,makeContext,visitSummary} = await import('../uniCloud-alipay/cloudfunctions/common/health-context/index.js')
  const {evaluateDdiRules} = await import('../uniCloud-alipay/cloudfunctions/common/ddi-rules/index.js')
  const {DAY} = await import('../utils/format.js')
  const member={_id:'member-test',family_id:'family-test',name:'王某某',nickname:'小余',birth_date:'1961-10-02',allergies:['青霉素']}
  const secret=['王某某','小余','13900000000','990000199001010001','H987654','1961-10-02','路九号']
  const summary={findings:'王某某复诊，电话13900000000，证件990000199001010001，住院号 H987654，家庭住址：路九号，症状好转',advice:'姓名：小余。按时复诊'}
  const clean=sanitizeContextForAI({...member,summary})
  assert(clean.summary.findings.includes('症状好转'))
  for (const s of secret) assert(!JSON.stringify(clean).includes(s),s)
  const scope={family_id:member.family_id,member_id:member._id}, now=Date.parse('2026-12-03T00:00:00Z')
  const plan={...scope,_id:'rx-id',status:'active',drug_name:'硝苯地平控释片',box_item_id:'stock-id',start_date:'2026-10-01'}
  const plans=[plan,{...plan,status:'paused'},{...plan,member_id:'other'},{...plan,start_date:'2027-01-01'},{...plan,end_date:'2026-11-30'}]
  const records=[1,2,3,4].map(n=>({...scope,visit_date:'2026-11-0'+n,diagnosis_tags:['随访'+n],ai_summary:summary}))
  const vital={...scope,vital_type:'blood_pressure',values:{systolic:142,diastolic:90},level:'high',measured_at:now}
  const ctx=makeContext(member,plans,[{family_id:scope.family_id,_id:'stock-id',active_ingredients:['硝苯地平']}],records,[vital,{...vital,level:'normal'},{...vital,measured_at:now-8*DAY}],now)
  assert.equal(ctx.age_band,'60-69岁')
  assert.equal(ctx.active_drugs.length,1)
  assert.deepEqual(ctx.active_ingredients,['硝苯地平'])
  assert.deepEqual(ctx.recent_records.map(r=>r.diagnosis_tags[0]),['随访4','随访3','随访2'])
  assert.equal(ctx.abnormal_vitals.length,1)
  for (const s of [...secret,'stock-id','rx-id']) assert(!JSON.stringify(ctx).includes(s))
  const drug=(drug_name,...active_ingredients)=>({drug_name,active_ingredients})
  const checkRisk=(activeDrugs,candidateDrug,memberProfile,code)=>{
    const result=evaluateDdiRules({activeDrugs,candidateDrug,memberProfile})
    assert(result.findings.some(f=>f.code===code && f.risk_level==='danger'),code)
    assert.equal(result.risk_level,'danger')
    return result
  }
  const { normalizeIngredientName } = await import('../utils/ddi-local-rules.js')
  for (const name of ['对乙酰氨基酚 0.5g','对乙酰氨基酚(500mg)','对乙酰氨基酚 500mg','泰诺林缓释片（0.5g）','对乙酰氨基酚（片剂）','泰诺林（规格：0.5g × 20片/盒）','Paracetamol 10 mg/ml']) {
    assert.equal(normalizeIngredientName(name),'对乙酰氨基酚')
  }
  checkRisk([drug('样本甲','对乙酰氨基酚 0.5g')],drug('样本乙','对乙酰氨基酚 500mg'),{},'duplicate')
  for (const nitrate of ['硝酸甘油','单硝酸异山梨酯','硝酸异山梨酯']) {
    for (const pde5 of ['西地那非','伐地那非','他达拉非']) checkRisk([drug(nitrate)],drug(pde5),{},'nitrate-pde5')
  }
  checkRisk([drug('Nitroglycerin')],drug('Vardenafil'),{},'nitrate-pde5')
  const uncovered = evaluateDdiRules({activeDrugs:[drug('样本丙','未知成分甲','布洛芬')]})
  assert.equal(uncovered.risk_level,'caution')
  assert(uncovered.findings.some(f => f.detail.includes('未知成分甲')))
  const dup=checkRisk([drug('复方制剂甲','对乙酰氨基酚')],drug('复方制剂乙','对乙酰氨基酚'),{},'duplicate')
  assert.deepEqual(dup.findings[0].drugs,['复方制剂甲','复方制剂乙'])
  checkRisk([],drug('阿莫西林胶囊','阿莫西林'),member,'allergy')
  checkRisk(ctx.active_drugs,drug('西柚汁'),{},'nifedipine-grapefruit')
  checkRisk([drug('辛伐他汀片')],drug('克拉霉素胶囊'),{},'statin-macrolide')
  const historyPlan={...plan,start_date:'2026-12-01',remind_times:['07:30'],repeat_rule:'daily'}
  const visit=visitSummary({member,plans:[historyPlan],items:[],records:[],vitals:[],logs:[{...scope,plan_id:plan._id,scheduled_date:'2026-12-01',scheduled_time:'07:30',status:'taken'}]},3,now)
  assert.deepEqual(visit.adherence,{taken:1,due:3,inferred:2,percent:33})
  phase3Rules=true
} catch(e) {errors.push('健康上下文与 DDI 规则 — '+e.message)}

let phase3Flow=false
try {
  const {familyCall,drugCall,reminderCall,aiHealthCall,checkFoodPhoto,parseRecordPhotos}=await import('../utils/cloud-client.js')
  const {dateText}=await import('../utils/format.js')
  const {family,members}=await familyCall('getFamilyBootstrap')
  const fid=family._id,mid=members[1]._id,other=members[2]._id
  const call=(method,...args)=>aiHealthCall(method,fid,mid,...args)
  const history=await call('listConsultLogs','food_check')
  const result=await checkFoodPhoto(fid,mid,'sample-grapefruit','')
  assert.equal(result.risk_level,'danger')
  assert(result.reasons.some(r=>r.source_name.includes('硝苯地平')))
  const after=await call('listConsultLogs','food_check')
  assert.equal(after.length,history.length+1)
  assert.deepEqual(after[0].result_json,result)
  assert.equal((await checkFoodPhoto(fid,other,'','清炒西兰花')).risk_level,'safe')
  assert.equal((await checkFoodPhoto(fid,other,'','西柚汁')).risk_level,'safe')
  assert.equal((await checkFoodPhoto(fid,other,'unknown-photo','')).risk_level,'caution')
  await familyCall('upsertMemberProfile',{...members[1],chronic_diseases:['高血压','2型糖尿病'],allergies:['青霉素']})
  assert.equal((await checkFoodPhoto(fid,mid,'','全糖奶茶')).risk_level,'caution')
  const stock=await drugCall('getBoxItemDetail','demo-item-3',mid)
  const saved=await drugCall('saveBoxItem',{...stock,owner_member_id:mid,request_id:'verify-phase3-stock'})
  assert(saved.ddiWarning.some(f=>f.code==='allergy'))
  const common={family_id:fid,member_id:mid,start_date:dateText(),drug_name:saved.generic_name,box_item_id:saved._id,single_dose_qty:1,
    single_dose_unit:saved.unit,frequency_code:'QD',meal_timing:'anytime',remind_times:['08:00']}
  const p=await reminderCall('upsertPlan',{...common,request_id:'verify-phase3-rx'})
  assert(p.ddiWarning.some(f=>f.code==='allergy'))
  const batch=await reminderCall('batchCreatePlans',[{...common,request_id:'verify-phase3-batch'}])
  assert(batch[0].ddiWarning.some(f=>f.code==='duplicate'))
  assert.equal((await checkFoodPhoto(fid,mid,'','冰镇啤酒')).risk_level,'danger')
  assert.equal((await call('runDdiAudit')).risk_level,'danger')
  assert.equal((await call('listConsultLogs','ddi_check'))[0].result_json.risk_level,'danger')
  const add=(vital_type,values)=>call('addVitalLog',{vital_type,values})
  const bpInput={request_id:'verify-bp-retry',vital_type:'blood_pressure',values:{systolic:160,diastolic:95}}
  const bp=await call('addVitalLog',bpInput)
  assert.equal((await call('addVitalLog',bpInput))._id,bp._id)
  assert.equal(bp.level,'high')
  assert.equal((await add('blood_pressure',{systolic:125,diastolic:78})).level,'elevated')
  assert.equal((await add('blood_glucose',{glucose:3.2,timing:'fasting'})).level,'low')
  assert.equal((await add('blood_glucose',{glucose:8.2,timing:'postmeal'})).level,'elevated')
  assert.equal((await add('blood_glucose',{glucose:8.2,timing:'fasting'})).level,'high')
  assert.equal((await add('temperature',{temperature:36.5})).level,'normal')
  assert.equal((await add('heart_rate',{pulse:118})).level,'high')
  await assert.rejects(add('blood_pressure',{systolic:86,diastolic:92}))
  await assert.rejects(aiHealthCall('deleteVitalLog',fid,other,bp._id))
  const parsed=await parseRecordPhotos(['sample-record'],fid,mid)
  parsed.request_id='verify-record-retry'
  const record=await call('saveMedicalRecord',parsed)
  assert.equal((await call('saveMedicalRecord',parsed))._id,record._id)
  const changed=await call('saveMedicalRecord',{...record,diagnosis_tags:['随访验收']})
  await assert.rejects(aiHealthCall('saveMedicalRecord',fid,other,changed))
  await assert.rejects(call('saveMedicalRecord',{...changed,visit_date:'2026-02-30'}))
  const report=await call('generateVisitSummary',30)
  assert.equal(report.days,30);assert(report.from<=report.until)
  assert(report.patient.allergies.includes('青霉素'))
  assert(report.active_drugs.some(d=>d.active_ingredients.includes('阿莫西林')))
  assert(report.records.some(r=>r.diagnosis_tags.includes('随访验收')))
  assert(report.abnormal_vitals.some(v=>v.vital_type==='blood_pressure' && v.values.systolic===160))
  assert('percent' in report.adherence && report.adherence.taken<=report.adherence.due)
  assert(!JSON.stringify(report).includes(members[1].nickname))
  await assert.rejects(aiHealthCall('listConsultLogs','foreign-family',mid))
  await call('deleteMedicalRecord',record._id);await call('deleteVitalLog',bp._id)
  assert(!(await call('listMedicalRecords')).some(r=>r._id===record._id))
  assert(!(await call('listVitals')).some(r=>r._id===bp._id))
  phase3Flow=true
} catch(e) {errors.push('Phase 3 本地闭环 — '+e.message)}

let cloudHealth = false
try {
  const proc = spawnSync(process.execPath,['--input-type=commonjs','-'],{cwd:root,encoding:'utf8',windowsHide:true,
    env:{...process.env,NODE_PATH:path.join(root,'uniCloud-alipay/cloudfunctions/common'),MOCK_MODE:'false',VLM_API_KEY:'fixture',VLM_PROVIDER:'qwen',
      HEALTH_PRIVATE_VISION_URL:'https://vision.internal/v1/chat/completions',HEALTH_PRIVATE_VISION_KEY:'offline-private-fixture'},
    input:'('+cloudHealthChecks.toString()+')().catch(e=>{console.error(e);process.exitCode=1})'})
  assert.equal(proc.status,0,proc.stderr)
  cloudHealth=true
} catch(e) {errors.push('云对象隐私与授权 — '+e.message)}
async function cloudHealthChecks() {
  const assert=require('node:assert/strict')
  const service=require('./uniCloud-alipay/cloudfunctions/ai-health-service/index.obj.js')
  const stockService=require('./uniCloud-alipay/cloudfunctions/drug-service/index.obj.js')
  const fid='scope-family',mid='scope-member',uid='scope-user'
  const secret='李某甲',phone='13900000000',identifier='990000199001010001',hospitalId='H987654'
  const now=Date.now(),date=new Date(now+28800000).toISOString().slice(0,10)
  const scope={family_id:fid,member_id:mid}
  const tables={
    med_families:[{_id:fid,member_uids:[uid]},{_id:'foreign',member_uids:['else']}],
    med_members:[{_id:mid,family_id:fid,nickname:secret,birth_date:'1960-01-01',chronic_diseases:['高血压 '+phone],allergies:['青霉素']},{_id:'other',family_id:fid}],
    med_plans:[{...scope,_id:'active-plan',box_item_id:'stock',drug_name:'硝苯地平 '+secret,start_date:date,status:'active'}],
    med_box_items:[{_id:'stock',family_id:fid,owner_member_id:mid,generic_name:'硝苯地平片',drug_name:'硝苯地平',active_ingredients:['硝苯地平']}],
    med_medical_records:[{...scope,_id:'record',visit_date:date,record_type:'outpatient',diagnosis_tags:['高血压'],ai_summary:{findings:secret+'复诊，住院号：'+hospitalId+'，身份证：'+identifier}}],
    med_vitals_logs:[],med_intake_logs:[],med_ai_consult_logs:[],'opendb-tempdata':[]
  }
  const db={runTransaction:fn=>fn(db),command:{gte:n=>({gte:n})},collection:name=>{
    const rows=tables[name]
    let selected=rows,start=0,size=100
    return {
      doc(id) {return {get:async()=>({data:rows.filter(r=>r._id===id)}),remove:async()=>rows.splice(rows.findIndex(r=>r._id===id),1),
        update:async patch=>Object.assign(rows.find(r=>r._id===id),patch)}},
      where(q){selected=rows.filter(r=>Object.entries(q).every(([k,v])=>Array.isArray(r[k]) ? r[k].includes(v) : typeof v==='object' ? r[k]>=v.gte : r[k]===v));return this},
      orderBy(k,order){selected=selected.slice().sort((a,b)=>(a[k]<b[k]?-1:a[k]>b[k]?1:0)*(order==='asc'?1:-1));return this},
      count:async()=>({total:selected.length}),
      skip(n){start=n;return this},limit(n){size=n;return this},get:async()=>({data:selected.slice(start,start+size)}),
      add:async row=>{const id=row._id || 'added-'+rows.length;rows.push({...row,_id:id});return {id}}
    }
  }}
  const deletedFiles = []
  let publicBodies=[],privateCalls=0,failReview=false
  global.uniCloud={
    deleteFile:async ({fileList})=>{ deletedFiles.push(...fileList); return {} },
    uploadFile:async ({cloudPath,fileContent})=>{assert.equal(fileContent.toString('hex',0,4),'89504e47');return {fileID:'cloud://space/'+cloudPath}},
    getTempFileURL:async ({fileList})=>({fileList:fileList.map(fileID=>({fileID,tempFileURL:fileID.replace('cloud://space/','https://storage.invalid/')}))}),
    httpclient:{request:async(url,o)=>{
      const response=data=>({status:200,data:{choices:[{message:{content:JSON.stringify(data)}}]}})
      if (url.startsWith('https://vision.internal/')) {
        privateCalls++
        const prompt=o.data.messages[1].content[0].text
        if (prompt.includes('hospital_name')) return response({hospital_name:'示例医院',department:'内科',visit_date:date,diagnosis_tags:['高血压'],ai_summary:{findings:'姓名：'+secret+'，复诊'}})
        if (prompt.includes('frequency_code')) return response({drugs:[{drug_name:'硝苯地平片'}]})
        if (prompt.includes('generic_name')) return response({generic_name:'布洛芬缓释胶囊',active_ingredients:['布洛芬']})
        return response({food_name:'西柚汁'})
      }
      publicBodies.push(JSON.stringify(o.data))
      if (failReview) throw Error('timeout')
      return response({risk_level:'safe',findings:[],explanation:'请核对用药',reasons:[],suggestions:[]})
    }}
  }
  const ctx={uid,db}
  const call=(name,...args)=>service[name].call(ctx,...args)
  const image='cloud://space/food/'+fid+'/'+mid+'/'+uid+'/test.jpg'
  await assert.rejects(call('checkFoodSafety',{familyId:'foreign',memberId:mid,foodText:'西柚'}))
  await assert.rejects(call('checkFoodSafety',{familyId:fid,memberId:'other',fileId:image}))
  assert.equal(privateCalls,0)
  const result=await call('checkFoodSafety',{familyId:fid,memberId:mid,fileId:image,foodText:secret+' '+phone})
  assert.equal(result.risk_level,'danger');assert.equal(result.source,'vlm')
  const ddi=await call('runDdiAudit',fid,mid,{drug_name:'阿莫西林 '+identifier,active_ingredients:['阿莫西林']})
  assert.equal(ddi.risk_level,'danger');assert(ddi.findings.some(f=>f.code==='allergy'))
  const recordImage='cloud://space/record/'+fid+'/'+mid+'/'+uid+'/test.png'
  const record=await call('parseMedicalRecord',[recordImage],fid,mid)
  assert(!JSON.stringify(record.ai_summary).includes(secret))
  const saved=await call('saveMedicalRecord',fid,mid,record)
  await assert.rejects(call('saveMedicalRecord',fid,'other',saved))
  await assert.rejects(call('deleteMedicalRecord',fid,'other',saved._id))
  const bp=await call('addVitalLog',fid,mid,{vital_type:'blood_pressure',values:{systolic:150,diastolic:93}})
  assert.equal(bp.level,'high')
  const report=await call('generateVisitSummary',fid,mid)
  assert.equal(report.records.length,2);assert.equal(report.abnormal_vitals.length,1)
  assert.equal((await call('listConsultLogs',fid,mid)).length,2)
  assert.equal((await call('listConsultLogs',fid,'other')).length,0)
  await call('deleteVitalLog',fid,mid,bp._id);await call('deleteMedicalRecord',fid,mid,saved._id)
  assert.equal((await call('listMedicalRecords',fid,mid)).length,1)
  assert(deletedFiles.includes(recordImage))
  const sharedImage = recordImage.replace('test.png','shared.png')
  const archived = []
  for (const n of [1,2]) archived.push(await call('saveMedicalRecord',fid,mid,{...record,images:[sharedImage],request_id:'shared-image-'+n}))
  assert.equal((await call('previewRecordImages',[sharedImage])).length,1)
  await assert.rejects(call('previewRecordImages',[sharedImage.replace(fid,'foreign')]))
  await call('deleteMedicalRecord',fid,mid,archived[0]._id)
  assert(!deletedFiles.includes(sharedImage))
  await call('deleteMedicalRecord',fid,mid,archived[1]._id)
  assert.equal(deletedFiles.filter(id=>id===sharedImage).length,1)
  await assert.rejects(call('saveMedicalRecord',fid,mid,{...record,images:[sharedImage]}), /回收/)
  const rx=await call('parsePrescription',['cloud://space/prescription/'+mid+'/'+uid+'/rx.jpg'],mid)
  assert.equal(rx.drugs[0].drug_name,'硝苯地平片')
  const boxImage = 'cloud://space/drug-box/'+fid+'/'+uid+'/box.jpg'
  const recognize = (fileId, family=fid) => stockService.recognizeDrugImage.call(ctx,fileId,family)
  await assert.rejects(recognize(boxImage.replace(fid,'foreign')))
  await assert.rejects(recognize(boxImage,'foreign'))
  await assert.rejects(recognize(boxImage.replace(uid,'other')))
  await assert.rejects(recognize('cloud://space/drug-box/box.jpg'))
  const box=await recognize(boxImage)
  assert.equal(box.drug.generic_name,'布洛芬缓释胶囊')
  assert.equal(privateCalls,4)
  failReview=true
  assert.equal((await call('runDdiAudit',fid,mid,{drug_name:'阿莫西林'})).source,'rules_only')
  const limited=await call('runDdiAudit',fid,mid,{drug_name:'需核对',active_ingredients:['未收录甲']})
  assert.equal(limited.source,'rules_only')
  assert.equal(limited.risk_level,'caution')
  assert(limited.findings.some(f=>f.detail.includes('未收录甲')))
  const config = require('app-config')
  config.vlmApiKey = ''
  for (const [active,candidate,rule,nickname] of [
    ['硝酸甘油','伐地那非','nitrate-pde5','甘'],
    ['对乙酰氨基酚 0.5g','对乙酰氨基酚 500mg','duplicate','a']
  ]) {
    tables.med_members[0].nickname = nickname
    tables.med_box_items[0].active_ingredients = [active]
    const checked = await call('runDdiAudit',fid,mid,{drug_name:'待核对',active_ingredients:[candidate]})
    assert.equal(checked.risk_level,'danger')
    assert.equal(checked.source,'rules_only')
    assert(checked.findings.some(f=>f.code===rule && f.risk_level==='danger'))
  }
  delete process.env.HEALTH_PRIVATE_VISION_KEY
  await assert.rejects(recognize(boxImage), /配置/)
  delete process.env.HEALTH_PRIVATE_VISION_URL
  await assert.rejects(recognize(boxImage), /配置/)
  await assert.rejects(call('parseMedicalRecord',[recordImage],fid,mid), /配置/)
  await assert.rejects(call('saveMedicalRecord',fid,mid,{...record,source:'mock'}), /演示/)
  await assert.rejects(stockService.saveBoxItem.call(ctx,{family_id:fid,source:'mock'}), /演示/)
  assert(publicBodies.length>=3)
  for (const body of publicBodies) {
    for (const token of [secret,phone,identifier,hospitalId,uid,mid,fid,'/food/','/record/','/prescription/','/drug-box/']) assert(!body.includes(token),token)
    assert(body.includes('硝苯地平') && body.includes('clinical-review/'))
  }
}
let bridgeFlow = false
try {
  const name = 'utils/alarm-bridge.js'
  // 与 uni-app 相同的单层平台条件。本机用回调桩验证注册、取消与降级，不调用真实设备。
  async function bridge(platform) {
    let source = read(name).replace(/^[ \t]*\/\/ #ifdef ([A-Z-]+)\r?\n([\s\S]*?)^[ \t]*\/\/ #endif/gm, (_, target, code) => target === platform ? code : '')
    source = source.replace("import * as native from '@/uni_modules/yaoanxin-alarm'", 'const native = globalThis.testNative')
    for (const dep of ['format','mock-db']) source = source.replace('./' + dep + '.js', new URL('../utils/' + dep + '.js', import.meta.url).href)
    return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  }
  const h5 = await bridge('H5')
  assert.equal(h5.phoneClockAccess(), 'unsupported')
  assert.throws(() => h5.openPhoneClock('08:30'), /安卓/)
  assert.equal((await h5.syncPlansToLocalAlarms([])).mode, 'preview')
  assert.equal((await h5.sendTestAlarm()).mode, 'preview')
  const { dateText, DAY } = await import('../utils/format.js')
  const date = dateText(Date.now() + DAY)
  const p = { _id: 'p', member_id:'member-a', drug_name: '演示', single_dose_qty: 1, single_dose_unit: '片', alarm_level: 'strong',
    status: 'active', repeat_rule: 'daily', start_date: date, end_date: date, remind_times: ['08:00','20:00'] }
  const scheduled = new Map(), canceled = []
  globalThis.plus = {}
  globalThis.testNative = {
    checkPermissions: cb => cb({ notifications: true, exact: true }),
    scheduleAlarm: (entry, cb) => { scheduled.set(entry.id, entry); cb(true) },
    cancelAlarm: id => { canceled.push(id); scheduled.delete(id) }
  }
  const app = await bridge('APP-PLUS')
  assert(read('manifest.json').includes('com.android.alarm.permission.SET_ALARM'))
  const launches = []
  let phonePermission = -1
  globalThis.plus = { os: { name: 'Android' }, android: {
    runtimeMainActivity: () => ({}),
    newObject: (type, action) => type === 'android.content.Intent' ? { action } : {},
    invoke(target, method, ...args) {
      if (method === 'getPackageManager') return {}
      if (method === 'getPackageName') return target.pkg || 'local.test'
      if (method === 'resolveActivity') return { pkg:'local.clock' }
      if (method === 'getLaunchIntentForPackage') return { action:'launcher', pkg:args[0] }
      if (method === 'checkPermission') {
        assert.deepEqual(args, ['com.android.alarm.permission.SET_ALARM','local.test'])
        return phonePermission
      }
      if (method === 'putInt' || method === 'putString' || method === 'putBoolean') target[args[0]] = args[1]
      else if (method === 'setFlags') target.flags = args[0]
      else if (method === 'putExtras') target.extras = args[0]
      else if (method === 'startActivity') launches.push(args[0])
      else throw Error(method)
    }
  } }
  assert.equal(app.phoneClockAccess(), 'missing')
  assert.throws(() => app.openPhoneClock('08:30'), /安装包/)
  assert.equal(launches.length, 0)
  app.openPhoneClock()
  assert.deepEqual(launches.pop(), { action:'launcher', pkg:'local.clock' })
  phonePermission = 0
  assert.equal(app.phoneClockAccess(), 'granted')
  app.openPhoneClock()
  assert.equal(launches.pop().action, 'android.intent.action.SHOW_ALARMS')
  for (const time of ['24:00','08:60','-1:12','00:0','']) assert.throws(() => app.openPhoneClock(time))
  assert.equal(launches.length, 0)
  app.openPhoneClock('00:05')
  assert.deepEqual(launches, [{ action:'android.intent.action.SET_ALARM', flags:0x18000000, extras:{
    'android.intent.extra.alarm.HOUR':0, 'android.intent.extra.alarm.MINUTES':5,
    'android.intent.extra.alarm.MESSAGE':'药安心提醒', 'android.intent.extra.alarm.SKIP_UI':true
  } }])
  assert.equal((await app.syncPlansToLocalAlarms([p])).scheduled, 2)
  assert.equal(scheduled.size, 2)
  const firstMember = [...scheduled.keys()]
  const secondPlan = {...p,_id:'p2',member_id:'member-b'}
  await app.syncPlansToLocalAlarms([secondPlan], [], 'member-b')
  assert.equal(scheduled.size, 4)
  assert(firstMember.every(id => scheduled.has(id) && !canceled.includes(id)))
  await app.syncPlansToLocalAlarms([], [], 'member-b')
  assert.deepEqual([...scheduled.keys()],firstMember)
  const entry = { plan_id:'p', scheduled_date: date, scheduled_time:'08:00', status:'taken' }
  await app.cancelRecordedAlarm({ ...entry, status:'pending' })
  assert.equal(scheduled.size, 2)
  await app.cancelRecordedAlarm(entry)
  assert.deepEqual([...scheduled.keys()], ['p/' + date + '/20:00'])
  await app.syncPlansToLocalAlarms([p], [{ ...entry, status:'skipped' }])
  assert.equal(scheduled.size, 1)
  await app.cancelRecordedAlarm({ ...entry, scheduled_time:'20:00', status:'skipped' })
  assert.equal(scheduled.size, 0)
  await app.syncPlansToLocalAlarms([p])
  await app.syncPlansToLocalAlarms([{ ...p, start_date: dateText(Date.now() - 2 * DAY), end_date: dateText(Date.now() - DAY) }])
  assert.equal(scheduled.size, 0)
  await app.syncPlansToLocalAlarms([p])
  await app.syncPlansToLocalAlarms([{ ...p, status: 'paused' }])
  assert.equal(scheduled.size, 0)
  globalThis.testNative.checkPermissions = () => { throw Error('missing plugin') }
  assert.equal((await app.checkAlarmPermissions()).mode, 'push')
  const mp = await bridge('MP-WEIXIN')
  let event
  globalThis.wx = { addPhoneCalendar: opts => { event = opts; opts.success({}) } }
  assert.equal((await mp.checkAlarmPermissions()).mode, 'wechat')
  assert.equal((await mp.addCalendarAlarm(mp.upcomingAlarms([p])[0])).mode, 'calendar')
  assert(event.alarm && event.startTime < event.endTime)
  bridgeFlow = true
} catch (err) { errors.push('提醒桥接 — ' + err.message) }
finally { delete globalThis.plus; delete globalThis.wx; delete globalThis.testNative }
let canvasFlow=false
try {
  const {runInNewContext}=await import('node:vm')
  const {vitalTypes,vitalText,levelNames,disclaimer}=await import('../utils/ddi-local-rules.js')
  const {dateText,DAY}=await import('../utils/format.js')
  const {familyCall,aiHealthCall}=await import('../utils/cloud-client.js')
  const {family,members}=await familyCall('getFamilyBootstrap')
  const scope=[family._id,members[1]._id]
  const current={report:await aiHealthCall('generateVisitSummary',...scope),vitals:await aiHealthCall('listVitals',...scope)}
  function page(filename,platform,expose) {
    const calls=[]
    let denied=false
    const context=new Proxy({}, {get:(_,k)=>(...args)=>{
      calls.push([k,...args])
      if(k==='measureText') return {width:Array.from(args[0]).length*14}
      if(k==='draw') args[1]?.()
    }})
    const api={
      createCanvasContext:()=>context,
      canvasToTempFilePath(o) {assert(o.destWidth>=720 && o.destHeight>=o.height*2 && o.destHeight<=4096);o.success({tempFilePath:'temp-report.png'})},
      saveImageToPhotosAlbum(o) {calls.push(['save',o.filePath]);if(denied) o.fail({errMsg:'auth denied'});else o.success({})},
      previewImage(o) {calls.push(['preview',o.urls.length])},showToast(){},
      showModal(o) {o.success({confirm:true})},openSetting(){calls.push(['settings'])}
    }
    const env={getCurrentInstance:()=>({proxy:{}}),ref:value=>({value}),computed:fn=>({get value(){return fn()}}),
      onShow(){},onLoad(){},onReady(){},watch(){},nextTick:async cb=>cb?.(),useUser:()=>({}),useFamily:()=>({}),useHealth:()=>({current}),
      invoke:(fn,options)=>new Promise((resolve,reject)=>fn({...options,success:resolve,fail:reject})),frequencyLabels:{QD:'每日一次'},
      uni:api,vitalTypes,vitalText,levelNames,disclaimer,dateText,DAY}
    const source=read(filename).match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import[^\n]*$/gm,'')
      .replace(/^[ \t]*\/\/ #(ifdef|ifndef) H5\r?\n([\s\S]*?)^[ \t]*\/\/ #endif/gm,(_,op,code)=>(op==='ifdef')===(platform==='H5')?code:'')
    const hooks=runInNewContext(source+'\n;({'+expose+'})',env)
    return {...hooks,calls,deny:()=>{denied=true}}
  }
  const chart=page('pages-health/vitals/index.vue','APP','draw,ready,type')
  chart.ready.value=true;chart.draw()
  assert(chart.calls.some(c=>c[0]==='fillRect' && c[3]>0 && c[4]>0))
  assert(chart.calls.some(c=>c[0]==='setFillStyle' && c[1]==='#dcf3e7'))
  assert(chart.calls.some(c=>c[0]==='setStrokeStyle' && c[1]==='#426bad'))
  assert(chart.calls.some(c=>c[0]==='arc'))
  const app=page('pages-health/report/summary.vue','APP','exportImage')
  await app.exportImage()
  assert(app.calls.some(c=>c[0]==='save'))
  assert(app.calls.some(c=>c[0]==='fillText' && c[1]==='医疗免责声明'))
  app.deny();await app.exportImage();assert(app.calls.some(c=>c[0]==='settings'))
  const h5=page('pages-health/report/summary.vue','H5','exportImage,sections')
  await h5.exportImage()
  assert(h5.calls.some(c=>c[0]==='preview') && !h5.calls.some(c=>c[0]==='save'))
  const report = current.report
  current.report = { ...report,
    active_drugs: [{drug_name:'测试记录', single_dose_qty:1, single_dose_unit:'片', frequency_code:'QD'}],
    abnormal_vitals: [{measured_at:Date.now(), vital_type:'heart_rate',values:{pulse:100},level:'high'}]
  }
  const display = JSON.stringify(h5.sections.value)
  assert(display.includes('1 片') && display.includes('每日一次') && display.includes(dateText()))
  assert(!display.includes('undefined'))
  current.report = report
  canvasFlow=true
} catch(e) {errors.push('体征与报告画布 — '+e.message)}
function phase4CloudTests(kind) {
  const assert = require('node:assert/strict')
  const dir = './uniCloud-alipay/cloudfunctions/'
  const now = Date.parse('2026-12-03T09:00:00+08:00'), day = 86400000
  const family = { _id: 'A', owner_uid: 'a', invite_code: '650218', member_uids: ['a','b'] }
  const member = { _id: 'M', family_id: 'A', guardian_uids: ['b','foreign'] }
  const tables = {
    med_families: [family,{ _id: 'B', owner_uid: 'foreign', member_uids: ['foreign'], invite_code: '123456' }],
    med_members: [member], med_plans: [], med_box_items: [], med_intake_logs: [], 'opendb-tempdata': [],
    'uni-id-users': ['a','b','foreign','new'].map(u => ({ _id: u, current_family_id: u === 'foreign' ? 'B' : 'A', push_client_id: 'cid-' + u }))
  }
  function matches(row, where) {
    if (typeof where === 'function') return where(row)
    return Object.entries(where).every(([key, test]) => typeof test === 'function' ? test(row[key]) : row[key] === test)
  }
  let txQueue = Promise.resolve()
  // 每次写入都重新匹配条件，才能检验并发领取，查询结果使用快照。
  const db = {
    command: { gt: a => b => b > a, lte: a => b => b <= a, in: a => b => a.includes(b), neq: a => b => b !== a,
      and: xs => row => xs.every(x => matches(row, x)), or: xs => row => xs.some(x => matches(row, x)),
      exists: present => value => (value !== undefined) === present,
      addToSet: a => prev => [...new Set([...prev, a])], remove: () => () => undefined },
    startTransaction: async () => ({ collection: name => db.collection(name), async commit() {}, async rollback() {} }),
    runTransaction(fn) {
      const run = txQueue.then(async () => {
        const working = structuredClone(tables)
        const result = await fn({collection:name => db.collection(name,working)})
        for (const [name,rows] of Object.entries(working)) {
          const updated = rows.map(row => {
            const old = tables[name].find(r=>r._id===row._id)
            if (!old) return row
            for (const key of Object.keys(old)) if (!(key in row)) delete old[key]
            return Object.assign(old,row)
          })
          tables[name].splice(0,tables[name].length,...updated)
        }
        return result
      })
      txQueue = run.catch(()=>{})
      return run
    },
    collection(name, data=tables) {
      const rows = data[name]
      let where = {}, limit = 100, start = 0, ordered = false
      return {
        where(q) { where = q; return this }, doc(id) { where = { _id: id }; return this },
        orderBy() { ordered = true; return this }, limit(n) { limit = n; return this }, skip(n) { start = n; return this }, field() { return this },
        async get() {
          const data = rows.filter(r => matches(r, where))
          if (ordered) data.sort((a,b) => a._id < b._id ? -1 : a._id > b._id ? 1 : 0)
          return { data: structuredClone(data.slice(start, start + limit)) }
        },
        async update(patch) {
          const selected = rows.filter(r => matches(r, where))
          for (const row of selected) for (const [k, v] of Object.entries(patch)) row[k] = typeof v === 'function' ? v(row[k]) : v
          return { updated: selected.length }
        },
        async set(row) {
          const i = rows.findIndex(r=>matches(r,where))
          assert(i >= 0)
          rows[i] = {...row,_id:rows[i]._id}
        },
        async remove() {
          const i = rows.findIndex(r=>matches(r,where))
          if (i >= 0) rows.splice(i,1)
        },
        async add(row) {
          assert(!rows.some(r => r._id === row._id), '重复文档主键')
          rows.push(structuredClone(row)); return { id: row._id }
        }
      }
    }
  }
  const messages = []
  const send = async msg => { messages.push(msg); return { errCode: 0 } }
  async function missed() {
    const job = require(dir + 'cron-missed-dose-alert')
    await assert.rejects(job.main({ Type: 'Timer' }, { SOURCE: 'client' }))
    const logs = tables.med_intake_logs
    const due = { _id: 'due', family_id: 'A', member_id: 'M', scheduled_ts: now - 30 * 60000, status: 'pending' }
    logs.push(due, { ...due, _id: 'soon', scheduled_ts: due.scheduled_ts + 1 }, { ...due, _id: 'taken', status: 'taken' },
      { ...due, _id: 'skipped', status: 'skipped' }, { ...due, _id: 'done', guardian_notified: true })
    await Promise.all([job.run({ db, send, now }), job.run({ db, send, now })])
    await job.run({ db, send, now })
    assert.equal(due.status, 'missed'); assert.equal(due.guardian_notified, true)
    assert.deepEqual(logs.slice(1).map(l => l.status), ['pending','taken','skipped','pending'])
    assert.equal(messages.length, 1)
    assert.deepEqual(messages[0].push_clientid, ['cid-b'])
    assert.deepEqual(messages[0].payload, { route: '/pages/home/index', member_id: 'M', log_id: 'due' })

    const retry = { ...due, _id: 'retry', guardian_notified: false, status: 'pending' }
    logs.push(retry)
    let requestId
    await assert.rejects(job.run({ db, now, send: async msg => { requestId = msg.request_id; return { errCode: 503 } } }))
    assert.equal(retry.guardian_notified, false)
    await job.run({ db, now, send })
    assert.equal(retry.guardian_notified, true); assert.equal(messages.at(-1).request_id, requestId)

    tables.med_plans.push({ _id: 'offline', family_id: 'A', member_id: 'M', status: 'active', start_date: '2026-12-01',
      drug_name: '样例', single_dose_qty: 1, single_dose_unit: '片', meal_timing: 'anytime', repeat_rule: 'daily', remind_times: ['08:00','20:00'] })
    for (let i = 0; i < 105; i++) logs.push({ ...due, _id: 'unbound-' + i, status: 'pending', guardian_notified: false, member_id: 'missing' })
    await job.run({ db, now, send })
    await job.run({ db, now, send })
    assert(logs.filter(l => l.member_id === 'missing').every(l => l.status === 'missed' && !l.guardian_notified))
    assert.deepEqual(logs.filter(l => l.plan_id === 'offline').map(l => l.status), ['missed','pending'])
    assert.equal(messages.length, 3)
  }
  async function expiry() {
    const job = require(dir + 'cron-expiry-check')
    await assert.rejects(job.main({}, { SOURCE: 'http' }))
    const items = tables.med_box_items
    const samples = [[-1, 1, 'A'],[0, 1, 'A'],[30, 1, 'A'],[31, 1, 'A'],[-1, 0, 'A'],[-4, 2, 'B']]
    for (const [i, [days, qty, fid]] of samples.entries()) items.push({ _id: String(i), family_id: fid, remaining_qty: qty,
      expiry_date: Date.parse('2026-12-03T00:00:00+08:00') + days * day, status: qty ? 'expiring_soon' : 'depleted' })
    await Promise.all([job.run({ db, now, send }), job.run({ db, now, send })])
    await job.run({ db, now, send })
    assert.deepEqual(items.map(i => i.status), ['expired','expiring_soon','expiring_soon','normal','depleted','expired'])
    const drugs = require(dir + 'drug-service/index.obj.js')
    const realNow = Date.now
    Date.now = () => now
    try {
      const list = filter => drugs.listBoxItems.call({uid:'a',db},'A', filter)
      const attention = await list({risk:'attention'})
      assert.deepEqual(attention.map(i=>i._id).sort(), ['0','1','2'])
      assert.equal((await list({})).find(i=>i._id==='4').status,'depleted')
    } finally { Date.now = realNow }
    assert.equal(messages.length, 2)
    assert.deepEqual(messages.map(m => m.push_clientid), [['cid-a','cid-b'],['cid-foreign']])
    assert.match(messages[0].content, /已过期 1 批，30 天内到期 2 批/)
    assert.match(messages[1].content, /已过期 1 批，30 天内到期 0 批/)
    for (const msg of messages) assert.deepEqual(msg.payload, { route: '/pages/medbox/index', filter: 'attention' })
    await job.run({ db, now: now + day, send })
    assert.equal(items[1].status, 'expired'); assert.equal(items[3].status, 'expiring_soon')
    assert.equal(messages.length, 4)
  }
  async function medication() {
    const reminder = require(dir+'reminder-service/index.obj.js')
    const drugs = require(dir+'drug-service/index.obj.js')
    const ctx = { uid:'a',db }
    const remind = (method,...args) => reminder[method].call(ctx,...args)
    const box = (method,...args) => drugs[method].call(ctx,...args)
    const item = { _id:'box', family_id:'A', owner_member_id:'M', catalog_id:'label', generic_name:'样例药', drug_name:'样例药',
      category:'常用药', unit:'片', active_ingredients:[], remaining_qty:10, low_stock_threshold:1, expiry_date:Date.now()+day }
    tables.med_box_items.push(item)
    tables.med_drug_catalog = [{ _id:'label', generic_name:item.generic_name, active_ingredients:[], spec:'已有规格' }]
    const plan = { _id:'plan', family_id:'A', member_id:'M', box_item_id:'box', drug_name:item.generic_name,
      start_date:'2026-01-01', single_dose_qty:2, single_dose_unit:'片', frequency_code:'QD', meal_timing:'anytime',
      remind_times:['08:00'], repeat_rule:'interval_days', interval_days:3, status:'active' }
    tables.med_plans.push(plan)
    const edited = await remind('upsertPlan',{_id:plan._id,notes:'新备注',remind_times:['09:00']})
    assert.equal(edited.repeat_rule,'interval_days'); assert.equal(edited.interval_days,3)
    assert.deepEqual((await remind('getTodaySchedule','A','M','2026-01-04')).map(l=>l.scheduled_time),['09:00'])
    assert.deepEqual(await remind('getTodaySchedule','A','M','2026-01-05'),[])
    await assert.rejects(remind('upsertPlan',{_id:plan._id,interval_days:0}))
    await remind('upsertPlan',{_id:plan._id,repeat_rule:'weekdays',weekdays:[0,3]})
    assert.deepEqual((await remind('upsertPlan',{_id:plan._id,notes:'每周两次'})).weekdays,[0,3])
    assert.deepEqual((await remind('getTodaySchedule','A','M','2026-01-11')).map(l=>l.scheduled_time),['09:00'])
    assert.deepEqual(await remind('getTodaySchedule','A','M','2026-01-12'),[])
    await assert.rejects(remind('upsertPlan',{_id:plan._id,weekdays:[]}))
    const prn = await remind('upsertPlan',{_id:plan._id,frequency_code:'PRN',repeat_rule:'as_needed',remind_times:[]})
    assert.equal(prn.repeat_rule,'as_needed')
    const missed = { _id:'late', family_id:'A', member_id:'M', box_item_id:'box', single_dose_qty:2, single_dose_unit:'片',
      status:'missed',remark:'原备注',guardian_notified:true }
    tables.med_intake_logs.push(missed)
    const original = await box('getBoxItemDetail','box')
    await assert.rejects(remind('markIntakeStatus','late','skipped'))
    const results = await Promise.all([1,2].map(()=>remind('markIntakeStatus','late','taken')))
    for (const result of results) {
      assert.equal(result.remaining_qty,8); assert.equal(result.status,'taken')
      assert.equal(result.corrected_by,'a'); assert.equal(result.corrected_at,results[0].corrected_at)
      assert(result.corrected_at > 0 && result.guardian_notified && /补记已服.*原备注/.test(result.remark))
    }
    const editedBox = await box('updateBoxItem','box',{storage_location:'卧室'})
    assert.equal(editedBox.remaining_qty,8)
    await assert.rejects(box('updateBoxItem','box',{remaining_qty:12,expected_remaining_qty:original.remaining_qty}), /库存已变更/)
    await assert.rejects(box('updateBoxItem','box',{remaining_qty:12}), /库存已变更/)
    assert.equal((await box('updateBoxItem','box',{remaining_qty:12,expected_remaining_qty:8})).remaining_qty,12)
  }
  async function accounts() {
    const service = require(dir + 'family-service/index.obj.js')
    const call = (uid, method, ...args) => service[method].call({ uid, db }, ...args)
    const old = family.invite_code
    await assert.rejects(call('foreign', 'updateMemberGuardians', 'A', 'M', []))
    await assert.rejects(call('a', 'updateMemberGuardians', 'B', 'M', []))
    await assert.rejects(call('a', 'updateMemberGuardians', 'A', 'M', ['foreign']))
    await assert.rejects(call('a', 'upsertMemberProfile', { _id: 'M', family_id: 'A', nickname: '老人', guardian_uids: ['foreign'] }))
    await assert.rejects(call('b', 'regenerateInviteCode', 'A'))
    family.invite_expires_at = Date.now()-1
    await assert.rejects(call('new','createOrJoinFamily',{invite_code:old}), /过期/)
    delete family.invite_expires_at
    await assert.rejects(call('new','createOrJoinFamily',{invite_code:old}), /过期/)
    const { invite_code, invite_expires_at } = await call('a', 'regenerateInviteCode', 'A')
    assert(invite_expires_at > Date.now() && invite_expires_at <= Date.now()+30*60000)
    assert.match(invite_code, /^\d{6}$/); assert.notEqual(invite_code, old)
    await assert.rejects(call('new', 'createOrJoinFamily', { invite_code: old }))
    const attempts = await Promise.allSettled([1,2].map(()=>call('new','createOrJoinFamily',{invite_code})))
    assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
    const joined = attempts.find(r=>r.status==='fulfilled').value
    await assert.rejects(call('foreign','createOrJoinFamily',{invite_code}), /无效/)
    assert.notEqual(family.invite_code,invite_code)
    for (let i=0;i<3;i++) await assert.rejects(call('foreign','createOrJoinFamily',{invite_code:'000000'}), /无效/)
    await assert.rejects(call('foreign','createOrJoinFamily',{invite_code:'000000'}), /15 分钟/)
    await assert.rejects(call('foreign','createOrJoinFamily',{invite_code:family.invite_code}), /15 分钟/)
    assert(!family.member_uids.includes('foreign'))
    const lock = tables['opendb-tempdata'].find(row=>row.locked_until > Date.now())
    assert(lock.locked_until > Date.now()+14*60000)
    assert.equal((await call('b','createOrJoinFamily',{invite_code:Number(family.invite_code)})).family._id,'A')
    const realNow = Date.now
    const unlocked = lock.locked_until + 1
    Date.now = () => unlocked
    try { await assert.rejects(call('foreign','createOrJoinFamily',{invite_code:'000000'}), /无效/) }
    finally { Date.now = realNow }
    assert.equal(joined.family._id, 'A'); assert(joined.family.member_uids.includes('new'))
    await call('a', 'updateMemberGuardians', 'A', 'M', ['new','new'])
    assert.deepEqual(member.guardian_uids, ['new'])
    await assert.rejects(call('new', 'bindPushClientId', 'cid-a'), /已绑定其他账号/)
    await assert.rejects(call('new', 'unbindPushClientId', 'cid-a'), /本账号/)
    await assert.rejects(call('new', 'issuePushTransferChallenge', 'cid-a','b'), /本账号/)
    assert.equal(tables['uni-id-users'][0].push_client_id,'cid-a')
    const expiredChallenge = await call('a','issuePushTransferChallenge','cid-a','new')
    Date.now = () => expiredChallenge.expires_at
    try { await assert.rejects(call('new','bindPushClientId','cid-a',expiredChallenge.transferChallenge), /已绑定其他账号/) }
    finally { Date.now = realNow }
    const challenge = await call('a','issuePushTransferChallenge','cid-a','new')
    await assert.rejects(call('foreign','bindPushClientId','cid-a',challenge.transferChallenge), /已绑定其他账号/)
    await assert.rejects(call('new','bindPushClientId','cid-a','invalid'), /已绑定其他账号/)
    await call('new','bindPushClientId','cid-a',challenge.transferChallenge)
    await call('new','unbindPushClientId','cid-a')
    await call('a','bindPushClientId','cid-a')
    await assert.rejects(call('new','bindPushClientId','cid-a',challenge.transferChallenge), /已绑定其他账号/)
    await call('a','unbindPushClientId','cid-a')
    await call('new','bindPushClientId','cid-a')
    assert.equal(tables['uni-id-users'][0].push_client_id, undefined)
    assert.equal(tables['uni-id-users'].at(-1).push_client_id, 'cid-a')
    tables.med_intake_logs.push({ _id: 'known', family_id: 'A', member_id: 'M' })
    await assert.rejects(call('foreign', 'openGuardianLog', 'M', 'known'))
    assert.equal((await call('new', 'openGuardianLog', 'M', 'known')).default_member_id, 'M')
    await assert.rejects(call('foreign', 'bindPushClientId', ''))
    await assert.rejects(call('absent', 'bindPushClientId', 'cid-z'))
  }
  return ({ missed, expiry, accounts, medication })[kind]()
}
for (const [kind, label] of [['missed','漏服阈值、无人开机排程、并发幂等与失败重试'],['expiry','效期边界、用完批次与家庭汇总推送'],['accounts','邀请码过期、单次消费、限流及设备解绑与移交'],['medication','云端重复排程、漏服补记幂等与库存乐观锁']]) {
  check(label, () => {
    const proc = spawnSync(process.execPath, ['--input-type=commonjs','-'], { cwd: root, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, NODE_PATH: path.join(root, 'uniCloud-alipay/cloudfunctions/common') },
      input: '(' + phase4CloudTests.toString() + ')(' + JSON.stringify(kind) + ').catch(e => { console.error(e); process.exitCode = 1 })' })
    assert.equal(proc.status, 0, proc.error?.message || proc.stderr)
    console.log(label + '（离线桩）：通过')
  })
}
check('推送模块与定时触发配置', () => {
  const app = configJson('manifest.json')['app-plus']
  assert(app.modules.Push && app.distribute.ios.privacyDescription.NSPhotoLibraryAddUsageDescription)
  assert.equal(app.distribute.sdkConfigs.push.unipush.version, '2')
  for (const [job, cron] of [['cron-missed-dose-alert','0 */10 * * * * *'],['cron-expiry-check','0 0 9 * * * *']]) {
    const pkg = JSON.parse(read('uniCloud-alipay/cloudfunctions/' + job + '/package.json'))
    assert.equal(pkg['cloudfunction-config'].triggers[0].config, cron)
    assert(pkg.extensions['uni-cloud-push'])
  }
})
try {
  const { familyCall, resetLocalDemo } = await import('../utils/cloud-client.js')
  const { family, members } = await familyCall('getFamilyBootstrap')
  const m = members[1]._id
  await familyCall('updateMemberGuardians', family._id, m, ['demo-guardian'])
  assert.deepEqual((await familyCall('simulateMissedDose', family._id, m)).recipients, ['demo-guardian'])
  await familyCall('updateMemberGuardians', family._id, m, [])
  assert.deepEqual((await familyCall('simulateMissedDose', family._id, m)).recipients, [])
  await assert.rejects(familyCall('updateMemberGuardians', family._id, m, ['outside']))
  const { invite_code } = await familyCall('regenerateInviteCode', family._id)
  const created = await familyCall('createOrJoinFamily', { name: '验收家庭' })
  await assert.rejects(familyCall('updateMemberGuardians', created.family._id, m, []))
  await assert.rejects(familyCall('createOrJoinFamily', { invite_code: family.invite_code }))
  assert.equal((await familyCall('createOrJoinFamily', { invite_code })).family._id, family._id)
  const { runInNewContext } = await import('node:vm')
  const store = runInNewContext(read('stores/user.js').replace(/^import[^\n]*\n/, '').replace('export const useUser = ', ''),
    { defineStore: (_name, options) => options, uni })
  for (const enabled of [true, false]) {
    store.actions.setElder.call(store.state(), enabled)
    assert.equal(store.getters.elderMode(store.state()), enabled)
  }
  await resetLocalDemo()
  assert.equal((await familyCall('getFamilyBootstrap')).family.invite_code, '650218')
  console.log('Mock 家庭加入、监护开关与模拟、重置及大字偏好持久化：通过')
} catch (e) { errors.push('本机家庭与大字偏好 — ' + e.message) }
try {
  const { runInNewContext } = await import('node:vm')
  const { dateText, dateValue } = await import('../utils/format.js')
  const source = read('pages-health/plan/edit.vue')
  const script = source.match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import[^\n]*$/gm, '')
  const submitted = [], messages = []
  let finished = 0
  const page = runInNewContext(script + '\n;({ form, save, busy, progress, error, selectBox })', {
    dateText, dateValue, onLoad() {}, useFamily: () => ({}), usePlan: () => ({}), useUser: () => ({}),
    reactive: x => x, ref: value => ({value}), computed: fn => ({ get value() { return fn() } }),
    requestId: () => 'test-plan', notify: msg => messages.push(msg),
    reminderCall: async (method, data) => {
      submitted.push([method,data])
      if (submitted.length === 1) throw Error('测试请求被退回')
    },
    finishPlanChange: async () => { finished++ }
  })
  assert.match(source, /class="notice save-error"[^>]*>\{\{ error \}\}<\/view>\s*<button[^>]+@tap="save"/)
  page.selectBox({ _id:'fixture', drug_name:'示例', unit:'片' })
  await page.save()
  assert.equal(page.error.value, '请填写单次剂量')
  page.form.single_dose_qty = '1'
  page.form.end_date = '2000-01-01'
  await page.save()
  assert.match(page.error.value, /结束日期/)
  page.form.end_date = ''
  assert.equal(submitted.length, 0)
  await page.save()
  assert.equal(messages.at(-1), '测试请求被退回')
  assert.equal(page.error.value, messages.at(-1))
  assert.equal(page.form.single_dose_qty, '1')
  assert.equal(page.busy.value, false)
  assert.equal(finished, 0)
  const saving = page.save()
  assert.match(page.progress.value, /正在保存/)
  await Promise.all([saving, page.save()])
  assert.equal(submitted.length, 2)
  assert.equal(submitted[1][0], 'upsertPlan')
  assert.equal(submitted[1][1].single_dose_qty, 1)
  assert.equal(finished, 1)
  assert.equal(page.error.value, '')
  console.log('服药计划必填校验、失败反馈、重试和防重复提交：通过')
} catch (e) { errors.push('保存服药计划 — ' + e.message) }
try {
  const { runInNewContext } = await import('node:vm')
  const script = file => read(file).match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import[^\n]*$/gm, '')
  let listener, launch, cidFails = false
  const calls = [], urls = [], notices = [], user = { elder: true }, box = { nextFilter: '', refresh: async () => {} }
  const family = { uid: 'a', familyId: 'A', memberId: '', members: [{ _id: 'M' }], apply(data) { assert.equal(data.default_member_id,'M') }, select(id) { this.memberId = id }, async init() {} }
  const env = { useFamily: () => family, useUser: () => user, useMedbox: () => box,
    startDueWatcher() {},
    onLaunch(fn) { launch = fn }, onShow() {}, watch() {}, notify: n => notices.push(n), runtimeMode: async () => 'cloud', needsLogin: async () => false,
    familyCall: async (...args) => {
      calls.push(args)
      if (args[0] === 'openGuardianLog') {
        if (args[2] !== 'log') throw Error('监护绑定已变更')
        return {default_member_id:'M'}
      }
    },
    uni: { onPushMessage(fn) { listener = fn }, hideTabBar() {}, switchTab: args => urls.push(args.url),
      getPushClientId: cb => cidFails ? cb.fail(Error('unavailable')) : cb.success({ cid: 'cid-test' }) } }
  const app = runInNewContext(script('App.vue') + '\n;({ refreshBinding })', env)
  launch()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [['bindPushClientId','cid-test']])
  cidFails = true
  app.refreshBinding()
  await new Promise(resolve => setImmediate(resolve))
  const push = (payload, type = 'click') => listener({ type, data: { payload } })
  await push({ route: '/pages/home/index', member_id: 'M', log_id: 'log' }, 'receive')
  for (const route of ['https://example.invalid','/pages/home/index?bad=1','/pages-health/family/members']) await push({ route })
  await push('invalid-json')
  assert.equal(urls.length, 0)
  await push({route:'/pages/home/index',member_id:'M',log_id:'revoked'})
  assert.equal(urls.length,0); assert.equal(family.memberId,''); assert.equal(user.alertLogId,undefined)
  await push(JSON.stringify({ route: '/pages/home/index', member_id: 'M', log_id: 'log' }))
  await push({ route: '/pages/medbox/index', filter: 'attention' })
  assert.deepEqual(urls, ['/pages/home/index','/pages/medbox/index'])
  assert(calls.some(args=>args[0]==='openGuardianLog' && args[1]==='M' && args[2]==='log'))
  assert.equal(user.alertLogId, 'log'); assert.equal(family.memberId, 'M'); assert.equal(box.nextFilter, 'attention')

  const base = { status: 'pending', member_id: 'M', scheduled_time: '08:00', drug_name: '示例' }
  const now = Date.now(), logs = [10000, 3000, -500, 100].map((ms, i) => ({ ...base, _id: 'e'+i, scheduled_ts: now + ms }))
  logs[3].status = 'taken'
  const marked = [], canceledLogs = [], stockPrompts = []
  env.uni.showModal = options => stockPrompts.push(options)
  env.uni.navigateTo = args => urls.push(args.url)
  const { dateText, DAY } = await import('../utils/format.js')
  const home = runInNewContext(script('pages/home/index.vue') + '\n;({ nearest, mark, receipt, summaryTitle, traySlots, scheduledSlots, updateClock, today })', { ...env, dateText,
    usePlan: () => ({ currentLogs: logs, refresh: async () => {} }), onHide() {}, onUnload() {},
    ref: value => ({ value }), computed: fn => ({ get value() { return fn() } }),
    cancelRecordedAlarm: log => canceledLogs.push(log._id),
    reminderCall: async (_method, id) => { marked.push(id); return { _id:id, status: 'taken', remaining_qty:id === 'missed-ui' ? 0 : null } } })
  assert.equal(home.nearest.value._id, 'e2')
  await Promise.all([home.mark(logs[2], 'taken'), home.mark(logs[2], 'taken')])
  await home.mark(home.nearest.value, 'taken')
  assert.deepEqual(marked, ['e2'])
  user.elder = false
  await home.mark(home.nearest.value, 'taken')
  assert.deepEqual(marked, ['e2'], '切回标准版后也要防止连续误记下一条')
  assert.equal(home.traySlots.value[0].pending, 2)
  assert.deepEqual(Array.from(home.scheduledSlots.value, slot => slot.key), ['morning'])
  const late = {...base,_id:'missed-ui',plan_id:'plan-b',status:'missed',drug_name:'补记示例'}
  await home.mark(late,'skipped')
  await home.mark(late,'taken')
  assert.equal(late.status,'taken')
  assert.deepEqual(marked,['e2','missed-ui'])
  assert.deepEqual(canceledLogs, marked)
  assert.equal(stockPrompts.length, 1)
  assert.match(stockPrompts[0].content, /不会自动暂停/)
  stockPrompts[0].success({confirm:true})
  assert.equal(urls.at(-1), '/pages-health/plan/edit?id=plan-b')
  for (const row of logs) row.status = 'taken'
  assert.match(home.summaryTitle.value, /全部完成/)
  logs[0].status = 'skipped'
  assert.match(home.summaryTitle.value, /跳过/)
  assert.equal(home.traySlots.value[0].state, 'skipped')
  logs[1].status = 'missed'
  assert.match(home.summaryTitle.value, /漏服/)
  assert.equal(home.traySlots.value[0].state, 'missed')
  logs.length = 0
  assert.match(home.summaryTitle.value, /没有服药安排/)
  assert(read('components/intake-timeline-card/intake-timeline-card.vue').includes('补记已服'))
  assert(home.receipt.value.includes('08:00'))
  assert(home.receipt.value.includes('补记示例'))
  const before = home.today.value
  logs.push({ ...base, _id:'yesterday', scheduled_date:dateText(now), scheduled_ts:now })
  assert.equal(home.nearest.value._id, 'yesterday')
  assert.equal(home.updateClock(now + DAY), true)
  assert.notEqual(home.today.value, before)
  assert.equal(home.receipt.value, '')
  assert.equal(home.nearest.value, null)
  assert.equal(home.scheduledSlots.value.length, 0)
  assert(notices.includes('已记录服药'))
  console.log('App 点击白名单、CID 失败降级、适老最近待服与防连点：通过')
} catch (e) { errors.push('App 推送与适老首页 — ' + e.message) }
console.log('JSON 校验：2 个工程配置，' + schemas.length + ' 个数据库文件')
console.log('页面路径：' + routes.length + ' 个')
console.log('Node 语法检查：' + js.length + ' 个 JavaScript 文件')
console.log('Vue 结构、脚本与本地引用：' + vue.length + ' 个文件')
console.log('本地药箱闭环：' + (flow ? '通过' : '失败'))
console.log('HBuilderX Vue SFC 编译：' + (bundled ? vue.length + ' 个文件' : '缺少编译器，验收失败'))
console.log('本地医嘱 → 批量计划 → 今日打卡 → 库存与幂等：' + (phase2 ? '通过' : '失败'))
for (const problem of errors) console.error('ERROR ' + problem)
console.log('视觉网关协议、重试与降级（离线桩）：' + (gatewayFlow ? '通过' : '失败'))
console.log('App / 微信 / H5 提醒桥接（离线桩）：' + (bridgeFlow ? '通过' : '失败'))
console.log('上下文脱敏、活动计划及 DDI 规则：'+(phase3Rules?'通过':'失败'))
console.log('食物咨询、病历 CRUD、体征分级、成员隔离与 30 天报告：'+(phase3Flow?'通过':'失败'))
console.log('云对象鉴权、图片隔离、模型出站数据与失败降级（离线桩）：'+(cloudHealth?'通过':'失败'))
console.log('体征折线、长图导出、相册权限与 H5 预览（离线桩）：'+(canvasFlow?'通过':'失败'))
try {
  const { runInNewContext } = await import('node:vm')
  const trace = []
  const drug = { generic_name: '布洛芬缓释胶囊', barcode: '6913991300322', catalog_id: 'package' }
  const env = {
    uni: {
      getStorageSync: key => key === 'yaoanxin_server_token' ? 'test-session' : '',
      request({ url, data, header, timeout, success }) {
        const method = url.split('/').pop()
        if (method === 'getServiceMode') {
          assert.equal(timeout, 8000)
          assert.equal(header.Authorization, undefined)
          assert.equal(data.args.length, 0)
        } else {
          assert.equal(timeout, 30000)
          assert.equal(header.Authorization, 'Bearer test-session')
        }
        trace.push([method, data.args[0]])
        const result = method === 'getServiceMode' ? { mockMode: false, catalogSearch: true, ocrConfigured: true, vlmConfigured: false }
          : method === 'lookupByBarcode' ? { drug } : { items: [drug] }
        success({ statusCode: 200, data: { ok: true, data: result } })
      }
    }
  }
  const client = runInNewContext(read('utils/cloud-client.js')
    .replace(/^export const SERVER_BASE_URL = .*$/m, "const SERVER_BASE_URL = 'http://127.0.0.1:8090'")
    .replace(/^import.*$/gm, '').replace(/^export /gm, '') +
    '\n;({drugCall,serverCapabilities,parsePhotos,parseRecordPhotos,checkFoodPhoto})', env)
  assert.equal((await client.serverCapabilities()).catalogSearch, true)
  let selected
  const script = read('components/DrugCatalog.vue').match(/<script setup>([\s\S]*?)<\/script>/)[1]
  const ui = runInNewContext(script.replace(/^import.*$/gm, '') + '\n;({query,search,choose,items})', {
    ...client, ref: value => ({ value }), defineProps: () => ({ busy: false }),
    defineEmits: () => (_event, result) => { selected = result }
  })
  for (const [term, expected] of [['布洛芬','searchDrugCatalog'], ['H10900089','searchDrugCatalog'], [drug.barcode,'lookupByBarcode']]) {
    ui.query.value = term
    await ui.search()
    assert.deepEqual(trace.at(-1), [expected,term])
    ui.choose(ui.items.value[0])
    assert.equal(selected.drug.catalog_id, 'package')
    assert(selected.lowConfidenceFields.includes('expiry_date'))
    assert.equal(ui.items.value.length, 0)
  }
  await assert.rejects(client.parsePhotos(['rx'], 'm'), /照片未上传/)
  await assert.rejects(client.parseRecordPhotos(['record'], 'f', 'm'), /照片未上传/)
  await assert.rejects(client.checkFoodPhoto('f', 'm', 'food', ''), /照片未上传/)
  console.log('药名、批准文号、条码查询与未启用识别时的上传拦截：通过')
} catch (e) { errors.push('药品目录及识别能力 — ' + e.message) }
try {
  const { runInNewContext } = await import('node:vm')
  const format = await import('../utils/format.js')
  const family = { familyId:'A', memberId:'M', demo:true, members:[], init:async()=>{} }
  let pictures = 0, scans = 0, opened = '', modal
  const env = {
    ...format, ref:value=>({value}), reactive:x=>x, computed:fn=>({ get value(){return fn()} }),
    onLoad(){}, useFamily:()=>family, useUser:()=>({}), useHealth:()=>({}), usePlan:()=>({}),
    SERVER_BASE_URL:'http://127.0.0.1:8090', requestId:()=> 'sample', demoCode:'6900000000014', notify(){},
    uni:{
      switchTab({url}){opened=url},
      scanCode({success}){scans++;success({result:'6901234567892'})},
      chooseImage({success}){pictures++;success({tempFilePaths:['test.png']})},
      showModal(options){modal=options}
    },
    drugCall:async()=>({needImageFallback:true}),
    recognizePhoto:async()=>{throw Error('无法识别药盒文字')}
  }
  const mount = (name, fields) => runInNewContext(
    read(name).match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import.*$/gm,'') + '\n;({' + fields + '})', {...env})
  const scanner = mount('pages-ai/scanner/index.vue','recognize,select,mode,hint,error,drug')
  assert.match(scanner.hint.value,/本机演示/)
  scanner.select('photo')
  await scanner.recognize(false)
  assert.equal(opened,'/pages/profile/index')
  assert.equal(pictures,0)
  assert.equal(scanner.drug.value,null)
  family.demo=false
  scanner.select('scan')
  await scanner.recognize(false)
  assert.equal(scans,1)
  assert.equal(scanner.mode.value,'scan')
  assert.match(scanner.error.value,/扫码/)
  assert.match(format.barcodeMissMessage('12345678901234567890',false),/20 位/)
  scanner.select('photo')
  assert.equal(scanner.error.value,'')
  await scanner.recognize(false)
  assert.equal(scanner.error.value,'无法识别药盒文字')
  const add = mount('pages/medbox/add-confirm.vue','scan,photo,sourceNote')
  await add.scan()
  assert.match(modal.content,/扫码/)
  await add.photo()
  assert.equal(add.sourceNote.value,'')
  assert.equal(pictures,2)
  console.log('本机示例、扫码未匹配、切换拍照后的独立提示：通过')
} catch (e) { errors.push('扫码与拍照流程 — '+e.message) }
console.log('错误：' + errors.length)
process.exitCode = errors.length ? 1 : 0

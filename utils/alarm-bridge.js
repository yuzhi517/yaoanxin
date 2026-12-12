import { dateText, dateValue, DAY } from './format.js'
import { dueTimes } from './mock-db.js'
// #ifdef APP-PLUS
import * as native from '@/uni_modules/yaoanxin-alarm'
// #endif

const ledger = 'yaoanxin:scheduled-alarms:v2'
const memberLedger = 'yaoanxin:alarm-members:v3'
export function needsAlarmMigration() {
  return !!uni.getStorageSync(ledger)?.length && !uni.getStorageSync(memberLedger)
}
const fallbackTimers = new Map()
let queue = Promise.resolve()
const preview = () => ({ mode: 'preview', notifications: false, exact: false, message: '预览端可查看计划和打卡，系统提醒请在 App 或微信端设置。' })
const invoke = (api, params = {}) => new Promise((resolve, reject) => api({ ...params, success: resolve, fail: reject }))
const reason = e => String(e?.errMsg || e?.message || e)
function nativeCall(method, ...args) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('原生提醒组件未响应')), method === 'requestPermissions' ? 60000 : 2500)
    try {
      native[method](...args, result => { clearTimeout(timer); resolve(result) })
    } catch (e) { clearTimeout(timer); reject(e) }
  })
}
async function permissions(request) {
  // #ifdef APP-PLUS
  if (typeof plus !== 'undefined') {
    try {
      const state = await nativeCall(request ? 'requestPermissions' : 'checkPermissions')
      if (typeof state?.notifications !== 'boolean' || typeof state.exact !== 'boolean') throw Error('原生组件未加载')
      return { mode: 'native', ...state, message: !state.notifications ? '请在系统设置允许通知与声音' : !state.exact ? '请开启闹钟和提醒权限' : '系统提醒权限已开启' }
    } catch {
      return { mode: 'push', notifications: false, exact: false, message: typeof uni.createPushMessage === 'function'
        ? '当前基座缺少原生闹钟，仅在 App 运行时尝试本地通知。' : '当前基座缺少原生闹钟和推送模块，计划已保存在服药日历。' }
    }
  }
  // #endif
  // #ifdef MP-WEIXIN
  if (typeof wx !== 'undefined') {
    const ids = (import.meta.env?.VITE_WEIXIN_REMINDER_TEMPLATE_ID || '').split(',').map(s => s.trim()).filter(Boolean)
    if (request && ids.length && wx.requestSubscribeMessage) {
      try {
        const result = await invoke(wx.requestSubscribeMessage, { tmplIds: ids })
        const accepted = ids.some(id => result[id] === 'accept')
        return { mode: 'wechat', notifications: accepted, exact: false, message: accepted ? '已同意一次订阅，可另外写入手机日历' : '订阅未授权，可使用手机日历提醒' }
      } catch (e) { return { mode: 'wechat', message: reason(e), exact: false, notifications: false } }
    }
    return { mode: 'wechat', exact: false, notifications: false,
      message: ids.length ? '点击申请订阅，或写入手机日历' : '可写入手机系统日历，订阅模板尚未配置' }
  }
  // #endif
  return preview()
}
export const checkAlarmPermissions = () => permissions(false)
export const requestAlarmPermissions = () => permissions(true)

export function upcomingAlarms(plans, logs = [], now = Date.now()) {
  const done = new Set(logs.filter(l => l.status !== 'pending').map(l => [l.plan_id,l.scheduled_date,l.scheduled_time].join('/')))
  const result = []
  for (const p of plans.filter(p => p.status === 'active' && p.remind_times.length && p.repeat_rule !== 'as_needed')) {
    const start = dateValue(p.start_date > dateText(now) ? p.start_date : dateText(now))
    let count = 0
    for (let i = 0; i < 366 && count < 63; i++) {
      const date = dateText(start + i * DAY)
      if (!date || (p.end_date && date > p.end_date)) break
      for (const t of dueTimes(p, date)) {
        const timestamp = Date.parse(date + 'T' + t + ':00+08:00')
        const id = [p._id,date,t].join('/')
        if (timestamp <= now || done.has(id)) continue
        result.push({ id, timestamp, title: (p.demo ? '示例提醒 · ' : '用药提醒 · ') + p.drug_name,
          body: p.demo ? '本机体验数据，请以本人医嘱为准' : t + ' · ' + p.single_dose_qty + ' ' + p.single_dose_unit + '，请核对医嘱后打卡', strong: p.alarm_level === 'strong' })
        count++
      }
    }
  }
  return result.sort((a,b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id)).slice(0, 63)
}
async function pushNow(entry) {
  if (typeof uni.createPushMessage !== 'function') throw Error('当前基座未启用本地通知')
  await invoke(uni.createPushMessage, { title: entry.title, content: entry.body, payload: { intake: entry.id } })
}
async function sync(plans, logs, memberId, scope, previousPlans) {
  const state = await checkAlarmPermissions()
  if (!['native','push'].includes(state.mode)) return state
  for (const timer of fallbackTimers.values()) clearTimeout(timer)
  fallbackTimers.clear()
  // #ifdef APP-PLUS
  const previous = new Set(uni.getStorageSync(ledger) || [])
  const saved = uni.getStorageSync(memberLedger)
  const buckets = new Map(saved?.scope === scope ? saved.members : [])
  const now = Date.now()
  if (!saved && previous.size) {
    // v2 只有系统 ID，按当前授权家庭的计划恢复其它成员的既有注册。
    for (const p of previousPlans) {
      const restored = upcomingAlarms([p], [], now).filter(e => previous.has(e.id))
      if (restored.length) buckets.set(p.member_id, [...(buckets.get(p.member_id) || []), ...restored])
    }
  }
  buckets.set(memberId, upcomingAlarms(plans, logs, now))
  const retained = [], available = []
  for (const [mid, bucket] of buckets) {
    const future = bucket.filter(e => e.timestamp > now)
    if (!future.length) buckets.delete(mid)
    else buckets.set(mid, future)
    for (const entry of future) {
      if (mid !== memberId && previous.has(entry.id)) retained.push(entry)
      else available.push(entry)
    }
  }
  uni.setStorageSync(memberLedger, { scope, members: [...buckets] })
  // 系统队列预留一个测试名额，切换查看对象时保留其它成员已占用的名额。
  available.sort((a,b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id))
  const entries = [...retained, ...available].slice(0, 63)
  const wanted = new Set(entries.map(e => e.id))
  if (state.mode === 'native') {
    for (const id of [...previous]) {
      if (!wanted.has(id) || !state.exact || !state.notifications) {
        native.cancelAlarm(id)
        previous.delete(id)
      }
    }
    uni.setStorageSync(ledger, [...previous])
    if (!state.notifications || !state.exact) return state
    // 先保存将要注册的 ID。进程在系统接受请求后中断，下次同步仍可取消。
    uni.setStorageSync(ledger, [...wanted])
    for (const entry of entries) {
      if (!await nativeCall('scheduleAlarm', entry)) throw Error('系统未接受提醒，请检查权限后重新同步')
    }
    return { ...state, scheduled: entries.length, message: '已同步 ' + entries.length + ' 个系统提醒' + (retained.length + available.length > entries.length ? '，其余待有空位时同步' : '') }
  }
  if (typeof uni.createPushMessage === 'function') {
    for (const entry of entries.filter(e => e.timestamp - Date.now() < DAY)) {
      fallbackTimers.set(entry.id, setTimeout(() => {
        fallbackTimers.delete(entry.id)
        pushNow(entry).catch(() => {})
      }, Math.max(0, entry.timestamp - Date.now())))
    }
  }
  // #endif
  return state
}
export function syncPlansToLocalAlarms(plans, logs = [], memberId = plans[0]?.member_id, scope = '', previousPlans = []) {
  queue = queue.then(() => sync(plans, logs, memberId, scope, previousPlans)).catch(e => ({ mode: 'error', message: reason(e) }))
  return queue
}
export async function addCalendarAlarm(entry) {
  // #ifdef MP-WEIXIN
  if (typeof wx !== 'undefined' && wx.addPhoneCalendar && entry) {
    const startTime = Math.ceil(entry.timestamp / 1000)
    try {
      await invoke(wx.addPhoneCalendar, { title: entry.title, description: entry.body, startTime, endTime: startTime + 300, alarm: true, alarmOffset: 0 })
      return { mode: 'calendar', message: '该次提醒已写入手机日历' }
    } catch (e) { return { mode: 'wechat', message: '未写入日历 · ' + reason(e) } }
  }
  // #endif
  return { mode: 'unavailable', message: '当前没有可写入的微信日历提醒' }
}
export async function sendTestAlarm() {
  const state = await checkAlarmPermissions()
  const entry = { id: 'yaoanxin-test', title: '药安心 · 测试提醒', body: '这是一条权限测试通知', timestamp: Date.now() + 5000, strong: true }
  try {
    if (state.mode === 'native') {
      if (!state.notifications || !state.exact) return state
      if (!await nativeCall('scheduleAlarm', entry)) throw Error('系统未接受测试提醒')
      return { ...state, message: '已交给系统，请在 5 秒内查看通知' }
    }
    if (state.mode === 'push') { await pushNow(entry); return { ...state, message: '已调用本地测试通知' } }
    if (state.mode === 'wechat') return addCalendarAlarm({ ...entry, timestamp: Date.now() + 60000 })
  } catch (e) { return { ...state, message: reason(e) } }
  return state
}
export async function openAlarmSettings() {
  const state = await checkAlarmPermissions()
  try {
    // #ifdef APP-PLUS
    if (state.mode === 'native') { native.openSettings(); return state }
    // #endif
    // #ifdef MP-WEIXIN
    if (state.mode === 'wechat') { await invoke(wx.openSetting); return checkAlarmPermissions() }
    // #endif
  } catch (e) { return { ...state, message: reason(e) } }
  return state
}

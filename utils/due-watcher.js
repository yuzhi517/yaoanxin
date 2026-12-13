import { dateText } from './format.js'
import { dueEntries, alertText, snoozeUntil } from './due-rules.js'
import { usePlan } from '../stores/plan.js'
import { useFamily } from '../stores/family.js'

const SEEN_KEY = 'yaoanxin:due-seen:v1'
const SNOOZE_KEY = 'yaoanxin:due-snooze:v1'
const TICK = 15000
const REFRESH_EVERY = 20
const REFRESH_GAP = 30000

let timer = null
let audio = null
let ticking = false
let modalOpen = false
let counted = 0
let refreshedAt = 0
const queue = []

function readSeen() {
  const saved = uni.getStorageSync(SEEN_KEY)
  const today = dateText()
  if (saved && saved.date === today && Array.isArray(saved.ids)) return saved
  return { date: today, ids: [] }
}

function writeSeen(seen) {
  uni.setStorageSync(SEEN_KEY, { date: seen.date, ids: [...new Set(seen.ids)].slice(-200) })
}

function readSnooze() {
  const saved = uni.getStorageSync(SNOOZE_KEY)
  const now = Date.now()
  const map = {}
  if (saved && typeof saved === 'object') {
    for (const [key, value] of Object.entries(saved)) {
      const at = Number(value)
      if (Number.isFinite(at) && at > now - 24 * 60 * 60 * 1000) map[key] = at
    }
  }
  return map
}

export function webNotificationState() {
  // #ifdef H5
  if (typeof Notification === 'undefined') return { supported: false, permission: 'unsupported', granted: false }
  return { supported: true, permission: Notification.permission, granted: Notification.permission === 'granted' }
  // #endif
  return { supported: false, permission: 'unsupported', granted: false }
}

// 只在用户点击后调用：浏览器要求授权必须来自用户手势。
export async function requestWebNotification() {
  // #ifdef H5
  if (typeof Notification === 'undefined') return { supported: false, granted: false, permission: 'unsupported', message: '当前浏览器不支持系统通知，到点只用页面内弹窗' }
  if (Notification.permission === 'granted') return { supported: true, granted: true, permission: 'granted', message: '浏览器通知已开启' }
  if (Notification.permission === 'denied') return { supported: true, granted: false, permission: 'denied', message: '浏览器已拒绝通知，请在地址栏站点设置中改为允许' }
  try {
    const permission = await Notification.requestPermission()
    return { supported: true, granted: permission === 'granted', permission,
      message: permission === 'granted' ? '浏览器通知已开启，到点会同时弹出系统通知' : '未授权，到点只用页面内弹窗' }
  } catch (e) {
    return { supported: true, granted: false, permission: Notification.permission, message: '通知授权失败：' + (e?.message || e) }
  }
  // #endif
  return { supported: false, granted: false, permission: 'unsupported', message: '当前平台不支持浏览器通知' }
}

function audioContext() {
  // #ifdef H5
  try {
    if (!audio) {
      const Ctx = window.AudioContext || window.webkitAudioContext
      if (Ctx) audio = new Ctx()
    }
  } catch { audio = null }
  // #endif
  return audio
}

function chime() {
  // #ifdef H5
  try {
    const ctx = audioContext()
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume()
      const gain = ctx.createGain()
      gain.gain.value = 0.16
      gain.connect(ctx.destination)
      ;[0, 0.45, 0.9].forEach(offset => {
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(880, ctx.currentTime + offset)
        osc.connect(gain)
        osc.start(ctx.currentTime + offset)
        osc.stop(ctx.currentTime + offset + 0.28)
      })
    }
  } catch { /* 浏览器可能禁止自动播放，弹窗仍然生效 */ }
  // #endif
  // #ifdef APP-PLUS
  try { uni.vibrateLong() } catch { /* 部分基座没有振动模块 */ }
  // #endif
}

function webNotify(entry) {
  // #ifdef H5
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
    const note = new Notification(entry.title, { body: entry.body, tag: entry.id, requireInteraction: true })
    note.onclick = () => { try { window.focus() } catch { /* 无法聚焦时忽略 */ } note.close() }
    return true
  } catch { return false }
  // #endif
  return false
}

function present(entry) {
  if (modalOpen) { queue.push(entry); return }
  modalOpen = true
  chime()
  webNotify(entry)
  uni.showModal({
    title: entry.title,
    content: entry.body,
    confirmText: '去打卡',
    cancelText: '稍后提醒',
    success: res => {
      if (res.confirm) uni.switchTab({ url: '/pages/home/index', fail: () => {} })
      else snooze(entry.id, 10)
    },
    complete: () => {
      modalOpen = false
      const next = queue.shift()
      if (next) setTimeout(() => present(next), 500)
    }
  })
}

export function snooze(id, minutes = 10) {
  if (!id) return
  uni.setStorageSync(SNOOZE_KEY, snoozeUntil(readSnooze(), id, minutes, Date.now()))
  uni.showToast({ title: '已稍后提醒 ' + minutes + ' 分钟', icon: 'none' })
}

export function notifyTest() {
  const entry = { id: 'yaoanxin-test-' + Date.now(), title: '药安心 · 测试提醒', body: '这是一条测试提醒，真实提醒会在计划的服药时间弹出。' }
  present(entry)
  const state = webNotificationState()
  return { message: state.granted ? '已弹窗并发送浏览器通知' : '已弹窗；如需系统通知，请先开启浏览器通知' }
}

async function tick() {
  if (ticking) return
  ticking = true
  try {
    const family = useFamily()
    const plan = usePlan()
    if (!family.memberId) return
    if (plan.scope !== family.memberId) {
      if (Date.now() - refreshedAt < REFRESH_GAP) return
      refreshedAt = Date.now()
      await plan.refresh()
    } else if (++counted % REFRESH_EVERY === 0) {
      plan.refresh().catch(() => {})
    }
    if (plan.error || plan.alarm?.mode === 'native') return
    const seen = readSeen()
    const snoozeMap = readSnooze()
    const list = dueEntries(plan.plans, plan.logs, Date.now(), seen.ids, snoozeMap)
    if (!list.length) return
    for (const item of list) {
      const entry = alertText(item.log, item.plan)
      if (snoozeMap[item.log._id]) {
        delete snoozeMap[item.log._id]
        uni.setStorageSync(SNOOZE_KEY, snoozeMap)
      } else {
        seen.ids.push(item.log._id)
      }
      present(entry)
    }
    writeSeen(seen)
  } catch { /* 单次检查失败不打断后续轮询 */ } finally { ticking = false }
}

export function startDueWatcher() {
  if (timer) return
  timer = setInterval(tick, TICK)
  tick()
  // #ifdef H5
  try {
    // 浏览器要求音频上下文先由一次手势解锁。
    document.addEventListener('pointerdown', () => { audioContext()?.resume?.() }, { once: true })
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick() })
  } catch { /* 非浏览器环境没有 document */ }
  // #endif
}

export function stopDueWatcher() {
  if (timer) { clearInterval(timer); timer = null }
}

// 到点提醒的纯函数：不引用 uni / pinia，可在 Node 里直接断言。
export const DUE_WINDOW = 15 * 60 * 1000

// 兼容旧流水：优先用入库时写好的 scheduled_ts，否则按北京时间补算。
export function scheduledAt(log) {
  const saved = Number(log?.scheduled_ts)
  if (Number.isFinite(saved) && saved > 0) return saved
  if (!log?.scheduled_date || !log?.scheduled_time) return NaN
  return Date.parse(log.scheduled_date + 'T' + log.scheduled_time + ':00+08:00')
}

// 返回此刻应当提醒的待服流水，按到点时间升序；已打卡、已忽略、按需服药都不提醒。
export function dueEntries(plans, logs, now = Date.now(), seen = [], snooze = {}, window = DUE_WINDOW) {
  const done = new Set(seen || [])
  const list = []
  for (const log of logs || []) {
    if (!log || log.status !== 'pending' || !log._id) continue
    const plan = (plans || []).find(p => p._id === log.plan_id)
    if (plan && (plan.status !== 'active' || plan.repeat_rule === 'as_needed')) continue
    const timestamp = scheduledAt(log)
    if (!Number.isFinite(timestamp)) continue
    const later = Number(snooze?.[log._id]) || 0
    if (later > 0) {
      if (now >= later) list.push({ log, plan, timestamp, snoozed: true })
      continue
    }
    if (done.has(log._id)) continue
    if (now < timestamp || now - timestamp > window) continue
    list.push({ log, plan, timestamp, snoozed: false })
  }
  return list.sort((a, b) => a.timestamp - b.timestamp || a.log._id.localeCompare(b.log._id))
}

// 弹窗与通知共用的文案。
export function alertText(log, plan) {
  const dose = log?.single_dose_qty ? String(log.single_dose_qty) + ' ' + String(log.single_dose_unit || '') : ''
  return {
    id: log?._id || '',
    title: (plan?.demo ? '示例提醒 · ' : '用药提醒 · ') + (log?.drug_name || '请核对医嘱'),
    body: (log?.scheduled_time || '') + ' 到点该服药' + (dose.trim() ? '（每次 ' + dose.trim() + '）' : '') + '。点击打卡，或稍后提醒。'
  }
}

// 稍后提醒：返回新的稍后时间表，只保留未来 24 小时内的记录。
export function snoozeUntil(map, id, minutes = 10, now = Date.now()) {
  const next = {}
  const limit = now - 24 * 60 * 60 * 1000
  for (const [key, value] of Object.entries(map || {})) if (Number(value) > limit) next[key] = Number(value)
  next[id] = now + Math.max(1, Math.min(60, Number(minutes) || 10)) * 60 * 1000
  return next
}

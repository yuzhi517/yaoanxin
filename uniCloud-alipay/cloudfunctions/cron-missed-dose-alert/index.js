const { hash, one } = require('app-config/access')
const { randomBytes } = require('crypto')
const logs = 'med_intake_logs'
const grace = 30 * 60 * 1000

// 用主键游标翻页。处理过程会改变查询结果，使用 skip 会跳过下一批。
async function* pages(db, collection, where) {
  let after
  while (true) {
    const query = after ? db.command.and([where, { _id: db.command.gt(after) }]) : where
    const { data } = await db.collection(collection).where(query).orderBy('_id', 'asc').limit(100).get()
    if (!data.length) return
    yield data
    if (data.length < 100) return
    after = data[data.length - 1]._id
  }
}

function timesFor(plan, date) {
  if (plan.status !== 'active' || date < plan.start_date || date > (plan.end_date || '9999') || plan.repeat_rule === 'as_needed' || plan.frequency_code === 'PRN') return []
  const day = new Date(date + 'T12:00:00Z').getUTCDay()
  if (plan.repeat_rule === 'weekdays' && !(plan.weekdays ?? [1,2,3,4,5]).includes(day)) return []
  if (plan.repeat_rule === 'interval_days' && (Date.parse(date) - Date.parse(plan.start_date)) / 86400000 % (plan.interval_days || 1)) return []
  return plan.remind_times || []
}

// 与 reminder-service 的流水主键一致。事务内只补缺行，保留打卡、库存和历史剂量。
async function prepareToday(db, now) {
  const date = new Date(now + 28800000).toISOString().slice(0, 10)
  let failed = 0
  for await (const batch of pages(db, 'med_plans', { status: 'active', guardian_schedule_date: db.command.neq(date) })) {
    for (const row of batch) {
      let tx
      try {
        tx = await db.startTransaction()
        const p = await one(tx, 'med_plans', row._id)
        if (!p || p.status !== 'active' || p.guardian_schedule_date === date) { await tx.commit(); continue }
        for (const time of timesFor(p, date)) {
          const id = hash(JSON.stringify([p._id, date, time]))
          if (await one(tx, logs, id)) continue
          await tx.collection(logs).add({ _id: id, family_id: p.family_id, member_id: p.member_id, plan_id: p._id,
            drug_name: p.drug_name, box_item_id: p.box_item_id || '', single_dose_qty: p.single_dose_qty,
            single_dose_unit: p.single_dose_unit, meal_timing: p.meal_timing, scheduled_date: date, scheduled_time: time,
            scheduled_ts: Date.parse(date + 'T' + time + ':00+08:00'), status: 'pending', guardian_notified: false, remark: '' })
        }
        await tx.collection('med_plans').doc(p._id).update({ guardian_schedule_date: date })
        await tx.commit()
      } catch {
        failed++
        if (tx) await tx.rollback().catch(() => {})
      }
    }
  }
  return failed
}

async function notifyGuardians(db, log, send) {
  const [member, family] = await Promise.all([one(db, 'med_members', log.member_id), one(db, 'med_families', log.family_id)])
  if (member?.family_id !== log.family_id || !family) return false
  const allowed = [...new Set(member.guardian_uids || [])].filter(uid => family.member_uids.includes(uid)).sort()
  let sent = false
  for (let offset = 0; offset < allowed.length; offset += 50) {
    const users = await db.collection('uni-id-users').where({ _id: db.command.in(allowed.slice(offset, offset + 50)) })
      .field({ push_client_id: true }).limit(50).get()
    const ids = [...new Set(users.data.map(u => u.push_client_id).filter(Boolean))].sort()
    if (!ids.length) continue
    const result = await send({ push_clientid: ids, request_id: hash('missed:' + log._id + ':' + ids.join(',')),
      title: '家庭用药提醒', content: '一条服药记录已超过 30 分钟未打卡，请联系家人核实。',
      force_notification: true, payload: { route: '/pages/home/index', member_id: member._id, log_id: log._id } })
    if (result.errCode) throw Error('推送服务未接受漏服提醒')
    sent = true
  }
  return sent
}

async function run({ db, send, now = Date.now() }) {
  const scheduleFailures = await prepareToday(db, now)
  const cmd = db.command
  const due = { scheduled_ts: cmd.lte(now - grace), guardian_notified: cmd.neq(true) }
  // missed + waiting 代表一次中断的投递。租约到期后可接管，以稳定的服务商请求编号重试。
  const eligible = cmd.or([{ ...due, status: 'pending' }, { ...due, status: 'missed', guardian_delivery: 'waiting', guardian_lease_until: cmd.lte(now) }])
  let missed = 0, notified = 0, failed = 0
  for await (const batch of pages(db, logs, eligible)) {
    for (const log of batch) {
      const token = randomBytes(12).toString('hex')
      const claim = { _id: log._id, ...due, status: log.status }
      if (log.status === 'missed') Object.assign(claim, { guardian_delivery: 'waiting', guardian_lease_until: cmd.lte(now) })
      const acquired = await db.collection(logs).where(claim).update({ status: 'missed', guardian_delivery: 'waiting',
        guardian_lease_until: now + 5 * 60000, guardian_claim: token })
      if (!acquired.updated) continue
      if (log.status === 'pending') missed++
      const owned = db.collection(logs).where({ _id: log._id, guardian_claim: token })
      try {
        const current = await one(db, logs, log._id)
        if (current?.status !== 'missed' || current.guardian_claim !== token) continue
        const sent = await notifyGuardians(db, log, send)
        await owned.update({ guardian_notified: sent, guardian_delivery: sent ? 'sent' : 'no_recipient', guardian_lease_until: 0 })
        if (sent) notified++
      } catch {
        failed++
        await owned.update({ guardian_lease_until: 0 })
      }
    }
  }
  if (failed || scheduleFailures) throw Error(scheduleFailures + ' 个计划、' + failed + ' 条漏服提醒待下次巡检重试')
  return { missed, notified }
}

exports.run = run
exports.main = async (_event, context) => {
  if (!['timing', 'server'].includes(context.SOURCE)) throw Error('仅允许定时或管理端调用')
  if (process.env.MOCK_MODE !== 'false') return { mockMode: true }
  const appId = process.env.PUSH_APP_ID
  if (!appId) throw Error('请配置 PUSH_APP_ID')
  const push = uniCloud.getPushManager({ appId })
  return run({ db: uniCloud.database(), send: message => push.sendMessage(message) })
}

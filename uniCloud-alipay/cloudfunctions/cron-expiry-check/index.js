const { hash } = require('app-config/access')
const { randomBytes } = require('crypto')
const DAY = 86400000
const chinaDay = ts => Math.floor((Number(ts) + 28800000) / DAY)
function expiryStatus(item, now) {
  if (item.remaining_qty <= 0) return 'depleted'
  const expiry = item.expiry_date
  const days = chinaDay(expiry) - chinaDay(now)
  if (!Number.isFinite(days) || Number(expiry) <= 0) return null
  return days < 0 ? 'expired' : days <= 30 ? 'expiring_soon' : 'normal'
}

async function* batches(db, name, where) {
  let cursor
  while (true) {
    const query = cursor ? { ...where, _id: db.command.gt(cursor) } : where
    const { data } = await db.collection(name).where(query).orderBy('_id', 'asc').limit(100).get()
    if (!data.length) return
    yield data
    if (data.length < 100) return
    cursor = data[data.length - 1]._id
  }
}

async function inspect(db, family, now) {
  const counts = { expired: 0, expiring_soon: 0 }
  const scope = { family_id: family._id }
  for await (const batch of batches(db, 'med_box_items', scope)) {
    // 条件更新避免把刚用完或刚修正效期的批次覆盖为旧状态。
    for (let i = 0; i < batch.length; i += 10) {
      await Promise.all(batch.slice(i, i + 10).map(async item => {
        const status = expiryStatus(item, now)
        if (!status) return
        if (status !== item.status) {
          const result = await db.collection('med_box_items').where({ ...scope, _id: item._id, remaining_qty: item.remaining_qty, expiry_date: item.expiry_date }).update({ status })
          if (!result.updated) return
        }
        if (status in counts) counts[status]++
      }))
    }
  }
  return counts
}

async function sendSummary(db, family, counts, day, send) {
  let sent = false
  const uids = [...new Set(family.member_uids)].sort()
  for (let i = 0; i < uids.length; i += 50) {
    const { data } = await db.collection('uni-id-users').where({ _id: db.command.in(uids.slice(i, i + 50)) })
      .field({ push_client_id: true }).limit(50).get()
    const ids = [...new Set(data.map(u => u.push_client_id).filter(Boolean))].sort()
    if (!ids.length) continue
    const result = await send({ push_clientid: ids, request_id: hash('expiry:' + day + ':' + family._id + ':' + ids.join(',')),
      title: '家庭药箱清理提醒', content: '已过期 ' + counts.expired + ' 批，30 天内到期 ' + counts.expiring_soon + ' 批。请查看药箱。',
      force_notification: true, payload: { route: '/pages/medbox/index', filter: 'attention' } })
    if (result.errCode) throw Error('推送服务未接受效期提醒')
    sent = true
  }
  return sent
}

async function remind(db, family, counts, now, send) {
  const day = chinaDay(now)
  if (family.expiry_notice_day === day || !counts.expired && !counts.expiring_soon) return false
  const collection = db.collection('med_families'), cmd = db.command
  const token = randomBytes(12).toString('hex')
  const available = cmd.or([{ expiry_lease_until: cmd.exists(false) }, { expiry_lease_until: cmd.lte(now) }])
  const claim = await collection.where(cmd.and([{ _id: family._id, expiry_notice_day: cmd.neq(day) }, available]))
    .update({ expiry_claim: token, expiry_lease_until: now + 5 * 60000 })
  if (!claim.updated) return false
  const owned = db.collection('med_families').where({ _id: family._id, expiry_claim: token })
  try {
    const sent = await sendSummary(db, family, counts, day, send)
    await owned.update(sent ? { expiry_notice_day: day, expiry_lease_until: 0 } : { expiry_lease_until: 0 })
    return sent
  } catch (e) {
    await owned.update({ expiry_lease_until: 0 })
    throw e
  }
}

async function run({ db, send, now = Date.now() }) {
  let notified = 0, failed = 0
  for await (const families of batches(db, 'med_families', {})) {
    for (const family of families) {
      try {
        const counts = await inspect(db, family, now)
        if (await remind(db, family, counts, now, send)) notified++
      } catch { failed++ }
    }
  }
  if (failed) throw Error(failed + ' 个家庭的效期巡检待重试')
  return { notified }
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

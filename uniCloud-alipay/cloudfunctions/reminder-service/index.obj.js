const { authorize, familyFor, one, all, hash } = require('app-config/access')
const crypto = require('crypto')
const plans = 'med_plans', logs = 'med_intake_logs', boxes = 'med_box_items'
const today = (ms = Date.now()) => new Date(ms + 28800000).toISOString().slice(0, 10)

const frequencies = ['QD','BID','TID','QID','QN','PRN']
const meals = ['before_meal','after_meal','with_meal','bedtime','anytime']

const planStatuses = ['active','paused','completed']
const clockTime = /^([01]\d|2[0-3]):[0-5]\d$/
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
function normalizePlan(p, normalizeRepeat) {
  const name = String(p.drug_name || '').trim(), unit = String(p.single_dose_unit || '').trim()
  if (!name || !unit || !Number.isFinite(p.single_dose_qty) || p.single_dose_qty <= 0) throw Error('请按医嘱核对药名、单次剂量和单位')
  if (!frequencies.includes(p.frequency_code) || !meals.includes(p.meal_timing)) throw Error('请核对频次和服药时机')
  if (!validDate(p.start_date) || (p.end_date && (!validDate(p.end_date) || p.end_date < p.start_date))) throw Error('请核对起止日期')
  const prn = p.frequency_code === 'PRN'
  if (!Array.isArray(p.remind_times) || p.remind_times.some(t => !clockTime.test(t))) throw Error('提醒时间格式应为 HH:mm')
  const times = [...new Set(p.remind_times)].sort()
  if (prn ? times.length : !times.length || times.length > 12) throw Error(prn ? '按需服药不设定时提醒' : '请设置 1 至 12 个提醒时间')
  const status = p.status || 'active', level = p.alarm_level || 'strong'
  if (!planStatuses.includes(status) || !['strong','normal'].includes(level)) throw Error('计划状态或提醒等级有误')
  return { family_id: p.family_id, member_id: p.member_id, drug_name: name, box_item_id: p.box_item_id || '',
    source: p.source === 'prescription_vlm' ? p.source : 'manual', single_dose_qty: p.single_dose_qty,
    single_dose_unit: unit, meal_timing: p.meal_timing, frequency_code: p.frequency_code, remind_times: times,
    ...normalizeRepeat(p), start_date: p.start_date, ...(p.end_date ? { end_date: p.end_date } : {}),
    alarm_level: level, status, notes: String(p.notes || p.special_notes || '') }
}
function dueTimes(plan, date) {
  if (!plan || plan.status !== 'active' || date < plan.start_date || (plan.end_date && date > plan.end_date) || plan.repeat_rule === 'as_needed') return []
  const day = new Date(date + 'T12:00:00Z').getUTCDay()
  if (plan.repeat_rule === 'weekdays' && !(plan.weekdays ?? [1,2,3,4,5]).includes(day)) return []
  if (plan.repeat_rule === 'interval_days' && (Date.parse(date) - Date.parse(plan.start_date)) / 86400000 % (plan.interval_days || 1)) return []
  return plan.remind_times
}
function logFields(p, date, time) {
  return { family_id: p.family_id, member_id: p.member_id, plan_id: p._id, drug_name: p.drug_name,
    box_item_id: p.box_item_id, single_dose_qty: p.single_dose_qty, single_dose_unit: p.single_dose_unit,
    meal_timing: p.meal_timing, scheduled_date: date, scheduled_time: time,
    scheduled_ts: Date.parse(date + 'T' + time + ':00+08:00'), status: 'pending', guardian_notified: false, remark: '' }
}
function stockAfter(item, dose) {
  if (!Number.isFinite(dose) || dose <= 0 || !Number.isFinite(item.remaining_qty)) throw Error('请核对流水的剂量及关联库存')
  if (item.remaining_qty < dose) throw Error('登记库存不足，请先核对药箱剩余量')
  return Number((item.remaining_qty - dose).toFixed(10))
}
function checkedBox(plan, item) {
  if (!item || item.family_id !== plan.family_id || (item.owner_member_id && item.owner_member_id !== plan.member_id)) throw Error('该药箱批次不属于所选成员或家庭')
  if (item.unit !== plan.single_dose_unit) throw Error('单次剂量单位须与库存单位一致')
}
function newStock(p, stock) {
  if (!Number.isFinite(stock.expiry_date) || stock.expiry_date <= 0 || !Number.isFinite(stock.remaining_qty) || stock.remaining_qty < 0) throw Error('请填写包装有效期和实际库存')
  return { family_id: p.family_id, owner_member_id: p.member_id, drug_name: p.drug_name, generic_name: p.drug_name,
    unit: p.single_dose_unit, remaining_qty: stock.remaining_qty, expiry_date: stock.expiry_date, low_stock_threshold: 0,
    category: '处方药', active_ingredients: [], create_date: Date.now() }
}

function stockStatus(item) {
  const days = (Date.parse(today(item.expiry_date)) - Date.parse(today())) / 86400000
  if (item.remaining_qty <= 0) return 'depleted'
  if (days < 0) return 'expired'
  return days <= 30 ? 'expiring_soon' : 'normal'
}
async function scope(ctx, db, familyId, memberId) {
  await familyFor(ctx, familyId, db)
  if ((await one(db, 'med_members', memberId))?.family_id !== familyId) throw Error('成员不属于此家庭')
}
async function owned(ctx, db, collection, id) {
  const row = await one(db, collection, id)
  if (!row) throw Error('记录已移除')
  await scope(ctx, db, row.family_id, row.member_id)
  return row
}
// 只重排当天的待服记录；已服、跳过及往日流水保留当时剂量。
async function reconcile(tx, old, next, date, fillOnly = false) {
  const p = next || old, times = dueTimes(next, date)
  for (const time of new Set([...(old?.remind_times || []), ...times])) {
    const id = hash(JSON.stringify([p._id, date, time]))
    const existing = await one(tx, logs, id)
    if (existing && (fillOnly || existing.status !== 'pending')) continue
    const doc = tx.collection(logs).doc(id)
    if (!times.includes(time)) {
      if (existing) await doc.remove()
    } else {
      const fields = logFields(p, date, time)
      if (!existing) await tx.collection(logs).add({ _id: id, ...fields })
      else if (Object.keys(fields).some(k => existing[k] !== fields[k])) await doc.update(fields)
    }
  }
}
async function save(ctx, tx, input, key, editing) {
  const previous = editing ? await owned(ctx, tx, plans, key) : null
  const { normalizeRepeat } = await import(require('url').pathToFileURL(require.resolve('health-context')).href)
  const merged = { ...previous, ...input }
  if (previous?.repeat_rule === 'interval_days' && merged.interval_days === undefined) merged.interval_days = 1
  if (!input.repeat_rule && previous?.frequency_code === 'PRN' && merged.frequency_code !== 'PRN') merged.repeat_rule = 'daily'
  const p = normalizePlan(merged, normalizeRepeat)
  await scope(ctx, tx, p.family_id, p.member_id)
  if (previous && (previous.family_id !== p.family_id || previous.member_id !== p.member_id)) throw Error('不能转移计划所属成员')
  if (!editing && input.request_id) {
    const saved = await one(tx, plans, key)
    if (saved) return saved
  }
  if (p.box_item_id) {
    checkedBox(p, await one(tx, boxes, p.box_item_id))
    // 与药箱删除事务争用同一条库存记录，避免删除和新关联同时成功。
    if (previous?.box_item_id !== p.box_item_id) await tx.collection(boxes).doc(p.box_item_id).update({ plan_link_revision: ctx.db.command.inc(1) })
  } else if (input.new_stock) {
    const item = newStock(p, input.new_stock)
    p.box_item_id = hash('box:' + key)
    await tx.collection(boxes).add({ ...item, _id: p.box_item_id, status: stockStatus(item) })
  }
  if (editing) await tx.collection(plans).doc(key).set(p)
  else await tx.collection(plans).add({ ...p, _id: key })
  const saved = { ...p, _id: key }
  await reconcile(tx, previous, saved, today())
  return saved
}
function keyFor(ctx, p) {
  if (!p.request_id) return crypto.randomBytes(12).toString('hex')
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(p.request_id)) throw Error('计划请求编号无效')
  return hash(JSON.stringify([ctx.uid, p.family_id, p.member_id, p.request_id]))
}
async function withWarnings(ctx, rows) {
  const { medicationData, warningFor } = await import(require('url').pathToFileURL(require.resolve('health-context')).href)
  const { evaluateDdiRules } = await import(require('url').pathToFileURL(require.resolve('ddi-rules')).href)
  const data = await medicationData(ctx.db,rows[0].family_id,rows[0].member_id)
  return rows.map(plan => ({ ...plan, ddiWarning:warningFor(evaluateDdiRules,data,{plan}) }))
}
module.exports = {
  _before: authorize,
  async batchCreatePlans(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 20 || rows.some(p => p._id || p.family_id !== rows[0].family_id || p.member_id !== rows[0].member_id)) throw Error('请提交同一成员的 1 至 20 个新计划')
    const keys = rows.map(p => keyFor(this, p))
    if (new Set(keys).size !== keys.length) throw Error('计划请求编号重复')
    const result = await this.db.runTransaction(async tx => {
      const saved = []
      for (const [i, p] of rows.entries()) saved.push(await save(this, tx, p, keys[i], false))
      return saved
    })
    return withWarnings(this,result)
  },
  async upsertPlan(p) {
    const key = p._id || keyFor(this, p)
    const saved = await this.db.runTransaction(tx => save(this, tx, p, key, !!p._id))
    return (await withWarnings(this,[saved]))[0]
  },
  async listPlans(familyId, memberId) {
    if (memberId) await scope(this, this.db, familyId, memberId)
    else await familyFor(this, familyId)
    return all(this.db, plans, { family_id: familyId, ...(memberId ? { member_id: memberId } : {}) })
  },
  async togglePlanStatus(key, status) {
    if (!planStatuses.includes(status)) throw Error('状态无效')
    const saved = await this.db.runTransaction(async tx => {
      const p = await owned(this, tx, plans, key), next = { ...p, status }
      await tx.collection(plans).doc(key).update({ status })
      await reconcile(tx, p, next, today())
      return next
    })
    return status === 'active' ? (await withWarnings(this,[saved]))[0] : saved
  },
  async deletePlan(key) {
    return this.db.runTransaction(async tx => {
      const p = await owned(this, tx, plans, key)
      await reconcile(tx, p, null, today())
      await tx.collection(plans).doc(key).remove()
      return { deleted: true }
    })
  },
  async getTodaySchedule(familyId, memberId, date = today()) {
    await scope(this, this.db, familyId, memberId)
    if (!validDate(date)) throw Error('日期无效')
    const where = { family_id: familyId, member_id: memberId }
    if (date <= today()) {
      for (const p of await all(this.db, plans, { ...where, status: 'active' })) {
        if (!dueTimes(p, date).length) continue
        await this.db.runTransaction(async tx => {
          const latest = await one(tx, plans, p._id)
          if (latest && dueTimes(latest, date).length) await reconcile(tx, latest, latest, date, date < today())
        })
      }
    }
    return (await all(this.db, logs, { ...where, scheduled_date: date })).sort((a,b) => a.scheduled_time.localeCompare(b.scheduled_time))
  },
  async getMonthHistory(familyId, memberId, yearMonth) {
    await scope(this, this.db, familyId, memberId)
    if (!validDate(yearMonth + '-01')) throw Error('月份无效')
    const cmd = this.db.command
    return all(this.db, logs, { family_id: familyId, member_id: memberId, scheduled_date: cmd.gte(yearMonth + '-01').and(cmd.lte(yearMonth + '-31')) })
  },
  async markIntakeStatus(key, status, remark = '') {
    if (!['taken','skipped'].includes(status)) throw Error('打卡状态无效')
    return this.db.runTransaction(async tx => {
      const log = await owned(this, tx, logs, key)
      if (log.box_item_id === undefined) {
        const p = await one(tx, plans, log.plan_id)
        if (p?.family_id === log.family_id && p.member_id === log.member_id) {
          Object.assign(log, { box_item_id: p.box_item_id || '', single_dose_qty: p.single_dose_qty, single_dose_unit: p.single_dose_unit })
        }
      }
      const item = log.box_item_id ? await one(tx, boxes, log.box_item_id) : null
      if (log.status === status) return { ...log, remaining_qty: item?.remaining_qty ?? null }
      if (log.status === 'missed') {
        if (status !== 'taken') throw Error('漏服记录仅可补记已服')
        remark = ['补记已服', log.remark, remark].filter(Boolean).join(' · ')
      }
      if (log.status === 'taken') throw Error('该次服药已打卡')
      const change = { status, ...(log.status === 'missed' ? { corrected_at: Date.now(), corrected_by: this.uid } : {}), remark: String(remark).slice(0, 300), ...(status === 'taken' ? { actual_taken_ts: Date.now() } : {}) }
      if (status === 'taken' && log.box_item_id) {
        checkedBox(log, item)
        item.remaining_qty = stockAfter(item, log.single_dose_qty)
        await tx.collection(boxes).doc(item._id).update({ remaining_qty: item.remaining_qty, status: stockStatus(item) })
      }
      await tx.collection(logs).doc(key).update(change)
      return { ...log, ...change, remaining_qty: item?.remaining_qty ?? null }
    })
  }
}

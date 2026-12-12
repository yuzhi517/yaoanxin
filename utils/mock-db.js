import { normalizeRepeat, medicationAudit, sanitizedAudit } from '../uniCloud-alipay/cloudfunctions/common/health-context/index.js'
import { DAY, checkItem, itemStatus as expiryStatus, matches, dateText } from './format.js'

import { evaluateDdiRules, screenFood, makeContext, warningFor, normalizeRecord, normalizeVital, visitSummary, redact, disclaimer } from './ddi-local-rules.js'

const KEY = 'yaoanxin:demo:v1'
export const demoCode = '6900000000014'
const uid = 'demo-user'
const itemStatus = item => item.remaining_qty <= 0 ? 'depleted' : expiryStatus(item)
const copy = value => JSON.parse(JSON.stringify(value))
const id = prefix => prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
const textFields = ['generic_name', 'drug_name', 'spec', 'category', 'storage_location', 'unit', 'cover_image', 'catalog_id', 'owner_member_id']
function memberBase(family_id, nickname, relation) {
  return { _id: id('member'), family_id, nickname, relation, chronic_diseases: [], allergies: [], special_status: [], guardian_uids: [] }
}
function seed() {
  const family = { _id: 'demo-family', name: '安心小家', owner_uid: uid, member_uids: [uid], invite_expires_at: Date.now() + 30 * 60000, invite_code: '650218', create_date: Date.now() }
  const members = [['我', '本人'], ['妈妈', '母亲'], ['爸爸', '父亲']].map(([name, relation], i) => ({
    ...memberBase(family._id, name, relation), _id: 'demo-member-' + i, linked_uid: i ? '' : uid
  }))
  members[1].gender = '女'
  members[1].birth_date = '1961-09-12'
  members[1].chronic_diseases = ['高血压']
  const rows = [
    ['布洛芬缓释胶囊', '布洛芬', '0.3 g × 20 粒', '常用药', '粒', 16, 4, 246, ''],
    ['连花清瘟胶囊', '连翘、金银花等', '0.35 g × 24 粒', '常用药', '粒', 4, 5, 18, ''],
    ['硝苯地平控释片', '硝苯地平', '30 mg × 7 片', '慢病药', '片', 7, 3, 120, members[1]._id],
    ['阿莫西林胶囊', '阿莫西林', '0.25 g × 24 粒', '处方药', '粒', 6, 3, -8, ''],
    ['维生素C片', '维生素C', '0.1 g × 100 片', '常用药', '片', 20, 10, 180, members[2]._id]
  ]
  const catalogs = rows.map(([generic_name, ingredient, spec], i) => ({
    _id: 'demo-catalog-' + i, generic_name, brand_name: ['芬必得', '', '拜新同', '', ''][i], active_ingredients: [ingredient], spec,
    barcode: i ? 'DEMO-00' + (i + 1) : demoCode, indications: '', usage_dosage: '', contraindications: '', food_warnings: [], source: 'manual'
  }))
  const items = rows.map(([name, , , category, unit, remaining_qty, low_stock_threshold, days, owner_member_id], i) => ({
    ...catalogs[i], _id: 'demo-item-' + i, family_id: family._id, catalog_id: catalogs[i]._id,
    drug_name: catalogs[i].brand_name || name, category, unit, remaining_qty, low_stock_threshold, owner_member_id,
    storage_location: i === 2 ? '卧室药柜' : '客厅药箱', expiry_date: Date.now() + days * DAY, create_date: Date.now() - i * DAY
  }))
  return { current: family._id, families: [family], members, catalogs, items }
}
function read() {
  const existing = uni.getStorageSync(KEY)
  if (existing) return copy(existing)
  const data = seed()
  uni.setStorageSync(KEY, data)
  return data
}
function access(db, familyId) {
  const family = db.families.find(f => f._id === familyId && f.member_uids.includes(uid))
  if (!family) throw Error('找不到可访问的家庭')
  return family
}
function bootstrap(db) {
  const family = access(db, db.current)
  return { family, members: db.members.filter(m => m.family_id === family._id), current_uid: uid, mockMode: true }
}
function newInvite(db) {
  let code
  do { code = String(Math.floor(100000 + Math.random() * 900000)) } while (db.families.some(f => f.invite_code === code))
  return code
}
function mockGuardians(family, uids) {
  if (!Array.isArray(uids) || uids.some(u => !family.member_uids.includes(u))) throw Error('通知对象须为本家庭账号')
  return [...new Set(uids)]
}
function findItem(db, key) {
  const item = db.items.find(i => i._id === key)
  if (!item) throw Error('该药品已移除')
  access(db, item.family_id)
  return item
}
function prepare(db, base, patch) {
  const result = { ...base }
  for (const key of [...textFields, 'expiry_date', 'remaining_qty', 'low_stock_threshold', 'active_ingredients']) {
    if (patch[key] !== undefined) result[key] = patch[key]
  }
  if (patch.quantity_delta !== undefined) result.remaining_qty = base.remaining_qty + patch.quantity_delta
  result.drug_name = result.drug_name || result.generic_name
  if (base.generic_name && (base.generic_name !== result.generic_name ||
    JSON.stringify(base.active_ingredients || []) !== JSON.stringify(result.active_ingredients || []))) {
    Object.assign(result, { catalog_id: '', indications: '', usage_dosage: '', contraindications: '', food_warnings: [] })
  }
  if (result.owner_member_id && !db.members.some(m => m.family_id === base.family_id && m._id === result.owner_member_id)) throw Error('成员已变更，请重新选择')
  checkItem(result)
  result.status = itemStatus(result)
  return result
}
const familyMethods = {
  getFamilyBootstrap: bootstrap,
  bindPushClientId(db, clientId) {
    access(db, db.current)
    if (typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(clientId)) throw Error('设备标识无效')
    db.push_client_id = clientId
    return { bound: true }
  },
  updateMemberGuardians(db, familyId, memberId, uids) {
    const family = access(db, familyId)
    const member = memberScope(db, familyId, memberId)
    member.guardian_uids = mockGuardians(family, uids)
    return { guardian_uids: member.guardian_uids }
  },
  simulateMissedDose(db, familyId, memberId) {
    const family = access(db, familyId)
    const member = memberScope(db, familyId, memberId)
    return { recipients: (member.guardian_uids || []).filter(u => family.member_uids.includes(u)) }
  },
  regenerateInviteCode(db, familyId) {
    const family = access(db, familyId)
    if (family.owner_uid !== uid) throw Error('仅家庭创建者可更换邀请码')
    family.invite_code = newInvite(db)
    family.invite_expires_at = Date.now() + 30 * 60000
    return { invite_code: family.invite_code, invite_expires_at: family.invite_expires_at }
  },
  createOrJoinFamily(db, { name, invite_code }) {
    if (invite_code !== undefined) {
      const now = Date.now(), failureWindow = 15 * 60000
      if (db.invite_locked_until > now) throw Error('尝试次数过多，请在 15 分钟后重试')
      const code = Number.isInteger(invite_code) ? String(invite_code) : invite_code
      const f = db.families.find(f => f.invite_code === code)
      if (!f || !(f.invite_expires_at > now)) {
        db.invite_failures = [...(db.invite_failures || []).filter(time => time > now - failureWindow), now]
        const locked = db.invite_failures.length >= 5
        if (locked) db.invite_locked_until = now + failureWindow
        uni.setStorageSync(KEY, db)
        throw Error(locked ? '尝试次数过多，请在 15 分钟后重试' : '邀请码无效或已过期')
      }
      f.invite_code = newInvite(db)
      f.invite_expires_at = Date.now() + 30 * 60000
      if (!f.member_uids.includes(uid)) f.member_uids.push(uid)
      if (!db.members.some(m => m.family_id === f._id && m.linked_uid === uid)) db.members.push({ ...memberBase(f._id, '我', '本人'), linked_uid: uid })
      db.current = f._id
    } else {
      if (!name?.trim()) throw Error('请填写家庭名称')
      const f = { _id: id('family'), name: name.trim().slice(0, 40), owner_uid: uid, member_uids: [uid], invite_expires_at: Date.now() + 30 * 60000, invite_code: newInvite(db), create_date: Date.now() }
      db.families.push(f)
      db.current = f._id
      db.members.push({ ...memberBase(f._id, '我', '本人'), linked_uid: uid })
    }
    return bootstrap(db)
  },
  listMembers(db, familyId) {
    access(db, familyId)
    return db.members.filter(m => m.family_id === familyId)
  },
  upsertMemberProfile(db, data) {
    const family = access(db, data.family_id)
    if (!data.nickname?.trim()) throw Error('请填写成员称呼')
    for (const field of ['allergies','chronic_diseases','special_status']) {
      if (data[field] !== undefined && (!Array.isArray(data[field]) || !data[field].every(v => typeof v === 'string'))) throw Error('档案标签格式无效')
    }
    const target = data._id ? db.members.find(m => m._id === data._id && m.family_id === data.family_id) : memberBase(data.family_id, data.nickname, data.relation || '其他')
    if (!target) throw Error('成员不存在')
    if ('guardian_uids' in data) target.guardian_uids = mockGuardians(family, data.guardian_uids)
    if ('managed' in data && typeof data.managed !== 'boolean') throw Error('代管标记无效')
    for (const key of ['nickname','relation','avatar','gender','birth_date','managed','height_cm','weight_kg','blood_type','allergies','chronic_diseases','special_status']) {
      if (data[key] !== undefined) target[key] = data[key]
    }
    if (!data._id) db.members.push(target)
    return target
  },
  deleteMember(db, memberId) {
    const member = db.members.find(m => m._id === memberId)
    if (!member) throw Error('成员不存在')
    if (access(db, member.family_id).owner_uid !== uid) throw Error('仅家庭创建者可移除成员')
    if (member.linked_uid || db.items.some(i => i.owner_member_id === memberId) || [...db.plans, ...db.logs, ...db.records, ...db.vitals, ...db.consults].some(r => r.member_id === memberId)) throw Error('请保留已绑定账号或仍有关联记录的成员')
    db.members = db.members.filter(m => m._id !== memberId)
    return { deleted: true }
  }
}
const drugMethods = {
  lookupByBarcode(db, code) {
    const drug = db.catalogs.find(c => c.barcode === String(code).trim())
    return drug ? { drug: { ...drug, catalog_id: drug._id }, lowConfidenceFields: [], source: 'catalog' } : { needImageFallback: true }
  },
  recognizeDrugImage(db) {
    return { drug: { ...db.catalogs[0], catalog_id: db.catalogs[0]._id }, source: 'mock', lowConfidenceFields: ['generic_name','spec','active_ingredients','expiry_date'] }
  },
  saveBoxItem(db, payload) {
    access(db, payload.family_id)
    const key = payload.request_id ? 'item-' + payload.family_id + '-' + payload.request_id : id('item')
    const existing = db.items.find(i => i._id === key && i.family_id === payload.family_id)
    if (existing) return itemWarning(db,{ ...existing, status: itemStatus(existing) },payload.member_id)
    const catalog = db.catalogs.find(c => c._id === payload.catalog_id) || {}
    const item = prepare(db, { ...catalog, _id: key, family_id: payload.family_id, create_date: Date.now() }, payload)
    db.items.unshift(item)
    return itemWarning(db,item,payload.member_id)
  },
  listBoxItems(db, familyId, filter = {}) {
    access(db, familyId)
    return db.items.filter(i => i.family_id === familyId && (i.remaining_qty > 0 || !['soon','expired','attention'].includes(filter.risk)) && matches(i, filter)).map(i => ({ ...i, status: itemStatus(i) }))
  },
  getBoxItemDetail(db, key, memberId) {
    const item = findItem(db, key)
    return itemWarning(db,{ ...item, status: itemStatus(item) },memberId)
  },
  updateBoxItem(db, key, patch) {
    const base = findItem(db, key)
    if (patch.remaining_qty !== undefined && (!Number.isFinite(patch.expected_remaining_qty) || patch.expected_remaining_qty !== base.remaining_qty || patch.quantity_delta !== undefined)) throw Error('库存已变更，请重新读取后核对剩余数量')
    Object.assign(base, prepare(db, base, patch))
    return base
  },
  deleteBoxItem(db, key) {
    findItem(db, key)
    if (db.plans.some(p => p.box_item_id === key)) throw Error('该药品已关联服药计划，请先处理计划')
    db.items = db.items.filter(i => i._id !== key)
    return { deleted: true }
  }
}
const frequencies = ['QD','BID','TID','QID','QN','PRN']
const meals = ['before_meal','after_meal','with_meal','bedtime','anytime']
function defaultTimes(code, meal) {
  if (!frequencies.includes(code) || code === 'PRN') return []
  if (code === 'QN') return ['21:00']
  const times = meal === 'before_meal' ? ['07:30','11:30','17:30'] : meal === 'after_meal' ? ['08:30','12:30','18:30'] : ['08:00','12:00','18:00']
  if (code === 'QD') return [meal === 'bedtime' ? '21:00' : times[0]]
  if (code === 'BID') return [times[0], times[2]]
  return code === 'TID' ? times : [...times, '21:00']
}
function samplePrescription() {
  return { drugs: [
    { drug_name: '布洛芬缓释胶囊', single_dose_qty: 1, single_dose_unit: '粒', frequency_code: 'BID', meal_timing: 'after_meal', duration_days: 2, special_notes: '演示数据，请以本人处方为准' },
    { drug_name: '演示药片', single_dose_qty: 0.5, single_dose_unit: '片', frequency_code: 'TID', meal_timing: 'after_meal', duration_days: 3, special_notes: '仅用于演示排程' }
  ] }
}
function prescriptionDrafts(data, items, memberId) {
  if (!Array.isArray(data?.drugs) || !data.drugs.length || data.drugs.length > 20) throw Error('未识别到可核对的医嘱，请分张重拍或手工建计划')
  const clean = v => typeof v === 'string' ? v.trim() : ''
  return data.drugs.map(row => {
    const name = clean(row?.drug_name), unit = clean(row?.single_dose_unit)
    const matched = items.filter(i => (!i.owner_member_id || i.owner_member_id === memberId) && name && [i.generic_name, i.drug_name].includes(name) && unit === i.unit)
    const frequency = frequencies.includes(row?.frequency_code) ? row.frequency_code : ''
    const meal = meals.includes(row?.meal_timing) ? row.meal_timing : ''
    return { drug_name: name, box_item_id: matched.length === 1 ? matched[0]._id : '',
      single_dose_qty: Number.isFinite(row?.single_dose_qty) && row.single_dose_qty > 0 ? row.single_dose_qty : null,
      single_dose_unit: unit, frequency_code: frequency, meal_timing: meal,
      duration_days: Number.isInteger(row?.duration_days) && row.duration_days > 0 ? row.duration_days : null,
      special_notes: clean(row?.special_notes), remind_times: defaultTimes(frequency, meal) }
  })
}

const planStatuses = ['active','paused','completed']
const clockTime = /^([01]\d|2[0-3]):[0-5]\d$/
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
function normalizePlan(p) {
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

export { defaultTimes, frequencies, meals, dueTimes }
function memberScope(db, familyId, memberId) {
  access(db, familyId)
  const member = db.members.find(m => m._id === memberId && m.family_id === familyId)
  if (!member) throw Error('成员不属于此家庭')
  return member
}
function planRecord(db, rows, key) {
  const row = rows.find(r => r._id === key)
  if (!row) throw Error('记录已移除')
  memberScope(db, row.family_id, row.member_id)
  return row
}
function reconcile(db, p, date, fillOnly = false) {
  const times = dueTimes(p, date)
  if (!fillOnly) db.logs = db.logs.filter(l => l.plan_id !== p._id || l.scheduled_date !== date || l.status !== 'pending' || times.includes(l.scheduled_time))
  for (const t of times) {
    const existing = db.logs.find(l => l.plan_id === p._id && l.scheduled_date === date && l.scheduled_time === t)
    const fields = logFields(p, date, t)
    if (!existing) db.logs.push({ ...fields, _id: id('intake') })
    else if (!fillOnly && existing.status === 'pending') Object.assign(existing, fields)
  }
}
function migratePlans(db) {
  if (Array.isArray(db.plans)) return false
  db.plans = []
  db.logs = []
  const item = db.items.find(i => i._id === 'demo-item-0')
  const member = db.members.find(m => m._id === 'demo-member-0')
  if (member) {
    const sample = samplePrescription().drugs[0]
    const matched = item?.family_id === member.family_id && item.generic_name === sample.drug_name && item.unit === sample.single_dose_unit && (!item.owner_member_id || item.owner_member_id === member._id)
    const p = { ...sample, _id: 'demo-plan-0', family_id: member.family_id, member_id: member._id,
      source: 'manual', box_item_id: matched ? item._id : '', remind_times: ['08:30','18:30'], repeat_rule: 'daily', start_date: dateText(),
      status: 'active', alarm_level: 'normal', notes: '本机示例计划' }
    db.plans.push(p)
    reconcile(db, p, dateText())
  }
  return true
}
function healthData(db,fid,mid) {
  memberScope(db,fid,mid)
  return {...db,member:db.members.find(m => m.family_id === fid && m._id === mid)}
}
function context(data) {
  return makeContext(data.member,data.plans,data.items,data.records,data.vitals)
}
function itemWarning(db,item,memberId) {
  if (memberId) memberScope(db,item.family_id,memberId)
  const mid = item.owner_member_id || memberId || db.members.find(m => m.family_id === item.family_id && m.linked_uid === uid)?._id
  return {...item,ddiWarning:mid ? warningFor(evaluateDdiRules,healthData(db,item.family_id,mid),{item}) : []}
}
function planWarning(db,plan) {
  return {...plan,ddiWarning:warningFor(evaluateDdiRules,healthData(db,plan.family_id,plan.member_id),{plan})}
}
function pendingInsert(db,collection,fid,mid,input) {
  if (!input.request_id) return null
  if (typeof input.request_id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.request_id)) throw Error('保存请求编号无效')
  return healthRows(db,collection,fid,mid).find(r => r.request_id === input.request_id)
}
function healthRows(db,key,fid,mid) {
  memberScope(db,fid,mid)
  return db[key].filter(r => r.family_id === fid && r.member_id === mid)
}
function deleteHealthRow(db,key,fid,mid,rowId) {
  const row = healthRows(db,key,fid,mid).find(r => r._id === rowId)
  if (!row) throw Error('记录不存在或不属于当前成员')
  db[key].splice(db[key].indexOf(row),1)
  return {deleted:true}
}
function consult(db,fid,mid,scene,result_json,context_snapshot) {
  db.consults.unshift({_id:id('consult'),family_id:fid,member_id:mid,scene,input_text:result_json.food_name || '',risk_level:result_json.risk_level,
    result_json,context_snapshot,create_date:Date.now()})
  return result_json
}
const aiMethods = {
  runDdiAudit(db,fid,mid,candidateDrug) {
    const data = healthData(db,fid,mid), ctx = context(data)
    const result = medicationAudit(evaluateDdiRules,data,candidateDrug)
    return consult(db,fid,mid,'ddi_check',sanitizedAudit({...result,source:'mock',explanation:result.headline},data.member),ctx)
  },
  checkFoodSafety(db,{familyId,memberId,fileId,foodText=''}) {
    const data = healthData(db,familyId,memberId)
    if (typeof foodText !== 'string' || foodText.length > 500 || !foodText.trim() && !fileId) throw Error('请填写食物或选择图片')
    const food = redact(foodText,[data.member.nickname,data.member.real_name,data.member.name]) || (fileId === 'sample-grapefruit' ? '西柚汁' : '')
    const ctx = context(data)
    return consult(db,familyId,memberId,'food_check',{...screenFood(food,ctx),source:'mock'},ctx)
  },
  parseMedicalRecord(db,files,fid,mid) {
    memberScope(db,fid,mid)
    if (!Array.isArray(files) || !files.length || files.length > 5 || files.some(s => typeof s !== 'string' || !s)) throw Error('请选择 1 至 5 张病历图片')
    return {record_type:'outpatient',hospital_name:'示例医院',department:'全科',visit_date:dateText(),diagnosis_tags:['高血压'],
      ai_summary:{findings:'示例复诊记录',advice:'复诊时携带家庭测量记录。'},images:files.filter(f=>f!=='sample-record'),source:'mock'}
  },
  listMedicalRecords(db,fid,mid) { return healthRows(db,'records',fid,mid).sort((a,b) => b.visit_date.localeCompare(a.visit_date)) },
  saveMedicalRecord(db,fid,mid,input) {
    const rows = healthRows(db,'records',fid,mid)
    const repeated = !input._id && pendingInsert(db,'records',fid,mid,input)
    if (repeated) return repeated
    const prior = input._id && rows.find(r => r._id === input._id)
    if (input._id && !prior) throw Error('记录不存在或不属于当前成员')
    if (input.images && (!Array.isArray(input.images) || input.images.length > 5 || input.images.some(s => typeof s !== 'string'))) throw Error('病历图片格式无效')
    const row = {...normalizeRecord(input),request_id:prior?.request_id || input.request_id || '',family_id:fid,member_id:mid,images:input.images || [],create_date:prior?.create_date || Date.now(),_id:prior?._id || id('record')}
    if (prior) Object.assign(prior,row)
    else db.records.push(row)
    return row
  },
  deleteMedicalRecord(db,fid,mid,id) { return deleteHealthRow(db,'records',fid,mid,id) },
  listVitals(db,fid,mid) { return healthRows(db,'vitals',fid,mid).sort((a,b) => b.measured_at-a.measured_at) },
  addVitalLog(db,fid,mid,input) {
    memberScope(db,fid,mid)
    const repeated = pendingInsert(db,'vitals',fid,mid,input)
    if (repeated) return repeated
    const row = {...normalizeVital(input),request_id:input.request_id || '',family_id:fid,member_id:mid,_id:id('vital')}
    db.vitals.push(row)
    return row
  },
  deleteVitalLog(db,fid,mid,id) { return deleteHealthRow(db,'vitals',fid,mid,id) },
  listConsultLogs(db,fid,mid,scene) {
    if (scene && !['food_check','ddi_check'].includes(scene)) throw Error('无效的咨询分类')
    return healthRows(db,'consults',fid,mid).filter(r => !scene || r.scene === scene).sort((a,b) => b.create_date-a.create_date)
  },
  generateVisitSummary(db,fid,mid,days=30) { return {...visitSummary(healthData(db,fid,mid),days),disclaimer} },
  parsePrescription(db, files, memberId) {
    const member = db.members.find(m => m._id === memberId)
    if (!member) throw Error('请选择家庭成员')
    memberScope(db, member.family_id, memberId)
    if (!Array.isArray(files) || !files.length || files.length > 5 || files.some(v => typeof v !== 'string' || !v)) throw Error('请选择 1 至 5 张医嘱图片')
    const items = db.items.filter(i => i.family_id === member.family_id)
    return { family_id: member.family_id, member_id: memberId, source: 'mock', drugs: prescriptionDrafts(samplePrescription(), items, memberId) }
  }
}
function savePlan(db, input) {
  const previous = input._id ? planRecord(db, db.plans, input._id) : null
  const merged = { ...previous, ...input }
  if (previous?.repeat_rule === 'interval_days' && merged.interval_days === undefined) merged.interval_days = 1
  if (!input.repeat_rule && previous?.frequency_code === 'PRN' && merged.frequency_code !== 'PRN') merged.repeat_rule = 'daily'
  const p = normalizePlan(merged)
  memberScope(db, p.family_id, p.member_id)
  if (input.request_id && !/^[a-zA-Z0-9-]{8,80}$/.test(input.request_id)) throw Error('计划请求编号无效')
  if (previous && (previous.family_id !== p.family_id || previous.member_id !== p.member_id)) throw Error('不能转移计划所属成员')
  if (!previous && input.request_id) {
    const saved = db.plans.find(row => row.family_id === p.family_id && row.member_id === p.member_id && row.request_id === input.request_id)
    if (saved) return saved
  }
  p._id = previous?._id || id('plan')
  p.request_id = previous?.request_id || input.request_id || ''
  if (p.box_item_id) checkedBox(p, findItem(db, p.box_item_id))
  else if (input.new_stock) {
    const item = newStock(p, input.new_stock)
    const saved = drugMethods.saveBoxItem(db, item)
    p.box_item_id = saved._id
  }
  if (previous) db.plans.splice(db.plans.indexOf(previous), 1, p)
  else db.plans.push(p)
  reconcile(db, p, dateText())
  return p
}
const reminderMethods = {
  batchCreatePlans(db, plans) {
    if (!Array.isArray(plans) || !plans.length || plans.length > 20 || plans.some(p => p._id || p.family_id !== plans[0].family_id || p.member_id !== plans[0].member_id)) throw Error('请提交同一成员的 1 至 20 个新计划')
    const keys = plans.map(p => p.request_id).filter(Boolean)
    if (new Set(keys).size !== keys.length) throw Error('计划请求编号重复')
    return plans.map(p => savePlan(db,p)).map(p => planWarning(db,p))
  },
  upsertPlan(db,input) { return planWarning(db,savePlan(db,input)) },
  listPlans(db, familyId, memberId) {
    access(db, familyId)
    if (memberId) memberScope(db, familyId, memberId)
    return db.plans.filter(p => p.family_id === familyId && (!memberId || memberId === p.member_id))
  },
  togglePlanStatus(db, key, status) {
    if (!planStatuses.includes(status)) throw Error('状态无效')
    const p = planRecord(db, db.plans, key)
    p.status = status
    reconcile(db, p, dateText())
    return planWarning(db,p)
  },
  deletePlan(db, key) {
    const p = planRecord(db, db.plans, key)
    reconcile(db, { ...p, status: 'completed' }, dateText())
    db.plans = db.plans.filter(row => row !== p)
    return { deleted: true }
  },
  getTodaySchedule(db, familyId, memberId, date = dateText()) {
    if (!validDate(date)) throw Error('日期无效')
    const plans = this.listPlans(db, familyId, memberId)
    if (date <= dateText()) plans.forEach(p => reconcile(db, p, date, date < dateText()))
    return db.logs.filter(l => l.family_id === familyId && l.member_id === memberId && l.scheduled_date === date).sort((a,b) => a.scheduled_time.localeCompare(b.scheduled_time))
  },
  getMonthHistory(db, familyId, memberId, month) {
    memberScope(db, familyId, memberId)
    if (!validDate(month + '-01')) throw Error('月份无效')
    return db.logs.filter(l => l.family_id === familyId && l.member_id === memberId && l.scheduled_date.startsWith(month + '-'))
  },
  markIntakeStatus(db, key, status, remark = '') {
    if (!['taken','skipped'].includes(status)) throw Error('打卡状态无效')
    const log = planRecord(db, db.logs, key)
    const item = db.items.find(i => i._id === log.box_item_id)
    if (log.status !== status) {
      if (log.status === 'missed') {
        if (status !== 'taken') throw Error('漏服记录仅可补记已服')
        remark = ['补记已服', log.remark, remark].filter(Boolean).join(' · ')
      }
      if (log.status === 'taken') throw Error('该次服药已打卡')
      if (status === 'taken') {
        if (log.box_item_id) {
          checkedBox(log, item)
          item.remaining_qty = stockAfter(item, log.single_dose_qty)
          item.status = itemStatus(item)
        }
        log.actual_taken_ts = Date.now()
        if (log.status === 'missed') Object.assign(log, { corrected_at: log.actual_taken_ts, corrected_by: uid })
      }
      Object.assign(log, { status, remark: String(remark).slice(0, 300) })
    }
    return { ...log, remaining_qty: item?.remaining_qty ?? null }
  }
}
function migrateHealth(db) {
  if (db.health_version === 3) return false
  db.records ||= []
  db.vitals ||= []
  db.consults ||= []
  db.health_version = 3
  const fid = 'demo-family', now = Date.now()
  for (const mid of ['demo-member-0','demo-member-1']) {
    const member = db.members.find(m => m._id === mid && m.family_id === fid)
    if (!member) continue
    if (mid === 'demo-member-1' && !db.plans.some(p => p.member_id === mid) && db.items.some(i => i._id === 'demo-item-2' && i.family_id === fid && i.generic_name === '硝苯地平控释片' && i.unit === '片')) {
      db.plans.push({_id:'demo-plan-nifedipine',family_id:fid,member_id:mid,box_item_id:'demo-item-2',drug_name:'硝苯地平控释片',single_dose_qty:1,single_dose_unit:'片',
        source:'manual',frequency_code:'QD',meal_timing:'anytime',remind_times:['08:00'],repeat_rule:'daily',start_date:dateText(now-6*DAY),status:'active',alarm_level:'normal',notes:'本机示例计划'})
    }
    const sample = sampleVisitRecord(mid === 'demo-member-1')
    aiMethods.saveMedicalRecord(db,fid,mid,sample)
    for (let i=6;i>=0;i--) {
      const measured_at = now-i*DAY
      for (const [vital_type,values] of [
        ['blood_pressure',{systolic:[118,125,142,126,116,128,119][i],diastolic:76+i}],
        ['blood_glucose',{glucose:[5.3,6,5.4,5.1,5.5,5.2,5.4][i],timing:'fasting'}],
        ['temperature',{temperature:[36.6,36.7,36.5,37.6,36.8,36.4,36.6][i]}]
      ]) aiMethods.addVitalLog(db,fid,mid,{vital_type,values,measured_at,remark:'示例测量'})
    }
    aiMethods.checkFoodSafety(db,{familyId:fid,memberId:mid,foodText:mid === 'demo-member-1' ? '西柚汁' : '清炒西兰花'})
    aiMethods.runDdiAudit(db,fid,mid)
  }
  return true
}
function sampleVisitRecord(hypertension) {
  return {record_type:'outpatient',hospital_name:'示例社区卫生服务中心',department:'全科',visit_date:dateText(Date.now()-2*DAY),
    diagnosis_tags:[hypertension ? '高血压' : '健康随访'],ai_summary:{findings:'示例门诊随访记录',advice:'就诊时带上近期测量记录。'}}
}
const routes = { 'family-service': familyMethods, 'drug-service': drugMethods, 'ai-health-service': aiMethods, 'reminder-service': reminderMethods }
export function resetDemoData() {
  uni.setStorageSync(KEY, seed())
}
export function localCall(service, method, ...args) {
  const db = read()
  const plansMigrated = migratePlans(db)
  let migrated = migrateHealth(db) || plansMigrated
  const demo = db.families.find(f => f._id === 'demo-family')
  if (demo && !demo.member_uids.includes('demo-guardian')) {
    demo.member_uids.push('demo-guardian')
    migrated = true
  }
  const api = routes[service]
  if (!api || !Object.prototype.hasOwnProperty.call(api, method)) throw Error('未知服务方法')
  const result = api[method](db, ...args)
  if (migrated || method === 'getTodaySchedule' || !/^(get|list|lookup|recognize|parse)/.test(method)) uni.setStorageSync(KEY, db)
  return copy(result)
}

const config = require('app-config')
const { authorize, one, familyFor, all, pick, hash } = require('app-config/access')
const crypto = require('crypto')
const profiles = 'med_members'
const families = 'med_families'
const fields = ['nickname','relation','avatar','gender','birth_date','managed','height_cm','weight_kg','blood_type','guardian_uids','chronic_diseases','allergies','special_status']

async function transaction(db, work) {
  if (typeof db.runTransaction === 'function') return db.runTransaction(work)
  const tx = await db.startTransaction()
  try { const result = await work(tx); await tx.commit(); return result }
  catch (e) { await tx.rollback(); throw e }
}

function guardians(family, uids) {
  if (!Array.isArray(uids) || uids.some(uid => typeof uid !== 'string' || !family.member_uids.includes(uid))) throw Error('通知对象须为本家庭账号')
  return [...new Set(uids)]
}
async function byCode(db, code) {
  const { data } = await db.collection(families).where({ invite_code: code }).limit(1).get()
  return data[0]
}
async function newInvitation(db, tx, previous) {
  for (let i = 0; i < 8; i++) {
    const code = String(crypto.randomInt(100000, 1000000))
    if (code === previous || await byCode(db, code)) continue
    const key = hash('yaoanxin:issued:' + code)
    const reserved = await one(tx, registry, key)
    if (reserved?.expired > Date.now()) continue
    const expires = Date.now() + inviteLifetime
    // 换码、消费后仍保留至原截止时间，防止有效窗口内把旧码重新发给另一家庭。
    await putMarker(tx, key, reserved, { expired: expires })
    return { invite_code: code, invite_expires_at: expires }
  }
  throw Error('邀请码暂时繁忙，请重试')
}

const inviteLifetime = 30 * 60000
const failureWindow = 15 * 60000
const registry = 'opendb-tempdata'
const lockedMessage = '尝试次数过多，请在 15 分钟后重试'
function failures(row, now) {
  return (row?.failures || []).filter(time => time > now - failureWindow)
}
async function putMarker(tx, id, previous, fields) {
  if (previous) await tx.collection(registry).doc(id).update(fields)
  else await tx.collection(registry).add({ _id: id, key: id, ...fields })
}
function deviceKey(cid) {
  if (typeof cid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(cid)) throw Error('设备标识无效')
  return hash('yaoanxin:push:' + cid)
}
async function snapshot(ctx) {
  const user = await one(ctx.db, 'uni-id-users', ctx.uid)
  const family = user?.current_family_id ? await familyFor(ctx, user.current_family_id) : null
  const members = family ? await all(ctx.db, profiles, { family_id: family._id }) : []
  return { family: family && pick(family, ['_id','name','owner_uid','member_uids','invite_code','invite_expires_at','create_date']),
    members, current_uid: ctx.uid, default_member_id: members.find(m => m._id === user?.default_member_id)?._id || '', mockMode: false }
}
module.exports = {
  async _before() {
    if (this.getMethodName() !== 'getServiceMode') await authorize.call(this)
  },
  getServiceMode() { return { mockMode: config.MOCK_MODE } },
  async getFamilyBootstrap() { return snapshot(this) },
  async createOrJoinFamily({ name, invite_code } = {}) {
    const joining = invite_code !== undefined
    if (!joining && !String(name || '').trim()) throw Error('请填写家庭名称')
    const code = Number.isInteger(invite_code) ? String(invite_code) : invite_code
    const rateKey = hash('yaoanxin:invite:' + this.uid)
    const error = await transaction(this.db, async tx => {
      const now = Date.now()
      let existing, familyId
      if (joining) {
        const rate = await one(tx, registry, rateKey)
        if (rate?.locked_until > now) return lockedMessage
        const history = failures(rate, now)
        const attempts = [...history, now]
        const locked = attempts.length >= 5
        // 查询码之前先取得账号写锁。失败返回后提交计数，成功在同一事务内退回本次额度。
        await putMarker(tx, rateKey, rate, { failures: attempts, locked_until: locked ? now + failureWindow : 0, expired: now + failureWindow })
        const match = typeof code === 'string' && /^\d{6}$/.test(code) && await byCode(this.db, code)
        existing = match && await one(tx, families, match._id)
        if (!existing || existing.invite_code !== code || !(existing.invite_expires_at > Date.now())) {
          return locked ? lockedMessage : '邀请码无效或已过期'
        }
        familyId = existing._id
        await tx.collection(registry).doc(rateKey).update({ failures: history, locked_until: 0 })
      } else {
        familyId = crypto.randomBytes(12).toString('hex')
      }
      const invitation = await newInvitation(this.db, tx, code)
      if (!joining) {
        await tx.collection(families).add({ _id: familyId, name: String(name).trim().slice(0, 40), owner_uid: this.uid, ...invitation, member_uids: [this.uid], create_date: now })
      } else {
        await tx.collection(families).doc(familyId).update({ ...invitation, member_uids: this.db.command.addToSet(this.uid) })
      }
      const memberId = hash(familyId + ':' + this.uid)
      if (!(await one(tx, profiles, memberId))) {
        await tx.collection(profiles).add({ _id: memberId, family_id: familyId, linked_uid: this.uid, nickname: '我', relation: '本人', guardian_uids: [], chronic_diseases: [], allergies: [], special_status: [] })
      }
      await tx.collection('uni-id-users').doc(this.uid).update({ current_family_id: familyId, default_member_id: memberId })
    })
    if (error) throw Error(error)
    return snapshot(this)
  },
  async listMembers(familyId) {
    await familyFor(this, familyId)
    return all(this.db, profiles, { family_id: familyId })
  },
  async regenerateInviteCode(familyId) {
    return transaction(this.db, async tx => {
      const family = await familyFor(this, familyId, tx)
      if (family.owner_uid !== this.uid) throw Error('仅家庭创建者可更换邀请码')
      const invitation = await newInvitation(this.db, tx, family.invite_code)
      await tx.collection(families).doc(familyId).update(invitation)
      return invitation
    })
  },
  async updateMemberGuardians(familyId, memberId, guardianUids) {
    return transaction(this.db, async tx => {
      const family = await familyFor(this, familyId, tx)
      const member = await one(tx, profiles, memberId)
      if (member?.family_id !== familyId) throw Error('成员不属于此家庭')
      const guardian_uids = guardians(family, guardianUids)
      await tx.collection(profiles).doc(memberId).update({ guardian_uids })
      return { guardian_uids }
    })
  },
  async unbindPushClientId(cid) {
    const key = deviceKey(cid)
    return transaction(this.db, async tx => {
      const user = await one(tx, 'uni-id-users', this.uid)
      if (user?.push_client_id !== cid) throw Error('只能解绑本账号已绑定的设备')
      await tx.collection('uni-id-users').doc(this.uid).update({ push_client_id: this.db.command.remove() })
      const marker = await one(tx, registry, key)
      if (marker?.value === this.uid) await tx.collection(registry).doc(key).remove()
      return { bound: false }
    })
  },
  async issuePushTransferChallenge(cid, targetUid) {
    const key = deviceKey(cid)
    if (typeof targetUid !== 'string' || !targetUid || targetUid === this.uid) throw Error('请选择接收设备的账号')
    return transaction(this.db, async tx => {
      const user = await one(tx, 'uni-id-users', this.uid)
      if (user?.push_client_id !== cid) throw Error('只能移交本账号已绑定的设备')
      const marker = await one(tx, registry, key)
      const transferChallenge = crypto.randomBytes(32).toString('hex')
      const expires = Date.now() + 5 * 60000
      await putMarker(tx, key, marker, { value: this.uid, target_uid: targetUid, challenge_hash: hash(transferChallenge), challenge_expires: expires, expired: expires + 86400000 })
      return { transferChallenge, expires_at: expires }
    })
  },
  async bindPushClientId(cid, transferChallenge) {
    const key = deviceKey(cid), users = 'uni-id-users'
    const previous = await all(this.db, users, { push_client_id: cid })
    return transaction(this.db, async tx => {
      const user = await one(tx, users, this.uid)
      await familyFor(this, user?.current_family_id, tx)
      // 注册表主键串行化首次绑定。旧版只有用户字段，事务内也须重新核对其归属。
      const marker = await one(tx, registry, key)
      const owners = new Set(previous.map(row => row._id))
      if (marker?.value) owners.add(marker.value)
      for (const uid of owners) {
        if (uid === this.uid || (await one(tx, users, uid))?.push_client_id !== cid) continue
        if (marker?.value !== uid || marker.target_uid !== this.uid || !(marker.challenge_expires > Date.now()) ||
            typeof transferChallenge !== 'string' || !/^[a-f0-9]{64}$/.test(transferChallenge) || hash(transferChallenge) !== marker.challenge_hash) {
          throw Error('该设备已绑定其他账号，请先在原账号解绑或完成设备移交验证')
        }
        await tx.collection(users).doc(uid).update({ push_client_id: this.db.command.remove() })
      }
      // 同账号的自动续绑保留尚有效的移交授权。
      if (marker?.value !== this.uid || user.push_client_id !== cid) {
        await putMarker(tx, key, marker, { value: this.uid, target_uid: '', challenge_hash: '', challenge_expires: 0, expired: Date.now() + 86400000 })
      }
      await tx.collection(users).doc(this.uid).update({ push_client_id: cid })
      return { bound: true }
    })
  },
  async openGuardianLog(memberId, logId) {
    // 多家庭账号点击旧通知时，从已授权的流水恢复家庭，忽略客户端提供的家庭上下文。
    await transaction(this.db, async tx => {
      const log = await one(tx, 'med_intake_logs', logId)
      if (!log || log.member_id !== memberId) throw Error('提醒记录已失效')
      await familyFor(this, log.family_id, tx)
      const member = await one(tx, profiles, memberId)
      if (member?.family_id !== log.family_id || !member.guardian_uids?.includes(this.uid)) throw Error('漏服监护绑定已变更')
      await tx.collection('uni-id-users').doc(this.uid).update({ current_family_id: log.family_id, default_member_id: memberId })
    })
    return snapshot(this)
  },
  async upsertMemberProfile(data) {
    const family = await familyFor(this, data.family_id)
    const patch = pick(data, fields)
    if (typeof patch.nickname !== 'string' || !patch.nickname.trim()) throw Error('请填写成员称呼')
    patch.nickname = patch.nickname.trim().slice(0, 30)
    for (const field of ['guardian_uids','allergies','special_status','chronic_diseases']) {
      if (field in patch && (!Array.isArray(patch[field]) || !patch[field].every(v => typeof v === 'string'))) throw Error('档案标签格式无效')
    }
    if ('guardian_uids' in patch) patch.guardian_uids = guardians(family, patch.guardian_uids)
    if ('managed' in patch && typeof patch.managed !== 'boolean') throw Error('代管标记无效')
    if (patch.birth_date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(patch.birth_date)) throw Error('出生日期无效')
    if (data._id) {
      const member = await one(this.db, profiles, data._id)
      if (member?.family_id !== family._id) throw Error('成员不存在')
      await this.db.collection(profiles).doc(member._id).update(patch)
      return { ...member, ...patch }
    }
    const profile = { relation: '其他', ...patch, family_id: family._id }
    const added = await this.db.collection(profiles).add(profile)
    return { ...profile, _id: added.id }
  },
  async deleteMember(key) {
    const member = await one(this.db, profiles, key)
    if (!member) throw Error('成员不存在')
    const f = await familyFor(this, member.family_id)
    if (f.owner_uid !== this.uid || member.linked_uid) throw Error('仅家庭创建者可移除未绑定账号的成员')
    const refs = ['med_box_items','med_plans','med_intake_logs','med_medical_records','med_vitals_logs','med_ai_consult_logs']
    const counts = await Promise.all(refs.map(name => this.db.collection(name).where({ [name === 'med_box_items' ? 'owner_member_id' : 'member_id']: key }).count()))
    if (counts.some(c => c.total)) throw Error('成员仍有关联记录，请先处理')
    await this.db.collection(profiles).doc(key).remove()
    return { deleted: true }
  }
}

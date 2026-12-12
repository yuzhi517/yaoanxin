<template>
  <view class="screen safe-bottom stack" :class="{ 'elder-mode': user.elder }">
    <view v-if="error" class="notice">{{ error }}<view class="actions"><button class="link" @tap="load">重新读取</button><button class="link" @tap="openProfile">前往我的家庭</button></view></view>
    <view v-if="family.family" class="card invite">
      <view class="between">
        <view><view class="sub">当前家庭</view><view class="title">{{ family.family.name }}</view></view>
        <image class="form-art" src="/static/art/mark.svg" aria-hidden="true" />
      </view>
      <text class="label">家庭邀请码</text><view class="code">{{ family.family.invite_code }}</view>
      <text class="hint">单次使用，有效期 30 分钟。{{ inviteDeadline }}</text>
      <view class="actions"><button class="secondary" @tap="copyCode">复制邀请码</button>
        <!-- #ifdef MP-WEIXIN -->
        <button class="secondary" open-type="share">分享邀请</button>
        <!-- #endif -->
        <!-- #ifndef MP-WEIXIN -->
        <button class="secondary" @tap="shareCode">分享邀请</button>
        <!-- #endif -->
      </view>
      <button v-if="owner" class="link" :disabled="busy" @tap="rotate">生成新邀请码</button>
      <text class="hint">{{ family.demo ? '演示邀请码可在本机创建的家庭间使用。' : '持码加入后可查看家庭健康档案，请仅分享给信任的家人。' }}</text>
    </view>
    <view class="card">
      <view class="title">{{ mode === 'join' ? '加入家庭' : '创建家庭' }}</view>
      <view class="actions"><button class="link" :disabled="busy" @tap="mode = 'join'">邀请码加入</button><button class="link" :disabled="busy" @tap="mode = 'create'">创建新家庭</button></view>
      <view v-if="mode === 'join'" class="field"><text class="label">六位邀请码</text><input v-model="invite" class="control" type="number" maxlength="6" placeholder="请输入 6 位数字" /></view>
      <view v-else class="field"><text class="label">新家庭名称</text><input v-model="name" class="control" maxlength="40" placeholder="例如安心小家" /></view>
      <button class="secondary" :disabled="busy || !family.ready" @tap="changeFamily">{{ mode === 'join' ? '加入并切换' : '创建并切换' }}</button>
    </view>
    <template v-if="family.family">
      <view class="section-head"><view class="title">家庭成员</view><button class="link" :disabled="busy" @tap="edit()">＋ 添加档案</button></view>
      <view v-for="member in family.members" :key="member._id" class="card">
        <view class="between"><view class="title">{{ member.nickname }}</view><button class="link" :disabled="busy" @tap="edit(member)">编辑</button></view>
        <view class="sub">{{ member.relation }} · {{ isManaged(member) ? '家人代管' : member.linked_uid ? '已绑定账号' : '独立档案' }}</view>
        <view class="hint">漏服通知 · {{ names(member.guardian_uids) || '已关闭' }}</view>
        <button class="secondary" :disabled="busy" @tap="monitor(member)">设置漏服通知</button>
        <view v-if="monitorId === member._id" class="field">
          <view class="between"><text class="label">漏服通知家属</text><switch :checked="enabled" aria-label="漏服通知家属" color="#007967" @change="toggleNotice" /></view>
          <template v-if="enabled">
            <text class="hint">选择要通知的家庭账号。家属需用自己的账号登录 App 并允许通知。</text>
            <checkbox-group @change="selected = $event.detail.value">
              <label v-for="account in family.family.member_uids" :key="account" class="choice"><checkbox :value="account" :checked="selected.includes(account)" color="#007967" />{{ family.accountName(account) }}</label>
            </checkbox-group>
          </template>
          <button class="btn" :disabled="busy" @tap="saveGuardians(member)">保存通知设置</button>
          <button v-if="family.demo" class="link" :disabled="busy" @tap="preview(member)">模拟一次漏服提醒</button>
          <text v-if="feedback" class="hint" aria-live="polite">{{ feedback }}</text>
        </view>
      </view>
      <view v-if="editing" id="member-editor" class="card">
        <view class="title">{{ editing === 'new' ? '新增成员档案' : '编辑成员档案' }}</view>
        <view class="field"><text class="label">昵称</text><input v-model="draft.nickname" class="control" maxlength="30" placeholder="例如奶奶" /></view>
        <view class="field"><text class="label">关系</text><picker :range="relations" :value="relations.indexOf(draft.relation)" @change="draft.relation = relations[$event.detail.value]"><view class="control">{{ draft.relation }} ⌄</view></picker></view>
        <view class="field"><text class="label">性别</text><picker :range="genders" :value="genders.indexOf(draft.gender)" @change="draft.gender = genders[$event.detail.value]"><view class="control">{{ draft.gender }} ⌄</view></picker></view>
        <view class="field"><text class="label">出生日期</text><picker mode="date" :end="today" :value="draft.birth_date || today" @change="draft.birth_date = $event.detail.value"><view class="control">{{ draft.birth_date || '选择出生日期（选填）' }}</view></picker></view>
        <view class="field between"><text class="label">家人代管</text><switch :checked="draft.managed" color="#007967" aria-label="家人代管" @change="draft.managed = $event.detail.value" /></view>
        <view v-for="(label, key) in tagFields" :key="key" class="field"><text class="label">{{ label }}</text><input v-model="draft[key]" class="control" placeholder="多项用顿号隔开" /></view>
        <view class="actions"><button class="btn" :disabled="busy" @tap="save">保存档案</button><button class="secondary" :disabled="busy" @tap="editing = ''">取消</button></view>
        <button v-if="removable" class="link remove" :disabled="busy" @tap="remove">删除这份档案</button>
      </view>
    </template>
  </view>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { onLoad, onShow, onShareAppMessage } from '@dcloudio/uni-app'
import { useUser } from '../../stores/user.js'
import { useFamily } from '../../stores/family.js'
import { tagFields } from '../../stores/health.js'
import { familyCall } from '../../utils/cloud-client.js'
import { dateText, notify } from '../../utils/format.js'

const user = useUser(), family = useFamily()
const busy = ref(false), error = ref(''), mode = ref('join'), invite = ref(''), name = ref('')
const editing = ref(''), draft = reactive({}), monitorId = ref(''), enabled = ref(false), selected = ref([]), feedback = ref('')
const relations = ['本人','父亲','母亲','子女','配偶','其他'], genders = ['未填写','男','女'], today = dateText()
const owner = computed(() => !!family.uid && family.family?.owner_uid === family.uid)
const inviteDeadline = computed(() => {
  const expires = family.family?.invite_expires_at
  return expires ? '截止 ' + new Date(expires).toLocaleString() : '旧码已失效，请生成新邀请码。'
})
const removable = computed(() => owner.value && family.members.some(m => m._id === editing.value && !m.linked_uid))
const names = uids => (uids || []).map(uid => family.accountName(uid)).join('、')
const isManaged = m => m.managed ?? !m.linked_uid
watch(() => family.familyId, () => { editing.value = monitorId.value = feedback.value = '' })
onLoad(query => { if (/^\d{6}$/.test(query?.code)) invite.value = query.code })
onShow(load)
function openProfile() { uni.switchTab({ url: '/pages/profile/index' }) }
async function load() {
  error.value = ''
  try { await family.init(true) } catch (e) { error.value = (e.message || e.errMsg || '读取失败') + '，可在「我的」检查登录状态。' }
}
async function perform(fn) {
  if (busy.value) return
  busy.value = true
  try { await fn() } catch (e) { notify(e) } finally { busy.value = false }
}
function copyCode() {
  uni.setClipboardData({ data: family.family.invite_code, fail: notify })
}
const invitation = () => '邀请你加入「' + family.family.name + '」，家庭邀请码 ' + family.family.invite_code
onShareAppMessage(() => family.family ? { title: invitation(), path: '/pages-health/family/members?code=' + family.family.invite_code } : { title: '药安心', path: '/pages/home/index' })
function shareCode() {
  // #ifdef APP-PLUS
  if (typeof plus !== 'undefined' && plus.share?.sendWithSystem) {
    plus.share.sendWithSystem({ content: invitation() }, () => {}, e => { if (!/cancel|取消/i.test(e.message || '')) notify(e) })
    return
  }
  // #endif
  // #ifdef H5
  if (typeof navigator !== 'undefined' && navigator.share) {
    navigator.share({ text: invitation() }).catch(e => { if (e.name !== 'AbortError') notify(e) })
    return
  }
  // #endif
  uni.setClipboardData({ data: invitation(), success: () => notify('邀请已复制，可粘贴给家人'), fail: notify })
}
function rotate() {
  const fid = family.familyId
  perform(async () => { await familyCall('regenerateInviteCode', fid); await family.init(true); notify('已生成新邀请码') })
}
function changeFamily() {
  perform(async () => {
    if (mode.value === 'join' && !/^\d{6}$/.test(invite.value)) throw Error('请输入六位邀请码')
    await family.changeFamily(mode.value === 'join' ? { invite_code: invite.value } : { name: name.value.trim() })
    invite.value = name.value = ''
    notify('已切换到' + family.family.name)
  })
}
async function edit(member) {
  editing.value = member?._id || 'new'
  Object.assign(draft, { nickname: member?.nickname || '', relation: member?.relation || '其他', gender: member?.gender || '未填写',
    birth_date: member?.birth_date || '', managed: member ? isManaged(member) : true })
  for (const key of Object.keys(tagFields)) draft[key] = (member?.[key] || []).join('、')
  await nextTick()
  uni.pageScrollTo({ selector: '#member-editor', duration: 180 })
}
function save() {
  perform(async () => {
    const data = { ...draft, family_id: family.familyId }
    if (editing.value !== 'new') data._id = editing.value
    if (!data.birth_date) delete data.birth_date
    for (const key of Object.keys(tagFields)) data[key] = draft[key].split(/[、，,]/).map(s => s.trim()).filter(Boolean)
    await familyCall('upsertMemberProfile', data)
    await family.init(true)
    editing.value = ''
    notify('档案已保存')
  })
}
function remove() {
  const key = editing.value
  uni.showModal({ title: '删除成员档案？', content: '将移除「' + draft.nickname + '」的档案。已有健康或用药记录的档案会保留。', confirmText: '删除', success: r => {
    if (r.confirm) perform(async () => { await familyCall('deleteMember', key); await family.init(true); editing.value = ''; notify('已删除档案') })
  } })
}
function monitor(member) {
  monitorId.value = monitorId.value === member._id ? '' : member._id
  selected.value = [...(member.guardian_uids || [])]
  enabled.value = !!selected.value.length
  feedback.value = ''
}
function toggleNotice(e) { enabled.value = e.detail.value; feedback.value = '' }
function saveGuardians(member) {
  perform(async () => {
    if (enabled.value && !selected.value.length) throw Error('请至少选择一位家属')
    await familyCall('updateMemberGuardians', family.familyId, member._id, enabled.value ? [...selected.value] : [])
    await family.init(true)
    feedback.value = enabled.value ? '已保存接收家属' : '已关闭漏服通知'
  })
}
function preview(member) {
  perform(async () => {
    const { recipients } = await familyCall('simulateMissedDose', family.familyId, member._id)
    feedback.value = recipients.length ? '本机模拟 · 超时 30 分钟未打卡时，将提醒' + names(recipients) : '本机模拟 · 已保存设置中没有接收家属'
  })
}
</script>

<style scoped>
.invite { background: white; }
.code { background:var(--safe-bg); border-radius:24rpx; padding:20rpx; text-align:center; }
.invite .actions .secondary { flex:1 0 200rpx; }
.invite .label { margin-top: 22rpx; }
.code { font-size: 54rpx; font-weight: 750; letter-spacing: 8rpx; color: #104f43; font-variant-numeric: tabular-nums; }
.actions { display: flex; flex-wrap: wrap; gap: 16rpx; margin-top: 14rpx; }
.choice { display: flex; align-items: center; gap: 16rpx; min-height: var(--tap); }
.card > .secondary { margin-top: 18rpx; }
.remove { color: var(--danger-ink); }
</style>

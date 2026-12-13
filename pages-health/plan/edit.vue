<template>
  <view class="screen safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view class="between form-head">
      <view><text class="sub">{{ family.current?.nickname }} · 服药计划</text><view class="heading">{{ form._id ? '编辑计划' : '新建计划' }}</view></view>
      <image class="form-art" src="/static/art/reminder.svg" aria-hidden="true" />
    </view>
    <view v-if="!ready && error" class="notice">{{ error }}</view>
    <view v-if="ready" class="card">
      <view class="field"><text class="label">选择药箱里的药</text><picker :range="choices" range-key="label" :value="selectedIndex" @change="selectBox(choices[$event.detail.value])"><view class="control">{{ selectedLabel }} ⌄</view></picker></view>
      <text class="hint">{{ form.box_item_id ? '已带入药名和单位，请按医嘱填写单次剂量。' : '手工填写时，药名、单次剂量和单位都要填。' }}</text>
      <plan-fields :form="form" @patch="apply" />
      <view v-if="form.frequency_code !== 'PRN'" class="field">
        <text class="label">重复规则</text>
        <picker :range="ruleLabels" :value="rules.indexOf(form.repeat_rule)" @change="form.repeat_rule = rules[$event.detail.value]"><view class="control">{{ ruleLabels[rules.indexOf(form.repeat_rule)] }}</view></picker>
        <label v-if="form.repeat_rule === 'interval_days'">每隔几天提醒一次<input v-model="form.interval_days" class="control" type="number" /></label>
        <checkbox-group class="weekdays" v-if="form.repeat_rule === 'weekdays'" @change="setWeekdays">
          <label v-for="(label, day) in week" :key="day"><checkbox :value="String(day)" :checked="form.weekdays.includes(day)" />周{{ label }}</label>
        </checkbox-group>
      </view>
      <view class="field-pair"><view class="field"><text class="label">开始日期</text><picker mode="date" :value="form.start_date" @change="form.start_date = $event.detail.value"><view class="control">{{ form.start_date }}</view></picker></view>
        <view class="field"><text class="label">结束日期</text><picker mode="date" :start="form.start_date" :value="form.end_date || form.start_date" @change="form.end_date = $event.detail.value"><view class="control">{{ form.end_date || '持续提醒' }}</view></picker></view></view>
      <button v-if="form.end_date" class="link" @tap="form.end_date = ''">清除结束日期</button>
      <text v-if="form.frequency_code !== 'PRN'" class="hint">提前打卡会取消本次应用提醒。手机时钟里添加的闹钟需单独关闭。</text>
      <view v-if="error" class="notice save-error" role="alert" aria-live="assertive">{{ error }}</view>
      <button class="btn" :disabled="busy" :loading="busy" @tap="save">{{ progress || '保存服药计划' }}</button>
      <view v-if="form._id" class="section-head"><button class="secondary" :disabled="busy" @tap="toggle">{{ form.status === 'active' ? '暂停计划' : '恢复计划' }}</button>
        <button class="danger-btn" :disabled="busy" @tap="remove">删除计划</button></view>
    </view>
  </view>
</template>
<script setup>
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useFamily } from '../../stores/family.js'
import { useUser } from '../../stores/user.js'
import { usePlan, requestId, finishPlanChange } from '../../stores/plan.js'
import { drugCall, reminderCall } from '../../utils/cloud-client.js'
import { dateText, dateValue, notify } from '../../utils/format.js'
import PlanFields from '../../components/intake-timeline-card/plan-fields.vue'
const family = useFamily(), user = useUser(), store = usePlan()
const items = ref([]), ready = ref(false), error = ref(''), busy = ref(false)
const progress = ref('')
const rules = ['daily','interval_days','weekdays'], ruleLabels = ['每天','间隔天数','按星期'], week = [...'日一二三四五六']
const form = reactive({ family_id: '', member_id: '', request_id: requestId(), drug_name: '', box_item_id: '', single_dose_qty: '', single_dose_unit: '',
  repeat_rule: 'daily', interval_days: 1, weekdays: [1,2,3,4,5], frequency_code: 'QD', meal_timing: 'anytime', remind_times: ['08:00'], start_date: dateText(), end_date: '', alarm_level: 'strong', status: 'active', notes: '' })
const choices = computed(() => [{ _id: '', label: '手工填写药名' }, ...items.value.map(i => ({ ...i, label: i.drug_name + ' · ' + i.remaining_qty + i.unit + ' · ' + dateText(i.expiry_date) }))])
const selectedIndex = computed(() => choices.value.findIndex(c => c._id === form.box_item_id))
const selectedLabel = computed(() => choices.value[selectedIndex.value]?.label || '请选择批次')
function apply(patch) {
  Object.assign(form, patch)
  if (!Array.isArray(form.weekdays)) form.weekdays = [1,2,3,4,5]
  if (form.interval_days == null) form.interval_days = 1
  if (form.frequency_code === 'PRN') form.repeat_rule = 'as_needed'
  else if (form.repeat_rule === 'as_needed') form.repeat_rule = 'daily'
}
function setWeekdays(event) { form.weekdays = event.detail.value.map(Number) }
function selectBox(item) { apply({ box_item_id: item._id, drug_name: item.drug_name || '', single_dose_unit: item.unit || '' }) }
onLoad(async q => {
  try {
    await family.init()
    if (!family.memberId) throw Error('请先在“我的”创建家庭成员')
    apply({ family_id: family.familyId, member_id: family.memberId })
    items.value = await drugCall('listBoxItems', family.familyId, { memberId: family.memberId })
    if (q.id) {
      const plans = await reminderCall('listPlans', family.familyId, family.memberId)
      const existing = plans.find(p => p._id === q.id)
      if (!existing) throw Error('找不到当前成员的计划')
      apply(existing)
    } else if (q.box_item_id) {
      const item = items.value.find(i => i._id === q.box_item_id)
      if (!item) throw Error('当前成员无法关联此药品')
      selectBox(item)
    }
    ready.value = true
  } catch (e) { error.value = e.message || e.errMsg }
})
function planInput() {
  const name = String(form.drug_name ?? '').trim(), unit = String(form.single_dose_unit ?? '').trim()
  const qty = Number(form.single_dose_qty), interval = Number(form.interval_days)
  const missing = []
  if (!name) missing.push('药名')
  if (!String(form.single_dose_qty ?? '').trim()) missing.push('单次剂量')
  if (!unit) missing.push('剂量单位')
  if (missing.length) throw Error('请填写' + missing.join('、'))
  if (!Number.isFinite(qty) || qty <= 0) throw Error('单次剂量须为大于 0 的数字')
  if (!Number.isFinite(dateValue(form.start_date)) || (form.end_date && !Number.isFinite(dateValue(form.end_date)))) throw Error('请核对起止日期')
  if (form.end_date && form.end_date < form.start_date) throw Error('结束日期不能早于开始日期')
  if (form.frequency_code !== 'PRN' && !form.remind_times.length) throw Error('请至少添加一个提醒时间')
  if (form.repeat_rule === 'weekdays' && !form.weekdays.length) throw Error('请选择每周提醒的星期')
  if (form.repeat_rule === 'interval_days' && (!Number.isInteger(interval) || interval < 1 || interval > 365)) throw Error('间隔天数须为 1 到 365 的整数')
  return { ...form, drug_name: name, single_dose_unit: unit, single_dose_qty: qty, interval_days: interval }
}
async function change(work, label = '正在保存…') {
  if (busy.value) return
  busy.value = true
  progress.value = label
  error.value = ''
  try {
    await work()
    progress.value = '正在同步提醒…'
    await finishPlanChange(store, () => uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) }))
  } catch (e) {
    error.value = e?.message || e?.errMsg || '操作未完成，请重试'
    notify(error.value)
  } finally {
    busy.value = false
    progress.value = ''
  }
}
function save() { return change(() => reminderCall('upsertPlan', planInput())) }
function toggle() { return change(() => reminderCall('togglePlanStatus', form._id, form.status === 'active' ? 'paused' : 'active'), '正在更新…') }
function remove() {
  uni.showModal({ title: '删除服药计划？', content: '已打卡的记录会保留。', success: r => {
    if (r.confirm) change(() => reminderCall('deletePlan', form._id), '正在删除…')
  } })
}
</script>
<style scoped>
.weekdays { display:flex; flex-wrap:wrap; padding:10rpx 0; gap:8rpx 18rpx; }
.weekdays label { display:flex; align-items:center; min-height:var(--tap); }
.save-error { margin-top: 20rpx; font-size: var(--body); }
.btn { width:100%; margin-top:20rpx; }
</style>

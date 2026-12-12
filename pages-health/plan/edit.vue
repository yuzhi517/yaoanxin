<template>
  <view class="screen safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view class="between form-head">
      <view><text class="sub">{{ family.current?.nickname }} · 服药计划</text><view class="heading">{{ form._id ? '编辑计划' : '新建计划' }}</view></view>
      <image class="form-art" src="/static/art/reminder.svg" aria-hidden="true" />
    </view>
    <view v-if="error" class="notice">{{ error }}</view>
    <view v-if="ready" class="card">
      <view class="field"><text class="label">选择药箱里的药</text><picker :range="choices" range-key="label" :value="selectedIndex" @change="selectBox(choices[$event.detail.value])"><view class="control">{{ selectedLabel }} ⌄</view></picker></view>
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
      <button class="btn" :disabled="busy" @tap="save">保存服药计划</button>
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
import { dateText } from '../../utils/format.js'
import PlanFields from '../../components/intake-timeline-card/plan-fields.vue'
const family = useFamily(), user = useUser(), store = usePlan()
const items = ref([]), ready = ref(false), error = ref(''), busy = ref(false)
const rules = ['daily','interval_days','weekdays'], ruleLabels = ['每天','间隔天数','按星期'], week = [...'日一二三四五六']
const form = reactive({ family_id: '', member_id: '', request_id: requestId(), drug_name: '', box_item_id: '', single_dose_qty: '', single_dose_unit: '',
  repeat_rule: 'daily', interval_days: 1, weekdays: [1,2,3,4,5], frequency_code: 'QD', meal_timing: 'anytime', remind_times: ['08:00'], start_date: dateText(), end_date: '', alarm_level: 'strong', status: 'active', notes: '' })
const choices = computed(() => [{ _id: '', label: '手工填写药名' }, ...items.value.map(i => ({ ...i, label: i.drug_name + ' · ' + i.remaining_qty + i.unit + ' · ' + dateText(i.expiry_date) }))])
const selectedIndex = computed(() => choices.value.findIndex(c => c._id === form.box_item_id))
const selectedLabel = computed(() => choices.value[selectedIndex.value]?.label || '请选择批次')
function apply(patch) {
  Object.assign(form, patch)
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
async function change(work) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await work()
    await finishPlanChange(store, () => uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/home/index' }) }))
  } catch (e) { error.value = e.message || e.errMsg } finally { busy.value = false }
}
function save() { change(() => reminderCall('upsertPlan', { ...form, interval_days: Number(form.interval_days), single_dose_qty: Number(form.single_dose_qty) })) }
function toggle() { change(() => reminderCall('togglePlanStatus', form._id, form.status === 'active' ? 'paused' : 'active')) }
function remove() {
  uni.showModal({ title: '删除服药计划？', content: '已打卡的记录会保留。', success: r => {
    if (r.confirm) change(() => reminderCall('deletePlan', form._id))
  } })
}
</script>
<style scoped>
.weekdays { display:flex; flex-wrap:wrap; padding:10rpx 0; gap:8rpx 18rpx; }
.weekdays label { display:flex; align-items:center; min-height:var(--tap); }
.btn { width:100%; margin-top:20rpx; }
</style>

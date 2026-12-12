<template>
  <view class="screen stack safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view><text class="sub">{{ family.current?.nickname }} · 医嘱核对</text><view class="heading">确认服药安排</view></view>
    <view v-if="!valid" class="card empty">当前成员没有待确认的医嘱。<button class="secondary" @tap="back">返回识别</button></view>
    <template v-else>
      <view class="notice">{{ draft.source === 'mock' ? '这是示例处方，仅用于体验。' : '请逐项对照原医嘱。' }} 提醒时间可调整。遇到看不清的剂量或频次，请向医生或药师核实。</view>
      <view v-for="row in rows" :key="row.request_id" class="card">
        <view class="between"><text class="title">{{ row.drug_name || '待核对药名' }}</text><text class="tag">{{ row.box_item_id ? '已匹配库存' : '未关联库存' }}</text></view>
        <button v-if="row.box_item_id" class="link" @tap="row.box_item_id = ''">解除批次关联并手工核对</button>
        <plan-fields :form="row" @patch="patchRow(row, $event)" />
        <view class="field"><text class="label">起始日期</text><picker mode="date" :value="row.start_date" @change="row.start_date = $event.detail.value"><view class="control">{{ row.start_date }}</view></picker></view>
        <view class="field"><text class="label">疗程（天）</text><input v-model="row.duration_days" class="control" type="number" :disabled="row.ongoing" placeholder="按医嘱填写" /></view>
        <view class="between"><text class="sub">已核对为长期医嘱</text><switch :checked="row.ongoing" @change="row.ongoing = $event.detail.value" /></view>
        <view v-if="addStock && !row.box_item_id">
          <view class="field"><text class="label">药箱实际库存（{{ row.single_dose_unit || '待填单位' }}）</text><input v-model="row.stockQty" class="control" type="digit" /></view>
          <text class="label">包装有效期</text><picker mode="date" :value="row.expiry || row.start_date" @change="row.expiry = $event.detail.value"><view class="control">{{ row.expiry || '请选择包装上的日期' }}</view></picker>
        </view>
      </view>
      <view v-if="hasUnmatched" class="card between"><text>同步将未入库药品加入家庭药箱</text><switch :checked="addStock" @change="addStock = $event.detail.value" /></view>
      <view class="hint">AI 建议仅供健康参考，不能替代执业医师或药师的专业诊断与处方意见。</view>
      <view v-if="error" class="notice">{{ error }}</view>
      <button class="btn" :disabled="busy" @tap="save">{{ busy ? '正在保存…' : '已核对，建立 ' + rows.length + ' 个计划' }}</button>
    </template>
  </view>
</template>
<script setup>
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useFamily } from '../../stores/family.js'
import { useUser } from '../../stores/user.js'
import { usePlan, requestId, finishPlanChange } from '../../stores/plan.js'
import { reminderCall } from '../../utils/cloud-client.js'
import { dateText, dateValue, DAY } from '../../utils/format.js'
import PlanFields from '../../components/intake-timeline-card/plan-fields.vue'
const family = useFamily(), user = useUser(), store = usePlan()
const draft = store.draft, rows = ref([]), addStock = ref(false), busy = ref(false), error = ref('')
const valid = computed(() => draft && draft.member_id === family.memberId && draft.family_id === family.familyId && rows.value.length)
const hasUnmatched = computed(() => rows.value.some(r => !r.box_item_id))
onLoad(() => {
  rows.value = (draft?.drugs || []).map(r => ({ ...r, remind_times: [...r.remind_times], notes: r.special_notes, request_id: requestId(),
    start_date: dateText(), alarm_level: 'strong', stockQty: '', expiry: '', ongoing: false }))
})
function patchRow(row, patch) { Object.assign(row, patch) }
function back() { uni.redirectTo({ url: '/pages-ai/scanner/index?mode=rx' }) }
async function save() {
  if (busy.value || !valid.value) return
  busy.value = true
  error.value = ''
  try {
    const plans = rows.value.map(r => {
      if (!r.ongoing && (!Number.isSafeInteger(Number(r.duration_days)) || Number(r.duration_days) < 1)) throw Error('请确认每味药的疗程')
      const end = r.ongoing ? '' : dateText(dateValue(r.start_date) + (Number(r.duration_days) - 1) * DAY)
      if (!r.ongoing && !end) throw Error('疗程日期无效')
      const p = { ...r, family_id: draft.family_id, member_id: draft.member_id, single_dose_qty: Number(r.single_dose_qty), source: 'prescription_vlm', end_date: end }
      if (!r.box_item_id && addStock.value) {
        if (String(r.stockQty).trim() === '' || !Number.isFinite(dateValue(r.expiry))) throw Error('请核对待入库药品的有效期和实际库存')
        p.new_stock = { expiry_date: dateValue(r.expiry), remaining_qty: Number(r.stockQty) }
      }
      return p
    })
    await reminderCall('batchCreatePlans', plans)
    store.draft = null
    await finishPlanChange(store, () => uni.switchTab({ url: '/pages/home/index' }))
  } catch (e) { error.value = e.message || e.errMsg } finally { busy.value = false }
}
</script>

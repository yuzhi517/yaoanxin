<template>
  <view class="card intake" :class="log.status">
    <view class="between top-bar">
      <view class="time-pill">
        <image class="clock-icon" src="/static/icons/clock.svg" />
        <text class="time">{{ log.scheduled_time }}</text>
        <text v-if="meal" class="meal-chip">{{ meal }}</text>
      </view>
      <view class="status-pill" :class="log.status">
        <image v-if="statusIcon" class="status-icon" :src="statusIcon" />
        <text>{{ statusText }}</text>
      </view>
    </view>
    <view class="drug-title">{{ log.drug_name }}</view>
    <text class="dose-line">{{ dose }}</text>
    <text v-if="log.remark" class="hint">{{ log.remark }}</text>
    <button v-if="log.status === 'missed'" class="btn retry-btn" :disabled="busy || correcting" @tap="correct">我吃过了 · 补记已服</button>
    <view v-if="actionable && log.status === 'pending'" class="buttons">
      <button class="btn take-btn" :aria-label="'记录已服用 ' + log.scheduled_time + ' 的' + log.drug_name" :disabled="busy" @tap="$emit('mark', log, 'taken')"><image src="/static/art/check.svg" class="small-icon" />我吃了</button>
      <button class="secondary skip-btn" :aria-label="'跳过 ' + log.scheduled_time + ' 的' + log.drug_name" :disabled="busy" @tap="$emit('mark', log, 'skipped')">跳过这次</button>
    </view>
  </view>
</template>
<script setup>
import { computed, ref } from 'vue'
import { reminderCall } from '../../utils/cloud-client.js'
import { notify } from '../../utils/format.js'
import { useFamily } from '../../stores/family.js'
import { mealLabels } from '../../stores/plan.js'
const props = defineProps({ log: { type: Object, required: true }, busy: Boolean, actionable: Boolean })
const emit = defineEmits(['mark'])
const correcting = ref(false)
async function correct() {
  if (props.actionable) return emit('mark', props.log, 'taken')
  if (correcting.value || props.log.member_id !== useFamily().memberId) return
  correcting.value = true
  const log = props.log
  try {
    Object.assign(log, await reminderCall('markIntakeStatus', log._id, 'taken'))
    notify('已补记服药')
  } catch (e) { notify(e) } finally { correcting.value = false }
}
const statusText = computed(() => ({ pending: '待记录', taken: '已吃', skipped: '已跳过', missed: '漏服了' }[props.log.status]))
const statusIcon = computed(() => ({ taken: '/static/icons/check-safe.svg', missed: '/static/icons/warn-tri.svg' }[props.log.status] || ''))
const dose = computed(() => props.log.single_dose_qty ? '每次吃 ' + props.log.single_dose_qty + ' ' + props.log.single_dose_unit : '用量请看原药盒或处方')
const meal = computed(() => mealLabels[props.log.meal_timing])
</script>
<style scoped>
.intake { margin-bottom: 22rpx; padding: 30rpx; }
.intake.missed { background: #fff9f6; border: 1px solid #f1c3b9; }
.top-bar { margin-bottom: 18rpx; flex-wrap: wrap; }
.time-pill, .status-pill { display: inline-flex; align-items: center; gap: 10rpx; }
.time-pill { color: var(--accent); }
.clock-icon { width: 42rpx; height: 42rpx; }
.time { font-size: var(--title); font-weight: 700; }
.meal-chip { font-size: var(--small); padding-left: 14rpx; margin-left: 4rpx; border-left: 1px solid var(--line); color: var(--muted); }
.status-pill { font-size: var(--small); font-weight: 600; padding: 6rpx 16rpx; border-radius: 14rpx; color: var(--muted); background: var(--bg); }
.pending .status-pill { color: var(--warn-ink); background: transparent; padding: 0; }
.pending .status-pill::before { content: ''; width: 14rpx; height: 14rpx; border-radius: 50%; background: var(--warn); }
.taken .status-pill { background: var(--safe-bg); color: var(--safe-ink); }
.missed .status-pill { background: var(--danger-bg); color: var(--danger-ink); }
.status-icon { width: 30rpx; height: 30rpx; }
.drug-title { font-size: max(21px, var(--title)); font-weight: 700; line-height: 1.36; overflow-wrap: anywhere; }
.dose-line { display: block; margin-top: 8rpx; color: var(--muted); font-weight: 500; }
.buttons { display: flex; gap: 16rpx; margin-top: 24rpx; }
.take-btn { flex: 2; font-size: var(--body); }
.skip-btn { flex: 1; padding-inline: 12rpx; color: #39544d; background: #eef3ef; }
.retry-btn { margin-top: 22rpx; width: 100%; }
.elder-mode .buttons { flex-wrap: wrap; }
.elder-mode .buttons > button { flex: 1 0 200rpx; }
</style>

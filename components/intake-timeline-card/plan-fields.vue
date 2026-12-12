<template>
  <view>
    <view class="field"><text class="label">医嘱药名</text><input class="control" :value="form.drug_name" :disabled="!!form.box_item_id" @input="change('drug_name', $event.detail.value)" /></view>
    <view class="field-pair"><view class="field"><text class="label">单次剂量</text><input class="control" type="digit" :value="form.single_dose_qty" placeholder="按医嘱填写" @input="change('single_dose_qty', $event.detail.value)" /></view>
      <view class="field"><text class="label">剂量单位</text><input class="control" :value="form.single_dose_unit" :disabled="!!form.box_item_id" placeholder="例如片、粒" @input="change('single_dose_unit', $event.detail.value)" /></view></view>
    <view class="field-pair"><view class="field"><text class="label">频次</text><picker :range="freqNames" :value="freqIndex" @change="rule('frequency_code', frequencies[$event.detail.value])"><view class="control">{{ frequencyLabels[form.frequency_code] || '请选择' }} ⌄</view></picker></view>
      <view class="field"><text class="label">服药时机</text><picker :range="mealNames" :value="mealIndex" @change="rule('meal_timing', meals[$event.detail.value])"><view class="control">{{ mealLabels[form.meal_timing] || '请选择' }} ⌄</view></picker></view></view>
    <view v-if="form.frequency_code !== 'PRN'" class="field"><text class="label">提醒时间 · 北京时间</text>
      <view v-for="(time, i) in form.remind_times" :key="i" class="between slot"><picker class="time-picker" mode="time" :value="time" @change="setTime(i, $event.detail.value)"><view class="control reminder-clock"><image class="small-icon" src="/static/icons/clock.svg" aria-hidden="true" />{{ time }} ⌄</view></picker>
        <button class="link" :aria-label="'移除 ' + time + ' 的提醒'" @tap="removeTime(i)">移除</button></view>
      <picker v-if="form.remind_times.length < 12" mode="time" value="08:00" @change="setTime(form.remind_times.length, $event.detail.value)"><view class="link">＋ 添加时间</view></picker>
    </view><view v-else class="hint">按需服药，系统不安排固定提醒。</view>
    <view class="between"><text class="label">闹钟强提醒</text><switch :checked="form.alarm_level === 'strong'" color="#008a76" @change="change('alarm_level', $event.detail.value ? 'strong' : 'normal')" /></view>
    <view class="field"><text class="label">医嘱备注</text><input class="control" :value="form.notes" placeholder="例如原医嘱的特殊说明" @input="change('notes', $event.detail.value)" /></view>
  </view>
</template>
<script setup>
import { computed } from 'vue'
import { frequencies, meals, defaultTimes } from '../../utils/mock-db.js'
import { frequencyLabels, mealLabels } from '../../stores/plan.js'
import { notify } from '../../utils/format.js'
const props = defineProps({ form: { type: Object, required: true } })
const emit = defineEmits(['patch'])
const freqNames = frequencies.map(code => code + ' · ' + frequencyLabels[code])
const mealNames = meals.map(code => mealLabels[code])
const freqIndex = computed(() => Math.max(0, frequencies.indexOf(props.form.frequency_code)))
const mealIndex = computed(() => Math.max(0, meals.indexOf(props.form.meal_timing)))
function change(key, value) { emit('patch', { [key]: value }) }
function rule(key, value) {
  const row = { ...props.form, [key]: value }
  emit('patch', { [key]: value, remind_times: defaultTimes(row.frequency_code, row.meal_timing) })
}
function setTime(index, time) {
  const times = [...props.form.remind_times]
  if (times.some((t,i) => i !== index && t === time)) return notify('该时间已添加')
  times[index] = time
  change('remind_times', times.sort())
}
function removeTime(index) { change('remind_times', props.form.remind_times.filter((_,i) => i !== index)) }
</script>
<style scoped>
.slot { border-bottom:1px solid var(--line); padding:12rpx 0; }
.time-picker { flex:1; min-width:220rpx; }
.reminder-clock { font-size:var(--title); font-weight:700; color:var(--accent); background:var(--safe-bg); gap:12rpx; }
.slot .link { min-width:52px; color:var(--danger-ink); }
</style>

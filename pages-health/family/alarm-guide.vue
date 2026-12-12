<template>
  <view class="screen stack safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view class="between form-head">
      <view><text class="sub">用药提醒 · 本机设置</text><view class="heading">提醒权限检查</view></view>
      <image class="form-art" src="/static/art/reminder.svg" aria-hidden="true" />
    </view>
    <view class="card"><view class="between"><text class="title">通知权限</text><text class="tag">{{ state.notifications ? '已允许' : state.mode === 'native' ? '待开启' : '查看端侧说明' }}</text></view>
      <text class="hint">{{ state.message }}</text><button class="link" :disabled="busy" @tap="perform(requestAlarmPermissions)">申请通知或订阅权限 ›</button></view>
    <view class="card"><view class="between"><text class="title">精确闹钟</text><text class="tag">{{ exactLabel }}</text></view>
      <text class="hint">Android 12 及以上可在“闹钟和提醒”中授权。iOS 使用通知中心按日历时间提醒。</text>
      <button class="link" :disabled="busy" @tap="perform(openAlarmSettings)">打开系统设置 ›</button></view>
    <view class="card"><view class="title">后台运行与声音</view><text class="hint">Android 可在电池设置中允许后台运行，并检查用药通知渠道的声音和振动。iOS 请检查专注模式与静音设置。</text>
      <text class="hint">本机提醒跟随首页当前成员，按北京时间排程。打开首页会补排最近 63 个提醒，重启手机后请打开一次 App。</text></view>
    <view class="card"><view class="title">微信日历提醒</view><text class="hint">在微信中选择一次服药时间，确认写入后由系统日历提醒。修改计划后，可在系统日历移除旧事件。</text>
      <template v-if="state.mode === 'wechat' && upcoming.length"><picker :range="calendarOptions" @change="choice = Number($event.detail.value)"><view class="control">{{ calendarOptions[choice] }} ⌄</view></picker>
        <button class="link" :disabled="busy" @tap="writeCalendar">将该次提醒写入日历 ›</button></template></view>
    <button class="btn" :disabled="busy" @tap="perform(sendTestAlarm)">发送一条测试提醒</button>
    <view v-if="feedback" class="notice">{{ feedback }}</view>
  </view>
</template>
<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { useUser } from '../../stores/user.js'
import { usePlan } from '../../stores/plan.js'
import { dateText } from '../../utils/format.js'
import { checkAlarmPermissions, requestAlarmPermissions, sendTestAlarm, openAlarmSettings, upcomingAlarms, addCalendarAlarm } from '../../utils/alarm-bridge.js'
const user = useUser(), plan = usePlan()
const state = ref({}), feedback = ref(''), busy = ref(false), choice = ref(0)
const platform = uni.getSystemInfoSync().platform
const exactLabel = computed(() => state.value.mode !== 'native' ? '端侧适配' : platform === 'ios' ? '日历通知' : state.value.exact ? '已允许' : '待开启')
const upcoming = computed(() => upcomingAlarms(plan.currentPlans, plan.currentLogs))
const calendarOptions = computed(() => upcoming.value.map(e => dateText(e.timestamp) + ' ' + e.body.split(' · ')[0] + ' ' + e.title))
onShow(async () => { state.value = await checkAlarmPermissions(); choice.value = 0; await plan.refresh() })
async function perform(fn) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await fn()
    feedback.value = result.message
    if (fn === requestAlarmPermissions) { state.value = result; await plan.refresh() }
  } catch (e) { feedback.value = e.errMsg || e.message } finally { busy.value = false }
}
function writeCalendar() { perform(() => addCalendarAlarm(upcoming.value[choice.value])) }
</script>

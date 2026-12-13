<template>
  <view class="screen stack safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view class="between form-head">
      <view><text class="sub">用药提醒 · 本机设置</text><view class="heading">提醒权限检查</view></view>
      <image class="form-art" src="/static/art/reminder.svg" aria-hidden="true" />
    </view>
    <view v-if="access !== 'unsupported'" class="card phone-clock">
      <view class="between"><text class="title">手机闹钟</text><text class="tag">{{ access === 'granted' ? '可设置' : '手动设置' }}</text></view>
      <template v-if="access === 'granted'">
        <text class="hint">只响一次，按手机当地时间。之后请在手机「时钟」中修改或关闭，调整服药计划不会自动更改它。</text>
        <picker mode="time" :value="clockTime" @change="selectTime">
          <view class="control between"><text>响铃时间</text><text class="clock-time">{{ clockTime || '选择时间' }} ›</text></view>
        </picker>
        <button class="btn" :disabled="!clockTime || clockBusy" @tap="confirmClock">设置手机闹钟</button>
      </template>
      <text v-else class="hint">{{ access === 'missing' ? '当前安装包没有设置手机闹钟的权限，不能在设置里补开。请打开手机时钟手动添加。' : '暂时无法读取设闹钟权限，请在手机时钟里手动添加。' }}</text>
      <button class="link" :disabled="clockBusy" @tap="launchClock()">打开手机时钟 ›</button>
      <view v-if="clockFeedback" class="notice" aria-live="polite">{{ clockFeedback }}</view>
    </view>
    <view class="card"><view class="between"><text class="title">通知权限</text><text class="tag">{{ state.notifications ? '已允许' : state.mode === 'native' ? '待开启' : '查看端侧说明' }}</text></view>
      <text class="hint">{{ state.message }}</text><button class="link" :disabled="busy" @tap="perform(requestAlarmPermissions)">申请通知或订阅权限 ›</button></view>
    <view v-if="isWeb" class="card"><view class="between"><text class="title">浏览器通知</text><text class="tag">{{ webTag }}</text></view>
      <text class="hint">到点时页面内会弹窗并响铃；开启浏览器通知后，即使切到别的标签页也能看到系统提示。需要保持药安心页面在浏览器中打开，关闭浏览器后不再提醒。</text>
      <button class="link" :disabled="busy" @tap="enableWebNotify">开启浏览器通知 ›</button>
      <button class="link" :disabled="busy" @tap="perform(notifyTest)">发送测试提醒 ›</button></view>
    <view class="card"><view class="between"><text class="title">应用定时通知</text><text class="tag">{{ exactLabel }}</text></view>
      <text class="hint">药安心按计划发通知，不会自动向手机时钟添加闹钟。Android 12 及以上可在「闹钟和提醒」中授权。iOS 使用日历通知。</text>
      <button class="link" :disabled="busy" @tap="perform(openAlarmSettings)">打开系统设置 ›</button></view>
    <view class="card"><view class="title">后台运行与声音</view><text class="hint">Android 可在电池设置中允许后台运行，并检查用药通知渠道的声音和振动。iOS 请检查专注模式与静音设置。</text>
      <text class="hint">本机提醒跟随首页当前成员，按北京时间排程。打开首页会补排最近 63 个提醒，重启手机后请打开一次 App。</text></view>
    <view v-if="state.mode === 'wechat'" class="card"><view class="title">微信日历提醒</view><text class="hint">在微信中选择一次服药时间，确认写入后由系统日历提醒。修改计划后，可在系统日历移除旧事件。</text>
      <template v-if="state.mode === 'wechat' && upcoming.length"><picker :range="calendarOptions" @change="choice = Number($event.detail.value)"><view class="control">{{ calendarOptions[choice] }} ⌄</view></picker>
        <button class="link" :disabled="busy" @tap="writeCalendar">将该次提醒写入日历 ›</button></template></view>
    <button class="btn" :disabled="busy" @tap="perform(sendTestAlarm)">测试应用通知</button>
    <view v-if="feedback" class="notice">{{ feedback }}</view>
  </view>
</template>
<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { useUser } from '../../stores/user.js'
import { usePlan } from '../../stores/plan.js'
import { dateText } from '../../utils/format.js'
import { checkAlarmPermissions, requestAlarmPermissions, sendTestAlarm, openAlarmSettings, upcomingAlarms, addCalendarAlarm, phoneClockAccess, openPhoneClock } from '../../utils/alarm-bridge.js'
import { requestWebNotification, notifyTest, webNotificationState } from '../../utils/due-watcher.js'
let isWeb = false
// #ifdef H5
isWeb = true
// #endif
const user = useUser(), plan = usePlan()
const state = ref({}), feedback = ref(''), busy = ref(false), choice = ref(0)
const platform = uni.getSystemInfoSync().platform
const access = ref('unsupported'), clockTime = ref(''), clockBusy = ref(false), clockFeedback = ref('')
const webPermission = ref('unsupported')
const webTag = computed(() => !isWeb ? '' : webPermission.value === 'granted' ? '已开启' : webPermission.value === 'denied' ? '已拒绝' : webPermission.value === 'unsupported' ? '不支持' : '未开启')
const exactLabel = computed(() => state.value.mode !== 'native' ? '端侧适配' : platform === 'ios' ? '日历通知' : state.value.exact ? '已允许' : '待开启')
const upcoming = computed(() => upcomingAlarms(plan.currentPlans, plan.currentLogs))
const calendarOptions = computed(() => upcoming.value.map(e => dateText(e.timestamp) + ' ' + e.body.split(' · ')[0] + ' ' + e.title))
onShow(async () => {
  access.value = phoneClockAccess()
  state.value = await checkAlarmPermissions()
  if (isWeb) webPermission.value = webNotificationState().permission
  choice.value = 0
  await plan.refresh()
})
function selectTime(event) {
  clockTime.value = event.detail.value
  clockFeedback.value = ''
}
function launchClock(time) {
  try {
    clockFeedback.value = openPhoneClock(time)
    if (time) clockTime.value = ''
  } catch (e) { clockFeedback.value = e.message }
}
function confirmClock() {
  if (!clockTime.value || clockBusy.value) return
  const time = clockTime.value
  const [hour, minute] = time.split(':').map(Number)
  const now = new Date()
  const day = hour * 60 + minute > now.getHours() * 60 + now.getMinutes() ? '今天' : '明天'
  clockBusy.value = true
  uni.showModal({
    title: '设置一次性闹钟',
    content: '在手机时钟设置' + day + ' ' + time + ' 的「药安心提醒」？如果已设过相同时间，请勿重复添加。',
    confirmText: '设置闹钟',
    success: result => { if (result.confirm) launchClock(time) },
    complete: () => { clockBusy.value = false }
  })
}
async function perform(fn) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await fn()
    feedback.value = result.message
    if (fn === requestAlarmPermissions) { state.value = result; await plan.refresh() }
  } catch (e) { feedback.value = e.errMsg || e.message } finally { busy.value = false }
}
async function enableWebNotify() {
  if (busy.value) return
  busy.value = true
  try {
    const result = await requestWebNotification()
    webPermission.value = result.permission
    feedback.value = result.message
  } catch (e) { feedback.value = e?.message || e } finally { busy.value = false }
}
function writeCalendar() { perform(() => addCalendarAlarm(upcoming.value[choice.value])) }
</script>
<style scoped>
.phone-clock .control { margin: 24rpx 0; }
.clock-time { font-size: var(--title); color: var(--accent); font-weight: 700; }
.phone-clock .link { margin-top: 8rpx; }
</style>

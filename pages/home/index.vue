<template>
  <view class="screen has-banner tab-page" :class="{ 'elder-mode': user.elder }">
    <page-header />

    <view v-if="user.alertLogId" class="notice alert-card">
      <view>{{ alertLog ? alertLog.scheduled_time + ' · ' + alertLog.drug_name + '（' + alertStatus + '）' : '收到家人吃药提醒，可点此查看记录。' }}</view>
      <view class="row">
        <button class="link" @tap="calendar">查看记录 ›</button>
        <button class="link" @tap="user.alertLogId = ''">收起</button>
      </view>
    </view>

    <!-- 老人大字极简模式 -->
    <view v-if="user.elder" class="care">
      <view class="elder-hero">
        <view class="elder-sky">
          <view class="day">{{ today }}</view>
          <view class="elder-who">{{ family.current?.nickname || '当前成员' }} · {{ nearest && !plan.error ? '最近的提醒' : '今日用药' }}</view>
          <image src="/static/art/meadow.svg" class="meadow" mode="aspectFit" aria-hidden="true" />
        </view>
        <template v-if="nearest && !plan.error">
          <view class="elder-time">
            <text>{{ nearest.scheduled_time }}</text><text class="meal">{{ mealLabels[nearest.meal_timing] || '' }}</text>
          </view>
          <view class="elder-drug">{{ nearest.drug_name }}</view>
          <view class="elder-dose">{{ nearest.single_dose_qty ? '每次吃 ' + nearest.single_dose_qty + ' ' + nearest.single_dose_unit : '请看药盒用量' }}</view>
          <button class="elder-take-btn" :disabled="!!marking || plan.loading" :aria-label="'记录已服用 ' + nearest.scheduled_time + ' 的' + nearest.drug_name" @tap="mark(nearest, 'taken')">
            <image class="btn-check-icon" src="/static/icons/check-safe.svg" />
            <text>{{ marking ? '正在记录…' : '我已经吃了' }}</text>
          </button>
        </template>
        <view v-else-if="plan.error">
          <view class="elder-dose">{{ plan.error }}</view>
          <button class="elder-take-btn" @tap="plan.refresh()">点此重试</button>
        </view>
        <view v-else class="elder-done">
          <view class="elder-drug">{{ summaryTitle }}</view>
          <button v-if="firstBox" class="elder-take-btn" @tap="openIntake()">添加第一盒药</button>
          <button v-else-if="!logs.length && !plan.loading" class="elder-take-btn" @tap="newPlan">添加吃药提醒</button>
        </view>
      </view>

      <intake-timeline-card v-for="log in missedLogs" :key="log._id" :log="log" actionable :busy="!!marking || plan.loading" @mark="mark" />
      <view v-if="receipt" class="card elder-receipt row" aria-live="polite">
        <image class="small-icon" src="/static/icons/check-safe.svg" />
        <text>{{ receipt }}</text>
      </view>

      <button class="big-tile" @tap="scanner('photo')">
        <image class="tile-icon" src="/static/art/kit.svg" />
        <view class="tile-copy"><view class="tile-title">查药名或拍药盒</view><text class="tile-sub">核对药品后放入药箱</text></view>
        <text class="arrow" aria-hidden="true">›</text>
      </button>
      <button class="big-tile" @tap="scanner('food')">
        <image class="tile-icon" src="/static/art/fruit.svg" />
        <view class="tile-copy"><view class="tile-title">查食物忌口</view><text class="tile-sub">输入食物名称查看提示</text></view>
        <text class="arrow" aria-hidden="true">›</text>
      </button>
      <view class="care-actions">
        <button class="secondary" @tap="calendar">吃药记录</button>
        <button v-if="logs.length || firstBox" class="secondary" @tap="newPlan">加提醒</button>
      </view>
    </view>

    <!-- 标准直观首页 -->
    <template v-else>
      <view class="card summary-card">
        <view class="landscape">
          <image src="/static/art/meadow.svg" class="meadow" mode="aspectFit" aria-hidden="true" />
          <view class="day">{{ today }}</view>
          <view class="summary-title">{{ summaryTitle }}</view>
          <template v-if="logs.length && !plan.error">
            <view class="progress-track" role="progressbar" aria-label="今日已服比例" :aria-valuenow="percentage" aria-valuemin="0" aria-valuemax="100"><view class="progress-fill" :style="{width: percentage + '%'}" /></view>
            <view class="progress-note">已服 {{ taken }} / {{ logs.length }} 次{{ skipped ? ' · 跳过 ' + skipped + ' 次' : '' }}{{ missedLogs.length ? ' · 漏服 ' + missedLogs.length + ' 次' : '' }}</view>
          </template>
          <button v-else-if="plan.error" class="plain hero-cta" @tap="plan.refresh()">重新加载</button>
          <button v-else-if="firstBox" class="plain hero-cta" @tap="openIntake()">＋ 添加第一盒药</button>
          <button v-else-if="!plan.loading" class="plain hero-cta" @tap="newPlan">＋ 添加吃药提醒</button>
        </view>
        <view v-if="scheduledSlots.length && !plan.error" class="pill-tray" :class="{ single: scheduledSlots.length === 1 }">
          <view v-for="slot in scheduledSlots" :key="slot.key" class="tray-cell" :class="'slot-' + slot.state">
            <view class="tray-time">
              <image class="cell-icon" :src="slot.icon" mode="aspectFit" /><text>{{ slot.label }}</text>
            </view>
            <text v-if="slot.state === 'done'" class="cell-tag">已吃</text>
            <text v-else-if="slot.state === 'due'" class="cell-tag">{{ slot.pending }} 次待记</text>
            <text v-else-if="slot.state === 'missed'" class="cell-tag">有漏服</text>
            <text v-else-if="slot.state === 'skipped'" class="cell-tag">有跳过</text>
          </view>
        </view>
      </view>

      <view class="tools">
        <button class="plain shortcut" @tap="scanner('scan')"><image class="tool-image" src="/static/art/kit.svg" />查药入库</button>
        <button class="plain shortcut" @tap="newPlan"><image class="tool-image" src="/static/art/reminder.svg" />加提醒</button>
        <button class="plain shortcut" @tap="scanner('food')"><image class="tool-image" src="/static/art/fruit.svg" />食物忌口</button>
        <button class="plain shortcut" aria-label="记体征，记录血压和血糖等" @tap="action({ key: 'pulse' })"><image class="tool-image" src="/static/art/heart.svg" />记体征</button>
      </view>

      <view v-if="attention || low" class="warn-banner">
        <button v-if="attention" class="plain warn-item" @tap="goBox('attention')">
          <image class="warn-icon" src="/static/icons/warn-tri.svg" />
          <text>{{ attention }} 盒临期或过期</text><text aria-hidden="true">›</text>
        </button>
        <button v-if="low" class="plain warn-item" @tap="goBox('low')">
          <text>{{ low }} 盒库存不足</text><text aria-hidden="true">›</text>
        </button>
      </view>

      <view class="section-head">
        <text class="title">今日用药</text>
        <button class="link" @tap="calendar">吃药记录 ›</button>
      </view>
      <view v-if="plan.error" class="notice" @tap="plan.refresh()">{{ plan.error }} · 点此重试</view>
      <intake-timeline-card v-for="log in logs" :key="log._id" :log="log" actionable :busy="!!marking || plan.loading" @mark="mark" />
      <view v-if="!logs.length && !plan.loading && !plan.error" class="card guidance">
        <image class="guide-icon" src="/static/art/reminder.svg" />
        <view class="guide-copy">
          <view class="guide-title">添加吃药提醒</view>
          <text class="sub">设置好时间后，就能在这里打卡。</text>
        </view>
        <button class="plain plus" aria-label="设置吃药提醒" @tap="newPlan">设置</button>
      </view>

      <button class="plain safety" @tap="action({ key: 'ddi' })">
        <image class="guide-icon" src="/static/art/shield.svg" />
        <view class="guide-copy">
          <view class="guide-title">查药冲突</view>
          <text class="sub">多种药一起吃，先核对成分与风险</text>
        </view>
        <text class="arrow">›</text>
      </button>

      <view v-if="box.error" class="notice" @tap="box.refresh()">{{ box.error }} · 点此重试</view>
      <view v-if="!firstBox" class="section-head">
        <text class="title">家里常用药</text>
        <button class="link" @tap="goBox('all')">全部药箱 ›</button>
      </view>
      <drug-card v-for="item in box.mine.slice(0, 2)" :key="item._id" :item="item" />
      <view v-if="!firstBox && !box.mine.length && !box.error" class="card empty">
        <view>{{ box.loading ? '正在读取药箱…' : '还没录入家里的药品' }}</view>
        <button class="secondary" @tap="openIntake()">去添加药品</button>
      </view>
    </template>
    <custom-tabbar active="home" />
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { onShow, onHide, onUnload } from '@dcloudio/uni-app'
import PageHeader from '../../components/custom-tabbar/page-header.vue'
import CustomTabbar from '../../components/custom-tabbar/custom-tabbar.vue'
import DrugCard from '../../components/drug-card/drug-card.vue'
import { useUser } from '../../stores/user.js'
import { useMedbox } from '../../stores/medbox.js'
import { dateText, matches, isLow, openIntake, hideNativeTabs, notify } from '../../utils/format.js'
import { useFamily } from '../../stores/family.js'
import { usePlan, mealLabels } from '../../stores/plan.js'
import { needsLogin, reminderCall } from '../../utils/cloud-client.js'
import { cancelRecordedAlarm } from '../../utils/alarm-bridge.js'
import IntakeTimelineCard from '../../components/intake-timeline-card/intake-timeline-card.vue'
const user = useUser()
const box = useMedbox()
const family = useFamily(), plan = usePlan(), marking = ref('')
const receipt = ref(''), clock = ref(Date.now())
const logs = computed(() => {
  const day = dateText(clock.value)
  return plan.currentLogs.filter(row => !row.scheduled_date || row.scheduled_date === day)
})
let minuteTimer, lastRecordedAt = 0
function stopClock() { clearInterval(minuteTimer); minuteTimer = null }
function updateClock(now) {
  const changed = dateText(now) !== dateText(clock.value)
  clock.value = now
  if (changed) {
    receipt.value = ''
    lastRecordedAt = 0
  }
  return changed
}
function tick() {
  if (updateClock(Date.now())) plan.refresh()
}
onHide(stopClock)
onUnload(stopClock)
const nearest = computed(() => logs.value.filter(l => l.status === 'pending').reduce((best, l) =>
  !best || Math.abs(l.scheduled_ts - clock.value) < Math.abs(best.scheduled_ts - clock.value) ? l : best, null))
const missedLogs = computed(() => logs.value.filter(row => row.status === 'missed'))
const alertLog = computed(() => logs.value.find(l => l._id === user.alertLogId))
const alertStatus = computed(() => ({ missed: '漏服待核实', pending: '待服', taken: '已打卡', skipped: '已跳过' }[alertLog.value?.status] || '待核实'))
const taken = computed(() => logs.value.filter(l => l.status === 'taken').length)
const pending = computed(() => logs.value.filter(l => l.status === 'pending').length)
const skipped = computed(() => logs.value.filter(l => l.status === 'skipped').length)
const summaryTitle = computed(() => {
  if (plan.error) return '今日记录读取失败'
  if (plan.loading && !logs.value.length) return '正在读取…'
  if (!logs.value.length) return '今天没有服药安排'
  if (pending.value) return '还有 ' + pending.value + ' 次待记录'
  if (missedLogs.value.length) return '有 ' + missedLogs.value.length + ' 次漏服待核实'
  if (skipped.value) return '今天跳过了 ' + skipped.value + ' 次'
  return '今天的安排已全部完成'
})
const percentage = computed(() => logs.value.length ? Math.round(100 * taken.value / logs.value.length) : 0)
function slotOf(timeStr) {
  const h = Number(String(timeStr || '08:00').split(':')[0])
  if (h < 11) return 'morning'
  if (h < 16) return 'noon'
  if (h < 20) return 'evening'
  return 'night'
}
const traySlots = computed(() => [
  { key: 'morning', label: '早晨', icon: '/static/icons/slot-morning.svg' },
  { key: 'noon', label: '中午', icon: '/static/icons/slot-noon.svg' },
  { key: 'evening', label: '傍晚', icon: '/static/icons/slot-evening.svg' },
  { key: 'night', label: '夜间', icon: '/static/icons/slot-night.svg' }
].map(d => {
  const group = logs.value.filter(l => slotOf(l.scheduled_time) === d.key)
  const dueCount = group.filter(l => l.status === 'pending').length
  const missCount = group.filter(l => l.status === 'missed').length
  const state = !group.length ? 'empty' : missCount ? 'missed' : dueCount ? 'due'
    : group.some(l => l.status === 'skipped') ? 'skipped' : 'done'
  return { ...d, pending: dueCount, state }
}))
const scheduledSlots = computed(() => traySlots.value.filter(slot => slot.state !== 'empty'))
const firstBox = computed(() => !logs.value.length && !plan.loading && !plan.error && !box.loading && !box.error && !box.mine.length)
function scanner(mode) { uni.navigateTo({ url: '/pages-ai/scanner/index?mode=' + mode }) }
function calendar() { uni.navigateTo({ url: '/pages-health/plan/calendar' }) }
function newPlan() { uni.navigateTo({ url: '/pages-health/plan/edit' }) }
async function mark(log, status) {
  if (!log || marking.value || (log.status !== 'pending' && !(log.status === 'missed' && status === 'taken')) || log.member_id !== family.memberId) return
  // 切换模式后也要防止连续触碰误记下一条。
  if (log.status === 'pending' && Date.now() - lastRecordedAt < 900) return
  if (log.scheduled_date && log.scheduled_date !== dateText()) {
    tick()
    return
  }
  marking.value = log._id
  try {
    const result = await reminderCall('markIntakeStatus', log._id, status, '')
    cancelRecordedAlarm(result)
    if (family.memberId === log.member_id) {
      Object.assign(log, result)
      const now = Date.now()
      updateClock(now)
      if (!log.scheduled_date || log.scheduled_date === dateText(now)) {
        lastRecordedAt = now
        receipt.value = (status === 'skipped' ? '已跳过 ' : '已记录 ') + log.scheduled_time + ' 的' + log.drug_name
      }
      if (status === 'taken' && result.remaining_qty === 0 && log.plan_id) {
        uni.showModal({
          title: '已打卡，这盒药已用完',
          content: '登记库存已为零，服药计划不会自动暂停。如果需要调整后续提醒，请查看计划。',
          confirmText: '查看计划', cancelText: '知道了',
          success: r => {
            if (r.confirm && family.memberId === log.member_id) {
              uni.navigateTo({ url: '/pages-health/plan/edit?id=' + encodeURIComponent(log.plan_id), fail: notify })
            }
          }
        })
      } else {
        notify(status === 'skipped' ? '已记录跳过' : result.remaining_qty == null ? '已记录服药' : '已服药，库存剩余 ' + result.remaining_qty + ' ' + log.single_dose_unit)
      }
    }
    await Promise.all([plan.refresh(), box.refresh()])
  } catch (e) { notify(e) } finally { marking.value = '' }
}
watch(() => [family.familyId, family.memberId], ([fid, mid]) => {
  receipt.value = ''
  lastRecordedAt = 0
  if (!fid || !mid || !minuteTimer) return
  plan.refresh()
  box.refresh()
})
const attention = computed(() => box.mine.filter(i => matches(i, { risk: 'attention' })).length)
const low = computed(() => box.mine.filter(isLow).length)
function action(entry) {
  if (entry.key === 'pulse') return uni.navigateTo({ url: '/pages-health/vitals/index' })
  if (entry.key === 'ddi') return uni.navigateTo({ url: '/pages-ai/ddi-check/report' })
  scanner(entry.key)
}
function goBox(filter) {
  box.nextFilter = filter
  uni.switchTab({ url: '/pages/medbox/index' })
}
const today = computed(() => {
  const date = dateText(clock.value)
  return Number(date.slice(5,7)) + '月' + Number(date.slice(8)) + '日 · 星期' + '日一二三四五六'[new Date(date + 'T12:00:00Z').getUTCDay()]
})
onShow(async () => {
  updateClock(Date.now())
  stopClock()
  hideNativeTabs()
  if (await needsLogin()) {
    uni.switchTab({ url: '/pages/profile/index', fail: notify })
    return
  }
  minuteTimer = setInterval(tick, 60000)
  box.refresh()
  plan.refresh()
})
</script>

<style scoped>
.alert-card { margin-bottom: 22rpx; }
.summary-card { padding: 0; overflow: hidden; border-radius: 40rpx; box-shadow: 0 10rpx 32rpx #15574a12; }
.landscape, .elder-hero { background: linear-gradient(108deg,#08564c 3%,#077565 75%,#16806a); color: #fff; position: relative; overflow: hidden; }
.meadow { position: absolute; right: -2rpx; bottom: -2rpx; width: 46%; height: 268rpx; object-position: right bottom; pointer-events:none; }
.landscape { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; box-sizing: border-box; min-height: 270rpx; padding: 28rpx 0 30rpx 36rpx; }
.day { color: #dbf3e7; font-size: var(--small); position: relative; font-weight: 550; }
.summary-title { position: relative; font-size: max(20px,44rpx); max-width: 56%; font-weight: 750; margin-top: 12rpx; line-height: 1.35; }
.progress-track { height: 12rpx; width: 48%; border-radius: 30rpx; overflow: hidden; margin: 22rpx 0 10rpx; background: #ffffff40; }
.progress-fill { border-radius: inherit; height: 100%; background: var(--sun); }
.progress-note { position: relative; color: #fff; font-size: var(--small); max-width: 55%; }
.hero-cta { position: relative; min-height: max(44px,86rpx); margin-top: 22rpx; color: #174639; font-size: var(--small); padding: 10rpx 24rpx; background: #ffdb80; border-radius: 44rpx; font-weight: 700; }
.pill-tray { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); row-gap: 16rpx; padding: 23rpx 0; }
.pill-tray.single { grid-template-columns: 1fr; }
.tray-cell, .tray-time { display: flex; align-items: center; justify-content: center; gap: 12rpx; font-size: var(--small); }
.tray-cell:nth-child(even) { border-left: 1px solid var(--line); }
.tray-time { gap: 6rpx; font-weight: 650; }
.cell-icon { width: 38rpx; height: 38rpx; }
.cell-tag { color: var(--muted); }
.slot-missed .cell-tag { color: var(--danger-ink); font-weight: 700; }
.slot-done .cell-tag { color: var(--safe-ink); }
.tools { display: grid; grid-template-columns: repeat(4,1fr); gap: 8rpx; padding: 24rpx 0; }
.shortcut { display: flex; flex-direction: column; align-items: center; padding: 4rpx 0; gap: 8rpx; font-weight: 700; color: var(--ink); font-size: max(15px,29rpx); }
.tool-image { width: 82rpx; height: 82rpx; }
.warn-banner { display: flex; align-items: center; border-radius: 22rpx; background: #fff0d5; color: #83400e; }
.warn-item { flex: 1; display: flex; justify-content: center; align-items: center; gap: 10rpx; min-height: var(--tap); padding: 8rpx; font-weight: 600; font-size: var(--small); }
.warn-item:first-child:not(:only-child) { flex: 1.32; }
.warn-item + .warn-item::before { content: ''; position: absolute; left: 0; height: 40%; width: 1px; background: #eac795; }
.warn-icon { width: 36rpx; height: 36rpx; flex: none; }
.section-head { margin: 12rpx 0; }
.guidance, .safety { display: flex; width: 100%; text-align: left; gap: 20rpx; align-items: center; padding: 28rpx 24rpx; }
.safety { background: #e6eff6; border-radius: var(--radius); margin: 22rpx 0 0; }
.guide-icon { width: 78rpx; height: 78rpx; flex: none; }
.guide-copy { flex: 1; }
.guide-title { font-size: var(--body); font-weight: 750; margin-bottom: 6rpx; }
.arrow { font-size: 42rpx; }
.plus { display:flex; align-items:center; justify-content:center; min-width: 46px; min-height: 46px; border-radius: 18rpx; background: var(--safe-bg); color: var(--accent); font-size: var(--small); font-weight:700; }
.care { display: flex; flex-direction: column; gap: 24rpx; }
.elder-hero { padding: 36rpx; border-radius: 38rpx; background: #05584b; }
.elder-sky { display: flex; min-height: 170rpx; flex-direction: column; justify-content: center; position: relative; padding-right: 32%; margin-right: -36rpx; }
.elder-sky .meadow { width: 38%; height: 200rpx; right: 0; bottom: 0; }
.elder-who { font-size: var(--body); font-weight: 700; margin-top: 8rpx; }
.elder-time { display: flex; align-items: center; flex-wrap: wrap; gap: 14rpx; margin-top: 20rpx; color: var(--sun); font-size: max(32px,68rpx); font-weight: 750; line-height: 1.2; }
.elder-time .meal { font-size: var(--body); color: #fff; font-weight: 600; }
.elder-drug { font-size: max(28px,56rpx); font-weight: 800; line-height: 1.35; margin-top: 16rpx; overflow-wrap: anywhere; }
.elder-dose { font-size: var(--body); font-weight: 550; margin-top: 12rpx; }
.elder-take-btn { width: 100%; margin: 32rpx 0 0; padding: 14rpx; min-height: max(62px,128rpx); border-radius: 28rpx; background: #fff; color: #005543; font-size: var(--title); font-weight: 800; display: flex; align-items: center; justify-content: center; gap: 12rpx; }
.btn-check-icon { width: 52rpx; height: 52rpx; }
.elder-receipt { font-weight: 700; color: var(--safe-ink); background: var(--safe-bg); }
.big-tile { width: 100%; margin: 0; padding: 26rpx 24rpx; border-radius: var(--radius); display: flex; align-items: center; gap: 18rpx; text-align: left; background: white; box-shadow: var(--shadow); color: var(--ink); }
.tile-icon { width: 90rpx; height: 90rpx; flex: none; }
.big-tile .arrow { color: var(--accent); font-size: 54rpx; }
.tile-copy { flex: 1; min-width: 0; }
.tile-title { font-size: var(--title); font-weight: 700; line-height: 1.35; }
.tile-sub { font-size: var(--small); color: var(--muted); display: block; margin-top: 6rpx; line-height: 1.45; }
.care-actions { display:flex; gap:20rpx; }
.care-actions .secondary { flex:1; padding:14rpx; }
</style>

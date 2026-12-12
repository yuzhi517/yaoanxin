<template>
  <view class="screen safe-bottom stack" :class="{ 'elder-mode': user.elder }">
    <view><text class="sub">{{ family.current?.nickname }} · 服药日历</text><view class="heading">打卡记录</view></view>
    <view class="card calendar"><view class="between month-bar"><button class="secondary turn" aria-label="上个月" @tap="shift(-1)">‹</button><picker mode="date" fields="month" :value="month" @change="selectMonth($event.detail.value)"><text class="title">{{ month }}</text></picker><button class="secondary turn" aria-label="下个月" @tap="shift(1)">›</button></view>
      <view class="grid"><text v-for="day in week" :key="day" class="sub cell">{{ day }}</text><view v-for="blank in offset" :key="'blank' + blank" />
        <button v-for="d in dates" :key="d" class="plain cell date" :aria-pressed="selected === d" :aria-label="d + (!summary[d] ? '' : summary[d].complete ? ' 全部已服' : ' 有未完成的记录')" :class="{ selected: selected === d }" @tap="selected = d">{{ Number(d.slice(-2)) }}
          <view v-if="summary[d]" class="dot" :class="{ complete: summary[d].complete }" aria-hidden="true" /></button></view>
      <view class="hint">绿勾表示全部已服，黄点表示有未完成的记录。</view>
    </view>
    <view class="card between"><view><text class="label">本月服药记录</text><text class="hint">已服 {{ taken }} 次 / 已生成 {{ history.length }} 次</text></view><text class="title">{{ history.length ? Math.round(taken * 100 / history.length) + '%' : '—' }}</text></view>
    <view class="section-head"><text class="title">{{ selected }} 的记录</text></view><view v-if="error" class="notice" @tap="load">{{ error }} · 点此重试</view>
    <intake-timeline-card v-for="log in detail" :key="log._id" :log="log" /><view v-if="!detail.length" class="card empty">{{ loading ? '正在读取…' : '当日暂无打卡记录' }}</view>
    <view class="section-head"><text class="title">成员计划</text><button class="link" @tap="edit()">＋ 新建</button></view>
    <button v-for="p in plans" :key="p._id" class="card between plan" @tap="edit(p._id)"><view>{{ p.drug_name }}<text class="hint">{{ p.remind_times.join(' / ') || '按需服药' }}</text></view><text class="tag">{{ labels[p.status] }} ›</text></button>
  </view>
</template>
<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { useFamily } from '../../stores/family.js'
import { useUser } from '../../stores/user.js'
import { reminderCall } from '../../utils/cloud-client.js'
import { dateText } from '../../utils/format.js'
import IntakeTimelineCard from '../../components/intake-timeline-card/intake-timeline-card.vue'
const family = useFamily(), user = useUser(), today = dateText()
const month = ref(today.slice(0,7)), selected = ref(today), history = ref([]), plans = ref([]), error = ref(''), loading = ref(false)
const week = [...'日一二三四五六'], labels = { active: '进行中', paused: '已暂停', completed: '已结束' }
const first = computed(() => new Date(month.value + '-01T12:00:00Z'))
const offset = computed(() => first.value.getUTCDay())
const dates = computed(() => {
  const end = new Date(first.value)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return Array.from({ length: end.getUTCDate() }, (_,i) => month.value + '-' + String(i + 1).padStart(2,'0'))
})
const taken = computed(() => history.value.filter(l => l.status === 'taken').length)
const detail = computed(() => history.value.filter(l => l.scheduled_date === selected.value).sort((a,b) => a.scheduled_time.localeCompare(b.scheduled_time)))
const summary = computed(() => {
  const days = {}
  for (const l of history.value) {
    if (!days[l.scheduled_date]) days[l.scheduled_date] = { complete: true }
    if (l.status !== 'taken') days[l.scheduled_date].complete = false
  }
  return days
})
let revision = 0
async function load() {
  const version = ++revision
  loading.value = true
  history.value = []; plans.value = []; error.value = ''
  try {
    await family.init()
    if (!family.memberId) return
    const args = [family.familyId, family.memberId]
    if (month.value === today.slice(0,7)) await reminderCall('getTodaySchedule', ...args, today)
    const [logs, rows] = await Promise.all([reminderCall('getMonthHistory', ...args, month.value), reminderCall('listPlans', ...args)])
    if (version === revision) { history.value = logs; plans.value = rows }
  } catch (e) { if (version === revision) error.value = e.message || e.errMsg }
  finally { if (version === revision) loading.value = false }
}
function selectMonth(value) { month.value = value; selected.value = value === today.slice(0,7) ? today : value + '-01'; load() }
function shift(by) { const d = new Date(first.value); d.setUTCMonth(d.getUTCMonth() + by); selectMonth(d.toISOString().slice(0,7)) }
function edit(id) { uni.navigateTo({ url: '/pages-health/plan/edit' + (id ? '?id=' + encodeURIComponent(id) : '') }) }
onShow(load)
</script>
<style scoped>
.calendar { padding:22rpx 16rpx 28rpx; }
.month-bar { flex-wrap:nowrap; padding:0 8rpx; }
.turn { width:var(--tap); padding:0; font-size:var(--title); }
.grid { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); margin:22rpx 0; row-gap:4rpx; }
.cell { position:relative; text-align:center; min-width:0; padding:12rpx 0 18rpx; }
.date { min-height:44px; display:flex; align-items:center; justify-content:center; font-weight:600; }
.date.selected { background:var(--brand-deep); color:white; border-radius:18rpx; }
.dot { position:absolute; bottom:6rpx; left:50%; transform:translateX(-50%); width:14rpx; height:14rpx; border-radius:50%; background:#efab2a; }
.dot.complete { width:15rpx; height:8rpx; border-left:2px solid var(--brand); border-bottom:2px solid var(--brand); background:transparent; border-radius:0; transform:translate(-50%,-20%) rotate(-45deg); }
.selected .dot.complete { border-color:white; }
.calendar .hint { padding:0 14rpx; }
.plan { width:100%; text-align:left; font-size:var(--body); margin-bottom:12rpx; line-height:1.4; color:var(--ink); }
.plan .tag { flex:none; color:var(--accent); }
@media(max-width:370px) { .calendar { margin-left:-18rpx; margin-right:-18rpx; padding:22rpx 2rpx; } .month-bar { padding:0 18rpx; } }
</style>

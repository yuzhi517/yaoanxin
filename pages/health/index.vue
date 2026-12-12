<template>
  <view class="screen has-banner tab-page" :class="{ 'elder-mode':user.elder }">
    <page-header title="健康档案" :eyebrow="family.family?.name || '家人健康情况'" />
    <view v-if="error" class="notice" @tap="load">{{ error }} · 点此重试</view>

    <!-- 个人健康档案大卡 -->
    <view class="card profile">
      <view class="between profile-head">
        <view class="row">
          <view class="avatar-badge">{{ (family.current?.nickname || '我').slice(0, 1) }}</view>
          <view><view class="title">{{ family.current?.nickname || '请选择成员' }}</view><text class="sub">点选下方项目可修改</text></view>
        </view>
      </view>
      <button v-for="(label,key) in tagFields" :key="key" class="plain between field-line" @tap="edit(key)">
        <text class="field-name">{{ label }}</text>
        <view class="tag-pill" :class="[key, { blank: !family.current?.[key]?.length }]">
          {{ family.current?.[key]?.join('、') || '＋ 填写' }} ›
        </view>
      </button>
    </view>

    <!-- 4 个直观彩色功能大卡 -->
    <view class="tiles">
      <button v-for="entry in entries" :key="entry.title" class="plain tile" @tap="openPage(entry.url)">
        <view class="tile-circle"><image class="tile-img" :src="entry.icon" /></view>
        <view class="tile-text">
          <view class="tile-name">{{ entry.title }}</view>
          <text class="tile-desc">{{ entry.desc }}</text>
        </view>
      </button>
    </view>

    <!-- 血压血糖体温大卡片（定制双色矢量医学图标） -->
    <view class="section-head">
      <text class="title">最近测量</text>
      <button class="link" @tap="openPage('/pages-health/vitals/index')">记录与趋势 ›</button>
    </view>
    <view class="vitals-list">
      <button v-for="v in latest" :key="v.key" class="card plain vital-card" @tap="openPage('/pages-health/vitals/index?type='+v.key)">
        <view class="between">
          <view class="row">
            <view class="vital-icon-wrap" :class="v.tone"><image class="vital-icon" :src="v.icon" mode="aspectFit" /></view>
            <view>
              <view class="vital-label">{{ vitalTypes[v.key].label }}</view>
              <text class="sub">{{ v.row ? dateText(v.row.measured_at) : '还没记过，点此记一次' }}</text>
            </view>
          </view>
          <view v-if="v.row" class="vital-right">
            <view class="vital-val">{{ vitalText(v.row) }}</view>
            <view class="level-badge" :class="v.row.level">
              <image class="level-icon" :src="v.row.level === 'normal' ? '/static/icons/check-safe.svg' : '/static/icons/warn-tri.svg'" />
              <text>{{ v.row.level === 'normal' ? '正常' : levelNames[v.row.level] }}</text>
            </view>
          </view>
          <view v-else class="add-vital">＋ 记录</view>
        </view>
      </button>
    </view>

    <!-- 近期咨询记录 -->
    <view class="section-head"><text class="title">最近查过的记录</text></view>
    <view class="card">
      <view v-if="!history.length" class="hint">暂时没有查询记录</view>
      <button v-for="row in history" :key="row._id" class="plain history-row" @tap="openLog(row)">
        <view class="between">
          <text class="history-title">{{ row.result_json.food_name || '多药安全体检' }}</text>
          <text class="risk-pill" :class="row.risk_level">{{ riskNames[row.risk_level] }}</text>
        </view>
        <text class="sub">{{ dateText(row.create_date) }} · {{ row.result_json.headline }}</text>
      </button>
    </view>

    <view v-if="field" class="mask">
      <view class="card dialog" role="dialog" aria-modal="true" :aria-label="tagFields[field]">
        <view class="title">填写{{ tagFields[field] }}</view>
        <view class="hint">多项用顿号或逗号隔开，清空即可删除。</view>
        <textarea v-model="draft" :aria-label="tagFields[field]" class="control area-input" maxlength="350" />
        <view class="between dialog-btns">
          <button class="secondary cancel-btn" @tap="field=''">取消</button>
          <button class="btn save-btn" :disabled="busy" @tap="save">保存</button>
        </view>
      </view>
    </view>
    <custom-tabbar active="health" />
  </view>
</template>
<script setup>
import { computed,ref,watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import PageHeader from '../../components/custom-tabbar/page-header.vue'
import CustomTabbar from '../../components/custom-tabbar/custom-tabbar.vue'
import { useFamily } from '../../stores/family.js'
import { useUser } from '../../stores/user.js'
import { useHealth,tagFields,openPage } from '../../stores/health.js'
import { vitalTypes,vitalText,levelNames,riskNames } from '../../utils/ddi-local-rules.js'
import { dateText,hideNativeTabs,notify } from '../../utils/format.js'
const family=useFamily(), user=useUser(), health=useHealth()
const error=ref(''), field=ref(''), draft=ref(''), member=ref(null), busy=ref(false)
const entries=[
  { title:'查食物忌口', desc:'输入食物名', icon:'/static/art/fruit.svg', url:'/pages-ai/food-check/result' },
  { title:'查药冲突', desc:'防吃重吃错', icon:'/static/art/shield.svg', url:'/pages-ai/ddi-check/report' },
  { title:'病历档案', desc:'记录就诊信息', icon:'/static/art/paper.svg', url:'/pages-health/record/list' },
  { title:'就医报告', desc:'给医生看', icon:'/static/art/heart.svg', url:'/pages-health/report/summary' }
]
const history=computed(() => (health.current.history || []).slice(0,5))
const latest=computed(() => [
  ['blood_pressure','/static/icons/blood-pressure.svg','blue-tint'],
  ['blood_glucose','/static/icons/blood-glucose.svg','red-tint'],
  ['temperature','/static/icons/thermometer.svg','orange-tint']
].map(([key,icon,tone]) => ({key,icon,tone,row:(health.current.vitals || []).find(r=>r.vital_type===key)})))
function openLog(row) { openPage((row.scene==='food_check' ? entries[0].url : entries[1].url)+'?log='+encodeURIComponent(row._id)) }
function edit(key) {
  if (!family.current) return
  member.value={...family.current}; field.value=key; draft.value=(member.value[key] || []).join('、')
}
async function save() {
  if (busy.value) return
  busy.value=true
  try { await health.tags(field.value,[...new Set(draft.value.split(/[、，,\n]/).map(s=>s.trim()).filter(Boolean))],member.value); field.value='' }
  catch(e) { notify(e) } finally { busy.value=false }
}
async function load() {
  error.value=''
  try { await health.refresh('vitals','history') } catch(e) { error.value=e.message || e.errMsg }
}
watch(()=>family.memberId,mid=>{field.value=''; if (mid) load()})
onShow(()=>{hideNativeTabs(); load()})
</script>
<style scoped>
.profile { padding: 28rpx; }
.profile-head { margin-bottom: 18rpx; padding-bottom: 18rpx; border-bottom: 2rpx solid #EFF3F7; }
.avatar-badge { width: 84rpx; height: 84rpx; border-radius: 50%; background: linear-gradient(135deg, var(--brand), var(--brand-deep)); color: #fff; font-size: var(--title); font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.field-line { width: 100%; padding: 18rpx 0; border-bottom: 1px solid var(--line); }
.field-line:last-child { border: 0; padding-bottom: 4rpx; }
.field-name { font-size: var(--body); font-weight: 700; color: var(--ink); }
.tag-pill { max-width: 64%; padding: 8rpx 18rpx; border-radius: 30rpx; font-size: var(--small); font-weight: 700; background: var(--blue-bg); color: var(--blue-ink); }
.tag-pill.allergies { background: var(--danger-bg); color: var(--danger-ink); }
.tag-pill.special_status { background: var(--warn-bg); color: var(--warn-ink); }
.tag-pill.blank { background: var(--safe-bg); color: var(--accent); font-weight: 600; }

.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 16rpx; margin-top: 22rpx; }
.tile { display: flex; align-items: center; gap: 16rpx; padding: 24rpx 20rpx; background: #fff; border-radius: 26rpx; box-shadow: var(--shadow); text-align: left; }
.tile-circle { width: 76rpx; height: 76rpx; border-radius: 22rpx; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.tile-img { width:76rpx; height:76rpx; }
.tile-text { flex: 1; min-width: 0; }
.tile-name { font-size: var(--body); font-weight: 800; color: var(--ink); line-height: 1.2; }
.tile-desc { font-size: var(--tiny); color: var(--muted); display: block; margin-top: 4rpx; }

.vitals-list { display: flex; flex-direction: column; gap: 16rpx; }
.vital-card { width: 100%; text-align: left; padding: 24rpx 26rpx; background: #fff; border-radius: var(--radius); box-shadow: var(--shadow); }
.vital-icon-wrap { width: 76rpx; height: 76rpx; border-radius: 22rpx; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.blue-tint { background: var(--blue-bg); }
.red-tint { background: var(--danger-bg); }
.orange-tint { background: var(--warn-bg); }
.vital-icon { width: 44rpx; height: 44rpx; }
.vital-label { font-size: var(--body); font-weight: 800; color: var(--ink); }
.vital-right { text-align: right; display: flex; flex-direction: column; align-items: flex-end; }
.vital-val { font-size: var(--body); font-weight: 800; color: var(--ink); }
.level-badge { display: inline-flex; align-items: center; gap: 6rpx; margin-top: 6rpx; font-size: var(--tiny); font-weight: 700; padding: 4rpx 14rpx; border-radius: 20rpx; background: var(--safe-bg); color: var(--safe-ink); }
.level-badge.high, .level-badge.low { background: var(--danger-bg); color: var(--danger-ink); }
.level-badge.elevated { background: var(--warn-bg); color: var(--warn-ink); }
.level-icon { width: 24rpx; height: 24rpx; }
.add-vital { padding: 10rpx 22rpx; border-radius: 30rpx; background: var(--safe-bg); color: var(--safe-ink); font-size: var(--tiny); font-weight: 700; }

.history-row { display: block; width: 100%; text-align: left; padding: 18rpx 0; border-bottom: 1px solid var(--line); }
.history-row:last-child { border: 0; }
.history-title { font-size: var(--body); font-weight: 700; color: var(--ink); }
.risk-pill { font-size: var(--tiny); font-weight: 700; padding: 6rpx 14rpx; border-radius: 16rpx; background: var(--safe-bg); color: var(--safe-ink); }
.risk-pill.caution { background: var(--warn-bg); color: var(--warn-ink); }
.risk-pill.danger { background: var(--danger-bg); color: var(--danger-ink); }

.mask { position:fixed; inset:0; z-index:30; background:rgba(15, 30, 45, .5); display:flex; align-items:center; justify-content:center; }
.dialog { width:88%; }
.area-input { margin:20rpx 0; height:160rpx; padding: 16rpx; }
.dialog-btns { gap: 16rpx; }
.cancel-btn { flex: 1; }
.save-btn { flex: 2; }
.profile-head .row { gap:20rpx; }
.field-line { min-height:var(--tap); }
.tag-pill { box-sizing:border-box; overflow-wrap:anywhere; text-align:left; }
.tiles { gap:18rpx; }
.tile { gap:12rpx; }
.tile-desc { line-height:1.4; }
.vital-card .between { flex-wrap:wrap; }
.vital-card .row { gap:18rpx; }
.vital-label { color:var(--ink); }
.vital-val { font-size:var(--body); }
.elder-mode .tiles { grid-template-columns:1fr; }
.elder-mode .tile { gap:24rpx; padding:24rpx 30rpx; }
.elder-mode .tile-name { font-size:var(--body); }
.elder-mode .tile-desc { font-size:var(--small); }
.elder-mode .tag-pill { max-width:100%; }
@media(max-width:359px) { .tile { flex-direction:column; align-items:flex-start; } .elder-mode .tile { flex-direction:row; align-items:center; } }
</style>

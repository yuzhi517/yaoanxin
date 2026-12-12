<template>
  <view class="screen safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view v-if="error" class="card empty">{{ error }}<button class="secondary" @tap="refresh">重新读取</button><button class="link" @tap="backToBox">返回药箱</button></view>
    <template v-else-if="item">
      <view class="card drug-hero"><view class="pack"><image :src="imageSrc" mode="aspectFit" @error="broken = true" /></view>
        <view class="summary"><text class="sub">{{ item.category }} · {{ family.nameOf(item.owner_member_id) }}</text><view class="title name">{{ item.drug_name }}</view><text class="sub">通用名 {{ item.generic_name }}</text><view v-if="item.spec" class="hint">{{ item.spec }}</view></view></view>
      <view class="card stock">
        <view class="between"><view class="row"><image class="small-icon" src="/static/icons/clock.svg" /><text class="label-inline">包装有效期</text></view><risk-badge :tone="risk.tone" :label="risk.label" /></view>
        <view class="expiry">{{ dateText(item.expiry_date) }}</view>
        <view v-if="risk.tone === 'danger'" class="notice">已超过包装有效期，请单独存放并咨询药师如何处置。</view>
        <view class="divider" />
        <view class="between"><view><text class="sub">剩余库存</text><view class="quantity">{{ item.remaining_qty }} <text>{{ item.unit }}</text></view></view>
          <view class="stepper"><button class="plain step" aria-label="减少一单位库存" :disabled="busy || item.remaining_qty <= 0" @tap="adjust(-1)">−</button><button class="plain step" aria-label="增加一单位库存" :disabled="busy" @tap="adjust(1)">＋</button></view></view>
        <view class="wrap"><risk-badge v-if="isLow(item)" tone="warn" label="库存偏低" /><text class="tag">预警阈值 {{ item.low_stock_threshold }} {{ item.unit }}</text><text class="tag">{{ item.storage_location || '位置待补' }}</text></view>
      </view>
      <view class="section-head"><text class="title">药品说明</text></view>
      <view class="card"><view class="label-inline">有效成分</view><view v-if="item.active_ingredients?.length" class="wrap ingredients"><text v-for="tag in item.active_ingredients" :key="tag" class="tag">{{ tag }}</text></view><text v-else class="hint">待按包装补充</text>
        <view v-for="field in sections" :key="field.key" class="info"><view class="label-inline">{{ field.title }}</view><text class="hint">{{ field.value }}</text></view>
      </view>
      <view class="section-head"><text class="title">多药安全体检</text><button class="link" @tap="audit">进入体检 ›</button></view>
      <view class="card"><view v-for="(f,i) in item.ddiWarning" :key="i" class="notice">{{ f.category }} · {{ f.drugs.join('、') }}　{{ f.detail }} {{ f.suggestion }}</view><text v-if="!item.ddiWarning?.length" class="hint">当前成员用药与本品的规则初筛未发现已知冲突。</text></view>
      <view class="section-head"><text class="title">用药计划</text></view>
      <button class="card plan between" @tap="openPlan"><view class="row"><image src="/static/icons/rx.svg" class="icon" />新建服药计划</view><text>›</text></button>
      <view class="actions"><button class="secondary" :disabled="busy" @tap="edit">编辑药品</button><button class="danger-btn" :disabled="busy" @tap="remove">删除药品</button></view>
    </template>
    <view v-else class="card empty">正在读取药品详情…</view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { useFamily } from '../../stores/family.js'
import { useUser } from '../../stores/user.js'
import { drugCall } from '../../utils/cloud-client.js'
import { dateText, expiryInfo, isLow, notify } from '../../utils/format.js'
import RiskBadge from '../../components/risk-badge/risk-badge.vue'
const family = useFamily(), user = useUser()
const id = ref(''), item = ref(null), error = ref(''), busy = ref(false), broken = ref(false)
const risk = computed(() => item.value ? expiryInfo(item.value) : {})
const imageSrc = computed(() => (!broken.value && item.value?.cover_image) || (item.value?.category === '慢病药' ? '/static/bottle.svg' : '/static/medicine.svg'))
const sections = computed(() => [
  ['indications','适应症','请核对本盒药品说明书。'],['usage_dosage','用法用量','请按处方或本盒说明书核对。'],
  ['contraindications','禁忌','请查阅说明书的禁忌与注意事项。'],['food_warnings','饮食警示','暂无已核对的饮食警示，可咨询药师。']
].map(([key,title,fallback]) => {
  const raw = item.value?.[key]
  return { key, title, value: (Array.isArray(raw) ? raw.join('、') : raw) || fallback }
}))
function audit() {
  family.select(item.value.owner_member_id || family.memberId)
  uni.navigateTo({url:'/pages-ai/ddi-check/report?item='+encodeURIComponent(item.value._id)})
}
function backToBox() { uni.switchTab({ url: '/pages/medbox/index' }) }
async function refresh() {
  error.value = ''
  try {
    await family.init()
    item.value = await drugCall('getBoxItemDetail', id.value,family.memberId)
  } catch (e) { error.value = e.message || e.errMsg || '读取失败' }
}
onLoad(query => { id.value = query.id || '' })
onShow(refresh)
async function adjust(direction) {
  if (busy.value) return
  busy.value = true
  try {
    const delta = direction < 0 ? -Math.min(1, item.value.remaining_qty) : 1
    await drugCall('updateBoxItem', id.value, { quantity_delta: delta })
    await refresh()
  } catch (e) { notify(e) } finally { busy.value = false }
}
function edit() { uni.navigateTo({ url: '/pages/medbox/add-confirm?id=' + encodeURIComponent(id.value) }) }
function remove() {
  uni.showModal({ title: '删除这条库存？', content: '将从家庭药箱移除「' + item.value.drug_name + '」。', confirmText: '删除', confirmColor: '#ae3339', success: async r => {
    if (!r.confirm || busy.value) return
    busy.value = true
    try { await drugCall('deleteBoxItem', id.value); backToBox() } catch (e) { notify(e) } finally { busy.value = false }
  } })
}
function openPlan() {
  const memberId = item.value.owner_member_id || family.memberId
  family.select(memberId)
  uni.navigateTo({ url: '/pages-health/plan/edit?box_item_id=' + encodeURIComponent(id.value), fail: notify })
}
</script>

<style scoped>
.drug-hero { display: flex; align-items: center; gap: 24rpx; }
.pack { background: #e5f2ed; border-radius: 22rpx; width: 156rpx; height: 176rpx; flex-shrink: 0; }
.pack image { width: 100%; height: 100%; }
.summary { min-width: 0; }.name { margin: 10rpx 0; }
.stock { margin-top: 20rpx; }.label-inline { font-size: var(--body); font-weight: 650; }
.expiry { font-size: 42rpx; font-weight: 700; margin: 12rpx 0; }
.divider, .info { border-top: 1px solid var(--line); margin-top: 20rpx; padding-top: 20rpx; }
.quantity { font-size: 48rpx; font-weight: 680; }.quantity text { font-size: var(--small); }
.stepper, .actions { display: flex; gap: 14rpx; }
.step { width: var(--tap); height: var(--tap); border-radius: 16rpx; background: var(--safe-bg); color: var(--accent); font-size: 40rpx; }
.stock .wrap, .ingredients { margin-top: 18rpx; }.plan { background:white; width:100%; min-height:var(--tap); line-height:1.45; color: var(--accent); font-size: var(--body); text-align: left; }
.actions { margin-top: 32rpx; }.actions button { flex: 1; }
.stock .between { flex-wrap:wrap; }
.elder-mode .actions { flex-direction:column; }
.elder-mode .drug-hero { align-items:flex-start; }
.elder-mode .pack { width:110rpx; height:120rpx; }
</style>

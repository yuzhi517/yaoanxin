<template>
  <view class="drug card" tabindex="0" hover-class="pressed" role="button" :aria-label="'查看' + item.drug_name" @tap="openDetail(item._id)" @keydown.enter.prevent="openDetail(item._id)" @keydown.space.prevent="openDetail(item._id)">
    <view class="drug-row">
      <view class="thumb" :class="{ blue: bottle, warn: risk.tone === 'warn', danger: risk.tone === 'danger' }">
        <image class="drug-image" :src="picture" mode="aspectFit" @error="broken = true" />
      </view>
      <view class="content">
        <view class="name">{{ item.drug_name }}</view>
        <text class="sub">{{ subline }}</text>
        <view class="badge-row">
          <view class="risk-chip" :class="risk.tone">
            <image v-if="riskIcon" class="chip-icon" :src="riskIcon" />
            <text class="chip-text">{{ friendlyRisk }}</text>
          </view>
        </view>
      </view>
      <text class="arrow" aria-hidden="true">›</text>
    </view>
    <view class="quantity">
      <view class="stock" :class="{ scarce: low }">
        <text class="qty-label">{{ low && item.remaining_qty > 0 ? '仅剩' : '剩余' }}</text>
        <text class="count">{{ item.remaining_qty }} {{ item.unit }}</text>
      </view>
      <view class="loc"><image class="tag-icon" src="/static/icons/pin-loc.svg" /><text>{{ item.storage_location || '未填位置' }}</text></view>
      <view class="who"><image class="tag-icon" src="/static/icons/user-mini.svg" /><text>{{ family.nameOf(item.owner_member_id) }}</text></view>
    </view>
  </view>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useFamily } from '../../stores/family.js'
import { expiryInfo, isLow, openDetail } from '../../utils/format.js'
const props = defineProps({ item: { type: Object, required: true } })
const family = useFamily()
const broken = ref(false)
const risk = computed(() => props.item.remaining_qty <= 0 ? { tone:'neutral', label:'已吃完' } : expiryInfo(props.item))
const riskIcon = computed(() => ({
  safe: '/static/icons/check-safe.svg',
  warn: '/static/icons/warn-tri.svg',
  danger: '/static/icons/ban-danger.svg'
}[risk.value.tone] || ''))
const friendlyRisk = computed(() => risk.value.tone === 'danger' ? risk.value.label + '（别吃）' : risk.value.label)
const low = computed(() => isLow(props.item))
const bottle = computed(() => ['慢病药','保健品'].includes(props.item.category))
const picture = computed(() => (!broken.value && props.item.cover_image) || (bottle.value ? '/static/bottle.svg' : '/static/medicine.svg'))
const subline = computed(() => [props.item.drug_name === props.item.generic_name ? props.item.category : props.item.generic_name, props.item.spec].filter(Boolean).join(' · '))
</script>

<style scoped>
.drug { margin-bottom: 20rpx; padding: 30rpx; }
.pressed { background: #F7FCF9; }
.drug-row { display: flex; align-items: flex-start; gap: 22rpx; }
.thumb { width: 124rpx; height: 124rpx; border-radius: 24rpx; background: var(--safe-bg); flex-shrink: 0; padding: 12rpx; box-sizing: border-box; }
.blue { background: var(--blue-bg); }
.warn { background: var(--warn-bg); }
.danger { background: var(--danger-bg); }
.drug-image { width: 100%; height: 100%; }
.content { flex: 1; min-width: 0; }
.name { font-size: var(--title); font-weight: 800; color: var(--ink); overflow-wrap: anywhere; }
.badge-row { margin-top: 10rpx; }
.risk-chip { display: inline-flex; align-items: center; gap: 8rpx; padding: 6rpx 16rpx; border-radius: 14rpx; font-size: var(--small); font-weight: 700; background: var(--bg); color: var(--muted); }
.risk-chip.safe { background: var(--safe-bg); color: var(--safe-ink); }
.risk-chip.warn { background: var(--warn-bg); color: var(--warn-ink); }
.risk-chip.danger { background: var(--danger-bg); color: var(--danger-ink); }
.chip-icon { width: 28rpx; height: 28rpx; flex-shrink: 0; }
.chip-text { line-height: 1.25; }
.arrow { font-size: 44rpx; color: #A6B6C4; font-weight: 400; }
.quantity { display: flex; align-items: center; flex-wrap: wrap; gap: 12rpx 24rpx; border-top: 1px solid var(--line); margin-top: 24rpx; padding-top: 20rpx; font-size: var(--small); color: var(--muted); }
.stock, .loc, .who { display: inline-flex; align-items: center; gap: 7rpx; max-width: 100%; overflow-wrap: anywhere; }
.stock { margin-right: auto; color: var(--ink); }
.stock.scarce { color: var(--warn-ink); }
.tag-icon { width: 30rpx; height: 30rpx; flex-shrink: 0; }
.count { font-weight: 700; font-size: var(--body); }
.drug:focus-visible { outline: 3px solid var(--brand); }
.elder-mode .thumb { width:96rpx; height:96rpx; }
.elder-mode .drug-row { gap:14rpx; }
.elder-mode .arrow { display:none; }
.elder-mode .stock { width: 100%; }
</style>

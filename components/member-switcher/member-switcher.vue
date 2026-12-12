<template>
  <picker v-if="family.members.length" :range="family.members" range-key="nickname" :value="index" @change="change">
    <view class="member" role="button" :aria-label="'切换当前成员，' + family.current?.nickname">
      <view class="avatar"><image src="/static/icons/profile.svg" /></view>
      <text class="person">{{ family.current?.nickname }}</text><view class="caret" aria-hidden="true" />
    </view>
  </picker>
  <button v-else class="link" @tap="setupFamily">家庭设置 ›</button>
</template>

<script setup>
import { computed } from 'vue'
import { useFamily } from '../../stores/family.js'
const family = useFamily()
const index = computed(() => Math.max(0, family.members.findIndex(m => m._id === family.memberId)))
function change(e) { family.select(family.members[Number(e.detail.value)]._id) }
function setupFamily() { uni.switchTab({ url: '/pages/profile/index' }) }
</script>

<style scoped>
.member { box-sizing: border-box; min-height: max(44px,84rpx); display: flex; align-items: center; gap: 10rpx; font-weight: 650; font-size: var(--small); background:#fff; padding: 8rpx 24rpx 8rpx 12rpx; border-radius: 60rpx; box-shadow: 0 2rpx 10rpx #2157410d; }
.avatar { flex: none; background: #e2f5e9; width: 52rpx; height: 52rpx; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.avatar image { width: 34rpx; height: 34rpx; }
.person { min-width:0; overflow-wrap: anywhere; }
.caret { flex: none; width: 11rpx; height: 11rpx; border-right: 2px solid var(--accent); border-bottom: 2px solid var(--accent); transform: rotate(45deg); margin: 0 0 6rpx 4rpx; }
.elder-mode .member { min-height: var(--tap); }
@media(max-width:359px){.avatar { display: none; } .member { padding-left: 24rpx; }}
</style>

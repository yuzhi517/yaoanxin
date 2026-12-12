<template>
  <text class="badge" :class="tone">{{ label }}</text>
</template>

<script setup>
defineProps({ tone: { type: String, default: 'safe' }, label: { type: String, required: true } })
</script>

<style scoped>
.badge { display: inline-flex; padding: 5rpx 12rpx; border-radius: 10rpx; font-size: var(--tiny); font-weight: 600; line-height: 1.45; }
.safe { color: #067563; background: #e6f8f5; }
.warn { color: #885105; background: #fff8e6; }
.danger { color: #ae3339; background: #fff1f0; }
</style>

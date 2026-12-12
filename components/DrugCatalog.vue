<template>
  <view class="catalog">
    <view class="search">
      <input v-model="query" class="control" aria-label="按药名、批准文号或商品条码查询" :disabled="busy || loading" maxlength="64"
        placeholder="药名、批准文号或商品条码" confirm-type="search" @input="clear" @confirm="search" />
      <button class="secondary" :disabled="busy || loading" @tap="search">{{ loading ? '查询中' : '查药' }}</button>
    </view>
    <text v-if="message" class="hint" role="status">{{ message }}</text>
    <button v-for="item in items" :key="item.catalog_id" class="entry" :disabled="busy" @tap="choose(item)">
      <view>{{ item.generic_name }} {{ item.brand_name }} {{ item.spec }}</view>
      <view class="hint">{{ item.approval_no }} · {{ item.manufacturer }}</view>
      <view class="hint">{{ item.barcode ? '商品条码 ' + item.barcode : '2022 年目录 · 包装待核对' }}</view>
    </button>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { drugCall } from '../utils/cloud-client.js'

const props = defineProps({ busy: Boolean })
const emit = defineEmits(['choose'])
const query = ref(''), items = ref([]), message = ref(''), loading = ref(false)
function clear() {
  items.value = []
  message.value = ''
}
async function search() {
  if (loading.value || props.busy) return
  clear()
  const keyword = query.value.trim()
  if (keyword.length < 2) { message.value = '请输入至少两个字'; return }
  loading.value = true
  try {
    if (/^[0-9]{13}$/.test(keyword)) {
      const result = await drugCall('lookupByBarcode', keyword)
      if (result.drug) items.value = [result.drug]
    } else {
      const result = await drugCall('searchDrugCatalog', keyword)
      items.value = result.items
      if (result.more) message.value = '仅显示前 12 条，请输入批准文号缩小范围。'
    }
    if (!items.value.length) message.value = '目录未收录，请换用药名查询或手工填写。'
    else if (!message.value) message.value = '请对照药盒，点选匹配的条目。'
  } catch (e) {
    message.value = e.message || '暂时无法查询，请手工填写。'
  } finally { loading.value = false }
}
function choose(drug) {
  emit('choose', { drug, source: 'catalog', lowConfidenceFields: ['spec', 'active_ingredients', 'expiry_date'] })
  clear()
}
</script>

<style scoped>
.search { display: flex; align-items: center; gap: 12rpx; margin: 16rpx 0; }
.search .control { flex: 1; min-width: 0; }
.search .secondary { flex: none; width: auto; padding: 0 22rpx; }
.entry { text-align: left; width: 100%; padding: 20rpx; margin: 14rpx 0; background: var(--safe-bg); font-size: var(--body); line-height: 1.55; color: var(--ink); }
.entry::after { border: 0; }
.hint { display: block; color: var(--muted); font-size: 25rpx; overflow-wrap: anywhere; }
.elder-mode .search { flex-direction:column; align-items:stretch; }
.elder-mode .search .control { flex:auto; width:100%; }
@media(max-width:359px) { .search { flex-direction:column; align-items:stretch; } .search .control { flex:auto; width:100%; } }
</style>

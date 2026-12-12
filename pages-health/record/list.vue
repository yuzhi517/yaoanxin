<template>
  <view class="screen safe-bottom stack" :class="{'elder-mode':user.elder}">
    <view class="between"><view><text class="sub">{{ family.current?.nickname }} · 就诊资料</text><view class="title">病历归档库</view></view><button class="btn" @tap="edit()">＋ 新病历</button></view>
    <view class="wrap"><button v-for="(label,k) in filters" :key="k" class="plain chip" :aria-pressed="filter===k" :class="{selected:filter===k}" @tap="filter=k">{{ label }}</button></view>
    <view v-if="error" class="notice" @tap="load">{{ error }} · 点此重试</view>
    <view v-if="!rows.length && !error" class="card empty"><image class="empty-paper" src="/static/art/paper.svg" aria-hidden="true" /><view>{{ loading ? '正在读取病历…' : '当前分类暂无病历' }}</view></view>
    <button v-for="r in rows" :key="r._id" class="card entry" @tap="edit(r._id)">
      <view class="between"><text class="tag">{{ recordTypes[r.record_type] }}</text><text class="sub">{{ r.visit_date }}　›</text></view>
      <view class="title">{{ r.hospital_name || '就诊记录' }}</view><text class="sub">{{ r.department }}</text>
      <view>{{ r.diagnosis_tags.join('、') || r.ai_summary?.findings }}</view></button>
  </view>
</template>
<script setup>
import {computed,ref} from 'vue'
import {onShow} from '@dcloudio/uni-app'
import {useHealth,openPage} from '../../stores/health.js'
import {useFamily} from '../../stores/family.js'
import {useUser} from '../../stores/user.js'
import {recordTypes} from '../../utils/ddi-local-rules.js'
const family=useFamily(),user=useUser(),health=useHealth(),filter=ref('all'),error=ref(''),loading=ref(false)
const filters={all:'全部',...recordTypes}
const rows=computed(()=>(health.current.records || []).filter(r=>filter.value==='all' || r.record_type===filter.value))
function edit(id) { openPage('/pages-health/record/edit'+(id ? '?id='+encodeURIComponent(id) : '')) }
async function load() {
  loading.value=true;error.value=''
  try { await health.refresh('records') } catch(e) { error.value=e.message || e.errMsg } finally { loading.value=false }
}
onShow(load)
</script>
<style scoped>
.empty-paper { width:128rpx; height:128rpx; }
.chip { background:white; }.selected { color:white;background:var(--accent); }.entry { display:block;width:100%;margin:20rpx 0;text-align:left;font-size:var(--body);line-height:1.5; }.entry .title { margin-top:14rpx; }
</style>

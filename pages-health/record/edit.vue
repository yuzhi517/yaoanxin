<template>
  <view class="screen safe-bottom stack" :class="{'elder-mode':user.elder}">
    <view class="card"><text class="sub">{{ family.current?.nickname }} · {{ id ? '编辑归档' : '新病历' }}</text>
      <view class="title">核对就诊资料</view><text class="hint">{{ family.demo ? '本机识别填入示例，可手工改写。' : '启用识别后，照片会发送至配置的视觉服务。课程演示请使用虚构资料。' }}</text>
      <button class="secondary" :disabled="busy || !ready" @tap="parse(false)">拍照或选相册识别</button>
      <button v-if="family.demo" class="link" :disabled="busy || !ready" @tap="parse(true)">体验示例病历</button>
      <button v-if="form.images.length" class="link" @tap="preview">查看归档图片 · {{ form.images.length }} 张</button></view>
    <view class="card">
      <view class="field"><text class="label">病历分类</text><picker :range="labels" :value="types.indexOf(form.record_type)" @change="form.record_type=types[$event.detail.value]"><view class="control">{{ recordTypes[form.record_type] }}　⌄</view></picker></view>
      <view class="field"><text class="label">医院</text><input v-model="form.hospital_name" class="control" maxlength="100" /></view>
      <view class="field"><text class="label">科室</text><input v-model="form.department" class="control" maxlength="80" /></view>
      <view class="field"><text class="label">就诊日期</text><picker mode="date" :value="form.visit_date" @change="form.visit_date=$event.detail.value"><view class="control">{{ form.visit_date || '选择日期' }}</view></picker></view>
      <view class="field"><text class="label">诊断标签</text><input v-model="tags" class="control" placeholder="多项用顿号隔开" /></view>
      <view class="field"><text class="label">就诊结论</text><textarea v-model="form.ai_summary.findings" class="control area" maxlength="2000" /></view>
      <view class="field"><text class="label">病历中记载的医嘱</text><textarea v-model="form.ai_summary.advice" class="control area" maxlength="2000" /></view>
    </view>
    <view v-if="error" class="notice">{{ error }}</view>
    <button class="btn" :disabled="busy || !ready" @tap="save">已核对，保存病历</button>
    <button v-if="id" class="link remove" :disabled="busy || !ready" @tap="remove">删除病历</button>
  </view>
</template>
<script setup>
import {reactive,ref} from 'vue'
import {onLoad} from '@dcloudio/uni-app'
import {useFamily} from '../../stores/family.js'
import {useUser} from '../../stores/user.js'
import {currentScope,useHealth,choosePhotos,invoke} from '../../stores/health.js'
import {requestId} from '../../stores/plan.js'
import {aiHealthCall,parseRecordPhotos,archiveRecordPhotos,previewRecordImages} from '../../utils/cloud-client.js'
import {recordTypes} from '../../utils/ddi-local-rules.js'
import {dateText} from '../../utils/format.js'
const family=useFamily(),user=useUser(),health=useHealth(),types=Object.keys(recordTypes),labels=Object.values(recordTypes)
const busy=ref(false),ready=ref(false),error=ref(''),tags=ref(''),id=ref('')
const form=reactive({record_type:'outpatient',hospital_name:'',department:'',visit_date:dateText(),ai_summary:{findings:'',advice:''},images:[]})
const saveKey=requestId()
let scope=[], freshPhotos=false
async function preview() {
  try {await previewRecordImages(form.images)} catch(e) {error.value=e.message || e.errMsg}
}
function fill(row) {
  Object.assign(form,{record_type:row.record_type,hospital_name:row.hospital_name || '',department:row.department || '',visit_date:row.visit_date,images:[...(row.images || [])],ai_summary:{findings:'',advice:'',...row.ai_summary}})
  tags.value=(row.diagnosis_tags || []).join('、')
}
onLoad(async q=>{
  id.value=q.id || ''
  try {
    scope=await currentScope()
    if (id.value) {
      await health.refresh('records')
      const row=health.current.records.find(r=>r._id===id.value)
      if (!row) throw Error('当前成员无此病历')
      fill(row)
    }
    ready.value=true
  } catch(e) { error.value=e.message || e.errMsg }
})
async function perform(fn) {
  if (busy.value || !ready.value) return
  busy.value=true;error.value=''
  try {
    if (scope[0]!==family.familyId || scope[1]!==family.memberId) throw Error('成员已切换，请重新进入病历库')
    await fn()
  } catch(e) { if (!/cancel/i.test(e.errMsg || '')) error.value=e.message || e.errMsg } finally { busy.value=false }
}
function parse(sample) {
  return perform(async()=>{
    const paths=sample ? ['sample-record'] : await choosePhotos(5)
    const row=await parseRecordPhotos(paths,...scope)
    if (!family.demo && row.source==='mock') throw Error('服务返回示例，请按真实病历手工填写')
    fill(row)
    freshPhotos=true
  })
}
function save() {
  return perform(async()=>{
    if (freshPhotos) {form.images=await archiveRecordPhotos(form.images);freshPhotos=false}
    await aiHealthCall('saveMedicalRecord',...scope,{...form,request_id:saveKey,_id:id.value || undefined,diagnosis_tags:tags.value.split(/[、，,]/).map(s=>s.trim()).filter(Boolean)})
    uni.navigateBack()
  })
}
function remove() {
  return perform(async()=>{
    if (!(await invoke(uni.showModal,{title:'删除这份病历？',content:'删除后无法从归档库恢复。',confirmText:'删除'})).confirm) return
    await aiHealthCall('deleteMedicalRecord',...scope,id.value)
    uni.navigateBack()
  })
}
</script>
<style scoped>
.title,.secondary { margin-top:16rpx; }.area { height:150rpx;padding:12rpx; }.remove { color:var(--danger-ink); }
</style>

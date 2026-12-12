<template>
  <view class="screen safe-bottom stack" :class="{'elder-mode':user.elder}">
    <view v-if="error" class="notice" @tap="load">{{ error }} · 重新读取</view>
    <template v-if="report">
      <view class="card cover"><text class="overline">药安心　/　就诊资料</text><view class="title">就医用药汇总报告</view>
        <text>{{ report.from }} 至 {{ report.until }}</text><view class="patient">{{ report.patient.age_band }}　{{ report.patient.gender }}</view></view>
      <view v-for="s in sections" :key="s.title" class="card"><view class="title">{{ s.title }}</view>
        <view v-for="(line,i) in s.lines" :key="i" class="line">{{ line }}</view></view>
      <view class="notice">医疗免责声明 · {{ disclaimer }}</view>
      <button class="btn" :disabled="busy" @tap="exportImage">{{ busy ? '正在生成报告图片…' : '保存高清报告长图' }}</button>
      <button v-if="images.length" class="link" @tap="preview">预览报告图片</button>
    </template>
    <view v-else-if="!error" class="card empty">正在汇总当前成员的就诊资料…</view>
    <canvas canvas-id="visitPoster" id="visitPoster" class="poster" :style="{width:canvasWidth+'px',height:canvasHeight+'px'}" />
  </view>
</template>
<script setup>
import {computed,ref,nextTick,getCurrentInstance} from 'vue'
import {onShow} from '@dcloudio/uni-app'
import {useHealth,invoke} from '../../stores/health.js'
import {useUser} from '../../stores/user.js'
import {vitalTypes,vitalText,levelNames,disclaimer} from '../../utils/ddi-local-rules.js'
import {frequencyLabels} from '../../stores/plan.js'
import {dateText} from '../../utils/format.js'
const health=useHealth(),user=useUser(),vm=getCurrentInstance().proxy
const busy=ref(false),error=ref(''),images=ref([]),canvasWidth=360,canvasHeight=ref(400)
const report=computed(()=>health.current.report)
// ECS 返回分开的数量、单位和频次代码，本机及 uniCloud 使用已格式化的字段。
function drugLine(d) {
  const dose = d.dose || (d.single_dose_qty != null && d.single_dose_unit
    ? d.single_dose_qty + ' ' + d.single_dose_unit : '用量待核对')
  const code = d.frequency || d.frequency_code
  const ingredients = (d.active_ingredients || []).join('、') || '待核对'
  return [d.drug_name, dose, frequencyLabels[code] || code || '频次待核对'].join('　') + '\n成分　' + ingredients
}
const sections=computed(()=>{
  const r=report.value
  if (!r) return []
  const p=r.patient,a=r.adherence
  const records = r.records.filter(v => v.visit_date >= r.from && v.visit_date <= r.until)
  const vitals = r.abnormal_vitals.map(v => ({ ...v, date: v.date || (v.measured_at ? dateText(v.measured_at) : '') }))
    .filter(v => v.date >= r.from && v.date <= r.until)
  return [
    {title:'健康档案',lines:[['慢病史',p.chronic_diseases],['过敏史',p.allergies],['特殊状态',p.special_status]].map(([l,v])=>l+'　'+(v.join('、') || '未登记'))},
    {title:'当前在服药物',lines:r.active_drugs.length ? r.active_drugs.map(drugLine) : ['暂无生效中的服药计划']},
    {title:r.days+' 天服药依从率',lines:[!a.due || a.percent==null ? '本周期暂无服药安排' : a.percent+'%　已打卡 '+a.taken+' 次 / 统计安排 '+a.due+' 次','含按现行计划补计的 '+a.inferred+' 次应服安排。服药后漏打卡会影响统计。']},
    {title:'异常体征',lines:vitals.length ? vitals.map(v=>v.date+'　'+(vitalTypes[v.vital_type]?.label || '体征')+'　'+vitalText(v)+' · '+(levelNames[v.level] || '待核对')) : ['本周期未记录异常体征']},
    {title:'近期病历结论',lines:records.length ? records.map(v=>[v.visit_date+'　'+v.diagnosis_tags.join('、'),v.ai_summary?.findings,v.ai_summary?.advice].filter(Boolean).join('\n')) : ['本周期暂无病历']}
  ]
})
async function load() {
  error.value='';images.value=[]
  try {await health.refresh('report')} catch(e) {error.value=e.message || e.errMsg}
}
onShow(load)
function preview() { if (images.value.length) uni.previewImage({urls:images.value,current:images.value[0]}) }
function posterPages() {
  const pages=[[]]
  let y=24
  function add(text,size,color,gap=0) {
    // 按字符实际宽度换行，先计算总高，再绘图；超出常见移动纹理尺寸时分幅。
    const measure=uni.createCanvasContext('visitPoster',vm)
    measure.setFontSize(size)
    function line(s) {
      if (y+size+30>1950) { pages.push([]); y=24 }
      y+=size+6;pages[pages.length-1].push({s,y,size,color})
    }
    y+=gap
    for (const paragraph of String(text).split('\n')) {
      let part=''
      for (const char of paragraph) {
        const next=part+char
        const width=typeof measure.measureText==='function' ? measure.measureText(next).width : Array.from(next).length*size
        if (part && width>canvasWidth-48) {line(part);part=char} else part=next
      }
      if (part) line(part)
    }
  }
  add('药安心　/　就诊资料',13,'#067763');add('就医用药汇总报告',25,'#17374a',6)
  add(report.value.from+' 至 '+report.value.until,13,'#526b78')
  add(report.value.patient.age_band+'　'+report.value.patient.gender,15,'#17374a')
  for (const s of sections.value) {add(s.title,18,'#006a59',15);for (const text of s.lines) add(text,14,'#243e50',3)}
  add('医疗免责声明',15,'#82500c',20);add(disclaimer,13,'#684713')
  return pages
}
async function render(rows) {
  const h=rows[rows.length-1].y+26
  canvasHeight.value=h
  await nextTick()
  const ctx=uni.createCanvasContext('visitPoster',vm)
  ctx.setFillStyle('#ffffff');ctx.fillRect(0,0,canvasWidth,h)
  ctx.setFillStyle('#007967');ctx.fillRect(0,0,canvasWidth,6)
  for (const row of rows) {ctx.setFontSize(row.size);ctx.setFillStyle(row.color);ctx.fillText(row.s,24,row.y)}
  await new Promise(resolve=>ctx.draw(false,resolve))
  return (await new Promise((resolve,reject)=>uni.canvasToTempFilePath({canvasId:'visitPoster',width:canvasWidth,height:h,destWidth:canvasWidth*2,destHeight:h*2,fileType:'png',success:resolve,fail:reject},vm))).tempFilePath
}
async function exportImage() {
  if (busy.value || !report.value) return
  busy.value=true;error.value=''
  try {
    const paths=[]
    for (const page of posterPages()) paths.push(await render(page))
    images.value=paths
    // #ifdef H5
    preview()
    return
    // #endif
    // #ifndef H5
    for (const filePath of paths) await invoke(uni.saveImageToPhotosAlbum,{filePath})
    uni.showToast({title:'已保存至相册',icon:'success'})
    // #endif
  } catch(e) {
    if (/auth|deny|denied|permission|权限|授权/i.test(e.errMsg || e.message || '')) {
      const decision=await invoke(uni.showModal,{title:'需要相册写入权限',content:'可在设置中允许保存图片，也可预览后手动保存。',confirmText:'去设置',cancelText:'预览'})
      if (!decision.confirm) preview()
      else if (typeof uni.openAppAuthorizeSetting==='function') uni.openAppAuthorizeSetting({fail:preview})
      else if (typeof uni.openSetting==='function') uni.openSetting({fail:preview})
      else preview()
    } else error.value=e.message || e.errMsg || '图片生成失败，请重试'
  } finally {busy.value=false}
}
</script>
<style scoped>
.card.cover .title { color: #fff; }
.cover { color:white;background:linear-gradient(125deg,#075c53,#288573); }.overline { color:#d4efe4;font-size:var(--small); }.cover .title { font-size:42rpx;margin:16rpx 0; }.patient { margin-top:20rpx; }.line { padding-top:14rpx;margin-top:12rpx;border-top:1px solid var(--line);white-space:pre-wrap; }.poster { position:fixed;left:-10000px;top:0;pointer-events:none; }
</style>

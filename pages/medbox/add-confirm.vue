<template>
  <view class="screen safe-bottom" :class="{ 'elder-mode': user.elder }">
    <view class="intro between"><view><text class="sub">{{ editId ? '家庭药箱 · 编辑' : '家庭药箱 · 新药入库' }}</text><view class="heading">{{ editId ? '编辑药品' : '核对药盒信息' }}</view></view><image class="intro-art" src="/static/art/kit.svg" aria-hidden="true" /></view>
    <view v-if="failed" class="notice">{{ failed }}<button class="link" @tap="loadData">重新读取</button></view>
    <template v-else-if="ready">
      <view v-if="!family.familyId" class="card empty">先创建或加入一个家庭，即可保存药品。<button class="btn" @tap="openFamily">前往家庭设置</button></view>
      <template v-else>
        <view v-if="!editId" class="card source">
          <DrugCatalog v-if="caps?.catalogSearch" :busy="busy" @choose="applyDraft" />
          <text v-if="caps?.ocrConfigured && !caps.vlmConfigured" class="hint">拍照请对准通用名和批准文号，照片将发给药安心服务器，请勿包含个人信息。</text>
          <view v-if="family.demo">
            <text class="hint">本机演示只展示示例。识别真实药盒需要登录云服务器。</text>
            <button class="secondary" :disabled="busy" @tap="openFamily">去「我的」连接云服务器</button>
          </view>
          <view v-else class="source-options">
            <!-- #ifndef H5 -->
            <button class="secondary" :disabled="busy" @tap="scan"><image class="small-icon" src="/static/icons/scan.svg" />扫药码</button>
            <!-- #endif -->
            <button class="secondary" :disabled="busy" @tap="photo"><image class="small-icon" src="/static/icons/camera.svg" />拍药盒或选图片</button>
          </view>
          <view class="between"><text class="hint">也可直接手工填写</text><view v-if="family.demo" class="wrap"><button class="link" :disabled="busy" @tap="demoScan">模拟扫码</button><button class="link" :disabled="busy" @tap="demoPhoto">示例药盒</button></view></view>
          <text v-if="testCode" class="hint">示例条码 {{ testCode }}</text>
        </view>
        <view v-if="busy && !saving" class="notice">正在读取药品信息…</view>
        <view v-if="sourceNote" class="notice">{{ sourceNote }}</view>
        <view class="section-head"><text class="title">药品信息</text></view>
        <view class="card">
          <view v-for="field in identityFields" :key="field.key" class="field">
            <text class="label">{{ field.label }}{{ lowFields.includes(field.key) ? ' · 请核对' : '' }}</text>
            <input v-model="form[field.key]" class="control" :class="{ 'warn-field': lowFields.includes(field.key) }" :placeholder="field.placeholder" :aria-label="field.label" />
          </view>
          <view class="field"><text class="label">有效成分{{ lowFields.includes('active_ingredients') ? ' · 请核对' : '' }}</text><input v-model="ingredients" class="control" :class="{ 'warn-field': lowFields.includes('active_ingredients') }" placeholder="按说明书填写，多个成分用顿号隔开" />
            <view class="wrap tags"><text v-for="tag in ingredientList" :key="tag" class="tag">{{ tag }}</text></view>
          </view>
          <view class="field"><text class="label">分类</text><picker :range="categories" :value="categories.indexOf(form.category)" @change="form.category = categories[Number($event.detail.value)]"><view class="control between">{{ form.category }} <text>⌄</text></view></picker></view>
        </view>
        <view class="section-head"><text class="title">库存与存放</text></view>
        <view class="card">
          <view class="field"><text class="label">包装有效期 *{{ lowFields.includes('expiry_date') ? ' · 请核对' : '' }}</text><picker mode="date" start="1970-01-02" end="2100-12-31" :value="expiry || today" @change="expiry = $event.detail.value"><view class="control between" :class="{ 'warn-field': lowFields.includes('expiry_date') }">{{ expiry || '选择包装上标注的有效期' }} <text>⌄</text></view></picker></view>
          <view class="field-pair"><view class="field"><text class="label">剩余数量 *</text><input v-model="form.remaining_qty" class="control" type="digit" /></view>
            <view class="field"><text class="label">库存单位 *</text><picker :range="unitChoices" :value="Math.max(0,unitChoices.indexOf(form.unit))" @change="form.unit = unitChoices[Number($event.detail.value)]"><view class="control between">{{ form.unit || '请选择' }} <text>⌄</text></view></picker></view></view>
          <text class="hint">关联提醒后，打卡将按这个单位扣减库存。请与医嘱中的计量单位核对。</text>
          <view class="field"><text class="label">低库存阈值（{{ form.unit }}）</text><input v-model="form.low_stock_threshold" class="control" type="digit" /><text class="hint">剩余数量小于或等于此值时显示提醒。</text></view>
          <view class="field"><text class="label">存放位置</text><input v-model="form.storage_location" class="control" placeholder="例如客厅药箱" /></view>
          <view class="field"><text class="label">药品归属</text><picker :range="owners" range-key="nickname" :value="ownerIndex" @change="form.owner_member_id = owners[Number($event.detail.value)]._id"><view class="control between">{{ owners[ownerIndex].nickname }} <text>⌄</text></view></picker></view>
        </view>
        <checkbox-group v-if="lowFields.length" class="review" @change="reviewed = $event.detail.value.length > 0"><label><checkbox value="checked" :checked="reviewed" color="#007e6d" />我已对照实际包装核对高亮字段</label></checkbox-group>
        <view v-if="formError" class="notice">{{ formError }}</view>
        <button class="btn save" :disabled="busy" :loading="saving" @tap="save">{{ editId ? '保存修改' : '确认入库' }}</button>
      </template>
    </template>
    <view v-else class="card empty">正在准备核对表单…</view>
  </view>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useUser } from '../../stores/user.js'
import { useFamily } from '../../stores/family.js'
import { drugCall, recognizePhoto, serverCapabilities } from '../../utils/cloud-client.js'
import DrugCatalog from '../../components/DrugCatalog.vue'
import { demoCode } from '../../utils/mock-db.js'
import { barcodeMissMessage, dateText, dateValue, checkItem, categories, units, notify } from '../../utils/format.js'
const user = useUser(), family = useFamily()
const caps = ref(null)
const editId = ref(''), ready = ref(false), failed = ref(''), busy = ref(false), saving = ref(false)
const sourceNote = ref(''), testCode = ref(''), lowFields = ref([]), reviewed = ref(false), formError = ref('')
const ingredients = ref(''), expiry = ref(''), today = dateText()
const form = reactive({ generic_name: '', drug_name: '', spec: '', catalog_id: '', category: '常用药', owner_member_id: '', remaining_qty: '', low_stock_threshold: '1', unit: '', storage_location: '客厅药箱' })
const identityFields = [
  { key: 'generic_name', label: '通用名 *', placeholder: '填写包装上的药品通用名称' },
  { key: 'drug_name', label: '商品名', placeholder: '选填，留空时显示通用名' },
  { key: 'spec', label: '规格', placeholder: '例如每片规格、每盒数量' }
]
const ingredientList = computed(() => [...new Set(ingredients.value.split(/[、,，;；\n]/).map(s => s.trim()).filter(Boolean))])
const owners = computed(() => [{ _id: '', nickname: '全家共用' }, ...family.members])
const ownerIndex = computed(() => Math.max(0, owners.value.findIndex(m => m._id === form.owner_member_id)))
const unitChoices = computed(() => [...new Set([...units, form.unit].filter(Boolean))])
let initialMode = '', originalFields
const requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
function openFamily() { uni.switchTab({ url: '/pages/profile/index' }) }
async function loadData() {
  failed.value = ''
  try {
    await family.init()
    if (!editId.value) caps.value = await serverCapabilities().catch(() => null)
    if (editId.value) {
      const item = await drugCall('getBoxItemDetail', editId.value)
      for (const key of Object.keys(form)) if (item[key] !== undefined) form[key] = item[key]
      expiry.value = dateText(item.expiry_date)
      ingredients.value = (item.active_ingredients || []).join('、')
      originalFields = formFields()
    }
    ready.value = true
    if (family.familyId && !editId.value && !family.demo) {
      // #ifndef H5
      if (initialMode === 'scan') scan()
      // #endif
      if (initialMode === 'photo') photo()
    }
    initialMode = ''
  } catch (e) { failed.value = e.message || e.errMsg || '读取失败' }
}
onLoad(query => {
  editId.value = query.id || ''
  initialMode = query.mode || ''
  if (editId.value) uni.setNavigationBarTitle({ title: '编辑药品' })
  loadData()
})
async function perform(work) {
  if (busy.value) return
  busy.value = true
  try { await work() } catch (e) {
    if (!/cancel|取消/i.test(e.errMsg || e.message || '')) notify(e)
  } finally { busy.value = false }
}
function applyDraft(result) {
  testCode.value = result.source === 'mock' ? testCode.value : ''
  if (!family.demo && result.source === 'mock') throw Error('云端返回了演示数据，请改为手工录入')
  const drug = result.drug || {}
  form.catalog_id = drug.catalog_id || ''
  form.generic_name = drug.generic_name || ''
  form.drug_name = drug.brand_name || ''
  form.spec = drug.spec || ''
  ingredients.value = (drug.active_ingredients || []).join('、')
  expiry.value = drug.expiry_date ? dateText(drug.expiry_date) : ''
  lowFields.value = result.lowConfidenceFields || []
  reviewed.value = false
  sourceNote.value = result.source === 'mock' ? '模拟识别示例。请按手中药盒修改名称、成分、规格和有效期。'
    : [result.source === 'ocr' ? '药盒文字匹配' : '药品资料', drug.approval_no, drug.manufacturer,
      '请按包装核对药名、规格、成分、有效期和数量。'].filter(Boolean).join(' · ')
}
async function lookup(code) {
  const result = await drugCall('lookupByBarcode', code)
  if (result.needImageFallback) {
    form.catalog_id = form.generic_name = form.drug_name = form.spec = ''
    ingredients.value = expiry.value = ''
    lowFields.value = []
    reviewed.value = false
    sourceNote.value = barcodeMissMessage(code, family.demo)
    if (!family.demo) uni.showModal({ title: '扫码未匹配', content: sourceNote.value, confirmText: '拍药盒', cancelText: '手工填写', success: r => { if (r.confirm) photo() } })
    return
  }
  applyDraft(result)
}
function demoScan() { return perform(async () => { testCode.value = demoCode; await lookup(demoCode) }) }
function demoPhoto() {
  return perform(async () => {
    testCode.value = ''
    applyDraft(await recognizePhoto('/static/medicine.svg'))
  })
}
function scan() {
  return perform(async () => {
    sourceNote.value = ''
    const result = await new Promise((resolve, reject) => uni.scanCode({ success: resolve, fail: reject }))
    testCode.value = ''
    await lookup(result.result)
  })
}
function photo() {
  return perform(async () => {
    sourceNote.value = ''
    const result = await new Promise((resolve, reject) => uni.chooseImage({ count: 1, sizeType: ['compressed'], sourceType: ['camera','album'], success: resolve, fail: reject }))
    testCode.value = ''
    applyDraft(await recognizePhoto(result.tempFilePaths[0], family.familyId))
  })
}
function formFields() {
  const payload = { ...form, generic_name: form.generic_name.trim(), drug_name: form.drug_name.trim() || form.generic_name.trim(), active_ingredients: ingredientList.value, expiry_date: dateValue(expiry.value) }
  for (const key of ['remaining_qty','low_stock_threshold']) {
    payload[key] = String(form[key]).trim() === '' ? NaN : Number(form[key])
  }
  return payload
}
function changedFields(original, fields) {
  const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key])))
  if ('remaining_qty' in patch) patch.expected_remaining_qty = original.remaining_qty
  return patch
}
async function save() {
  if (busy.value) return
  formError.value = ''
  try {
    if (lowFields.value.length && !reviewed.value) throw Error('请核对高亮字段并勾选确认')
    const fields = formFields()
    checkItem(fields)
    const payload = editId.value ? changedFields(originalFields, fields) : { ...fields, family_id: family.familyId, member_id: family.memberId }
    if (!editId.value) payload.request_id = requestId
    busy.value = saving.value = true
    const item = editId.value ? await drugCall('updateBoxItem', editId.value, payload) : await drugCall('saveBoxItem', payload)
    if (item.ddiWarning?.length) await new Promise(resolve => uni.showModal({title:'已入库 · 用药风险提示',content:item.ddiWarning.map(f=>f.drugs.join('、')+'：'+f.detail).join('\n'),showCancel:false,complete:resolve}))
    uni.showToast({ title: editId.value ? '修改已保存' : '已加入药箱', icon: 'success' })
    if (editId.value && getCurrentPages().length > 1) uni.navigateBack()
    else uni.redirectTo({ url: '/pages/medbox/detail?id=' + encodeURIComponent(item._id) })
  } catch (e) { formError.value = e.message || e.errMsg || '保存失败，请重试' }
  finally { busy.value = saving.value = false }
}
</script>

<style scoped>
.intro { padding-bottom:22rpx; }
.intro .heading { margin-bottom:0; }
.intro-art { width:114rpx; height:114rpx; flex:none; }
.source .hint { margin-bottom:14rpx; }
.source .between { flex-wrap:wrap; }
.elder-mode .source-options { flex-direction:column; }
@media (max-width:359px){ .source-options { flex-direction:column; } }
.source-options { display: flex; gap: 16rpx; }
.source-options button { flex: 1; }
.source .between { margin-top: 12rpx; }
.notice, .save, .review { margin-top: 24rpx; }
.tags { margin-top: 10rpx; }
.review { font-size: var(--small); padding: 12rpx 0; }
</style>

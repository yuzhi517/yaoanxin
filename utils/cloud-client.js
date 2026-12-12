import { localCall, resetDemoData } from './mock-db.js'
import { uploadPhoto, uploadPhotoToServer } from './image-compress.js'

// 未配置服务地址时，直接使用本机示例。客户端环境变量会进入安装包，不能存放密钥。
export const SERVER_BASE_URL = (import.meta.env?.VITE_YAOANXIN_SERVER_URL || '').trim()
export const USE_HTTP_SERVER = true
// 配置 FastAPI 服务后优先使用它。仅在自建 uniCloud 环境时关闭本机演示。
export const LOCAL_MOCK = true

const DEMO_PREF_KEY = 'yaoanxin:use_local_demo'
const TOKEN_KEY = 'yaoanxin_server_token'
const EXP_KEY = 'yaoanxin_server_token_expired'
const UID_KEY = 'yaoanxin_server_uid'
const USER_KEY = 'yaoanxin_server_username'

const clients = {}
let backend
let connecting

function object(name) {
  if (!clients[name]) clients[name] = uniCloud.importObject(name, { customUI: true })
  return clients[name]
}
function useHttpServer() {
  if (!USE_HTTP_SERVER || !SERVER_BASE_URL) return false
  if (typeof uni === 'undefined' || typeof uni.request !== 'function') return false
  return uni.getStorageSync(DEMO_PREF_KEY) !== true
}
function serverToken() {
  return String(uni.getStorageSync(TOKEN_KEY) || '')
}
function serverUid() {
  return String(uni.getStorageSync(UID_KEY) || '')
}
function clearServerSession() {
  uni.setStorageSync(TOKEN_KEY, '')
  uni.setStorageSync(EXP_KEY, 0)
  uni.setStorageSync(UID_KEY, '')
  uni.setStorageSync(USER_KEY, '')
}
function httpRequest(path, data, withAuth = true) {
  const token = withAuth ? serverToken() : ''
  return new Promise((resolve, reject) => uni.request({
    url: SERVER_BASE_URL.replace(/\/$/, '') + path,
    method: 'POST',
    data,
    timeout: path === '/api/rpc/family-service/getServiceMode' ? 8000 : 30000,
    header: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    success: res => {
      const body = res.data || {}
      if (res.statusCode === 401) {
        if (withAuth) clearServerSession()
        return reject(Error(body.detail || body.message || '请先在“我的”登录或注册账号'))
      }
      if (res.statusCode >= 400 || body.ok === false) {
        return reject(Error(body.message || body.detail || '服务器请求失败（' + res.statusCode + '）'))
      }
      resolve(body)
    },
    fail: err => reject(Error('无法连接云服务器，请检查网络或切换本机演示：' + (err?.errMsg || '')))
  }))
}
async function selectBackend() {
  if (useHttpServer()) return 'server'
  if (LOCAL_MOCK) return 'local'
  if (typeof uniCloud === 'undefined' || !uniCloud.importObject) throw Error('云空间尚未配置')
  const result = await object('family-service').getServiceMode()
  if (typeof result?.mockMode !== 'boolean') throw Error('无法确认云空间运行模式')
  return result.mockMode ? 'local' : 'cloud'
}
async function selected() {
  if (backend) return backend
  if (!connecting) connecting = selectBackend().then(value => (backend = value)).finally(() => { connecting = null })
  return connecting
}
export function setLocalDemoMode(enabled) {
  uni.setStorageSync(DEMO_PREF_KEY, !!enabled)
  backend = null
  connecting = null
}
export function isLocalDemoPreferred() {
  return uni.getStorageSync(DEMO_PREF_KEY) === true
}
export function currentUsername() {
  return String(uni.getStorageSync(USER_KEY) || '')
}
export async function call(service, method, ...args) {
  const mode = await selected()
  if (mode === 'local') return localCall(service, method, ...args)
  if (args.some(arg => arg?.source === 'mock' || Array.isArray(arg) && arg.some(row => row?.source === 'mock'))) throw Error('演示结果无法提交到云端')
  let result
  if (mode === 'server') {
    const body = await httpRequest('/api/rpc/' + service + '/' + method, { args }, method !== 'getServiceMode')
    result = body.data
  } else {
    result = await object(service)[method](...args)
  }
  if (result?.source === 'mock') throw Error('云端返回了演示数据，请检查识别配置或手工录入')
  return result
}
export const familyCall = (method, ...args) => call('family-service', method, ...args)
export async function serverCapabilities() {
  return await selected() === 'server' ? familyCall('getServiceMode') : null
}
async function requireRecognition(scene) {
  const caps = await serverCapabilities()
  if (!caps || caps.vlmConfigured || (scene === 'drug' && caps.ocrConfigured)) return
  const fallback = { drug: '请按药名查询或手动填写', rx: '请手动建立计划', food: '请直接输入食物名', record: '请手工填写就诊资料' }
  throw Error('当前未启用此类照片识别，' + fallback[scene] + '。照片未上传。')
}
export async function runtimeMode() {
  const mode = await selected()
  return mode === 'server' ? 'cloud' : mode
}
export async function resetLocalDemo() {
  if (await selected() !== 'local') throw Error('仅本机演示支持重置')
  resetDemoData()
}
export const drugCall = (method, ...args) => call('drug-service', method, ...args)
export const aiHealthCall = (method, ...args) => call('ai-health-service', method, ...args)
export async function reminderCall(method, ...args) {
  const result = await call('reminder-service', method, ...args)
  if (['batchCreatePlans','upsertPlan','togglePlanStatus'].includes(method) && typeof uni.showModal === 'function') {
    const warnings = new Set((Array.isArray(result) ? result : [result]).flatMap(p => (p.ddiWarning || []).map(f => f.drugs.join('、')+'：'+f.detail)))
    if (warnings.size) await new Promise(resolve => uni.showModal({title:'计划已保存 · 用药风险提示',content:[...warnings].join('\n'),showCancel:false,complete:resolve}))
  }
  return result
}
async function uploadByMode(path, folder) {
  const mode = await selected()
  if (mode === 'server') return uploadPhotoToServer(path, folder, SERVER_BASE_URL, serverToken())
  return uploadPhoto(path, folder)
}
async function activeUid() {
  const mode = await selected()
  if (mode === 'server') return serverUid()
  return uniCloud.getCurrentUserInfo()?.uid || ''
}
export async function parsePhotos(paths, memberId) {
  if (await selected() === 'local') return aiHealthCall('parsePrescription', paths, memberId)
  await requireRecognition('rx')
  const uid = await activeUid()
  if (!uid) throw Error('请登录后上传医嘱')
  const files = await Promise.all(paths.map(path => uploadByMode(path, 'prescription/' + memberId + '/' + uid)))
  return aiHealthCall('parsePrescription', files, memberId)
}
export async function needsLogin() {
  const mode = await selected()
  if (mode === 'local') return false
  if (mode === 'server') return !(Number(uni.getStorageSync(EXP_KEY)) > Date.now() && serverToken())
  return !(uniCloud.getCurrentUserInfo()?.tokenExpired > Date.now())
}
export async function login(username, password) {
  if (!username.trim() || !password) throw Error('请填写账号和密码')
  const mode = await selected()
  if (mode === 'server') {
    const res = await httpRequest('/api/auth/login', { username: username.trim(), password }, false)
    uni.setStorageSync(TOKEN_KEY, res.token)
    uni.setStorageSync(EXP_KEY, res.tokenExpired)
    uni.setStorageSync(UID_KEY, res.uid)
    uni.setStorageSync(USER_KEY, res.username)
    return res
  }
  const result = await object('uni-id-co').login({ username: username.trim(), password })
  if (result.errCode || !result.newToken) throw Error(result.errMsg || '登录失败')
  uni.setStorageSync('uni_id_token', result.newToken.token)
  uni.setStorageSync('uni_id_token_expired', result.newToken.tokenExpired)
}
export async function register(username, password) {
  if (!username.trim() || !password) throw Error('请填写账号和密码')
  const mode = await selected()
  if (mode !== 'server') throw Error('当前模式不支持客户端直接注册')
  const res = await httpRequest('/api/auth/register', { username: username.trim(), password }, false)
  uni.setStorageSync(TOKEN_KEY, res.token)
  uni.setStorageSync(EXP_KEY, res.tokenExpired)
  uni.setStorageSync(UID_KEY, res.uid)
  uni.setStorageSync(USER_KEY, res.username)
  return res
}
export function logout() {
  clearServerSession()
  uni.setStorageSync('uni_id_token', '')
  uni.setStorageSync('uni_id_token_expired', 0)
}
export async function recognizePhoto(path, familyId) {
  if (await selected() === 'local') return drugCall('recognizeDrugImage', path)
  await requireRecognition('drug')
  const fid = familyId || (await familyCall('getFamilyBootstrap')).family?._id
  const uid = await activeUid()
  if (!fid || !uid) throw Error('请登录并选择家庭后上传药盒')
  return drugCall('recognizeDrugImage', await uploadByMode(path, ['drug-box',fid,uid].join('/')), fid)
}
export async function healthPhotos(paths, scene, familyId, memberId) {
  if (!['record','food'].includes(scene) || !Array.isArray(paths) || !paths.length || paths.length > (scene === 'food' ? 1 : 5)) throw Error('请选择有效图片')
  if (await selected() === 'local') return paths
  const uid = await activeUid()
  if (!uid) throw Error('请登录后上传图片')
  return Promise.all(paths.map(path => uploadByMode(path,[scene,familyId,memberId,uid].join('/'))))
}
export async function checkFoodPhoto(familyId,memberId,path,foodText) {
  if (path) await requireRecognition('food')
  const files = path ? await healthPhotos([path],'food',familyId,memberId) : []
  return aiHealthCall('checkFoodSafety',{familyId,memberId,fileId:files[0],foodText})
}
export async function parseRecordPhotos(paths,familyId,memberId) {
  await requireRecognition('record')
  const files = await healthPhotos(paths,'record',familyId,memberId)
  return aiHealthCall('parseMedicalRecord',files,familyId,memberId)
}
export async function archiveRecordPhotos(paths) {
  if (await selected() !== 'local') return paths
  return Promise.all(paths.map(async path => {
    // #ifdef H5
    if (typeof document !== 'undefined' && path.startsWith('blob:')) {
      const img = new Image()
      await new Promise((resolve,reject)=>{ img.onload=resolve;img.onerror=()=>reject(Error('图片读取失败'));img.src=path })
      const scale=Math.min(1,1000/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas')
      canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale)
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
      return canvas.toDataURL('image/jpeg',0.7)
    }
    // #endif
    if (typeof uni.saveFile === 'function' && !path.startsWith('data:')) {
      const result = await new Promise((resolve,reject)=>uni.saveFile({tempFilePath:path,success:resolve,fail:reject}))
      return result.savedFilePath
    }
    return path
  }))
}
export async function previewRecordImages(images) {
  if (!images.length) return
  let urls=images
  const mode = await selected()
  if (mode === 'cloud' || mode === 'server') {
    urls = await aiHealthCall('previewRecordImages', images)
  }
  if (!urls.length) throw Error('无法读取病历图片')
  uni.previewImage({urls,current:urls[0]})
}

const config = require('app-config')
const providers = {
  qwen: ['https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', 'qwen-vl-plus'],
  doubao: ['https://ark.cn-beijing.volces.com/api/v3/chat/completions', 'doubao-1-5-vision-pro'],
  glm: ['https://open.bigmodel.cn/api/paas/v4/chat/completions', 'glm-4v-plus']
}

function parseObject(content) {
  const raw = String(content || '').replace(/^\uFEFF/, '').replace(/^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$/gi, '').trim()
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}')
  if (start < 0 || end < start) throw Error('视觉服务未返回结构化结果，请重拍或手工录入')
  // 允许容器末尾的多余逗号，跳过字符串，保留医嘱原文中的标点。
  const json = raw.slice(start, end + 1).replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g, token => token[0] === '"' ? token : '')
  try { return JSON.parse(json) }
  catch { throw Error('视觉结果格式异常，请重拍或手工录入') }
}

async function signedUrls(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 5 || ids.some(id => typeof id !== 'string' || !id)) throw Error('请选择 1 至 5 张图片')
  const fileList = ids.filter(id => id.startsWith('cloud://'))
  if (ids.some(id => !id.startsWith('cloud://') && !/^https:\/\//i.test(id))) throw Error('图片地址无效')
  const result = fileList.length ? await uniCloud.getTempFileURL({ fileList }) : { fileList: [] }
  return ids.map(id => {
    if (!id.startsWith('cloud://')) return id
    const entry = result.fileList.find(row => row.fileID === id)
    if (!/^https:\/\//i.test(entry?.tempFileURL || '')) throw Error('图片无法读取，请重新上传')
    return entry.tempFileURL
  })
}

// 云对象对用户上传的图片限定目录；服务端内部也可直接传入可信 HTTPS 图片。
function checkUpload(id, folder) {
  let url
  try { url = new URL(id) } catch { throw Error('请选择已上传的图片') }
  const parts = url.pathname.slice(1).split('/')
  if (url.protocol !== 'cloud:' || parts.slice(0, -1).join('/') !== folder ||
      !/^[\w-]+\.(?:jpe?g|png|webp)$/i.test(parts[parts.length - 1])) throw Error('无权使用此图片，请重新选择')
}
async function callVisionJson({ systemPrompt, userPrompt, imageUrls, mockFactory, uploadFolder }) {
  if (config.MOCK_MODE || !config.vlmApiKey) return { data: mockFactory(), source: 'mock' }
  if (uploadFolder) imageUrls.forEach(id => checkUpload(id, uploadFolder))
  const preset = providers[config.vlmProvider]
  if (!Array.isArray(preset)) throw Error('视觉服务供应商配置有误')
  const urls = await signedUrls(imageUrls)
  const data = {
    model: config.vlmModel || preset[1], temperature: 0,
    messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: [
      { type: 'text', text: userPrompt }, ...urls.map(url => ({ type: 'image_url', image_url: { url } }))
    ] }]
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    let res
    try {
      res = await uniCloud.httpclient.request(preset[0], { method: 'POST', contentType: 'json', dataType: 'json',
        timeout: config.vlmTimeout, headers: { Authorization: 'Bearer ' + config.vlmApiKey }, data })
    } catch {
      if (!attempt) continue
      throw Error('视觉服务连接超时，请稍后重试')
    }
    if (!attempt && (res.status === 429 || res.status >= 500)) continue
    if (res.status !== 200) throw Error('视觉服务暂不可用，请核对服务配置或稍后重试')
    return { data: parseObject(res.data?.choices?.[0]?.message?.content), source: 'vlm' }
  }
}
module.exports = { callVisionJson }

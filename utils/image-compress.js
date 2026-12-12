async function compressedPath(path) {
  // #ifdef H5
  if (typeof document !== 'undefined') {
    const photo = new Image()
    await new Promise((resolve, reject) => {
      photo.onload = resolve
      photo.onerror = () => reject(Error('无法读取照片'))
      photo.src = path
    })
    const ratio = Math.min(1, 1280 / Math.max(photo.naturalWidth, photo.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(photo.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(photo.naturalHeight * ratio))
    canvas.getContext('2d').drawImage(photo, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8))
    if (!blob) throw Error('图片压缩失败，请重新选择')
    return URL.createObjectURL(blob)
  }
  // #endif
  if (typeof uni.compressImage === 'function') {
    const info = await new Promise((resolve, reject) => uni.getImageInfo({ src: path, success: resolve, fail: reject }))
    const edge = Math.max(info.width, info.height)
    const size = edge <= 1280 ? {} : info.width >= info.height ? { compressedWidth: 1280 } : { compressedHeight: 1280 }
    const image = await new Promise((resolve, reject) => uni.compressImage({ src: path, quality: 80, ...size, success: resolve, fail: reject }))
    return image.tempFilePath
  }
  return path
}
function validateFolder(folder) {
  const parts = folder.split('/')
  const depth = { 'drug-box': 3, record: 4, food: 4, prescription: 3 }[parts[0]]
  if (parts.length !== depth || !parts.every(part => /^[\w-]{1,128}$/.test(part))) throw Error('请选择有效的图片归属目录')
}
export async function uploadPhoto(path, folder) {
  validateFolder(folder)
  const filePath = await compressedPath(path)
  const ext = (filePath.match(/\.(png|jpe?g|webp)$/i) || ['', 'jpg'])[1]
  const cloudPath = folder + '/' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + ext
  try {
    const result = await uniCloud.uploadFile({ filePath, cloudPath, fileType: 'image' })
    if (!result.fileID) throw Error('图片上传失败，请重试')
    return result.fileID
  } finally {
    // #ifdef H5
    if (filePath !== path && filePath.startsWith('blob:')) URL.revokeObjectURL(filePath)
    // #endif
  }
}
export async function uploadPhotoToServer(path, folder, baseUrl, token) {
  validateFolder(folder)
  const filePath = await compressedPath(path)
  try {
    const res = await new Promise((resolve, reject) => uni.uploadFile({
      url: baseUrl.replace(/\/$/, '') + '/api/upload',
      filePath,
      name: 'file',
      formData: { folder },
      header: token ? { Authorization: 'Bearer ' + token } : {},
      success: resolve,
      fail: reject
    }))
    let data = res.data
    if (typeof data === 'string') {
      try { data = JSON.parse(data) } catch { data = {} }
    }
    if (res.statusCode !== 200 || !data?.fileID) throw Error(data?.detail || data?.message || '图片上传失败，请重试')
    return data.fileID
  } finally {
    // #ifdef H5
    if (filePath !== path && filePath.startsWith('blob:')) URL.revokeObjectURL(filePath)
    // #endif
  }
}

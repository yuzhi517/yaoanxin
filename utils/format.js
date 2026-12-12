export const categories = ['常用药', '处方药', '慢病药', '儿童药', '保健品', '外用药']
export const units = ['片', '粒', '袋', '瓶', '支', '盒', 'ml']
export const DAY = 86400000
export function barcodeMissMessage(code, demo) {
  if (demo) return '本机演示只查示例条码。可以点「先试一试」体验入库。'
  const value = String(code || '').trim()
  if (/^\d{20}$/.test(value)) return '扫到的是 20 位码。请改扫包装上的 13 位商品条码。'
  if (!/^\d{13}$/.test(value)) return '请对准包装上的 13 位商品条码重新扫码。'
  return '这次扫码没有查到匹配的药品。可以输入药名查询，或选择「拍药盒」识别文字。'
}
// 药盒日期按中国标准时间的日历日比较，当天仍在有效期内。
export function dateText(ts = Date.now()) {
  const d = new Date(Number(ts) + 8 * 3600000)
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : ''
}
export function dateValue(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return NaN
  const time = Date.parse(text + 'T00:00:00+08:00')
  return dateText(time) === text ? time : NaN
}
export function daysLeft(expiry, now = Date.now()) {
  return Math.round((dateValue(dateText(expiry)) - dateValue(dateText(now))) / DAY)
}
export function expiryInfo(item) {
  const days = daysLeft(item.expiry_date)
  if (days < 0) return { tone: 'danger', label: '已过期 ' + Math.abs(days) + ' 天' }
  if (days <= 30) return { tone: 'warn', label: days ? days + ' 天后到期' : '今日到期' }
  return { tone: 'safe', label: '有效期余 ' + days + ' 天' }
}
export function itemStatus(item) {
  const days = daysLeft(item.expiry_date)
  if (item.remaining_qty <= 0) return 'depleted'
  if (!Number.isFinite(days) || Number(item.expiry_date) <= 0) return 'normal'
  if (days < 0) return 'expired'
  return days <= 30 ? 'expiring_soon' : 'normal'
}
export function isLow(item) {
  return item.remaining_qty <= item.low_stock_threshold
}
export function matches(item, filter = {}) {
  const state = itemStatus(item)
  if (filter.memberId && item.owner_member_id && item.owner_member_id !== filter.memberId) return false
  if (filter.category && item.category !== filter.category) return false
  if (filter.risk === 'soon' && state !== 'expiring_soon') return false
  if (filter.risk === 'expired' && state !== 'expired') return false
  if (filter.risk === 'attention' && !['expired', 'expiring_soon'].includes(state)) return false
  if (filter.risk === 'low' && !isLow(item)) return false
  return [item.drug_name, item.generic_name, item.storage_location].join(' ').toLowerCase().includes((filter.search || '').trim().toLowerCase())
}
export function checkItem(item) {
  if (!String(item.generic_name || '').trim()) throw Error('请填写药品通用名')
  if (!Number.isFinite(item.expiry_date) || item.expiry_date <= 0) throw Error('请按药盒填写有效期')
  if (!categories.includes(item.category) || !item.unit) throw Error('请选择分类和计量单位')
  for (const key of ['remaining_qty', 'low_stock_threshold']) {
    if (!Number.isFinite(item[key]) || item[key] < 0) throw Error('数量和低库存阈值须为非负数字')
  }
}
export function notify(error) {
  uni.showToast({ title: String(error?.message || error?.errMsg || error || '操作失败，请重试'), icon: 'none', duration: 2500 })
}
export function featureInfo(title, content) {
  uni.showModal({ title, content, showCancel: false, confirmText: '知道了', confirmColor: '#007C69' })
}
export function openIntake(mode = '') {
  uni.navigateTo({ url: '/pages/medbox/add-confirm' + (mode ? '?mode=' + mode : '') })
}
export function openDetail(id) {
  uni.navigateTo({ url: '/pages/medbox/detail?id=' + encodeURIComponent(id) })
}
export function hideNativeTabs() {
  uni.hideTabBar({ animation: false, fail: () => {} })
}

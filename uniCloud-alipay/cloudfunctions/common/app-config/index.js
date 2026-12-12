// 仅在云端部署环境配置供应商参数。前端只读取 getServiceMode 的布尔值。
module.exports = {
  MOCK_MODE: process.env.MOCK_MODE !== 'false',
  vlmProvider: process.env.VLM_PROVIDER || 'qwen',
  vlmModel: process.env.VLM_MODEL || '',
  vlmTimeout: 12000,
  vlmApiKey: process.env.VLM_API_KEY || '',
  barcodeApiKey: process.env.BARCODE_API_KEY || '',
  // HTTPS 接口接收 GET 参数 code 和 Authorization: APPCODE，返回 data.generic_name 等百科字段。
  barcodeApiUrl: process.env.BARCODE_API_URL || ''
}

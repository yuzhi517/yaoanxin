export { normalizeIngredientName, evaluateDdiRules, screenFood, worse, disclaimer } from '../uniCloud-alipay/cloudfunctions/common/ddi-rules/index.js'
export { makeContext, activeMedication, warningFor, sanitizeContextForAI, normalizeRecord, normalizeVital, visitSummary, vitalTypes, recordTypes, redact } from '../uniCloud-alipay/cloudfunctions/common/health-context/index.js'

export const levelNames = { normal:'参考范围内', low:'偏低', elevated:'偏高', high:'高值' }
export const riskNames = { safe:'未发现已知风险', caution:'需要留意', danger:'高风险' }
export function vitalText(row) {
  const v = row.values
  if (row.vital_type === 'blood_pressure') return v.systolic + '/' + v.diastolic + ' mmHg'
  if (row.vital_type === 'blood_glucose') return v.glucose + ' mmol/L · ' + (v.timing === 'postmeal' ? '餐后两小时' : '空腹')
  if (row.vital_type === 'temperature') return v.temperature + ' ℃'
  if (row.vital_type === 'heart_rate') return v.pulse + ' 次/分'
  return v.weight + ' kg'
}

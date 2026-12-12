export const disclaimer = 'AI 建议仅供健康参考，不能替代执业医师或药师的专业诊断与处方意见。请勿自行停药或调整剂量。'
const consult = '请携带药品包装和处方向医生或药师核对，再决定如何使用。'
const rank = { safe: 0, caution: 1, danger: 2 }
export const worse = (a, b) => rank[b] > rank[a] ? b : a
const nsaid = /布洛芬|萘普生|双氯芬酸|吲哚美辛|塞来昔布/
const alcohol = /酒精|乙醇|啤酒|白酒|红酒|酒心|黄酒|药酒/
const fruit = /西柚|葡萄柚/
const penicillin = /阿莫西林|氨苄西林|哌拉西林|青霉素/
const seafood = /鱼|虾|蟹|贝/
const clinicalPairs = [
  ['aspirin-nsaid', /阿司匹林/, nsaid, '合用增加消化道出血风险，布洛芬还可能影响阿司匹林的抗血小板作用。'],
  ['dual-nsaid', nsaid, nsaid, '两种非甾体抗炎药叠加，可能增加消化道出血和肾损伤风险。'],
  ['warfarin-aspirin', /华法林/, /阿司匹林/, '抗凝药与抗血小板药合用会增加出血风险，需核对医生的联用安排。'],
  ['warfarin-nsaid', /华法林/, nsaid, '抗凝治疗期间合用此类止痛药可能增加出血风险。'],
  ['nitroimidazole-alcohol', /甲硝唑|替硝唑|头孢哌酮|头孢替坦|头孢美唑/, alcohol, '与乙醇同用可能出现面部潮红、呕吐、心悸等反应。'],
  ['nifedipine-grapefruit', /硝苯地平/, fruit, '西柚可抑制肠道 CYP3A4，使硝苯地平暴露升高，增加低血压风险。'],
  ['potassium', /普利|沙坦/, /螺内酯|依普利酮|阿米洛利|氨苯蝶啶/, '两药均可能升高血钾，需由医生核对肾功能与血钾监测安排。'],
  ['statin-macrolide', /辛伐他汀|洛伐他汀/, /克拉霉素/, '克拉霉素可升高该他汀的浓度，增加肌损伤风险。'],
  ['nitrate-pde5', /硝酸甘油|单硝酸异山梨酯|硝酸异山梨酯/, /西地那非|伐地那非|他达拉非/, '硝酸酯类与 PDE5 抑制剂禁忌合用，可引起严重低血压。'],
  ['methotrexate-trimethoprim', /甲氨蝶呤/, /甲氧苄啶|复方磺胺甲噁唑/, '联用可能引起严重骨髓抑制。']
]
const ingredients = d => (Array.isArray(d.active_ingredients) ? d.active_ingredients : []).filter(s => typeof s === 'string')
const nameOf = d => d.drug_name || d.generic_name || ingredients(d).join('、') || '待核对药品'
const aliases = new Map([
  ['扑热息痛','对乙酰氨基酚'], ['acetaminophen','对乙酰氨基酚'], ['paracetamol','对乙酰氨基酚'], ['tylenol','对乙酰氨基酚'], ['泰诺林','对乙酰氨基酚'],
  ['ibuprofen','布洛芬'], ['芬必得','布洛芬'], ['aspirin','阿司匹林'],
  ['nitroglycerin','硝酸甘油'], ['glyceryl trinitrate','硝酸甘油'], ['isosorbide mononitrate','单硝酸异山梨酯'], ['isosorbide dinitrate','硝酸异山梨酯'],
  ['sildenafil','西地那非'], ['万艾可','西地那非'], ['枸橼酸西地那非','西地那非'], ['vardenafil','伐地那非'], ['盐酸伐地那非','伐地那非'],
  ['tadalafil','他达拉非'], ['希爱力','他达拉非']
])
const knownIngredients = new Set([...aliases.values(),
  ...'萘普生 双氯芬酸 吲哚美辛 塞来昔布 华法林 阿莫西林 氨苄西林 哌拉西林 青霉素 头孢哌酮 头孢替坦 头孢美唑 甲硝唑 替硝唑 硝苯地平 卡托普利 依那普利 雷米普利 缬沙坦 氯沙坦 厄贝沙坦 螺内酯 依普利酮 阿米洛利 氨苯蝶啶 辛伐他汀 洛伐他汀 阿托伐他汀 克拉霉素 甲氨蝶呤 甲氧苄啶 复方磺胺甲噁唑 二甲双胍 胰岛素'.split(' ')])
const doseSuffix = /\s*[\[(]?\s*(?:规格\s*[:：]?\s*)?\d+(?:\.\d+)?\s*(?:mcg|[μu]g|mg|ml|iu|g|l|%|毫克|微克|毫升|克|片|粒|支)(?:\s*\/\s*(?:\d+(?:\.\d+)?\s*)?(?:ml|l|g|毫升|克|片|粒|支))?(?:\s*[×x*]\s*\d+\s*(?:片|粒|支|袋)(?:\s*\/\s*(?:盒|瓶|板))?)?\s*[\])]?\s*$/i
const formSuffix = /(?:[\[(]\s*)?(?:缓释片|控释片|肠溶片|分散片|咀嚼片|口崩片|舌下片|薄膜衣片|片剂?|缓释胶囊|胶囊剂?|注射液|口服液|颗粒剂?|喷雾剂|软膏|凝胶|\s+(?:tablets?|capsules?|injection))(?:\s*[\])])?$/i
export function normalizeIngredientName(raw) {
  if (typeof raw !== 'string') return ''
  let name = raw.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  let before
  do {
    before = name
    name = name.replace(doseSuffix, '').replace(formSuffix, '').trim()
  } while (before !== name)
  return aliases.get(name) || name
}
const ingredientParts = d => ingredients(d).flatMap(s => s.split(/[,，、;；+]/)).map(normalizeIngredientName).filter(Boolean)
const drugText = d => [d.generic_name, d.drug_name, normalizeIngredientName(d.generic_name), normalizeIngredientName(d.drug_name), ...ingredients(d), ...ingredientParts(d)].join(' ')
export function candidateFields(d) {
  if (d == null) return undefined
  if (typeof d !== 'object' || typeof (d.drug_name || d.generic_name) !== 'string' ||
      (d.active_ingredients != null && (!Array.isArray(d.active_ingredients) || d.active_ingredients.length > 50 || !d.active_ingredients.every(x => typeof x === 'string')))) throw Error('待核对药品格式无效')
  return {drug_name:String(d.drug_name || d.generic_name).trim().slice(0,100),generic_name:String(d.generic_name || '').trim().slice(0,100),
    active_ingredients:(d.active_ingredients || []).slice(0,50).map(s=>s.slice(0,100))}
}
export function evaluateDdiRules({ activeDrugs = [], candidateDrug, memberProfile = {} } = {}) {
  const drugs = activeDrugs.slice()
  const candidate = candidateFields(candidateDrug)
  if (candidate) drugs.push(candidate)
  const findings = [], components = new Map()
  const add = (code, category, detail, rows, risk_level = 'danger') => findings.push({
    code, category, risk_level, detail, drugs: rows.map(nameOf), suggestion: consult
  })
  for (const [i, drug] of drugs.entries()) {
    const parts = new Set(ingredientParts(drug))
    const missingIngredients = !parts.size
    const label = normalizeIngredientName(drug.generic_name || drug.drug_name)
    if (!parts.size && knownIngredients.has(label)) parts.add(label)
    const unknown = [...parts].filter(part => !knownIngredients.has(part))
    if (unknown.length) add('unknown-ingredients', '成分待核对', '未识别成分：' + unknown.join('、') + '。规则覆盖有限，请核对说明书或咨询药师。', [drug], 'caution')
    for (const part of parts) {
      if (!components.has(part)) components.set(part, [])
      components.get(part).push(drug)
    }
    const content = drugText(drug)
    for (const label of memberProfile.allergies || []) {
      const allergen = label.replace(/过敏(史)?/g, '').trim()
      if (allergen && (content.includes(allergen) || /青霉素/.test(allergen) && penicillin.test(content))) {
        add('allergy', '过敏禁忌', '与已登记的“' + label + '”过敏史相符。', [drug])
      }
    }
    if ((memberProfile.special_status || []).some(s => /孕期|妊娠|怀孕/.test(s)) && /布洛芬|辛伐他汀|洛伐他汀/.test(content)) {
      add('pregnancy', '特殊人群', '孕期使用该药需要专科评估，请尽快与开方医生核对孕周及用药。', [drug])
    }
    for (const prior of drugs.slice(0, i)) {
      const other = drugText(prior)
      for (const [code, a, b, detail] of clinicalPairs) {
        if (a.test(content) && b.test(other) || b.test(content) && a.test(other)) add(code, '配伍冲突', detail, [prior, drug])
      }
    }
    if (missingIngredients && !fruit.test(content) && !alcohol.test(content)) add('unknown-ingredients', '成分待核对', '缺少已登记的有效成分：' + nameOf(drug) + '。规则覆盖有限，请核对说明书或咨询药师。', [drug], 'caution')
  }
  for (const [part, rows] of components) {
    if (rows.length > 1) add('duplicate', '重复用药', '均含“' + part + '”，叠加使用存在超量风险。', rows)
  }
  const risk_level = findings.reduce((level, f) => worse(level, f.risk_level), 'safe')
  return { risk_level, findings, active_drugs: activeDrugs, ...(candidate ? {candidate_drug:candidate} : {}), headline: !drugs.length ? '暂无在服药品可供筛查' : findings.length ? '请核对以下用药风险' : '本次规则筛查未发现已知冲突', disclaimer }
}
export function screenFood(food, context) {
  const reasons = [], suggestions = new Set()
  let risk_level = 'safe'
  function add(level, source_type, source_name, detail, suggestion) {
    risk_level = worse(risk_level, level)
    reasons.push({ source_type, source_name, detail })
    suggestions.add(suggestion)
  }
  for (const drug of context.active_drugs) {
    const description = drugText(drug)
    if (fruit.test(food) && /硝苯地平|辛伐他汀|洛伐他汀/.test(description)) add('danger', 'drug', nameOf(drug), '西柚可能升高这款药的体内浓度，简单错开时间仍可能有影响。', '可选白水，向药师核对果汁配料。')
    if (alcohol.test(food) && /头孢|甲硝唑|替硝唑|阿莫西林/.test(description)) add('danger', 'drug', nameOf(drug),
      /头孢哌酮|头孢替坦|头孢美唑|甲硝唑|替硝唑/.test(description) ? '该药与酒精同用可能引起潮红、恶心或心悸。' : '治疗期间建议避免酒精，以免加重不适。具体相互作用取决于药品成分。', '选择无酒精饮品或点心。')
  }
  for (const disease of context.chronic_diseases) {
    if (/糖尿病/.test(disease) && /全糖|加糖|甜饮|含糖/.test(food)) add('caution', 'condition', disease, '添加糖可能使餐后血糖升高。', '选无糖饮料或白水。')
  }
  for (const label of context.allergies) {
    const allergen = label.replace(/过敏(史)?/g, '').trim()
    if (allergen && (food.includes(allergen) || allergen === '海鲜' && seafood.test(food))) add('danger', 'allergy', label, '食物可能含已登记的过敏原。', '避开该成分，核对包装和交叉接触标识。')
  }
  if (alcohol.test(food) && !reasons.length) add('caution','food','含酒精成分','酒精可能影响健康及用药判断。','选无酒精饮品。')
  if (!reasons.length) {
    if (/西兰花|青菜|蔬菜|白水|西柚|葡萄柚/.test(food)) add('safe', 'food', food, '按已登记资料和本次可识别成分，未命中已收录的风险规则。', '留意实际配料和已知过敏原。')
    else add('caution', 'food', food || '食物待确认', '现有资料不足以判断，请补充食物名称和配料。', '核对配料后重新查询。')
  }
  return { risk_level, food_name: food || '食物待确认', headline: {safe:'本次未发现已知忌口', caution:'请留意配料与健康状况', danger:'本次不建议食用'}[risk_level], reasons, suggestions: [...suggestions], disclaimer }
}

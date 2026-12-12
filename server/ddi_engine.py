import math
import re
import time
import unicodedata
from datetime import datetime, timezone, timedelta

DISCLAIMER = "AI 建议仅供健康参考，不能替代执业医师或药师的专业诊断与处方意见。请勿自行停药或调整剂量。"
CONSULT_TIP = "请携带药品包装和处方向医生或药师核对，再决定如何使用。"
CST = timezone(timedelta(hours=8))
DAY_MS = 86_400_000

RANK = {"safe": 0, "caution": 1, "danger": 2}
NSAID_RE = re.compile(r"布洛芬|萘普生|双氯芬酸|吲哚美辛|塞来昔布")
ALCOHOL_RE = re.compile(r"酒精|乙醇|啤酒|白酒|红酒|酒心|黄酒|药酒")
FRUIT_RE = re.compile(r"西柚|葡萄柚")
PENICILLIN_RE = re.compile(r"阿莫西林|氨苄西林|哌拉西林|青霉素")
SEAFOOD_RE = re.compile(r"鱼|虾|蟹|贝")

CLINICAL_PAIRS = [
    ("aspirin-nsaid", re.compile(r"阿司匹林"), NSAID_RE, "合用增加消化道出血风险，布洛芬还可能影响阿司匹林的抗血小板作用。"),
    ("dual-nsaid", NSAID_RE, NSAID_RE, "两种非甾体抗炎药叠加，可能增加消化道出血和肾损伤风险。"),
    ("warfarin-aspirin", re.compile(r"华法林"), re.compile(r"阿司匹林"), "抗凝药与抗血小板药合用会增加出血风险，需核对医生的联用安排。"),
    ("warfarin-nsaid", re.compile(r"华法林"), NSAID_RE, "抗凝治疗期间合用此类止痛药可能增加出血风险。"),
    ("nitroimidazole-alcohol", re.compile(r"甲硝唑|替硝唑|头孢哌酮|头孢替坦|头孢美唑|头孢克肟"), ALCOHOL_RE, "与乙醇同用可能出现面部潮红、呕吐、心悸等双硫仑样反应。"),
    ("nifedipine-grapefruit", re.compile(r"硝苯地平"), FRUIT_RE, "西柚可抑制肠道 CYP3A4，使硝苯地平暴露升高，增加低血压风险。"),
    ("potassium", re.compile(r"普利|沙坦"), re.compile(r"螺内酯|依普利酮|阿米洛利|氨苯蝶啶"), "两药均可能升高血钾，需由医生核对肾功能与血钾监测安排。"),
    ("statin-macrolide", re.compile(r"辛伐他汀|洛伐他汀"), re.compile(r"克拉霉素"), "克拉霉素可升高该他汀的浓度，增加肌损伤风险。"),
    ("nitrate-pde5", re.compile(r"硝酸甘油|单硝酸异山梨酯|硝酸异山梨酯"), re.compile(r"西地那非|伐地那非|他达拉非"), "硝酸酯类与 PDE5 抑制剂禁忌合用，可引起严重低血压。"),
    ("methotrexate-trimethoprim", re.compile(r"甲氨蝶呤"), re.compile(r"甲氧苄啶|复方磺胺甲噁唑"), "联用可能引起严重骨髓抑制。"),
]

ALIASES = {
    "扑热息痛": "对乙酰氨基酚",
    "acetaminophen": "对乙酰氨基酚",
    "paracetamol": "对乙酰氨基酚",
    "tylenol": "对乙酰氨基酚",
    "泰诺林": "对乙酰氨基酚",
    "ibuprofen": "布洛芬",
    "芬必得": "布洛芬",
    "aspirin": "阿司匹林",
    "nitroglycerin": "硝酸甘油",
    "glyceryl trinitrate": "硝酸甘油",
    "isosorbide mononitrate": "单硝酸异山梨酯",
    "isosorbide dinitrate": "硝酸异山梨酯",
    "sildenafil": "西地那非",
    "万艾可": "西地那非",
    "枸橼酸西地那非": "西地那非",
    "vardenafil": "伐地那非",
    "盐酸伐地那非": "伐地那非",
    "tadalafil": "他达拉非",
    "希爱力": "他达拉非",
}

KNOWN_INGREDIENTS = set(ALIASES.values()) | set(
    "萘普生 双氯芬酸 吲哚美辛 塞来昔布 华法林 阿莫西林 氨苄西林 哌拉西林 青霉素 头孢哌酮 头孢替坦 头孢美唑 头孢克肟 "
    "甲硝唑 替硝唑 硝苯地平 氨氯地平 卡托普利 依那普利 雷米普利 缬沙坦 氯沙坦 厄贝沙坦 螺内酯 依普利酮 阿米洛利 氨苯蝶啶 "
    "辛伐他汀 洛伐他汀 阿托伐他汀 克拉霉素 甲氨蝶呤 甲氧苄啶 复方磺胺甲噁唑 二甲双胍 胰岛素 奥美拉唑 氯雷他定 蒙脱石 维生素c".split()
)

DOSE_SUFFIX = re.compile(
    r"\s*[\[(]?\s*(?:规格\s*[:：]?\s*)?\d+(?:\.\d+)?\s*(?:mcg|[μu]g|mg|ml|iu|g|l|%|毫克|微克|毫升|克|片|粒|支)"
    r"(?:\s*/\s*(?:\d+(?:\.\d+)?\s*)?(?:ml|l|g|毫升|克|片|粒|支))?"
    r"(?:\s*[×x*]\s*\d+\s*(?:片|粒|支|袋)(?:\s*/\s*(?:盒|瓶|板))?)?\s*[\])]?\s*$",
    re.IGNORECASE,
)
FORM_SUFFIX = re.compile(
    r"(?:[\[(]\s*)?(?:缓释片|控释片|肠溶片|分散片|咀嚼片|口崩片|舌下片|薄膜衣片|片剂?|缓释胶囊|胶囊剂?|注射液|口服液|颗粒剂?|喷雾剂|软膏|凝胶|\s+(?:tablets?|capsules?|injection))(?:\s*[\])])?$",
    re.IGNORECASE,
)


def worse(a: str, b: str) -> str:
    return b if RANK.get(b, 0) > RANK.get(a, 0) else a


def date_text(ts_ms: int | None = None) -> str:
    if ts_ms is None:
        ts_ms = int(time.time() * 1000)
    return datetime.fromtimestamp(ts_ms / 1000.0, CST).strftime("%Y-%m-%d")


def normalize_ingredient_name(raw: str) -> str:
    if not isinstance(raw, str):
        return ""
    name = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", raw).strip().lower())
    while True:
        before = name
        name = DOSE_SUFFIX.sub("", name)
        name = FORM_SUFFIX.sub("", name).strip()
        if name == before:
            break
    return ALIASES.get(name, name)


def _ingredients(d: dict) -> list[str]:
    vals = d.get("active_ingredients")
    return [s for s in vals if isinstance(s, str)] if isinstance(vals, list) else []


def _ingredient_parts(d: dict) -> list[str]:
    parts = []
    for raw in _ingredients(d):
        for seg in re.split(r"[,，、;；+]", raw):
            norm = normalize_ingredient_name(seg)
            if norm:
                parts.append(norm)
    return parts


def _name_of(d: dict) -> str:
    return d.get("drug_name") or d.get("generic_name") or "、".join(_ingredients(d)) or "待核对药品"


def _drug_text(d: dict) -> str:
    g = d.get("generic_name") or ""
    b = d.get("drug_name") or ""
    return " ".join([g, b, normalize_ingredient_name(g), normalize_ingredient_name(b), *_ingredients(d), *_ingredient_parts(d)])


def redact_pii(text: str, extra_names: list[str] | None = None) -> str:
    if not isinstance(text, str):
        return ""
    out = text
    out = re.sub(r"(?<!\d)1[3-9]\d{9}(?!\d)", "[电话已脱敏]", out)
    out = re.sub(r"(?<!\d)\d{17}[\dXx](?!\d)", "[证件号已脱敏]", out)
    out = re.sub(r"(?:住院号|病历号|门诊号|ID)\s*[:：#]?\s*[A-Za-z0-9-]{3,24}", "[号已脱敏]", out, flags=re.IGNORECASE)
    out = re.sub(r"(?:家庭住址|住址|地址)\s*[:：]?\s*[^\s，。,;；]{2,40}", "[地址已脱敏]", out)
    out = re.sub(r"(?:姓名|患者)\s*[:：]\s*[\u4e00-\u9fa5A-Za-z·]{1,12}", "[姓名已脱敏]", out)
    for name in (extra_names or []):
        if isinstance(name, str) and len(name.strip()) >= 2:
            out = out.replace(name.strip(), "[成员]")
    return out.strip()


def age_band_from_birth(birth_date: str) -> str:
    if not birth_date or not re.match(r"^\d{4}-\d{2}-\d{2}$", birth_date):
        return "未登记"
    try:
        year = int(birth_date[:4])
        age = datetime.now(CST).year - year
        if age < 0 or age > 120:
            return "未登记"
        low = (age // 10) * 10
        return f"{low}-{low + 9}岁"
    except Exception:
        return "未登记"


def evaluate_ddi_rules(active_drugs: list[dict], candidate_drug: dict | None = None, member_profile: dict | None = None) -> dict:
    member_profile = member_profile or {}
    drugs = list(active_drugs)
    candidate = None
    if candidate_drug is not None:
        if not isinstance(candidate_drug, dict) or not isinstance(candidate_drug.get("drug_name") or candidate_drug.get("generic_name"), str):
            raise ValueError("待核对药品格式无效")
        candidate = {
            "drug_name": str(candidate_drug.get("drug_name") or candidate_drug.get("generic_name")).strip()[:100],
            "generic_name": str(candidate_drug.get("generic_name") or "").strip()[:100],
            "active_ingredients": [str(x)[:100] for x in (candidate_drug.get("active_ingredients") or [])[:50] if isinstance(x, str)],
        }
        drugs.append(candidate)

    findings = []
    components: dict[str, list[dict]] = {}

    def add(code: str, category: str, detail: str, rows: list[dict], risk_level: str = "danger"):
        findings.append({
            "code": code,
            "category": category,
            "risk_level": risk_level,
            "detail": detail,
            "drugs": [_name_of(r) for r in rows],
            "suggestion": CONSULT_TIP,
        })

    for i, drug in enumerate(drugs):
        parts = set(_ingredient_parts(drug))
        missing = not parts
        label = normalize_ingredient_name(drug.get("generic_name") or drug.get("drug_name") or "")
        if not parts and label in KNOWN_INGREDIENTS:
            parts.add(label)
        unknown = [p for p in parts if p not in KNOWN_INGREDIENTS]
        if unknown:
            add("unknown-ingredients", "成分待核对", f"未识别成分：{'、'.join(unknown)}。规则覆盖有限，请核对说明书或咨询药师。", [drug], "caution")
        for part in parts:
            components.setdefault(part, []).append(drug)
        content = _drug_text(drug)

        for allergy in member_profile.get("allergies") or []:
            allergen = re.sub(r"过敏(史)?", "", str(allergy)).strip()
            if allergen and (allergen in content or ("青霉素" in allergen and PENICILLIN_RE.search(content))):
                add("allergy", "过敏禁忌", f"与已登记的“{allergy}”过敏史相符。", [drug])

        if any(re.search(r"孕期|妊娠|怀孕", str(s)) for s in (member_profile.get("special_status") or [])) and re.search(r"布洛芬|辛伐他汀|洛伐他汀|阿托伐他汀", content):
            add("pregnancy", "特殊人群", "孕期使用该药需要专科评估，请尽快与开方医生核对孕周及用药。", [drug])

        for prior in drugs[:i]:
            other = _drug_text(prior)
            for code, pat_a, pat_b, detail in CLINICAL_PAIRS:
                if (pat_a.search(content) and pat_b.search(other)) or (pat_b.search(content) and pat_a.search(other)):
                    add(code, "配伍冲突", detail, [prior, drug])

        if missing and not FRUIT_RE.search(content) and not ALCOHOL_RE.search(content):
            add("unknown-ingredients", "成分待核对", f"缺少已登记的有效成分：{_name_of(drug)}。规则覆盖有限，请核对说明书或咨询药师。", [drug], "caution")

    for part, rows in components.items():
        if len(rows) > 1:
            add("duplicate", "重复用药", f"均含“{part}”，叠加使用存在超量风险。", rows)

    risk_level = "safe"
    for f in findings:
        risk_level = worse(risk_level, f["risk_level"])

    headline = "暂无在服药品可供筛查" if not drugs else ("请核对以下用药风险" if findings else "本次规则筛查未发现已知冲突")
    out = {
        "risk_level": risk_level,
        "findings": findings,
        "active_drugs": active_drugs,
        "headline": headline,
        "disclaimer": DISCLAIMER,
    }
    if candidate is not None:
        out["candidate_drug"] = candidate
    return out


def screen_food(food: str, context: dict) -> dict:
    reasons = []
    suggestions = []
    risk_level = "safe"

    def add(level: str, source_type: str, source_name: str, detail: str, suggestion: str):
        nonlocal risk_level
        risk_level = worse(risk_level, level)
        reasons.append({"source_type": source_type, "source_name": source_name, "detail": detail})
        if suggestion not in suggestions:
            suggestions.append(suggestion)

    for drug in context.get("active_drugs") or []:
        desc = _drug_text(drug)
        if FRUIT_RE.search(food) and re.search(r"硝苯地平|辛伐他汀|洛伐他汀|阿托伐他汀", desc):
            add("danger", "drug", _name_of(drug), "西柚可能升高这款药的体内浓度，简单错开时间仍可能有影响。", "可选白水，向药师核对果汁配料。")
        if ALCOHOL_RE.search(food) and re.search(r"头孢|甲硝唑|替硝唑|阿莫西林|布洛芬|对乙酰氨基酚", desc):
            detail = "该药与酒精同用可能引起潮红、恶心或心悸等双硫仑样反应。" if re.search(r"头孢|甲硝唑|替硝唑", desc) else "服药期间建议避免酒精，以免加重肝胃负担或不良反应。"
            add("danger", "drug", _name_of(drug), detail, "选择无酒精饮品或点心。")

    for disease in context.get("chronic_diseases") or []:
        if "糖尿病" in str(disease) and re.search(r"全糖|加糖|甜饮|含糖|奶茶|可乐|蛋糕", food):
            add("caution", "condition", str(disease), "添加糖可能使餐后血糖明显升高。", "选无糖饮品或白水。")
        if "高血压" in str(disease) and re.search(r"腌菜|咸菜|腊肉|咸鱼|重盐", food):
            add("caution", "condition", str(disease), "高钠食物可能引起血压波动。", "选择低盐清淡菜肴。")
        if "痛风" in str(disease) and re.search(r"动物内脏|浓肉汤|啤酒|海鲜|贝类", food):
            add("caution", "condition", str(disease), "高嘌呤食物可能诱发痛风发作。", "多饮白水，选择低嘌呤蔬菜蛋奶。")

    for allergy in context.get("allergies") or []:
        allergen = re.sub(r"过敏(史)?", "", str(allergy)).strip()
        if allergen and (allergen in food or (allergen == "海鲜" and SEAFOOD_RE.search(food))):
            add("danger", "allergy", str(allergy), "食物可能含已登记的过敏原。", "避开该成分，核对包装和交叉接触标识。")

    if ALCOHOL_RE.search(food) and not reasons:
        add("caution", "food", "含酒精成分", "酒精可能影响健康及用药判断。", "选择无酒精饮品。")

    if not reasons:
        if re.search(r"西兰花|青菜|蔬菜|白水|米饭|小米粥|苹果|香蕉|鸡蛋|西柚|葡萄柚", food):
            add("safe", "food", food, "按已登记资料和本次可识别成分，未命中已收录的风险规则。", "留意实际配料和已知过敏原。")
        else:
            add("caution", "food", food or "食物待确认", "现有规则库覆盖有限，请结合配料表与医生建议判断。", "可配置视觉大模型获得更细致的配料分析。")

    headlines = {"safe": "本次未发现已知忌口", "caution": "请留意配料与健康状况", "danger": "本次不建议食用"}
    return {
        "risk_level": risk_level,
        "food_name": food or "食物待确认",
        "headline": headlines[risk_level],
        "reasons": reasons,
        "suggestions": suggestions,
        "disclaimer": DISCLAIMER,
    }


def normalize_vital(inp: dict) -> dict:
    vtype = inp.get("vital_type")
    values = inp.get("values") or {}
    measured_at = int(inp.get("measured_at") or time.time() * 1000)
    remark = str(inp.get("remark") or "").strip()[:200]

    def num(key: str, lo: float, hi: float) -> float:
        val = values.get(key)
        if val is None or isinstance(val, bool):
            raise ValueError(f"请填写有效的 {key}")
        f = float(val)
        if not math.isfinite(f) or f < lo or f > hi:
            raise ValueError(f"{key} 数值超出合理范围")
        return round(f, 2)

    if vtype == "blood_pressure":
        sys_v = num("systolic", 40, 260)
        dia_v = num("diastolic", 30, 180)
        if sys_v <= dia_v:
            raise ValueError("收缩压（高压）应大于舒张压（低压）")
        clean = {"systolic": sys_v, "diastolic": dia_v}
        if values.get("pulse") not in (None, ""):
            clean["pulse"] = num("pulse", 30, 220)
        if sys_v >= 140 or dia_v >= 90:
            level = "high"
        elif sys_v < 90 or dia_v < 60:
            level = "low"
        elif sys_v >= 120 or dia_v >= 80:
            level = "elevated"
        else:
            level = "normal"
    elif vtype == "blood_glucose":
        g = num("glucose", 1.0, 40.0)
        timing = values.get("timing") or "fasting"
        if timing not in ("fasting", "postmeal", "random"):
            raise ValueError("血糖测量时机无效")
        clean = {"glucose": g, "timing": timing}
        if g < 3.9:
            level = "low"
        elif timing == "fasting":
            level = "high" if g >= 7.0 else ("elevated" if g >= 6.1 else "normal")
        else:
            level = "high" if g >= 11.1 else ("elevated" if g >= 7.8 else "normal")
    elif vtype == "temperature":
        t = num("temperature", 34.0, 43.0)
        clean = {"temperature": t}
        level = "low" if t < 36.0 else ("high" if t >= 37.3 else "normal")
    elif vtype == "heart_rate":
        p = num("pulse", 30, 220)
        clean = {"pulse": p}
        level = "low" if p < 60 else ("high" if p > 100 else "normal")
    elif vtype == "weight":
        w = num("weight", 2.0, 300.0)
        clean = {"weight": w}
        level = "normal"
    else:
        raise ValueError("体征类型无效")

    return {"vital_type": vtype, "values": clean, "level": level, "measured_at": measured_at, "remark": remark}

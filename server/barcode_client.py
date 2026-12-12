import json
import re
import unicodedata
import time
import httpx
from config import JISU_APPKEY, BARCODE_API_KEY, BARCODE_API_URL, MXNZP_APP_ID, MXNZP_APP_SECRET
from db import stable_hash, valid_ean13

SHOWAPI_DRUG_URL = "https://barcode2.market.alicloudapi.com/barcodeDrug"


def _showapi_drug(body, code: str) -> dict | None:
    # 药品接口也可能返回化妆品等非药品。仅接受条码相符且有药品批准文号的草稿。
    if not isinstance(body, dict) or str(body.get("showapi_res_code")) != "0":
        return None
    row = body.get("showapi_res_body")
    if not isinstance(row, dict) or str(row.get("ret_code")) != "0" or str(row.get("code")) != code:
        return None

    def label(key):
        value = row.get(key)
        return value.strip() if isinstance(value, str) else ""

    approval = label("approval")
    if not label("name") or "非药品" in label("type") or not re.fullmatch(r"国药准字[A-Z]{1,2}[0-9]{8}", approval):
        return None
    return {
        "generic_name": label("name"), "barcode": code, "approval_no": approval,
        "brand_name": label("trademark"), "spec": label("spec"), "manufacturer": label("manuName"),
        "active_ingredients": [], "source": "showapi",
    }


def _row_to_catalog_dict(row) -> dict:
    return {
        "_id": row["_id"],
        "catalog_id": row["_id"],
        "barcode": row["barcode"] or "",
        "approval_no": row["approval_no"] or "",
        "generic_name": row["generic_name"] or "",
        "brand_name": row["brand_name"] or "",
        "spec": row["spec"] or "",
        "dosage_form": row["dosage_form"] or "",
        "manufacturer": row["manufacturer"] or "",
        "otc_type": row["otc_type"] or "",
        "active_ingredients": json.loads(row["active_ingredients"] or "[]"),
        "indications": row["indications"] or "",
        "usage_dosage": row["usage_dosage"] or "",
        "contraindications": row["contraindications"] or "",
        "food_warnings": json.loads(row["food_warnings"] or "[]"),
        "source": row["source"] or "catalog",
    }


def _save_catalog_cache(conn, code: str, data: dict, source: str) -> dict:
    doc_id = stable_hash("barcode:" + code)
    now = int(time.time() * 1000)
    ingredients = data.get("active_ingredients")
    if isinstance(ingredients, str):
        ingredients = [s.strip() for s in re.split(r"[,，、;；]", ingredients) if s.strip()]
    if not isinstance(ingredients, list):
        ingredients = []
    food_warnings = data.get("food_warnings")
    if not isinstance(food_warnings, list):
        food_warnings = []

    conn.execute(
        """
        INSERT OR REPLACE INTO med_drug_catalog
        (_id, barcode, approval_no, generic_name, brand_name, spec, dosage_form,
         manufacturer, otc_type, active_ingredients, indications, usage_dosage,
         contraindications, food_warnings, source, update_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            doc_id,
            code,
            str(data.get("approval_no") or ""),
            str(data.get("generic_name") or "").strip(),
            str(data.get("brand_name") or "").strip(),
            str(data.get("spec") or "").strip(),
            str(data.get("dosage_form") or "").strip(),
            str(data.get("manufacturer") or "").strip(),
            str(data.get("otc_type") or "").strip(),
            json.dumps(ingredients, ensure_ascii=False),
            str(data.get("indications") or "").strip(),
            str(data.get("usage_dosage") or "").strip(),
            str(data.get("contraindications") or "").strip(),
            json.dumps(food_warnings, ensure_ascii=False),
            source,
            now,
        ),
    )
    row = conn.execute("SELECT * FROM med_drug_catalog WHERE _id = ?", (doc_id,)).fetchone()
    return _row_to_catalog_dict(row)


async def _query_aliyun_barcode(code: str) -> dict | None:
    if not BARCODE_API_URL or not BARCODE_API_KEY:
        return None
    if BARCODE_API_URL == SHOWAPI_DRUG_URL and not code.startswith("69"):
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get(
                BARCODE_API_URL,
                params={"code": code},
                headers={"Authorization": f"APPCODE {BARCODE_API_KEY}"},
            )
        if res.status_code != 200:
            return None
        body = res.json()
        if BARCODE_API_URL == SHOWAPI_DRUG_URL:
            return _showapi_drug(body, code)
        raw = body.get("data") or body.get("result") or body.get("showapi_res_body") or body
        if not isinstance(raw, dict):
            return None
        generic = raw.get("generic_name") or raw.get("drugName") or raw.get("goodsName") or raw.get("name") or ""
        if not isinstance(generic, str) or not generic.strip():
            return None
        return {
            "approval_no": raw.get("approval_no") or raw.get("approvalNumber") or raw.get("pzwh") or "",
            "generic_name": generic.strip(),
            "brand_name": raw.get("brand_name") or raw.get("trademark") or raw.get("brand") or "",
            "spec": raw.get("spec") or raw.get("standard") or raw.get("gg") or "",
            "dosage_form": raw.get("dosage_form") or raw.get("jx") or "",
            "manufacturer": raw.get("manufacturer") or raw.get("supplier") or raw.get("manuName") or "",
            "otc_type": raw.get("otc_type") or "",
            "active_ingredients": raw.get("active_ingredients") or [],
            "indications": raw.get("indications") or raw.get("gnzz") or "",
            "usage_dosage": raw.get("usage_dosage") or raw.get("yfyl") or "",
            "contraindications": raw.get("contraindications") or "",
            "food_warnings": raw.get("food_warnings") or [],
        }
    except Exception:
        return None


async def _query_mxnzp_barcode(code: str) -> dict | None:
    if not MXNZP_APP_ID or not MXNZP_APP_SECRET:
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get(
                "https://www.mxnzp.com/api/barcode/goods/details",
                params={"barcode": code, "app_id": MXNZP_APP_ID, "app_secret": MXNZP_APP_SECRET},
            )
        if res.status_code != 200:
            return None
        body = res.json()
        if body.get("code") != 1 or not isinstance(body.get("data"), dict):
            return None
        raw = body["data"]
        name = str(raw.get("goodsName") or "").strip()
        if not name:
            return None
        return {
            "generic_name": name,
            "brand_name": str(raw.get("brand") or "").strip(),
            "spec": str(raw.get("standard") or "").strip(),
            "manufacturer": str(raw.get("supplier") or "").strip(),
            "active_ingredients": [],
        }
    except Exception:
        return None


async def _query_jisu(code: str) -> dict | None:
    if not JISU_APPKEY:
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get("https://api.jisuapi.com/medicine/detail",
                                   params={"appkey": JISU_APPKEY, "barcode": code})
        body = res.json() if res.status_code == 200 else None
        if not isinstance(body, dict) or str(body.get("status")) != "0":
            return None
        row = body.get("result")
        if not isinstance(row, dict) or str(row.get("barcode")) != code:
            return None
        if not isinstance(row.get("name"), str) or not row["name"].strip():
            return None
        return {
            "generic_name": row["name"].strip(), "barcode": code,
            "approval_no": str(row.get("approval_num") or ""),
            "manufacturer": str(row.get("manufacturer") or ""),
            "spec": str(row.get("spec") or ""), "source": "jisu",
            "active_ingredients": [],
        }
    except (httpx.HTTPError, ValueError):
        return None


def search_catalog(conn, _uid, keyword: str):
    query = "".join(unicodedata.normalize("NFKC", str(keyword or "")).split()).upper()
    if not 2 <= len(query) <= 64:
        raise ValueError("请输入至少两个字的药名、批准文号或商品条码")
    rows = conn.execute("""
        SELECT * FROM public_drug_catalog
        WHERE barcode = ? OR instr(upper(generic_name), ?) OR instr(upper(brand_name), ?)
              OR instr(upper(approval_no), ?) OR instr(upper(manufacturer), ?)
        ORDER BY CASE WHEN barcode = ? THEN 0 WHEN source = 'package' THEN 1
                      WHEN upper(generic_name) = ? THEN 2 ELSE 3 END,
                 generic_name, manufacturer, _id
        LIMIT 13
    """, (query,) * 7).fetchall()
    return {"items": [_row_to_catalog_dict(r) for r in rows[:12]], "more": len(rows) > 12}


async def lookup_barcode(conn, value: str) -> dict:
    code = str(value or "").strip()
    if not valid_ean13(code):
        return {"needImageFallback": True}

    row = conn.execute("SELECT * FROM public_drug_catalog WHERE barcode = ?", (code,)).fetchone()
    drug = _row_to_catalog_dict(row) if row else await _query_jisu(code)
    if not drug:
        for query, source in ((_query_aliyun_barcode, "barcode_api"), (_query_mxnzp_barcode, "mxnzp_api")):
            item = await query(code)
            if item:
                # 万维易源结果仅供本次核对，不缓存到共享目录。
                drug = item if item.get("source") == "showapi" else _save_catalog_cache(conn, code, item, source)
                break
    if not drug:
        return {"needImageFallback": True}
    return {"drug": drug, "source": "catalog" if row else "barcode_api",
            "lowConfidenceFields": ["spec", "active_ingredients", "expiry_date"]}

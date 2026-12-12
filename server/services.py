import json
import math
import random
import re
import secrets
import time
from datetime import datetime, timedelta
from pathlib import Path

from auth import sign_file_token
import box_ocr
from barcode_client import lookup_barcode, search_catalog, _row_to_catalog_dict
from config import PUBLIC_BASE_URL, UPLOAD_DIR, is_vlm_configured
from db import stable_hash, tx
from ddi_engine import (
    CST,
    DAY_MS,
    DISCLAIMER,
    age_band_from_birth,
    date_text,
    evaluate_ddi_rules,
    normalize_vital,
    redact_pii,
    screen_food,
    worse,
)
from vlm_client import call_vlm_json

CATEGORIES = ["常用药", "处方药", "慢病药", "儿童药", "保健品", "外用药"]
FREQUENCIES = ["QD", "BID", "TID", "QID", "QN", "PRN"]
MEALS = ["before_meal", "after_meal", "with_meal", "bedtime", "anytime"]
PLAN_STATUSES = ["active", "paused", "completed"]
RECORD_TYPES = ["outpatient", "discharge", "prescription", "lab_report"]
CLOCK_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _new_id(prefix: str) -> str:
    return f"{prefix}-{int(time.time() * 1000):x}-{secrets.token_hex(4)}"


def _valid_date(val: str) -> bool:
    if not isinstance(val, str) or not DATE_RE.match(val):
        return False
    try:
        datetime.strptime(val, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def _day_index(ts_ms: int) -> int:
    return int((int(ts_ms) + 28_800_000) // 86_400_000)


def _item_status(item: dict) -> str:
    qty = float(item.get("remaining_qty", 0))
    if qty <= 0:
        return "depleted"
    exp = item.get("expiry_date")
    if not isinstance(exp, (int, float)) or exp <= 0:
        return "normal"
    days = _day_index(int(exp)) - _day_index(int(time.time() * 1000))
    if days < 0:
        return "expired"
    return "expiring_soon" if days <= 30 else "normal"


def _row_to_family(row) -> dict:
    return {
        "_id": row["_id"],
        "name": row["name"],
        "owner_uid": row["owner_uid"],
        "invite_code": row["invite_code"] or "",
        "invite_expires_at": row["invite_expires_at"] or 0,
        "member_uids": json.loads(row["member_uids"] or "[]"),
        "create_date": row["create_date"],
    }


def _row_to_member(row) -> dict:
    return {
        "_id": row["_id"],
        "family_id": row["family_id"],
        "linked_uid": row["linked_uid"] or "",
        "guardian_uids": json.loads(row["guardian_uids"] or "[]"),
        "nickname": row["nickname"],
        "avatar": row["avatar"] or "",
        "relation": row["relation"] or "其他",
        "managed": bool(row["managed"]),
        "gender": row["gender"] or "",
        "birth_date": row["birth_date"] or "",
        "height_cm": row["height_cm"],
        "weight_kg": row["weight_kg"],
        "blood_type": row["blood_type"] or "",
        "chronic_diseases": json.loads(row["chronic_diseases"] or "[]"),
        "allergies": json.loads(row["allergies"] or "[]"),
        "special_status": json.loads(row["special_status"] or "[]"),
    }


def _row_to_box_item(row, catalog_row=None) -> dict:
    base = {
        "_id": row["_id"],
        "family_id": row["family_id"],
        "owner_member_id": row["owner_member_id"] or "",
        "catalog_id": row["catalog_id"] or "",
        "drug_name": row["drug_name"],
        "generic_name": row["generic_name"],
        "active_ingredients": json.loads(row["active_ingredients"] or "[]"),
        "cover_image": row["cover_image"] or "",
        "category": row["category"],
        "storage_location": row["storage_location"] or "",
        "expiry_date": row["expiry_date"],
        "opened_expiry_days": row["opened_expiry_days"],
        "remaining_qty": row["remaining_qty"],
        "unit": row["unit"],
        "low_stock_threshold": row["low_stock_threshold"],
        "create_date": row["create_date"],
    }
    if catalog_row:
        c = _row_to_catalog_dict(catalog_row)
        for f in ("approval_no", "brand_name", "spec", "dosage_form", "manufacturer", "otc_type", "indications", "usage_dosage", "contraindications", "food_warnings", "barcode"):
            base.setdefault(f, c.get(f))
            if not base.get(f) and c.get(f):
                base[f] = c[f]
    base["status"] = _item_status(base)
    return base


def _row_to_plan(row) -> dict:
    out = {
        "_id": row["_id"],
        "request_id": row["request_id"] or "",
        "family_id": row["family_id"],
        "member_id": row["member_id"],
        "box_item_id": row["box_item_id"] or "",
        "drug_name": row["drug_name"],
        "source": row["source"] or "manual",
        "single_dose_qty": row["single_dose_qty"],
        "single_dose_unit": row["single_dose_unit"],
        "meal_timing": row["meal_timing"],
        "frequency_code": row["frequency_code"],
        "remind_times": json.loads(row["remind_times"] or "[]"),
        "repeat_rule": row["repeat_rule"] or "daily",
        "start_date": row["start_date"],
        "alarm_level": row["alarm_level"] or "strong",
        "status": row["status"] or "active",
        "notes": row["notes"] or "",
    }
    if row["interval_days"] is not None:
        out["interval_days"] = row["interval_days"]
    if row["weekdays"] is not None:
        out["weekdays"] = json.loads(row["weekdays"])
    if row["end_date"]:
        out["end_date"] = row["end_date"]
    return out


def _row_to_log(row) -> dict:
    out = {
        "_id": row["_id"],
        "family_id": row["family_id"],
        "member_id": row["member_id"],
        "plan_id": row["plan_id"],
        "drug_name": row["drug_name"],
        "box_item_id": row["box_item_id"] or "",
        "single_dose_qty": row["single_dose_qty"],
        "single_dose_unit": row["single_dose_unit"],
        "meal_timing": row["meal_timing"],
        "scheduled_date": row["scheduled_date"],
        "scheduled_time": row["scheduled_time"],
        "scheduled_ts": row["scheduled_ts"],
        "status": row["status"],
        "guardian_notified": bool(row["guardian_notified"]),
        "remark": row["remark"] or "",
    }
    if row["actual_taken_ts"] is not None:
        out["actual_taken_ts"] = row["actual_taken_ts"]
    if row["corrected_at"] is not None:
        out["corrected_at"] = row["corrected_at"]
    if row["corrected_by"]:
        out["corrected_by"] = row["corrected_by"]
    return out


def _row_to_record(row) -> dict:
    return {
        "_id": row["_id"],
        "request_id": row["request_id"] or "",
        "family_id": row["family_id"],
        "member_id": row["member_id"],
        "record_type": row["record_type"],
        "hospital_name": row["hospital_name"] or "",
        "department": row["department"] or "",
        "visit_date": row["visit_date"],
        "images": json.loads(row["images"] or "[]"),
        "diagnosis_tags": json.loads(row["diagnosis_tags"] or "[]"),
        "ai_summary": json.loads(row["ai_summary"] or "{}"),
        "create_date": row["create_date"],
    }


def _row_to_vital(row) -> dict:
    return {
        "_id": row["_id"],
        "request_id": row["request_id"] or "",
        "family_id": row["family_id"],
        "member_id": row["member_id"],
        "vital_type": row["vital_type"],
        "values": json.loads(row["values_json"] or "{}"),
        "level": row["level"],
        "measured_at": row["measured_at"],
        "remark": row["remark"] or "",
    }


def _row_to_consult(row) -> dict:
    return {
        "_id": row["_id"],
        "family_id": row["family_id"],
        "member_id": row["member_id"],
        "scene": row["scene"],
        "input_text": row["input_text"] or "",
        "risk_level": row["risk_level"],
        "result_json": json.loads(row["result_json"] or "{}"),
        "context_snapshot": json.loads(row["context_snapshot"] or "{}"),
        "create_date": row["create_date"],
    }


def _new_invite_code(conn) -> str:
    for _ in range(30):
        code = str(random.randint(100000, 999999))
        if not conn.execute("SELECT 1 FROM med_families WHERE invite_code = ?", (code,)).fetchone():
            return code
    raise RuntimeError("生成邀请码失败，请重试")


def _require_family(conn, uid: str, family_id: str) -> dict:
    row = conn.execute("SELECT * FROM med_families WHERE _id = ?", (family_id,)).fetchone()
    if not row:
        raise ValueError("找不到可访问的家庭")
    fam = _row_to_family(row)
    if uid not in fam["member_uids"]:
        raise PermissionError("无权访问此家庭")
    return fam


def _require_member(conn, uid: str, family_id: str, member_id: str) -> tuple[dict, dict]:
    fam = _require_family(conn, uid, family_id)
    row = conn.execute("SELECT * FROM med_members WHERE _id = ? AND family_id = ?", (member_id, family_id)).fetchone()
    if not row:
        raise ValueError("成员不属于此家庭")
    return fam, _row_to_member(row)


def _default_times(code: str, meal: str) -> list[str]:
    if code not in FREQUENCIES or code == "PRN":
        return []
    if code == "QN":
        return ["21:00"]
    times = ["07:30", "11:30", "17:30"] if meal == "before_meal" else (["08:30", "12:30", "18:30"] if meal == "after_meal" else ["08:00", "12:00", "18:00"])
    if code == "QD":
        return ["21:00" if meal == "bedtime" else times[0]]
    if code == "BID":
        return [times[0], times[2]]
    return times if code == "TID" else [*times, "21:00"]


def _due_times(plan: dict, date_str: str) -> list[str]:
    if not plan or plan.get("status") != "active":
        return []
    if date_str < plan["start_date"]:
        return []
    if plan.get("end_date") and date_str > plan["end_date"]:
        return []
    rule = plan.get("repeat_rule") or "daily"
    if rule == "as_needed":
        return []
    dt = datetime.strptime(date_str, "%Y-%m-%d")
    if rule == "weekdays":
        # JS getUTCDay(): Sun=0, Mon=1..Sat=6; Python weekday(): Mon=0..Sun=6
        js_day = (dt.weekday() + 1) % 7
        allowed = plan.get("weekdays") if plan.get("weekdays") is not None else [1, 2, 3, 4, 5]
        if js_day not in allowed:
            return []
    elif rule == "interval_days":
        start_dt = datetime.strptime(plan["start_date"], "%Y-%m-%d")
        interval = max(1, int(plan.get("interval_days") or 1))
        if (dt - start_dt).days % interval != 0:
            return []
    return list(plan.get("remind_times") or [])


def _scheduled_ts(date_str: str, hm: str) -> int:
    dt = datetime.strptime(f"{date_str} {hm}", "%Y-%m-%d %H:%M").replace(tzinfo=CST)
    return int(dt.timestamp() * 1000)


def _reconcile_plan(conn, plan: dict, date_str: str, fill_only: bool = False):
    times = _due_times(plan, date_str)
    existing_rows = conn.execute(
        "SELECT * FROM med_intake_logs WHERE plan_id = ? AND scheduled_date = ?",
        (plan["_id"], date_str),
    ).fetchall()
    if not fill_only:
        for r in existing_rows:
            if r["status"] == "pending" and r["scheduled_time"] not in times:
                conn.execute("DELETE FROM med_intake_logs WHERE _id = ?", (r["_id"],))
    by_time = {r["scheduled_time"]: r for r in existing_rows}
    for t in times:
        ts = _scheduled_ts(date_str, t)
        ex = by_time.get(t)
        if not ex:
            conn.execute(
                """
                INSERT INTO med_intake_logs
                (_id, family_id, member_id, plan_id, drug_name, box_item_id,
                 single_dose_qty, single_dose_unit, meal_timing, scheduled_date,
                 scheduled_time, scheduled_ts, status, guardian_notified, remark)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '')
                """,
                (
                    _new_id("intake"),
                    plan["family_id"],
                    plan["member_id"],
                    plan["_id"],
                    plan["drug_name"],
                    plan.get("box_item_id") or "",
                    plan["single_dose_qty"],
                    plan["single_dose_unit"],
                    plan["meal_timing"],
                    date_str,
                    t,
                    ts,
                ),
            )
        elif not fill_only and ex["status"] == "pending":
            conn.execute(
                """
                UPDATE med_intake_logs
                SET drug_name=?, box_item_id=?, single_dose_qty=?, single_dose_unit=?, meal_timing=?, scheduled_ts=?
                WHERE _id=?
                """,
                (plan["drug_name"], plan.get("box_item_id") or "", plan["single_dose_qty"], plan["single_dose_unit"], plan["meal_timing"], ts, ex["_id"]),
            )


def _build_health_context(conn, family_id: str, member: dict) -> dict:
    today = date_text()
    plans = [
        _row_to_plan(r)
        for r in conn.execute(
            "SELECT * FROM med_plans WHERE family_id = ? AND member_id = ? AND status = 'active'",
            (family_id, member["_id"]),
        ).fetchall()
    ]
    active_plans = [p for p in plans if p["start_date"] <= today and (not p.get("end_date") or p["end_date"] >= today)]
    box_rows = conn.execute("SELECT * FROM med_box_items WHERE family_id = ?", (family_id,)).fetchall()
    box_map = {r["_id"]: _row_to_box_item(r) for r in box_rows}

    active_drugs = []
    all_ingredients = []
    for p in active_plans:
        item = box_map.get(p["box_item_id"]) if p.get("box_item_id") else None
        ings = list(item["active_ingredients"]) if item else []
        for ing in ings:
            if ing not in all_ingredients:
                all_ingredients.append(ing)
        active_drugs.append({
            "drug_name": p["drug_name"],
            "generic_name": item["generic_name"] if item else p["drug_name"],
            "active_ingredients": ings,
            "single_dose_qty": p["single_dose_qty"],
            "single_dose_unit": p["single_dose_unit"],
            "frequency_code": p["frequency_code"],
        })

    # 若尚无活动计划但有专属/共享在库药物，也可在审计中参考；按架构上下文使用活动计划药物
    records = [
        _row_to_record(r)
        for r in conn.execute(
            "SELECT * FROM med_medical_records WHERE family_id = ? AND member_id = ? ORDER BY visit_date DESC LIMIT 3",
            (family_id, member["_id"]),
        ).fetchall()
    ]
    names_to_redact = [member.get("nickname", "")]
    recent_records = [
        {
            "visit_date": r["visit_date"],
            "diagnosis_tags": r["diagnosis_tags"],
            "findings": redact_pii(str((r.get("ai_summary") or {}).get("findings") or ""), names_to_redact),
        }
        for r in records
    ]

    seven_days_ago = int(time.time() * 1000) - 7 * DAY_MS
    vitals = [
        _row_to_vital(r)
        for r in conn.execute(
            "SELECT * FROM med_vitals_logs WHERE family_id = ? AND member_id = ? AND measured_at >= ? AND level != 'normal' ORDER BY measured_at DESC LIMIT 10",
            (family_id, member["_id"], seven_days_ago),
        ).fetchall()
    ]

    return {
        "age_band": age_band_from_birth(member.get("birth_date") or ""),
        "gender": member.get("gender") or "",
        "chronic_diseases": member.get("chronic_diseases") or [],
        "allergies": member.get("allergies") or [],
        "special_status": member.get("special_status") or [],
        "active_drugs": active_drugs,
        "active_ingredients": all_ingredients,
        "recent_records": recent_records,
        "abnormal_vitals": [{"vital_type": v["vital_type"], "values": v["values"], "level": v["level"], "measured_at": v["measured_at"]} for v in vitals],
    }


def _ddi_warning_for_item(conn, uid: str, item: dict, member_id: str | None = None) -> list[dict]:
    mid = item.get("owner_member_id") or member_id
    if not mid:
        row = conn.execute("SELECT _id FROM med_members WHERE family_id = ? AND linked_uid = ? LIMIT 1", (item["family_id"], uid)).fetchone()
        mid = row["_id"] if row else None
    if not mid:
        return []
    _, member = _require_member(conn, uid, item["family_id"], mid)
    ctx = _build_health_context(conn, item["family_id"], member)
    res = evaluate_ddi_rules(
        ctx["active_drugs"],
        {"drug_name": item["drug_name"], "generic_name": item["generic_name"], "active_ingredients": item["active_ingredients"]},
        member,
    )
    return [f for f in res["findings"] if f["risk_level"] == "danger"]


# =========================
# 1. family-service
# =========================
def _bootstrap(conn, uid: str) -> dict:
    user = conn.execute("SELECT * FROM users WHERE uid = ?", (uid,)).fetchone()
    if not user:
        raise PermissionError("账号不存在")
    fam_row = None
    if user["current_family_id"]:
        cand = conn.execute("SELECT * FROM med_families WHERE _id = ?", (user["current_family_id"],)).fetchone()
        if cand and uid in json.loads(cand["member_uids"] or "[]"):
            fam_row = cand
    if not fam_row:
        for r in conn.execute("SELECT * FROM med_families ORDER BY create_date DESC").fetchall():
            if uid in json.loads(r["member_uids"] or "[]"):
                fam_row = r
                break
    if not fam_row:
        # 首次登录自动创建默认家庭与“我”档案，开箱即用
        now = int(time.time() * 1000)
        fid = _new_id("family")
        code = _new_invite_code(conn)
        with tx(conn):
            conn.execute(
                "INSERT INTO med_families (_id, name, owner_uid, invite_code, invite_expires_at, member_uids, create_date) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (fid, f"{user['username']}的家", uid, code, now + 30 * 60_000, json.dumps([uid]), now),
            )
            conn.execute(
                "INSERT INTO med_members (_id, family_id, linked_uid, nickname, relation) VALUES (?, ?, ?, '我', '本人')",
                (_new_id("member"), fid, uid),
            )
            conn.execute("UPDATE users SET current_family_id = ? WHERE uid = ?", (fid, uid))
        fam_row = conn.execute("SELECT * FROM med_families WHERE _id = ?", (fid,)).fetchone()
    elif user["current_family_id"] != fam_row["_id"]:
        conn.execute("UPDATE users SET current_family_id = ? WHERE uid = ?", (fam_row["_id"], uid))

    family = _row_to_family(fam_row)
    members = [_row_to_member(r) for r in conn.execute("SELECT * FROM med_members WHERE family_id = ? ORDER BY rowid ASC", (family["_id"],)).fetchall()]
    return {"family": family, "members": members, "current_uid": uid, "mockMode": False}


def family_get_service_mode(_conn, _uid):
    return {"mockMode": False, "vlmConfigured": is_vlm_configured(),
            "ocrConfigured": box_ocr.configured(), "catalogSearch": True}


def family_get_bootstrap(conn, uid):
    return _bootstrap(conn, uid)


def family_create_or_join(conn, uid, params: dict):
    now = int(time.time() * 1000)
    if "invite_code" in params and params["invite_code"] is not None:
        window = 15 * 60_000
        lim = conn.execute("SELECT * FROM invite_rate_limits WHERE uid = ?", (uid,)).fetchone()
        if lim and lim["locked_until"] > now:
            raise ValueError("尝试次数过多，请在 15 分钟后重试")
        code = str(params["invite_code"]).strip()
        with tx(conn):
            row = conn.execute("SELECT * FROM med_families WHERE invite_code = ?", (code,)).fetchone()
            if not row or not (row["invite_expires_at"] and row["invite_expires_at"] > now):
                prev = json.loads(lim["failures_json"]) if lim else []
                fails = [t for t in prev if t > now - window] + [now]
                locked_until = now + window if len(fails) >= 5 else 0
                conn.execute(
                    "INSERT OR REPLACE INTO invite_rate_limits (uid, failures_json, locked_until) VALUES (?, ?, ?)",
                    (uid, json.dumps(fails), locked_until),
                )
                raise ValueError("尝试次数过多，请在 15 分钟后重试" if locked_until else "邀请码无效或已过期")
            fam = _row_to_family(row)
            member_uids = fam["member_uids"]
            if uid not in member_uids:
                member_uids.append(uid)
            # 单次消费后立即轮换邀请码
            next_code = _new_invite_code(conn)
            conn.execute(
                "UPDATE med_families SET member_uids = ?, invite_code = ?, invite_expires_at = ? WHERE _id = ?",
                (json.dumps(member_uids), next_code, now + 30 * 60_000, fam["_id"]),
            )
            if not conn.execute("SELECT 1 FROM med_members WHERE family_id = ? AND linked_uid = ?", (fam["_id"], uid)).fetchone():
                conn.execute(
                    "INSERT INTO med_members (_id, family_id, linked_uid, nickname, relation) VALUES (?, ?, ?, '我', '本人')",
                    (_new_id("member"), fam["_id"], uid),
                )
            conn.execute("UPDATE users SET current_family_id = ? WHERE uid = ?", (fam["_id"], uid))
        return _bootstrap(conn, uid)

    name = str(params.get("name") or "").strip()[:40]
    if not name:
        raise ValueError("请填写家庭名称")
    fid = _new_id("family")
    with tx(conn):
        code = _new_invite_code(conn)
        conn.execute(
            "INSERT INTO med_families (_id, name, owner_uid, invite_code, invite_expires_at, member_uids, create_date) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (fid, name, uid, code, now + 30 * 60_000, json.dumps([uid]), now),
        )
        conn.execute(
            "INSERT INTO med_members (_id, family_id, linked_uid, nickname, relation) VALUES (?, ?, ?, '我', '本人')",
            (_new_id("member"), fid, uid),
        )
        conn.execute("UPDATE users SET current_family_id = ? WHERE uid = ?", (fid, uid))
    return _bootstrap(conn, uid)


def family_regenerate_invite_code(conn, uid, family_id: str):
    fam = _require_family(conn, uid, family_id)
    if fam["owner_uid"] != uid:
        raise PermissionError("仅家庭创建者可更换邀请码")
    now = int(time.time() * 1000)
    with tx(conn):
        code = _new_invite_code(conn)
        exp = now + 30 * 60_000
        conn.execute("UPDATE med_families SET invite_code = ?, invite_expires_at = ? WHERE _id = ?", (code, exp, family_id))
    return {"invite_code": code, "invite_expires_at": exp}


def family_list_members(conn, uid, family_id: str):
    _require_family(conn, uid, family_id)
    return [_row_to_member(r) for r in conn.execute("SELECT * FROM med_members WHERE family_id = ? ORDER BY rowid ASC", (family_id,)).fetchall()]


def family_upsert_member(conn, uid, data: dict):
    fam = _require_family(conn, uid, data.get("family_id") or "")
    nickname = str(data.get("nickname") or "").strip()[:40]
    if not nickname:
        raise ValueError("请填写成员称呼")
    for field in ("allergies", "chronic_diseases", "special_status"):
        if field in data and (not isinstance(data[field], list) or not all(isinstance(v, str) for v in data[field])):
            raise ValueError("档案标签格式无效")
    if "guardian_uids" in data:
        guids = data["guardian_uids"]
        if not isinstance(guids, list) or any(u not in fam["member_uids"] for u in guids):
            raise ValueError("通知对象须为本家庭账号")

    mid = data.get("_id")
    with tx(conn):
        if mid:
            row = conn.execute("SELECT * FROM med_members WHERE _id = ? AND family_id = ?", (mid, fam["_id"])).fetchone()
            if not row:
                raise ValueError("成员不存在")
            cur = _row_to_member(row)
        else:
            mid = _new_id("member")
            cur = {
                "_id": mid, "family_id": fam["_id"], "linked_uid": "", "guardian_uids": [],
                "nickname": nickname, "avatar": "", "relation": "其他", "managed": False,
                "gender": "", "birth_date": "", "height_cm": None, "weight_kg": None, "blood_type": "",
                "chronic_diseases": [], "allergies": [], "special_status": [],
            }
        for key in ("nickname", "relation", "avatar", "gender", "birth_date", "managed", "height_cm", "weight_kg", "blood_type", "allergies", "chronic_diseases", "special_status", "guardian_uids"):
            if key in data and data[key] is not None:
                cur[key] = data[key]
        cur["guardian_uids"] = list(dict.fromkeys(cur["guardian_uids"]))
        conn.execute(
            """
            INSERT OR REPLACE INTO med_members
            (_id, family_id, linked_uid, guardian_uids, nickname, avatar, relation, managed,
             gender, birth_date, height_cm, weight_kg, blood_type, chronic_diseases, allergies, special_status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cur["_id"], cur["family_id"], cur["linked_uid"], json.dumps(cur["guardian_uids"]),
                cur["nickname"], cur["avatar"], cur["relation"], 1 if cur["managed"] else 0,
                cur["gender"], cur["birth_date"], cur["height_cm"], cur["weight_kg"], cur["blood_type"],
                json.dumps(cur["chronic_diseases"], ensure_ascii=False),
                json.dumps(cur["allergies"], ensure_ascii=False),
                json.dumps(cur["special_status"], ensure_ascii=False),
            ),
        )
    return cur


def family_update_guardians(conn, uid, family_id: str, member_id: str, uids: list):
    fam, _ = _require_member(conn, uid, family_id, member_id)
    if not isinstance(uids, list) or any(u not in fam["member_uids"] for u in uids):
        raise ValueError("通知对象须为本家庭账号")
    clean = list(dict.fromkeys(uids))
    with tx(conn):
        conn.execute("UPDATE med_members SET guardian_uids = ? WHERE _id = ?", (json.dumps(clean), member_id))
    return {"guardian_uids": clean}


def family_delete_member(conn, uid, member_id: str):
    row = conn.execute("SELECT * FROM med_members WHERE _id = ?", (member_id,)).fetchone()
    if not row:
        raise ValueError("成员不存在")
    fam = _require_family(conn, uid, row["family_id"])
    if fam["owner_uid"] != uid:
        raise PermissionError("仅家庭创建者可移除成员")
    if row["linked_uid"]:
        raise ValueError("请保留已绑定账号的成员")
    for tbl, col in [
        ("med_box_items", "owner_member_id"),
        ("med_plans", "member_id"),
        ("med_intake_logs", "member_id"),
        ("med_medical_records", "member_id"),
        ("med_vitals_logs", "member_id"),
        ("med_ai_consult_logs", "member_id"),
    ]:
        if conn.execute(f"SELECT 1 FROM {tbl} WHERE {col} = ? LIMIT 1", (member_id,)).fetchone():
            raise ValueError("请保留仍有关联记录的成员")
    with tx(conn):
        conn.execute("DELETE FROM med_members WHERE _id = ?", (member_id,))
    return {"deleted": True}


def family_bind_push_cid(conn, uid, cid: str, transfer_challenge: str | None = None):
    if not isinstance(cid, str) or not re.match(r"^[a-zA-Z0-9_-]{1,128}$", cid):
        raise ValueError("设备标识无效")
    now = int(time.time() * 1000)
    with tx(conn):
        other = conn.execute("SELECT uid FROM users WHERE push_client_id = ? AND uid != ?", (cid, uid)).fetchone()
        if other:
            if not transfer_challenge:
                raise PermissionError("该设备已绑定其他账号，请先在原账号解绑或完成设备移交验证")
            ch = conn.execute("SELECT * FROM push_transfer_challenges WHERE challenge = ?", (transfer_challenge,)).fetchone()
            if not ch or ch["used"] or ch["expires_at"] < now or ch["cid"] != cid or ch["target_uid"] != uid or ch["from_uid"] != other["uid"]:
                raise PermissionError("设备移交凭证无效或已过期")
            conn.execute("UPDATE push_transfer_challenges SET used = 1 WHERE challenge = ?", (transfer_challenge,))
            conn.execute("UPDATE users SET push_client_id = '' WHERE uid = ?", (other["uid"],))
        conn.execute("UPDATE users SET push_client_id = ? WHERE uid = ?", (cid, uid))
    return {"bound": True}


def family_unbind_push_cid(conn, uid, cid: str):
    with tx(conn):
        conn.execute("UPDATE users SET push_client_id = '' WHERE uid = ? AND push_client_id = ?", (uid, cid))
    return {"unbound": True}


def family_issue_push_transfer(conn, uid, cid: str, target_uid: str):
    row = conn.execute("SELECT push_client_id FROM users WHERE uid = ?", (uid,)).fetchone()
    if not row or row["push_client_id"] != cid:
        raise PermissionError("当前账号未绑定该设备")
    challenge = secrets.token_urlsafe(24)
    exp = int(time.time() * 1000) + 5 * 60_000
    with tx(conn):
        conn.execute(
            "INSERT INTO push_transfer_challenges (challenge, cid, from_uid, target_uid, expires_at, used) VALUES (?, ?, ?, ?, ?, 0)",
            (challenge, cid, uid, target_uid, exp),
        )
    return {"challenge": challenge, "expires_at": exp}


def family_open_guardian_log(conn, uid, member_id: str, log_id: str):
    log = conn.execute("SELECT * FROM med_intake_logs WHERE _id = ? AND member_id = ?", (log_id, member_id)).fetchone()
    if not log:
        raise ValueError("找不到该次用药记录")
    fam, member = _require_member(conn, uid, log["family_id"], member_id)
    if member["linked_uid"] != uid and uid not in member["guardian_uids"] and fam["owner_uid"] != uid:
        raise PermissionError("无权核查该成员漏服通知")
    conn.execute("UPDATE users SET current_family_id = ? WHERE uid = ?", (fam["_id"], uid))
    return _bootstrap(conn, uid)


# =========================
# 2. drug-service
# =========================
async def drug_lookup_by_barcode(conn, _uid, code: str):
    return await lookup_barcode(conn, code)


async def drug_recognize_image(conn, uid, file_id: str, family_id: str):
    _require_family(conn, uid, family_id)
    folder = f"drug-box/{family_id}/{uid}/"
    if not isinstance(file_id, str) or not file_id.startswith(folder) or not re.fullmatch(
            r"[\w-]+\.(?:png|jpe?g|webp)", file_id[len(folder):]):
        raise PermissionError("图片归属目录无效")
    path = (UPLOAD_DIR / file_id).resolve()
    if not path.is_relative_to(UPLOAD_DIR.resolve()) or path.parent != UPLOAD_DIR.resolve() / folder:
        raise PermissionError("图片归属目录无效")
    if not path.is_file():
        raise ValueError("找不到药盒图片，请重新上传")
    if not is_vlm_configured():
        return box_ocr.match_label(conn, await box_ocr.recognize(path))
    data = await call_vlm_json(
        "你是医药包装文字识别助手。只转录药盒或说明书上可见的文字，不猜测未知字段，未知返回 null。只输出 JSON 对象。",
        "提取并返回 JSON 字段：generic_name（通用名）、brand_name（商品名）、spec（规格）、active_ingredients（有效成分字符串数组）、expiry_date（YYYY-MM-DD 格式有效期，看不清填 null）。",
        [file_id],
    )
    fields = ["generic_name", "brand_name", "spec", "active_ingredients", "expiry_date"]
    drug = {
        "generic_name": str(data.get("generic_name") or "").strip(),
        "brand_name": str(data.get("brand_name") or "").strip(),
        "spec": str(data.get("spec") or "").strip(),
        "active_ingredients": [str(x).strip() for x in (data.get("active_ingredients") or []) if isinstance(x, str) and x.strip()],
        "expiry_date": None,
    }
    exp_str = str(data.get("expiry_date") or "").strip()
    if _valid_date(exp_str):
        drug["expiry_date"] = int(datetime.strptime(exp_str, "%Y-%m-%d").replace(tzinfo=CST).timestamp() * 1000)
    return {"drug": drug, "source": "vlm", "lowConfidenceFields": fields}


def _save_or_update_box_item(conn, uid: str, key: str, payload: dict, creating: bool) -> dict:
    with tx(conn):
        prev_row = conn.execute("SELECT * FROM med_box_items WHERE _id = ?", (key,)).fetchone()
        if creating and prev_row:
            _require_family(conn, uid, prev_row["family_id"])
            cat = conn.execute("SELECT * FROM med_drug_catalog WHERE _id = ?", (prev_row["catalog_id"],)).fetchone()
            return _row_to_box_item(prev_row, cat)
        if not creating and not prev_row:
            raise ValueError("该药品已移除")

        family_id = payload.get("family_id") if creating else prev_row["family_id"]
        _require_family(conn, uid, family_id)
        prev = _row_to_box_item(prev_row) if prev_row else {}

        if not creating and "remaining_qty" in payload:
            exp_qty = payload.get("expected_remaining_qty")
            if exp_qty is None or not math.isfinite(float(exp_qty)) or float(exp_qty) != float(prev["remaining_qty"]) or "quantity_delta" in payload:
                raise ValueError("库存已变更，请重新读取后核对剩余数量")

        merged = dict(prev) if not creating else {"_id": key, "family_id": family_id, "create_date": int(time.time() * 1000), "low_stock_threshold": 0, "owner_member_id": "", "storage_location": "", "cover_image": "", "catalog_id": payload.get("catalog_id") or "", "active_ingredients": []}
        for f in ("owner_member_id", "generic_name", "drug_name", "category", "storage_location", "active_ingredients", "cover_image", "remaining_qty", "low_stock_threshold", "unit", "expiry_date", "opened_expiry_days"):
            if f in payload and payload[f] is not None:
                merged[f] = payload[f]
        if "quantity_delta" in payload and payload["quantity_delta"] is not None:
            if creating:
                raise ValueError("数量调整无效")
            merged["remaining_qty"] = round(float(prev["remaining_qty"]) + float(payload["quantity_delta"]), 6)

        merged["generic_name"] = str(merged.get("generic_name") or "").strip()[:100]
        merged["drug_name"] = str(merged.get("drug_name") or merged["generic_name"]).strip()[:100]
        merged["unit"] = str(merged.get("unit") or "").strip()[:20]
        if not merged["generic_name"] or merged.get("category") not in CATEGORIES or not merged["unit"]:
            raise ValueError("请核对药名、分类和单位")
        if not isinstance(merged.get("expiry_date"), (int, float)) or merged["expiry_date"] <= 0:
            raise ValueError("请按药盒填写有效期")
        if float(merged.get("remaining_qty", -1)) < 0 or float(merged.get("low_stock_threshold", -1)) < 0:
            raise ValueError("数量和低库存阈值须为非负数字")
        if merged.get("owner_member_id"):
            _require_member(conn, uid, family_id, merged["owner_member_id"])

        # 若填写了 spec 且与原 catalog 不同，写独立说明书快照
        cat_id = merged.get("catalog_id") or ""
        cat_row = conn.execute("SELECT * FROM med_drug_catalog WHERE _id = ?", (cat_id,)).fetchone() if cat_id else None
        if creating and cat_id and (not cat_row or cat_row["source"] in ("manual", "seed")):
            raise ValueError("请重新选择公共药品目录条目")
        if cat_row and cat_row["generic_name"] != merged["generic_name"]:
            cat_id, cat_row = "", None
        if payload.get("spec") is not None and (not cat_row or cat_row["spec"] != str(payload["spec"])):
            snap_id = stable_hash("label:" + key)
            conn.execute(
                """
                INSERT OR REPLACE INTO med_drug_catalog
                (_id, barcode, generic_name, brand_name, spec, active_ingredients, approval_no, manufacturer, source, update_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)
                """,
                (
                    snap_id,
                    "manual:" + snap_id,
                    merged["generic_name"],
                    merged["drug_name"],
                    str(payload["spec"]).strip()[:100],
                    json.dumps(merged.get("active_ingredients") or [], ensure_ascii=False),
                    cat_row["approval_no"] if cat_row else "",
                    cat_row["manufacturer"] if cat_row else "",
                    int(time.time() * 1000),
                ),
            )
            cat_id = snap_id
            cat_row = conn.execute("SELECT * FROM med_drug_catalog WHERE _id = ?", (snap_id,)).fetchone()

        merged["catalog_id"] = cat_id
        merged["status"] = _item_status(merged)
        conn.execute(
            """
            INSERT OR REPLACE INTO med_box_items
            (_id, family_id, owner_member_id, catalog_id, drug_name, generic_name, active_ingredients,
             cover_image, category, storage_location, expiry_date, opened_expiry_days,
             remaining_qty, unit, low_stock_threshold, status, create_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                key, family_id, merged.get("owner_member_id") or "", cat_id, merged["drug_name"],
                merged["generic_name"], json.dumps(merged.get("active_ingredients") or [], ensure_ascii=False),
                merged.get("cover_image") or "", merged["category"], merged.get("storage_location") or "",
                int(merged["expiry_date"]), merged.get("opened_expiry_days"), float(merged["remaining_qty"]),
                merged["unit"], float(merged["low_stock_threshold"]), merged["status"], merged["create_date"],
            ),
        )
        saved_row = conn.execute("SELECT * FROM med_box_items WHERE _id = ?", (key,)).fetchone()
        return _row_to_box_item(saved_row, cat_row)


def drug_save_box_item(conn, uid, payload: dict):
    if payload.get("source") == "mock":
        raise ValueError("演示结果无法提交到云端")
    req_id = payload.get("request_id")
    if req_id and not re.match(r"^[a-zA-Z0-9-]{8,80}$", str(req_id)):
        raise ValueError("入库请求编号无效")
    key = stable_hash(f"{uid}:{payload.get('family_id')}:{req_id}") if req_id else _new_id("item")
    item = _save_or_update_box_item(conn, uid, key, payload, True)
    item["ddiWarning"] = _ddi_warning_for_item(conn, uid, item, payload.get("member_id"))
    return item


def drug_list_box_items(conn, uid, family_id: str, flt: dict | None = None):
    _require_family(conn, uid, family_id)
    flt = flt or {}
    rows = conn.execute("SELECT * FROM med_box_items WHERE family_id = ? ORDER BY create_date DESC", (family_id,)).fetchall()
    cat_ids = {r["catalog_id"] for r in rows if r["catalog_id"]}
    cats = {}
    if cat_ids:
        placeholders = ",".join("?" for _ in cat_ids)
        for cr in conn.execute(f"SELECT * FROM med_drug_catalog WHERE _id IN ({placeholders})", tuple(cat_ids)).fetchall():
            cats[cr["_id"]] = cr
    items = [_row_to_box_item(r, cats.get(r["catalog_id"])) for r in rows]

    out = []
    search = str(flt.get("search") or "").strip().lower()
    risk = flt.get("risk") or ""
    cat = flt.get("category") or ""
    mid = flt.get("memberId") or ""
    for it in items:
        if mid and it["owner_member_id"] and it["owner_member_id"] != mid:
            continue
        if cat and it["category"] != cat:
            continue
        if risk == "soon" and it["status"] != "expiring_soon":
            continue
        if risk == "expired" and it["status"] != "expired":
            continue
        if risk == "attention" and it["status"] not in ("expiring_soon", "expired"):
            continue
        if risk == "low" and it["remaining_qty"] > it["low_stock_threshold"]:
            continue
        if search and search not in f"{it['drug_name']} {it['generic_name']} {it['storage_location']}".lower():
            continue
        out.append(it)
    return out


def drug_get_detail(conn, uid, item_id: str, member_id: str | None = None):
    row = conn.execute("SELECT * FROM med_box_items WHERE _id = ?", (item_id,)).fetchone()
    if not row:
        raise ValueError("该药品已移除")
    _require_family(conn, uid, row["family_id"])
    cat = conn.execute("SELECT * FROM med_drug_catalog WHERE _id = ?", (row["catalog_id"],)).fetchone() if row["catalog_id"] else None
    item = _row_to_box_item(row, cat)
    item["ddiWarning"] = _ddi_warning_for_item(conn, uid, item, member_id)
    return item


def drug_update_item(conn, uid, item_id: str, patch: dict):
    return _save_or_update_box_item(conn, uid, item_id, patch, False)


def drug_delete_item(conn, uid, item_id: str):
    row = conn.execute("SELECT * FROM med_box_items WHERE _id = ?", (item_id,)).fetchone()
    if not row:
        raise ValueError("该药品已移除")
    _require_family(conn, uid, row["family_id"])
    if conn.execute("SELECT 1 FROM med_plans WHERE box_item_id = ? LIMIT 1", (item_id,)).fetchone():
        raise ValueError("该药品已关联服药计划，请先处理计划")
    with tx(conn):
        conn.execute("DELETE FROM med_box_items WHERE _id = ?", (item_id,))
    return {"deleted": True}


# =========================
# 3. reminder-service
# =========================
def _normalize_plan_input(p: dict, prev: dict | None = None) -> dict:
    merged = {**(prev or {}), **p}
    name = str(merged.get("drug_name") or "").strip()[:100]
    unit = str(merged.get("single_dose_unit") or "").strip()[:20]
    qty = merged.get("single_dose_qty")
    if not name or not unit or not isinstance(qty, (int, float)) or qty <= 0:
        raise ValueError("请按医嘱核对药名、单次剂量和单位")
    freq = merged.get("frequency_code")
    meal = merged.get("meal_timing")
    if freq not in FREQUENCIES or meal not in MEALS:
        raise ValueError("请核对频次和服药时机")
    start_date = merged.get("start_date")
    end_date = merged.get("end_date") or ""
    if not _valid_date(start_date) or (end_date and (not _valid_date(end_date) or end_date < start_date)):
        raise ValueError("请核对起止日期")
    prn = freq == "PRN"
    raw_times = merged.get("remind_times") or []
    if not isinstance(raw_times, list) or any(not isinstance(t, str) or not CLOCK_RE.match(t) for t in raw_times):
        raise ValueError("提醒时间格式应为 HH:mm")
    times = sorted(set(raw_times))
    if prn and times:
        raise ValueError("按需服药不设定时提醒")
    if not prn and (not times or len(times) > 12):
        raise ValueError("请设置 1 至 12 个提醒时间")

    repeat_rule = merged.get("repeat_rule")
    if prn:
        repeat_rule = "as_needed"
    elif not repeat_rule or (prev and prev.get("frequency_code") == "PRN" and freq != "PRN" and "repeat_rule" not in p):
        repeat_rule = "daily"
    if repeat_rule not in ("daily", "interval_days", "weekdays", "as_needed"):
        raise ValueError("重复规则无效")

    interval_days = None
    weekdays = None
    if repeat_rule == "interval_days":
        iv = int(merged.get("interval_days") or 1)
        if iv < 1 or iv > 365:
            raise ValueError("间隔天数须为 1 到 365")
        interval_days = iv
    elif repeat_rule == "weekdays":
        wds = merged.get("weekdays") if merged.get("weekdays") is not None else [1, 2, 3, 4, 5]
        if not isinstance(wds, list) or not wds or any(not isinstance(d, int) or d < 0 or d > 6 for d in wds):
            raise ValueError("请选择有效的星期")
        weekdays = sorted(set(wds))

    status = merged.get("status") or "active"
    level = merged.get("alarm_level") or "strong"
    if status not in PLAN_STATUSES or level not in ("strong", "normal"):
        raise ValueError("计划状态或提醒等级有误")

    return {
        "family_id": merged["family_id"],
        "member_id": merged["member_id"],
        "drug_name": name,
        "box_item_id": merged.get("box_item_id") or "",
        "source": "prescription_vlm" if merged.get("source") == "prescription_vlm" else "manual",
        "single_dose_qty": float(qty),
        "single_dose_unit": unit,
        "meal_timing": meal,
        "frequency_code": freq,
        "remind_times": times,
        "repeat_rule": repeat_rule,
        "interval_days": interval_days,
        "weekdays": weekdays,
        "start_date": start_date,
        "end_date": end_date,
        "alarm_level": level,
        "status": status,
        "notes": str(merged.get("notes") or merged.get("special_notes") or "").strip()[:300],
    }


def _save_plan_tx(conn, uid: str, inp: dict) -> dict:
    prev_row = conn.execute("SELECT * FROM med_plans WHERE _id = ?", (inp["_id"],)).fetchone() if inp.get("_id") else None
    if inp.get("_id") and not prev_row:
        raise ValueError("服药计划不存在")
    prev = _row_to_plan(prev_row) if prev_row else None
    if prev:
        _require_member(conn, uid, prev["family_id"], prev["member_id"])
    norm = _normalize_plan_input(inp, prev)
    _require_member(conn, uid, norm["family_id"], norm["member_id"])
    if prev and (prev["family_id"] != norm["family_id"] or prev["member_id"] != norm["member_id"]):
        raise ValueError("不能转移计划所属成员")

    req_id = inp.get("request_id") or ""
    if not prev and req_id:
        dup = conn.execute(
            "SELECT * FROM med_plans WHERE family_id = ? AND member_id = ? AND request_id = ?",
            (norm["family_id"], norm["member_id"], req_id),
        ).fetchone()
        if dup:
            return _row_to_plan(dup)

    if norm["box_item_id"]:
        bi = conn.execute("SELECT * FROM med_box_items WHERE _id = ?", (norm["box_item_id"],)).fetchone()
        if not bi or bi["family_id"] != norm["family_id"] or (bi["owner_member_id"] and bi["owner_member_id"] != norm["member_id"]):
            raise ValueError("该药箱批次不属于所选成员或家庭")
        if bi["unit"] != norm["single_dose_unit"]:
            raise ValueError("单次剂量单位须与库存单位一致")
    elif inp.get("new_stock"):
        st = inp["new_stock"]
        new_item_id = _new_id("item")
        conn.execute(
            """
            INSERT INTO med_box_items
            (_id, family_id, owner_member_id, catalog_id, drug_name, generic_name, active_ingredients,
             cover_image, category, storage_location, expiry_date, remaining_qty, unit, low_stock_threshold, status, create_date)
            VALUES (?, ?, ?, '', ?, ?, '[]', '', '处方药', '', ?, ?, ?, 0, 'normal', ?)
            """,
            (new_item_id, norm["family_id"], norm["member_id"], norm["drug_name"], norm["drug_name"], int(st["expiry_date"]), float(st["remaining_qty"]), norm["single_dose_unit"], int(time.time() * 1000)),
        )
        norm["box_item_id"] = new_item_id

    pid = prev["_id"] if prev else _new_id("plan")
    final_req = prev["request_id"] if prev else req_id
    conn.execute(
        """
        INSERT OR REPLACE INTO med_plans
        (_id, request_id, family_id, member_id, box_item_id, drug_name, source,
         single_dose_qty, single_dose_unit, meal_timing, frequency_code, remind_times,
         repeat_rule, interval_days, weekdays, start_date, end_date, alarm_level, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            pid, final_req, norm["family_id"], norm["member_id"], norm["box_item_id"], norm["drug_name"],
            norm["source"], norm["single_dose_qty"], norm["single_dose_unit"], norm["meal_timing"],
            norm["frequency_code"], json.dumps(norm["remind_times"]), norm["repeat_rule"],
            norm["interval_days"], json.dumps(norm["weekdays"]) if norm["weekdays"] is not None else None,
            norm["start_date"], norm["end_date"], norm["alarm_level"], norm["status"], norm["notes"],
        ),
    )
    saved = _row_to_plan(conn.execute("SELECT * FROM med_plans WHERE _id = ?", (pid,)).fetchone())
    _reconcile_plan(conn, saved, date_text())
    return saved


def _plan_warning(conn, uid: str, plan: dict) -> dict:
    _, member = _require_member(conn, uid, plan["family_id"], plan["member_id"])
    ctx = _build_health_context(conn, plan["family_id"], member)
    res = evaluate_ddi_rules(ctx["active_drugs"], None, member)
    plan["ddiWarning"] = [f for f in res["findings"] if f["risk_level"] == "danger"]
    return plan


def reminder_upsert_plan(conn, uid, inp: dict):
    with tx(conn):
        saved = _save_plan_tx(conn, uid, inp)
    return _plan_warning(conn, uid, saved)


def reminder_batch_create_plans(conn, uid, plans: list):
    if not isinstance(plans, list) or not plans or len(plans) > 20:
        raise ValueError("请提交 1 至 20 个新计划")
    saved_list = []
    with tx(conn):
        for p in plans:
            saved_list.append(_save_plan_tx(conn, uid, p))
    return [_plan_warning(conn, uid, s) for s in saved_list]


def reminder_list_plans(conn, uid, family_id: str, member_id: str | None = None):
    _require_family(conn, uid, family_id)
    if member_id:
        _require_member(conn, uid, family_id, member_id)
        rows = conn.execute("SELECT * FROM med_plans WHERE family_id = ? AND member_id = ?", (family_id, member_id)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM med_plans WHERE family_id = ?", (family_id,)).fetchall()
    return [_row_to_plan(r) for r in rows]


def reminder_toggle_plan(conn, uid, plan_id: str, status: str):
    if status not in PLAN_STATUSES:
        raise ValueError("状态无效")
    row = conn.execute("SELECT * FROM med_plans WHERE _id = ?", (plan_id,)).fetchone()
    if not row:
        raise ValueError("服药计划不存在")
    _require_member(conn, uid, row["family_id"], row["member_id"])
    with tx(conn):
        conn.execute("UPDATE med_plans SET status = ? WHERE _id = ?", (status, plan_id))
        saved = _row_to_plan(conn.execute("SELECT * FROM med_plans WHERE _id = ?", (plan_id,)).fetchone())
        _reconcile_plan(conn, saved, date_text())
    return _plan_warning(conn, uid, saved)


def reminder_delete_plan(conn, uid, plan_id: str):
    row = conn.execute("SELECT * FROM med_plans WHERE _id = ?", (plan_id,)).fetchone()
    if not row:
        raise ValueError("服药计划不存在")
    _require_member(conn, uid, row["family_id"], row["member_id"])
    p = _row_to_plan(row)
    with tx(conn):
        _reconcile_plan(conn, {**p, "status": "completed"}, date_text())
        conn.execute("DELETE FROM med_plans WHERE _id = ?", (plan_id,))
    return {"deleted": True}


def reminder_get_today_schedule(conn, uid, family_id: str, member_id: str, date_str: str | None = None):
    target_date = date_str or date_text()
    if not _valid_date(target_date):
        raise ValueError("日期无效")
    plans = reminder_list_plans(conn, uid, family_id, member_id)
    today = date_text()
    if target_date <= today:
        with tx(conn):
            for p in plans:
                _reconcile_plan(conn, p, target_date, fill_only=(target_date < today))
    rows = conn.execute(
        "SELECT * FROM med_intake_logs WHERE family_id = ? AND member_id = ? AND scheduled_date = ? ORDER BY scheduled_time ASC",
        (family_id, member_id, target_date),
    ).fetchall()
    return [_row_to_log(r) for r in rows]


def reminder_get_month_history(conn, uid, family_id: str, member_id: str, month: str):
    _require_member(conn, uid, family_id, member_id)
    if not _valid_date(f"{month}-01"):
        raise ValueError("月份无效")
    rows = conn.execute(
        "SELECT * FROM med_intake_logs WHERE family_id = ? AND member_id = ? AND scheduled_date LIKE ? ORDER BY scheduled_date ASC, scheduled_time ASC",
        (family_id, member_id, f"{month}-%"),
    ).fetchall()
    return [_row_to_log(r) for r in rows]


def reminder_mark_intake(conn, uid, log_id: str, status: str, remark: str = ""):
    if status not in ("taken", "skipped"):
        raise ValueError("打卡状态无效")
    with tx(conn):
        row = conn.execute("SELECT * FROM med_intake_logs WHERE _id = ?", (log_id,)).fetchone()
        if not row:
            raise ValueError("记录已移除")
        _require_member(conn, uid, row["family_id"], row["member_id"])
        log = _row_to_log(row)
        item_row = conn.execute("SELECT * FROM med_box_items WHERE _id = ?", (log["box_item_id"],)).fetchone() if log["box_item_id"] else None
        remaining_qty = item_row["remaining_qty"] if item_row else None

        if log["status"] != status:
            if log["status"] == "missed":
                if status != "taken":
                    raise ValueError("漏服记录仅可补记已服")
                remark = " · ".join(x for x in ["补记已服", log["remark"], str(remark or "")] if x)
            elif log["status"] == "taken":
                raise ValueError("该次服药已打卡")

            now = int(time.time() * 1000)
            if status == "taken":
                if item_row:
                    if item_row["remaining_qty"] < log["single_dose_qty"]:
                        raise ValueError("登记库存不足，请先核对药箱剩余量")
                    remaining_qty = round(float(item_row["remaining_qty"]) - float(log["single_dose_qty"]), 6)
                    new_st = _item_status({"remaining_qty": remaining_qty, "expiry_date": item_row["expiry_date"]})
                    conn.execute("UPDATE med_box_items SET remaining_qty = ?, status = ? WHERE _id = ?", (remaining_qty, new_st, item_row["_id"]))
                corrected_at = now if log["status"] == "missed" else log.get("corrected_at")
                corrected_by = uid if log["status"] == "missed" else log.get("corrected_by", "")
                conn.execute(
                    "UPDATE med_intake_logs SET status='taken', actual_taken_ts=?, corrected_at=?, corrected_by=?, remark=? WHERE _id=?",
                    (now, corrected_at, corrected_by, str(remark or "")[:300], log_id),
                )
            else:
                conn.execute("UPDATE med_intake_logs SET status='skipped', remark=? WHERE _id=?", (str(remark or "")[:300], log_id))

        updated = _row_to_log(conn.execute("SELECT * FROM med_intake_logs WHERE _id = ?", (log_id,)).fetchone())
        updated["remaining_qty"] = remaining_qty
        return updated


# =========================
# 4. ai-health-service
# =========================
def _save_consult(conn, family_id: str, member_id: str, scene: str, result_json: dict, ctx: dict):
    conn.execute(
        """
        INSERT INTO med_ai_consult_logs
        (_id, family_id, member_id, scene, input_text, risk_level, result_json, context_snapshot, create_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            _new_id("consult"),
            family_id,
            member_id,
            scene,
            result_json.get("food_name") or "",
            result_json["risk_level"],
            json.dumps(result_json, ensure_ascii=False),
            json.dumps(ctx, ensure_ascii=False),
            int(time.time() * 1000),
        ),
    )


async def ai_parse_prescription(conn, uid, file_ids: list, member_id: str):
    row = conn.execute("SELECT * FROM med_members WHERE _id = ?", (member_id,)).fetchone()
    if not row:
        raise ValueError("请选择家庭成员")
    fam, _ = _require_member(conn, uid, row["family_id"], member_id)
    if not isinstance(file_ids, list) or not file_ids or len(file_ids) > 5:
        raise ValueError("请选择 1 至 5 张医嘱图片")
    for fid in file_ids:
        if not isinstance(fid, str) or not fid.startswith(f"prescription/{member_id}/{uid}/"):
            raise PermissionError("医嘱图片目录校验失败")

    data = await call_vlm_json(
        "你是临床处方转录助手。请从处方单或药袋图片中抽取每一种药品的用药计划，忽略患者身份信息，只输出 JSON。",
        '返回 JSON：{"drugs":[{"drug_name":"","single_dose_qty":1,"single_dose_unit":"片","frequency_code":"QD|BID|TID|QID|QN|PRN","meal_timing":"before_meal|after_meal|with_meal|bedtime|anytime","duration_days":7,"special_notes":""}]}',
        file_ids,
    )
    raw_drugs = data.get("drugs")
    if not isinstance(raw_drugs, list) or not raw_drugs:
        raise ValueError("未识别到可核对的医嘱，请重拍或手工建计划")

    items = drug_list_box_items(conn, uid, fam["_id"], {"memberId": member_id})
    drafts = []
    for d in raw_drugs[:20]:
        name = str(d.get("drug_name") or "").strip()
        unit = str(d.get("single_dose_unit") or "").strip()
        freq = d.get("frequency_code") if d.get("frequency_code") in FREQUENCIES else ""
        meal = d.get("meal_timing") if d.get("meal_timing") in MEALS else ""
        matched = [i for i in items if name and name in (i["generic_name"], i["drug_name"]) and unit == i["unit"]]
        qty = d.get("single_dose_qty")
        days = d.get("duration_days")
        drafts.append({
            "drug_name": name,
            "box_item_id": matched[0]["_id"] if len(matched) == 1 else "",
            "single_dose_qty": float(qty) if isinstance(qty, (int, float)) and qty > 0 else None,
            "single_dose_unit": unit,
            "frequency_code": freq,
            "meal_timing": meal,
            "duration_days": int(days) if isinstance(days, int) and days > 0 else None,
            "special_notes": str(d.get("special_notes") or "").strip(),
            "remind_times": _default_times(freq, meal),
        })
    return {"family_id": fam["_id"], "member_id": member_id, "source": "vlm", "drugs": drafts}


async def ai_run_ddi_audit(conn, uid, family_id: str, member_id: str, candidate_drug: dict | None = None):
    _, member = _require_member(conn, uid, family_id, member_id)
    ctx = _build_health_context(conn, family_id, member)
    rule_res = evaluate_ddi_rules(ctx["active_drugs"], candidate_drug, member)
    source = "rules_only"
    explanation = rule_res["headline"]

    if is_vlm_configured() and (ctx["active_drugs"] or candidate_drug):
        try:
            vlm_res = await call_vlm_json(
                "你是执业药师助手，请基于已脱敏的在服药物与规则初筛结果补充通俗临床复核意见，不得降低已知 danger 风险等级。只输出 JSON。",
                json.dumps({"context": ctx, "candidate_drug": candidate_drug, "rule_findings": rule_res["findings"]}, ensure_ascii=False)
                + '\n返回 JSON：{"risk_level":"safe|caution|danger","explanation":"一句话通俗说明","extra_findings":[{"category":"","risk_level":"caution|danger","detail":"","drugs":[],"suggestion":""}]}',
            )
            source = "vlm"
            if vlm_res.get("risk_level") in ("safe", "caution", "danger"):
                rule_res["risk_level"] = worse(rule_res["risk_level"], vlm_res["risk_level"])
            if isinstance(vlm_res.get("explanation"), str) and vlm_res["explanation"].strip():
                explanation = vlm_res["explanation"].strip()
            for ef in (vlm_res.get("extra_findings") or [])[:5]:
                if isinstance(ef, dict) and ef.get("detail"):
                    rule_res["findings"].append({
                        "code": "vlm-review",
                        "category": str(ef.get("category") or "AI 临床复核"),
                        "risk_level": ef.get("risk_level") if ef.get("risk_level") in ("caution", "danger") else "caution",
                        "detail": str(ef["detail"]),
                        "drugs": ef.get("drugs") if isinstance(ef.get("drugs"), list) else [],
                        "suggestion": str(ef.get("suggestion") or "请向医生或药师确认。"),
                    })
        except Exception:
            source = "rules_only"

    final = {**rule_res, "source": source, "explanation": explanation}
    _save_consult(conn, family_id, member_id, "ddi_check", final, ctx)
    return final


async def ai_check_food_safety(conn, uid, params: dict):
    family_id = params.get("familyId") or ""
    member_id = params.get("memberId") or ""
    file_id = params.get("fileId") or ""
    food_text = str(params.get("foodText") or "")
    _, member = _require_member(conn, uid, family_id, member_id)
    if len(food_text) > 500 or (not food_text.strip() and not file_id):
        raise ValueError("请填写食物或选择图片")
    if file_id and not file_id.startswith(f"food/{family_id}/{member_id}/{uid}/"):
        raise PermissionError("食物图片目录校验失败")

    ctx = _build_health_context(conn, family_id, member)
    clean_food = redact_pii(food_text, [member.get("nickname", "")])
    source = "rules_only"

    if file_id:
        # 拍图分析需要 VLM 识别食物内容
        vlm = await call_vlm_json(
            "你是营养与临床药师助手。请识别图片中的食物或配料表，并结合患者脱敏在服药物与慢病过敏档案判断现在是否适宜吃。只输出 JSON。",
            f"用户补充文字：{clean_food or '无'}\n脱敏健康上下文：{json.dumps(ctx, ensure_ascii=False)}\n"
            '返回 JSON：{"food_name":"","risk_level":"safe|caution|danger","headline":"","reasons":[{"source_type":"drug|condition|allergy|food","source_name":"","detail":""}],"suggestions":[""]}',
            [file_id],
        )
        source = "vlm"
        identified_name = str(vlm.get("food_name") or clean_food or "食物").strip()
        rule_check = screen_food(identified_name, ctx)
        merged_level = worse(rule_check["risk_level"], vlm.get("risk_level") if vlm.get("risk_level") in ("safe", "caution", "danger") else "caution")
        reasons = list(rule_check["reasons"]) if rule_check["risk_level"] == "danger" else []
        for r in (vlm.get("reasons") or []):
            if isinstance(r, dict) and r.get("detail"):
                reasons.append({
                    "source_type": r.get("source_type") if r.get("source_type") in ("drug", "condition", "allergy", "food") else "food",
                    "source_name": str(r.get("source_name") or identified_name),
                    "detail": str(r["detail"]),
                })
        if not reasons:
            reasons = rule_check["reasons"]
        suggestions = [str(s) for s in (vlm.get("suggestions") or []) if isinstance(s, str) and s.strip()] or rule_check["suggestions"]
        result = {
            "risk_level": merged_level,
            "food_name": identified_name,
            "headline": str(vlm.get("headline") or rule_check["headline"]),
            "reasons": reasons,
            "suggestions": suggestions,
            "disclaimer": DISCLAIMER,
            "source": source,
        }
    else:
        result = {**screen_food(clean_food, ctx), "source": source}
        if is_vlm_configured():
            try:
                vlm = await call_vlm_json(
                    "你是营养与临床药师助手。结合患者脱敏用药与慢病过敏档案，判断该食物是否适宜吃。不得降低已知 danger 风险。只输出 JSON。",
                    f"食物：{clean_food}\n脱敏健康上下文：{json.dumps(ctx, ensure_ascii=False)}\n规则初筛：{json.dumps(result, ensure_ascii=False)}\n"
                    '返回 JSON：{"risk_level":"safe|caution|danger","headline":"","reasons":[{"source_type":"drug|condition|allergy|food","source_name":"","detail":""}],"suggestions":[""]}',
                )
                result["source"] = "vlm"
                if vlm.get("risk_level") in ("safe", "caution", "danger"):
                    result["risk_level"] = worse(result["risk_level"], vlm["risk_level"])
                if vlm.get("headline"):
                    result["headline"] = str(vlm["headline"])
                if isinstance(vlm.get("reasons"), list) and vlm["reasons"]:
                    result["reasons"] = [
                        {
                            "source_type": r.get("source_type") if r.get("source_type") in ("drug", "condition", "allergy", "food") else "food",
                            "source_name": str(r.get("source_name") or clean_food),
                            "detail": str(r.get("detail") or ""),
                        }
                        for r in vlm["reasons"]
                        if isinstance(r, dict) and r.get("detail")
                    ] or result["reasons"]
                if isinstance(vlm.get("suggestions"), list) and vlm["suggestions"]:
                    result["suggestions"] = [str(s) for s in vlm["suggestions"] if isinstance(s, str) and s.strip()]
            except Exception:
                pass

    _save_consult(conn, family_id, member_id, "food_check", result, ctx)
    return result


async def ai_parse_medical_record(conn, uid, files: list, family_id: str, member_id: str):
    _, member = _require_member(conn, uid, family_id, member_id)
    if not isinstance(files, list) or not files or len(files) > 5:
        raise ValueError("请选择 1 至 5 张病历图片")
    for f in files:
        if not isinstance(f, str) or not f.startswith(f"record/{family_id}/{member_id}/{uid}/"):
            raise PermissionError("病历图片目录校验失败")
    vlm = await call_vlm_json(
        "你是病历整理助手。请从门诊病历/出院小结/检查报告中提取结构化摘要，严禁保留患者姓名、手机号、身份证号和住院号。只输出 JSON。",
        '返回 JSON：{"record_type":"outpatient|discharge|prescription|lab_report","hospital_name":"","department":"","visit_date":"YYYY-MM-DD","diagnosis_tags":[""],"ai_summary":{"findings":"","advice":""}}',
        files,
    )
    rtype = vlm.get("record_type") if vlm.get("record_type") in RECORD_TYPES else "outpatient"
    vdate = vlm.get("visit_date") if _valid_date(str(vlm.get("visit_date") or "")) else date_text()
    summary = vlm.get("ai_summary") if isinstance(vlm.get("ai_summary"), dict) else {}
    return {
        "record_type": rtype,
        "hospital_name": str(vlm.get("hospital_name") or "").strip()[:80],
        "department": str(vlm.get("department") or "").strip()[:80],
        "visit_date": vdate,
        "diagnosis_tags": [str(t).strip()[:40] for t in (vlm.get("diagnosis_tags") or []) if isinstance(t, str) and t.strip()][:20],
        "ai_summary": {
            "findings": redact_pii(str(summary.get("findings") or ""), [member.get("nickname", "")]),
            "advice": redact_pii(str(summary.get("advice") or ""), [member.get("nickname", "")]),
        },
        "images": files,
        "source": "vlm",
    }


def ai_list_records(conn, uid, family_id: str, member_id: str):
    _require_member(conn, uid, family_id, member_id)
    rows = conn.execute(
        "SELECT * FROM med_medical_records WHERE family_id = ? AND member_id = ? ORDER BY visit_date DESC, create_date DESC",
        (family_id, member_id),
    ).fetchall()
    return [_row_to_record(r) for r in rows]


def ai_save_record(conn, uid, family_id: str, member_id: str, inp: dict):
    _require_member(conn, uid, family_id, member_id)
    if inp.get("source") == "mock":
        raise ValueError("演示结果无法提交到云端")
    rtype = inp.get("record_type") or "outpatient"
    if rtype not in RECORD_TYPES:
        raise ValueError("病历类型无效")
    vdate = inp.get("visit_date") or date_text()
    if not _valid_date(vdate):
        raise ValueError("就诊日期无效")
    images = inp.get("images") or []
    if not isinstance(images, list) or len(images) > 5:
        raise ValueError("病历图片数量无效")
    tags = [str(t).strip()[:40] for t in (inp.get("diagnosis_tags") or []) if isinstance(t, str) and t.strip()][:20]
    summary = inp.get("ai_summary") if isinstance(inp.get("ai_summary"), dict) else {}
    req_id = str(inp.get("request_id") or "")

    with tx(conn):
        if not inp.get("_id") and req_id:
            dup = conn.execute(
                "SELECT * FROM med_medical_records WHERE family_id = ? AND member_id = ? AND request_id = ?",
                (family_id, member_id, req_id),
            ).fetchone()
            if dup:
                return _row_to_record(dup)
        rid = inp.get("_id") or _new_id("record")
        prior = conn.execute("SELECT * FROM med_medical_records WHERE _id = ?", (rid,)).fetchone()
        if inp.get("_id") and (not prior or prior["family_id"] != family_id or prior["member_id"] != member_id):
            raise ValueError("记录不存在或不属于当前成员")
        created = prior["create_date"] if prior else int(time.time() * 1000)
        conn.execute(
            """
            INSERT OR REPLACE INTO med_medical_records
            (_id, request_id, family_id, member_id, record_type, hospital_name, department,
             visit_date, images, diagnosis_tags, ai_summary, create_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rid, prior["request_id"] if prior else req_id, family_id, member_id, rtype,
                str(inp.get("hospital_name") or "").strip()[:80],
                str(inp.get("department") or "").strip()[:80],
                vdate, json.dumps(images), json.dumps(tags, ensure_ascii=False),
                json.dumps({"findings": str(summary.get("findings") or "")[:2000], "advice": str(summary.get("advice") or "")[:2000]}, ensure_ascii=False),
                created,
            ),
        )
    return _row_to_record(conn.execute("SELECT * FROM med_medical_records WHERE _id = ?", (rid,)).fetchone())


def ai_delete_record(conn, uid, family_id: str, member_id: str, record_id: str):
    _require_member(conn, uid, family_id, member_id)
    row = conn.execute("SELECT * FROM med_medical_records WHERE _id = ? AND family_id = ? AND member_id = ?", (record_id, family_id, member_id)).fetchone()
    if not row:
        raise ValueError("记录不存在或不属于当前成员")
    old_images = json.loads(row["images"] or "[]")
    with tx(conn):
        conn.execute("DELETE FROM med_medical_records WHERE _id = ?", (record_id,))
    # 清理不再被其他病历引用的本地原图
    for rel in old_images:
        still_used = conn.execute("SELECT 1 FROM med_medical_records WHERE images LIKE ? LIMIT 1", (f'%"{rel}"%',)).fetchone()
        if not still_used:
            p = (UPLOAD_DIR / rel.lstrip("/")).resolve()
            if str(p).startswith(str(UPLOAD_DIR.resolve())) and p.is_file():
                try:
                    p.unlink()
                except OSError:
                    pass
    return {"deleted": True}


def ai_preview_record_images(conn, uid, images: list):
    if not isinstance(images, list):
        return []
    urls = []
    for rel in images[:5]:
        if not isinstance(rel, str):
            continue
        if rel.startswith(("http://", "https://", "data:")):
            urls.append(rel)
            continue
        parts = rel.lstrip("/").split("/")
        if len(parts) >= 4 and parts[0] == "record":
            _require_member(conn, uid, parts[1], parts[2])
            tok = sign_file_token(rel.lstrip("/"), ttl_seconds=600)
            urls.append(f"{PUBLIC_BASE_URL}/api/files/{tok}/{rel.lstrip('/')}")
    return urls


def ai_list_vitals(conn, uid, family_id: str, member_id: str):
    _require_member(conn, uid, family_id, member_id)
    rows = conn.execute(
        "SELECT * FROM med_vitals_logs WHERE family_id = ? AND member_id = ? ORDER BY measured_at DESC",
        (family_id, member_id),
    ).fetchall()
    return [_row_to_vital(r) for r in rows]


def ai_add_vital(conn, uid, family_id: str, member_id: str, inp: dict):
    _require_member(conn, uid, family_id, member_id)
    norm = normalize_vital(inp)
    req_id = str(inp.get("request_id") or "")
    with tx(conn):
        if req_id:
            dup = conn.execute(
                "SELECT * FROM med_vitals_logs WHERE family_id = ? AND member_id = ? AND request_id = ?",
                (family_id, member_id, req_id),
            ).fetchone()
            if dup:
                return _row_to_vital(dup)
        vid = _new_id("vital")
        conn.execute(
            """
            INSERT INTO med_vitals_logs
            (_id, request_id, family_id, member_id, vital_type, values_json, level, measured_at, remark)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (vid, req_id, family_id, member_id, norm["vital_type"], json.dumps(norm["values"], ensure_ascii=False), norm["level"], norm["measured_at"], norm["remark"]),
        )
    return _row_to_vital(conn.execute("SELECT * FROM med_vitals_logs WHERE _id = ?", (vid,)).fetchone())


def ai_delete_vital(conn, uid, family_id: str, member_id: str, vital_id: str):
    _require_member(conn, uid, family_id, member_id)
    row = conn.execute("SELECT 1 FROM med_vitals_logs WHERE _id = ? AND family_id = ? AND member_id = ?", (vital_id, family_id, member_id)).fetchone()
    if not row:
        raise ValueError("记录不存在或不属于当前成员")
    with tx(conn):
        conn.execute("DELETE FROM med_vitals_logs WHERE _id = ?", (vital_id,))
    return {"deleted": True}


def ai_list_consults(conn, uid, family_id: str, member_id: str, scene: str | None = None):
    _require_member(conn, uid, family_id, member_id)
    if scene and scene not in ("food_check", "ddi_check"):
        raise ValueError("无效的咨询分类")
    if scene:
        rows = conn.execute(
            "SELECT * FROM med_ai_consult_logs WHERE family_id = ? AND member_id = ? AND scene = ? ORDER BY create_date DESC LIMIT 30",
            (family_id, member_id, scene),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM med_ai_consult_logs WHERE family_id = ? AND member_id = ? ORDER BY create_date DESC LIMIT 30",
            (family_id, member_id),
        ).fetchall()
    return [_row_to_consult(r) for r in rows]


def ai_generate_visit_summary(conn, uid, family_id: str, member_id: str, days: int = 30):
    _, member = _require_member(conn, uid, family_id, member_id)
    days = max(1, min(365, int(days or 30)))
    now_ms = int(time.time() * 1000)
    until_str = date_text(now_ms)
    from_str = date_text(now_ms - (days - 1) * DAY_MS)
    ctx = _build_health_context(conn, family_id, member)

    plans = reminder_list_plans(conn, uid, family_id, member_id)
    logs = [
        _row_to_log(r)
        for r in conn.execute(
            "SELECT * FROM med_intake_logs WHERE family_id = ? AND member_id = ? AND scheduled_date >= ? AND scheduled_date <= ?",
            (family_id, member_id, from_str, until_str),
        ).fetchall()
    ]
    taken = sum(1 for l in logs if l["status"] == "taken")
    log_keys = {(l["plan_id"], l["scheduled_date"], l["scheduled_time"]) for l in logs}
    inferred = 0
    for offset in range(days):
        d = date_text(now_ms - offset * DAY_MS)
        for p in plans:
            for t in _due_times(p, d):
                if (p["_id"], d, t) not in log_keys:
                    inferred += 1
    due = len(logs) + inferred
    percent = round(100 * taken / due) if due else 0

    records = ai_list_records(conn, uid, family_id, member_id)[:5]
    since_ms = now_ms - days * DAY_MS
    vitals = [
        _row_to_vital(r)
        for r in conn.execute(
            "SELECT * FROM med_vitals_logs WHERE family_id = ? AND member_id = ? AND measured_at >= ? AND level != 'normal' ORDER BY measured_at DESC LIMIT 10",
            (family_id, member_id, since_ms),
        ).fetchall()
    ]
    return {
        "days": days,
        "from": from_str,
        "until": until_str,
        "patient": {
            "age_band": ctx["age_band"],
            "gender": ctx["gender"],
            "blood_type": member.get("blood_type") or "",
            "chronic_diseases": ctx["chronic_diseases"],
            "allergies": ctx["allergies"],
            "special_status": ctx["special_status"],
        },
        "active_drugs": ctx["active_drugs"],
        "adherence": {"taken": taken, "due": due, "inferred": inferred, "percent": percent},
        "abnormal_vitals": vitals,
        "records": [
            {
                "visit_date": r["visit_date"],
                "hospital_name": r["hospital_name"],
                "department": r["department"],
                "diagnosis_tags": r["diagnosis_tags"],
                "ai_summary": r["ai_summary"],
            }
            for r in records
        ],
        "disclaimer": DISCLAIMER,
    }


def run_periodic_maintenance(conn):
    """后台轻量巡检：自动更新药箱效期状态，并将超 30 分钟未打卡流水标记 missed"""
    now_ms = int(time.time() * 1000)
    today = date_text(now_ms)
    with tx(conn):
        for r in conn.execute("SELECT _id, remaining_qty, expiry_date, status FROM med_box_items").fetchall():
            st = _item_status({"remaining_qty": r["remaining_qty"], "expiry_date": r["expiry_date"]})
            if st != r["status"]:
                conn.execute("UPDATE med_box_items SET status = ? WHERE _id = ?", (st, r["_id"]))
        for r in conn.execute("SELECT * FROM med_plans WHERE status = 'active'").fetchall():
            _reconcile_plan(conn, _row_to_plan(r), today, fill_only=True)
        cutoff = now_ms - 30 * 60_000
        conn.execute("UPDATE med_intake_logs SET status = 'missed' WHERE status = 'pending' AND scheduled_ts <= ?", (cutoff,))


RPC_TABLE = {
    "family-service": {
        "getServiceMode": (family_get_service_mode, False),
        "getFamilyBootstrap": (family_get_bootstrap, True),
        "createOrJoinFamily": (family_create_or_join, True),
        "regenerateInviteCode": (family_regenerate_invite_code, True),
        "listMembers": (family_list_members, True),
        "upsertMemberProfile": (family_upsert_member, True),
        "updateMemberGuardians": (family_update_guardians, True),
        "deleteMember": (family_delete_member, True),
        "bindPushClientId": (family_bind_push_cid, True),
        "unbindPushClientId": (family_unbind_push_cid, True),
        "issuePushTransferChallenge": (family_issue_push_transfer, True),
        "openGuardianLog": (family_open_guardian_log, True),
    },
    "drug-service": {
        "lookupByBarcode": (drug_lookup_by_barcode, True),
        "searchDrugCatalog": (search_catalog, True),
        "recognizeDrugImage": (drug_recognize_image, True),
        "saveBoxItem": (drug_save_box_item, True),
        "listBoxItems": (drug_list_box_items, True),
        "getBoxItemDetail": (drug_get_detail, True),
        "updateBoxItem": (drug_update_item, True),
        "deleteBoxItem": (drug_delete_item, True),
    },
    "reminder-service": {
        "batchCreatePlans": (reminder_batch_create_plans, True),
        "upsertPlan": (reminder_upsert_plan, True),
        "listPlans": (reminder_list_plans, True),
        "togglePlanStatus": (reminder_toggle_plan, True),
        "deletePlan": (reminder_delete_plan, True),
        "getTodaySchedule": (reminder_get_today_schedule, True),
        "getMonthHistory": (reminder_get_month_history, True),
        "markIntakeStatus": (reminder_mark_intake, True),
    },
    "ai-health-service": {
        "parsePrescription": (ai_parse_prescription, True),
        "runDdiAudit": (ai_run_ddi_audit, True),
        "checkFoodSafety": (ai_check_food_safety, True),
        "parseMedicalRecord": (ai_parse_medical_record, True),
        "listMedicalRecords": (ai_list_records, True),
        "saveMedicalRecord": (ai_save_record, True),
        "deleteMedicalRecord": (ai_delete_record, True),
        "previewRecordImages": (ai_preview_record_images, True),
        "listVitals": (ai_list_vitals, True),
        "addVitalLog": (ai_add_vital, True),
        "deleteVitalLog": (ai_delete_vital, True),
        "listConsultLogs": (ai_list_consults, True),
        "generateVisitSummary": (ai_generate_visit_summary, True),
    },
}

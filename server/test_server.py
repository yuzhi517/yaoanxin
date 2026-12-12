import os
import secrets
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

# 隔离测试数据库与上传目录
TMP_DIR = Path(tempfile.mkdtemp(prefix="yaoanxin_test_"))
os.environ["DATA_DIR"] = str(TMP_DIR / "data")
os.environ["UPLOAD_DIR"] = str(TMP_DIR / "uploads")
os.environ["VLM_API_KEY"] = ""
os.environ["JISU_APPKEY"] = ""
os.environ["BARCODE_API_URL"] = ""
os.environ["BARCODE_API_KEY"] = ""
os.environ["MXNZP_APP_ID"] = ""
os.environ["MXNZP_APP_SECRET"] = ""

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi.testclient import TestClient  # noqa: E402
from main import app  # noqa: E402
from barcode_client import SHOWAPI_DRUG_URL  # noqa: E402
from db import connect, init_db, valid_ean13  # noqa: E402
from box_ocr import match_label  # noqa: E402
import httpx  # noqa: E402


def rpc(client: TestClient, token: str, service: str, method: str, *args):
    res = client.post(
        f"/api/rpc/{service}/{method}",
        headers={"Authorization": f"Bearer {token}"},
        json={"args": list(args)},
    )
    return res.status_code, res.json()


def run_tests():
    with TestClient(app) as client:
        # 1. Only shared directory entries count, even after re-initialization.
        h = client.get("/health").json()
        assert h["ok"] is True
        assert h["catalog_count"] > h["barcode_count"] >= 22, h
        assert h["vlm_configured"] is False
        init_db()
        conn = connect()
        try:
            for row in conn.execute("SELECT barcode FROM public_drug_catalog WHERE barcode IS NOT NULL"):
                assert valid_ean13(row[0])
            conn.execute("""INSERT INTO med_drug_catalog (_id, barcode, generic_name, source, update_date)
                            VALUES ('old', '6900000000014', '旧的模拟药', 'seed', 0),
                                   ('private', 'manual:private', '私有快照', 'manual', 0)""")
            assert client.get("/health").json() == h
            assert match_label(conn, "通用名称：布 洛 芬 缓 释 胶 囊")["drug"]["generic_name"] == "布洛芬缓释胶囊"
            for label in ("", "私有快照", "感冒灵颗粒\n国药准字H10900089", "布洛芬缓释胶囊\n蒙脱石散"):
                try:
                    match_label(conn, label)
                except ValueError:
                    continue
                raise AssertionError("空白、私有或矛盾的文本不能匹配")
        finally:
            conn.close()

        # 2. Register & Login 2 users
        r1 = client.post("/api/auth/register", json={"username": "alice", "password": secrets.token_hex(12)})
        assert r1.status_code == 200, r1.text
        tok1 = r1.json()["token"]
        uid1 = r1.json()["uid"]

        r2 = client.post("/api/auth/register", json={"username": "bob", "password": secrets.token_hex(12)})
        assert r2.status_code == 200, r2.text
        tok2 = r2.json()["token"]
        uid2 = r2.json()["uid"]

        # 3. Bootstrap family & invite code single-use + rate-limit
        st, boot = rpc(client, tok1, "family-service", "getFamilyBootstrap")
        assert st == 200 and boot["ok"]
        fam = boot["data"]["family"]
        fid = fam["_id"]
        mid = boot["data"]["members"][0]["_id"]
        invite = fam["invite_code"]

        st, joined = rpc(client, tok2, "family-service", "createOrJoinFamily", {"invite_code": invite})
        assert st == 200 and joined["data"]["family"]["_id"] == fid
        # Same invite code cannot be reused
        st_reuse, _ = rpc(client, tok2, "family-service", "createOrJoinFamily", {"invite_code": invite})
        assert st_reuse == 400

        # 4. Push CID cross-account protection & transfer challenge
        assert rpc(client, tok1, "family-service", "bindPushClientId", "device-cid-1")[0] == 200
        assert rpc(client, tok2, "family-service", "bindPushClientId", "device-cid-1")[0] == 403
        st_ch, ch_res = rpc(client, tok1, "family-service", "issuePushTransferChallenge", "device-cid-1", uid2)
        assert st_ch == 200
        assert rpc(client, tok2, "family-service", "bindPushClientId", "device-cid-1", ch_res["data"]["challenge"])[0] == 200

        # 5. Real package codes, private snapshot isolation, optional provider contract.
        st, b1 = rpc(client, tok1, "drug-service", "lookupByBarcode", "6913991300322")
        assert st == 200 and b1["data"]["drug"]["generic_name"] == "布洛芬缓释胶囊"
        assert b1["data"]["drug"]["spec"] == "0.3g*20粒"
        for code in ("6900000000014", "6924147610018", "6913991300321", "6999999999999"):
            st, b3 = rpc(client, tok1, "drug-service", "lookupByBarcode", code)
            assert st == 200 and b3["data"].get("needImageFallback") is True
        assert rpc(client, "", "drug-service", "searchDrugCatalog", "布洛芬")[0] == 401
        def search(query):
            return rpc(client, tok1, "drug-service", "searchDrugCatalog", query)[1]["data"]["items"]
        assert not search("私有快照") and not search("旧的模拟药") and not search("%%")
        assert search("6913991300322")[0]["barcode"] == "6913991300322"
        assert search("布洛芬") and search("芬必得")
        assert {r["barcode"] for r in search("h10900089") if r["barcode"]} == {"6913991300322", "6913991301572"}
        registration = next(r for r in search("维生素C片") if not r["barcode"])
        with patch("barcode_client.JISU_APPKEY", "test-only"), patch("httpx.AsyncClient.get") as get:
            code = "6901234567892"
            for returned in ("6913991300322", code):
                get.return_value = httpx.Response(200, json={"status": "0", "result": {
                    "barcode": returned, "name": "测试品名", "approval_num": "示例"}})
                data = rpc(client, tok1, "drug-service", "lookupByBarcode", code)[1]["data"]
                if returned != code:
                    assert data["needImageFallback"]
                else:
                    assert data["drug"]["source"] == "jisu" and data["drug"]["active_ingredients"] == []
            assert get.call_count == 2

        with patch("barcode_client.BARCODE_API_URL", SHOWAPI_DRUG_URL), \
                patch("barcode_client.BARCODE_API_KEY", "test-only"), patch("httpx.AsyncClient.get") as get:
            def lookup(value):
                return rpc(client, tok1, "drug-service", "lookupByBarcode", value)[1]["data"]

            assert lookup("6913991300322")["source"] == "catalog"
            assert lookup("6913991300321")["needImageFallback"]
            assert lookup("4006381333931")["needImageFallback"]
            get.assert_not_called()
            code = "6901234567892"
            product = {"code": code, "name": "测试品名", "approval": "国药准字H12345678",
                       "manuName": "示例厂家", "trademark": "示例品牌", "spec": "示例规格",
                       "type": "药品", "ret_code": 0, "dosage": "不要自动填用法", "basis": "不要自动填成分"}
            for bad in ({"showapi_res_code": -1, "showapi_res_body": product},
                        {"showapi_res_code": 0, "showapi_res_body": None},
                        *({"showapi_res_code": 0, "showapi_res_body": {**product, **changes}}
                          for changes in ({"ret_code": 1}, {"type": "非药品"}, {"approval": "化妆品备案号"},
                                          {"code": "6913991300322"}, {"name": ""}))):
                get.return_value = httpx.Response(200, json=bad)
                assert lookup(code)["needImageFallback"]
            get.return_value = httpx.Response(200, json={"showapi_res_code": 0, "showapi_res_body": product})
            draft = lookup(code)["drug"]
            get.assert_called_with(SHOWAPI_DRUG_URL, params={"code": code},
                                   headers={"Authorization": "APPCODE test-only"})
            assert draft["approval_no"] == product["approval"] and draft["barcode"] == code
            assert draft["manufacturer"] == "示例厂家" and draft["brand_name"] == "示例品牌"
            assert draft["source"] == "showapi" and not draft["active_ingredients"] and not draft.get("usage_dosage")
            assert not search(code) and not search("测试品名")
            get.side_effect = httpx.ReadTimeout("timeout")
            assert lookup(code)["needImageFallback"]

        # 6. Box item CRUD + optimistic stock lock
        exp_ts = int(time.time() * 1000) + 120 * 86_400_000
        payload = {"family_id": fid, "generic_name": registration["generic_name"], "category": "常用药",
                   "remaining_qty": 1, "unit": "盒", "expiry_date": exp_ts, "spec": "核对后的包装",
                   "catalog_id": registration["catalog_id"], "request_id": "catalog-item-001"}
        st, added = rpc(client, tok1, "drug-service", "saveBoxItem", payload)
        assert st == 200 and added["data"]["approval_no"] == registration["approval_no"], added
        assert added["data"]["spec"] == payload["spec"] and client.get("/health").json() == h
        assert rpc(client, tok1, "drug-service", "saveBoxItem",
                   {**payload, "catalog_id": "private", "request_id": "reject-item-002"})[0] == 400
        st, saved = rpc(client, tok1, "drug-service", "saveBoxItem", {
            "family_id": fid,
            "owner_member_id": mid,
            "generic_name": "硝苯地平控释片",
            "drug_name": "拜新同",
            "active_ingredients": ["硝苯地平"],
            "category": "慢病药",
            "storage_location": "客厅药箱",
            "expiry_date": exp_ts,
            "remaining_qty": 10,
            "unit": "片",
            "low_stock_threshold": 2,
            "request_id": "req-box-0001",
        })
        assert st == 200, saved
        item_id = saved["data"]["_id"]

        # Update storage without clobbering qty
        st, upd = rpc(client, tok1, "drug-service", "updateBoxItem", item_id, {"storage_location": "卧室"})
        assert st == 200 and upd["data"]["remaining_qty"] == 10 and upd["data"]["storage_location"] == "卧室"
        # Wrong expected_remaining_qty rejected
        assert rpc(client, tok1, "drug-service", "updateBoxItem", item_id, {"remaining_qty": 5, "expected_remaining_qty": 8})[0] == 400

        # 7. Plan interval preservation + intake deduction idempotency
        from ddi_engine import date_text
        today = date_text()
        st, plan = rpc(client, tok1, "reminder-service", "upsertPlan", {
            "family_id": fid,
            "member_id": mid,
            "box_item_id": item_id,
            "drug_name": "硝苯地平控释片",
            "single_dose_qty": 1,
            "single_dose_unit": "片",
            "frequency_code": "QD",
            "meal_timing": "after_meal",
            "remind_times": ["08:30"],
            "repeat_rule": "interval_days",
            "interval_days": 2,
            "start_date": today,
            "request_id": "req-plan-0001",
        })
        assert st == 200 and plan["data"]["repeat_rule"] == "interval_days" and plan["data"]["interval_days"] == 2
        plan_id = plan["data"]["_id"]
        st, plan2 = rpc(client, tok1, "reminder-service", "upsertPlan", {"_id": plan_id, "notes": "改个备注"})
        assert st == 200 and plan2["data"]["repeat_rule"] == "interval_days" and plan2["data"]["interval_days"] == 2

        st, logs = rpc(client, tok1, "reminder-service", "getTodaySchedule", fid, mid, today)
        assert st == 200 and len(logs["data"]) == 1
        log_id = logs["data"][0]["_id"]

        st, m1 = rpc(client, tok1, "reminder-service", "markIntakeStatus", log_id, "taken", "")
        assert st == 200 and m1["data"]["remaining_qty"] == 9
        # Idempotent repeat taken does NOT double-deduct
        st, m2 = rpc(client, tok1, "reminder-service", "markIntakeStatus", log_id, "taken", "")
        assert st == 200 and m2["data"]["remaining_qty"] == 9

        # 8. DDI hardening tests (Nitrate+PDE5, Acetaminophen 0.5g vs 500mg, Food Grapefruit vs Nifedipine)
        st, food = rpc(client, tok1, "ai-health-service", "checkFoodSafety", {
            "familyId": fid, "memberId": mid, "foodText": "西柚汁"
        })
        assert st == 200 and food["data"]["risk_level"] == "danger", food

        from ddi_engine import evaluate_ddi_rules
        assert evaluate_ddi_rules([{"drug_name": "硝酸甘油"}], {"drug_name": "伐地那非"})["risk_level"] == "danger"
        assert evaluate_ddi_rules(
            [{"drug_name": "甲", "active_ingredients": ["对乙酰氨基酚 0.5g"]}],
            {"drug_name": "乙", "active_ingredients": ["对乙酰氨基酚 500mg"]},
        )["risk_level"] == "danger"

        # 9. Vitals & medical record & 30-day visit summary
        st, bp = rpc(client, tok1, "ai-health-service", "addVitalLog", fid, mid, {
            "vital_type": "blood_pressure", "values": {"systolic": 148, "diastolic": 94}
        })
        assert st == 200 and bp["data"]["level"] == "high"
        st, summary = rpc(client, tok1, "ai-health-service", "generateVisitSummary", fid, mid, 30)
        assert st == 200 and summary["data"]["adherence"]["taken"] == 1 and len(summary["data"]["abnormal_vitals"]) == 1

        # 10. Invalid photos, scope checks and optional real OCR (synthetic label only).
        up = client.post(
            "/api/upload",
            headers={"Authorization": f"Bearer {tok1}"},
            data={"folder": f"drug-box/{fid}/{uid1}"},
            files={"file": ("box.jpg", b"\xff\xd8\xff\xe0test", "image/jpeg")},
        )
        assert up.status_code == 200, up.text
        st_vlm, vlm_err = rpc(client, tok1, "drug-service", "recognizeDrugImage", up.json()["fileID"], fid)
        assert st_vlm == (400 if h["ocr_configured"] else 503), vlm_err
        assert rpc(client, tok2, "drug-service", "recognizeDrugImage", up.json()["fileID"], fid)[0] == 403
        assert rpc(client, tok1, "drug-service", "recognizeDrugImage", f"drug-box/{fid}/{uid1}/../x.png", fid)[0] == 403
        if os.environ.get("OCR_TEST_IMAGE"):
            assert h["ocr_configured"]
            photo = client.post("/api/upload", headers={"Authorization": f"Bearer {tok1}"},
                data={"folder": f"drug-box/{fid}/{uid1}"},
                files={"file": ("label.png", Path(os.environ["OCR_TEST_IMAGE"]).read_bytes(), "image/png")})
            st, result = rpc(client, tok1, "drug-service", "recognizeDrugImage", photo.json()["fileID"], fid)
            assert st == 200, result
            draft = result["data"]
            assert draft["source"] == "ocr" and draft["drug"]["generic_name"] == "布洛芬缓释胶囊"
            assert draft["drug"]["approval_no"] == "国药准字H10900089"
            assert not draft["drug"].get("spec") and not draft["drug"].get("expiry_date")
            print("OCR smoke test passed")

    print("ALL SERVER TESTS PASSED!")


if __name__ == "__main__":
    run_tests()

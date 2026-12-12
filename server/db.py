import hashlib
import csv
import sqlite3
import time
from contextlib import contextmanager
from config import BASE_DIR, DB_PATH


def stable_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


@contextmanager
def tx(conn: sqlite3.Connection):
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def init_db():
    conn = connect()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                uid TEXT PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                current_family_id TEXT DEFAULT '',
                push_client_id TEXT DEFAULT '',
                elder_mode INTEGER DEFAULT 0,
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_users_push_cid ON users(push_client_id);

            CREATE TABLE IF NOT EXISTS med_families (
                _id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                owner_uid TEXT NOT NULL,
                invite_code TEXT UNIQUE,
                invite_expires_at INTEGER DEFAULT 0,
                member_uids TEXT NOT NULL,
                expiry_notice_day TEXT DEFAULT '',
                create_date INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS med_members (
                _id TEXT PRIMARY KEY,
                family_id TEXT NOT NULL,
                linked_uid TEXT DEFAULT '',
                guardian_uids TEXT NOT NULL DEFAULT '[]',
                nickname TEXT NOT NULL,
                avatar TEXT DEFAULT '',
                relation TEXT DEFAULT '其他',
                managed INTEGER DEFAULT 0,
                gender TEXT DEFAULT '',
                birth_date TEXT DEFAULT '',
                height_cm REAL,
                weight_kg REAL,
                blood_type TEXT DEFAULT '',
                chronic_diseases TEXT NOT NULL DEFAULT '[]',
                allergies TEXT NOT NULL DEFAULT '[]',
                special_status TEXT NOT NULL DEFAULT '[]'
            );
            CREATE INDEX IF NOT EXISTS idx_members_family ON med_members(family_id, _id);

            CREATE TABLE IF NOT EXISTS med_drug_catalog (
                _id TEXT PRIMARY KEY,
                barcode TEXT UNIQUE,
                approval_no TEXT DEFAULT '',
                generic_name TEXT NOT NULL,
                brand_name TEXT DEFAULT '',
                spec TEXT DEFAULT '',
                dosage_form TEXT DEFAULT '',
                manufacturer TEXT DEFAULT '',
                otc_type TEXT DEFAULT '',
                active_ingredients TEXT NOT NULL DEFAULT '[]',
                indications TEXT DEFAULT '',
                usage_dosage TEXT DEFAULT '',
                contraindications TEXT DEFAULT '',
                food_warnings TEXT NOT NULL DEFAULT '[]',
                source TEXT DEFAULT 'seed',
                update_date INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS med_box_items (
                _id TEXT PRIMARY KEY,
                family_id TEXT NOT NULL,
                owner_member_id TEXT DEFAULT '',
                catalog_id TEXT DEFAULT '',
                drug_name TEXT NOT NULL,
                generic_name TEXT NOT NULL,
                active_ingredients TEXT NOT NULL DEFAULT '[]',
                cover_image TEXT DEFAULT '',
                category TEXT NOT NULL,
                storage_location TEXT DEFAULT '',
                expiry_date INTEGER NOT NULL,
                opened_expiry_days INTEGER,
                remaining_qty REAL NOT NULL,
                unit TEXT NOT NULL,
                low_stock_threshold REAL NOT NULL DEFAULT 0,
                status TEXT DEFAULT 'normal',
                plan_link_revision INTEGER DEFAULT 0,
                create_date INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_box_family_expiry ON med_box_items(family_id, expiry_date);

            CREATE TABLE IF NOT EXISTS med_plans (
                _id TEXT PRIMARY KEY,
                request_id TEXT DEFAULT '',
                family_id TEXT NOT NULL,
                member_id TEXT NOT NULL,
                box_item_id TEXT DEFAULT '',
                drug_name TEXT NOT NULL,
                source TEXT DEFAULT 'manual',
                single_dose_qty REAL NOT NULL,
                single_dose_unit TEXT NOT NULL,
                meal_timing TEXT NOT NULL,
                frequency_code TEXT NOT NULL,
                remind_times TEXT NOT NULL DEFAULT '[]',
                repeat_rule TEXT NOT NULL DEFAULT 'daily',
                interval_days INTEGER,
                weekdays TEXT,
                start_date TEXT NOT NULL,
                end_date TEXT DEFAULT '',
                alarm_level TEXT DEFAULT 'strong',
                status TEXT DEFAULT 'active',
                notes TEXT DEFAULT '',
                guardian_schedule_date TEXT DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_plans_scope ON med_plans(family_id, member_id, status);

            CREATE TABLE IF NOT EXISTS med_intake_logs (
                _id TEXT PRIMARY KEY,
                family_id TEXT NOT NULL,
                member_id TEXT NOT NULL,
                plan_id TEXT NOT NULL,
                drug_name TEXT NOT NULL,
                box_item_id TEXT DEFAULT '',
                single_dose_qty REAL NOT NULL,
                single_dose_unit TEXT NOT NULL,
                meal_timing TEXT NOT NULL,
                scheduled_date TEXT NOT NULL,
                scheduled_time TEXT NOT NULL,
                scheduled_ts INTEGER NOT NULL,
                actual_taken_ts INTEGER,
                status TEXT NOT NULL DEFAULT 'pending',
                guardian_notified INTEGER DEFAULT 0,
                corrected_at INTEGER,
                corrected_by TEXT DEFAULT '',
                remark TEXT DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_logs_scope_date ON med_intake_logs(family_id, member_id, scheduled_date);
            CREATE INDEX IF NOT EXISTS idx_logs_missed ON med_intake_logs(status, guardian_notified, scheduled_ts);

            CREATE TABLE IF NOT EXISTS med_medical_records (
                _id TEXT PRIMARY KEY,
                request_id TEXT DEFAULT '',
                family_id TEXT NOT NULL,
                member_id TEXT NOT NULL,
                record_type TEXT NOT NULL,
                hospital_name TEXT DEFAULT '',
                department TEXT DEFAULT '',
                visit_date TEXT NOT NULL,
                images TEXT NOT NULL DEFAULT '[]',
                diagnosis_tags TEXT NOT NULL DEFAULT '[]',
                ai_summary TEXT NOT NULL DEFAULT '{}',
                create_date INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_records_scope ON med_medical_records(family_id, member_id);

            CREATE TABLE IF NOT EXISTS med_vitals_logs (
                _id TEXT PRIMARY KEY,
                request_id TEXT DEFAULT '',
                family_id TEXT NOT NULL,
                member_id TEXT NOT NULL,
                vital_type TEXT NOT NULL,
                values_json TEXT NOT NULL,
                level TEXT NOT NULL,
                measured_at INTEGER NOT NULL,
                remark TEXT DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_vitals_scope ON med_vitals_logs(family_id, member_id, measured_at);

            CREATE TABLE IF NOT EXISTS med_ai_consult_logs (
                _id TEXT PRIMARY KEY,
                family_id TEXT NOT NULL,
                member_id TEXT NOT NULL,
                scene TEXT NOT NULL,
                input_text TEXT DEFAULT '',
                risk_level TEXT NOT NULL,
                result_json TEXT NOT NULL,
                context_snapshot TEXT NOT NULL DEFAULT '{}',
                create_date INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_consults_scope ON med_ai_consult_logs(family_id, member_id, create_date);

            CREATE TABLE IF NOT EXISTS invite_rate_limits (
                uid TEXT PRIMARY KEY,
                failures_json TEXT NOT NULL DEFAULT '[]',
                locked_until INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS push_transfer_challenges (
                challenge TEXT PRIMARY KEY,
                cid TEXT NOT NULL,
                from_uid TEXT NOT NULL,
                target_uid TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                used INTEGER DEFAULT 0
            );
            """
        )

        # 旧演示条目和家庭手填快照仍可回看，但不可被公共搜索或扫码命中。
        conn.execute("""
            CREATE VIEW IF NOT EXISTS public_drug_catalog AS
            SELECT * FROM med_drug_catalog
            WHERE source IN ('registration_2022', 'package', 'barcode_api', 'mxnzp_api')
        """)
        with tx(conn):
            _load_directory(conn, "barcodes.csv", "package")
            _load_directory(conn, "registrations.csv", "registration_2022")
    finally:
        conn.close()


def valid_ean13(code: str) -> bool:
    return (len(code) == 13 and code.isascii() and code.isdigit() and len(set(code)) > 1
            and sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(code)) % 10 == 0)


def _load_directory(conn, filename, source):
    now = int(time.time() * 1000)
    with (BASE_DIR / filename).open(encoding="utf-8-sig", newline="") as stream:
        for item in csv.DictReader(stream):
            code = item.get("barcode")
            if source == "package" and not valid_ean13(code or ""):
                raise ValueError("目录中的商品条码校验失败")
            # 同一个批准文号可以有多种包装。登记记录不填条码，SQLite 允许多个 NULL。
            key = ("barcode:" + code) if code else ("approval:" + item["approval_no"])
            conn.execute("""
                INSERT OR IGNORE INTO med_drug_catalog
                (_id, barcode, approval_no, generic_name, brand_name, spec, manufacturer, source, update_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (stable_hash(key), code, item["approval_no"], item["generic_name"],
                  item.get("brand_name", ""), item.get("spec", ""), item["manufacturer"], source, now))

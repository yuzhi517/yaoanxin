import asyncio
import inspect
import re
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from auth import create_token, hash_password, verify_file_token, verify_password, verify_token
from config import HOST, PORT, UPLOAD_DIR, VLM_PROVIDER, configured_barcode_providers, is_vlm_configured
from db import connect, init_db, tx
import box_ocr
from services import RPC_TABLE, run_periodic_maintenance


async def _maintenance_loop():
    while True:
        try:
            conn = connect()
            try:
                run_periodic_maintenance(conn)
            finally:
                conn.close()
        except Exception:
            pass
        await asyncio.sleep(600)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    task = asyncio.create_task(_maintenance_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="药安心后端服务", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AuthBody(BaseModel):
    username: str
    password: str


class RpcBody(BaseModel):
    args: list = []


def _extract_uid(authorization: str | None) -> str | None:
    if not authorization:
        return None
    token = authorization.replace("Bearer ", "", 1).strip() if authorization.startswith("Bearer ") else authorization.strip()
    payload = verify_token(token)
    return payload["uid"] if payload else None


@app.get("/health")
def health():
    conn = connect()
    try:
        catalog_count, barcode_count = conn.execute(
            "SELECT COUNT(*), COUNT(barcode) FROM public_drug_catalog").fetchone()
    finally:
        conn.close()
    return {
        "ok": True,
        "service": "yaoanxin-backend",
        "vlm_provider": VLM_PROVIDER,
        "vlm_configured": is_vlm_configured(),
        "barcode_providers": configured_barcode_providers(),
        "catalog_count": catalog_count,
        "barcode_count": barcode_count,
        "ocr_configured": box_ocr.configured(),
    }


@app.post("/api/auth/register")
def register(body: AuthBody):
    username = body.username.strip()
    password = body.password
    if not re.match(r"^[a-zA-Z0-9_\u4e00-\u9fa5]{2,32}$", username):
        raise HTTPException(status_code=400, detail="账号须为 2 至 32 位中文、字母、数字或下划线")
    if len(password) < 6 or len(password) > 64:
        raise HTTPException(status_code=400, detail="密码长度须为 6 至 64 位")
    conn = connect()
    try:
        if conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
            raise HTTPException(status_code=409, detail="该账号已存在，请直接登录")
        uid = "u-" + secrets.token_hex(8)
        now = int(time.time() * 1000)
        with tx(conn):
            conn.execute(
                "INSERT INTO users (uid, username, password_hash, created_at) VALUES (?, ?, ?, ?)",
                (uid, username, hash_password(password), now),
            )
        token, expired = create_token(uid, username)
        return {"uid": uid, "username": username, "token": token, "tokenExpired": expired}
    finally:
        conn.close()


@app.post("/api/auth/login")
def login(body: AuthBody):
    username = body.username.strip()
    password = body.password
    if not username or not password:
        raise HTTPException(status_code=400, detail="请填写账号和密码")
    conn = connect()
    try:
        user = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if not user or not verify_password(password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="账号或密码错误")
        token, expired = create_token(user["uid"], user["username"])
        return {"uid": user["uid"], "username": user["username"], "token": token, "tokenExpired": expired}
    finally:
        conn.close()


@app.post("/api/upload")
async def upload_image(
    file: UploadFile = File(...),
    folder: str = Form(...),
    authorization: str | None = Header(default=None),
):
    uid = _extract_uid(authorization)
    if not uid:
        raise HTTPException(status_code=401, detail="请先登录后再上传图片")
    parts = folder.strip("/").split("/")
    depth = {"drug-box": 3, "record": 4, "food": 4, "prescription": 3}.get(parts[0])
    if not depth or len(parts) != depth or parts[-1] != uid or not all(re.match(r"^[\w-]{1,128}$", p) for p in parts):
        raise HTTPException(status_code=400, detail="图片归属目录无效")

    raw = await file.read(8 * 1024 * 1024 + 1)
    if not raw or len(raw) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="图片大小须在 8MB 以内")

    ext_match = re.search(r"\.(png|jpe?g|webp)$", file.filename or "", re.IGNORECASE)
    ext = ext_match.group(1).lower() if ext_match else "jpg"
    rel_path = f"{'/'.join(parts)}/{int(time.time() * 1000)}-{secrets.token_hex(4)}.{ext}"
    dest = (UPLOAD_DIR / rel_path).resolve()
    if not str(dest).startswith(str(UPLOAD_DIR.resolve())):
        raise HTTPException(status_code=400, detail="非法路径")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    return {"fileID": rel_path}


@app.get("/api/files/{token}/{rel_path:path}")
def serve_file(token: str, rel_path: str):
    clean = rel_path.lstrip("/")
    if not verify_file_token(clean, token):
        raise HTTPException(status_code=403, detail="预览链接无效或已过期")
    target = (UPLOAD_DIR / clean).resolve()
    if not str(target).startswith(str(UPLOAD_DIR.resolve())) or not target.is_file():
        raise HTTPException(status_code=404, detail="图片不存在")
    return FileResponse(str(target))


@app.post("/api/rpc/{service}/{method}")
async def rpc_dispatch(
    service: str,
    method: str,
    body: RpcBody,
    authorization: str | None = Header(default=None),
):
    svc = RPC_TABLE.get(service)
    if not svc or method not in svc:
        raise HTTPException(status_code=404, detail=f"未知服务方法：{service}.{method}")
    fn, need_auth = svc[method]
    uid = _extract_uid(authorization)
    if need_auth and not uid:
        raise HTTPException(status_code=401, detail="登录已过期，请重新登录")

    conn = connect()
    try:
        args = body.args if isinstance(body.args, list) else []
        if inspect.iscoroutinefunction(fn):
            result = await fn(conn, uid, *args)
        else:
            result = fn(conn, uid, *args)
        return {"ok": True, "data": result}
    except PermissionError as exc:
        return JSONResponse(status_code=403, content={"ok": False, "message": str(exc)})
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "message": str(exc)})
    except RuntimeError as exc:
        return JSONResponse(status_code=503, content={"ok": False, "message": str(exc)})
    except TypeError as exc:
        return JSONResponse(status_code=400, content={"ok": False, "message": f"参数格式有误：{exc}"})
    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host=HOST, port=PORT, workers=1)

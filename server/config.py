import os
import secrets
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(os.getenv("DATA_DIR", str(BASE_DIR / "data")))
UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", str(BASE_DIR / "uploads")))
DB_PATH = DATA_DIR / "yaoanxin.db"

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _load_jwt_secret() -> str:
    env_val = os.getenv("JWT_SECRET", "").strip()
    if env_val:
        return env_val
    secret_file = DATA_DIR / ".jwt_secret"
    if secret_file.exists():
        text = secret_file.read_text(encoding="utf-8").strip()
        if text:
            return text
    generated = secrets.token_hex(32)
    secret_file.write_text(generated, encoding="utf-8")
    try:
        os.chmod(secret_file, 0o600)
    except OSError:
        pass
    return generated


HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8090"))
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", f"http://127.0.0.1:{PORT}").rstrip("/")
JWT_SECRET = _load_jwt_secret()
TOKEN_TTL_SECONDS = 30 * 24 * 3600

# VLM 配置（OpenAI 兼容协议）
VLM_PRESETS = {
    "qwen": ("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-vl-plus"),
    "doubao": ("https://ark.cn-beijing.volces.com/api/v3", "doubao-1-5-vision-pro-32k-250115"),
    "glm": ("https://open.bigmodel.cn/api/paas/v4", "glm-4v-plus"),
    "openai": ("https://api.openai.com/v1", "gpt-4o-mini"),
}

VLM_PROVIDER = os.getenv("VLM_PROVIDER", "qwen").strip().lower()
VLM_API_KEY = os.getenv("VLM_API_KEY", "").strip()
VLM_BASE_URL = os.getenv("VLM_BASE_URL", "").strip()
VLM_MODEL = os.getenv("VLM_MODEL", "").strip()
VLM_TIMEOUT = float(os.getenv("VLM_TIMEOUT", "25"))

# 医药 / 商品条码查询配置
JISU_APPKEY = os.getenv("JISU_APPKEY", "").strip()
BARCODE_API_URL = os.getenv("BARCODE_API_URL", "").strip()
BARCODE_API_KEY = os.getenv("BARCODE_API_KEY", "").strip()
MXNZP_APP_ID = os.getenv("MXNZP_APP_ID", "").strip()
MXNZP_APP_SECRET = os.getenv("MXNZP_APP_SECRET", "").strip()


def get_vlm_endpoint() -> tuple[str, str, str]:
    preset_base, preset_model = VLM_PRESETS.get(VLM_PROVIDER, ("", ""))
    base_url = (VLM_BASE_URL or preset_base).rstrip("/")
    model = VLM_MODEL or preset_model
    return base_url, model, VLM_API_KEY


def is_vlm_configured() -> bool:
    base_url, model, key = get_vlm_endpoint()
    return bool(base_url and model and key)


def configured_barcode_providers() -> list[str]:
    providers = ["local_catalog"]
    if JISU_APPKEY:
        providers.append("jisu_medicine")
    if BARCODE_API_URL and BARCODE_API_KEY:
        providers.append("aliyun_barcode_api")
    if MXNZP_APP_ID and MXNZP_APP_SECRET:
        providers.append("mxnzp_free_barcode")
    return providers

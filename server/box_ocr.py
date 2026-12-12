"""药盒文字转录。每次仅处理一张图片，识别进程退出即释放模型内存。"""
import asyncio
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
import unicodedata

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "ocr" / "chi_sim.traineddata"
MODEL_SHA = "a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730"
LIBS = ROOT / "ocr" / "lib"
_lock = asyncio.Lock()


def configured():
    return (MODEL.is_file() and
            all((LIBS / name).is_dir() or importlib.util.find_spec(name)
                for name in ("PIL", "tesserocr")))


def _read_image(path):
    sys.path.insert(0, str(LIBS))
    from PIL import Image, ImageOps
    from tesserocr import PyTessBaseAPI, PSM

    if hashlib.sha256(MODEL.read_bytes()).hexdigest() != MODEL_SHA:
        raise RuntimeError("OCR model checksum mismatch")
    with Image.open(path, formats=("JPEG", "PNG", "WEBP")) as image:
        if image.width * image.height > 12_000_000 or getattr(image, "is_animated", False):
            raise ValueError("unsupported image")
        image.draft("L", (1280, 1280))
        image.thumbnail((1280, 1280))
        gray = ImageOps.exif_transpose(image).convert("L")
        # Windows 版 Tesseract 对含中文的绝对路径支持有限。仅在独立进程内切换。
        os.chdir(MODEL.parent)
        with PyTessBaseAPI(path=".", lang="chi_sim", psm=PSM.SPARSE_TEXT) as api:
            api.SetImage(gray)
            return api.GetUTF8Text()[:4000]


async def recognize(path):
    if not configured():
        raise RuntimeError("药盒文字识别未启用，请按药名查询或手动填写")
    if _lock.locked():
        raise RuntimeError("正在识别另一张药盒，请稍后再试")
    async with _lock:
        # 子进程只读取本地模型和指定图片，无需继承服务密钥。
        env = {k: os.environ[k] for k in ("SystemRoot", "PATH", "TEMP", "TMP", "PYTHONPATH") if k in os.environ}
        env["OMP_THREAD_LIMIT"] = "1"
        try:
            result = await asyncio.to_thread(
                subprocess.run, [sys.executable, "-B", __file__, str(path)],
                capture_output=True, timeout=12, env=env, check=True,
            )
        except (subprocess.SubprocessError, OSError):
            raise ValueError("无法读取药盒，请重拍清晰的单张照片或按药名查询") from None
    return result.stdout.decode("utf-8")


def match_label(conn, text):
    lines = {"".join(line.split()).upper() for line in unicodedata.normalize("NFKC", text).splitlines()}
    lines = {re.sub(r"^(?:药品)?通用名(?:称)?[:：]?", "", line) for line in lines if line}
    codes = set(re.findall(r"(?<![A-Z0-9])([HSZ]J?[0-9]{8})(?![A-Z0-9])", "\n".join(lines)))
    names = {row[0] for row in conn.execute("SELECT DISTINCT generic_name FROM public_drug_catalog")
             if row[0].upper() in lines}
    retry = "未能确定唯一药名，请拍清通用名和批准文号，或用文字查询"
    if len(codes) > 1 or len(names) > 1:
        raise ValueError(retry)
    approval = ""
    if codes:
        approval = "国药准字" + codes.pop()
        by_code = {r[0] for r in conn.execute(
            "SELECT DISTINCT generic_name FROM public_drug_catalog WHERE approval_no = ?", (approval,))}
        if len(by_code) != 1 or (names and names != by_code):
            raise ValueError(retry)
        names = by_code
    if not names:
        raise ValueError(retry)
    # 同名或同批准文号并不确定包装规格，不绑定某个条码或猜测成分、有效期。
    return {"source": "ocr", "drug": {"generic_name": names.pop(), "approval_no": approval,
                                        "active_ingredients": [], "expiry_date": None},
            "lowConfidenceFields": ["generic_name", "brand_name", "spec", "active_ingredients", "expiry_date"]}


if __name__ == "__main__":
    sys.stdout.buffer.write(_read_image(sys.argv[1]).encode("utf-8"))

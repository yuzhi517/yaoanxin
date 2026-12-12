"""在药安心服务的 Python 环境中执行。只安装至项目的 server/ocr/。"""
import hashlib
from pathlib import Path
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[1] / "server"
sys.path.insert(0, str(ROOT))
from box_ocr import MODEL, MODEL_SHA, LIBS

VERSION = "87416418657359cb625c412a48b6e1d6d41c29bd"
URL = f"https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/{VERSION}/chi_sim.traineddata"


def install():
    MODEL.parent.mkdir(parents=True, exist_ok=True)
    if not MODEL.is_file() or hashlib.sha256(MODEL.read_bytes()).hexdigest() != MODEL_SHA:
        with urllib.request.urlopen(URL, timeout=60) as response:
            model = response.read(4_000_000)
        if hashlib.sha256(model).hexdigest() != MODEL_SHA:
            raise ValueError("中文模型校验失败")
        MODEL.write_bytes(model)
    subprocess.run([sys.executable, "-m", "pip", "install", "--only-binary=:all:", "--upgrade",
                    "--target", str(LIBS), "pillow==12.3.0", "tesserocr==2.13.0"], check=True)
    print("药盒 OCR 已安装，请在启动后端后用测试标签核对识别结果。")


if __name__ == "__main__":
    install()

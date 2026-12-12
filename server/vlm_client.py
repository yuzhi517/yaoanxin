import base64
import json
import mimetypes
import re
from pathlib import Path
import httpx
from config import UPLOAD_DIR, VLM_TIMEOUT, get_vlm_endpoint, is_vlm_configured


def _extract_json(text: str) -> dict:
    if not isinstance(text, str) or not text.strip():
        raise ValueError("模型返回为空")
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        cleaned = cleaned[start : end + 1]
    parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("模型返回格式不是 JSON 对象")
    return parsed


def _file_to_data_url(rel_path: str) -> str:
    clean = rel_path.lstrip("/")
    target = (UPLOAD_DIR / clean).resolve()
    if not str(target).startswith(str(UPLOAD_DIR.resolve())) or not target.is_file():
        raise ValueError("找不到已上传的图片文件")
    mime = mimetypes.guess_type(str(target))[0] or "image/jpeg"
    b64 = base64.b64encode(target.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{b64}"


async def call_vlm_json(system_prompt: str, user_prompt: str, image_paths: list[str] | None = None) -> dict:
    """
    统一 OpenAI 兼容多模态调用接口（支持通义千问 / 豆包 / 智谱 / OpenAI / 自定义中转）。
    用户只需在 /opt/yaoanxin/.env 中配置 VLM_PROVIDER + VLM_API_KEY 即可启用。
    """
    if not is_vlm_configured():
        raise RuntimeError("尚未配置大模型 API Key，请在服务器 /opt/yaoanxin/.env 中填写 VLM_API_KEY 后重启 yaoanxin 服务")

    base_url, model, api_key = get_vlm_endpoint()
    url = f"{base_url}/chat/completions"

    content = [{"type": "text", "text": user_prompt}]
    for rel in (image_paths or []):
        if rel.startswith("data:image/"):
            data_url = rel
        elif rel.startswith("https://") or rel.startswith("http://"):
            data_url = rel
        else:
            data_url = _file_to_data_url(rel)
        content.append({"type": "image_url", "image_url": {"url": data_url}})

    payload = {
        "model": model,
        "temperature": 0.1,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": content if len(content) > 1 else user_prompt},
        ],
    }

    last_err = None
    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=VLM_TIMEOUT) as client:
                res = await client.post(
                    url,
                    headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                    json=payload,
                )
            if res.status_code != 200:
                raise RuntimeError(f"大模型接口 HTTP {res.status_code}: {res.text[:200]}")
            body = res.json()
            text = body["choices"][0]["message"]["content"]
            return _extract_json(text)
        except Exception as exc:
            last_err = exc
            if attempt == 1:
                raise RuntimeError(f"大模型调用失败：{last_err}") from exc
    raise RuntimeError(f"大模型调用失败：{last_err}")

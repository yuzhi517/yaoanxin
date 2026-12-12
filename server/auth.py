import base64
import hashlib
import hmac
import json
import os
import time
from config import JWT_SECRET, TOKEN_TTL_SECONDS


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + pad)


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${_b64url(salt)}${_b64url(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt_b64, dk_b64 = stored.split("$")
        if scheme != "scrypt":
            return False
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(dk_b64)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def create_token(uid: str, username: str) -> tuple[str, int]:
    exp_sec = int(time.time()) + TOKEN_TTL_SECONDS
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64url(json.dumps({"uid": uid, "username": username, "exp": exp_sec}, separators=(",", ":")).encode())
    signing = f"{header}.{payload}".encode("ascii")
    sig = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), signing, hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}", exp_sec * 1000


def verify_token(token: str) -> dict | None:
    if not token or token.count(".") != 2:
        return None
    try:
        header, payload, sig = token.split(".")
        signing = f"{header}.{payload}".encode("ascii")
        expected = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), signing, hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            return None
        data = json.loads(_b64url_decode(payload).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        return data
    except Exception:
        return None


def sign_file_token(rel_path: str, ttl_seconds: int = 300) -> str:
    exp = int(time.time()) + ttl_seconds
    raw = f"{rel_path}|{exp}".encode("utf-8")
    sig = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), raw, hashlib.sha256).digest())
    return f"{exp}.{sig}"


def verify_file_token(rel_path: str, token: str) -> bool:
    try:
        exp_str, sig = token.split(".", 1)
        exp = int(exp_str)
        if exp < int(time.time()):
            return False
        raw = f"{rel_path}|{exp}".encode("utf-8")
        expected = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), raw, hashlib.sha256).digest())
        return hmac.compare_digest(sig, expected)
    except Exception:
        return False

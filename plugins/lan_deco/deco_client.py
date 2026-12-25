"""
TP-Link Deco Mesh RPC Client
Implements RSA-PKCS1v1.5 + AES-CBC authentication over HTTP.
Pure Python + cryptography + aiohttp (no external agent or langchain frameworks).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import ipaddress
import json
import logging
import math
import re
import ssl as ssl_module
from typing import Any
from urllib.parse import quote_plus

import aiohttp
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives import padding as sym_padding
from cryptography.hazmat.primitives.asymmetric import padding as asym_padding
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicNumbers
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

log = logging.getLogger("homebot.deco_client")

AES_KEY_BYTES = 16
MIN_AES_KEY = 10 ** (AES_KEY_BYTES - 1)
MAX_AES_KEY = (10**AES_KEY_BYTES) - 1
PKCS1_V15_HEADER_BYTES = 11
DEFAULT_TIMEOUT_SECONDS = 15
MAC_RE = re.compile(r"^[0-9A-Fa-f]{2}([:-][0-9A-Fa-f]{2}){5}$")


class DecoError(Exception):
    pass


class LoginError(DecoError):
    pass


class ApiError(DecoError):
    pass


def _byte_len(n: int) -> int:
    return (int(math.log2(n)) + 8) >> 3


def _decode_name(name: str) -> str:
    try:
        return base64.b64decode(name).decode()
    except Exception:
        return name


def _rsa_encrypt(n: int, e: int, plaintext: bytes) -> str:
    pub = RSAPublicNumbers(e, n).public_key(default_backend())
    block_size = _byte_len(n)
    bytes_per_block = block_size - PKCS1_V15_HEADER_BYTES

    out = []
    for i in range(0, len(plaintext), bytes_per_block):
        chunk = plaintext[i : i + bytes_per_block]
        out.append(pub.encrypt(chunk, asym_padding.PKCS1v15()).hex())
    return "".join(out)


def _aes_encrypt(key: bytes, iv: bytes, plaintext: bytes) -> bytes:
    padder = sym_padding.PKCS7(algorithms.AES.block_size).padder()
    padded = padder.update(plaintext) + padder.finalize()
    cipher = Cipher(algorithms.AES(key), modes.CBC(iv))
    enc = cipher.encryptor()
    return enc.update(padded) + enc.finalize()


def _aes_decrypt(key: bytes, iv: bytes, ciphertext: bytes) -> bytes:
    cipher = Cipher(algorithms.AES(key), modes.CBC(iv))
    dec = cipher.decryptor()
    return dec.update(ciphertext) + dec.finalize()


def _check_error_code(context: str, data: dict) -> None:
    code = data.get("error_code") or data.get("errorcode")
    if code:
        raise ApiError(f"{context} error_code={code}: {data}")


class DecoClient:
    """Lightweight async client for TP-Link Deco web admin RPC."""

    def __init__(
        self,
        host: str,
        username: str,
        password: str,
        verify_ssl: bool = False,
        timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS,
    ) -> None:
        self._host = host.rstrip("/")
        self._username = username
        self._password = password
        self._timeout_seconds = timeout_seconds

        if not self._host.startswith("https://"):
            self._ssl = None
        elif verify_ssl:
            self._ssl = None
        else:
            self._ssl = ssl_module.create_default_context()
            self._ssl.check_hostname = False
            self._ssl.verify_mode = ssl_module.CERT_NONE

        self._session: aiohttp.ClientSession | None = None
        self._lock = asyncio.Lock()
        self._stok: str | None = None
        self._cookie: str | None = None
        self._aes_key: int | None = None
        self._aes_key_bytes: bytes = b""
        self._aes_iv: int | None = None
        self._aes_iv_bytes: bytes = b""
        self._password_rsa_n: int | None = None
        self._password_rsa_e: int | None = None
        self._sign_rsa_n: int | None = None
        self._sign_rsa_e: int | None = None
        self._seq: int | None = None

    async def _ensure_session(self) -> aiohttp.ClientSession:
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession()
        return self._session

    async def close(self) -> None:
        if self._session and not self._session.closed:
            await self._session.close()
            self._session = None

    def _clear_auth(self) -> None:
        self._stok = None
        self._cookie = None
        self._seq = None

    def _generate_aes(self) -> None:
        import secrets
        self._aes_key = secrets.randbelow(MAX_AES_KEY - MIN_AES_KEY + 1) + MIN_AES_KEY
        self._aes_iv = secrets.randbelow(MAX_AES_KEY - MIN_AES_KEY + 1) + MIN_AES_KEY
        self._aes_key_bytes = str(self._aes_key).encode()
        self._aes_iv_bytes = str(self._aes_iv).encode()

    async def _fetch_keys(self) -> None:
        resp = await self._raw_post(
            "fetch_keys",
            f"{self._host}/cgi-bin/luci/;stok=/login",
            params={"form": "keys"},
            data=json.dumps({"operation": "read"}),
        )
        try:
            password_key = resp["result"]["password"]
            self._password_rsa_n = int(password_key[0], 16)
            self._password_rsa_e = int(password_key[1], 16)
        except Exception as err:
            raise LoginError(f"parse keys failed: {err}, resp={resp}") from err

    async def _fetch_auth(self) -> None:
        resp = await self._raw_post(
            "fetch_auth",
            f"{self._host}/cgi-bin/luci/;stok=/login",
            params={"form": "auth"},
            data=json.dumps({"operation": "read"}),
        )
        try:
            auth_result = resp["result"]
            auth_key = auth_result["key"]
            self._sign_rsa_n = int(auth_key[0], 16)
            self._sign_rsa_e = int(auth_key[1], 16)
            self._seq = auth_result["seq"]
        except Exception as err:
            raise LoginError(f"parse auth failed: {err}, resp={resp}") from err

    async def login(self) -> None:
        async with self._lock:
            if self._stok and self._cookie:
                return
            if self._aes_key is None:
                self._generate_aes()
            if self._password_rsa_n is None:
                await self._fetch_keys()
            await self._fetch_auth()

            password_encrypted = _rsa_encrypt(
                self._password_rsa_n,
                self._password_rsa_e,
                self._password.encode(),
            )
            payload = {
                "params": {"password": password_encrypted},
                "operation": "login",
            }
            resp = await self._raw_post(
                "login",
                f"{self._host}/cgi-bin/luci/;stok=/login",
                params={"form": "login"},
                data=self._encode_payload(payload),
            )
            data = self._decrypt_data("login", resp["data"])
            if data.get("error_code") != 0:
                self._clear_auth()
                raise LoginError(f"login rejected: {data}")
            self._stok = data["result"]["stok"]
            if self._cookie is None:
                raise LoginError("login did not return Set-Cookie sysauth header")

    async def _login_if_needed(self) -> None:
        if self._stok is None or self._cookie is None:
            await self.login()

    def _encode_sign(self, data_len: int) -> str:
        if self._seq is None:
            raise LoginError("_seq is None; must login first")
        seq_plus = self._seq + data_len
        auth_hash = hashlib.md5(f"{self._username}{self._password}".encode()).digest().hex()
        sign_text = f"k={self._aes_key}&i={self._aes_iv}&h={auth_hash}&s={seq_plus}"
        return _rsa_encrypt(
            self._sign_rsa_n,
            self._sign_rsa_e,
            sign_text.encode(),
        )

    def _encode_data(self, payload: Any) -> str:
        body = json.dumps(payload, separators=(",", ":"))
        enc = _aes_encrypt(self._aes_key_bytes, self._aes_iv_bytes, body.encode())
        return base64.b64encode(enc).decode()

    def _encode_payload(self, payload: Any) -> str:
        data = self._encode_data(payload)
        sign = self._encode_sign(len(data))
        return f"sign={sign}&data={quote_plus(data)}"

    def _decrypt_data(self, context: str, data: str) -> dict:
        if not data:
            self._clear_auth()
            raise ApiError(f"{context}: empty data from router")
        try:
            raw = base64.b64decode(data)
            dec = _aes_decrypt(self._aes_key_bytes, self._aes_iv_bytes, raw)
            pad = int(dec[-1])
            return json.loads(dec[:-pad].decode())
        except ApiError:
            raise
        except Exception as err:
            raise ApiError(f"{context}: decrypt failed: {err}") from err

    async def _raw_post(
        self,
        context: str,
        url: str,
        params: dict,
        data: Any,
    ) -> dict:
        session = await self._ensure_session()
        headers = {"Content-Type": "application/json"}
        if self._cookie:
            headers["Cookie"] = self._cookie
        try:
            async with asyncio.timeout(self._timeout_seconds):
                async with session.post(
                    url,
                    params=params,
                    data=data,
                    headers=headers,
                    ssl=self._ssl,
                ) as resp:
                    resp.raise_for_status()
                    set_cookie = resp.headers.get("Set-Cookie")
                    if set_cookie:
                        m = re.search(r"(sysauth=[a-f0-9]+)", set_cookie)
                        if m:
                            self._cookie = m.group(1)
                    body = await resp.json(content_type=None)
                    if "error_code" in body and body["error_code"] not in (0, ""):
                        raise ApiError(f"{context} envelope error: {body}")
                    return body
        except aiohttp.ClientResponseError as err:
            if err.status in (401, 403):
                self._clear_auth()
            raise DecoError(f"{context} http {err.status}: {err.message}") from err
        except (aiohttp.ClientError, asyncio.TimeoutError) as err:
            self._clear_auth()
            raise DecoError(f"{context} transport: {err}") from err

    async def _call(self, context: str, path: str, params: dict, payload: dict) -> dict:
        await self._login_if_needed()
        url = f"{self._host}/cgi-bin/luci/;stok={self._stok}{path}"
        resp = await self._raw_post(context, url, params=params, data=self._encode_payload(payload))
        return self._decrypt_data(context, resp["data"])

    async def list_clients(self, deco_mac: str = "default") -> list[dict]:
        payload = {"operation": "read", "params": {"device_mac": deco_mac}}
        data = await self._call(
            "list_clients", "/admin/client", {"form": "client_list"}, payload
        )
        _check_error_code("list_clients", data)
        clients = data["result"]["client_list"]
        for c in clients:
            if "name" in c:
                c["name"] = _decode_name(c["name"])
        return clients

    async def list_devices(self) -> list[dict]:
        payload = {"operation": "read"}
        data = await self._call(
            "list_devices", "/admin/device", {"form": "device_list"}, payload
        )
        _check_error_code("list_devices", data)
        devs = data["result"]["device_list"]
        for d in devs:
            nick = d.get("custom_nickname")
            if nick:
                d["custom_nickname"] = _decode_name(nick)
        return devs

    async def reboot_decos(self, macs: list[str]) -> dict:
        payload = {
            "operation": "reboot",
            "params": {"mac_list": [{"mac": m} for m in macs]},
        }
        data = await self._call(
            "reboot_decos", "/admin/device", {"form": "system"}, payload
        )
        _check_error_code("reboot_decos", data)
        return data.get("result", {})

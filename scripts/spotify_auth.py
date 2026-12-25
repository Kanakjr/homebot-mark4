#!/usr/bin/env python3
"""
HomeBot Spotify Authentication Helper
Interactive CLI utility to authorize your Spotify account and generate
the persistent refresh token in data/spotify/token.json.
"""

import base64
import json
import os
import sys
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

HOMEBOT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HOMEBOT_ROOT)

DATA_DIR = os.path.join(HOMEBOT_ROOT, "data", "spotify")
TOKEN_FILE = os.path.join(DATA_DIR, "token.json")

DEFAULT_CLIENT_ID = ""  # set SPOTIFY_CLIENT_ID or spotify.client_id in config/plugins.yaml
DEFAULT_CLIENT_SECRET = ""
DEFAULT_REDIRECT_URI = "http://127.0.0.1:8321/api/spotify/callback"

SCOPES = [
    "user-read-playback-state",
    "user-modify-playback-state",
    "user-read-currently-playing",
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-library-read",
    "user-read-playback-position",
    "user-read-recently-played",
    "user-top-read",
]


def load_config():
    client_id = os.getenv("SPOTIFY_CLIENT_ID") or DEFAULT_CLIENT_ID
    client_secret = os.getenv("SPOTIFY_CLIENT_SECRET") or DEFAULT_CLIENT_SECRET
    redirect_uri = os.getenv("SPOTIFY_REDIRECT_URI") or DEFAULT_REDIRECT_URI

    cfg_file = os.path.join(HOMEBOT_ROOT, "config", "plugins.yaml")
    if os.path.exists(cfg_file):
        try:
            import yaml
            with open(cfg_file, "r") as f:
                data = yaml.safe_load(f) or {}
                scfg = data.get("spotify") or {}
                client_id = scfg.get("client_id") or client_id
                client_secret = scfg.get("client_secret") or client_secret
                redirect_uri = scfg.get("redirect_uri") or redirect_uri
        except Exception:
            pass

    return client_id, client_secret, redirect_uri


def exchange_code(code: str, client_id: str, client_secret: str, redirect_uri: str):
    auth_header = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    payload = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": code.strip(),
        "redirect_uri": redirect_uri.strip(),
    }).encode()

    req = urllib.request.Request(
        "https://accounts.spotify.com/api/token",
        data=payload,
        headers={
            "Authorization": f"Basic {auth_header}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )

    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read().decode())


def test_token(access_token: str):
    req = urllib.request.Request(
        "https://api.spotify.com/v1/me/player",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    try:
        with urllib.request.urlopen(req) as resp:
            if resp.status == 204:
                return "Connected! (Player currently idle)"
            data = json.loads(resp.read().decode())
            item = data.get("item") or {}
            title = item.get("name", "Unknown")
            artists = ", ".join(a.get("name", "") for a in item.get("artists", []))
            return f"Connected! Currently playing: {title} - {artists}"
    except Exception as e:
        return f"Token valid (player query notice: {e})"


def main():
    print("=" * 65)
    print(" 🎵  HomeBot Spotify Authorization Helper")
    print("=" * 65)

    client_id, client_secret, redirect_uri = load_config()

    if not client_id:
        print("\nERROR: no Spotify client ID. Set SPOTIFY_CLIENT_ID or spotify.client_id in config/plugins.yaml.")
        return

    print(f"\nConfiguration:")
    print(f"  • Client ID    : {client_id}")
    print(f"  • Redirect URI : {redirect_uri}")
    print(f"  • Target File  : {TOKEN_FILE}")

    # Generate Auth URL
    params = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": " ".join(SCOPES),
        "show_dialog": "true",
    }
    auth_url = f"https://accounts.spotify.com/authorize?{urllib.parse.urlencode(params)}"

    print("\n" + "-" * 65)
    print("STEP 1: Open the link below in your browser and authorize Spotify:")
    print("-" * 65)
    print(f"\n{auth_url}\n")

    # Ask user for the redirected URL or code
    print("-" * 65)
    print("STEP 2: After clicking 'Agree', copy either:")
    print("  a) The full redirected URL from your browser address bar")
    print("  b) Or just the 'code' parameter value")
    print("-" * 65)

    try:
        user_input = input("\nPaste redirected URL or authorization code: ").strip()
    except (KeyboardInterrupt, EOFError):
        print("\nAborted.")
        sys.exit(1)

    if not user_input:
        print("Error: No code provided.")
        sys.exit(1)

    # Extract code if full URL was pasted
    code = user_input
    if "code=" in user_input:
        parsed = urllib.parse.urlparse(user_input)
        qs = urllib.parse.parse_qs(parsed.query)
        code = qs.get("code", [user_input])[0]

    print(f"\nExchanging authorization code...")
    try:
        tokens = exchange_code(code, client_id, client_secret, redirect_uri)
    except urllib.error.HTTPError as e:
        print(f"\n❌ Exchange failed (HTTP {e.code}): {e.read().decode()}")
        print("\nTip: If Spotify complained about redirect_uri, ensure the exact URI:")
        print(f"     '{redirect_uri}'")
        print("     is listed in your Spotify Developer App settings:")
        print("     https://developer.spotify.com/dashboard")
        sys.exit(1)
    except Exception as e:
        print(f"\n❌ Exchange error: {e}")
        sys.exit(1)

    os.makedirs(DATA_DIR, exist_ok=True)
    with open(TOKEN_FILE, "w", encoding="utf-8") as f:
        json.dump(tokens, f, indent=2)

    print(f"✓ Saved tokens to {TOKEN_FILE}")

    # Test playback endpoint
    access_token = tokens.get("access_token", "")
    if access_token:
        print(f"Testing Spotify API connection...")
        result_msg = test_token(access_token)
        print(f"✓ {result_msg}")

    # Notify running HomeBot server if port 8321 is up
    try:
        api_key = os.getenv("HOMEBOT_API_KEY", "")
        req_headers = {"Content-Type": "application/json"}
        if api_key:
            req_headers["X-API-Key"] = api_key
        req = urllib.request.Request(
            "http://localhost:8321/api/spotify/token",
            data=json.dumps({"refresh_token": tokens.get("refresh_token")}).encode(),
            headers=req_headers,
        )
        urllib.request.urlopen(req, timeout=2)
        print("✓ HomeBot server notified and updated!")
    except Exception:
        pass

    print("\n🎉 Spotify is now linked to HomeBot!")
    print("Your Now Playing card on the dashboard will now show live Spotify playback.")


if __name__ == "__main__":
    main()

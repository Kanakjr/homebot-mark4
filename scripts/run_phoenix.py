#!/usr/bin/env python3
"""
HomeBot Observability Server (Arize Phoenix).
Runs an in-memory & persistent local trace server on port 6006.
Provides:
- OpenTelemetry OTLP receiver on /v1/traces
- Real-time trace visualization UI on http://localhost:6006
- Dataset curation & evaluation management
"""

import os
import sys
import phoenix as px

PORT = int(os.getenv("PHOENIX_PORT", "6006"))
HOST = os.getenv("PHOENIX_HOST", "0.0.0.0")

def main():
    print(f"🚀 Starting Arize Phoenix Observability Server on {HOST}:{PORT}...")
    # use_temp_dir=False ensures persistent storage in ~/.phoenix/
    px.launch_app(host=HOST, port=PORT, run_in_thread=False, use_temp_dir=False)

if __name__ == "__main__":
    main()

FROM python:3.11-slim-bookworm

WORKDIR /app

# Install system dependencies: ffmpeg for camera streaming, curl for go2rtc download, gcc/python3-dev for C extensions
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    gcc \
    python3-dev \
    && rm -rf /var/lib/apt/lists/*

# Install go2rtc binary for linux-arm64 / linux-amd64
ARG TARGETARCH
RUN ARCH="${TARGETARCH:-arm64}" && \
    curl -L -s "https://github.com/AlexxIT/go2rtc/releases/download/v1.9.14/go2rtc_linux_${ARCH}" -o /usr/local/bin/go2rtc && \
    chmod +x /usr/local/bin/go2rtc

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source
COPY core/ /app/core/
COPY plugins/ /app/plugins/
COPY scripts/ /app/scripts/
COPY run_server.py /app/

# Packages of the plugins (each lists its own in plugin.json)
RUN python -m core.plugin_loader --requirements --all > /tmp/plugins.txt && \
    pip install --no-cache-dir -r /tmp/plugins.txt

COPY config/ /app/config/

# Create data directory
RUN mkdir -p /app/data

ENV PYTHONUNBUFFERED=1
ENV HOMEBOT_ROOT=/app
ENV DATA_DIR=/app/data
ENV GO2RTC_BIN=/usr/local/bin/go2rtc
ENV GO2RTC_CONFIG=/app/config/go2rtc.yaml
ENV GO2RTC_API=http://127.0.0.1:1984

EXPOSE 8321

CMD ["python", "-u", "run_server.py"]

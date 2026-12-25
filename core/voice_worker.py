#!/usr/bin/env python3
"""
Kokoro MLX Voice Worker running in .voice_env.
Keeps Kokoro-82M model resident in Apple Silicon Unified Memory.
Reads JSON lines from stdin, synthesizes audio in ~150-250ms,
and writes status JSON to stdout.
"""
import sys
import json
import logging
import soundfile as sf
from kokoro_mlx import KokoroTTS

# Set up logging to stderr so stdout remains clean JSON lines
logging.basicConfig(level=logging.INFO, stream=sys.stderr)
logger = logging.getLogger("voice_worker")

def main():
    try:
        logger.info("Loading Kokoro-82M on MLX...")
        tts = KokoroTTS.from_pretrained("mlx-community/Kokoro-82M-bf16")
        logger.info("Kokoro-82M model ready in Apple Silicon Unified Memory.")
    except Exception as e:
        sys.stderr.write(f"Failed to initialize Kokoro MLX: {e}\n")
        sys.exit(1)

    sys.stdout.write("READY\n")
    sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            text = req.get("text", "").strip()
            voice = req.get("voice", "af_bella")
            speed = float(req.get("speed", 1.0))
            output_path = req.get("output_path")

            if not text or not output_path:
                resp = {"status": "error", "error": "Missing text or output_path"}
            else:
                res = tts.generate(text, voice=voice, speed=speed)
                sf.write(output_path, res.audio, res.sample_rate)
                resp = {
                    "status": "ok",
                    "output_path": output_path,
                    "sample_rate": res.sample_rate,
                    "samples": len(res.audio),
                }
        except Exception as exc:
            logger.exception("Synthesis error: %s", exc)
            resp = {"status": "error", "error": str(exc)}

        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()

if __name__ == "__main__":
    main()

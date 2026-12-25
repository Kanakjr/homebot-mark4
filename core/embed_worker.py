#!/usr/bin/env python3
"""
Lightweight embedding worker running in .embed_env.
Reads lines from stdin, computes 384-dim BAAI/bge-small-en-v1.5 embeddings,
and writes JSON-encoded float arrays to stdout.
"""

import sys
import json
import logging

# Suppress verbose fastembed / onnx logs
logging.getLogger("fastembed").setLevel(logging.ERROR)

def main():
    try:
        from fastembed import TextEmbedding
    except ImportError:
        sys.stderr.write("fastembed not installed\n")
        sys.exit(1)

    model = TextEmbedding(model_name="BAAI/bge-small-en-v1.5")
    sys.stdout.write("READY\n")
    sys.stdout.flush()

    for line in sys.stdin:
        text = line.strip()
        if not text:
            sys.stdout.write("[]\n")
            sys.stdout.flush()
            continue
        try:
            embs = list(model.embed([text]))
            if embs:
                vec = embs[0].tolist()
                sys.stdout.write(json.dumps(vec) + "\n")
            else:
                sys.stdout.write("[]\n")
        except Exception as e:
            sys.stderr.write(f"Embedding error: {e}\n")
            sys.stdout.write("[]\n")
        sys.stdout.flush()

if __name__ == "__main__":
    main()

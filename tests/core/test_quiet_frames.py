"""Camera frames that worked are left out of uvicorn's access log; everything else stays."""
import io
import logging

import uvicorn

from core.log_redaction import install_log_redaction


def test_only_good_camera_frames_are_left_out():
    install_log_redaction()
    uvicorn.Config(app=None, log_level="info")      # as in run_server: it sets the loggers up afterwards
    access, out = logging.getLogger("uvicorn.access"), io.StringIO()
    handler = logging.StreamHandler(out)
    access.addHandler(handler)
    try:
        lines = [("GET", "/api/cameras/camera.a/frame.jpeg", 200), ("GET", "/api/cameras/camera.a/frame.jpeg?t=1", 200),
                 ("GET", "/api/cameras/camera.a/frame.jpeg", 503), ("GET", "/api/cameras/camera.a/frame.jpeg", 401),
                 ("HEAD", "/api/cameras/camera.a/frame.jpeg", 200), ("POST", "/api/cameras/camera.a/snapshot", 200),
                 ("GET", "/api/entities", 200)]
        for method, path, status in lines:
            access.info('%s - "%s %s HTTP/%s" %d', "1.2.3.4:5", method, path, "1.1", status)
        access.info("something else")
    finally:
        access.removeHandler(handler)
    got = out.getvalue().splitlines()
    assert len(got) == 6 and not any(" 200" in g and "frame.jpeg" in g and "GET" in g for g in got)

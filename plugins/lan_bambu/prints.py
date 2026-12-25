"""Pictures and details of recent prints, read from the printer's own storage.

For every job the printer keeps a small .bbl record (the job name it also reports live), the .3mf project
(model pictures come first in the file) and the .gcode (time and weight come first). Only the start of the
large files is read, and nothing on the printer is ever changed.
"""

import ftplib
import hashlib
import io
import json
import logging
import os
import re
import ssl
import struct
import subprocess
import sys
import threading
import time
import zlib
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import unquote

logger = logging.getLogger(__name__)

KEEP = 24
PICTURE_LIMIT = 12_000_000
MODEL_LIMIT = 120_000_000
Listing = List[Tuple[str, float, int]]


class PrinterFTP(ftplib.FTP_TLS):
    """The printer speaks TLS from the first byte and wants the same session on the data channel."""

    def __init__(self, host: str, code: str, timeout: float = 15):
        context = ssl.create_default_context()
        context.check_hostname = False  # the printer signs its own certificate
        context.verify_mode = ssl.CERT_NONE
        self._sock = None
        super().__init__(context=context, timeout=timeout)
        self.connect(host, 990)
        self.login("bblp", code)
        self.prot_p()

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        self._sock = self.context.wrap_socket(value) if value is not None and not isinstance(value, ssl.SSLSocket) else value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        return self.context.wrap_socket(conn, session=self.sock.session), size


def listed(line: str, now: datetime) -> Optional[Tuple[str, float, int]]:
    """(name, time, size) from one line of the printer's file list."""
    parts = line.split(None, 8)
    if len(parts) < 9:
        return None
    month, day, last = parts[5:8]
    try:
        if ":" in last:
            when = datetime.strptime(f"{now.year} {month} {day} {last}", "%Y %b %d %H:%M")
            if (when - now).days >= 1:  # no year is given, so a date still to come was last year
                when = when.replace(year=now.year - 1)
        else:
            when = datetime.strptime(f"{last} {month} {day}", "%Y %b %d")
    except ValueError:
        return None
    return parts[8], when.timestamp(), int(parts[4]) if parts[4].isdigit() else 0


def tidy(name: str) -> str:
    """A name a person would use: no generator tags, dates, file endings or plate numbers."""
    t = unquote(name)
    t = re.sub(r"\.(stl|3mf|step|obj)(?=$|[_ ])", "", t, flags=re.I)
    t = re.sub(r"(_plate_\d+)+$", "", t)
    if re.match(r"meshy[_ ]ai[_ ]", t, re.I):
        t = re.sub(r"^meshy[_ ]ai[_ ]", "", t, flags=re.I)
        t = re.sub(r"[_ ](19|20)\d{6}(?=$|[_ ])", "", t)
        t = re.sub(r"[_ ]part-segmentation.*$|[_ ]split(-\d+)?([_ ].*)?$", "", t)
    t = re.sub(r"[_\s]+", " ", t).strip(" -")
    if not t:
        return "Unnamed print"
    return t[0].upper() + t[1:]


def zip_member(data: bytes, wanted: str) -> Optional[bytes]:
    """One file out of the start of a zip. None: not there yet, read on. Empty: it isn't in this part at all."""
    at = 0
    while len(data) >= at + 30:
        if data[at:at + 4] != b"PK\x03\x04":
            return b""
        flags, method = struct.unpack("<HH", data[at + 6:at + 10])
        packed, _, name_len, extra_len = struct.unpack("<IIHH", data[at + 18:at + 30])
        start = at + 30 + name_len + extra_len
        if len(data) < start:
            return None
        name = data[at + 30:at + 30 + name_len].decode("utf-8", "replace")
        if name.startswith("3D/"):
            return b""  # the pictures are always ahead of the geometry
        after = start + packed
        if flags & 8:  # Bambu writes the size behind the file: a mark, a checksum, then the packed size
            mark = data.find(b"PK\x07\x08", start)
            while mark >= 0 and len(data) >= mark + 16 and struct.unpack("<I", data[mark + 8:mark + 12])[0] != mark - start:
                mark = data.find(b"PK\x07\x08", mark + 1)
            if mark < 0 or len(data) < mark + 16:
                return None
            packed, after = mark - start, mark + 16
        if name == wanted:
            if len(data) < start + packed:
                return None
            raw = data[start:start + packed]
            return raw if method == 0 else zlib.decompress(raw, -15) if method == 8 else b""
        at = after
    return None


def gcode_facts(head: str) -> Tuple[Optional[int], Optional[float]]:
    """(minutes, grams) the slicer worked out."""
    minutes = None
    if m := re.search(r"total estimated time:\s*([0-9dhms ]+)", head):
        units = {"d": 1440, "h": 60, "m": 1, "s": 1 / 60}
        minutes = round(sum(int(n) * units[u] for n, u in re.findall(r"(\d+)([dhms])", m[1]))) or None
    grams = None
    if m := re.search(r"total filament weight \[g\]\s*:\s*([0-9., ]+)", head):
        grams = round(sum(float(x) for x in re.findall(r"\d+(?:\.\d+)?", m[1])), 1) or None
    return minutes, grams


def cut_out(png: bytes) -> Optional[bytes]:
    """The model without the empty space around it, or None if the picture is blank."""
    from PIL import Image

    picture = Image.open(io.BytesIO(png)).convert("RGBA")
    box = picture.getchannel("A").getbbox()
    if not box:
        return None
    out = io.BytesIO()
    picture.crop(box).save(out, "PNG", optimize=True)
    return out.getvalue()


class PrintShelf:
    """The newest prints and their pictures, kept on the Mac so they outlast the printer's own clean-ups."""

    def __init__(self, folder: str, host: Callable[[], str], code: str, connect: Callable[..., Any] = PrinterFTP):
        self.folder, self.host, self.code, self.connect = folder, host, code, connect
        self.prints: List[Dict[str, Any]] = []
        self._busy = threading.Lock()
        try:
            with open(os.path.join(folder, "prints.json"), encoding="utf-8") as f:
                self.prints = json.load(f)
        except (OSError, ValueError):
            pass

    def find(self, job: str) -> Optional[Dict[str, Any]]:
        """The newest record of a job, by the name the printer reports."""
        return next((p for p in self.prints if p["name"] == job), None) if job else None

    def picture_path(self, print_id: str) -> Optional[str]:
        return self._path(print_id, "picture", "png")

    def model_path(self, print_id: str) -> Optional[str]:
        return self._path(print_id, "model", "shape")

    def _path(self, print_id: str, what: str, ending: str) -> Optional[str]:
        known = any(p["id"] == print_id and p.get(what) for p in self.prints)
        path = os.path.join(self.folder, f"{print_id}.{ending}")
        return path if known and os.path.exists(path) else None

    @staticmethod
    def wants_model(p: Optional[Dict[str, Any]]) -> bool:
        return bool(p) and not p.get("model") and p.get("model_tries", 0) < 2

    def refresh(self, job: str = "") -> bool:
        """Reads what is new on the printer. False if it could not, or a read is already under way."""
        if not self._busy.acquire(blocking=False):
            return False
        try:
            self._refresh(job)
            return True
        except (ftplib.Error, OSError, EOFError) as e:
            logger.info("Printer's print list not read: %s", type(e).__name__)
            return False
        finally:
            self._busy.release()

    def _refresh(self, job: str) -> None:
        lines: List[str] = []
        ftp = self.connect(self.host(), self.code)
        try:
            ftp.retrlines("LIST /cache", lines.append)
            files = [x for x in (listed(line, datetime.now()) for line in lines) if x]
            records = sorted((f for f in files if f[0].endswith(".bbl")), key=lambda f: -f[1])[:KEEP]
            known = {p["id"]: p for p in self.prints}
            new = [(name, when) for name, when, _ in records if not self._settled(known.get(self._id(name, when)))]
            jobs = []
            for name, when in new:
                raw = io.BytesIO()
                ftp.retrbinary(f"RETR /cache/{name}", raw.write)
                jobs.append((name, when, raw.getvalue()))
        finally:
            ftp.close()
        for name, when, raw in jobs:
            entry = self._read(name, when, raw, files)
            if entry:
                known[entry["id"]] = entry
                self._save(known)
        if not jobs and len(known) > KEEP:
            self._save(known)
        # The 3D shape needs the whole file, so only the print being shown gets one: this job, or else the last.
        shown = self.find(job) or (self.prints[0] if self.prints else None)
        if self.wants_model(shown):
            done = {**shown, "model_tries": shown.get("model_tries", 0) + 1, "model": self._shape(shown, files)}
            self._save({**{p["id"]: p for p in self.prints}, done["id"]: done})

    def _shape(self, p: Dict[str, Any], files: Listing) -> bool:
        plate, when = p["plate"], p["started"]
        near = [(size, name) for name, t, size in files
                if name.endswith(f"_plate_{plate}.gcode") and -120 <= t - when <= 900
                or name == p.get("project") and -86400 <= t - when <= 900]
        near = sorted(n for n in near if 0 < n[0] <= MODEL_LIMIT)
        if not near:
            return False
        # The .3mf holds the same moves in a third of the size; a second try takes the other file.
        size, name = near[min(p.get("model_tries", 0), len(near) - 1)]
        os.makedirs(self.folder, exist_ok=True)
        whole, made = (os.path.join(self.folder, f"{p['id']}.{x}") for x in ("part", "made"))
        try:
            ftp = self.connect(self.host(), self.code)
            try:
                ftp.voidcmd("TYPE I")
                conn, _ = ftp.ntransfercmd(f"RETR /cache/{name}")
                got = 0
                try:
                    with open(whole, "wb") as f:
                        # Up to the listed size, not to the end: the printer can leave a finished transfer hanging.
                        while got < size and (chunk := conn.recv(min(262144, size - got))):
                            f.write(chunk)
                            got += len(chunk)
                finally:
                    conn.close()
            finally:
                ftp.close()
            if got < size:
                return False
            script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shape.py")
            subprocess.run(["/usr/bin/nice", "-n", "15", sys.executable, "-I", script, whole, str(plate), made],
                           check=True, timeout=300, capture_output=True)
            os.replace(made, os.path.join(self.folder, f"{p['id']}.shape"))
            return True
        except (ftplib.Error, OSError, EOFError, subprocess.SubprocessError) as e:
            logger.info("No 3D shape for a print: %s", type(e).__name__)
            return False
        finally:
            for leftover in (whole, made):
                if os.path.exists(leftover):
                    os.remove(leftover)

    @staticmethod
    def _id(name: str, when: float) -> str:
        return hashlib.sha1(f"{name}|{int(when)}".encode()).hexdigest()[:16]

    @staticmethod
    def _settled(p: Optional[Dict[str, Any]]) -> bool:
        """Done with: it has everything, or it has been tried often enough."""
        return bool(p) and (p["picture"] and p["minutes"] is not None or p["tries"] >= 3)

    def _read(self, name: str, when: float, raw: bytes, files: Listing) -> Optional[Dict[str, Any]]:
        try:
            record = json.loads(raw)
            job = str(record["subtask_name"])
        except (ValueError, KeyError, TypeError):
            return None
        plate = int(m[1]) if (m := re.match(r"(\d+)_", name)) else 1
        print_id = self._id(name, when)
        old = next((p for p in self.prints if p["id"] == print_id), None)
        entry = {"id": print_id, "name": job, "title": tidy(job), "plate": plate, "started": int(when),
                 "minutes": None, "grams": None, "picture": False, "tries": (old["tries"] if old else 0) + 1}
        names = {n: t for n, t, _ in files}
        project = os.path.basename(str(record.get("file path") or ""))
        entry["project"] = project
        # The project is sent again for each plate, but the same name much later may be something else.
        if project in names and names[project] <= when + 3 * 86400:
            png = self._start_of(project, lambda d: zip_member(d, f"Metadata/plate_{plate}.png"), PICTURE_LIMIT)
            try:
                picture = cut_out(png) if png else None
            except (OSError, ValueError):
                picture = None
            if picture:
                os.makedirs(self.folder, exist_ok=True)
                self._write(f"{print_id}.png", picture)
                entry["picture"] = True
        # The .gcode is written as the job is unpacked, within minutes of the record.
        near = [(abs(t - when), n) for n, t, _ in files if n.endswith(f"_plate_{plate}.gcode") and -120 <= t - when <= 900]
        if near:
            head = self._start_of(min(near)[1], lambda d: d if len(d) >= 4096 or b"HEADER_BLOCK_END" in d else None, 65536)
            entry["minutes"], entry["grams"] = gcode_facts((head or b"").decode("utf-8", "replace"))
        return entry

    def _start_of(self, name: str, take: Callable[[bytes], Optional[bytes]], limit: int) -> Optional[bytes]:
        """Reads a file until `take` has what it wants. The printer drops a connection cut short, so each read has its own."""
        ftp = self.connect(self.host(), self.code)
        try:
            ftp.voidcmd("TYPE I")
            conn, _ = ftp.ntransfercmd(f"RETR /cache/{name}")
            data = bytearray()
            try:
                while len(data) < limit:
                    chunk = conn.recv(65536)
                    if not chunk:
                        return take(bytes(data))
                    data += chunk
                    if (found := take(bytes(data))) is not None:
                        return found
                return None
            finally:
                conn.close()
        except (ftplib.Error, OSError, EOFError, zlib.error) as e:
            logger.info("Could not read a print's details: %s", type(e).__name__)
            return None
        finally:
            ftp.close()

    def _write(self, name: str, data: bytes) -> None:
        path = os.path.join(self.folder, name)
        with open(path + ".new", "wb") as f:
            f.write(data)
        os.replace(path + ".new", path)

    def _save(self, known: Dict[str, Dict[str, Any]]) -> None:
        everything = sorted(known.values(), key=lambda p: -p["started"])
        os.makedirs(self.folder, exist_ok=True)
        self._write("prints.json", json.dumps(everything[:KEEP], ensure_ascii=False, indent=1).encode())
        self.prints = everything[:KEEP]
        for old in everything[KEEP:]:
            for ending in ("png", "shape"):
                try:
                    os.remove(os.path.join(self.folder, f"{old['id']}.{ending}"))
                except OSError:
                    pass

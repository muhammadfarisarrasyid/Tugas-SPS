# -*- coding: utf-8 -*-
"""Server dashboard dataset sensor gas.

Menyajikan UI statis di folder web/ serta API untuk membaca katalog,
preview berkas, profil kolom, ekspor daftar berkas, dan membuka folder.

Jalankan:  python dashboard/server.py
"""

import csv
import io
import json
import os
import re
import subprocess
import sys
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
DATA_ROOT = os.path.abspath(os.path.join(HERE, "..", "Data Sensor Gas-20261207", "Datasets", "Datasets"))
CATALOG = os.path.join(WEB, "data", "catalog.json")

HOST = os.environ.get("DASHBOARD_HOST", "127.0.0.1")
PORT = int(os.environ.get("DASHBOARD_PORT", "8765"))

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".pdf": "application/pdf",
}

_scan_lock = threading.Lock()


def load_catalog():
    with open(CATALOG, "r", encoding="utf-8") as fh:
        return json.load(fh)


def safe_path(rel):
    if not rel:
        return None
    target = os.path.abspath(os.path.join(DATA_ROOT, rel.replace("/", os.sep)))
    root = DATA_ROOT if DATA_ROOT.endswith(os.sep) else DATA_ROOT + os.sep
    if not target.startswith(root) and target != DATA_ROOT:
        return None
    return target


def detect_delim(header):
    if header.count(",") >= header.count(";") and header.count(",") >= header.count("\t") and header.count(",") > 0:
        return ","
    if header.count(";") >= header.count("\t") and header.count(";") > 0:
        return ";"
    if header.count("\t") > 0:
        return "\t"
    if len(header.split()) > 3:
        return " "
    return ","


NUM_RE = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")

CAL_COLS = ["Waktu_ms", "Sesi", "Tanggal", "Jam", "ID_Sampel",
            "Humi_1", "Humi_2", "Flag_1", "Suhu_1", "Suhu_2", "Tekanan"]
CAL_SENSORS = ["S%02d" % i for i in range(1, 42)]


def named_columns(path, ncols):
    low = path.replace("\\", "/").lower()
    if "jiaozh" in low and ncols >= 52:
        names = CAL_COLS + CAL_SENSORS
        if len(names) >= ncols:
            return names[:ncols]
        return names + ["Ekstra_%d" % (i + 1) for i in range(ncols - len(names))]
    if "pork_adulteration" in low and ncols == 10:
        return ["Sensor_%d" % i for i in range(1, 9)] + ["Suhu", "Kelembapan"]
    return ["Kolom %d" % (i + 1) for i in range(ncols)]


def to_num(text):
    t = text.strip()
    if not t:
        return None
    if NUM_RE.match(t):
        try:
            return float(t)
        except ValueError:
            return None
    return None


def read_text_table(path, max_rows):
    rows = []
    header = None
    delim = None
    with open(path, "r", encoding="utf-8", errors="ignore", newline="") as fh:
        first = fh.readline()
        if not first:
            return [], []
        delim = detect_delim(first)
        fh.seek(0)
        reader = csv.reader(fh, delimiter=delim)
        for row in reader:
            if header is None:
                if any(to_num(c) is None for c in row if c.strip()):
                    header = [c.strip() for c in row]
                    continue
                header = named_columns(path, len(row))
            rows.append(row)
            if len(rows) >= max_rows:
                break
    return header, rows


def xlsx_table(path, max_rows):
    with zipfile.ZipFile(path) as zf:
        names = zf.namelist()
        shared = []
        if "xl/sharedStrings.xml" in names:
            xml = zf.read("xl/sharedStrings.xml").decode("utf-8", "ignore")
            shared = [re.sub(r"<[^>]+>", "", v) for v in re.findall(r"<t[^>]*>(.*?)</t>", xml, re.S)]
            shared = [unescape_xml(v) for v in shared]
        sheets = re.findall(r'<sheet name="([^"]+)"', zf.read("xl/workbook.xml").decode("utf-8", "ignore"))
        out = []
        for idx in range(1, len(sheets) + 1):
            target = "xl/worksheets/sheet%d.xml" % idx
            if target not in names:
                continue
            xml = zf.read(target).decode("utf-8", "ignore")
            rows = []
            for row_xml in re.findall(r"<row[^>]*>(.*?)</row>", xml, re.S):
                cells = {}
                for m in re.finditer(r'<c r="([A-Z]+)(\d+)"([^>]*)>(.*?)</c>', row_xml, re.S):
                    col, _rw, attrs, body = m.group(1), m.group(2), m.group(3), m.group(4)
                    kind = re.search(r't="([^"]+)"', attrs)
                    val = re.search(r"<v>(.*?)</v>", body, re.S)
                    text = val.group(1) if val else ""
                    if kind and kind.group(1) == "s" and text:
                        try:
                            text = shared[int(text)]
                        except (ValueError, IndexError):
                            pass
                    elif kind and kind.group(1) == "inlineStr":
                        inner = re.search(r"<t[^>]*>(.*?)</t>", body, re.S)
                        text = unescape_xml(inner.group(1)) if inner else ""
                    else:
                        text = unescape_xml(text)
                    cells[col_index(col)] = text
                if not cells:
                    continue
                width = max(cells) + 1
                rows.append([cells.get(i, "") for i in range(width)])
                if len(rows) >= max_rows:
                    break
            if rows:
                out.append({"sheet": sheets[idx - 1], "rows": rows})
        return out


def unescape_xml(text):
    return (text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
            .replace("&apos;", "'").replace("&amp;", "&"))


def col_index(letters):
    total = 0
    for ch in letters:
        total = total * 26 + (ord(ch) - 64)
    return total - 1


def read_table(path, max_rows, stride=1):
    ext = os.path.splitext(path)[1].lower()
    if ext in (".csv", ".txt", ".tsv"):
        header, rows = read_text_table(path, max_rows)
        return header, rows
    if ext in (".xlsx", ".xls"):
        sheets = xlsx_table(path, max_rows)
        if not sheets:
            return [], []
        rows = sheets[0]["rows"]
        if not rows:
            return [], []
        first = rows[0]
        if any(to_num(c) is None for c in first if c.strip()):
            header = first
            body = rows[1:]
        else:
            header = ["Kolom %d" % (i + 1) for i in range(len(first))]
            body = rows
        return header, body
    return [], []


def profile_table(path, max_rows=50000):
    header, rows = read_table(path, max_rows)
    cols = []
    for i, name in enumerate(header):
        values = []
        blanks = 0
        for r in rows:
            if i >= len(r):
                blanks += 1
                continue
            v = to_num(r[i])
            if v is None:
                if not r[i].strip():
                    blanks += 1
                continue
            values.append(v)
        entry = {"column": name, "index": i, "numeric": len(values), "blank": blanks}
        if values:
            n = len(values)
            mean = sum(values) / n
            var = sum((v - mean) ** 2 for v in values) / n
            entry.update({
                "min": min(values),
                "max": max(values),
                "mean": mean,
                "std": var ** 0.5,
            })
        cols.append(entry)
    return cols, len(rows)


def json_bytes(obj):
    return json.dumps(obj, ensure_ascii=False).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "GasSensorDashboard/1.0"

    def log_message(self, fmt, *args):
        sys.stdout.write("%s - %s\n" % (self.address_string(), fmt % args))

    def send_payload(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, obj, code=200):
        self.send_payload(code, json_bytes(obj), "application/json; charset=utf-8")

    def do_GET(self):
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        query = {k: v[0] for k, v in parse_qs(parsed.query).items()}

        if path == "/api/catalog":
            try:
                self.send_json(load_catalog())
            except OSError as exc:
                self.send_json({"error": "katalog belum dibuat: %s" % exc}, 500)
            return
        if path == "/api/preview":
            self.api_preview(query)
            return
        if path == "/api/series":
            self.api_series(query)
            return
        if path == "/api/profile":
            self.api_profile(query)
            return
        if path == "/api/export":
            self.api_export(query)
            return
        if path == "/api/file":
            self.api_file(query)
            return
        if path == "/api/reveal":
            self.api_reveal(query)
            return
        if path == "/api/rescan":
            self.api_rescan()
            return
        if path == "/":
            path = "/index.html"
        self.serve_static(path)

    def serve_static(self, path):
        rel = path.lstrip("/").replace("/", os.sep)
        target = os.path.abspath(os.path.join(WEB, rel))
        if not target.startswith(WEB + os.sep) and target != os.path.join(WEB, "index.html"):
            self.send_payload(403, b"forbidden", "text/plain; charset=utf-8")
            return
        if not os.path.isfile(target):
            self.send_payload(404, b"not found", "text/plain; charset=utf-8")
            return
        ext = os.path.splitext(target)[1].lower()
        with open(target, "rb") as fh:
            body = fh.read()
        self.send_payload(200, body, MIME.get(ext, "application/octet-stream"))

    def api_preview(self, query):
        target = safe_path(query.get("path", ""))
        if not target or not os.path.isfile(target):
            self.send_json({"error": "berkas tidak ditemukan"}, 404)
            return
        limit = min(max(int(query.get("rows", "120")), 10), 400)
        max_cols = min(max(int(query.get("cols", "60")), 1), 500)
        ext = os.path.splitext(target)[1].lower()
        if ext in (".h5", ".zip", ".pdf"):
            self.send_json({"kind": ext.lstrip("."), "columns": [], "rows": [], "note": "Berkas biner/dokumen, gunakan tombol unduh."})
            return
        try:
            header, rows = read_table(target, limit)
        except (OSError, zipfile.BadZipFile, csv.Error) as exc:
            self.send_json({"error": "gagal membaca berkas: %s" % exc}, 500)
            return
        columns = header[:max_cols]
        body = [[r[i] if i < len(r) else "" for i in range(len(columns))] for r in rows]
        numeric = [i for i, name in enumerate(columns) if any(to_num(r[i] if i < len(r) else "") is not None for r in rows[:20])]
        self.send_json({
            "kind": ext.lstrip("."),
            "columns": columns,
            "rows": body,
            "numericColumns": numeric,
            "truncated": len(header) > max_cols,
            "totalColumns": len(header),
            "rowCount": len(body),
            "size": os.path.getsize(target),
        })

    def api_series(self, query):
        target = safe_path(query.get("path", ""))
        if not target or not os.path.isfile(target):
            self.send_json({"error": "berkas tidak ditemukan"}, 404)
            return
        column = int(query.get("column", "0"))
        max_points = min(max(int(query.get("points", "300")), 20), 2000)
        header, rows = read_table(target, 200000)
        if column >= len(header):
            self.send_json({"error": "kolom di luar jangkauan"}, 400)
            return
        total = len(rows)
        stride = max(1, total // max_points)
        xs, ys = [], []
        for i in range(0, total, stride):
            row = rows[i]
            if column >= len(row):
                continue
            val = to_num(row[column])
            if val is None:
                continue
            xs.append(i)
            ys.append(val)
        self.send_json({
            "column": header[column],
            "x": xs,
            "y": ys,
            "totalRows": total,
            "stride": stride,
        })

    def api_profile(self, query):
        target = safe_path(query.get("path", ""))
        if not target or not os.path.isfile(target):
            self.send_json({"error": "berkas tidak ditemukan"}, 404)
            return
        ext = os.path.splitext(target)[1].lower()
        if ext not in (".csv", ".txt", ".tsv", ".xlsx", ".xls"):
            self.send_json({"error": "profil hanya untuk berkas tabel"}, 400)
            return
        try:
            cols, row_count = profile_table(target)
        except (OSError, zipfile.BadZipFile, csv.Error) as exc:
            self.send_json({"error": "gagal memprofilkan: %s" % exc}, 500)
            return
        self.send_json({"path": query.get("path"), "rowCount": row_count, "columns": cols})

    def api_export(self, query):
        dataset = query.get("dataset", "")
        try:
            catalog = load_catalog()
        except OSError:
            self.send_json({"error": "katalog belum dibuat"}, 500)
            return
        entries = []
        for d in catalog.get("datasets", []):
            if dataset and dataset not in (d["id"], d["short"]):
                continue
            for f in d.get("fileList", []):
                entries.append([d["category"], d["short"], f["rel"], f["ext"], f["size"]])
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["kategori", "dataset", "berkas", "format", "ukuran_byte"])
        writer.writerows(entries)
        body = ("\ufeff" + buf.getvalue()).encode("utf-8")
        name = "daftar-berkas.csv" if not dataset else "daftar-berkas-%s.csv" % re.sub(r"[^a-z0-9]+", "-", dataset.lower())
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="%s"' % name)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def api_file(self, query):
        target = safe_path(query.get("path", ""))
        if not target or not os.path.isfile(target):
            self.send_json({"error": "berkas tidak ditemukan"}, 404)
            return
        ext = os.path.splitext(target)[1].lower()
        ctype = MIME.get(ext, "application/octet-stream")
        with open(target, "rb") as fh:
            body = fh.read()
        name = os.path.basename(target)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Disposition", 'attachment; filename="%s"' % name.replace('"', ""))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def api_reveal(self, query):
        target = safe_path(query.get("path", ""))
        if not target or not os.path.exists(target):
            self.send_json({"error": "path tidak ditemukan"}, 404)
            return
        try:
            if os.name == "nt":
                if os.path.isfile(target):
                    subprocess.Popen(["explorer", "/select,", os.path.normpath(target)])
                else:
                    subprocess.Popen(["explorer", os.path.normpath(target)])
            else:
                folder = target if os.path.isdir(target) else os.path.dirname(target)
                subprocess.Popen(["xdg-open", folder])
        except OSError as exc:
            self.send_json({"error": "tidak bisa membuka folder: %s" % exc}, 500)
            return
        self.send_json({"ok": True, "path": target})

    def api_rescan(self):
        if not _scan_lock.acquire(blocking=False):
            self.send_json({"error": "pemindaian sedang berjalan"}, 409)
            return
        try:
            script = os.path.join(HERE, "scan.py")
            result = subprocess.run([sys.executable, script], capture_output=True, text=True, timeout=900)
            if result.returncode != 0:
                self.send_json({"error": "pemindaian gagal", "output": result.stderr[-4000:]}, 500)
                return
            catalog = load_catalog()
            self.send_json({"ok": True, "catalog": catalog, "output": result.stdout[-4000:]})
        except subprocess.TimeoutExpired:
            self.send_json({"error": "pemindaian melebihi batas waktu"}, 500)
        finally:
            _scan_lock.release()


def main():
    if not os.path.isfile(CATALOG):
        print("Katalog belum ada, menjalankan pemindaian awal...")
        subprocess.run([sys.executable, os.path.join(HERE, "scan.py")], check=False)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print("Dashboard berjalan di http://%s:%d" % (HOST, PORT))
    print("Folder data:", DATA_ROOT)
    print("Tekan Ctrl+C untuk menghentikan.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer dihentikan.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

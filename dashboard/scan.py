# -*- coding: utf-8 -*-
"""Pemindai dataset sensor gas.

Menelusuri folder Datasets, mengekstrak metadata (jumlah file, format,
rekam data, sensor, kelas/label) lalu menulis katalog untuk dashboard.
Hanya memakai pustaka standar Python.
"""

import csv
import json
import os
import re
import sys
import zipfile
from collections import Counter, OrderedDict
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "Data Sensor Gas-20261207", "Datasets", "Datasets"))
OUT_DIR = os.path.join(HERE, "web", "data")

SKIP_DIRS = {"__MACOSX", ".idea", ".git", "node_modules"}
TEXT_EXT = {".csv", ".txt", ".tsv"}

CHEM_NAMES = {
    "anqi": "amonia",
    "ben": "benzena",
    "bingtong": "aseton",
    "jiaben": "toluena",
    "jiaquan": "formaldehida",
    "silvyixi": "tetrakloroetilena",
    "siqingfunan": "tetrahidrofuran",
    "yibingcun": "isopropanol",
    "yichun": "etanol",
    "yiquan": "asetaldehida",
    "yisuan": "asam asetat",
    "yisuanyizhi": "etil asetat",
    "zhengdingan": "n-butilamina",
    "zhengjiwan": "n-heksana",
}

META = OrderedDict([
    ("Calibration chemicals", {
        "short": "Kalibrasi Kimia",
        "category": "Kalibrasi & Karakterisasi",
        "subject": "Seleksi bahan kimia kalibrasi e-nose (Silhouette coefficient)",
        "desc": "Rekaman 41 kanal sensor (37 gas + 4 lingkungan) untuk 22 bahan kimia uji pada 3 level konsentrasi (30/50/100 ppm), masing-masing 10 pengulangan. Dipakai untuk memilih bahan kalibrasi terbaik dengan Silhouette coefficient.",
        "sensors_hint": 41,
        "unit": "ppm",
    }),
    ("Dataset for electronic nose from various beef cuts", {
        "short": "Potongan Daging Sapi",
        "category": "Kualitas Pangan",
        "subject": "12 potongan daging sapi (TVC & sensor gas)",
        "desc": "Data e-nose 12 potongan daging sapi dengan 11 sensor MOS (MQ2-MQ9, MQ135-MQ138) plus nilai TVC dan label kelas kesegaran per menit pengukuran.",
        "sensors_hint": 11,
        "unit": "menit",
    }),
    ("Mixed explosives dataset", {
        "short": "Bahan Peledak",
        "category": "Keamanan & Deteksi",
        "subject": "Deteksi campuran bahan peledak",
        "desc": "Matriks data sensor teraugmentasi dalam format HDF5 dengan label biner (Explosives / No_explosives) untuk klasifikasi deteksi bahan peledak.",
        "sensors_hint": None,
        "unit": "sample",
    }),
    ("MOS-Based Gas and NIR", {
        "short": "Buah & Sayur (MOS+NIR)",
        "category": "Pertanian & Pangan",
        "subject": "Kualitas buah dan sayur (MOS gas + NIR)",
        "desc": "Data 4 sensor (MQ135, MQ4, TGS2602, AS7263 NIR) untuk 10 komoditas (5 buah, 5 sayur) dengan label tingkat kematangan/kesegaran (Ripe, Unripe, Fresh).",
        "sensors_hint": 4,
        "unit": "observasi",
    }),
    ("Multi-Task Spiking Neural Network", {
        "short": "SNN Multi-Task",
        "category": "Referensi & Metode",
        "subject": "Metode SNN untuk pengenalan uap + estimasi konsentrasi",
        "desc": "Paket ini hanya berisi dokumen metodologi (PDF) untuk jaringan saraf spiking multi-task; tidak ada berkas data mentah yang disertakan.",
        "sensors_hint": None,
        "unit": "-",
    }),
    ("NH3H2 Gas mixture", {
        "short": "Campuran NH3/H2",
        "category": "Gas & Campuran Kimia",
        "subject": "Campuran gas NH3 dan H2",
        "desc": "52 ribu rekaman dengan 10 fitur sensor, konsentrasi Gas A (NH3) dan Gas B (H2) dalam ppm, serta 35 label kondisi campuran.",
        "sensors_hint": 10,
        "unit": "ppm",
    }),
    ("Staircase thermal modulation", {
        "short": "Modulasi Termal",
        "category": "Kalibrasi & Karakterisasi",
        "subject": "Modulasi termal bertingkat (staircase) pada e-nose",
        "desc": "Matriks respon sensor 99 siklus x 424 kolom dengan 11 kelas pola modulasi termal, disertai berkas label terpisah.",
        "sensors_hint": 424,
        "unit": "siklus",
    }),
    ("The dataset for pork adulteration", {
        "short": "Adulterasi Daging Babi",
        "category": "Kualitas Pangan",
        "subject": "Deteksi adulterasi daging babi pada daging sapi",
        "desc": "840 berkas rekaman 10 kanal sensor untuk 7 level campuran daging babi (0%, 10%, 25%, 50%, 75%, 90%, 100%), 60 baris per berkas.",
        "sensors_hint": 10,
        "unit": "baris",
    }),
])


def meta_for(name):
    for key, val in META.items():
        if name.startswith(key):
            return key, val
    return name, {
        "short": name[:28],
        "category": "Lainnya",
        "subject": name,
        "desc": "",
        "sensors_hint": None,
        "unit": "-",
    }


def count_lines(path):
    total = 0
    last = b""
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 20)
            if not chunk:
                break
            total += chunk.count(b"\n")
            last = chunk[-1:]
    if last and last != b"\n":
        total += 1
    return total


def has_header(path):
    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as fh:
            line = fh.readline(4096).strip()
    except OSError:
        return False
    if not line:
        return False
    first = re.split(r"[,\t;]", line)[0].strip().strip('"')
    return not re.fullmatch(r"-?\d+(\.\d+)?([eE][-+]?\d+)?", first)


def delimiter_of(path):
    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as fh:
            line = fh.readline(4096)
    except OSError:
        return ","
    if "," in line:
        return ","
    if ";" in line:
        return ";"
    if "\t" in line:
        return "\t"
    if len(line.split()) > 3:
        return " "
    return None


def numeric_rows(path, limit=None, delim=None):
    rows = []
    try:
        with open(path, "r", encoding="utf-8", errors="ignore", newline="") as fh:
            if delim:
                reader = csv.reader(fh, delimiter=delim)
            else:
                reader = csv.reader(fh)
            for row in reader:
                rows.append(row)
                if limit and len(rows) >= limit:
                    break
    except OSError:
        pass
    return rows


def xlsx_summary(path, label_col=None):
    """Baca ringkasan xlsx tanpa openpyxl: nama sheet, dimensi, shared strings."""
    out = {"sheets": [], "strings": [], "rows": 0, "cols": 0, "labels": Counter()}
    try:
        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
            wb = zf.read("xl/workbook.xml").decode("utf-8", "ignore")
            sheets = re.findall(r'<sheet name="([^"]+)"', wb)
            out["sheets"] = sheets
            if "xl/sharedStrings.xml" in names:
                ss = zf.read("xl/sharedStrings.xml").decode("utf-8", "ignore")
                out["strings"] = [re.sub(r"<[^>]+>", "", v) for v in re.findall(r"<t[^>]*>(.*?)</t>", ss, re.S)]
            max_row = 0
            max_col = 0
            for idx in range(1, len(sheets) + 1):
                target = "xl/worksheets/sheet%d.xml" % idx
                if target not in names:
                    continue
                xml = zf.read(target).decode("utf-8", "ignore")
                dim = re.search(r'<dimension ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"', xml)
                if dim:
                    max_row += int(dim.group(4))
                    max_col = max(max_col, col_index(dim.group(3)))
                if label_col:
                    pattern = r'<c r="%s(\d+)"[^>]*>(?:\s*<f>.*?</f>)?\s*<v>([^<]*)</v>' % label_col
                    for cell in re.finditer(pattern, xml):
                        out["labels"][cell.group(2)] += 1
            out["rows"] = max_row
            out["cols"] = max_col
    except (OSError, KeyError, zipfile.BadZipFile):
        pass
    return out


def col_index(letters):
    total = 0
    for ch in letters:
        total = total * 26 + (ord(ch) - 64)
    return total


def parse_calibration_name(base):
    stem = re.sub(r"^\d+-", "", base)
    stem = re.sub(r"-\d+$", "", stem)
    m = re.search(r"(\d+)\s*-?\s*ppm", stem)
    ppm = int(m.group(1)) if m else None
    chem = re.sub(r"(\d+)\s*-?\s*ppm", "", stem).strip("-")
    chem = re.sub(r"-{2,}", "-", chem).strip("-")
    return chem, ppm


def build_dataset(folder_name, folder_path):
    key, meta = meta_for(folder_name)
    files = []
    formats = Counter()
    data_files = 0
    total_bytes = 0
    label_counter = Counter()
    records = 0
    columns = None
    sensors = []
    docs = []
    notes = []
    metadata_files = []
    binary_only = False
    row_samples = []

    for dirpath, dirnames, filenames in os.walk(folder_path):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            full = os.path.join(dirpath, fname)
            if fname.startswith("._"):
                continue
            try:
                size = os.path.getsize(full)
            except OSError:
                continue
            ext = os.path.splitext(fname)[1].lower()
            rel = os.path.relpath(full, folder_path).replace("\\", "/")
            rel_root = os.path.relpath(full, ROOT).replace("\\", "/")
            formats[ext or "(tanpa ekstensi)"] += 1
            total_bytes += size
            files.append({"rel": rel, "path": rel_root, "size": size, "ext": ext})

            if ext == ".pdf":
                docs.append({"name": fname, "path": rel_root, "size": size})
                continue
            if ext == ".py":
                continue
            if ext == ".h5" and "explosives" in folder_name.lower():
                data_files += 1
                binary_only = True
                continue
            if ext in (".zip", ".h5", ".iml", ".name", ".xml", ".gitignore"):
                continue
            if ext in TEXT_EXT:
                if fname.lower() == "readme.txt":
                    metadata_files.append({"rel": rel, "path": rel_root, "size": size})
                    continue
                data_files += 1
                lines = count_lines(full)
                if has_header(full):
                    lines = max(lines - 1, 0)
                records += lines
                if columns is None and ext in (".csv", ".txt", ".tsv"):
                    probe = numeric_rows(full, limit=2, delim=delimiter_of(full))
                    if probe:
                        columns = max(len(r) for r in probe)
                    if len(row_samples) < 3:
                        row_samples.append({"file": rel, "rows": numeric_rows(full, limit=4, delim=delimiter_of(full))})

                if "pork" in folder_name.lower():
                    stem = os.path.splitext(fname)[0]
                    label_counter[stem.split("_")[0]] += 1
                elif "Calibration" in folder_name:
                    chem, ppm = parse_calibration_name(os.path.splitext(fname)[0])
                    label_counter[chem] += 1
                    if ppm:
                        label_counter["%d ppm" % ppm] += 1
                    head = numeric_rows(full, limit=3, delim=" ")
                    for row in head:
                        if len(row) > (columns or 0):
                            columns = len(row)
                elif "MOS-Based" in folder_name:
                    rows = numeric_rows(full, limit=400, delim=",")
                    for r in rows[1:]:
                        if len(r) >= 5 and r[4].strip():
                            label_counter[r[4].strip()] += 1
                    sensor = fname.split("-")[0].upper()
                    if sensor not in sensors:
                        sensors.append(sensor)
                elif "NH3H2" in folder_name:
                    rows = numeric_rows(full, limit=20000, delim=",")
                    if rows:
                        headers = [h.strip() for h in rows[0]]
                        try:
                            li = headers.index("Label")
                        except ValueError:
                            li = len(headers) - 1
                        for r in rows[1:]:
                            if len(r) > li and r[li].strip():
                                label_counter[r[li].strip()] += 1
            elif ext in (".xlsx", ".xls"):
                data_files += 1
                is_beef = "beef" in folder_name.lower()
                label_col = None
                if is_beef:
                    label_col = "C"
                elif "Staircase" in folder_name and fname.lower() == "label.xlsx":
                    label_col = "A"
                info = xlsx_summary(full, label_col)
                if info["rows"]:
                    records += info["rows"]
                if info["cols"]:
                    columns = max(columns or 0, info["cols"])
                for s in info["strings"]:
                    if re.fullmatch(r"MQ\d+|TGS\d+|AS\d+|MQ-?\d+", s.strip()) and s.strip() not in sensors:
                        sensors.append(s.strip())
                if info["labels"]:
                    label_counter.update(info["labels"])
                if is_beef:
                    row_samples.append({"file": rel, "sheets": info["sheets"], "columns": info["cols"], "rows": info["rows"]})

    if not os.path.isdir(folder_path):
        notes.append("Folder tidak ditemukan")

    if not sensors and meta.get("sensors_hint"):
        sensors = ["CH%d" % i for i in range(1, meta["sensors_hint"] + 1)]
        notes.append("Kanal sensor ditampilkan sebagai CH1..CH%d (tanpa nama eksplisit di file)" % meta["sensors_hint"])

    if "Calibration" in folder_name:
        columns = 52
        notes.append("Setiap baris TXT berisi 11 kolom metadata (waktu, ID, suhu, kelembapan) + 41 nilai sensor.")
        notes.append("Nama bahan kimia masih dalam transliterasi pinyin (mis. bingtong = aseton, yichun = etanol); konsentrasi 30/50/100 ppm.")

    if "MOS-Based" in folder_name:
        notes.append("Satu berkas per sensor per komoditas: as7263 (NIR 6 kanal), mq135, mq4, tgs2602.")
        notes.append("Kolom value berisi 'nama:angka'; nilai NIR berisi 6 panjang gelombang dipisah koma.")
        notes.append("Label kematangan/kesegaran dibaca dari feed ThingSpeak (Ripe, Unripe, Fresh, Rotten).")

    if "NH3H2" in folder_name:
        notes.append("Kolom: feature 1-10, Gas A (konsentrasi NH3), Gas B (konsentrasi H2), Label kondisi.")
        notes.append("14 label kondisi campuran, tiap kondisi ~1501 baris.")

    if "Staircase" in folder_name:
        notes.append("data.xlsx: matriks 99 siklus x 424 kolom respon sensor hasil modulasi termal bertingkat.")
        notes.append("label.xlsx: 11 kelas pola (masing-masing 9 siklus).")

    if "Multi-Task" in folder_name:
        notes.append("Paket hanya berisi dokumen PDF metodologi; tidak ada data mentah yang disertakan.")
    classes = []
    if label_counter:
        if "Calibration" in folder_name:
            chems = [(k, v) for k, v in label_counter.items() if not k.endswith("ppm")]
            ppms = [(k, v) for k, v in label_counter.items() if k.endswith("ppm")]
            classes = [{"name": CHEM_NAMES.get(k, k), "code": k, "count": v} for k, v in sorted(chems)]
            classes += [{"name": k, "count": v, "group": "konsentrasi"} for k, v in sorted(ppms)]
        elif "Staircase" in folder_name:
            classes = [{"name": "Pola %s" % k, "count": v} for k, v in sorted(label_counter.items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 999)]
        else:
            classes = [{"name": k, "count": v} for k, v in label_counter.most_common()]

    if "beef" in folder_name.lower():
        names = [c["name"] for c in classes]
        if sorted(names) == sorted(["1", "2", "3", "4"]):
            mapping = {"1": "Segar (TVC < 3)", "2": "Baik (3-4)", "3": "Waspada (4-5)", "4": "Busuk (>= 5)"}
            classes = [{"name": mapping.get(c["name"], c["name"]), "count": c["count"]} for c in classes]
        notes.append("12 sheet mewakili potongan daging; kolom: Minute, TVC, Label, lalu 11 sensor MQ.")
        notes.append("Label diturunkan dari ambang TVC: 1=<3, 2=3-4, 3=4-5, 4=>=5 (log CFU/g).")

    if "pork" in folder_name.lower() and classes:
        def pork_label(code):
            m = re.fullmatch(r"S(\d+)", code)
            if m:
                return "Babi %d%%" % int(m.group(1))
            return code
        classes = [{"name": pork_label(c["name"]), "code": c["name"], "count": c["count"], "group": "level campuran"} for c in classes]
        classes.sort(key=lambda c: int(re.sub(r"\D", "", c["name"]) or 0))
        notes.append("Kode berkas S000..S100 menyatakan persentase campuran daging babi (S000 = 0%, S100 = 100%).")
        notes.append("300 berkas berisi 60 baris, 120 berkas berisi 120 baris; tiap baris = 10 kanal sensor.")

    status = "siap"
    if binary_only and records == 0:
        status = "biner"
    if data_files == 0:
        status = "metadata"

    if "explosives" in folder_name.lower():
        label_path = os.path.join(folder_path, "mixed_explosives_dataset", "binary_labels_augmented.txt")
        if os.path.isfile(label_path):
            for line in open(label_path, "r", encoding="utf-8", errors="ignore"):
                text = line.strip()
                if text:
                    label_counter[text] += 1
            classes = [{"name": k, "count": v} for k, v in label_counter.most_common()]
            records = sum(label_counter.values())
            columns = 1
        sensors = ["Array sensor e-nose (HDF5)", "Label biner"]
        notes.append("Data sensor tersimpan dalam HDF5 teraugmentasi: mixed_explosives_dataset/sensors_data_augmented.h5")
        notes.append("Baris label pada binary_labels_augmented.txt berpasangan dengan sampel di file HDF5.")
        notes.append("Butuh h5py untuk membaca matriks sensor; dashboard hanya menampilkan label.")

    return {
        "id": re.sub(r"[^a-z0-9]+", "-", key.lower()).strip("-"),
        "name": folder_name,
        "short": meta["short"],
        "category": meta["category"],
        "subject": meta["subject"],
        "desc": meta["desc"],
        "unit": meta["unit"],
        "status": status,
        "files": len(files),
        "dataFiles": data_files,
        "bytes": total_bytes,
        "records": records,
        "columns": columns,
        "sensors": sensors,
        "classes": classes,
        "docs": docs,
        "notes": notes,
        "metadata": metadata_files,
        "formats": dict(formats.most_common()),
        "directory": folder_name,
        "samples": row_samples,
        "fileList": sorted(files, key=lambda f: f["rel"]),
    }


def main():
    if not os.path.isdir(ROOT):
        print("Folder dataset tidak ditemukan:", ROOT)
        return 1
    datasets = []
    for name in sorted(os.listdir(ROOT)):
        path = os.path.join(ROOT, name)
        if not os.path.isdir(path) or name in SKIP_DIRS:
            continue
        print("scan:", name)
        datasets.append(build_dataset(name, path))

    totals = {
        "datasets": len(datasets),
        "files": sum(d["files"] for d in datasets),
        "bytes": sum(d["bytes"] for d in datasets),
        "records": sum(d["records"] for d in datasets),
        "classes": sum(len(d["classes"]) for d in datasets),
        "sensors": len({s for d in datasets for s in d["sensors"]}),
        "docs": sum(len(d["docs"]) for d in datasets),
        "categories": len({d["category"] for d in datasets}),
    }

    catalog = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "root": ROOT,
        "totals": totals,
        "categories": sorted({d["category"] for d in datasets}),
        "datasets": datasets,
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "catalog.json"), "w", encoding="utf-8") as fh:
        json.dump(catalog, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT_DIR, "catalog.js"), "w", encoding="utf-8") as fh:
        fh.write("window.CATALOG = ")
        json.dump(catalog, fh, ensure_ascii=False)
        fh.write(";\n")

    print("\nRingkasan")
    for d in datasets:
        print(" - %-58s file=%-5d data=%-4d rekam=%-8d kelas=%d sensor=%d [%s]" % (
            d["short"], d["files"], d["dataFiles"], d["records"], len(d["classes"]), len(d["sensors"]), d["status"]))
    print("TOTAL file=%d rekam=%d kelas=%d" % (totals["files"], totals["records"], totals["classes"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())

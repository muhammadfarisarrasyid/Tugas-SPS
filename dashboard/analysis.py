# -*- coding: utf-8 -*-
"""Analisis PCA / LDA / Silhouette untuk dashboard.

Memakai fungsi ekstraksi fitur dari Class_test.py (dataset "Calibration
chemicals selection for electronic noses based on Silhouette coefficient"),
lalu menyimpan hasilnya ke web/data/analysis.js agar bisa digambar dashboard.

Jalankan:  python dashboard/analysis.py
Butuh: numpy, pandas, scikit-learn (matplotlib hanya di-import oleh Class_test).
"""

import importlib.util
import json
import os
import sys
from datetime import datetime

os.environ.setdefault("MPLBACKEND", "Agg")  # jangan buka jendela grafik

import numpy as np
from sklearn import decomposition
from sklearn.cluster import KMeans
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis
from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score,
                             precision_recall_fscore_support, silhouette_samples,
                             silhouette_score)
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.abspath(os.path.join(
    HERE, "..", "Data Sensor Gas-20261207", "Datasets", "Datasets",
    "Calibration chemicals selection for electronic noses based on Silhouette coefficient", "data"))
CLASS_TEST = os.path.join(PKG, "code", "Class_test.py")
SUBSETS = [
    ("jiaozhdf", "Kalibrasi Kimia - jiaozhdf"),
    ("jiaozhun", "Kalibrasi Kimia - jiaozhun"),
]
OUT_DIR = os.path.join(HERE, "web", "data")


def load_class_test():
    spec = importlib.util.spec_from_file_location("class_test", CLASS_TEST)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def r(v, d=4):
    return float(round(float(v), d))


def silhouette_block(X, labels):
    labels = np.asarray(labels)
    uniq = sorted(np.unique(labels).tolist())
    avg = silhouette_score(X, labels)
    samples = silhouette_samples(X, labels)
    per = []
    for c in uniq:
        vals = np.sort(samples[labels == c])[::-1]
        per.append({"label": int(c), "mean": r(vals.mean()), "values": [r(v, 3) for v in vals]})
    return {"score": r(avg), "clusters": per}


def analyze(ct, subset, title):
    folder = os.path.join(PKG, "dataset", subset)
    file_list, names = ct.eachFile(folder)
    print("[%s] %d berkas, ekstraksi fitur..." % (subset, len(file_list)))
    norm = ct.normalization(file_list, names)
    X, y = ct.split_xy(norm)
    X = X.to_numpy(dtype=float)
    y = y.to_numpy(dtype=int)

    pca = decomposition.PCA(n_components=min(10, X.shape[1]))
    Xp = pca.fit_transform(X)
    var = pca.explained_variance_ratio_ * 100

    lda = LinearDiscriminantAnalysis()
    Xl = lda.fit(X, y).transform(X)
    lda_var = (lda.explained_variance_ratio_ * 100) if hasattr(lda, "explained_variance_ratio_") else []

    x_tr, x_te, y_tr, y_te = train_test_split(X, y, test_size=0.25, random_state=0, stratify=y)
    clf = LinearDiscriminantAnalysis().fit(x_tr, y_tr)
    y_pred = clf.predict(x_te)
    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=0)
    cv_scores = cross_val_score(LinearDiscriminantAnalysis(), X, y, cv=cv)
    classes = sorted(np.unique(y).tolist())
    prec, rec, f1, sup = precision_recall_fscore_support(y_te, y_pred, labels=classes, zero_division=0)
    cm = confusion_matrix(y_te, y_pred, labels=classes)

    km = KMeans(n_clusters=len(classes), random_state=10, n_init=10).fit(X)

    sil = {
        "true_full": dict(silhouette_block(X, y), title="Label asli - semua fitur (215)"),
        "true_pca": dict(silhouette_block(Xp[:, :2], y), title="Label asli - PCA 2D"),
        "true_lda": dict(silhouette_block(Xl[:, :2], y), title="Label asli - LDA 2D"),
        "kmeans_full": dict(silhouette_block(X, km.labels_ + 1), title="KMeans (k=%d) - semua fitur" % len(classes)),
    }

    files = [os.path.splitext(n)[0] for n in names]
    return {
        "id": subset,
        "title": title,
        "samples": int(X.shape[0]),
        "features": int(X.shape[1]),
        "classes": [{"label": int(c), "name": ct.CLASS_NAMES.get(c, str(c)),
                     "count": int((y == c).sum())} for c in classes],
        "y": y.tolist(),
        "files": files,
        "pca": {
            "variance": [r(v, 2) for v in var],
            "points": [[r(a, 3) for a in row[:3]] for row in Xp],
        },
        "lda": {
            "variance": [r(v, 2) for v in lda_var][:10],
            "points": [[r(a, 3) for a in row[:3]] for row in Xl],
            "accuracy": r(accuracy_score(y_te, y_pred)),
            "f1_macro": r(f1_score(y_te, y_pred, average="macro", zero_division=0)),
            "cv_mean": r(cv_scores.mean()),
            "cv_std": r(cv_scores.std()),
            "cv_scores": [r(s) for s in cv_scores],
            "test_size": int(len(y_te)),
            "train_size": int(len(y_tr)),
            "report": [{"label": int(c), "precision": r(p), "recall": r(q), "f1": r(f), "support": int(s)}
                       for c, p, q, f, s in zip(classes, prec, rec, f1, sup)],
            "confusion": cm.tolist(),
        },
        "silhouette": sil,
        "kmeans_labels": (km.labels_ + 1).tolist(),
    }


def main():
    if not os.path.exists(CLASS_TEST):
        sys.exit("Class_test.py tidak ditemukan: %s" % CLASS_TEST)
    ct = load_class_test()
    results = []
    for subset, title in SUBSETS:
        if os.path.isdir(os.path.join(PKG, "dataset", subset)):
            try:
                results.append(analyze(ct, subset, title))
            except Exception as exc:  # lanjutkan subset lain
                print("[%s] gagal: %s" % (subset, exc))
    out = {
        "generatedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "source": "Class_test.py (Calibration chemicals selection ... Silhouette coefficient)",
        "method": "Filter trimmed-mean, fitur dR + 4 EMA (43 sensor x 5 = 215 fitur), Z-score",
        "datasets": results,
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    payload = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT_DIR, "analysis.json"), "w", encoding="utf-8") as f:
        f.write(payload)
    with open(os.path.join(OUT_DIR, "analysis.js"), "w", encoding="utf-8") as f:
        f.write("window.ANALYSIS = " + payload + ";\n")
    for d in results:
        print("[%s] sampel=%d, akurasi LDA=%.3f, silhouette(label asli)=%.3f"
              % (d["id"], d["samples"], d["lda"]["accuracy"], d["silhouette"]["true_full"]["score"]))
    print("Selesai -> web/data/analysis.js")


if __name__ == "__main__":
    main()

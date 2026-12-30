"""
Tao bo du lieu gia lap hoan toan (100% synthetic, random seed co dinh = 42)
phuc vu trinh dien va kiem thu he thong Graduation tren may khac.

LUU Y QUAN TRONG:
- KHONG lay mau tu ho so benh nhi that.
- KHONG chua ngay sinh (date_of_birth), ma benh nhan, ho ten, hay thong tin ca nhan.
- KHONG thay the du lieu nghien cuu chinh thuc trong bao cao do an.
"""
from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

SEED = 42
TOTAL_ENCOUNTERS = 80_000

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DIR = ROOT / "sample_data"
PROVINCES_JSON = ROOT / "seasonal_disease_backend/app/resources/province_regions_63.json"
ICD_JSON = SAMPLE_DIR / "_public_icd10_catalog.json"
GUIDANCE_JSON = SAMPLE_DIR / "_public_parent_guidance.json"
EXTRA_TREES_MODEL = ROOT / "seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.joblib"
SYNTH_TRAIN_HISTORY = ROOT / "seasonal_disease_backend/app/ml/seasonal_forecast_data/train_history.xlsx"


def build_seasonal_profile(group_name: str, rng: np.random.Generator) -> tuple[float, float, str]:
    """Gan dac trung mua vu/nhom tuoi theo kien thuc dich te hoc pho thong (hoan toan gia lap)."""
    low = group_name.lower()
    if any(k in low for k in ("viêm phổi", "phế quản", "họng", "amidan", "hô hấp", "hen", "cúm")):
        # Dinh mua mua / chuyen mua thang 9-11, tap trung nhom duoi 5 tuoi
        return 10.0, 0.42, "young_child"
    if any(k in low for k in ("sốt xuất huyết", "sốt virút", "tay chân miệng", "sởi", "thủy đậu")):
        # Dinh mua mua thang 6-10
        return 8.0, 0.50, "child"
    if any(k in low for k in ("ỉa chảy", "tiêu hóa", "dạ dày", "ruột", "nhiễm khuẩn đường ruột")):
        # Dinh cuoi mua kho - dau mua mua thang 2-5
        return 3.5, 0.35, "infant_toddler"
    if any(k in low for k in ("chấn thương", "gãy xương", "bỏng", "ngộ độc", "tai nạn")):
        # Tang nhe mua he, nhom tuoi lon hon
        return 6.5, 0.20, "older_child"
    return float(rng.uniform(1.0, 12.0)), float(rng.uniform(0.12, 0.32)), "mixed"


def sample_month_age(profile: str, size: int, rng: np.random.Generator) -> np.ndarray:
    """Sinh so thang tuoi (0..203 thang) theo phan bo gia lap cho tung nhom benh."""
    if profile == "infant_toddler":
        probs = [0.34, 0.46, 0.12, 0.06, 0.02]
    elif profile == "young_child":
        probs = [0.22, 0.52, 0.17, 0.07, 0.02]
    elif profile == "child":
        probs = [0.10, 0.40, 0.32, 0.14, 0.04]
    elif profile == "older_child":
        probs = [0.04, 0.22, 0.34, 0.30, 0.10]
    else:
        probs = [0.14, 0.38, 0.25, 0.17, 0.06]
    # 5 nhom tuoi: <1 tuoi (0..11), 1-5 tuoi (12..60), 6-10 tuoi (61..120), 11-15 tuoi (121..180), >15 tuoi (181..203)
    buckets = rng.choice(5, size=size, p=probs)
    ranges = [(0, 12), (12, 61), (61, 121), (121, 181), (181, 204)]
    out = np.empty(size, dtype=np.int32)
    for b, (lo, hi) in enumerate(ranges):
        mask = buckets == b
        if mask.any():
            out[mask] = rng.integers(lo, hi, size=int(mask.sum()))
    return out


def main() -> None:
    rng = np.random.default_rng(SEED)

    provinces = json.loads(PROVINCES_JSON.read_text(encoding="utf-8"))
    icds = json.loads(ICD_JSON.read_text(encoding="utf-8"))
    guidance = json.loads(GUIDANCE_JSON.read_text(encoding="utf-8"))

    # 1. Workbook danh muc ma benh ICD-10 (01_danh_muc_ma_benh_icd10.xlsx)
    icd_df = pd.DataFrame(icds)
    icd_out = SAMPLE_DIR / "01_danh_muc_ma_benh_icd10.xlsx"
    with pd.ExcelWriter(icd_out, engine="openpyxl") as w:
        icd_df.to_excel(w, sheet_name="DS-MaBenh", index=False)
    print(f"[1/5] Written {icd_out.name} ({len(icd_df)} rows)")

    # 2. Workbook phan mien 63 tinh/thanh (04_phan_mien_dia_phuong_63_tinh.xlsx)
    prov_rows = [
        {
            "province_code": p["province_code"],
            "province_name": p["display_name"],
            "mien_code": p["region_code"],
            "mien": p["region_name"],
            "aliases": "; ".join(p.get("aliases", [])),
        }
        for p in provinces
    ]
    prov_out = SAMPLE_DIR / "04_phan_mien_dia_phuong_63_tinh.xlsx"
    with pd.ExcelWriter(prov_out, engine="openpyxl") as w:
        pd.DataFrame(prov_rows).to_excel(w, sheet_name="DS-TinhThanh-Mien", index=False)
    print(f"[2/5] Written {prov_out.name} ({len(prov_rows)} rows)")

    # 3. Workbook huong dan phu huynh mau (03_huong_dan_phu_huynh_mau.xlsx)
    guide_out = SAMPLE_DIR / "03_huong_dan_phu_huynh_mau.xlsx"
    with pd.ExcelWriter(guide_out, engine="openpyxl") as w:
        pd.DataFrame(guidance).to_excel(w, sheet_name="HuongDan-PhuHuynh", index=False)
    print(f"[3/5] Written {guide_out.name} ({len(guidance)} rows)")

    # Map nhom benh -> danh sach ma ICD hop le
    group_to_icds: dict[str, list[str]] = {}
    for row in icds:
        g = row.get("TENNHOMICD")
        code = row.get("MAICD")
        if g and code:
            group_to_icds.setdefault(g, []).append(code)

    # Doc danh sach nhom benh da huan luyen tu Extra Trees (KHONG doc du lieu benh nhan!)
    pipe = joblib.load(EXTRA_TREES_MODEL)
    cat_enc = pipe.named_steps["preprocess"].transformers_[0][1]
    trained_groups = [g for g in cat_enc.categories_[0] if g in group_to_icds]
    print(f"Loaded {len(trained_groups)} trained disease groups from Extra Trees encoder")

    # 4. Tao train_history.xlsx GIA LAP 100% (chi 1 dong/combo nhom benh x 5 nhom tuoi = ~1.120 dong)
    # Forecast service chi dung train_history.xlsx de lay danh sach (disease_group, age_group) da hoc.
    age_rep_months = [6, 36, 96, 156, 198]  # <1t, 1-5t, 6-10t, 11-15t, >15t (khop Extra Trees)
    train_rows = []
    for g in trained_groups:
        rep_icd = group_to_icds[g][0]
        for m_age in age_rep_months:
            train_rows.append({
                "icdNV": rep_icd,
                "icdxuatvien": rep_icd,
                "check_in_date": "2024-01-15",
                "month_age": m_age,
                "gender": "Nam",
            })
    SYNTH_TRAIN_HISTORY.parent.mkdir(parents=True, exist_ok=True)
    with pd.ExcelWriter(SYNTH_TRAIN_HISTORY, engine="openpyxl") as w:
        pd.DataFrame(train_rows).to_excel(w, sheet_name="DS-BenhNhan", index=False)
        icd_df.to_excel(w, sheet_name="DS-MaBenh", index=False)
    print(f"[4/5] Written synthetic {SYNTH_TRAIN_HISTORY.relative_to(ROOT)} ({len(train_rows)} placeholder rows, NO PII)")

    # 5. Tao 80.000 luot kham gia lap 4 nam (2021-05 -> 2025-04, du 48 thang, 4 mua kho & 4 mua mua)
    # Chon 65 nhom benh tieu bieu (gom cac nhom pho bien trong nhi khoa + da dang nhom khac)
    priority_keywords = (
        "viêm phổi", "viêm họng", "viêm phế quản", "hen", "ỉa chảy", "sốt xuất huyết",
        "tay chân miệng", "viêm mũi", "cúm", "viêm tai", "viêm dạ dày", "viêm kết mạc",
        "nhiễm khuẩn", "sốt", "dị ứng", "mề đay", "thủy đậu", "quai bị", "sởi", "động kinh",
        "thiếu máu", "suy dinh dưỡng", "chấn thương", "bỏng", "viêm đường tiết niệu",
    )
    priority_groups = [g for g in trained_groups if any(k in g.lower() for k in priority_keywords)]
    remaining = [g for g in trained_groups if g not in priority_groups]
    extra_pick = list(rng.choice(remaining, size=min(40, len(remaining)), replace=False))
    selected_groups = list(dict.fromkeys(priority_groups + extra_pick))

    # Trong so Zipf gia lap cho cac nhom benh (top nhom nhieu luot, nhom duoi it hon)
    ranks = np.arange(1, len(selected_groups) + 1, dtype=float)
    base_weights = 1.0 / np.power(ranks + 1.5, 1.05)
    base_weights /= base_weights.sum()

    # 48 thang: 2021-05 -> 2025-04
    periods = []
    y, m = 2021, 5
    for _ in range(48):
        periods.append((y, m))
        m += 1
        if m == 13:
            m = 1
            y += 1

    # Xu huong theo nam (2021 thap hon do Covid -> tang 2022-2023 -> on dinh 2024-2025)
    year_factor = {2021: 0.78, 2022: 0.96, 2023: 1.12, 2024: 1.06, 2025: 1.04}
    profiles = {g: build_seasonal_profile(g, rng) for g in selected_groups}

    # Tinh trong so cho ma tran (48 thang x N nhom benh)
    cell_weights = np.zeros((len(periods), len(selected_groups)), dtype=float)
    for pi, (yy, mm) in enumerate(periods):
        yf = year_factor.get(yy, 1.0)
        # Tang nhe vao mua mua (5..11) tong the
        rainy_boost = 1.14 if 5 <= mm <= 11 else 0.88
        for gi, g in enumerate(selected_groups):
            peak_m, amp, _ = profiles[g]
            wave = 1.0 + amp * math.cos(2 * math.pi * (mm - peak_m) / 12.0)
            noise = float(rng.uniform(0.88, 1.12))
            cell_weights[pi, gi] = base_weights[gi] * yf * rainy_boost * wave * noise

    cell_probs = cell_weights.ravel() / cell_weights.sum()
    cell_counts = rng.multinomial(TOTAL_ENCOUNTERS, cell_probs).reshape(cell_weights.shape)

    # Trong so 63 tinh thanh (tap trung TP.HCM, Ha Noi, Nam Bo, dong thoi phu du 63 tinh)
    prov_codes = [p["province_code"] for p in provinces]
    prov_names = [p["display_name"] for p in provinces]
    prov_w = np.ones(len(provinces), dtype=float)
    for i, p in enumerate(provinces):
        if p["province_code"] == "79":      # TP.HCM
            prov_w[i] = 18.0
        elif p["province_code"] == "01":    # Ha Noi
            prov_w[i] = 10.0
        elif p["province_code"] in ("74", "75", "77", "80", "82", "83", "87", "92"):
            prov_w[i] = 4.0
        elif p["region_code"] == "south":
            prov_w[i] = 2.2
        elif p["region_code"] == "central":
            prov_w[i] = 1.4
        else:
            prov_w[i] = 1.2
    prov_w /= prov_w.sum()

    def days_in_month(yy: int, mm: int) -> int:
        nxt = date(yy + (1 if mm == 12 else 0), 1 if mm == 12 else mm + 1, 1)
        return (nxt - timedelta(days=1)).day

    out_icd_nv = []
    out_icd_xv = []
    out_dates = []
    out_month_ages = []
    out_genders = []
    out_pcodes = []
    out_pnames = []

    for pi, (yy, mm) in enumerate(periods):
        dim = days_in_month(yy, mm)
        for gi, g in enumerate(selected_groups):
            cnt = int(cell_counts[pi, gi])
            if cnt <= 0:
                continue
            cand_icds = group_to_icds[g]
            # 1-5 ma ICD dai dien trong nhom de phan tich ICD cu the da dang nhung van tap trung
            pool = cand_icds[: min(6, len(cand_icds))]
            if len(pool) > 1:
                iw = 1.0 / np.arange(1, len(pool) + 1, dtype=float)
                iw /= iw.sum()
                chosen_icd = rng.choice(pool, size=cnt, p=iw)
            else:
                chosen_icd = np.repeat(pool[0], cnt)

            days = rng.integers(1, dim + 1, size=cnt)
            dates = [f"{yy:04d}-{mm:02d}-{int(d):02d}" for d in days]
            ages = sample_month_age(profiles[g][2], cnt, rng)
            genders = rng.choice(["Nam", "Nữ"], size=cnt, p=[0.54, 0.46])
            p_idx = rng.choice(len(provinces), size=cnt, p=prov_w)

            out_icd_nv.extend(chosen_icd.tolist())
            out_icd_xv.extend(chosen_icd.tolist())
            out_dates.extend(dates)
            out_month_ages.extend(ages.tolist())
            out_genders.extend(genders.tolist())
            out_pcodes.extend([prov_codes[int(i)] for i in p_idx])
            out_pnames.extend([prov_names[int(i)] for i in p_idx])

    df_patients = pd.DataFrame({
        "icdNV": out_icd_nv,
        "icdxuatvien": out_icd_xv,
        "check_in_date": out_dates,
        "month_age": out_month_ages,
        "gender": out_genders,
        "province_code": out_pcodes,
        "province_name": out_pnames,
    })
    # Xao tron thu tu dong voi seed co dinh
    df_patients = df_patients.sample(frac=1.0, random_state=SEED).reset_index(drop=True)

    enc_out = SAMPLE_DIR / "02_du_lieu_kham_gia_lap_80k.xlsx"
    with pd.ExcelWriter(enc_out, engine="openpyxl") as w:
        df_patients.to_excel(w, sheet_name="DS-BenhNhan", index=False)
    print(f"[5/5] Written {enc_out.name} ({len(df_patients)} synthetic rows, {enc_out.stat().st_size/1024/1024:.2f} MB)")


if __name__ == "__main__":
    main()

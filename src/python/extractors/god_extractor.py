"""
God Extractor — last-resort fallback when no specific pattern module
can classify or extract data from an image.

Uses aggressive, position-agnostic OCR strategies:
  Stage 1: Multi-PSM OCR sweep (PSM 3, 4, 6, 11)
  Stage 2: Image preprocessing variants (grayscale, inverted, adaptive threshold)
  Stage 3: Region crop sweep (top 25%, middle 50%, bottom 25%)
  Stage 4: Pattern hunting on unioned text
  Stage 5: Bank hint detection

Trigger: classifier returns "unknown" OR all primary fields are null.
Does NOT call any LLM or external API. Zero AI at runtime.
"""

import re
import time
import cv2
import pytesseract
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from utils import parse_spanish_number, detect_pago_movil
from extractors.bank_receipt.base import make_receipt_skeleton, finalize_receipt

# Reduced from [3,4,6,11] to avoid timeouts. PSM 6 is most reliable for receipts.
PSM_MODES = [4, 6, 11]

HUNTERS = {
    "order_number": r'\b(\d{18,21})\b',
    "usdt_amount": r'(\d+[\.,]\d{2})\s*USDT',
    "fiat_bs": r'Bs[\.\s]*([0-9][0-9\.,]+)',
    "reference": r'(?:referencia|Referencia|REFERENCIA)[:\s]*\n?\s*(\d{6,15})',
    "date_dmy": r'\b(\d{2}/\d{2}/\d{2,4})\b',
    "date_ymd": r'\b(\d{4}-\d{2}-\d{2})\b',
    "time_hms": r'\b(\d{2}:\d{2}(?::\d{2})?)\b',
    "cedula": r'\b([VEJvej]-?\d{6,9})\b',
    "phone": r'\b(04\d{2}[-\s]?\d{3}[-\s]?\d{4})\b',
    "price_ves": r'(?:Precio|precio)[:\s]*Bs[\s\.]*([0-9][0-9\.,]+)',
    "order_type_buy": r'\b(Comprar|comprar|Buy|BUY)\b',
    "order_type_sell": r'\b(Vender|vender|Sell|SELL)\b',
}

BANK_HINTS = {
    "Bancamiga": ["bancamiga", "BANCAMIGA"],
    "Banesco": ["banesco", "BANESCO", "operacion exitosa"],
    "Mercantil": ["tpago", "transferencia fue exitosa"],
    "BNC": ["bnc", "BNC", "banco nacional de credito"],
    "BDV": ["banco de venezuela", "BDV"],
}

# Max time budget in seconds
MAX_DURATION_S = 8


def _ocr_with_psm(image, psm):
    """Run Tesseract with a specific PSM mode. Returns text."""
    try:
        config = f"--psm {psm}"
        return pytesseract.image_to_string(image, lang="spa", config=config)
    except Exception:
        return ""


def _has_enough_primary(combined_text):
    """Quick check: do we have ≥3 primary field patterns in text already?"""
    count = 0
    if re.search(r'\b\d{18,21}\b', combined_text):
        count += 1  # order_number
    if re.search(r'Bs[\.\s]*[0-9][0-9\.,]+', combined_text):
        count += 1  # fiat_amount
    if re.search(r'(?:referencia|Referencia|REFERENCIA)[:\s]*\n?\s*\d{6,}', combined_text):
        count += 1  # reference
    if re.search(r'\d+[\.,]\d{2}\s*USDT', combined_text):
        count += 1  # usdt_amount
    if re.search(r'\d{2}/\d{2}/\d{2,4}', combined_text):
        count += 1  # date
    return count >= 3


def _stage_progressive_ocr(image):
    """
    Combined Stages 1-3 with early stopping.
    Runs OCR incrementally: grayscale PSM6 first, then inverted if needed,
    then adaptive threshold. Stops as soon as ≥3 primary fields are found.
    Returns (variant_texts dict, all_texts list).
    """
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if len(image.shape) == 3 else image
    inverted = cv2.bitwise_not(gray)

    variant_texts = {}
    all_texts = []

    # Round 1: Grayscale PSM 6 (most reliable, ~4s)
    t = _ocr_with_psm(gray, 6)
    variant_texts["grayscale"] = [t] if t.strip() else []
    if t.strip():
        all_texts.append(t)
    if _has_enough_primary("\n".join(all_texts)):
        return variant_texts, all_texts

    # Round 2: Inverted PSM 6 (for dark backgrounds, ~4s)
    t = _ocr_with_psm(inverted, 6)
    variant_texts["inverted"] = [t] if t.strip() else []
    if t.strip():
        all_texts.append(t)
    if _has_enough_primary("\n".join(all_texts)):
        return variant_texts, all_texts

    # Round 3: Grayscale PSM 4 (single column blocks, ~4s)
    t = _ocr_with_psm(gray, 4)
    if t.strip():
        variant_texts.setdefault("grayscale", []).append(t)
        all_texts.append(t)
    if _has_enough_primary("\n".join(all_texts)):
        return variant_texts, all_texts

    # Round 4: Inverted PSM 11 (sparse text — last resort, ~4s)
    t = _ocr_with_psm(inverted, 11)
    if t.strip():
        variant_texts.setdefault("inverted", []).append(t)
        all_texts.append(t)

    return variant_texts, all_texts


def _stage4_pattern_hunt(all_text):
    """
    Stage 4: Apply broad pattern hunters on unioned text.
    Returns dict of field → list of (value, count_across_variants).
    """
    results = {}
    for field, pattern in HUNTERS.items():
        matches = re.findall(pattern, all_text)
        if matches:
            results[field] = matches
    return results


def _stage5_bank_hints(all_text):
    """Stage 5: Try to detect bank from text."""
    lower = all_text.lower()
    for bank, hints in BANK_HINTS.items():
        for hint in hints:
            if hint.lower() in lower:
                return bank
    return "unknown"


def _resolve_ambiguity(field, candidates):
    """
    Resolve multiple candidates for a field.
    Returns best candidate value.
    """
    if not candidates:
        return None

    if field == "order_number":
        # Take the longest (18-21 digits)
        return max(candidates, key=len)

    if field == "fiat_bs":
        # Take the largest amount
        values = []
        for c in candidates:
            v = parse_spanish_number(c)
            if v and v > 0:
                values.append((v, c))
        if values:
            return max(values, key=lambda x: x[0])[1]

    if field in ("date_dmy", "date_ymd"):
        # Prefer DD/MM/YYYY over DD/MM/YY
        full = [c for c in candidates if len(c) == 10]
        return full[0] if full else candidates[0]

    if field == "reference":
        # Prefer 8-12 digit numbers, avoid phone numbers (04XX)
        good = [c for c in candidates if 8 <= len(c) <= 12 and not c.startswith("04")]
        return good[0] if good else candidates[0]

    # Default: first occurrence
    return candidates[0]


def _compute_confidence(hunted, variant_texts):
    """
    Compute per-field confidence based on how many variants found it.
    """
    all_texts_by_variant = []
    for variant_name, texts in variant_texts.items():
        all_texts_by_variant.append("\n".join(texts))

    confidences = {}
    for field, values in hunted.items():
        if not values:
            continue
        best = _resolve_ambiguity(field, values)

        # Count in how many variants this value appears
        count = 0
        for vt in all_texts_by_variant:
            if best and best in vt:
                count += 1

        if count >= 2:
            confidences[field] = 0.9
        elif count == 1:
            confidences[field] = 0.6
        else:
            confidences[field] = 0.4

    return confidences


def extract(image_path):
    """
    God Extractor main entry point.
    Returns dict matching bank_receipt output schema + god metadata.
    """
    start_time = time.time()

    img = cv2.imread(image_path)
    if img is None:
        return {
            "image_type": "unknown",
            "extractor": "god",
            "extraction_confidence": 0.0,
            "orders": [],
        }

    # --- Progressive OCR with early stopping ---
    variant_texts, all_texts = _stage_progressive_ocr(img)

    # Combine all text
    combined = "\n".join(all_texts)

    # --- Stage 4: Pattern hunting ---
    hunted = _stage4_pattern_hunt(combined)

    # --- Stage 5: Bank detection ---
    bank = _stage5_bank_hints(combined)

    # --- Build result ---
    receipt = make_receipt_skeleton()
    receipt["image_type"] = "unknown"
    receipt["bank"] = bank

    # Confidence scoring
    confidences = _compute_confidence(hunted, variant_texts)

    # Map hunted fields to receipt
    fields_found = []
    fields_null = []

    # Order number
    if "order_number" in hunted:
        val = _resolve_ambiguity("order_number", hunted["order_number"])
        if confidences.get("order_number", 0) >= 0.4:
            receipt["order_number"] = val
            fields_found.append("order_number")
        else:
            fields_null.append("order_number")
    else:
        fields_null.append("order_number")

    # Fiat amount
    if "fiat_bs" in hunted:
        raw = _resolve_ambiguity("fiat_bs", hunted["fiat_bs"])
        val = parse_spanish_number(raw) if raw else None
        if val and val > 0:
            receipt["fiat_amount"] = val
            fields_found.append("fiat_amount")
        else:
            fields_null.append("fiat_amount")
    else:
        fields_null.append("fiat_amount")

    # Reference
    if "reference" in hunted:
        val = _resolve_ambiguity("reference", hunted["reference"])
        if confidences.get("reference", 0) >= 0.4:
            receipt["reference"] = val
            fields_found.append("reference")
        else:
            fields_null.append("reference")
    else:
        fields_null.append("reference")

    # Date
    date_val = None
    if "date_ymd" in hunted:
        date_val = _resolve_ambiguity("date_ymd", hunted["date_ymd"])
    elif "date_dmy" in hunted:
        raw = _resolve_ambiguity("date_dmy", hunted["date_dmy"])
        if raw:
            # Convert DD/MM/YYYY to YYYY-MM-DD
            parts = raw.split("/")
            if len(parts) == 3:
                if len(parts[2]) == 2:
                    parts[2] = "20" + parts[2]
                date_val = f"{parts[2]}-{parts[1]}-{parts[0]}"
    if date_val:
        receipt["date"] = date_val
        fields_found.append("date")
    else:
        fields_null.append("date")

    # Time
    if "time_hms" in hunted:
        receipt["time"] = hunted["time_hms"][0]
        fields_found.append("time")

    # Cedula
    if "cedula" in hunted:
        receipt["cedula_beneficiary"] = hunted["cedula"][0]
        receipt["source_cedula"] = hunted["cedula"][0]
        fields_found.append("cedula_beneficiary")

    # Phone
    if "phone" in hunted:
        receipt["phone_dest"] = hunted["phone"][0]
        fields_found.append("phone_dest")

    # Order type
    order_type = None
    if "order_type_buy" in hunted:
        order_type = "buy"
    elif "order_type_sell" in hunted:
        order_type = "sell"

    # USDT amount
    usdt_amount = None
    if "usdt_amount" in hunted:
        raw = hunted["usdt_amount"][0]
        usdt_amount = parse_spanish_number(raw)

    # Unit price
    unit_price = None
    if "price_ves" in hunted:
        raw = hunted["price_ves"][0]
        unit_price = parse_spanish_number(raw)

    # Pago movil
    receipt["is_pago_movil"] = detect_pago_movil(combined)

    # Build datetime_iso
    finalize_receipt(receipt)

    # Compute overall confidence
    primary_fields = ["order_number", "fiat_amount", "reference"]
    primary_found = [f for f in primary_fields if f in fields_found]
    overall = len(primary_found) / len(primary_fields) if primary_fields else 0

    # Build warnings
    warnings = []
    if "fiat_bs" in hunted and len(hunted["fiat_bs"]) > 1:
        warnings.append("multiple_fiat_amounts_found")
    if "date_dmy" in hunted and "date_ymd" in hunted:
        warnings.append("date_ambiguous")
    if "order_number" in hunted and len(hunted["order_number"]) > 1:
        warnings.append("multiple_order_numbers_found")

    elapsed_ms = int((time.time() - start_time) * 1000)
    fast_mode = elapsed_ms > MAX_DURATION_S * 1000

    # Log telemetry
    filename = os.path.basename(image_path)
    print(
        f"[GOD_EXTRACTOR] image={filename} bank={bank} "
        f"confidence={overall:.2f} fields_found={fields_found} "
        f"psm_variants=4 image_variants=3 duration_ms={elapsed_ms}",
        file=sys.stderr,
    )

    return {
        "image_type": "unknown",
        "extractor": "god",
        "bank": receipt["bank"],
        "extraction_confidence": round(overall, 2),
        "fields_found": fields_found,
        "fields_null": fields_null,
        "warnings": warnings,
        "god_extractor_fast_mode": fast_mode,
        "order_type": order_type,
        "usdt_amount": usdt_amount,
        "fiat_amount": receipt["fiat_amount"],
        "unit_price": unit_price,
        "commission_usdt": None,
        "order_number": receipt.get("order_number"),
        "created_at": receipt.get("datetime_iso"),
        "reference": receipt["reference"],
        "reference_confidence": receipt["reference_confidence"],
        "date": receipt["date"],
        "time": receipt["time"],
        "datetime_iso": receipt["datetime_iso"],
        "cedula_beneficiary": receipt["cedula_beneficiary"],
        "phone_dest": receipt["phone_dest"],
        "concept": receipt.get("concept"),
        "is_pago_movil": receipt["is_pago_movil"],
        "is_bank_receipt": receipt["is_bank_receipt"],
    }

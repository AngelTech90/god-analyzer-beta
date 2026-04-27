"""
Shared receipt infrastructure — skeleton, common parsers.
"""

import re
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from utils import parse_spanish_number


def make_receipt_skeleton():
    """Return a fresh receipt dict with all fields initialized (PRD-002 schema)."""
    return {
        "is_bank_receipt": True,
        "image_type": "bank_receipt",
        "bank": "Unknown",
        "is_pago_movil": False,
        "reference": None,
        "reference_confidence": "high",
        "fiat_amount": None,
        "fiat_amount_note": None,
        "date": None,
        "time": None,
        "datetime_iso": None,
        "date_from_whatsapp": False,
        "account_debit": None,
        "account_credit": None,
        "cedula_beneficiary": None,
        "concept": None,
        "bank_origin": None,
        "bank_dest": None,
        "phone_origin": None,
        "phone_dest": None,
        # Legacy fields (kept for backward compat with accountingBot.js)
        "bank_transaction_id": None,
        "source_phone": None,
        "source_account": None,
        "source_cedula": None,
    }


def parse_receipt_date(text):
    """Extract date (DD/MM/YYYY or DD-MM-YYYY) from text."""
    match = re.search(r"(\d{2}[-/]\d{2}[-/]\d{4})", text)
    return match.group(1) if match else None


def parse_receipt_time(text):
    """Extract time (HH:MM or HH:MM:SS, optionally with AM/PM) from text."""
    match = re.search(r"(\d{2}:\d{2}(?::\d{2})?)\s*(?:AM|PM|am|pm)?", text)
    return match.group(1) if match else None


def parse_reference(text):
    """Extract reference number from text."""
    lower = text.lower()
    match = re.search(
        r"(?:referencia|ref|recibo|operaci[oó]n)[^\d]*(\d{4,})", lower
    )
    return match.group(1) if match else None


def parse_cedula(text):
    """Extract Venezuelan cedula (V-12345678) from text."""
    match = re.search(r"\b[VvEeJj][- ]?\d{7,9}\b", text)
    return match.group(0) if match else None


def parse_amount_bs(text):
    """Extract Bs amount from text. Tries labeled patterns first, then largest number."""
    lower = text.lower()

    # "Bs. 468.200,85" or "Bs 15,527.89"
    match = re.search(r"bs\.?\s*([\d\.,]+)", lower)
    if match:
        val = parse_spanish_number(match.group(1))
        if val is not None and val > 0:
            return val

    # "Monto X"
    match = re.search(r"monto[^\d]*([\d\.,]+)", lower)
    if match:
        val = parse_spanish_number(match.group(1))
        if val is not None and val > 0:
            return val

    return None


def parse_amount_fallback(text):
    """Fallback: find largest number in text."""
    numbers = re.findall(r"([\d\.,]+)", text.lower())
    valid = []
    for n in numbers:
        val = parse_spanish_number(n)
        if val is not None and val > 0:
            valid.append(val)
    return max(valid) if valid else None


def build_datetime_iso(receipt):
    """
    Build datetime_iso from date + time fields on the receipt.
    Normalizes date from DD/MM/YYYY to YYYY-MM-DD format.
    Mutates receipt in place.
    """
    if not receipt.get("date"):
        return

    raw_date = receipt["date"]
    # Normalize DD/MM/YYYY → YYYY-MM-DD
    date_match = re.match(r"(\d{2})[/-](\d{2})[/-](\d{4})", raw_date)
    if date_match:
        d, m, y = date_match.groups()
        iso_date = f"{y}-{m}-{d}"
    else:
        iso_date = raw_date

    receipt["date"] = iso_date

    if receipt.get("time"):
        # Normalize time to HH:MM:SS
        t = receipt["time"]
        if len(t) == 5:  # HH:MM → HH:MM:SS
            t = t + ":00"
        receipt["datetime_iso"] = f"{iso_date}T{t}"
    else:
        receipt["datetime_iso"] = f"{iso_date}T00:00:00"


def finalize_receipt(receipt):
    """
    Post-processing: build datetime_iso, set reference_confidence.
    Call this at the end of every bank extractor.
    """
    build_datetime_iso(receipt)

    # Reference confidence
    ref = receipt.get("reference")
    if ref is None:
        receipt["reference_confidence"] = None
    elif len(ref) < 6:
        receipt["reference_confidence"] = "low"
    else:
        receipt["reference_confidence"] = "high"

    return receipt

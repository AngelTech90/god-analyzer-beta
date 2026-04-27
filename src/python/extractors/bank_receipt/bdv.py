"""
BDV (Banco de Venezuela) bank receipt extractor.

Layout (label: value on SAME line):
  Fecha: 15/04/2026         → date (but label often garbled by OCR)
  Operación: 059135305450   → reference
  Nombre: ...               → beneficiary
  Origen: 0102****7112      → source/debit account
  Destino: 0102****7981     → dest/credit account
  Concepto: pago            → concept

NOTE: The amount is displayed in a dark gradient banner with white text.
      Tesseract often MISSES it entirely. We attempt to extract it but
      it may remain None. Sets fiat_amount_note="dark_banner_ocr_failure"
      when amount cannot be read. Amount must come from matching Binance order.
"""

import re
import cv2
import pytesseract
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from utils import parse_spanish_number
from extractors.bank_receipt.base import (
    make_receipt_skeleton,
    parse_receipt_date,
    parse_cedula,
    parse_amount_bs,
    finalize_receipt,
)


def _try_extract_amount_from_banner(image_path):
    """
    BDV puts the amount in a dark banner with white text.
    Try inverted threshold on the top portion to read it.
    """
    img = cv2.imread(image_path)
    if img is None:
        return None

    h, w = img.shape[:2]
    # The amount banner is roughly in the top 30-45% of the image
    banner = img[int(h * 0.25):int(h * 0.50), :]
    gray = cv2.cvtColor(banner, cv2.COLOR_BGR2GRAY)

    # Invert — white text on dark bg becomes dark text on white bg
    inv = cv2.bitwise_not(gray)
    text = pytesseract.image_to_string(inv, lang="spa", config="--psm 6")

    # Look for Bs amount
    match = re.search(r"bs\.?\s*([\d\.,]+)", text.lower())
    if match:
        val = parse_spanish_number(match.group(1))
        if val and val > 100:
            return val

    return None


def extract_bdv(text, lines, image_path):
    """Extract data from a BDV (Banco de Venezuela) bank receipt."""
    receipt = make_receipt_skeleton()
    receipt["bank"] = "BDV"

    # Date
    receipt["date"] = parse_receipt_date(text)

    # Cedula
    ced = parse_cedula(text)
    receipt["source_cedula"] = ced
    receipt["cedula_beneficiary"] = ced

    # Amount — try standard parsing first, then banner extraction
    amt = parse_amount_bs(text)
    if amt and amt < 1_000_000_000:  # Sanity: reject absurd OCR noise
        receipt["fiat_amount"] = amt
    else:
        banner_amt = _try_extract_amount_from_banner(image_path)
        if banner_amt:
            receipt["fiat_amount"] = banner_amt
        else:
            receipt["fiat_amount"] = None
            receipt["fiat_amount_note"] = "dark_banner_ocr_failure"

    # Line-by-line: BDV uses "Label: Value" on the SAME line
    for i, line in enumerate(lines):
        line_lower = line.lower()

        # Reference: "Operación: 059135305450"
        if "operaci" in line_lower:
            nums = re.findall(r"\d{6,}", line)
            if nums:
                receipt["reference"] = nums[0]

        # Source/debit account: "Origen: 0102****7112"
        if "origen:" in line_lower:
            acct_match = re.search(r"(\d{4}\*+\d+)", line)
            if acct_match:
                val = acct_match.group(1)
                receipt["source_account"] = val
                receipt["account_debit"] = val

        # Dest/credit account: "Destino: 0102****7981"
        if "destino:" in line_lower:
            acct_match = re.search(r"(\d{4}\*+\d+)", line)
            if acct_match:
                receipt["account_credit"] = acct_match.group(1)

        # Concept: "Concepto: pago"
        if "concepto:" in line_lower:
            after = line.split(":", 1)[-1].strip()
            if after:
                receipt["concept"] = after

    return finalize_receipt(receipt)

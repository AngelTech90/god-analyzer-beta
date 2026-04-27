"""
Bank receipt dispatcher — detects bank and routes to specific extractor.
"""

import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from utils import detect_bank
from extractors.bank_receipt.banesco import extract_banesco
from extractors.bank_receipt.mercantil import extract_mercantil
from extractors.bank_receipt.bancamiga import extract_bancamiga
from extractors.bank_receipt.bnc import extract_bnc
from extractors.bank_receipt.bdv import extract_bdv
from extractors.bank_receipt.generic import extract_generic

# Registry: add new banks here as they're implemented
BANK_EXTRACTORS = {
    "Banesco": extract_banesco,
    "Mercantil": extract_mercantil,
    "Bancamiga": extract_bancamiga,
    "BNC": extract_bnc,
    "BDV": extract_bdv,
    "Venezuela": extract_bdv,
}


def extract_bank_receipt(text, image_path):
    """
    Detect bank from OCR text and delegate to the right extractor.
    Returns list[dict] (always a single-element list for consistency).
    """
    lines = [line.strip() for line in text.split("\n") if line.strip()]

    bank = detect_bank(text)
    extractor_fn = BANK_EXTRACTORS.get(bank, extract_generic)

    receipt = extractor_fn(text, lines, image_path)

    # If generic extractor was used but we detected a bank name, set it
    if bank and receipt.get("bank") == "Unknown":
        receipt["bank"] = bank

    return [receipt]

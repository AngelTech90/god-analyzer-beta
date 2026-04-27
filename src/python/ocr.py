"""
OCR engine layer — image reading, grayscale conversion, Tesseract.
"""

import cv2
import pytesseract


def validate_screenshot(image_path):
    """
    Check if an image is a valid screenshot (not sticker/thumbnail/profile pic).
    Returns (is_valid, reason).
    """
    img = cv2.imread(image_path)
    if img is None:
        return False, f"Could not read image: {image_path}"

    h, w = img.shape[:2]
    aspect = h / w if w > 0 else 0

    if w < 400 or h < 800 or aspect < 1.1:
        return False, f"Not a screenshot: {w}x{h} (aspect {aspect:.2f})"

    return True, None


def ocr_grayscale(image_path, crop_top_pct=0.0):
    """
    Simple grayscale conversion + pytesseract OCR.
    Far superior to adaptive threshold for Binance P2P screenshots.
    Optionally crops the top percentage of the image to remove static headers.
    """
    img = cv2.imread(image_path)
    if img is None:
        raise ValueError(f"Could not read image: {image_path}")

    if crop_top_pct > 0:
        h = img.shape[0]
        img = img[int(h * crop_top_pct):, :]

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    text = pytesseract.image_to_string(gray, lang="spa", config="--psm 6")
    return text

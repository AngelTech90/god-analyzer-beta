"""
Main orchestrator — routes images to the correct extractor.
Returns dict (does NOT print JSON — that's the CLI's job).

Fallback: if a specific extractor returns all-null primary fields,
the God Extractor (PRD-003) runs as last resort.
"""

import json
import re
import sys
import os

# Add parent dir to path so we can import sibling modules
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ocr import ocr_grayscale, validate_screenshot
from classifier import detect_image_type
from utils import detect_pago_movil
from extractors.list_view import extract_list_view
from extractors.detail_view import extract_detail_view
from extractors.bank_receipt import extract_bank_receipt
from extractors.god_extractor import extract as god_extract
import cv2
import pytesseract


def _fast_pass_early_exit(image_path, known_orders_str):
    """
    Fast OCR pass (top and bottom crops, 50% scale, psm 6) to read order numbers in <1s.
    If any extracted order number matches the known_orders, we return True (abort).
    """
    if not known_orders_str:
        return False
        
    known_list = [k.strip() for k in known_orders_str.split(",") if k.strip()]
    if not known_list:
        return False

    frame = cv2.imread(image_path, cv2.IMREAD_GRAYSCALE)
    if frame is None:
        return False
        
    height, width = frame.shape[:2]
    
    # Binance header/top order typically in 10-45% height
    top_crop = frame[int(height * 0.10):int(height * 0.45), :]
    # Bottom order typically in 60-95% height
    bottom_crop = frame[int(height * 0.60):int(height * 0.95), :]
    
    try:
        top_crop = cv2.resize(top_crop, (0, 0), fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
        bottom_crop = cv2.resize(bottom_crop, (0, 0), fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
        
        config = '--psm 6'
        top_text = pytesseract.image_to_string(top_crop, config=config)
        bottom_text = pytesseract.image_to_string(bottom_crop, config=config)
        
        combined_text = top_text + "\n" + bottom_text
        extracted_numbers = re.findall(r'\d{15,20}', combined_text)
        
        for num in extracted_numbers:
            prefix = num[:15]
            for known in known_list:
                if known.startswith(prefix):
                    return True # Encontró un duplicado
    except Exception:
        pass
        
    return False

def _all_primary_null(orders):
    """
    Check if all primary fields are null across all orders.
    Primary fields: order_number, fiat_amount, reference.
    If ANY order has at least one non-null primary → return False.
    """
    if not orders:
        return True

    for o in orders:
        if o.get("order_number") or o.get("fiat_amount") or o.get("reference"):
            return False
    return True


def _detect_active_tab(image_path):
    """
    Reads the top 8% to 18% of the image (Banda Media) using a white threshold
    to detect which Binance P2P tab is currently active ('Todo', 'Completadas', 'Canceladas').
    """
    try:
        import numpy as np
        img = cv2.imread(image_path)
        if img is None:
            return "Todo" # Fallback

        height, width = img.shape[:2]
        banda = img[int(height * 0.08):int(height * 0.18), 0:width]
        
        lower_white = np.array([230, 230, 230], dtype=np.uint8)
        upper_white = np.array([255, 255, 255], dtype=np.uint8)
        
        white_mask = cv2.inRange(banda, lower_white, upper_white)
        inverted_mask = cv2.bitwise_not(white_mask)
        
        text = pytesseract.image_to_string(inverted_mask, config='--psm 11').lower()
        
        if 'completada' in text or 'completado' in text:
            return "Completadas"
        elif 'cancelada' in text or 'cancelado' in text:
            return "Canceladas"
        return "Todo"
    except Exception:
        return "Todo"

def extract_data(image_path, known_orders_str=""):
    """
    Main entry point. Returns dict with format:
    {"type": "list"|"detail"|"bank_receipt"|"unknown"|"skipped", "orders": [{...}, ...]}
    """
    # Dimension filter
    is_valid, reason = validate_screenshot(image_path)
    if not is_valid:
        return {"type": "skipped", "orders": [], "reason": reason}

    # Fast-Pass Early Exit (Skip if order already in Expediente)
    if _fast_pass_early_exit(image_path, known_orders_str):
        return {"type": "skipped", "orders": [], "reason": "already_in_expediente"}

    # Primary OCR
    crop_top = 0.0
    is_video_frame = "video_" in os.path.basename(image_path) or "test_video" in os.path.basename(image_path) or "screen_" in os.path.basename(image_path)
    if is_video_frame:
        crop_top = 0.12 # Crop out the pinned tabs on video frames to prevent false "Cancelado"

    text = ocr_grayscale(image_path, crop_top_pct=crop_top)
    
    # ── Ruteo Inteligente por Pestaña Activa (Computer Vision) ──
    active_tab = _detect_active_tab(image_path)
    
    dark_text = ""
    dark_blocks = []
    
    # Si la pestaña NO es "Completadas" ni "Canceladas", necesitamos el escáner oscuro
    # (Si es "Canceladas", ya sabemos que todo es cancelado, no hace falta el escáner)
    if active_tab == "Todo":
        try:
            import cv2
            import pytesseract
            import numpy as np
            img = cv2.imread(image_path)
            if img is not None:
                gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
                dark_mask = cv2.inRange(gray, 20, 80)
                dark_text_img = cv2.bitwise_and(gray, gray, mask=dark_mask)
                dark_text = pytesseract.image_to_string(dark_text_img, config='--psm 6')
                dark_blocks = re.split(r'(?=(?:Comprar|Vender)\s+)', dark_text, flags=re.IGNORECASE)
        except:
            pass

    # Classify and route
    img_type = detect_image_type(text)

    if img_type == "list":
        orders = extract_list_view(text, image_path)
        
        # Override masivo si estamos en la pestaña "Canceladas"
        if active_tab == "Canceladas" and orders:
            for o in orders:
                o["status"] = "Cancelado"
        
        # Universal dark-text detection for "Todo" tab
        elif dark_blocks and orders:
            # Find all order blocks in dark text (Vender AND Comprar) and check their status
            dark_order_status = []  # List of {order_type, order_num, is_cancelled}
            
            for db_idx, db in enumerate(dark_blocks):
                db_lower = db.lower()
                
                # Determine order type
                order_type = None
                if 'vender usdt' in db_lower:
                    order_type = 'Vender'
                elif 'comprar usdt' in db_lower:
                    order_type = 'Comprar'
                else:
                    continue  # Skip non-order blocks
                
                # Check if this block has Cancelado (including all OCR errors and variants)
                # Cancelado in dark gray text appears as: cancelado, cancelada, caneelado, caneelade, etc.
                has_cancelado = any(v in db_lower for v in ['cancelado', 'cancelada', 'caneelado', 'caneelade'])
                has_completado = 'completado' in db_lower
                
                # Try to get order number from dark text
                order_match = re.search(r'orden\s+(\d+)', db)
                order_num = order_match.group(1) if order_match else None
                
                dark_order_status.append({
                    'order_type': order_type,
                    'order_num': order_num,
                    'is_cancelled': has_cancelado and not has_completado
                })
            
            # Match dark text status with extracted orders (for BOTH Vender and Comprar)
            for o in orders:
                o_type = o.get('order_type')
                if not o_type:
                    continue
                    
                o_num = o.get('order_number')
                
                # Find dark blocks with same order type
                same_type_blocks = [d for d in dark_order_status if d['order_type'] == o_type]
                
                # Try to match by order number first
                if o_num:
                    for dark_info in same_type_blocks:
                        if dark_info['order_num'] and dark_info['is_cancelled']:
                            if o_num == dark_info['order_num'] or o_num.startswith(dark_info['order_num'][:15]):
                                o['status'] = 'Cancelado'
                                break
                
                # If no order number match, try matching by position
                if o.get('status') != 'Cancelado':
                    # Find position of this order among same type orders
                    o_index = -1
                    count = 0
                    for o2 in orders:
                        if o2.get('order_type') == o_type:
                            if o2 == o:
                                o_index = count
                                break
                            count += 1
                    
                    if o_index >= 0 and o_index < len(same_type_blocks):
                        if same_type_blocks[o_index]['is_cancelled']:
                            o['status'] = 'Cancelado'
    elif img_type == "bank_receipt":
        orders = extract_bank_receipt(text, image_path)
    else:
        orders = extract_detail_view(text, image_path)

    # God Extractor fallback: if specific extractor returned all-null primaries
    if _all_primary_null(orders):
        god_result = god_extract(image_path)
        # Only use god result if it found something useful
        if god_result.get("extraction_confidence", 0) > 0:
            return {"type": "unknown", "orders": [god_result]}

    # Enrich all orders with pago movil flag
    is_pm = detect_pago_movil(text)
    for o in orders:
        o["is_pago_movil"] = is_pm

    return {"type": img_type, "orders": orders}

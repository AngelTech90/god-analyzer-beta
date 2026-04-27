import cv2
import pytesseract
import numpy as np
import time
import glob
import os
import sys

def detect_active_tab(image_path):
    start_time = time.time()
    
    img = cv2.imread(image_path)
    if img is None:
        return "Error", 0, ""
        
    height, width = img.shape[:2]
    
    # 3 Bandas de calibración
    banda1 = img[int(height * 0.05):int(height * 0.15), 0:width] # Alta
    banda2 = img[int(height * 0.08):int(height * 0.18), 0:width] # Media
    banda3 = img[int(height * 0.10):int(height * 0.20), 0:width] # Baja
    
    lower_white = np.array([230, 230, 230], dtype=np.uint8)
    upper_white = np.array([255, 255, 255], dtype=np.uint8)
    
    white_mask = cv2.inRange(banda2, lower_white, upper_white)
    inverted_mask = cv2.bitwise_not(white_mask)
    
    # Guardar las 3 bandas para debug visual
    debug_dir = 'tmp/debug_tabs'
    os.makedirs(debug_dir, exist_ok=True)
    base_name = os.path.basename(image_path)
    
    cv2.imwrite(os.path.join(debug_dir, f'1_ALTA_{base_name}'), cv2.bitwise_not(cv2.inRange(banda1, lower_white, upper_white)))
    cv2.imwrite(os.path.join(debug_dir, f'2_MEDIA_{base_name}'), inverted_mask)
    cv2.imwrite(os.path.join(debug_dir, f'3_BAJA_{base_name}'), cv2.bitwise_not(cv2.inRange(banda3, lower_white, upper_white)))

    # OCR en la banda Media (como referencia)
    config = '--psm 11'
    text = pytesseract.image_to_string(inverted_mask, config=config).lower()
    
    tab = "Todo"
    if 'completada' in text or 'completado' in text:
        tab = "Completadas"
    elif 'cancelada' in text or 'cancelado' in text:
        tab = "Canceladas"
    elif 'todo' in text:
        tab = "Todo"
        
    end_time = time.time()
    
    return tab, (end_time - start_time) * 1000, text

if __name__ == "__main__":
    images = glob.glob('tmp/test_frames/*.png')
    if not images:
        images = glob.glob('data/receipts/*.png')
        
    if not images:
        print("❌ No hay imágenes para testear.")
        sys.exit(1)
        
    print("====== PRUEBA MODULAR: DETECCIÓN DE PESTAÑAS ======")
    for img_path in images[:5]:
        tab, duration_ms, raw_text = detect_active_tab(img_path)
        print(f"📸 Archivo: {os.path.basename(img_path)}")
        print(f"   🟢 Pestaña Activa  : {tab}")
        print(f"   ⏱️  Tiempo Ejecución: {int(duration_ms)} ms")
        print(f"   🔎 Texto OCR Crudo : {raw_text.strip().replace(chr(10), ' | ')}")
        print("-" * 50)
    print("\n✅ Las máscaras visuales de OpenCV se guardaron en 'tmp/debug_tabs/' para que puedas verlas.")

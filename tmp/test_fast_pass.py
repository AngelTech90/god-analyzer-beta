import cv2
import pytesseract
import re
import time
import sys
import os
import glob

def fast_pass_early_exit(image_path, known_orders):
    start_time = time.time()
    
    # Cargar imagen en escala de grises
    frame = cv2.imread(image_path, cv2.IMREAD_GRAYSCALE)
    if frame is None:
        return {"status": "error", "message": "No se pudo cargar la imagen"}
        
    height, width = frame.shape[:2]
    
    # Recortes estratégicos (Top y Bottom) para capturar órdenes de la lista
    top_crop = frame[int(height * 0.10):int(height * 0.45), :]
    bottom_crop = frame[int(height * 0.60):int(height * 0.95), :]
    
    # Reducción al 50% de resolución (clave para la velocidad)
    top_crop = cv2.resize(top_crop, (0, 0), fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    bottom_crop = cv2.resize(bottom_crop, (0, 0), fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    
    # OCR Modo Rápido (Assume a single uniform block of text)
    config = '--psm 6'
    
    # Medir solo el tiempo del OCR
    ocr_start = time.time()
    top_text = pytesseract.image_to_string(top_crop, config=config)
    bottom_text = pytesseract.image_to_string(bottom_crop, config=config)
    ocr_end = time.time()
    
    combined_text = top_text + "\n" + bottom_text
    
    # Extraer todos los números de 15 a 20 dígitos
    extracted_numbers = re.findall(r'\d{15,20}', combined_text)
    
    # Lógica de Early Exit (Verificar si alguno ya existe)
    found_duplicates = []
    for num in extracted_numbers:
        # Chequeo por prefijo (los primeros 15 caracteres) por errores comunes de Tesseract en los últimos dígitos
        prefix = num[:15]
        for known in known_orders:
            if known.startswith(prefix):
                found_duplicates.append(known)
                break
                
    total_time = time.time() - start_time
    ocr_time = ocr_end - ocr_start
    
    return {
        "status": "skipped" if found_duplicates else "process",
        "extracted_numbers": extracted_numbers,
        "duplicates_found": found_duplicates,
        "total_time_ms": int(total_time * 1000),
        "ocr_time_ms": int(ocr_time * 1000)
    }

if __name__ == "__main__":
    # Buscar algunas imágenes de prueba
    test_images = glob.glob('tmp/test_frames/*.png')
    if not test_images:
        test_images = glob.glob('data/receipts/*.png')
        
    if not test_images:
        print("❌ No se encontraron imágenes para probar.")
        sys.exit(1)
        
    # Usar las primeras 3 imágenes
    test_images = test_images[:3]
    
    # Simulamos que nuestro Expediente ya tiene un par de estas órdenes
    # Vamos a pasar una lista vacía primero para ver los números, y después testeamos
    print(f"============== FAST-PASS OCR BENCHMARK ==============")
    for img in test_images:
        print(f"\n📸 Probando imagen: {os.path.basename(img)}")
        
        # 1. Pasada en blanco para descubrir qué órdenes hay
        res1 = fast_pass_early_exit(img, [])
        nums = res1['extracted_numbers']
        print(f"   🔹 Órdenes detectadas: {nums}")
        print(f"   ⏱️  Tiempo OCR: {res1['ocr_time_ms']}ms | Tiempo Total: {res1['total_time_ms']}ms")
        
        if nums:
            # 2. Simulamos que el Expediente ya tiene la primera orden
            fake_expediente = [nums[0]]
            res2 = fast_pass_early_exit(img, fake_expediente)
            print(f"   🛡️  Simulando Expediente con: {fake_expediente}")
            print(f"   ➡️  Resultado: {res2['status'].upper()} (Encontró duplicado: {res2['duplicates_found']})")
        else:
            print("   ⚠️  No se detectaron números. (¿Es un recibo de banco o no es una lista de Binance?)")
            
    print("\n=====================================================")

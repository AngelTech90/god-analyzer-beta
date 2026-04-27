import os
import cv2
import pytesseract

receipts_dir = 'data/receipts'
files = [f for f in os.listdir(receipts_dir) if f.startswith('T_') and f.endswith('.png')]

print(f"Analizando {len(files)} imágenes de T_ en crudo con Tesseract...")

found = 0
for f in files:
    img_path = os.path.join(receipts_dir, f)
    img = cv2.imread(img_path)
    if img is None: continue
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    text = pytesseract.image_to_string(gray, lang='spa').lower()
    
    # Buscamos los montos que mencionaste (730, 740, 808) o la palabra "vender"
    if any(x in text for x in ["808", "740", "730", "vender"]):
        print(f"\n--- RASTRO DE VENTA EN LA IMAGEN: {f} ---")
        lines = [l.strip() for l in text.split('\n') if l.strip()]
        for l in lines:
            if any(x in l for x in ["808", "740", "730", "vender", "usdt", "bs", "cantidad", "precio"]):
                print(f" > {l}")
        found += 1

if found == 0:
    print("\n❌ CERO rastros de 730, 740, 808 o la palabra 'Vender' en tus imágenes descargadas de hoy.")

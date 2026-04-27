import cv2
import pytesseract

files = ["data/receipts/T__fc404c02.png", "data/receipts/T__530a090a.png", "data/receipts/T__d5fee007.png"]

for f in files:
    print(f"\n=======================")
    print(f"LEYENDO: {f}")
    print(f"=======================")
    try:
        img = cv2.imread(f)
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        text = pytesseract.image_to_string(gray, lang='spa')
        
        lines = text.split('\n')
        date_lines = []
        for line in lines:
            # Imprimimos cualquier línea que tenga números que parezcan fechas o años
            if any(c.isdigit() for c in line) and ("-" in line or "/" in line or ":" in line or "202" in line):
                date_lines.append(line.strip())
                
        if date_lines:
            print("LÍNEAS CON POSIBLES FECHAS/HORAS:")
            for l in date_lines:
                print("  ->", l)
        else:
            print("No se encontraron números con formato de fecha u hora en todo el texto.")
            
    except Exception as e:
        print("Error:", e)

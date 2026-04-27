import re

with open('src/python/extractor.py', 'r', encoding='utf-8') as f:
    code = f.read()

# Buscamos la funcion extract_detail_view y le inyectamos la extraccion de fechas
# El codigo original probablemente tiene order["date"] = None y order["time"] = None
new_date_logic = """
    # Extracción de Fecha y Hora universal para Binance
    # Busca patrones como: 2024-04-16 14:30:22 o 04-16 14:30:22 o 16-04-2024 14:30:22
    datetime_matches = re.findall(r'(\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{4}|\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}|\d{2}:\d{2})', lower)
    if datetime_matches:
        order["date"] = datetime_matches[0][0]
        order["time"] = datetime_matches[0][1]
    else:
        # Fallback para capturar solo la hora si la fecha está en otra línea
        time_matches = re.findall(r'\b(\d{2}:\d{2}:\d{2}|\d{2}:\d{2})\b', lower)
        if time_matches:
            # Descartar números que parezcan referencias o IDs
            for t in time_matches:
                if len(t) >= 5: # Es un HH:MM o HH:MM:SS válido
                    order["time"] = t
                    break
        
        date_matches = re.findall(r'\b(\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{4})\b', lower)
        if date_matches:
            order["date"] = date_matches[0]

    return [order]
"""

# Reemplazamos el final de la función extract_detail_view
code = re.sub(r'return \[order\]\s*$', new_date_logic, code, flags=re.MULTILINE)

# Para no romper si ya lo parcheamos, nos aseguramos
if 'Extracción de Fecha y Hora universal' not in code:
    # Intento de parche rústico si el regex falló
    code = code.replace('return [order]', new_date_logic)

with open('src/python/extractor.py', 'w', encoding='utf-8') as f:
    f.write(code)

print("✅ Extractor de Fecha y Hora inyectado en Python.")

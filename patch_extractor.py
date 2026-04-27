import re

with open('src/python/extractor.py', 'r', encoding='utf-8') as f:
    code = f.read()

# --- REEMPLAZAR detect_image_type ---
new_detect = """def detect_image_type(text):
    lower = text.lower()
    
    # Palabras clave inconfundibles de bancos venezolanos
    bank_keywords = [
        "banesco", "0134", "nro. celular de origen", "numero celular de origen",
        "mercantil", "0105", "tpago fue exitoso", "cuenta origen:", "tpago",
        "provincial", "0108", "dinero rápido", "bbva",
        "consultar recibos", "exportar movimientos", "transferencia exitosa", 
        "recibo de transferencia", "nro. de referencia", "numero de referencia",
        "pago movil", "pago móvil", "comprobante", "referencia:"
    ]
    
    for kw in bank_keywords:
        if kw in lower:
            return "bank_receipt"
            
    # Lógica negativa: Si no dice USDT ni Comprar/Vender, asume que es recibo bancario
    binance_keywords = ["usdt", "binance", "p2p", "completado", "orden"]
    has_binance = any(kw in lower for kw in binance_keywords)
    
    if not has_binance:
        # Si tiene números con decimales (montos) pero nada de crypto, es banco
        if re.search(r'\d+[,\.]\d{2}\b', lower):
            return "bank_receipt"
            
    if "historial" in lower:
        return "list"

    if "detalles de la orden" in lower:
        return "detail"

    # Count occurrences of "Comprar/Vender USDT" patterns
    order_blocks = re.findall(r"(?:comprar|vender)\s+usdt", lower)
    if len(order_blocks) >= 2:
        return "list"

    return "detail"
"""

code = re.sub(r'def detect_image_type\(text\):.*?return "detail"\n', new_detect, code, flags=re.DOTALL)

# --- REEMPLAZAR LA DETECCIÓN DE BANCOS Y MONTOS EN extract_bank_receipt ---
# We inject smarter bank detection into the existing extract_bank_receipt function
# Find where it says `order["bank"] = None` and add our new logic below it.
# Actually, the best way is to replace the whole extract_bank_receipt function.

new_extract_bank = """def extract_bank_receipt(text, image_path):
    order = {
        "is_bank_receipt": True,
        "bank": None,
        "fiat_amount": None,
        "date": None,
        "time": None,
        "reference": None,
        "bank_transaction_id": None,
        "source_phone": None,
        "source_account": None,
        "source_cedula": None,
        "payment_method": None
    }
    lower = text.lower()
    
    # 1. Smart Bank Identification
    if any(k in lower for k in ["banesco", "0134"]): order["bank"] = "Banesco"
    elif any(k in lower for k in ["mercantil", "0105", "tpago"]): order["bank"] = "Mercantil"
    elif any(k in lower for k in ["provincial", "0108", "dinero rápido"]): order["bank"] = "Provincial"
    elif any(k in lower for k in ["bancamiga"]): order["bank"] = "Bancamiga"
    elif any(k in lower for k in ["bnc"]): order["bank"] = "BNC"
    elif any(k in lower for k in ["venezuela", "0102"]): order["bank"] = "Venezuela"

    # 2. Parse Lines for specific fields
    lines = [line.strip() for line in text.split('\n') if line.strip()]
    
    for i, line in enumerate(lines):
        line_lower = line.lower()
        
        # Reference Number (Usually 6 to 12+ digits)
        if any(kw in line_lower for kw in ["referencia", "ref", "recibo", "operación", "operacion"]):
            nums = re.findall(r'\d{6,}', line)
            if nums:
                order["bank_transaction_id"] = nums[0]
                order["reference"] = nums[0]
            elif i + 1 < len(lines):
                nums_next = re.findall(r'\d{6,}', lines[i+1])
                if nums_next:
                    order["bank_transaction_id"] = nums_next[0]
                    order["reference"] = nums_next[0]

        # Phone Number
        if "celular" in line_lower or "teléfono" in line_lower or "telefono" in line_lower:
            phones = re.findall(r'04\d{9}|584\d{9}', line.replace('-','').replace(' ',''))
            if phones: order["source_phone"] = phones[0]
            elif i + 1 < len(lines):
                phones_next = re.findall(r'04\d{9}|584\d{9}', lines[i+1].replace('-','').replace(' ',''))
                if phones_next: order["source_phone"] = phones_next[0]

        # Account Number
        if "cuenta" in line_lower or "cta" in line_lower:
            # Look for masks like *0529 or full accounts
            accs = re.findall(r'\*\d{4}|\d{20}', line)
            if accs: order["source_account"] = accs[0]
            elif i + 1 < len(lines):
                accs_next = re.findall(r'\*\d{4}|\d{20}', lines[i+1])
                if accs_next: order["source_account"] = accs_next[0]

        # Cedula
        cedulas = re.findall(r'\b[VvEeJj][- ]?\d{7,9}\b', line)
        if cedulas: order["source_cedula"] = cedulas[0].upper()

        # Date & Time (DD/MM/YYYY or DD-MM-YYYY)
        dates = re.findall(r'\d{2}[-/]\d{2}[-/]\d{4}', line)
        if dates: order["date"] = dates[0]
        
        times = re.findall(r'\d{2}:\d{2}(?::\d{2})?(?:\s*[aApP][mM])?', line)
        if times: order["time"] = times[0]

    # 3. Fiat Amount (The hardest part: find the largest number with decimals that is not a date/time/ref)
    amounts = []
    # Match numbers like 12.345,67 or 12345.67 or 12,345.67
    for match in re.finditer(r'\b\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{2})\b', text):
        val_str = match.group()
        val = parse_spanish_number(val_str)
        if val and val > 0: amounts.append(val)
    
    if amounts:
        order["fiat_amount"] = max(amounts) # The transfer amount is usually the largest currency number

    return [order]
"""

code = re.sub(r'def extract_bank_receipt\(text, image_path\):.*?return \[order\]\n', new_extract_bank, code, flags=re.DOTALL)

with open('src/python/extractor.py', 'w', encoding='utf-8') as f:
    f.write(code)

print("¡Parche de Robustez Bancaria inyectado en Python!")

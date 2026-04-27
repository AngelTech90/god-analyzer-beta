import re

def parse_spanish_number(text):
    s = text.strip()
    if not s: return None
    has_dot = "." in s
    has_comma = "," in s
    if has_dot and has_comma:
        if s.rindex(",") > s.rindex("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif has_comma and not has_dot:
        parts = s.split(",")
        if len(parts) == 2 and len(parts[1]) <= 2:
            s = s.replace(",", ".")
        else:
            s = s.replace(",", "")
    try: return float(s)
    except ValueError: return None

block_lower = """
comprar usdt completado
monto bs 15,000
precio bs 623.022
cantidad recibida 24.01 usot
orden 228748546410457579.*
"""

usdt_match = re.search(r"cantidad\s+(?:recibida|total)\s+([\d\.,]+)", block_lower)
if not usdt_match:
    usdt_match = re.search(r"([\d\.,]+)\s*(?:usd|usot|us0t)", block_lower)
if not usdt_match:
    lines = block_lower.split('\n')
    for i, line in enumerate(lines):
        if 'orden' in line and i > 0:
            prev_line = lines[i-1]
            fallback_match = re.search(r"([\d\.,]+)", prev_line)
            if fallback_match:
                usdt_match = fallback_match
                break

if usdt_match:
    print("MATCHED:", usdt_match.group(1))
    print("PARSED:", parse_spanish_number(usdt_match.group(1)))

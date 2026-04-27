import sys
import os
import time
import glob
import json

# Agregar src/python al path para poder importar como si estuviéramos en producción
project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, os.path.join(project_root, 'src', 'python'))

from extractors.router import extract_data, _detect_active_tab

def run_production_test():
    # Buscar imágenes de prueba
    images = glob.glob('tmp/test_frames/*.png')
    if not images:
        images = glob.glob('data/receipts/*.png')
    
    if not images:
        print("❌ No se encontraron imágenes para testear.")
        sys.exit(1)

    print("====== PRUEBA AISLADA: ENRUTAMIENTO DE PRODUCCIÓN ======")
    for img_path in images[:3]:
        print(f"\n📸 Procesando Archivo: {os.path.basename(img_path)}")
        
        # 1. Visión Periférica (Solo para loguear el tiempo)
        tab_start = time.time()
        detected_tab = _detect_active_tab(img_path)
        tab_time = int((time.time() - tab_start) * 1000)
        print(f"   👁️  Visión Periférica : Detectó Pestaña '{detected_tab}' (en {tab_time}ms)")
        
        # 2. Pipeline real de Producción
        print("   ⚙️  Corriendo pipeline pesado (extract_data)...")
        extract_start = time.time()
        # Pasamos known_orders_str vacío para forzar a que extraiga
        result = extract_data(img_path, known_orders_str="") 
        extract_time = round(time.time() - extract_start, 2)
        
        # 3. Resultados
        print(f"   ⏱️  Tiempo de Pipeline : {extract_time} segundos")
        print(f"   📦 Tipo de Imagen    : {result.get('type')}")
        
        orders = result.get('orders', [])
        print(f"   📊 Órdenes Extraídas : {len(orders)}")
        
        for i, order in enumerate(orders):
            status = order.get('status', 'N/A')
            order_num = order.get('order_number', 'N/A')
            fiat = order.get('fiat_amount', 'N/A')
            tipo = order.get('order_type', 'N/A')
            print(f"      [{i+1}] {tipo} | {order_num} | {fiat} VES | Estado Final: {status}")
            
        print("-" * 60)

if __name__ == "__main__":
    run_production_test()

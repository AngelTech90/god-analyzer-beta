import subprocess
import os
import time

def run_cmd(cmd):
    subprocess.run(cmd, shell=True, executable='/bin/bash')

print("=========================================")
print("🧹 ASISTENTE DE LIMPIEZA DE DATOS P2P 🧹")
print("=========================================")
print("1. Borrar solo Imágenes (Receipts HD)")
print("2. Borrar solo Expedientes JSON (Contabilidad y Global)")
print("3. Borrar solo Excels Generados (Reportes)")
print("4. Borrar Memoria de Hashes (Para forzar re-descarga en WhatsApp)")
print("5. ☢️ DESTRUCCIÓN TOTAL (Borrar ABSOLUTAMENTE TODO)")
print("0. Salir")
print("=========================================")

try:
    choice = input("\nElige una opción [0-5]: ")

    if choice == '1':
        print("\nBorrando imágenes de /data/receipts/...")
        run_cmd("rm -f data/receipts/*.png")
        print("✅ Imágenes borradas.")
    elif choice == '2':
        print("\nBorrando expedientes JSON...")
        run_cmd("rm -rf data/expedientes/*")
        run_cmd("mkdir -p data/expedientes/Angel_Molina")
        run_cmd("rm -f data/global_expedientes.json")
        print("✅ Expedientes borrados.")
    elif choice == '3':
        print("\nBorrando reportes Excel...")
        run_cmd("rm -f data/exports/*.xlsx")
        print("✅ Excels borrados.")
    elif choice == '4':
        print("\nBorrando memoria fotográfica de Playwright...")
        run_cmd('echo "[]" > data/processed_hashes.json')
        print("✅ Memoria de hashes borrada (Amnesia total).")
    elif choice == '5':
        print("\n☢️ Iniciando DESTRUCCIÓN TOTAL...")
        time.sleep(1)
        run_cmd("rm -f data/receipts/*.png")
        run_cmd("rm -rf data/expedientes/*")
        run_cmd("mkdir -p data/expedientes/Angel_Molina")
        run_cmd("rm -f data/global_expedientes.json")
        run_cmd('echo "[]" > data/processed_hashes.json')
        run_cmd("rm -f data/exports/*.xlsx")
        print("✅ Limpieza absoluta completada. El bot quedó en 0.")
    elif choice == '0':
        print("\nOperación cancelada.")
    else:
        print("\nOpción inválida.")
except KeyboardInterrupt:
    print("\nOperación cancelada por el usuario.")

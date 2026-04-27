import os
import time
import glob
import threading
import subprocess
import concurrent.futures

try:
    import psutil
except ImportError:
    psutil = None
    print("WARNING: 'psutil' is not installed. CPU and RAM monitoring will be disabled.")
    print("To install: pip install psutil")


class ResourceMonitor(threading.Thread):
    """
    Background thread to monitor and record peak CPU and RAM usage
    during the benchmark. Samples every 0.5 seconds.
    """
    def __init__(self):
        super().__init__()
        self.daemon = True
        self._stop_event = threading.Event()
        self.peak_cpu = 0.0
        self.peak_ram_mb = 0.0

    def run(self):
        if not psutil:
            return

        # Initialize psutil CPU monitoring (first call returns 0.0)
        psutil.cpu_percent(interval=None)
        
        while not self._stop_event.is_set():
            try:
                # Capture system-wide CPU and Memory usage
                cpu = psutil.cpu_percent(interval=None)
                mem = psutil.virtual_memory().used / (1024 * 1024)  # Convert bytes to MB
                
                self.peak_cpu = max(self.peak_cpu, cpu)
                self.peak_ram_mb = max(self.peak_ram_mb, mem)
            except Exception as e:
                pass
            
            # Sleep for 0.5s in smaller increments to allow quick stop
            self._stop_event.wait(0.5)

    def stop(self):
        self._stop_event.set()
        self.join()


def run_extractor(image_path):
    """
    Executes the OCR extractor script for a given image.
    """
    try:
        # Running the subprocess securely and capturing output in case of failure
        result = subprocess.run(
            ['python3', 'src/python/extractor.py', '--image', image_path],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            check=True
        )
        return True
    except subprocess.CalledProcessError as e:
        print(f"[!] Error processing {image_path}: {e.stderr.strip()}")
        return False
    except FileNotFoundError:
        print("[!] Error: 'python3' or 'src/python/extractor.py' not found.")
        return False


def main():
    test_dir = 'tmp/test_frames'
    images = glob.glob(os.path.join(test_dir, '*.png'))
    
    # Limit to 10 images as requested
    images = images[:10]

    if not images:
        print(f"[-] No .png images found in '{test_dir}'.")
        print("[-] Please ensure there are test frames available before running the benchmark.")
        return

    print(f"[+] Found {len(images)} images for benchmarking.")
    print("[+] Starting OCR Concurrency Benchmark...")
    print("-" * 65)

    concurrency_levels = [1, 2, 4, 6]
    results = []

    for workers in concurrency_levels:
        print(f"[*] Testing Concurrency Level: {workers}...")
        
        monitor = ResourceMonitor()
        monitor.start()
        
        start_time = time.time()
        
        # Execute OCR tasks concurrently
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
            # Map futures to track completion if needed
            futures = [executor.submit(run_extractor, img) for img in images]
            concurrent.futures.wait(futures)
            
        duration = time.time() - start_time
        monitor.stop()

        results.append({
            'workers': workers,
            'time_s': duration,
            'peak_cpu': monitor.peak_cpu,
            'peak_ram': monitor.peak_ram_mb
        })
        
        # Brief cooldown between tests to let resources settle
        time.sleep(1)

    # Output beautiful ASCII table
    print("\n" + "=" * 65)
    print(f"| {'OCR Concurrency Benchmark Results':^61} |")
    print("=" * 65)
    print(f"| {'Concurrency':^13} | {'Total Time (s)':^16} | {'Peak CPU (%)':^14} | {'Peak RAM (MB)':^13} |")
    print("-" * 65)
    
    for r in results:
        cpu_display = f"{r['peak_cpu']:.1f}" if psutil else "N/A"
        ram_display = f"{r['peak_ram']:.1f}" if psutil else "N/A"
        
        print(f"| {r['workers']:^13} | {r['time_s']:^16.2f} | {cpu_display:^14} | {ram_display:^13} |")
    
    print("=" * 65 + "\n")


if __name__ == '__main__':
    main()

import time, threading, requests
import RPi.GPIO as GPIO

API = "http://YOUR_SERVER:4000/api/readings"
KEY = "change-me"
PULSES_PER_LITRE = 450
INTERVAL = 10
UNITS = {17: 1, 27: 2, 22: 3}   # BCM GPIO pin -> unit id in the database

counts = {p: 0 for p in UNITS}
lock = threading.Lock()

def on_pulse(pin):
    with lock:
        counts[pin] += 1

GPIO.setmode(GPIO.BCM)
for p in UNITS:
    GPIO.setup(p, GPIO.IN, pull_up_down=GPIO.PUD_DOWN)
    GPIO.add_event_detect(p, GPIO.RISING, callback=on_pulse, bouncetime=1)

try:
    while True:
        time.sleep(INTERVAL)
        with lock:
            snap = dict(counts)
            for p in counts:
                counts[p] = 0
        payload = [{"unitId": UNITS[p], "litres": n / PULSES_PER_LITRE, "seconds": INTERVAL}
                   for p, n in snap.items()]
        try:
            requests.post(API, json=payload, headers={"x-api-key": KEY}, timeout=5)
        except requests.RequestException as e:
            print("send failed:", e)
finally:
    GPIO.cleanup()
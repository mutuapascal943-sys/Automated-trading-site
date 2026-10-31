import time
from threading import Event
from trading_app.trading_bot.deriv_adapter import DerivAdapter

received = Event()

def on_tick(tick):
    print(f"LIVE TICK: {tick.symbol} | bid={tick.bid} | ask={tick.ask}")
    received.set()

adapter = DerivAdapter()

try:
    adapter.connect({})
    deadline = time.time() + 10

    while not adapter._connected and time.time() < deadline:
        time.sleep(0.1)

    print("Connected:", adapter._connected)

    if adapter._connected:
        try:
            adapter.subscribe_ticks("cryBTCUSD", on_tick, timeout=5)
        except Exception as e:
            print("Subscription result:", type(e).__name__, str(e))

        print("Tick received:", received.wait(5))
finally:
    adapter.disconnect()

import asyncio
import json
import websockets

async def main():
    url = "wss://api.derivws.com/trading/v1/options/ws/public"

    async with websockets.connect(url, open_timeout=10) as ws:
        await ws.send(json.dumps({
            "ticks": "cryBTCUSD",
            "subscribe": 1
        }))

        for _ in range(3):
            data = json.loads(
                await asyncio.wait_for(ws.recv(), timeout=15)
            )
            print(json.dumps(data, indent=2))

            if "error" in data:
                break

asyncio.run(main())
import os
import django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'forex_ai_pro.settings')
django.setup()

import json
from trading_app.models import User
from trading_app.trading_bot.technical_analyzer import analyze_technical

def test_signals():
    markets = ['XAUUSD', 'GBPUSD', 'EURUSD', 'AUDUSD', 'BTCUSD']
    dummy_candles = [{
        'time': 1700000000 + i * 300,
        'open': 1.1000, 'high': 1.1050, 'low': 1.0950, 'close': 1.1020 + (i * 0.0001), 'volume': 1500
    } for i in range(100)]

    results = {}
    for m in markets:
        analysis = analyze_technical(m, dummy_candles)
        results[m] = {
            'bias': analysis.bias,
            'confidence': analysis.confidence,
            'entry': dummy_candles[-1]['close'],
            'stop_loss': analysis.stop_loss,
            'take_profit': analysis.take_profit,
            'rationale': analysis.rationale,
        }
    print(json.dumps(results, indent=2))

if __name__ == '__main__':
    test_signals()

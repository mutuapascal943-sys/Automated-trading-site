import sys, os
sys.path.insert(0, '.')
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'forex_ai_pro.settings')
import django
django.setup()
from django.test import Client

client = Client()
r_login = client.get('/login/')
print("=== LOGIN PAGE HEADERS ===")
for k, v in r_login.items():
    print(f"{k}: {v}")

r_api = client.get('/api/health/')
print("\n=== API HEALTH HEADERS ===")
for k, v in r_api.items():
    print(f"{k}: {v}")

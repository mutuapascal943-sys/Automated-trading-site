# Forex AI Pro

Django/DRF market-analysis platform with a read-only Deriv public WebSocket feed (`wss://api.derivws.com/trading/v1/options/ws/public`), multi-strategy confluence, server-side subscription and bot access, administrator management, and manual M-Pesa Send Money subscription verification (`0705794964`). The production analysis decision path fails closed to WAIT when live data or required evidence is missing. Order execution routes are disabled.

---

## Table of Contents
1. [Market Data and Decisions](#market-data-and-decisions)
2. [Local Development](#local-development)
3. [Payments and Verification](#payments-and-verification)
4. [Deployment Preparation](#deployment-preparation)
5. [API / Integration Register](#api--integration-register)
6. [Audit State & Implementation Plan](#audit-state--implementation-plan)
7. [Comprehensive Strategy Audit Report](#comprehensive-strategy-audit-report)

---

## Market Data and Decisions

Production analysis obtains an uncached current Deriv tick and symbol-matched candles for H4, M15, M5, and M1. Each timeframe is timestamp-checked. Missing, stale, future-dated, or mismatched feed data produces WAIT; no simulated price or candle is substituted in the decision path. Momentum, Support/Resistance, Fibonacci, ICT, CHoCH, and Technical/SMC evidence pass through centralized confluence; contradiction or insufficient required evidence produces WAIT. ML can veto an aligned decision but cannot create one.

Paper broker and deterministic simulated-market modules remain for isolated legacy paper/backtest utilities and tests. They are not valid production market-analysis inputs. The application does not place or modify live/paper orders.

---

## Local Development

1. Configure your private `.env` file in the root directory; keep real credentials out of source control.
2. Install `requirements.txt` in the project virtual environment.
3. Run `python manage.py migrate`.
4. Run `python manage.py setup_owner_admin` from a secure interactive terminal to provision the owner account.
5. Start the ASGI application using Daphne or Gunicorn/Uvicorn.

### Verification
```powershell
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe manage.py makemigrations --check
.\.venv\Scripts\python.exe manage.py test
```

---

## Payments and Verification

Subscription checkout uses manual M-Pesa Send Money to **0705794964**. Users submit their M-Pesa transaction reference code, and the transaction remains pending until verified and approved by an authorized administrator in the Django admin site. Local automated tests use isolated mock assertions. OTPs are hashed, purpose-bound, expiring, and attempt-limited. A real SMTP provider is required for real email delivery.

The internal analysis verification session is available only when DEBUG and `TRADING_ANALYSIS_VERIFICATION_ENABLED` are explicitly enabled and the request is loopback-only. Never expose those routes publicly.

---

## Deployment Preparation

This project is analysis-only: order execution APIs return 410, while market analysis uses live Deriv data and returns WAIT when required evidence is unavailable. Never enable simulated market data as a production fallback.

### Runtime
- Python: use the project-supported Python version and install `requirements.txt`.
- Database: use PostgreSQL for multi-worker staging/production. Set `DATABASE_URL` to a private PostgreSQL URL. SQLite is for local development only.
- ASGI: serve `forex_ai_pro.asgi:application` with Daphne or an ASGI-capable process manager. WebSocket market updates require ASGI and a Channels layer.
- Redis: configure `REDIS_URL`, `CACHE_URL`, and `CELERY_BROKER_URL` to the private Redis service for shared cache, Channels, and distributed jobs.
- Background work: run one scheduler/worker instance only.
- Static files: run `python manage.py collectstatic --noinput`, serve `STATIC_ROOT` through the chosen web server/CDN.

### Secure Environment and Initialization
1. Configure your private `.env` in the project root or set equivalent environment variables in the deployment secret manager.
2. Generate a unique `DJANGO_SECRET_KEY`. Never put it in source control or logs.
3. Set `DJANGO_DEBUG=False`, `DJANGO_ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS`, and `SECURE_SSL_REDIRECT=True` for an HTTPS deployment.
4. Set `DATABASE_URL` and infrastructure URLs, then run `python manage.py migrate --noinput` and `python manage.py check --deploy`.
5. Provision the authorized owner via the `setup_owner_admin` management command.
6. Configure HTTPS termination and forward the original HTTPS scheme so Django's `SECURE_PROXY_SSL_HEADER` is accurate.
7. Configure an SMTP provider and Daraja callback URL reachable over public HTTPS.

### Deriv Feed & M-Pesa Callback
- The application uses Deriv's public read-only WebSocket endpoints for ticks and candles (`DERIV_APP_ID`, `DERIV_WS_PUBLIC_URL`).
- The M-Pesa payment callback endpoint is `/api/payments/daraja/callback/`.

---

## API / Integration Register

| Provider / API Name | Environment Variable(s) | Feature / Function | Mandatory / Optional |
|---|---|---|---|
| **Django Framework Core** | `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS`, `SECURE_SSL_REDIRECT`, `ADMIN_EMAIL` | Web framework, session management, CSRF protection, RBAC admin authorization | **Mandatory** (`DJANGO_SECRET_KEY`) |
| **Database (SQLite / PostgreSQL)** | `DATABASE_URL` | Relational persistence for Users, Signals, Trades, Payments, Audit Logs | Optional (defaults to SQLite) |
| **Redis Cache / Channel Layer** | `REDIS_URL`, `CACHE_URL` | Distributed caching, WebSocket Channels fan-out, rate-limiting | Optional |
| **Celery Task Broker** | `CELERY_BROKER_URL` | Asynchronous background processing | Optional |
| **Deriv WebSocket API** | `DERIV_APP_ID`, `DERIV_WS_PUBLIC_URL` | Public live market data feeds, ticks, historical candles | Optional (Public feed works without app ID) |
| **Manual M-Pesa Send Money** | `DARAJA_BASIC_AMOUNT_KES` | Manual M-Pesa subscription payments to recipient **0705794964** with admin verification | Optional |
| **SMTP Email Service** | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USE_TLS`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL`, `EMAIL_FILE_BACKEND` | Sending OTP verification codes, 2FA codes, password reset links | **Mandatory for production 2FA/Reset** |

---

## Audit State & Implementation Plan

### Audit State Summary
- **V1-V7 & Step 1-8 Audits**: Completed successfully. Branch `security/hardening` active. All 417 unit tests passing (`OK`).
- **Security Posture**: Production deployment checklist (`manage.py check --deploy`) verified, security headers and secure cookies enabled, SHA-256 model integrity verification implemented, and IDOR isolation tests verified.

### Implementation Plan Summary
- Centralized risk configuration (`RiskConfig`).
- Multi-timeframe confluence scoring (0-5 factors) with minimum vote enforcement.
- Reward-to-risk ratio checks (>= 1:2) and ATR-based stop loss with spread buffer.
- Economic news blackout integration and ML rule-engine override precedence.

---

## Comprehensive Strategy Audit Report

### 1. Executive Summary
A comprehensive audit was conducted across all trading strategies, technical indicators, signal generators, and ML prediction pipelines in Forex AI Pro. Every implemented strategy was inspected for mathematical correctness, timeframe consistency, signal quality, and absence of look-ahead bias/repainting. All calculations rely strictly on past historical and live tick data up to bar $T$.

### 2. Implemented Strategy Summary
- **CHoCH (Change of Character)**: Multi-timeframe structure (H4/M15/M5/M1 alignment, Supply/Demand zones, Red-news filter).
- **Support & Resistance (Wyckoff)**: Pivot cluster detection, Wyckoff Spring/Upthrust, volume confirmation.
- **ICT Liquidity Sweeps**: Buy/Sell-side liquidity sweeps, displacement candles, LTF CHoCH confirmation.
- **Fibonacci Retracements & Extensions**: Swing High/Low detection, retracement levels ($0.382$ to $0.786$), $1.272$ extension target.
- **Momentum & Moving Average Crossovers**: RSI 14, SMA 20/50 crossovers, volume breakouts.
- **Price Action Candlesticks**: Pin Bar, Engulfing, Inside Bar pattern recognition.
- **Smart Money Concepts (SMC)**: 15-min HTF aggregation, external liquidity sweeps, OTE ($61.8\%-78.6\%$) & FVG overlap.
- **Consensus Aggregator**: Directional voting, minimum required votes ($\ge 3$), consensus threshold ($\ge 0.70$), contradiction veto.
- **ML Inference Pipeline**: Random Forest / LightGBM classification on 25 technical features.

import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse
from decouple import config
from trading_app.email_config import build_email_settings

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = config('DJANGO_SECRET_KEY', default='')
if not SECRET_KEY:
    raise ValueError(
        'DJANGO_SECRET_KEY environment variable is required. '
        'Generate one with: python -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"'
    )

DEBUG = config('DJANGO_DEBUG', default=config('DEBUG', default=False, cast=bool), cast=bool)
ADMIN_EMAIL = config('ADMIN_EMAIL', default='manesapascal@gmail.com')
# Optional Deriv application ID (the public read-only feed does not require one).
DERIV_APP_ID = config('DERIV_APP_ID', default='')
DERIV_WS_PUBLIC_URL = config('DERIV_WS_PUBLIC_URL', default='wss://api.derivws.com/trading/v1/options/ws/public')
MARKET_DATA_MODE = config('MARKET_DATA_MODE', default='live')
STRATEGY_CONSENSUS_THRESHOLD = config(
    'STRATEGY_CONSENSUS_THRESHOLD', default=0.70, cast=float,
)
MIN_STRATEGY_VOTES = config('MIN_STRATEGY_VOTES', default=3, cast=int)
TRADING_ANALYSIS_VERIFICATION_ENABLED = config(
    'TRADING_ANALYSIS_VERIFICATION_ENABLED', default=False, cast=bool,
)
DARAJA_BASIC_AMOUNT_KES = config('DARAJA_BASIC_AMOUNT_KES', default=1000, cast=int)

_allowed_hosts_raw = config('DJANGO_ALLOWED_HOSTS', default=config('ALLOWED_HOSTS', default='localhost,127.0.0.1'))
ALLOWED_HOSTS = [host.strip() for host in _allowed_hosts_raw.split(',') if host.strip()]
INSTALLED_APPS = [
    'daphne',
    'channels',
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'corsheaders',
    'django_otp',
    'django_otp.plugins.otp_totp',
    'two_factor',
    'trading_app',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'trading_app.middleware.site_visit.SiteVisitMiddleware',
    'django_otp.middleware.OTPMiddleware',
    'trading_app.decorators.TwoFactorSessionMiddleware',
    'trading_app.middleware.dev_verification_session.DevVerificationSessionScopeMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'forex_ai_pro.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.template.context_processors.csrf',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'forex_ai_pro.wsgi.application'

ASGI_APPLICATION = 'forex_ai_pro.asgi.application'

REDIS_URL = config('REDIS_URL', default='')

_use_redis = False
if REDIS_URL:
    try:
        import redis as _redis_check
        _check = _redis_check.from_url(REDIS_URL, socket_connect_timeout=2)
        _check.ping()
        _use_redis = True
    except Exception:
        pass

if _use_redis:
    CHANNEL_LAYERS = {
        'default': {
            'BACKEND': 'channels_redis.core.RedisChannelLayer',
            'CONFIG': {
                'hosts': [REDIS_URL],
                'capacity': 1500,
                'expiry': 10,
            },
        },
    }
else:
    CHANNEL_LAYERS = {
        'default': {
            'BACKEND': 'channels.layers.InMemoryChannelLayer',
        },
    }


# Database - supports SQLite (dev) and PostgreSQL (prod)
DATABASE_URL = config('DATABASE_URL', default='sqlite:///db.sqlite3')

if 'test' in sys.argv:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / 'db.sqlite3',
        },
    }
elif DATABASE_URL.startswith(('postgres://', 'postgresql://')):
    parsed_database_url = urlparse(DATABASE_URL)
    database_options = parse_qs(parsed_database_url.query)

    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': unquote(parsed_database_url.path.lstrip('/')),
            'USER': unquote(parsed_database_url.username or ''),
            'PASSWORD': unquote(parsed_database_url.password or ''),
            'HOST': parsed_database_url.hostname or '',
            'PORT': str(parsed_database_url.port or 5432),
            'CONN_MAX_AGE': 600,
            'OPTIONS': {
                **(
                    {'sslmode': database_options['sslmode'][0]}
                    if database_options.get('sslmode')
                    else {}
                ),
            },
        },
    }
else:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / 'db.sqlite3',
        },
    }
# Cache - Redis for production, local-memory for development
CACHE_URL = config('CACHE_URL', default='')
_use_cache_redis = False
if CACHE_URL and 'redis' in CACHE_URL:
    try:
        import redis as _redis_lib
        _test_conn = _redis_lib.from_url(CACHE_URL, socket_connect_timeout=2)
        _test_conn.ping()
        _use_cache_redis = True
    except Exception:
        pass

if _use_cache_redis:
    try:
        import django_redis
        CACHES = {
            'default': {
                'BACKEND': 'django_redis.cache.RedisCache',
                'LOCATION': CACHE_URL,
                'OPTIONS': {
                    'CLIENT_CLASS': 'django_redis.client.DefaultClient',
                    'CONNECTION_POOL_CLASS': 'redis.BlockingConnectionPool',
                    'CONNECTION_POOL_CLASS_KWARGS': {
                        'max_connections': 50,
                        'timeout': 20,
                    },
                    'MAX_CONNECTIONS': 1000,
                    'PICKLE_VERSION': -1,
                },
                'KEY_PREFIX': 'forex_ai_pro',
                'TIMEOUT': 300,
            }
        }
    except ImportError:
        CACHES = {
            'default': {
                'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
                'LOCATION': 'forex-ai-pro-cache',
                'TIMEOUT': 300,
            }
        }
else:
    CACHES = {
        'default': {
            'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
            'LOCATION': 'forex-ai-pro-cache',
            'TIMEOUT': 300,
        }
    }

# Session - use cache for performance, fall back to DB for reliability
if _use_cache_redis:
    SESSION_ENGINE = 'django.contrib.sessions.backends.cache'
    SESSION_CACHE_ALIAS = 'default'
else:
    SESSION_ENGINE = 'django.contrib.sessions.backends.db'

PASSWORD_HASHERS = [
    'django.contrib.auth.hashers.BCryptPasswordHasher',
    'django.contrib.auth.hashers.PBKDF2PasswordHasher',
    'django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher',
    'django.contrib.auth.hashers.Argon2PasswordHasher',
]
if 'test' in sys.argv:
    PASSWORD_HASHERS = ['django.contrib.auth.hashers.MD5PasswordHasher']

AUTH_USER_MODEL = 'trading_app.User'

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator', 'OPTIONS': {'min_length': 8}},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
STATICFILES_DIRS = [BASE_DIR / 'static']
STATIC_ROOT = BASE_DIR / 'staticfiles'

MEDIA_URL = 'media/'
MEDIA_ROOT = BASE_DIR / 'media'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

LOGIN_URL = 'login'
LOGIN_REDIRECT_URL = 'dashboard'
LOGOUT_REDIRECT_URL = 'login'

SESSION_EXPIRE_AT_BROWSER_CLOSE = False
SESSION_COOKIE_AGE = 1209600
SESSION_SAVE_EVERY_REQUEST = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = not DEBUG
SESSION_COOKIE_SAMESITE = 'Lax'
CSRF_COOKIE_HTTPONLY = True
CSRF_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SAMESITE = 'Lax'

# Security headers — always enabled regardless of DEBUG
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_BROWSER_XSS_FILTER = True
X_FRAME_OPTIONS = 'DENY'
SECURE_SSL_REDIRECT = config('SECURE_SSL_REDIRECT', default=False, cast=bool)
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
SECURE_HSTS_SECONDS = 31536000 if not DEBUG else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = not DEBUG
SECURE_HSTS_PRELOAD = not DEBUG

# Email Configuration
_email_port = config('EMAIL_PORT', default=587, cast=int)
EMAIL_USE_SSL = config('EMAIL_USE_SSL', default=(_email_port == 465), cast=bool)
EMAIL_USE_TLS = config('EMAIL_USE_TLS', default=(_email_port == 587), cast=bool)
if EMAIL_USE_SSL and EMAIL_USE_TLS:
    raise ValueError('EMAIL_USE_SSL and EMAIL_USE_TLS cannot both be True.')

_email_host_user = config('EMAIL_HOST_USER', default='')
_default_from_email = config('DEFAULT_FROM_EMAIL', default='')
if not _email_host_user or not _default_from_email:
    logger.warning('Email host user or default from email is not configured in environment.')

globals().update(build_email_settings(
    host=config('EMAIL_HOST', default='smtp.gmail.com'),
    port=_email_port,
    use_tls=EMAIL_USE_TLS,
    use_ssl=EMAIL_USE_SSL,
    username=_email_host_user,
    password=config('EMAIL_HOST_PASSWORD', default=''),
    from_email=_default_from_email or _email_host_user,
    file_backend=config('EMAIL_FILE_BACKEND', default=False, cast=bool),
    base_dir=BASE_DIR,
))

EMAIL_BACKEND = 'django.core.mail.backends.smtp.EmailBackend'

if not globals().get('DEFAULT_FROM_EMAIL'):
    globals().pop('DEFAULT_FROM_EMAIL', None)
# OTP Settings
OTP_EXPIRY_SECONDS = config('OTP_EXPIRY_SECONDS', default=300, cast=int)

# Rate Limiting
MAX_LOGIN_ATTEMPTS = config('MAX_LOGIN_ATTEMPTS', default=5, cast=int)
RATE_LIMIT_REQUESTS = config('RATE_LIMIT_REQUESTS', default=100, cast=int)
RATE_LIMIT_WINDOW = config('RATE_LIMIT_WINDOW', default=60, cast=int)

# REST Framework
REST_FRAMEWORK = {
    'DEFAULT_THROTTLE_CLASSES': [
        'rest_framework.throttling.AnonRateThrottle',
        'rest_framework.throttling.UserRateThrottle',
    ],
    'DEFAULT_THROTTLE_RATES': {
        'anon': f'{RATE_LIMIT_REQUESTS}/m',
        'user': f'{RATE_LIMIT_REQUESTS * 2}/m',
    },
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticated',
    ],
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 50,
}

# CORS
CORS_ALLOWED_ORIGINS = [
    origin.strip() for origin in config(
        'CORS_ALLOWED_ORIGINS',
        default='http://localhost:8000,http://127.0.0.1:8000',
    ).split(',') if origin.strip()
]
CSRF_TRUSTED_ORIGINS = [
    origin.strip() for origin in config('CSRF_TRUSTED_ORIGINS', default='').split(',') if origin.strip()
]
CORS_ALLOW_CREDENTIALS = True

# Deployment Security Settings
SECURE_SSL_REDIRECT = config('SECURE_SSL_REDIRECT', default=False, cast=bool)
SECURE_HSTS_SECONDS = config('SECURE_HSTS_SECONDS', default=0, cast=int)
SESSION_COOKIE_SECURE = config('SESSION_COOKIE_SECURE', default=not DEBUG, cast=bool)
CSRF_COOKIE_SECURE = config('CSRF_COOKIE_SECURE', default=not DEBUG, cast=bool)
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'
X_FRAME_OPTIONS = 'DENY'
SECURE_CONTENT_TYPE_NOSNIFF = True

# Celery / Async Task Queue
CELERY_BROKER_URL = config('CELERY_BROKER_URL', default='')
CELERY_RESULT_BACKEND = CELERY_BROKER_URL
CELERY_ACCEPT_CONTENT = ['json']
CELERY_TASK_SERIALIZER = 'json'
CELERY_RESULT_SERIALIZER = 'json'
CELERY_TIMEZONE = 'UTC'

# Detect if broker (Redis) is reachable — fall back to eager execution
BROKER_REACHABLE = False
if CELERY_BROKER_URL:
    try:
        import redis as _redis_check
        _check = _redis_check.from_url(CELERY_BROKER_URL, socket_connect_timeout=2)
        _check.ping()
        BROKER_REACHABLE = True
    except Exception:
        pass

if not BROKER_REACHABLE:
    CELERY_TASK_ALWAYS_EAGER = True
    CELERY_TASK_EAGER_PROPAGATES = True

from celery.schedules import crontab
CELERY_BEAT_SCHEDULE = {
    'run-bot-cycle': {
        'task': 'trading_app.tasks.run_bot_cycle',
        'schedule': crontab(minute='*/1'),
    },
    'reset-daily-trade-counts': {
        'task': 'trading_app.tasks.reset_daily_trade_counts',
        'schedule': crontab(hour=0, minute=0),
    },
    'cleanup-expired-otps': {
        'task': 'trading_app.tasks.cleanup_expired_otps',
        'schedule': crontab(hour='*/1'),
    },
    'resolve-pending-predictions': {
        'task': 'trading_app.tasks.resolve_pending_predictions',
        'schedule': crontab(minute='*/5'),
    },
    'retrain-models-with-feedback': {
        'task': 'trading_app.tasks.retrain_models_with_feedback',
        'schedule': crontab(minute='*/15'),
    },
}

# Logging Configuration
LOG_DIR = BASE_DIR / 'logs'
LOG_DIR.mkdir(exist_ok=True)

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'verbose': {
            'format': '[{asctime}] {levelname} {name} {message}',
            'style': '{',
        },
    },
    'filters': {
        'require_debug_true': {
            '()': 'django.utils.log.RequireDebugTrue',
        },
    },
    'handlers': {
        'console': {
            'level': 'INFO',
            'class': 'logging.StreamHandler',
            'formatter': 'verbose',
        },
        'file': {
            'level': 'WARNING',
            'class': 'logging.handlers.RotatingFileHandler',
            'filename': LOG_DIR / 'app.log',
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 5,
            'formatter': 'verbose',
        },
        'trade_file': {
            'level': 'INFO',
            'class': 'logging.handlers.RotatingFileHandler',
            'filename': LOG_DIR / 'trades.log',
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'verbose',
        },
        'error_file': {
            'level': 'ERROR',
            'class': 'logging.handlers.RotatingFileHandler',
            'filename': LOG_DIR / 'errors.log',
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'verbose',
        },
    },
    'loggers': {
        'django': {
            'handlers': ['console', 'file'],
            'level': 'INFO',
            'propagate': True,
        },
        'trading_app': {
            'handlers': ['console', 'trade_file', 'error_file'],
            'level': 'INFO',
            'propagate': False,
        },
        'trading_app.trading_bot': {
            'handlers': ['console', 'trade_file', 'error_file'],
            'level': 'INFO',
            'propagate': False,
        },
        'celery': {
            'handlers': ['console', 'file', 'error_file'],
            'level': 'INFO',
            'propagate': False,
        },
    },
    'root': {
        'handlers': ['console', 'file', 'error_file'],
        'level': 'WARNING',
    },
}

# Minimum signal confidence threshold
MIN_SIGNAL_CONFIDENCE = 85

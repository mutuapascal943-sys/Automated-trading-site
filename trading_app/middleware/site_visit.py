import time
import logging
from django.utils import timezone
from trading_app.models import VisitorActivity
from trading_app.services.cache_service import CacheService

logger = logging.getLogger(__name__)


class SiteVisitMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        try:
            path = request.path_info
            skip_prefixes = ('/static/', '/media/', '/favicon', '/api/', '/ws/')
            if not path.startswith(skip_prefixes):
                ip = request.META.get('REMOTE_ADDR', '127.0.0.1')
                user = request.user if getattr(request, 'user', None) and request.user.is_authenticated else None

                identifier = f"user_{user.id}" if user else f"ip_{ip}"
                cache_key = f"site_visit_logged_{identifier}"
                if not CacheService.get(cache_key):
                    CacheService.set(cache_key, time.time(), timeout=30)
                    session_key = (request.session.session_key or '') if (not user and hasattr(request, 'session')) else ''

                    if user:
                        obj, created = VisitorActivity.objects.get_or_create(
                            user=user,
                            event='Site Visit',
                            defaults={'ip_address': ip}
                        )
                        if not created:
                            obj.last_seen = timezone.now()
                            obj.ip_address = ip
                            obj.save(update_fields=['last_seen', 'ip_address'])
                    else:
                        obj = None
                        if session_key:
                            obj = VisitorActivity.objects.filter(user__isnull=True, session_key=session_key, event='Site Visit').first()
                        if not obj:
                            obj = VisitorActivity.objects.filter(user__isnull=True, ip_address=ip, session_key='', event='Site Visit').first()

                        if obj:
                            obj.last_seen = timezone.now()
                            if session_key and not obj.session_key:
                                obj.session_key = session_key
                            obj.ip_address = ip
                            obj.save(update_fields=['last_seen', 'session_key', 'ip_address'])
                        else:
                            VisitorActivity.objects.create(
                                user=None, session_key=session_key, ip_address=ip,
                                event='Site Visit'
                            )
        except Exception:
            logger.warning("SiteVisitMiddleware failed", exc_info=True)
        return response

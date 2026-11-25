from datetime import timedelta

from django.utils import timezone


TRIAL_DURATION = timedelta(hours=24)
TRIAL_SIGNAL_LIMIT = 10


def subscription_status(user) -> dict:
    now = timezone.now()
    if user.subscription_access_denied:
        return {
            'has_access': False,
            'status': 'admin_denied',
            'tier': 'DENIED',
            'expires_at': None,
            'seconds_remaining': 0,
        }
    from trading_app.services.admin_access import is_authorized_admin
    if is_authorized_admin(user):
        return {
            'has_access': True,
            'status': 'admin_bypass',
            'tier': 'ADMIN',
            'expires_at': None,
            'seconds_remaining': None,
        }
    bypass_expires_at = user.subscription_bypass_expires_at
    if user.subscription_bypass and (bypass_expires_at is None or bypass_expires_at > now):
        return {
            'has_access': True,
            'status': 'admin_bypass',
            'tier': 'ADMIN',
            'expires_at': bypass_expires_at,
            'seconds_remaining': int((bypass_expires_at - now).total_seconds()) if bypass_expires_at else None,
        }

    subscription = getattr(user, 'subscription', None)
    if (
        subscription
        and subscription.is_active
        and subscription.tier != 'FREE'
        and subscription.expires_at
        and subscription.expires_at > now
    ):
        return {
            'has_access': True,
            'status': 'subscribed',
            'tier': subscription.tier,
            'expires_at': subscription.expires_at,
            'seconds_remaining': int((subscription.expires_at - now).total_seconds()),
        }

    trial_ends_at = user.trial_started_at + TRIAL_DURATION if user.trial_started_at else None
    signals_used = 0
    if user.trial_started_at:
        from trading_app.models import TradingSignal

        signals_used = TradingSignal.objects.filter(
            user=user,
            source='SYSTEM',
            signal_type__in=('BUY', 'SELL'),
            created_at__gte=user.trial_started_at,
        ).count()
    signals_remaining = max(0, TRIAL_SIGNAL_LIMIT - signals_used)
    if trial_ends_at is None:
        return {
            'has_access': False,
            'status': 'trial_not_started',
            'tier': 'FREE',
            'expires_at': None,
            'seconds_remaining': 0,
            'signals_used': 0,
            'signals_remaining': TRIAL_SIGNAL_LIMIT,
        }
    if trial_ends_at and trial_ends_at > now and signals_remaining > 0:
        return {
            'has_access': True,
            'status': 'trial',
            'tier': 'FREE',
            'expires_at': trial_ends_at,
            'seconds_remaining': int((trial_ends_at - now).total_seconds()),
            'signals_used': signals_used,
            'signals_remaining': signals_remaining,
        }

    return {
        'has_access': False,
        'status': 'trial_limit_reached' if trial_ends_at and trial_ends_at > now else 'expired',
        'tier': subscription.tier if subscription else 'FREE',
        'expires_at': trial_ends_at or (subscription.expires_at if subscription else None),
        'seconds_remaining': 0,
        'signals_used': signals_used,
        'signals_remaining': signals_remaining,
    }


def bot_access_status(user) -> dict:
    """Resolve bot permission separately from paid/trial subscription access."""
    access = subscription_status(user)
    if user.subscription_access_denied:
        return {'has_access': False, 'status': 'admin_denied', 'subscription': access}
    if access['has_access']:
        return {'has_access': True, 'status': access['status'], 'subscription': access}
    if user.bot_bypass:
        return {'has_access': True, 'status': 'admin_bot_bypass', 'subscription': access}
    return {'has_access': False, 'status': access['status'], 'subscription': access}
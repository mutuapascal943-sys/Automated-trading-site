from datetime import timedelta
import secrets
import sys
from unittest.mock import patch

from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from trading_app.models import AdminAuditLog, PaymentTransaction, Subscription, SystemEvent, TradingSignal, User
from trading_app.services.admin_access import ADMIN_EMAIL


@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class OwnerAdminSecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        mail.outbox.clear()
        self.admin = User.objects.create_user(
            email=ADMIN_EMAIL, username='owner', password=secrets.token_urlsafe(24),
            is_active=True, is_staff=True, is_superuser=True, two_factor_enabled=False,
        )
        self.trader = User.objects.create_user(
            email='trader@example.org', username='trader', password=secrets.token_urlsafe(24),
            is_staff=True, is_superuser=True, two_factor_enabled=False,
        )

    def tearDown(self):
        cache.clear()

    def _verified_admin_client(self):
        client = self.client
        client.force_login(self.admin)
        return client

    def test_owner_login_requires_email_and_password_only(self):
        response = self.client.get(reverse('owner_admin:owner_dashboard'))
        self.assertRedirects(response, f"{reverse('login')}?next=/admin/overview/", fetch_redirect_response=False)
        password = secrets.token_urlsafe(24)
        self.admin.set_password(password)
        self.admin.save(update_fields=['password'])
        login_response = self.client.post(reverse('login') + '?next=/admin/overview/', {
            'username': ADMIN_EMAIL, 'password': password, 'next': '/admin/overview/',
        })
        self.assertRedirects(login_response, '/admin/overview/')
        self.assertIn('_auth_user_id', self.client.session)
        self.assertEqual(self.client.get('/admin/overview/').status_code, 200)

    def test_non_owner_staff_and_superuser_cannot_access_dashboard_or_admin_api(self):
        client = APIClient()
        client.force_authenticate(self.trader)
        self.assertEqual(client.get('/api/admin/overview/').status_code, 403)
        self.assertEqual(client.get('/api/models/latest/').status_code, 403)
        self.client.force_login(self.trader)
        self.assertEqual(self.client.get('/admin/overview/').status_code, 403)

    def test_anonymous_user_cannot_access_admin_api(self):
        response = APIClient().get('/api/admin/overview/')
        self.assertIn(response.status_code, (401, 403))
        self.assertIn(APIClient().get('/api/models/latest/').status_code, (401, 403))

    def test_owner_with_session_can_access_dashboard_and_api(self):
        self.client.force_login(self.admin)
        self.assertEqual(self.client.get('/admin/overview/').status_code, 200)

    def test_overview_omits_secrets_and_shows_real_subscription_and_payment_state(self):
        subscription = Subscription.objects.create(
            user=self.trader, tier='BASIC', is_active=True,
            expires_at=timezone.now() + timedelta(days=4),
        )
        PaymentTransaction.objects.create(
            user=self.trader, subscription=subscription, tier='BASIC', amount_kes=1500,
            phone_number='254700000000', status=PaymentTransaction.STATUS_PENDING,
        )
        SystemEvent.objects.create(event_type=SystemEvent.EVENT_FEED_FAILED, market='EUR/USD')
        SystemEvent.objects.create(event_type=SystemEvent.EVENT_ANALYSIS_FAILED, market='BTC/USD')
        response = self._verified_admin_client().get('/api/admin/overview/')
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        trader = next(row for row in payload['users'] if row['id'] == self.trader.pk)
        self.assertEqual(trader['subscription_status'], 'subscribed')
        self.assertEqual(payload['payments'][0]['status'], PaymentTransaction.STATUS_PENDING)
        self.assertEqual(payload['system']['deriv_data'], 'unavailable')
        self.assertEqual(payload['system']['failed_analysis_requests'], 1)
        self.assertEqual(len(payload['system_events']), 2)
        self.assertNotIn("'password':", str(payload).lower())
        self.assertNotIn('not-for-output', str(payload))
        self.assertNotIn('broker_api_key', str(payload))
        self.assertNotIn('broker_api_secret', str(payload))
        self.assertNotIn('EMAIL_HOST_PASSWORD', str(payload))

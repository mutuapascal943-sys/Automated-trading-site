from __future__ import annotations

from django.test import TestCase, Client
from django.urls import reverse
from trading_app.models import User, Trade, TradingSignal, Subscription


class IDORSecurityTests(TestCase):
    def setUp(self):
        self.client_a = Client()
        self.client_b = Client()
        self.user_a = User.objects.create_user(username='usera', email='usera@example.com', password='Password123!')
        self.user_b = User.objects.create_user(username='userb', email='userb@example.com', password='Password123!')

        self.signal_b = TradingSignal.objects.create(
            user=self.user_b,
            symbol='EUR/USD',
            signal_type='BUY',
            confidence=85,
            entry_price='1.10000',
            stop_loss='1.09000',
            take_profit='1.12000',
        )
        self.trade_b = Trade.objects.create(
            user=self.user_b,
            symbol='EUR/USD',
            action='BUY',
            volume=0.1,
            entry_price='1.10000',
        )

    def test_user_a_cannot_access_user_b_signals(self):
        self.client_a.force_login(self.user_a)
        url = reverse('api_signal-detail', args=[self.signal_b.pk])
        response = self.client_a.get(url)
        # Should be 404 or 403 because queryset is filtered by request.user
        self.assertIn(response.status_code, (403, 404))

    def test_user_a_cannot_access_user_b_trades(self):
        self.client_a.force_login(self.user_a)
        url = reverse('api_trade-detail', args=[self.trade_b.pk])
        response = self.client_a.get(url)
        self.assertIn(response.status_code, (403, 404))

    def test_user_a_cannot_access_user_b_user_profile(self):
        self.client_a.force_login(self.user_a)
        url = reverse('api_user-detail', args=[self.user_b.pk])
        response = self.client_a.get(url)
        self.assertIn(response.status_code, (403, 404))

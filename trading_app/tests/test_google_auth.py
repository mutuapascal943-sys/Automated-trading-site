from __future__ import annotations

from django.test import TestCase, Client, override_settings
from django.urls import reverse
from unittest.mock import patch, MagicMock
from trading_app.models import User


class GoogleAuthTests(TestCase):
    def setUp(self):
        self.client = Client()

    @override_settings(GOOGLE_OAUTH_CLIENT_ID='', GOOGLE_OAUTH_CLIENT_SECRET='', GOOGLE_OAUTH_REDIRECT_URI='')
    def test_google_start_missing_config(self):
        response = self.client.get(reverse('google_auth_start'))
        self.assertRedirects(response, f"{reverse('login')}?error=google_not_configured")

    @override_settings(GOOGLE_OAUTH_CLIENT_ID='test-id', GOOGLE_OAUTH_CLIENT_SECRET='test-secret', GOOGLE_OAUTH_REDIRECT_URI='http://testserver/auth/google/callback/')
    def test_google_start_success(self):
        response = self.client.get(reverse('google_auth_start'))
        self.assertEqual(response.status_code, 302)
        self.assertIn('accounts.google.com', response['Location'])
        self.assertIn('state', response['Location'])

    @override_settings(GOOGLE_OAUTH_CLIENT_ID='test-id', GOOGLE_OAUTH_CLIENT_SECRET='test-secret', GOOGLE_OAUTH_REDIRECT_URI='http://testserver/auth/google/callback/')
    def test_google_callback_state_mismatch(self):
        session = self.client.session
        session['google_oauth_state'] = 'correct-state'
        session.save()
        response = self.client.get(reverse('google_auth_callback'), {'state': 'wrong-state', 'code': 'test-code'})
        self.assertRedirects(response, f"{reverse('login')}?error=state_mismatch")

    @override_settings(GOOGLE_OAUTH_CLIENT_ID='test-id', GOOGLE_OAUTH_CLIENT_SECRET='test-secret', GOOGLE_OAUTH_REDIRECT_URI='http://testserver/auth/google/callback/')
    @patch('trading_app.views.requests.post')
    @patch('trading_app.views.requests.get')
    def test_google_callback_new_user_success(self, mock_get, mock_post):
        session = self.client.session
        session['google_oauth_state'] = 'test-state'
        session['google_oauth_code_verifier'] = 'test-verifier'
        session.save()

        mock_post.return_value = MagicMock(status_code=200, json=lambda: {'access_token': 'mock-token'})
        mock_get.return_value = MagicMock(status_code=200, json=lambda: {'email': 'googlenew@example.com', 'email_verified': True})

        response = self.client.get(reverse('google_auth_callback'), {'state': 'test-state', 'code': 'test-code'})
        self.assertEqual(response.status_code, 302)
        user = User.objects.get(email='googlenew@example.com')
        self.assertIsNotNone(user)

    @override_settings(GOOGLE_OAUTH_CLIENT_ID='test-id', GOOGLE_OAUTH_CLIENT_SECRET='test-secret', GOOGLE_OAUTH_REDIRECT_URI='http://testserver/auth/google/callback/')
    @patch('trading_app.views.requests.post')
    @patch('trading_app.views.requests.get')
    def test_google_callback_admin_rejected(self, mock_get, mock_post):
        User.objects.create_superuser('adminuser', 'admin@example.com', 'Admin123!')
        session = self.client.session
        session['google_oauth_state'] = 'test-state'
        session['google_oauth_code_verifier'] = 'test-verifier'
        session.save()

        mock_post.return_value = MagicMock(status_code=200, json=lambda: {'access_token': 'mock-token'})
        mock_get.return_value = MagicMock(status_code=200, json=lambda: {'email': 'admin@example.com', 'email_verified': True})

        response = self.client.get(reverse('google_auth_callback'), {'state': 'test-state', 'code': 'test-code'})
        self.assertRedirects(response, f"{reverse('login')}?error=admin_account_google")

    @override_settings(GOOGLE_OAUTH_CLIENT_ID='test-id', GOOGLE_OAUTH_CLIENT_SECRET='test-secret', GOOGLE_OAUTH_REDIRECT_URI='http://testserver/auth/google/callback/')
    @patch('trading_app.views.requests.post')
    @patch('trading_app.views.requests.get')
    def test_google_callback_2fa_challenged(self, mock_get, mock_post):
        user = User.objects.create_user(username='twofauser', email='twofa@example.com', password='Password123!')
        user.two_factor_enabled = True
        user.save()

        session = self.client.session
        session['google_oauth_state'] = 'test-state'
        session['google_oauth_code_verifier'] = 'test-verifier'
        session.save()

        mock_post.return_value = MagicMock(status_code=200, json=lambda: {'access_token': 'mock-token'})
        mock_get.return_value = MagicMock(status_code=200, json=lambda: {'email': 'twofa@example.com', 'email_verified': True})

        with patch('trading_app.views._issue_email_otp', return_value=True):
            response = self.client.get(reverse('google_auth_callback'), {'state': 'test-state', 'code': 'test-code'})
            self.assertRedirects(response, reverse('verify_2fa'))

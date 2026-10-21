from __future__ import annotations

from django.test import TestCase, Client, override_settings
from django.urls import reverse
from trading_app.models import User


class AuthRedesignTests(TestCase):
    def setUp(self):
        self.client = Client()

    def test_login_page_contains_admin_link_and_remember_me(self):
        response = self.client.get(reverse('login'))
        self.assertEqual(response.status_code, 200)
        html = response.content.decode('utf-8')
        self.assertIn(reverse('owner_admin:login'), html)
        self.assertIn('name="remember_me"', html)

    def test_register_page_contains_broker_field(self):
        response = self.client.get(reverse('register'))
        self.assertEqual(response.status_code, 200)
        html = response.content.decode('utf-8')
        self.assertIn('broker', html)

    def test_registering_redirects_successfully(self):
        response = self.client.post(reverse('register'), {
            'email': 'newuser@example.com',
            'password1': 'Testpass123!',
            'password2': 'Testpass123!',
        })
        self.assertEqual(response.status_code, 302)
        user = User.objects.get(email='newuser@example.com')
        self.assertIsNotNone(user)

    def test_invalid_login_shows_error_text(self):
        response = self.client.post(reverse('login'), {
            'username': 'nonexistent@example.com',
            'password': 'Wrongpassword123!',
        })
        self.assertEqual(response.status_code, 200)
        html = response.content.decode('utf-8')
        self.assertIn('error', html.lower())

    def test_label_for_matches_input_ids_on_login(self):
        response = self.client.get(reverse('login'))
        self.assertEqual(response.status_code, 200)
        html = response.content.decode('utf-8')
        self.assertIn('for="login-email"', html)
        self.assertIn('for="login-pass"', html)

    @override_settings(DEBUG=True)
    def test_auto_login_returns_404_debug_true(self):
        response = self.client.get(reverse('auto_login'))
        self.assertEqual(response.status_code, 404)

    @override_settings(DEBUG=False)
    def test_auto_login_returns_404_debug_false(self):
        response = self.client.get(reverse('auto_login'))
        self.assertEqual(response.status_code, 404)

    def test_no_page_contains_auto_login_string(self):
        response = self.client.get(reverse('login'))
        self.assertNotIn('auto-login', response.content.decode('utf-8').lower())
        response_reg = self.client.get(reverse('register'))
        self.assertNotIn('auto-login', response_reg.content.decode('utf-8').lower())

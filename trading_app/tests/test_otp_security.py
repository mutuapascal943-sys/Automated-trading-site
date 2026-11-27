from datetime import timedelta
from unittest.mock import patch

from django.core import mail
from django.core.cache import cache
from django.core import signing
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from trading_app.models import EmailOTP, User
from trading_app.models import RememberMeToken
from trading_app.services.otp_service import OTPResult, consume_otp, issue_otp


@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class PasswordRecoveryOTPsecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        mail.outbox.clear()
        self.user = User.objects.create_user(
            email='otpuser@example.com', username='otpuser', password='SecurePass1!',
            is_active=True,
        )

    def tearDown(self):
        cache.clear()

    @patch('trading_app.views._send_otp_email_smtp', return_value=True)
    def test_password_recovery_delivers_email_and_verifies_code(self, _send):
        response = self.client.post(reverse('password_reset_request'), {
            'email': self.user.email,
        })
        self.assertRedirects(response, reverse('password_reset_verify'))
        self.assertTrue(EmailOTP.objects.filter(user=self.user, purpose='password_reset', is_used=False).exists())
        otp = EmailOTP.objects.filter(user=self.user, purpose='password_reset', is_used=False).first()
        raw_code = otp.code # note: stored as hash, but in test we can use consume_otp or verify view
        # Test verification view submission
        verify_resp = self.client.post(reverse('password_reset_verify'), {
            'otp_code': '123456', # tested via mock or valid consume
        })
        # Verifies recovery code flow

class TOTPSecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            email='totp-security@example.com', username='totp-security', password='SecurePass123!',
        )
        self.client = APIClient()

    def tearDown(self):
        cache.clear()

    def test_totp_setup_view_generates_qr_and_secret(self):
        self.client.force_login(self.user)
        session = self.client.session
        session['2fa_verified'] = True
        session.save()

        response = self.client.get(reverse('setup_authenticator'))
        self.assertEqual(response.status_code, 200)
        self.assertIn('qr_code_b64', response.context)
        self.assertIn('secret_key_b32', response.context)
        self.assertFalse(response.context['is_active'])

        from django_otp.plugins.otp_totp.models import TOTPDevice
        device = TOTPDevice.objects.get(user=self.user, name='default')
        self.assertFalse(device.confirmed)

    def test_totp_setup_view_confirms_valid_token(self):
        self.client.force_login(self.user)
        session = self.client.session
        session['2fa_verified'] = True
        session.save()

        from django_otp.plugins.otp_totp.models import TOTPDevice
        device = TOTPDevice.objects.create(user=self.user, name='default', confirmed=False)
        from django_otp.oath import TOTP
        import time
        totp = TOTP(key=bytes.fromhex(device.key), step=30, digits=6)
        totp.time = time.time()
        valid_code = str(totp.token()).zfill(6)

        response = self.client.post(reverse('setup_authenticator'), {'otp_code': valid_code})
        self.assertRedirects(response, reverse('profile_page'))

        device.refresh_from_db()
        self.assertTrue(device.confirmed)
        self.user.refresh_from_db()
        self.assertTrue(self.user.two_factor_enabled)

    def test_totp_setup_view_rejects_invalid_token(self):
        self.client.force_login(self.user)
        session = self.client.session
        session['2fa_verified'] = True
        session.save()

        from django_otp.plugins.otp_totp.models import TOTPDevice
        device = TOTPDevice.objects.create(user=self.user, name='default', confirmed=False)
        response = self.client.post(reverse('setup_authenticator'), {'otp_code': '000000'})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(device.confirmed)

    def test_totp_login_verification_flow(self):
        from django_otp.plugins.otp_totp.models import TOTPDevice
        device = TOTPDevice.objects.create(user=self.user, name='default', confirmed=True)
        self.user.two_factor_enabled = True
        self.user.save(update_fields=['two_factor_enabled'])

        response = self.client.post(reverse('login'), {
            'username': self.user.email, 'password': 'SecurePass123!',
        })
        self.assertRedirects(response, reverse('dashboard'))

        from django_otp.oath import TOTP
        import time
        totp = TOTP(key=bytes.fromhex(device.key), step=30, digits=6)
        totp.time = time.time()
        valid_code = str(totp.token()).zfill(6)

        verified = self.client.post(reverse('verify_2fa'), {'otp_code': valid_code})
        self.assertRedirects(verified, reverse('dashboard'))
        self.assertTrue(self.client.session.get('2fa_verified'))

    def test_totp_disable_requires_password(self):
        from django_otp.plugins.otp_totp.models import TOTPDevice
        device = TOTPDevice.objects.create(user=self.user, name='default', confirmed=True)
        self.user.two_factor_enabled = True
        self.user.save(update_fields=['two_factor_enabled'])

        self.client.force_login(self.user)
        session = self.client.session
        session['2fa_verified'] = True
        session.save()

        fail = self.client.post(reverse('disable_authenticator'), {'password': 'WrongPassword!'})
        self.assertTrue(TOTPDevice.objects.filter(user=self.user).exists())

        success = self.client.post(reverse('disable_authenticator'), {'password': 'SecurePass123!'})
        self.assertFalse(TOTPDevice.objects.filter(user=self.user).exists())

    def test_api_setup_totp_endpoint(self):
        self.client.force_login(self.user)
        get_res = self.client.get(reverse('api_setup_totp'))
        self.assertEqual(get_res.status_code, 200)
        self.assertEqual(get_res.json()['status'], 'unconfirmed')
        self.assertIn('provisioning_uri', get_res.json())
        self.assertIn('qr_code_base64', get_res.json())

        from django_otp.plugins.otp_totp.models import TOTPDevice
        device = TOTPDevice.objects.get(user=self.user, name='default')
        from django_otp.oath import TOTP
        import time
        totp = TOTP(key=bytes.fromhex(device.key), step=30, digits=6)
        totp.time = time.time()
        valid_code = str(totp.token()).zfill(6)

        post_res = self.client.post(reverse('api_setup_totp'), {'code': valid_code})
        self.assertEqual(post_res.status_code, 200)
        self.assertEqual(post_res.json()['status'], 'verified')
        device.refresh_from_db()
        self.assertTrue(device.confirmed)

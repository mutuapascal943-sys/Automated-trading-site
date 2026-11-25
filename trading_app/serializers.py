from decimal import Decimal
from rest_framework import serializers
from .models import (
    User, Trade, TradingSignal, Subscription, RiskConfig,
)


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'email', 'first_name', 'last_name', 'phone', 'date_joined']
        read_only_fields = ['id', 'date_joined']


class TradeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Trade
        fields = '__all__'
        read_only_fields = ['user', 'created_at', 'executed_at', 'closed_at']


class TradeCreateSerializer(serializers.ModelSerializer):
    class Meta:
        model = Trade
        fields = ['symbol', 'action', 'volume', 'entry_price', 'stop_loss',
                  'take_profit', 'order_type']
        extra_kwargs = {
            'volume': {'required': True, 'min_value': Decimal('0.01')},
        }


class TradingSignalSerializer(serializers.ModelSerializer):
    take_profit_2 = serializers.SerializerMethodField()
    risk_reward_ratio = serializers.SerializerMethodField()

    class Meta:
        model = TradingSignal
        fields = '__all__'
        read_only_fields = ['user', 'created_at']

    def get_take_profit_2(self, obj):
        if obj.strategy_evidence and isinstance(obj.strategy_evidence, list):
            for ev in obj.strategy_evidence:
                if isinstance(ev, dict) and 'take_profit_2' in ev:
                    return ev['take_profit_2']
        return None

    def get_risk_reward_ratio(self, obj):
        if obj.strategy_evidence and isinstance(obj.strategy_evidence, list):
            for ev in obj.strategy_evidence:
                if isinstance(ev, dict) and 'risk_reward_ratio' in ev:
                    return ev['risk_reward_ratio']
        return '2.0'


class SubscriptionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Subscription
        fields = '__all__'
        read_only_fields = ['user', 'started_at']


class MarketDataSerializer(serializers.Serializer):
    symbol = serializers.CharField(max_length=20)
    price = serializers.DecimalField(max_digits=20, decimal_places=5)
    change = serializers.DecimalField(max_digits=10, decimal_places=2)
    high = serializers.DecimalField(max_digits=20, decimal_places=5, required=False)
    low = serializers.DecimalField(max_digits=20, decimal_places=5, required=False)
    volume = serializers.IntegerField(required=False)


class RiskConfigSerializer(serializers.ModelSerializer):
    class Meta:
        model = RiskConfig
        exclude = ['user', 'updated_at']


class BrokerConfigSerializer(serializers.Serializer):
    pass


class OTPVerifySerializer(serializers.Serializer):
    code = serializers.CharField(max_length=6, min_length=6)
    purpose = serializers.ChoiceField(choices=['2fa', 'password_reset', 'email_verify'])

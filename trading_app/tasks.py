import threading
import time
from math import ceil
from celery import shared_task
from django.utils import timezone
from django.conf import settings
from decouple import config
from decimal import Decimal
from .services.email_service import send_otp_email
from .services.otp_service import invalidate_otp, issue_otp
from .services.cache_service import CacheService
from .services.adapter_resolver import get_adapter_for_broker, build_credentials
from .models import EmailOTP, Trade, User, TradingSignal, PredictionRecord, RiskConfig, Notification
from .serializers import TradeCreateSerializer, TradingSignalSerializer
from .trading_bot.risk_engine import RiskEngine, PositionSizing
from .trading_bot.interface import OrderRequest
from .trading_bot.logging_utils import ConsoleAuditLogger
import logging
from types import SimpleNamespace

logger = logging.getLogger(__name__)
audit = ConsoleAuditLogger()

CANDLE_GRANULARITY = 300  # 5-minute candles for faster signal generation


@shared_task(
    bind=True,
    max_retries=3,
    default_retry_delay=60,
    acks_late=True,
)
def send_otp_email_task(self, user_id: int, purpose: str = '2fa') -> bool:
    try:
        user = User.objects.get(id=user_id)
        otp, otp_code = issue_otp(user, purpose)
        sent = send_otp_email(user, otp_code, purpose=purpose)
        if not sent:
            invalidate_otp(otp)
        return sent
    except User.DoesNotExist:
        logger.error(f'User {user_id} not found for OTP email')
        return False
    except Exception as e:
        logger.error(f'Failed to send OTP email to user {user_id}: {e}')
        try:
            self.retry(exc=e)
        except self.MaxRetriesExceededError:
            logger.error(f'Max retries exceeded for OTP email to user {user_id}')
        return False


@shared_task
def cleanup_expired_otps():
    deleted, _ = EmailOTP.objects.filter(
        expires_at__lte=timezone.now(),
        is_used=False,
    ).delete()
    logger.info(f'Cleaned up {deleted} expired OTPs')
    return deleted


@shared_task
def sync_live_trades():
    logger.info('Live trade synchronization is disabled in analysis-only mode')
    return 0


@shared_task
def check_paper_positions():
    logger.info('Paper position management is disabled in analysis-only mode')
    return 0


def _update_user_balance(user, pnl):
    from django.db.models import F
    User.objects.filter(pk=user.pk).update(balance=F('balance') + pnl)
    user.refresh_from_db()


@shared_task
def reset_daily_trade_counts():
    User.objects.update(daily_trades_count=0, last_trade_date=timezone.now().date())
    logger.info('Daily trade counts reset')


@shared_task(
    soft_time_limit=120,
    time_limit=180,
)
def run_bot_cycle():
    # Signal/prediction generation runs for every user with trading enabled.
    # auto_execute only controls whether trades are opened — not whether the
    # bot produces signals, so the Analytics/History panels stay populated
    # even for users who prefer to review before executing.
    users = User.objects.filter(
        risk_config__trading_enabled=True,
    ).select_related('risk_config')[:50]

    for user in users:
        try:
            _run_single_user_bot(user)
        except Exception as e:
            logger.error(f'Bot cycle failed for user {user.id}: {e}')


@shared_task
def check_expired_wait_cycles():
    from .models import AnalysisWaitCycle
    from .api_views import _run_analysis_pipeline
    from .services.subscription_access import bot_access_status

    due_cycles = AnalysisWaitCycle.objects.filter(
        wait_expires_at__lte=timezone.now(),
    ).select_related('user')[:50]
    for cycle in due_cycles:
        user = cycle.user
        bot_status = CacheService.get(f'bot_status_{user.id}', {'status': 'idle'})
        if (
            bot_status.get('status') != 'running'
            or user.selected_market != cycle.symbol
            or not bot_access_status(user)['has_access']
        ):
            cycle.delete()
            continue
        request = SimpleNamespace(
            user=user,
            data={'prompt': cycle.symbol, 'granularity': cycle.granularity},
            query_params={},
            META={},
        )
        try:
            _run_analysis_pipeline(request, verification_mode=False)
        except Exception:
            logger.exception('WAIT expiry reanalysis failed for user %s', user.pk)


def _record_prediction(user, symbol, granularity, candle_time, ml_signal, entry_price=None):
    """Create a new live prediction only when no prediction is currently open
    for this symbol. The active prediction is held until it resolves as
    correct or missed instead of being replaced on every bot cycle, so the
    History/Analytics panels show one prediction per candle outcome."""
    if PredictionRecord.objects.filter(
        user=user, symbol=symbol, granularity=granularity, resolved=False,
    ).exists():
        return None
    return PredictionRecord.objects.create(
        user=user,
        symbol=symbol,
        granularity=granularity,
        horizon=ml_signal.horizon,
        bias=ml_signal.bias,
        confidence=ml_signal.confidence,
        probability=ml_signal.probability,
        features=ml_signal.features or {},
        candle_time=candle_time,
        entry_price=Decimal(str(entry_price)) if entry_price is not None else None,
    )


def _run_single_user_bot(user):
    from .services.subscription_access import bot_access_status

    if not bot_access_status(user)['has_access']:
        logger.info('Bot scan skipped for user %s: subscription/trial inactive', user.id)
        return
    bot_status = CacheService.get(f'bot_status_{user.id}', {'status': 'idle'})
    if bot_status.get('status') != 'running':
        return

    risk = RiskConfig.get_for_user(user)
    # The bot only trades the market the user has selected in the bot panel.
    selected = (user.selected_market or '').strip() or 'EUR/USD'
    symbols = [selected]

    open_trades = Trade.objects.filter(user=user, status='OPEN')
    open_count = open_trades.count()
    if open_count >= risk.max_open_positions:
        logger.info(f'User {user.id} hit max open positions ({risk.max_open_positions})')
        return

    today = timezone.now().date()
    if user.last_trade_date != today:
        user.daily_trades_count = 0
        user.last_trade_date = today

    if user.daily_trades_count >= risk.max_daily_trades:
        return

    daily_pnl = _get_daily_pnl(user)

    from trading_app.trading_bot.technical_analyzer import analyze_technical

    for symbol in symbols:
        existing_open = Trade.objects.filter(user=user, symbol=symbol, status='OPEN').count()
        if existing_open > 0:
            continue

        if user.daily_trades_count >= risk.max_daily_trades:
            break

        if open_count >= risk.max_open_positions:
            break

        candles = None
        if candles is None:
            try:
                from trading_app.ml.symbols import deriv_symbol_for
                from trading_app.management.commands.train_all_models import MARKET_SYMBOLS

                adapter = get_adapter_for_broker(user.broker or '')
                adapter.connect(build_credentials(user))
                try:
                    candle_symbol = deriv_symbol_for(MARKET_SYMBOLS.get(symbol, symbol))
                    candles = adapter.get_candles(candle_symbol, CANDLE_GRANULARITY, 50)
                finally:
                    adapter.disconnect()
            except Exception as e:
                logger.warning(f'Failed to fetch candles for {symbol}: {e}')
                from trading_app.services.system_events import record_system_event
                record_system_event('FEED_FAILED', symbol)

            if not candles:
                logger.warning('Live market data unavailable for %s; skipping bot analysis', symbol)
                from trading_app.services.system_events import record_system_event
                record_system_event('FEED_FAILED', symbol)
                continue

            recent_trades = list(
                Trade.objects.filter(user=user, symbol=symbol, status='CLOSED')
                .order_by('-closed_at')[:10]
                .values('action', 'pnl', 'symbol')
            )

            candle_dicts = []
            for c in candles:
                candle_dicts.append({
                    'open': float(c.open), 'high': float(c.high),
                    'low': float(c.low), 'close': float(c.close),
                    'volume': float(c.volume),
                    'time': int(c.timestamp.timestamp()),
                })

            analysis = analyze_technical(symbol, candle_dicts, trade_history=recent_trades)

            from trading_app.ml.inference import predict_signal
            ml_signal = predict_signal(candle_dicts, symbol=symbol, granularity=CANDLE_GRANULARITY)

            if ml_signal is not None and ml_signal.bias in ('bullish', 'bearish'):
                pred_candle_time = candle_dicts[-1].get('time', int(time.time()))
                new_pred = _record_prediction(
                    user, symbol, CANDLE_GRANULARITY, pred_candle_time,
                    ml_signal,
                    entry_price=candle_dicts[-1].get('close'),
                )

            # Signals are generated only by the live API pipeline's centralized
            # strategy confluence engine. Background work records ML outcomes.

    cached = CacheService.get_market_data(symbol)
    if cached and cached.get('price'):
        return Decimal(cached['price'])

    return None


def _close_trade(trade, exit_price, reason, pnl):
    """Close a trade, update balance, and notify user."""
    user = trade.user
    trade.status = 'CLOSED'
    trade.exit_price = exit_price
    trade.pnl = pnl
    trade.closed_at = timezone.now()
    trade.save()

    _update_user_balance(user, pnl)

    emoji = '+' if pnl >= 0 else ''
    Notification.create_notification(
        user=user,
        title=f'{reason} — {trade.symbol}',
        message=f'{trade.action} {trade.symbol} closed at {exit_price}, PnL: {emoji}{pnl}',
        notification_type='trade',
    )
    audit.log_order('position_closed', str(trade.id), {
        'symbol': trade.symbol, 'exit_price': str(exit_price),
        'pnl': str(pnl), 'reason': reason,
    })


def _apply_trailing_stop(trade, current_price, trailing_pct):
    """
    Move stop loss in the profitable direction when price has moved
    beyond entry by at least 1x the initial SL distance.
    """
    if trade.stop_loss is None or trade.entry_price is None:
        return

    side = trade.action.lower()
    trail_frac = Decimal(str(trailing_pct)) / Decimal('100')

    if side == 'buy':
        initial_sl_dist = trade.entry_price - trade.stop_loss
        if initial_sl_dist <= 0:
            return
        new_sl = current_price - (current_price * trail_frac)
        if new_sl > trade.stop_loss and current_price > trade.entry_price + initial_sl_dist:
            trade.stop_loss = new_sl.quantize(Decimal('0.00001'))
            logger.info(f'Trailing stop moved to {trade.stop_loss} for trade {trade.id}')
    else:
        initial_sl_dist = trade.stop_loss - trade.entry_price
        if initial_sl_dist <= 0:
            return
        new_sl = current_price + (current_price * trail_frac)
        if new_sl < trade.stop_loss and current_price < trade.entry_price - initial_sl_dist:
            trade.stop_loss = new_sl.quantize(Decimal('0.00001'))
            logger.info(f'Trailing stop moved to {trade.stop_loss} for trade {trade.id}')


# ---------------------------------------------------------------------------
# Prediction Feedback Loop — resolve ML predictions against realized price
# ---------------------------------------------------------------------------

@shared_task(
    soft_time_limit=240,
    time_limit=300,
)
def resolve_pending_predictions():
    """Check pending PredictionRecords whose horizon window has passed and
    mark them correct/incorrect against realized price. Only predictions made
    with real (non-paper) market data become training feedback."""
    pending = list(
        PredictionRecord.objects
        .filter(resolved=False)
        .select_related('user')
        .order_by('predicted_at')[:200]
    )
    resolved_count = 0
    for pred in pending:
        try:
            if _resolve_prediction(pred):
                resolved_count += 1
        except Exception as e:
            logger.error(f'Failed to resolve prediction {pred.id}: {e}')
    logger.info(f'Resolved {resolved_count}/{len(pending)} pending predictions')
    return resolved_count


@shared_task(soft_time_limit=120, time_limit=180)
def resolve_pending_signal_outcomes():
    """Resolve strategy signals only when later market candles hit TP or SL."""
    pending = TradingSignal.objects.filter(
        outcome='PENDING', signal_type__in=('BUY', 'SELL'),
        entry_price__isnull=False, stop_loss__isnull=False, take_profit__isnull=False,
    ).select_related('user').order_by('created_at')[:200]
    resolved_count = 0

    for signal in pending:
        try:
            candles = []
            elapsed_seconds = max(0, (timezone.now() - signal.created_at).total_seconds())
            candle_count = min(
                5000,
                max(200, ceil(elapsed_seconds / CANDLE_GRANULARITY) + 2),
            )
            adapter = get_adapter_for_broker('')
            adapter.connect(build_credentials(signal.user))
            try:
                connection_deadline = time.monotonic() + 5
                while not adapter._connected:
                    if time.monotonic() >= connection_deadline:
                        raise TimeoutError('Deriv WebSocket connection timed out')
                    time.sleep(0.05)
                candles = adapter.get_candles(
                    _deriv_symbol_for_label(signal.symbol), CANDLE_GRANULARITY, candle_count,
                )
            finally:
                adapter.disconnect()
            if not candles:
                logger.warning('Live market data unavailable for signal %s; marking as timed out', signal.id)
                if elapsed_seconds > 14400: # 4 hours offline/timeout
                    signal.outcome = 'TIMED_OUT'
                    signal.outcome_resolved_at = timezone.now()
                    signal.save(update_fields=['outcome', 'outcome_resolved_at'])
                    resolved_count += 1
                continue
            signal_created_ts = signal.created_at.timestamp() if hasattr(signal.created_at, 'timestamp') else float(signal.created_at)
            min_candle_ts = min((c.timestamp.timestamp() if hasattr(c.timestamp, 'timestamp') else float(c.timestamp)) for c in candles) if candles else 0.0
            if min_candle_ts > signal_created_ts:
                logger.warning(
                    'Deriv history does not reach signal %s creation time; leaving outcome pending',
                    signal.id,
                )
                continue

            valid_candles = []
            for c in candles:
                c_ts = c.timestamp.timestamp() if hasattr(c.timestamp, 'timestamp') else float(c.timestamp)
                if c_ts > signal_created_ts:
                    valid_candles.append((c_ts, c))

            if not valid_candles:
                continue

            for c_ts, candle in sorted(valid_candles, key=lambda x: x[0]):
                if signal.signal_type == 'BUY':
                    hit_target = float(candle.high) >= float(signal.take_profit)
                    hit_stop = float(candle.low) <= float(signal.stop_loss)
                elif signal.signal_type == 'SELL':
                    hit_target = float(candle.low) <= float(signal.take_profit)
                    hit_stop = float(candle.high) >= float(signal.stop_loss)
                else:
                    hit_stop = candle.low <= signal.stop_loss <= candle.high
                    hit_target = candle.low <= signal.take_profit <= candle.high

                if not hit_stop and not hit_target:
                    continue
                if hit_stop and hit_target:
                    # Ambiguous candle touching both TP and SL: conservative rule states Stop Loss wins
                    signal.outcome = 'LOSS'
                    signal.outcome_price = signal.stop_loss
                else:
                    signal.outcome = 'LOSS' if hit_stop else 'WIN'
                    signal.outcome_price = signal.stop_loss if hit_stop else signal.take_profit

                signal.outcome_resolved_at = candle.timestamp
                signal.save(update_fields=['outcome', 'outcome_price', 'outcome_resolved_at'])
                resolved_count += 1
                break
        except Exception as exc:
            logger.warning('Could not resolve signal %s outcome: %s', signal.id, exc)

    logger.info('Resolved %d strategy signal outcomes', resolved_count)
    return resolved_count


def _resolve_prediction(pred) -> bool:
    """Resolve one prediction. Returns True if it reached a final state."""
    if pred.resolved:
        return True

    # A prediction can only be judged once the `horizon`th candle after the
    # entry candle has closed. Resolve as soon as that window has passed so
    # the History/Analytics panels update in real time instead of lingering
    # in "Pending" for twice the horizon.
    horizon_secs = pred.horizon * pred.granularity
    now_ts = time.time()
    elapsed = now_ts - pred.predicted_at.timestamp()
    if pred.candle_time and pred.candle_time > 0:
        entry_close = pred.candle_time + pred.granularity
        outcome_close = entry_close + horizon_secs
    else:
        outcome_close = pred.predicted_at.timestamp() + horizon_secs
    if now_ts < outcome_close:
        return False

    user = pred.user
    if user is None or user.paper_mode:
        # Prediction labels always use real Deriv candles, regardless of account mode.
        candles = _fetch_real_outcome_candles(pred)
        if candles and _apply_prediction_outcome(pred, sorted(candles, key=lambda c: c.timestamp)):
            return True
        # The market may still be filling in bars after the entry candle.
        # Wait for a later cycle instead of discarding the outcome; only give
        # up after a long grace period so records never dangle.
        if elapsed > 3 * 86400:
            pred.resolved = True
            pred.resolved_at = timezone.now()
            pred.save(update_fields=['resolved', 'resolved_at'])
            return True
        return False

    candles = _fetch_prediction_candles(pred, user)
    if not candles:
        if elapsed > 3 * 86400:
            pred.resolved = True
            pred.resolved_at = timezone.now()
            pred.save(update_fields=['resolved', 'resolved_at'])
            return True
        return False

    ordered = sorted(candles, key=lambda c: c.timestamp)
    if not _apply_prediction_outcome(pred, ordered):
        pred.resolved = True
        pred.resolved_at = timezone.now()
        pred.save(update_fields=['resolved', 'resolved_at'])
    return True


def _apply_prediction_outcome(pred, ordered) -> bool:
    """Compare the entry candle close with the price `horizon` bars later and
    store the realized target. The label mirrors the training definition in
    labels.py: 1 when price touches a +threshold move up anywhere in the
    horizon window, 0 otherwise, using the symbol's per-symbol threshold.
    Returns True when an outcome was computed."""
    from trading_app.ml.inference import _normalize_symbol
    from trading_app.ml.labels import label_threshold_pct

    start_idx = next(
        (i for i, c in enumerate(ordered) if c.timestamp.timestamp() >= pred.candle_time),
        None,
    )
    if start_idx is None or start_idx + pred.horizon >= len(ordered):
        return False

    entry = float(ordered[start_idx].close)
    exit_price = float(ordered[start_idx + pred.horizon].close)

    symbol = _normalize_symbol(pred.symbol)
    threshold_pct = label_threshold_pct(symbol)
    window = [float(c.close) for c in ordered[start_idx + 1: start_idx + 1 + pred.horizon]]
    max_up_pct = (max(window) - entry) / max(entry, 1e-8) * 100
    realized = 1 if max_up_pct >= threshold_pct else 0

    pred.entry_price = ordered[start_idx].close
    pred.exit_price = ordered[start_idx + pred.horizon].close
    pred.realized_target = realized
    pred.prediction_correct = (
        (pred.bias == 'bullish' and realized == 1)
        or (pred.bias == 'bearish' and realized == 0)
    )
    pred.resolved = True
    pred.resolved_at = timezone.now()
    pred.save(update_fields=[
        'entry_price', 'exit_price', 'realized_target', 'prediction_correct',
        'resolved', 'resolved_at',
    ])
    return True


def _deriv_symbol_for_label(label: str) -> str:
    """Map a frontend market label ('EUR/USD') to its Deriv API symbol
    ('frxEURUSD'). Falls back to the label unchanged for unknown symbols."""
    from trading_app.management.commands.train_all_models import MARKET_SYMBOLS
    from trading_app.ml.symbols import deriv_symbol_for
    prefix = MARKET_SYMBOLS.get(label)
    if prefix:
        return deriv_symbol_for(prefix)
    return deriv_symbol_for(label)


def _fetch_real_outcome_candles(pred):
    """Fetch REAL market candles for the outcome window.

    Uses Deriv's public candle history (works without an API token) via the
    same async fetcher the training pipeline uses, mapped to the correct
    Deriv symbol for the prediction's market label. This makes paper-mode
    predictions resolve against actual price moves instead of the simulated
    market. Returns [] if Deriv is unreachable — the caller falls back to the
    simulated market."""
    import asyncio
    from decimal import Decimal
    from datetime import datetime, timezone

    from trading_app.ml.data_collector import _fetch_all
    from trading_app.trading_bot.interface import Candle
    from trading_app.trading_bot.deriv_adapter import GRANULARITY_MAP

    symbol = _deriv_symbol_for_label(pred.symbol)
    gran = pred.granularity
    if gran not in GRANULARITY_MAP:
        return []

    count = min(
        5000,
        max(100, int((time.time() - pred.candle_time) / gran) + pred.horizon + 10),
    )
    try:
        loop = asyncio.new_event_loop()
        try:
            rows = loop.run_until_complete(
                _fetch_all(symbol, gran, count, int(time.time()), config("DERIV_APP_ID", default=""))
            )
        finally:
            loop.close()
        candles = [
            Candle(
                symbol=pred.symbol,
                open=Decimal(str(r["open"])),
                high=Decimal(str(r["high"])),
                low=Decimal(str(r["low"])),
                close=Decimal(str(r["close"])),
                volume=Decimal(str(r["volume"])),
                timestamp=datetime.fromtimestamp(r["time"], tz=timezone.utc),
                granularity=gran,
            )
            for r in rows
        ]
        return candles
    except Exception as e:
        logger.warning(f'Failed to fetch real prediction history for {pred.id}: {e}')
        return []


def _fetch_prediction_candles(pred, user):
    """Fetch candle history from the user's broker for outcome evaluation."""
    count = min(
        5000,
        max(100, int((time.time() - pred.candle_time) / pred.granularity) + pred.horizon + 10),
    )
    try:
        adapter = get_adapter_for_broker(user.broker or '')
        creds = build_credentials(user)
        adapter.connect(creds)
        symbol = pred.symbol
        if type(adapter).__name__ == 'DerivAdapter':
            symbol = _deriv_symbol_for_label(pred.symbol)
        candles = adapter.get_candles(symbol, pred.granularity, count)
        adapter.disconnect()
        return candles or []
    except Exception as e:
        logger.warning(f'Failed to fetch prediction history for {pred.id}: {e}')
        return []


# ---------------------------------------------------------------------------
# Automatic feedback retraining — scheduled, background, non-blocking.
# ---------------------------------------------------------------------------

_retrain_lock = threading.Lock()
_retrain_in_progress = False
# Minimum NEW resolved outcomes per symbol before a retrain is worth running.
RETRAIN_MIN_NEW = config('RETRAIN_MIN_NEW', default=25, cast=int)


@shared_task
def retrain_models_with_feedback():
    """Check for enough new resolved predictions and, if so, retrain the
    affected symbols in a background thread so the bot cycle is never blocked."""
    global _retrain_in_progress
    with _retrain_lock:
        if _retrain_in_progress:
            return
        _retrain_in_progress = True
    threading.Thread(target=_feedback_retrain_worker, daemon=True).start()


def _feedback_retrain_worker():
    global _retrain_in_progress
    try:
        _run_feedback_retrain()
    except Exception as e:
        logger.error("Feedback retrain failed: %s", e, exc_info=True)
    finally:
        with _retrain_lock:
            _retrain_in_progress = False


def _run_feedback_retrain():
    import json
    from django.db.models import Max
    from trading_app.management.commands.train_all_models import MARKET_SYMBOLS, _model_exists
    from trading_app.ml import inference as ml_inference
    from trading_app.ml.feedback import load_feedback_rows
    from trading_app.ml.features import FEATURE_COLUMNS
    from trading_app.ml.pipeline import run_pipeline
    from trading_app.ml.symbols import deriv_symbol_for

    marker_path = ml_inference.OUTPUT_DIR / 'feedback_marker.json'
    marker = {}
    if marker_path.exists():
        try:
            marker = json.loads(marker_path.read_text())
        except Exception:
            marker = {}

    changed = False
    for label, symbol in MARKET_SYMBOLS.items():
        last_id = int(marker.get(symbol, 0))
        new_count = PredictionRecord.objects.filter(
            resolved=True,
            realized_target__isnull=False,
            symbol=label,
            granularity=CANDLE_GRANULARITY,
            id__gt=last_id,
        ).count()
        if new_count < RETRAIN_MIN_NEW:
            continue
        if not _model_exists(symbol, str(ml_inference.OUTPUT_DIR)):
            continue

        feedback_rows = load_feedback_rows(symbol, FEATURE_COLUMNS, granularity=CANDLE_GRANULARITY)
        if not feedback_rows:
            continue

        logger.info('Feedback retrain triggered for %s (%d new outcomes)', symbol, new_count)
        try:
            run_pipeline(
                symbol=symbol,
                data_symbol=deriv_symbol_for(symbol),
                granularity=CANDLE_GRANULARITY,
                years=2.0,
                horizon=4,
                threshold_pct=None,
                n_windows=5,
                output_dir=str(ml_inference.OUTPUT_DIR),
                feedback_rows=feedback_rows,
            )
            max_id = PredictionRecord.objects.filter(
                resolved=True, realized_target__isnull=False, symbol=label,
                granularity=CANDLE_GRANULARITY,
            ).aggregate(m=Max('id'))['m']
            if max_id:
                marker[symbol] = max_id
            changed = True
            ml_inference._model_cache = None
            ml_inference._model_cache_key = None
            logger.info('Feedback retrain completed for %s', symbol)
        except Exception as e:
            logger.error('Feedback retrain failed for %s: %s', symbol, e)

    if changed:
        try:
            marker_path.write_text(json.dumps(marker, indent=2))
        except Exception as e:
            logger.error('Failed to write feedback marker: %s', e)

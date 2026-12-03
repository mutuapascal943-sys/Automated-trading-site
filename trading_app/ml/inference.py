from __future__ import annotations

import glob
import json
import logging
import os
import pickle
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

OUTPUT_DIR = Path(__file__).resolve().parent.parent.parent / "ml_output"


@dataclass
class MLSignal:
    bias: str  # bullish | bearish | neutral
    confidence: float  # 0.0 - 1.0
    probability: float
    feature_importance: dict[str, float] | None = None
    features: dict[str, float] | None = None
    horizon: int = 4
    model_info: str = ""


# Maps normalized frontend market names to their canonical training symbol so
# model files trained as R_75 / BOOM1000 / CRASH1000 etc. are found when the
# bot asks for "Volatility 75 Index" / "Boom 1000 Index".
SYMBOL_ALIASES: dict[str, str] = {
    "VOLATILITY50INDEX": "R50",
    "VOLATILITY75INDEX": "R75",
    "VOLATILITY100INDEX": "R100",
    "VOLATILITY150INDEX": "R150",
    "VOLATILITY200INDEX": "R200",
    "VOLATILITY250INDEX": "R250",
    "BOOM300INDEX": "BOOM300",
    "CRASH300INDEX": "CRASH300",
    "BOOM500INDEX": "BOOM500",
    "CRASH500INDEX": "CRASH500",
    "BOOM1000INDEX": "BOOM1000",
    "CRASH1000INDEX": "CRASH1000",
    "STEPINDEX": "STP",
    "STEPINDEX100": "STP100N",
}


def _normalize_symbol(symbol: str) -> str:
    norm = re.sub(r"[^A-Z0-9]", "", symbol.upper())
    return SYMBOL_ALIASES.get(norm, norm)


def _model_prefix(filename: str) -> str:
    return filename.split("_")[0]


_MODEL_CACHE: dict[str, tuple[Any, list[str], dict]] = {}


def load_latest_model(
    output_dir: str | None = None,
    symbol: str | None = None,
    granularity: int | None = None,
) -> tuple[Any, list[str], dict] | None:
    cache_key = f"{output_dir}_{symbol}_{granularity}"
    if cache_key in _MODEL_CACHE:
        return _MODEL_CACHE[cache_key]

    out = Path(output_dir) if output_dir else OUTPUT_DIR
    if not out.exists():
        logger.warning("ML output directory %s does not exist", out)
        return None

    model_files = sorted(out.glob("*_model.pkl"))
    matching_files = []
    norm_symbol = _normalize_symbol(symbol) if symbol else None
    for model_file in model_files:
        metadata_path = out / model_file.name.replace("_model.pkl", "_metadata.json")
        try:
            with open(metadata_path) as f:
                file_metadata = json.load(f)
        except (OSError, ValueError):
            file_metadata = {}
        metadata_symbol = file_metadata.get("symbol")
        metadata_granularity = file_metadata.get("granularity")
        if norm_symbol and _normalize_symbol(metadata_symbol or "") != norm_symbol:
            continue
        if granularity is not None and metadata_granularity != granularity:
            continue
        matching_files.append((model_file, file_metadata))

    if not matching_files:
        logger.warning(
            "No trained model found for symbol %s at granularity %s in %s",
            symbol, granularity, out,
        )
        return None

    latest_model, metadata = matching_files[-1]

    try:
        import hashlib
        with open(latest_model, "rb") as f:
            file_bytes = f.read()
        file_hash = hashlib.sha256(file_bytes).hexdigest()
        expected_hash = metadata.get("sha256")
        if expected_hash and file_hash != expected_hash:
            logger.error("Model integrity verification FAILED for %s (hash mismatch)", latest_model.name)
            return None

        with open(latest_model, "rb") as f:
            model = pickle.load(f)
        feature_columns = metadata.get("feature_columns", [])
        logger.info("Loaded model %s with %d features", latest_model.name, len(feature_columns))
        res = (model, feature_columns, metadata)
        _MODEL_CACHE[cache_key] = res
        return res
    except Exception as e:
        logger.error("Failed to load or verify model %s: %s", latest_model, e)
        return None


_model_cache: tuple[Any, list[str], dict] | None = None
_model_cache_key: str | None = None


def _get_model(
    output_dir: str | None = None,
    symbol: str | None = None,
    granularity: int | None = None,
):
    global _model_cache, _model_cache_key
    out = str(Path(output_dir) if output_dir else OUTPUT_DIR)
    key = f"{out}|{symbol or ''}|{granularity or ''}"
    if _model_cache is not None and _model_cache_key == key:
        return _model_cache
    result = load_latest_model(output_dir, symbol, granularity)
    _model_cache = result
    _model_cache_key = key
    return result


def predict_signal(
    candles: list[dict],
    output_dir: str | None = None,
    granularity: int = 900,
    symbol: str | None = None,
    featured_candles: list[dict] | None = None,
    model_data: tuple[Any, list[str], dict] | None = None,
) -> MLSignal | None:
    if model_data is None:
        model_data = _get_model(output_dir, symbol, granularity)
    if model_data is None:
        return None

    model, feature_columns, metadata = model_data
    if len(candles) < 50:
        return MLSignal(
            bias="neutral", confidence=0.0, probability=0.5,
            model_info="Insufficient data (< 50 candles)",
        )

    from .features import compute_features

    featured = featured_candles if featured_candles is not None else compute_features(candles)
    if not featured:
        return None

    last = featured[-1]
    missing = [col for col in feature_columns if col not in last]
    if missing:
        logger.warning("Missing feature columns: %s", missing)
        return MLSignal(
            bias="neutral", confidence=0.0, probability=0.5,
            model_info=f"Missing features: {missing}",
        )

    X = [[last[col] for col in feature_columns]]
    try:
        proba = model.predict_proba(X)[0]
        pred = model.predict(X)[0]

        probability = float(proba[1]) if model.classes_[1] == 1 else float(proba[0])
        confidence = abs(probability - 0.5) * 2

        if pred == 1 and probability > 0.55:
            bias = "bullish"
        elif pred == 0 and probability < 0.45:
            bias = "bearish"
        else:
            bias = "neutral"

        importances = {}
        if hasattr(model, "feature_importances_"):
            top_idx = model.feature_importances_.argsort()[-5:][::-1]
            for idx in top_idx:
                importances[feature_columns[idx]] = round(float(model.feature_importances_[idx]), 4)

        horizon = metadata.get("dataset_info", {}).get("horizon", 4)
        gran_label = metadata.get("granularity", granularity)

        return MLSignal(
            bias=bias,
            confidence=round(confidence, 3),
            probability=round(probability, 4),
            feature_importance=importances,
            features={col: float(last[col]) for col in feature_columns},
            horizon=horizon,
            model_info=f"RF horizon={horizon} gran={gran_label}s",
        )
    except Exception as e:
        logger.error("ML prediction failed: %s", e)
        return None

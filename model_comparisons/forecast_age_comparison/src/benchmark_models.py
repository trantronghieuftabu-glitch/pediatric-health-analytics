"""One equivalent dense one-hot input for all algorithms; no package installation."""
import importlib
import time

import numpy as np
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

from .features import CATEGORICAL, NUMERIC, FEATURES

MODEL_CLASSES = {
    "random_forest": RandomForestRegressor,
    "extra_trees": ExtraTreesRegressor,
    "hist_gradient_boosting": HistGradientBoostingRegressor,
}
OPTIONAL = {"lightgbm": ("lightgbm", "LGBMRegressor"),
            "xgboost": ("xgboost", "XGBRegressor"), "catboost": ("catboost", "CatBoostRegressor")}


def availability(names):
    result = {}
    for name in names:
        try:
            if name in OPTIONAL:
                module, class_name = OPTIONAL[name]
                imported = importlib.import_module(module)
                getattr(imported, class_name)
                version = getattr(imported, "__version__", "unknown")
            else:
                version = importlib.import_module("sklearn").__version__
            result[name] = {"status": "AVAILABLE", "version": version}
        except Exception as exc:
            result[name] = {"status": "NOT_AVAILABLE", "reason": f"{type(exc).__name__}: {exc}"}
    return result


def fit_model(name, parameters, training):
    if name in OPTIONAL:
        module, class_name = OPTIONAL[name]
        estimator = getattr(importlib.import_module(module), class_name)(**parameters)
    else:
        estimator = MODEL_CLASSES[name](**parameters)
    preprocess = ColumnTransformer([
        ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False, dtype=np.float32), CATEGORICAL),
        ("num", "passthrough", NUMERIC),
    ], sparse_threshold=0)
    model = Pipeline([("preprocess", preprocess), ("model", estimator)])
    started = time.perf_counter()
    model.fit(training[FEATURES], training.case_count)
    return model, time.perf_counter() - started


def infer(model, features):
    started = time.perf_counter()
    estimator = getattr(model, "named_steps", {}).get("model")
    options = {"thread_count": 2} if type(estimator).__name__ == "CatBoostRegressor" else {}
    result = np.clip(model.predict(features[FEATURES], **options), 0, None)
    elapsed = time.perf_counter() - started
    if not np.isfinite(result).all():
        raise ValueError("Nonfinite model prediction")
    return result, elapsed

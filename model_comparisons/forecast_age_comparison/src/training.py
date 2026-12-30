"""Controlled Random Forest fits with bounded CPU use and experimental artifacts."""
import time
import joblib
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

from .features import CATEGORICAL, NUMERIC, FEATURES


def train_model(frame, settings, destination):
    started = time.perf_counter()
    preprocess = ColumnTransformer([
        ("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL),
        ("num", "passthrough", NUMERIC),
    ])
    encoded = preprocess.fit_transform(frame[FEATURES])
    options = {**settings, "warm_start": True, "n_estimators": 0}
    forest = RandomForestRegressor(**options)
    for count in range(100, settings["n_estimators"] + 100, 100):
        forest.set_params(n_estimators=min(count, settings["n_estimators"]))
        forest.fit(encoded, frame.case_count)
        print(f"{destination.name}: {forest.n_estimators}/{settings['n_estimators']} trees", flush=True)
    elapsed = time.perf_counter() - started
    model = Pipeline([("preprocess", preprocess), ("model", forest)])
    joblib.dump(model, destination, compress=3)
    return model, elapsed

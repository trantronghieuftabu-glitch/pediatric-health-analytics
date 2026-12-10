"""Keep Forecast's CPU work out of the API process; reuse one warm worker."""
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from functools import lru_cache
from multiprocessing import get_context, parent_process
from os import _exit
from threading import Thread


def _watch_api_process():
    parent = parent_process()

    def stop_on_parent_exit():
        parent.join()
        _exit(0)

    # A forced Windows shutdown of the API must not strand a loaded model.
    Thread(target=stop_on_parent_exit, name="forecast-parent-watch", daemon=True).start()


@lru_cache(maxsize=1)
def _executor():
    return ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"), initializer=_watch_api_process)


def compute_forecast(operation, *args):
    worker = _executor()
    try:
        return worker.submit(operation, *args).result()
    except BrokenProcessPool:
        worker.shutdown(wait=False, cancel_futures=True)
        _executor.cache_clear()
        raise

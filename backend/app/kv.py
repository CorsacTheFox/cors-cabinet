"""Tiny in-process TTL store (login deep links, email codes, OAuth state). Single api process by design."""
import time

_d: dict[str, tuple[float, object]] = {}


def put(key: str, value, ttl: int):
    _d[key] = (time.time() + ttl, value)


def get(key: str, pop: bool = False):
    item = _d.get(key)
    if not item:
        return None
    if item[0] < time.time():
        _d.pop(key, None)
        return None
    if pop:
        _d.pop(key, None)
    return item[1]


def gc():
    t = time.time()
    for k in [k for k, (e, _) in _d.items() if e < t]:
        _d.pop(k, None)

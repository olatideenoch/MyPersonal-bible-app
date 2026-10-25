"""Daily verse reminders: subscription storage and the daily send."""
import sys
import types

import pytest

SUB = {
    "endpoint": "https://fcm.googleapis.com/fcm/send/abc",
    "keys": {"p256dh": "BPkey", "auth": "authkey"},
}
SUB2 = {
    "endpoint": "https://updates.push.services.mozilla.com/wpush/v2/xyz",
    "keys": {"p256dh": "BPkey2", "auth": "authkey2"},
}


@pytest.fixture()
def push_env(monkeypatch):
    from app.config import Config
    monkeypatch.setattr(Config, "APP_PUSH_TOKEN", "secret-token")
    monkeypatch.setattr(Config, "VAPID_PUBLIC_KEY", "pub")
    monkeypatch.setattr(Config, "VAPID_PRIVATE_KEY", "priv")
    from app.services import storage
    storage._save_push_subs([])
    return Config


def _fake_pywebpush(monkeypatch, behaviour):
    """Install a fake pywebpush. `behaviour(endpoint)` returns None (ok) or an HTTP status."""
    calls = []

    class WebPushException(Exception):
        def __init__(self, status):
            super().__init__(f"push failed {status}")
            self.response = types.SimpleNamespace(status_code=status)

    def webpush(subscription_info, data, vapid_private_key, vapid_claims, **kwargs):
        # real pywebpush writes the push service's origin into the dict it is given
        calls.append({"endpoint": subscription_info["endpoint"], "had_aud": "aud" in vapid_claims})
        vapid_claims["aud"] = subscription_info["endpoint"].split("/")[2]
        status = behaviour(subscription_info["endpoint"])
        if status:
            raise WebPushException(status)

    module = types.ModuleType("pywebpush")
    module.webpush = webpush
    module.WebPushException = WebPushException
    monkeypatch.setitem(sys.modules, "pywebpush", module)
    return calls


def test_subscribe_validates_and_is_idempotent(client, push_env):
    assert client.post("/api/push/subscribe", json={"subscription": {"endpoint": "http://insecure"}}).status_code == 400
    assert client.post("/api/push/subscribe", json={"subscription": {"endpoint": SUB["endpoint"]}}).status_code == 400
    assert client.post("/api/push/subscribe", json={}).status_code == 400

    for _ in range(3):  # the page re-sends its subscription on every visit
        res = client.post("/api/push/subscribe", json={"subscription": SUB, "enabled": True})
        assert res.status_code == 200 and res.get_json()["total"] == 1

    res = client.post("/api/push/subscribe", json={"subscription": SUB, "enabled": False})
    assert res.get_json()["total"] == 0


def test_send_requires_token(client, push_env):
    assert client.post("/api/push/send").status_code == 403
    assert client.post("/api/push/send?token=wrong").status_code == 403
    assert client.post("/api/push/send", headers={"Authorization": "Bearer wrong"}).status_code == 403


def test_send_uses_fresh_claims_and_prunes_dead(client, push_env, monkeypatch):
    client.post("/api/push/subscribe", json={"subscription": SUB})
    client.post("/api/push/subscribe", json={"subscription": SUB2})
    calls = _fake_pywebpush(monkeypatch, lambda ep: 410 if "mozilla" in ep else None)

    res = client.post("/api/push/send", headers={"Authorization": "Bearer secret-token"})
    body = res.get_json()
    assert res.status_code == 200
    assert (body["sent"], body["removed"], body["failed"]) == (1, 1, 0)
    assert len(calls) == 2
    assert not any(c["had_aud"] for c in calls), "each browser must get its own vapid_claims dict"

    from app.services.storage import _load_push_subs
    assert [s["endpoint"] for s in _load_push_subs()] == [SUB["endpoint"]]


def test_send_reports_failure_reasons(client, push_env, monkeypatch):
    client.post("/api/push/subscribe", json={"subscription": SUB})
    _fake_pywebpush(monkeypatch, lambda ep: 403)
    body = client.post("/api/push/send?token=secret-token").get_json()
    assert body["sent"] == 0 and body["failure_reasons"] == {"403": 1}
    from app.services.storage import _load_push_subs
    assert len(_load_push_subs()) == 1  # a 403 is a config problem, never delete subscribers for it

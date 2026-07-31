"""Persistent store for scheduled posts and social connection settings."""

from __future__ import annotations

import json
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DATA_DIR = Path(
    os.getenv(
        "DATA_DIR",
        "/tmp/single-click-ai-data" if os.getenv("VERCEL") else str(Path(__file__).resolve().parent / "data"),
    )
)
SCHEDULE_FILE = DATA_DIR / "scheduled_posts.json"
SETTINGS_FILE = DATA_DIR / "social_settings.json"

_lock = threading.Lock()


def _ensure_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def _read_json(path: Path, default: Any) -> Any:
    _ensure_dir()
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _write_json(path: Path, payload: Any) -> None:
    _ensure_dir()
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")


def default_settings() -> dict[str, Any]:
    return {
        "posting_mode": "dry_run",  # dry_run | ayrshare | webhook
        "ayrshare_api_key": "",
        "webhook_url": "",
        "connected_platforms": {
            "instagram": False,
            "linkedin": False,
            "twitter": False,
            "tiktok": False,
        },
        "updated_at": None,
    }


def _get_settings_unlocked() -> dict[str, Any]:
    data = _read_json(SETTINGS_FILE, default_settings())
    base = default_settings()
    base.update({k: v for k, v in data.items() if k in base or k == "updated_at"})
    if "connected_platforms" in data:
        base["connected_platforms"] = {
            **default_settings()["connected_platforms"],
            **data.get("connected_platforms", {}),
        }
    return base


def get_settings() -> dict[str, Any]:
    with _lock:
        return _get_settings_unlocked()


def save_settings(patch: dict[str, Any]) -> dict[str, Any]:
    with _lock:
        current = _get_settings_unlocked()
        if "connected_platforms" in patch and isinstance(patch["connected_platforms"], dict):
            current["connected_platforms"] = {
                **current.get("connected_platforms", {}),
                **patch["connected_platforms"],
            }
            patch = {k: v for k, v in patch.items() if k != "connected_platforms"}
        current.update(patch)
        current["updated_at"] = datetime.now(timezone.utc).isoformat()
        _write_json(SETTINGS_FILE, current)
        return current


def list_posts() -> list[dict[str, Any]]:
    with _lock:
        posts = _read_json(SCHEDULE_FILE, [])
        posts.sort(key=lambda p: p.get("scheduled_at") or "")
        return posts


def get_post(post_id: str) -> dict[str, Any] | None:
    for post in list_posts():
        if post.get("id") == post_id:
            return post
    return None


def add_post(payload: dict[str, Any]) -> dict[str, Any]:
    with _lock:
        posts = _read_json(SCHEDULE_FILE, [])
        post = {
            "id": str(uuid.uuid4()),
            "created_at": datetime.now(timezone.utc).isoformat(),
            "status": "scheduled",  # scheduled | posting | posted | failed | cancelled
            "auto_post": bool(payload.get("auto_post", True)),
            "attempts": 0,
            "last_error": None,
            "posted_at": None,
            "provider_response": None,
            **payload,
        }
        posts.insert(0, post)
        _write_json(SCHEDULE_FILE, posts)
        return post


def update_post(post_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    with _lock:
        posts = _read_json(SCHEDULE_FILE, [])
        for idx, post in enumerate(posts):
            if post.get("id") == post_id:
                posts[idx] = {**post, **patch}
                _write_json(SCHEDULE_FILE, posts)
                return posts[idx]
        return None


def delete_post(post_id: str) -> bool:
    with _lock:
        posts = _read_json(SCHEDULE_FILE, [])
        next_posts = [p for p in posts if p.get("id") != post_id]
        if len(next_posts) == len(posts):
            return False
        _write_json(SCHEDULE_FILE, next_posts)
        return True


def due_posts(now: datetime | None = None) -> list[dict[str, Any]]:
    now = now or datetime.now(timezone.utc)
    ready: list[dict[str, Any]] = []
    for post in list_posts():
        if not post.get("auto_post"):
            continue
        if post.get("status") != "scheduled":
            continue
        raw = post.get("scheduled_at")
        if not raw:
            continue
        try:
            when = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if when.tzinfo is None:
                when = when.replace(tzinfo=timezone.utc)
        except Exception:
            continue
        if when <= now:
            ready.append(post)
    return ready

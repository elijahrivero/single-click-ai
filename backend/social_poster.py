"""Social publishing adapters.

Modes:
- dry_run: pretend to post (safe default for local testing)
- ayrshare: post through Ayrshare (one API for Instagram/LinkedIn/X/TikTok)
- webhook: send the post payload to Zapier/Make/n8n
"""

from __future__ import annotations

import os
from typing import Any

import httpx

from scheduler_store import get_settings

PLATFORM_TO_AYRSHARE = {
    "instagram": "instagram",
    "linkedin": "linkedin",
    "twitter": "twitter",
    "tiktok": "tiktok",
}


def posting_status() -> dict[str, Any]:
    settings = get_settings()
    env_key = bool(os.getenv("AYRSHARE_API_KEY") or settings.get("ayrshare_api_key"))
    env_webhook = bool(os.getenv("WEBHOOK_URL") or settings.get("webhook_url"))
    mode = (os.getenv("POSTING_MODE") or settings.get("posting_mode") or "dry_run").lower()

    return {
        "mode": mode,
        "ready_for_live_posting": (mode == "ayrshare" and env_key)
        or (mode == "webhook" and env_webhook)
        or mode == "dry_run",
        "ayrshare_configured": env_key,
        "webhook_configured": env_webhook,
        "connected_platforms": settings.get("connected_platforms", {}),
        "help": {
            "dry_run": "Safe test mode. Marks posts as posted without sending to social networks.",
            "ayrshare": "Create an account at ayrshare.com, connect your social profiles there, then paste your API key.",
            "webhook": "Send scheduled posts to Zapier/Make/n8n, which can publish to your social accounts.",
        },
    }


def _compose_body(post: dict[str, Any]) -> str:
    headline = (post.get("headline") or "").strip()
    caption = (post.get("caption") or "").strip()
    if headline and caption:
        if caption.startswith(headline):
            return caption
        return f"{headline}\n\n{caption}"
    return caption or headline


def publish_post(post: dict[str, Any]) -> dict[str, Any]:
    settings = get_settings()
    mode = (os.getenv("POSTING_MODE") or settings.get("posting_mode") or "dry_run").lower()
    platform = (post.get("platform") or "instagram").lower()
    body = _compose_body(post)
    image_url = post.get("image_url")

    if mode == "dry_run":
        return {
            "ok": True,
            "mode": "dry_run",
            "message": f"Dry run: would post to {platform}.",
            "preview": {"platform": platform, "text": body[:280], "image_url": image_url},
        }

    if mode == "webhook":
        webhook = os.getenv("WEBHOOK_URL") or settings.get("webhook_url") or ""
        if not webhook:
            return {"ok": False, "mode": mode, "message": "WEBHOOK_URL is not configured."}
        payload = {
            "platform": platform,
            "headline": post.get("headline"),
            "caption": post.get("caption"),
            "text": body,
            "image_url": image_url,
            "scheduled_at": post.get("scheduled_at"),
            "id": post.get("id"),
        }
        try:
            with httpx.Client(timeout=30.0) as client:
                response = client.post(webhook, json=payload)
                response.raise_for_status()
            return {"ok": True, "mode": "webhook", "message": "Sent to webhook.", "status_code": response.status_code}
        except Exception as exc:
            return {"ok": False, "mode": "webhook", "message": str(exc)}

    if mode == "ayrshare":
        api_key = os.getenv("AYRSHARE_API_KEY") or settings.get("ayrshare_api_key") or ""
        if not api_key:
            return {"ok": False, "mode": mode, "message": "AYRSHARE_API_KEY is not configured."}

        platforms = [PLATFORM_TO_AYRSHARE.get(platform, platform)]
        connected = settings.get("connected_platforms") or {}
        if connected and not connected.get(platform, False):
            return {
                "ok": False,
                "mode": mode,
                "message": f"{platform} is not marked as connected. Enable it under Connected accounts.",
            }

        payload: dict[str, Any] = {
            "post": body,
            "platforms": platforms,
        }
        if image_url:
            payload["mediaUrls"] = [image_url]

        try:
            with httpx.Client(timeout=45.0) as client:
                response = client.post(
                    "https://api.ayrshare.com/api/post",
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    },
                    json=payload,
                )
                data = response.json() if response.content else {}
                if response.status_code >= 400:
                    return {
                        "ok": False,
                        "mode": "ayrshare",
                        "message": data.get("message") or data.get("error") or response.text,
                        "raw": data,
                    }
            return {"ok": True, "mode": "ayrshare", "message": "Posted via Ayrshare.", "raw": data}
        except Exception as exc:
            return {"ok": False, "mode": "ayrshare", "message": str(exc)}

    return {"ok": False, "mode": mode, "message": f"Unknown posting mode: {mode}"}

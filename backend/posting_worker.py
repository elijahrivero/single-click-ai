"""Background worker that publishes due scheduled posts."""

from __future__ import annotations

from datetime import datetime, timezone

from apscheduler.schedulers.background import BackgroundScheduler

from scheduler_store import due_posts, update_post
from social_poster import publish_post

_scheduler: BackgroundScheduler | None = None


def process_due_posts() -> int:
    count = 0
    for post in due_posts():
        post_id = post.get("id")
        if not post_id:
            continue
        update_post(
            post_id,
            {
                "status": "posting",
                "attempts": int(post.get("attempts") or 0) + 1,
            },
        )
        result = publish_post(post)
        if result.get("ok"):
            update_post(
                post_id,
                {
                    "status": "posted",
                    "posted_at": datetime.now(timezone.utc).isoformat(),
                    "last_error": None,
                    "provider_response": result,
                },
            )
        else:
            update_post(
                post_id,
                {
                    "status": "failed",
                    "last_error": result.get("message") or "Unknown posting error",
                    "provider_response": result,
                },
            )
        count += 1
    return count


def start_scheduler() -> None:
    global _scheduler
    if _scheduler and _scheduler.running:
        return
    _scheduler = BackgroundScheduler(timezone="UTC")
    _scheduler.add_job(process_due_posts, "interval", seconds=30, id="due_posts", replace_existing=True)
    _scheduler.start()


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler and _scheduler.running:
        _scheduler.shutdown(wait=False)
    _scheduler = None

import hashlib
import json
import os
import time
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import quote

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from posting_worker import process_due_posts, start_scheduler, stop_scheduler
from scheduler_store import (
    add_post,
    delete_post,
    get_post,
    get_settings,
    list_posts,
    save_settings,
    update_post,
)
from social_poster import posting_status, publish_post

load_dotenv()

app = FastAPI(
    title="One-Click AI Content Engine",
    description="Generate platform-ready social posts and auto-publish on a schedule.",
    version="2.1.0",
)


@app.on_event("startup")
def _on_startup() -> None:
    # Background schedulers are unreliable on Vercel serverless.
    if not os.getenv("VERCEL"):
        start_scheduler()


@app.on_event("shutdown")
def _on_shutdown() -> None:
    if not os.getenv("VERCEL"):
        stop_scheduler()

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://single-click-ai.vercel.app",
        "https://single-click-ai-frontend.vercel.app",
    ],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

gemini_client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
TEXT_MODEL = "gemini-3.5-flash"

Platform = Literal["linkedin", "instagram", "twitter", "tiktok"]
Tone = Literal["professional", "playful", "educational", "salesy"]
Mode = Literal["single", "carousel", "thread"]
CtaStrength = Literal["soft", "medium", "strong"]
HashtagStyle = Literal["none", "niche", "broad", "mixed"]
AspectRatio = Literal["1:1", "4:5", "9:16", "16:9"]
ImageStyle = Literal["photo", "illustration", "minimal", "brand"]
Template = Literal[
    "none",
    "product_launch",
    "tip",
    "behind_the_scenes",
    "case_study",
    "announcement",
]
RegenTarget = Literal["all", "caption", "image"]

ASPECT_TO_SIZE = {
    "1:1": (1024, 1024),
    "4:5": (1080, 1350),
    "9:16": (1080, 1920),
    "16:9": (1920, 1080),
}

TEMPLATE_HINTS = {
    "none": "General social post.",
    "product_launch": "Frame as a product launch with excitement, value props, and launch CTA.",
    "tip": "Frame as a practical tip post with actionable advice.",
    "behind_the_scenes": "Frame as a behind-the-scenes / process story.",
    "case_study": "Frame as a mini case study with problem → approach → result.",
    "announcement": "Frame as a clear announcement with key facts and next step.",
}

PLATFORM_HINTS = {
    "linkedin": "LinkedIn: professional, insight-led, 1200-1800 chars max for caption.",
    "instagram": "Instagram: visual-first, punchy, emoji-light, strong first line.",
    "twitter": "X/Twitter: concise, under ~260 chars for caption body before hashtags.",
    "tiktok": "TikTok: conversational hook, short lines, speak-to-camera energy.",
}

# Simple in-memory cache + usage meter
_cache: dict[str, dict[str, Any]] = {}
_usage = {
    "generations": 0,
    "cache_hits": 0,
    "caption_regens": 0,
    "image_regens": 0,
    "batch_jobs": 0,
    "estimated_tokens": 0,
}


class BrandKit(BaseModel):
    product_name: str = ""
    brand_colors: str = ""
    voice_notes: str = ""
    banned_words: str = ""


class GenerateRequest(BaseModel):
    topic: str = Field(..., min_length=1)
    platform: Platform = "instagram"
    tone: Tone = "professional"
    audience: str = ""
    template: Template = "none"
    mode: Mode = "single"
    cta_strength: CtaStrength = "medium"
    hashtag_style: HashtagStyle = "mixed"
    aspect_ratio: AspectRatio = "1:1"
    image_style: ImageStyle = "photo"
    brand: BrandKit = Field(default_factory=BrandKit)
    regenerate: RegenTarget = "all"
    previous_headline: str | None = None
    previous_caption: str | None = None
    previous_image_prompt: str | None = None
    use_cache: bool = True


class BatchRequest(BaseModel):
    topics: list[str] = Field(..., min_length=1, max_length=14)
    platform: Platform = "instagram"
    tone: Tone = "professional"
    audience: str = ""
    template: Template = "none"
    mode: Mode = "single"
    cta_strength: CtaStrength = "medium"
    hashtag_style: HashtagStyle = "mixed"
    aspect_ratio: AspectRatio = "1:1"
    image_style: ImageStyle = "photo"
    brand: BrandKit = Field(default_factory=BrandKit)


class AIContentStructure(BaseModel):
    headline: str
    caption: str
    image_prompt: str
    hashtags: str = ""
    cta: str = ""
    slides: list[str] = Field(default_factory=list)
    thread_posts: list[str] = Field(default_factory=list)


class GenerateResponse(BaseModel):
    status: Literal["success"]
    topic: str
    platform: Platform
    tone: Tone
    mode: Mode
    headline: str
    caption: str
    hashtags: str
    cta: str
    image_prompt: str
    image_url: str
    aspect_ratio: AspectRatio
    image_style: ImageStyle
    slides: list[str] = Field(default_factory=list)
    thread_posts: list[str] = Field(default_factory=list)
    cached: bool = False
    usage: dict[str, int]


def _cache_key(payload: GenerateRequest) -> str:
    raw = payload.model_dump(mode="json")
    raw.pop("regenerate", None)
    raw.pop("previous_headline", None)
    raw.pop("previous_caption", None)
    raw.pop("previous_image_prompt", None)
    raw.pop("use_cache", None)
    blob = json.dumps(raw, sort_keys=True, ensure_ascii=True)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _image_url(prompt: str, aspect_ratio: AspectRatio, image_style: ImageStyle, brand: BrandKit) -> str:
    width, height = ASPECT_TO_SIZE[aspect_ratio]
    style_bits = [f"style: {image_style}"]
    if brand.brand_colors.strip():
        style_bits.append(f"color palette: {brand.brand_colors.strip()}")
    if brand.product_name.strip():
        style_bits.append(f"feature product vibe for {brand.product_name.strip()}")
    full_prompt = f"{prompt}. {', '.join(style_bits)}. no text overlays."
    encoded = quote(full_prompt[:900])
    seed = int(time.time()) % 10_000_000
    return (
        f"https://image.pollinations.ai/prompt/{encoded}"
        f"?width={width}&height={height}&nologo=true&model=flux&seed={seed}"
    )


def _build_system_prompt(payload: GenerateRequest) -> str:
    brand = payload.brand
    return f"""You are an expert social media strategist and visual creative director.

Platform: {PLATFORM_HINTS[payload.platform]}
Tone: {payload.tone}
Audience: {payload.audience.strip() or "general interested audience"}
Template: {TEMPLATE_HINTS[payload.template]}
Mode: {payload.mode}
CTA strength: {payload.cta_strength}
Hashtag style: {payload.hashtag_style}
Image style: {payload.image_style}
Aspect ratio target: {payload.aspect_ratio}

Brand kit:
- Product/name: {brand.product_name or "n/a"}
- Colors: {brand.brand_colors or "n/a"}
- Voice notes: {brand.voice_notes or "n/a"}
- Banned words (never use): {brand.banned_words or "n/a"}

Output rules:
- headline: punchy and platform-appropriate.
- caption: intro + exactly 3 bullet points (• or -) for single mode.
- hashtags: a single line matching hashtag_style (empty if none).
- cta: one short call-to-action matching cta_strength.
- image_prompt: detailed visual prompt, no text in image, match tone and image_style.
- If mode is carousel: provide 5-7 short slide texts in slides (each under 20 words).
- If mode is thread: provide 5-7 short thread_posts suitable for X/Twitter.
- If mode is single: slides and thread_posts should be empty arrays.
"""


def _generate_structured(payload: GenerateRequest) -> AIContentStructure:
    if not os.getenv("GEMINI_API_KEY"):
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured on the server.")

    user_bits = [f"Topic: {payload.topic.strip()}"]
    if payload.regenerate == "caption" and payload.previous_image_prompt:
        user_bits.append(
            "Regenerate ONLY headline/caption/hashtags/cta/slides/thread. "
            f"Keep visual direction aligned with this image prompt: {payload.previous_image_prompt}"
        )
    if payload.regenerate == "image" and payload.previous_headline:
        user_bits.append(
            "Regenerate ONLY image_prompt. Keep the same messaging intent as: "
            f"{payload.previous_headline} / {payload.previous_caption or ''}"
        )

    try:
        text_response = gemini_client.models.generate_content(
            model=TEXT_MODEL,
            contents="\n".join(user_bits),
            config=types.GenerateContentConfig(
                system_instruction=_build_system_prompt(payload),
                response_mime_type="application/json",
                response_schema=AIContentStructure,
            ),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to generate structured text content: {exc}",
        ) from exc

    parsed = text_response.parsed
    if parsed is None:
        raise HTTPException(status_code=502, detail="Gemini returned an empty or unparsable content structure.")
    if isinstance(parsed, dict):
        parsed = AIContentStructure.model_validate(parsed)

    _usage["estimated_tokens"] += max(180, len(payload.topic) * 4)
    return parsed


def _compose_caption(parsed: AIContentStructure) -> str:
    parts = [parsed.caption.strip()]
    if parsed.cta.strip():
        parts.append(parsed.cta.strip())
    if parsed.hashtags.strip():
        parts.append(parsed.hashtags.strip())
    return "\n\n".join(p for p in parts if p)


def _to_response(
    payload: GenerateRequest,
    parsed: AIContentStructure,
    image_url: str,
    cached: bool = False,
) -> GenerateResponse:
    return GenerateResponse(
        status="success",
        topic=payload.topic.strip(),
        platform=payload.platform,
        tone=payload.tone,
        mode=payload.mode,
        headline=parsed.headline,
        caption=_compose_caption(parsed),
        hashtags=parsed.hashtags,
        cta=parsed.cta,
        image_prompt=parsed.image_prompt,
        image_url=image_url,
        aspect_ratio=payload.aspect_ratio,
        image_style=payload.image_style,
        slides=parsed.slides or [],
        thread_posts=parsed.thread_posts or [],
        cached=cached,
        usage=dict(_usage),
    )


@app.get("/health")
def health_check():
    return {"status": "ok", "version": "2.1.0"}


@app.get("/api/v1/options")
def get_options():
    return {
        "platforms": ["linkedin", "instagram", "twitter", "tiktok"],
        "tones": ["professional", "playful", "educational", "salesy"],
        "modes": ["single", "carousel", "thread"],
        "cta_strengths": ["soft", "medium", "strong"],
        "hashtag_styles": ["none", "niche", "broad", "mixed"],
        "aspect_ratios": ["1:1", "4:5", "9:16", "16:9"],
        "image_styles": ["photo", "illustration", "minimal", "brand"],
        "templates": [
            {"id": "none", "label": "General"},
            {"id": "product_launch", "label": "Product launch"},
            {"id": "tip", "label": "Tip"},
            {"id": "behind_the_scenes", "label": "Behind the scenes"},
            {"id": "case_study", "label": "Case study"},
            {"id": "announcement", "label": "Announcement"},
        ],
    }


@app.get("/api/v1/usage")
def get_usage():
    return {
        **_usage,
        "cache_size": len(_cache),
        "note": "In-memory session usage only; resets when the server restarts.",
    }


@app.post("/api/v1/generate", response_model=GenerateResponse)
def generate_content(payload: GenerateRequest) -> GenerateResponse:
    topic = payload.topic.strip()
    if not topic:
        raise HTTPException(status_code=400, detail="Topic cannot be empty.")

    key = _cache_key(payload)

    if (
        payload.use_cache
        and payload.regenerate == "all"
        and key in _cache
    ):
        _usage["cache_hits"] += 1
        cached = _cache[key]
        return GenerateResponse(**{**cached, "cached": True, "usage": dict(_usage)})

    if payload.regenerate == "image" and payload.previous_image_prompt:
        _usage["image_regens"] += 1
        parsed = AIContentStructure(
            headline=payload.previous_headline or topic,
            caption=payload.previous_caption or "",
            image_prompt=payload.previous_image_prompt,
            hashtags="",
            cta="",
        )
        # Ask model for a fresh image prompt only
        fresh = _generate_structured(payload)
        parsed.image_prompt = fresh.image_prompt
        image_url = _image_url(parsed.image_prompt, payload.aspect_ratio, payload.image_style, payload.brand)
        # Keep previous caption text if provided
        if payload.previous_caption:
            # previous_caption already composed
            response = _to_response(payload, parsed, image_url)
            response.caption = payload.previous_caption
            response.headline = payload.previous_headline or response.headline
            return response
        return _to_response(payload, parsed, image_url)

    if payload.regenerate == "caption":
        _usage["caption_regens"] += 1
    else:
        _usage["generations"] += 1

    parsed = _generate_structured(payload)

    if payload.regenerate == "caption" and payload.previous_image_prompt:
        parsed.image_prompt = payload.previous_image_prompt
        width, height = ASPECT_TO_SIZE[payload.aspect_ratio]
        encoded = quote(parsed.image_prompt[:900])
        seed = int(hashlib.sha256(parsed.image_prompt.encode()).hexdigest()[:8], 16) % 10_000_000
        image_url = (
            f"https://image.pollinations.ai/prompt/{encoded}"
            f"?width={width}&height={height}&nologo=true&model=flux&seed={seed}"
        )
    else:
        image_url = _image_url(parsed.image_prompt, payload.aspect_ratio, payload.image_style, payload.brand)

    response = _to_response(payload, parsed, image_url, cached=False)

    if payload.regenerate == "all":
        _cache[key] = response.model_dump(mode="json")
        # Keep cache bounded
        if len(_cache) > 100:
            _cache.pop(next(iter(_cache)))

    return response


@app.post("/api/v1/batch")
def batch_generate(payload: BatchRequest):
    cleaned = [t.strip() for t in payload.topics if t and t.strip()]
    if not cleaned:
        raise HTTPException(status_code=400, detail="Provide at least one topic.")

    _usage["batch_jobs"] += 1
    results: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []

    for topic in cleaned[:14]:
        req = GenerateRequest(
            topic=topic,
            platform=payload.platform,
            tone=payload.tone,
            audience=payload.audience,
            template=payload.template,
            mode=payload.mode,
            cta_strength=payload.cta_strength,
            hashtag_style=payload.hashtag_style,
            aspect_ratio=payload.aspect_ratio,
            image_style=payload.image_style,
            brand=payload.brand,
            use_cache=True,
        )
        try:
            results.append(generate_content(req).model_dump(mode="json"))
        except HTTPException as exc:
            errors.append({"topic": topic, "error": str(exc.detail)})
        except Exception as exc:
            errors.append({"topic": topic, "error": str(exc)})

    return {
        "status": "success",
        "count": len(results),
        "results": results,
        "errors": errors,
        "usage": dict(_usage),
    }


class ScheduleCreateRequest(BaseModel):
    topic: str = ""
    headline: str
    caption: str
    platform: Platform = "instagram"
    image_url: str = ""
    scheduled_at: str = Field(..., description="ISO datetime, e.g. 2026-07-31T15:00:00+08:00")
    auto_post: bool = True


class SocialSettingsRequest(BaseModel):
    posting_mode: Literal["dry_run", "ayrshare", "webhook"] | None = None
    ayrshare_api_key: str | None = None
    webhook_url: str | None = None
    connected_platforms: dict[str, bool] | None = None


@app.get("/api/v1/social/status")
def social_status():
    return posting_status()


@app.get("/api/v1/social/settings")
def social_settings():
    settings = get_settings()
    # Never return full secrets to the browser — only whether they exist + masked hint
    key = settings.get("ayrshare_api_key") or ""
    webhook = settings.get("webhook_url") or ""
    return {
        "posting_mode": settings.get("posting_mode"),
        "connected_platforms": settings.get("connected_platforms"),
        "ayrshare_api_key_set": bool(key or os.getenv("AYRSHARE_API_KEY")),
        "webhook_url_set": bool(webhook or os.getenv("WEBHOOK_URL")),
        "ayrshare_api_key_hint": (f"…{key[-4:]}" if len(key) >= 4 else ""),
        "webhook_url_hint": (webhook[:32] + "…" if len(webhook) > 32 else webhook),
        "status": posting_status(),
    }


@app.put("/api/v1/social/settings")
def update_social_settings(payload: SocialSettingsRequest):
    patch = payload.model_dump(exclude_none=True)
    saved = save_settings(patch)
    return {"status": "success", "settings": social_settings(), "saved_at": saved.get("updated_at")}


@app.get("/api/v1/schedule")
def get_schedule():
    # On serverless, process due posts whenever the schedule is fetched.
    if os.getenv("VERCEL"):
        process_due_posts()
    return {"status": "success", "posts": list_posts(), "social": posting_status()}


@app.post("/api/v1/schedule")
def create_schedule(payload: ScheduleCreateRequest):
    try:
        when = datetime.fromisoformat(payload.scheduled_at.replace("Z", "+00:00"))
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid scheduled_at datetime: {exc}") from exc

    post = add_post(
        {
            "topic": payload.topic,
            "headline": payload.headline,
            "caption": payload.caption,
            "platform": payload.platform,
            "image_url": payload.image_url,
            "scheduled_at": when.astimezone(timezone.utc).isoformat(),
            "auto_post": payload.auto_post,
            "date": when.date().isoformat(),
        }
    )
    return {"status": "success", "post": post, "social": posting_status()}


@app.delete("/api/v1/schedule/{post_id}")
def remove_schedule(post_id: str):
    if not delete_post(post_id):
        raise HTTPException(status_code=404, detail="Scheduled post not found.")
    return {"status": "success"}


@app.post("/api/v1/schedule/{post_id}/post-now")
def post_now(post_id: str):
    post = get_post(post_id)
    if not post:
        raise HTTPException(status_code=404, detail="Scheduled post not found.")

    update_post(post_id, {"status": "posting", "attempts": int(post.get("attempts") or 0) + 1})
    result = publish_post(post)
    if result.get("ok"):
        updated = update_post(
            post_id,
            {
                "status": "posted",
                "posted_at": datetime.now(timezone.utc).isoformat(),
                "last_error": None,
                "provider_response": result,
            },
        )
    else:
        updated = update_post(
            post_id,
            {
                "status": "failed",
                "last_error": result.get("message") or "Unknown posting error",
                "provider_response": result,
            },
        )
    return {"status": "success" if result.get("ok") else "failed", "post": updated, "result": result}


@app.post("/api/v1/schedule/process-due")
def run_due_now():
    processed = process_due_posts()
    return {"status": "success", "processed": processed, "posts": list_posts()}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)

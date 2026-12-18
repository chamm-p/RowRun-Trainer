"""Video-Bibliothek: YouTube-Videos als Kulisse fürs Laufen (und Rudern)."""

from __future__ import annotations

import re
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.deps import current_user
from app.models import User, Video

router = APIRouter(prefix="/api/videos", tags=["videos"])

ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
URL_PATTERNS = [
    re.compile(r"[?&]v=([A-Za-z0-9_-]{11})"),
    re.compile(r"youtu\.be/([A-Za-z0-9_-]{11})"),
    re.compile(r"/(?:embed|shorts|live)/([A-Za-z0-9_-]{11})"),
]


def parse_youtube_id(value: str) -> str | None:
    value = value.strip()
    if ID_RE.match(value):
        return value
    for p in URL_PATTERNS:
        if m := p.search(value):
            return m.group(1)
    return None


class VideoIn(BaseModel):
    url: str = Field(min_length=5, max_length=500)
    title: str | None = Field(default=None, max_length=200)
    kind: Literal["pm5", "myrun"] = "myrun"
    base_speed_kmh: float = Field(default=10.0, ge=3, le=25)


class VideoPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    base_speed_kmh: float | None = Field(default=None, ge=3, le=25)
    position_s: float | None = Field(default=None, ge=0)
    duration_s: float | None = Field(default=None, ge=0)


def out(v: Video) -> dict:
    return {
        "id": str(v.id),
        "youtube_id": v.youtube_id,
        "title": v.title,
        "kind": v.kind,
        "base_speed_kmh": v.base_speed_kmh,
        "position_s": v.position_s,
        "duration_s": v.duration_s,
    }


async def own_video(db: AsyncSession, user: User, video_id: uuid.UUID) -> Video:
    v = await db.get(Video, video_id)
    if v is None or v.user_id != user.id:
        raise HTTPException(404, "Video nicht gefunden.")
    return v


@router.get("")
async def list_videos(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(select(Video).where(Video.user_id == user.id).order_by(Video.created_at.desc()))
    return [out(v) for v in rows]


@router.post("")
async def add_video(body: VideoIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    yid = parse_youtube_id(body.url)
    if not yid:
        raise HTTPException(422, "Das sieht nicht nach einem YouTube-Video-Link aus.")
    v = Video(
        user_id=user.id,
        youtube_id=yid,
        title=(body.title or "").strip() or "YouTube-Video",
        kind=body.kind,
        base_speed_kmh=body.base_speed_kmh,
    )
    db.add(v)
    await db.flush()
    return out(v)


@router.patch("/{video_id}")
async def update_video(
    video_id: uuid.UUID, body: VideoPatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    v = await own_video(db, user, video_id)
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(v, field, value)
    return out(v)


@router.delete("/{video_id}")
async def delete_video(video_id: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    v = await own_video(db, user, video_id)
    await db.delete(v)
    return {"ok": True}

"""Trainingsvideos von der NAS: Liste, Stream mit Range-Requests, Tempo und Position."""

from __future__ import annotations

import logging
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import video_source as vs
from app.db import get_db
from app.deps import current_user
from app.models import User, VideoMeta, VideoProgress
from app.network import local_login_allowed
from app.security import create_media_token, decode_token
from app.settings_store import get_video_source

router = APIRouter(prefix="/api/videos", tags=["videos"])
logger = logging.getLogger(__name__)

DEFAULT_SPEED = 10.0
RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
MIME = {".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm"}


class VideoPatch(BaseModel):
    base_speed_kmh: float | None = Field(default=None, ge=3, le=25)
    position_s: float | None = Field(default=None, ge=0)
    duration_s: float | None = Field(default=None, ge=0)


def _rel(video_id: str) -> str:
    try:
        return vs.decode_id(video_id)
    except vs.VideoSourceError as e:
        raise HTTPException(404, str(e))


@router.get("")
async def list_videos(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    cfg = await get_video_source(db)
    if not vs.configured(cfg):
        return {"configured": False, "videos": [], "error": None, "errors": {}, "media_token": None}
    try:
        files, errors = await vs.list_videos(cfg)
    except vs.VideoSourceError as e:
        return {"configured": True, "videos": [], "error": str(e), "errors": {}, "media_token": None}
    paths = [f.rel for f in files]
    metas = {m.path: m for m in await db.scalars(select(VideoMeta).where(VideoMeta.path.in_(paths)))} if paths else {}
    progress = (
        {
            p.path: p
            for p in await db.scalars(
                select(VideoProgress).where(VideoProgress.user_id == user.id, VideoProgress.path.in_(paths))
            )
        }
        if paths
        else {}
    )
    videos = []
    for f in files:
        meta = metas.get(f.rel)
        videos.append(
            {
                "id": f.id,
                "name": f.name,
                "path": f.rel.removeprefix(vs.ROW_PREFIX),
                "kind": vs.kind_of(cfg, f.rel),
                "size": f.size,
                "base_speed_kmh": meta.base_speed_kmh if meta else (vs.speed_from_name(f.rel) or DEFAULT_SPEED),
                "duration_s": meta.duration_s if meta else None,
                "position_s": progress[f.rel].position_s if f.rel in progress else 0.0,
            }
        )
    return {
        "configured": True,
        "videos": videos,
        "error": None,
        "errors": errors,
        "media_token": create_media_token(str(user.id)),
    }


@router.patch("/{video_id}")
async def update_video(
    video_id: str, body: VideoPatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    rel = _rel(video_id)
    if body.base_speed_kmh is not None or body.duration_s is not None:
        meta = await db.get(VideoMeta, rel)
        if meta is None:
            meta = VideoMeta(path=rel, base_speed_kmh=vs.speed_from_name(rel) or DEFAULT_SPEED)
            db.add(meta)
        if body.base_speed_kmh is not None:
            meta.base_speed_kmh = round(body.base_speed_kmh, 1)
        if body.duration_s:
            meta.duration_s = body.duration_s
    if body.position_s is not None:
        prog = await db.get(VideoProgress, (user.id, rel))
        if prog is None:
            prog = VideoProgress(user_id=user.id, path=rel)
            db.add(prog)
        prog.position_s = body.position_s
    return {"ok": True}


async def _media_user(request: Request, token: str, db: AsyncSession) -> User:
    payload = decode_token(token, "media")
    unauthorized = HTTPException(401, "Nicht angemeldet")
    if not payload:
        raise unauthorized
    try:
        user = await db.get(User, uuid.UUID(payload["sub"]))
    except (KeyError, ValueError):
        raise unauthorized
    if user is None or not user.is_active:
        raise unauthorized
    if user.auth_method == "local":
        allowed, _ = await local_login_allowed(request, db)
        if not allowed:
            raise unauthorized
    return user


@router.get("/{video_id}/stream")
async def stream_video(
    video_id: str, request: Request, t: str = Query(..., description="Medien-Token"), db: AsyncSession = Depends(get_db)
):
    await _media_user(request, t, db)
    rel = _rel(video_id)
    cfg = await get_video_source(db)
    if not vs.configured(cfg):
        raise HTTPException(404, "Keine Video-Freigabe eingerichtet.")
    try:
        size = await vs.file_size(cfg, rel)
    except vs.VideoSourceError as e:
        raise HTTPException(404, str(e))

    start, end, status = 0, size - 1, 200
    if m := RANGE_RE.fullmatch(request.headers.get("range", "").strip()):
        a, b = m.groups()
        if a:
            start = int(a)
            end = min(int(b), size - 1) if b else size - 1
        elif b:  # letzte n Bytes
            start = max(0, size - int(b))
        if start > end or start >= size:
            raise HTTPException(416, "Ungültiger Bereich", headers={"Content-Range": f"bytes */{size}"})
        status = 206

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(end - start + 1),
        "Cache-Control": "private, max-age=3600",
    }
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    ext = "." + rel.rsplit(".", 1)[-1].lower()
    return StreamingResponse(
        vs.read_range(cfg, rel, start, end), status_code=status, headers=headers, media_type=MIME.get(ext, "video/mp4")
    )

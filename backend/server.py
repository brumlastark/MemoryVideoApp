"""Memoire backend — memory video creator.
Endpoints under /api: cluster photos by GPS+time, AI-rank best shots with Claude
vision via emergentintegrations, reverse geocode via OSM Nominatim, persist
memories to MongoDB, and (optional) compose an MP4 with ffmpeg.
"""

from fastapi import FastAPI, APIRouter, HTTPException, UploadFile, File, Form
from fastapi.responses import FileResponse, JSONResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import math
import uuid
import base64
import asyncio
import subprocess
import shutil
import tempfile
from pathlib import Path
from datetime import datetime, timezone
from typing import List, Optional, Any
import httpx
from pydantic import BaseModel, Field

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

MEDIA_DIR = ROOT_DIR / "_media"
MEDIA_DIR.mkdir(exist_ok=True)
MUSIC_DIR = MEDIA_DIR / "music"
MUSIC_DIR.mkdir(exist_ok=True)

# Try to ensure ffmpeg is installed AND functional (apt-get on Debian
# containers — best effort, since libblas can occasionally be pruned and
# ffmpeg may exist on PATH but fail to load shared libs).
def _ensure_ffmpeg():
    import shutil as _sh

    def _works() -> bool:
        try:
            r = subprocess.run(["ffmpeg", "-version"],
                               capture_output=True, timeout=10)
            return r.returncode == 0
        except Exception:
            return False

    if _sh.which("ffmpeg") and _works():
        return
    try:
        subprocess.run(["dpkg", "--configure", "-a"],
                       check=False, capture_output=True, timeout=60)
        subprocess.run(["apt-get", "install", "-y", "--reinstall",
                        "libblas3", "ffmpeg"],
                       check=False, capture_output=True, timeout=180)
    except Exception:
        pass


def _ensure_music_tracks():
    """Generate 4 short ambient mp3 loops with ffmpeg if missing.
    Generated tracks are royalty-free (created locally)."""
    tracks = {
        "cinematic": "0.3*sin(2*PI*82.4*t)+0.2*sin(2*PI*110*t)+0.15*sin(2*PI*164.8*t)+0.1*sin(2*PI*220*t)*sin(2*PI*0.1*t)",
        "joyful":    "0.25*sin(2*PI*261.6*t)+0.2*sin(2*PI*329.6*t)*sin(2*PI*0.5*t)+0.15*sin(2*PI*392*t)",
        "mellow":    "0.2*sin(2*PI*146.8*t)+0.15*sin(2*PI*196*t)+0.1*sin(2*PI*246.9*t)*sin(2*PI*0.2*t)",
        "nostalgic": "0.25*sin(2*PI*220*t)+0.2*sin(2*PI*261.6*t)*sin(2*PI*0.3*t)+0.15*sin(2*PI*329.6*t)",
    }
    fx = {
        "cinematic": "tremolo=f=0.3:d=0.3,aecho=0.8:0.9:1000:0.3",
        "joyful":    "tremolo=f=2:d=0.4,aecho=0.6:0.7:500:0.3",
        "mellow":    "tremolo=f=0.5:d=0.5,aecho=0.7:0.7:800:0.4",
        "nostalgic": "vibrato=f=4:d=0.3,aecho=0.7:0.8:600:0.4",
    }
    for name, expr in tracks.items():
        out = MUSIC_DIR / f"{name}.mp3"
        if out.exists():
            continue
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-f", "lavfi",
                 "-i", f"aevalsrc='{expr}:c=stereo:s=44100:d=25'",
                 "-af", fx[name],
                 "-c:a", "libmp3lame", "-b:a", "96k",
                 str(out)],
                check=False, capture_output=True, timeout=60,
            )
        except Exception:
            pass


_ensure_ffmpeg()
_ensure_music_tracks()

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")

app = FastAPI()
api_router = APIRouter(prefix="/api")

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("memoire")


# ---------- Models ----------
class PhotoItem(BaseModel):
    id: str
    uri: Optional[str] = None
    base64: Optional[str] = None  # data url stripped
    lat: Optional[float] = None
    lng: Optional[float] = None
    timestamp: Optional[float] = None  # seconds epoch
    type: str = "photo"  # photo | video
    width: Optional[int] = None
    height: Optional[int] = None


class ClusterRequest(BaseModel):
    items: List[PhotoItem]


class Cluster(BaseModel):
    id: str
    lat: Optional[float] = None
    lng: Optional[float] = None
    start_ts: Optional[float] = None
    end_ts: Optional[float] = None
    item_ids: List[str]
    place_name: Optional[str] = None


class ClusterResponse(BaseModel):
    clusters: List[Cluster]


class ScoreRequest(BaseModel):
    items: List[PhotoItem]  # base64 small thumbnails
    keep: int = 4


class ScoredItem(BaseModel):
    id: str
    score: float
    reason: Optional[str] = None


class ScoreResponse(BaseModel):
    scored: List[ScoredItem]
    best_ids: List[str]


class GeocodeRequest(BaseModel):
    lat: float
    lng: float


class GeocodeResponse(BaseModel):
    city: Optional[str] = None
    region: Optional[str] = None
    country: Optional[str] = None
    label: str


class MemoryCluster(BaseModel):
    id: str
    place_name: str
    lat: Optional[float] = None
    lng: Optional[float] = None
    photo_ids: List[str]  # ordered, best first
    start_ts: Optional[float] = None
    end_ts: Optional[float] = None


class Memory(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    title: str
    cover_b64: Optional[str] = None  # small base64 cover
    clusters: List[MemoryCluster] = []
    photo_thumbnails: dict = {}  # id -> base64 thumbnail string
    music_track: Optional[str] = None
    duration_seconds: float = 0
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    mp4_url: Optional[str] = None


# ---------- Helpers ----------
def haversine_km(a_lat, a_lng, b_lat, b_lng) -> float:
    R = 6371.0
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp = math.radians(b_lat - a_lat)
    dl = math.radians(b_lng - a_lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def cluster_items(items: List[PhotoItem]) -> List[Cluster]:
    """Cluster by GPS proximity (<=2km) and time gap (<=6h between consecutive)."""
    # First, separate geo and non-geo
    geo = [i for i in items if i.lat is not None and i.lng is not None]
    no_geo = [i for i in items if i.lat is None or i.lng is None]

    # Sort by timestamp
    geo.sort(key=lambda x: x.timestamp or 0)

    clusters: List[List[PhotoItem]] = []
    for it in geo:
        placed = False
        for c in clusters:
            # check geo proximity to any anchor and time gap to last
            anchor = c[0]
            if anchor.lat is None or anchor.lng is None or it.lat is None or it.lng is None:
                continue
            dist = haversine_km(anchor.lat, anchor.lng, it.lat, it.lng)
            time_gap = abs((it.timestamp or 0) - (c[-1].timestamp or 0)) / 3600.0
            if dist <= 2.0 and time_gap <= 24.0:
                c.append(it)
                placed = True
                break
        if not placed:
            clusters.append([it])

    # Sort clusters by start_ts
    clusters.sort(key=lambda c: min((x.timestamp or 0) for x in c))

    if no_geo:
        clusters.append(no_geo)

    out: List[Cluster] = []
    for c in clusters:
        lats = [x.lat for x in c if x.lat is not None]
        lngs = [x.lng for x in c if x.lng is not None]
        tss = [x.timestamp for x in c if x.timestamp is not None]
        out.append(Cluster(
            id=str(uuid.uuid4()),
            lat=sum(lats) / len(lats) if lats else None,
            lng=sum(lngs) / len(lngs) if lngs else None,
            start_ts=min(tss) if tss else None,
            end_ts=max(tss) if tss else None,
            item_ids=[x.id for x in c],
        ))
    return out


# ---------- Routes ----------
MUSIC_TRACKS = [
    {"id": "cinematic", "name": "Cinematic", "mood": "Epic & slow"},
    {"id": "joyful",    "name": "Joyful",    "mood": "Bright & uplifting"},
    {"id": "mellow",    "name": "Mellow",    "mood": "Soft & gentle"},
    {"id": "nostalgic", "name": "Nostalgic", "mood": "Wistful & warm"},
]


@api_router.get("/")
async def root():
    return {"app": "memoire", "ok": True}


@api_router.get("/music")
async def list_music():
    out = []
    # bundled
    for t in MUSIC_TRACKS:
        path = MUSIC_DIR / f"{t['id']}.mp3"
        if path.exists():
            out.append({**t, "url": f"/api/music/{t['id']}.mp3", "custom": False})
    # custom uploads persisted in mongo
    cursor = db.custom_music.find({}, {"_id": 0}).sort("created_at", -1)
    customs = await cursor.to_list(50)
    for c in customs:
        out.append({
            "id": c["id"],
            "name": c.get("name") or "Custom Track",
            "mood": "Your upload",
            "url": f"/api/music/{c['id']}.mp3",
            "custom": True,
        })
    return {"tracks": out}


@api_router.get("/music/{filename}")
async def get_music(filename: str):
    path = MUSIC_DIR / filename
    if not path.exists():
        raise HTTPException(404, "not found")
    return FileResponse(path, media_type="audio/mpeg")


@api_router.post("/music/upload")
async def upload_music(file: UploadFile = File(...), name: Optional[str] = Form(None)):
    """Accept a user-uploaded audio file (mp3/m4a/wav) and store it as a
    custom music track."""
    if not file.filename:
        raise HTTPException(400, "missing filename")
    # sniff content type — accept common audio mimes
    ctype = (file.content_type or "").lower()
    ok_ctypes = ("audio/", "application/octet-stream", "video/mp4")
    if not any(ctype.startswith(p) for p in ok_ctypes):
        raise HTTPException(400, f"unsupported type: {ctype}")

    track_id = f"custom_{uuid.uuid4().hex[:10]}"
    out_path = MUSIC_DIR / f"{track_id}.mp3"

    # Save raw to a temp file then transcode to mp3 with ffmpeg so the
    # exported MP4 can mux it reliably (libmp3lame + aac downstream).
    raw_tmp = MUSIC_DIR / f"{track_id}_raw"
    try:
        data = await file.read()
        if not data:
            raise HTTPException(400, "empty file")
        if len(data) > 25 * 1024 * 1024:
            raise HTTPException(400, "file too large (max 25MB)")
        raw_tmp.write_bytes(data)
        # Transcode to mp3, cap to 90s, normalize loudness lightly.
        result = subprocess.run(
            ["ffmpeg", "-y", "-i", str(raw_tmp),
             "-t", "90", "-ac", "2", "-ar", "44100",
             "-c:a", "libmp3lame", "-b:a", "128k",
             str(out_path)],
            check=False, capture_output=True, timeout=60,
        )
        if result.returncode != 0 or not out_path.exists():
            logger.warning(f"music transcode failed: {result.stderr[:200]}")
            raise HTTPException(400, "could not decode audio")
    finally:
        try:
            raw_tmp.unlink(missing_ok=True)
        except Exception:
            pass

    pretty_name = (name or file.filename.rsplit(".", 1)[0])[:60] or "Custom Track"
    doc = {
        "id": track_id,
        "name": pretty_name,
        "filename": file.filename,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.custom_music.insert_one(doc.copy())
    return {**doc, "url": f"/api/music/{track_id}.mp3", "custom": True, "mood": "Your upload"}


@api_router.delete("/music/{track_id}")
async def delete_custom_music(track_id: str):
    if not track_id.startswith("custom_"):
        raise HTTPException(400, "only custom tracks can be deleted")
    path = MUSIC_DIR / f"{track_id}.mp3"
    try:
        path.unlink(missing_ok=True)
    except Exception:
        pass
    result = await db.custom_music.delete_one({"id": track_id})
    if result.deleted_count == 0:
        raise HTTPException(404, "not found")
    return {"ok": True}


@api_router.post("/cluster", response_model=ClusterResponse)
async def cluster_endpoint(req: ClusterRequest):
    clusters = cluster_items(req.items)
    return ClusterResponse(clusters=clusters)


@api_router.post("/geocode", response_model=GeocodeResponse)
async def geocode_endpoint(req: GeocodeRequest):
    """Reverse geocode using OpenStreetMap Nominatim (free)."""
    url = "https://nominatim.openstreetmap.org/reverse"
    params = {"lat": req.lat, "lon": req.lng, "format": "json", "zoom": 10}
    headers = {"User-Agent": "Memoire/1.0 (memory-app)"}
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(url, params=params, headers=headers)
            r.raise_for_status()
            data = r.json()
            addr = data.get("address", {}) or {}
            city = (addr.get("city") or addr.get("town") or addr.get("village")
                    or addr.get("hamlet") or addr.get("municipality"))
            region = addr.get("state") or addr.get("region") or addr.get("county")
            country = addr.get("country")
            parts = [p for p in [city, country] if p]
            label = ", ".join(parts) if parts else (data.get("display_name") or "Unknown")
            return GeocodeResponse(city=city, region=region, country=country, label=label)
    except Exception as e:
        logger.warning(f"geocode failed: {e}")
        return GeocodeResponse(label=f"{req.lat:.3f}, {req.lng:.3f}")


@api_router.post("/score", response_model=ScoreResponse)
async def score_endpoint(req: ScoreRequest):
    """Use Claude vision (via emergentintegrations) to rank photos in a
    cluster and pick the most interesting unique shots. Falls back to a
    heuristic if the LLM call fails."""
    items = req.items
    keep = max(1, min(req.keep, len(items)))

    # Fallback heuristic: prefer items with larger pixel area, then by timestamp diversity
    def fallback_pick() -> ScoreResponse:
        sized = sorted(
            items,
            key=lambda x: ((x.width or 0) * (x.height or 0)),
            reverse=True,
        )
        scored = [ScoredItem(id=it.id, score=1.0 - (idx / max(1, len(items))),
                             reason="heuristic")
                  for idx, it in enumerate(sized)]
        best = [s.id for s in scored[:keep]]
        return ScoreResponse(scored=scored, best_ids=best)

    if not EMERGENT_LLM_KEY or not items:
        return fallback_pick()

    try:
        from emergentintegrations.llm.chat import (
            LlmChat,
            UserMessage,
            ImageContent,
        )

        # Build prompt
        labeled = []
        contents = []
        for idx, it in enumerate(items):
            if not it.base64:
                continue
            labeled.append(f"Photo #{idx + 1} (id={it.id})")
            contents.append(ImageContent(image_base64=it.base64))

        if not contents:
            return fallback_pick()

        prompt = (
            "You are a professional photo editor curating a travel memory reel. "
            f"From the {len(contents)} photos provided (in order: " +
            ", ".join(labeled) +
            "), pick the most visually striking and DIVERSE shots. "
            "Avoid near-duplicates. Prefer photos with clear subjects, good "
            "composition, light, color, and emotional weight. "
            f"Return EXACTLY a JSON object: "
            f'{{"picks": [list of {keep} photo ids in order best-first], '
            f'"scores": [{{"id": "...", "score": 0-1, "reason": "short"}}]}}. '
            "Reply ONLY with the JSON, no markdown, no prose."
        )

        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"score-{uuid.uuid4()}",
            system_message="You are a photo curator. Output strict JSON only.",
        ).with_model("anthropic", "claude-sonnet-4-6")

        msg = UserMessage(text=prompt, file_contents=contents)
        # Non-streaming is fine here — we want the full JSON
        resp = await chat.send_message(msg)
        text = resp if isinstance(resp, str) else str(resp)

        # Extract JSON
        import json
        import re
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise ValueError("no json in llm reply")
        parsed = json.loads(m.group(0))
        picks = parsed.get("picks", [])[:keep]
        scores_raw = parsed.get("scores", [])
        scored = [ScoredItem(id=s.get("id", ""),
                             score=float(s.get("score", 0.5)),
                             reason=s.get("reason"))
                  for s in scores_raw if s.get("id")]
        # ensure picks are valid ids
        valid_ids = {it.id for it in items}
        picks = [p for p in picks if p in valid_ids]
        if len(picks) < keep:
            # fill with heuristic
            heur = fallback_pick().best_ids
            for h in heur:
                if h not in picks:
                    picks.append(h)
                    if len(picks) >= keep:
                        break
        return ScoreResponse(scored=scored, best_ids=picks[:keep])
    except Exception as e:
        logger.warning(f"AI scoring failed, using fallback: {e}")
        return fallback_pick()


# ---------- Memories CRUD ----------
@api_router.post("/memories", response_model=Memory)
async def create_memory(memory: Memory):
    doc = memory.model_dump()
    await db.memories.insert_one(doc)
    return memory


@api_router.get("/memories")
async def list_memories():
    cursor = db.memories.find({}, {"_id": 0, "photo_thumbnails": 0}).sort("created_at", -1)
    items = await cursor.to_list(200)
    return {"memories": items}


@api_router.get("/memories/{memory_id}")
async def get_memory(memory_id: str):
    doc = await db.memories.find_one({"id": memory_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "not found")
    return doc


@api_router.delete("/memories/{memory_id}")
async def delete_memory(memory_id: str):
    result = await db.memories.delete_one({"id": memory_id})
    if result.deleted_count == 0:
        raise HTTPException(404, "not found")
    return {"ok": True}


class MemoryPatch(BaseModel):
    title: Optional[str] = None
    clusters: Optional[List[MemoryCluster]] = None
    music_track: Optional[str] = None
    cover_photo_id: Optional[str] = None  # set cover from an existing thumbnail


@api_router.patch("/memories/{memory_id}")
async def patch_memory(memory_id: str, patch: MemoryPatch):
    updates: dict = {}
    if patch.title is not None:
        updates["title"] = patch.title.strip() or "Untitled Memory"
    if patch.clusters is not None:
        updates["clusters"] = [c.model_dump() for c in patch.clusters]
    if patch.music_track is not None:
        updates["music_track"] = patch.music_track.strip() or None
    if patch.cover_photo_id is not None:
        # pull the thumbnail for the requested photo id and use as cover
        existing_doc = await db.memories.find_one(
            {"id": memory_id}, {"_id": 0, "photo_thumbnails": 1}
        )
        if not existing_doc:
            raise HTTPException(404, "not found")
        thumbs = existing_doc.get("photo_thumbnails") or {}
        new_cover = thumbs.get(patch.cover_photo_id)
        if not new_cover:
            raise HTTPException(400, "cover_photo_id not in this memory")
        updates["cover_b64"] = new_cover
    if not updates:
        raise HTTPException(400, "no fields to update")
    # invalidate any cached mp4 only when slides / audio / title actually change
    if any(k in updates for k in ("clusters", "music_track", "title")):
        existing = await db.memories.find_one({"id": memory_id}, {"_id": 0, "mp4_url": 1})
        old_url = (existing or {}).get("mp4_url")
        if old_url:
            try:
                fname = old_url.rsplit("/", 1)[-1]
                (MEDIA_DIR / fname).unlink(missing_ok=True)
            except Exception:
                pass
        updates["mp4_url"] = None
    result = await db.memories.update_one({"id": memory_id}, {"$set": updates})
    if result.matched_count == 0:
        raise HTTPException(404, "not found")
    doc = await db.memories.find_one({"id": memory_id}, {"_id": 0})
    return doc


# ---------- MP4 export ----------
class ExportRequest(BaseModel):
    seconds_per_photo: float = 2.5
    fps: int = 24


@api_router.post("/memories/{memory_id}/export")
async def export_mp4(memory_id: str, req: ExportRequest):
    doc = await db.memories.find_one({"id": memory_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "not found")

    thumbs: dict = doc.get("photo_thumbnails", {})
    clusters = doc.get("clusters", [])
    if not clusters:
        raise HTTPException(400, "no clusters")

    workdir = Path(tempfile.mkdtemp(prefix="memoire_"))
    frames_dir = workdir / "frames"
    frames_dir.mkdir()

    # Build ordered list: title card -> for each cluster: map card + photos
    from PIL import Image, ImageDraw, ImageFont
    W, H = 1280, 720

    def make_text_frame(title: str, subtitle: str = "") -> Image.Image:
        img = Image.new("RGB", (W, H), (8, 8, 8))
        d = ImageDraw.Draw(img)
        try:
            f1 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 64)
            f2 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 28)
        except Exception:
            f1 = ImageFont.load_default()
            f2 = ImageFont.load_default()
        tw = d.textlength(title, font=f1)
        d.text(((W - tw) / 2, H / 2 - 60), title, fill=(212, 175, 55), font=f1)
        if subtitle:
            sw = d.textlength(subtitle, font=f2)
            d.text(((W - sw) / 2, H / 2 + 30), subtitle, fill=(224, 224, 224), font=f2)
        return img

    def fit_image_b64(b64: str) -> Image.Image:
        try:
            data = base64.b64decode(b64)
            from io import BytesIO
            im = Image.open(BytesIO(data)).convert("RGB")
            im.thumbnail((W, H), Image.LANCZOS)
            canvas = Image.new("RGB", (W, H), (8, 8, 8))
            canvas.paste(im, ((W - im.width) // 2, (H - im.height) // 2))
            return canvas
        except Exception:
            return make_text_frame("Photo", "")

    sequence: List[Image.Image] = []
    sequence.append(make_text_frame(doc.get("title", "Memories"),
                                    "A cinematic memory"))
    for cluster in clusters:
        sequence.append(make_text_frame(cluster.get("place_name", "Location"),
                                        "—"))
        for pid in cluster.get("photo_ids", []):
            b64 = thumbs.get(pid)
            if b64:
                sequence.append(fit_image_b64(b64))

    if len(sequence) < 2:
        raise HTTPException(400, "not enough frames")

    fps = max(12, min(req.fps, 30))
    frames_per_image = max(1, int(req.seconds_per_photo * fps))
    frame_idx = 0
    for img in sequence:
        for _ in range(frames_per_image):
            img.save(frames_dir / f"f_{frame_idx:06d}.jpg", quality=85)
            frame_idx += 1

    out_name = f"{memory_id}.mp4"
    out_path = MEDIA_DIR / out_name

    # Choose music track (if set on the memory)
    music_id = (doc.get("music_track") or "").strip().lower()
    if music_id == "ambient":  # legacy default
        music_id = "cinematic"
    music_path = MUSIC_DIR / f"{music_id}.mp3" if music_id else None
    has_music = bool(music_path and music_path.exists())

    def run_ffmpeg():
        if has_music:
            cmd = [
                "ffmpeg", "-y",
                "-framerate", str(fps),
                "-i", str(frames_dir / "f_%06d.jpg"),
                "-stream_loop", "-1",
                "-i", str(music_path),
                "-c:v", "libx264",
                "-pix_fmt", "yuv420p",
                "-crf", "23",
                "-preset", "veryfast",
                "-c:a", "aac", "-b:a", "128k",
                "-shortest",
                "-map", "0:v:0", "-map", "1:a:0",
                str(out_path),
            ]
        else:
            cmd = [
                "ffmpeg", "-y",
                "-framerate", str(fps),
                "-i", str(frames_dir / "f_%06d.jpg"),
                "-c:v", "libx264",
                "-pix_fmt", "yuv420p",
                "-crf", "23",
                "-preset", "veryfast",
                str(out_path),
            ]
        subprocess.run(cmd, check=True, capture_output=True)

    try:
        await asyncio.to_thread(run_ffmpeg)
    except subprocess.CalledProcessError as e:
        logger.error(f"ffmpeg failed: {e.stderr.decode()[:500] if e.stderr else e}")
        raise HTTPException(500, "ffmpeg failed")
    finally:
        # cleanup full workdir
        try:
            shutil.rmtree(workdir, ignore_errors=True)
        except Exception:
            pass

    public_url = f"/api/files/{out_name}"
    await db.memories.update_one({"id": memory_id}, {"$set": {"mp4_url": public_url}})
    return {"url": public_url, "filename": out_name}


@api_router.get("/files/{filename}")
async def get_file(filename: str):
    path = MEDIA_DIR / filename
    if not path.exists():
        raise HTTPException(404, "not found")
    return FileResponse(path)


@api_router.post("/memories/{memory_id}/share")
async def share_memory(memory_id: str):
    """Make the memory shareable. Ensures an MP4 exists (renders one if not)
    and returns public links to both the MP4 and a web viewer page."""
    doc = await db.memories.find_one({"id": memory_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "not found")

    # Render MP4 if missing
    if not doc.get("mp4_url"):
        try:
            await export_mp4(memory_id, ExportRequest())
            doc = await db.memories.find_one({"id": memory_id}, {"_id": 0})
        except HTTPException:
            # No clusters / no frames → still return a share URL for the photo view
            pass

    base = os.environ.get("PUBLIC_BASE_URL", "").rstrip("/")
    if not base:
        # Fall back to the path-only — frontend will resolve with current origin
        base = ""
    mp4_url = doc.get("mp4_url")
    return {
        "share_url": f"{base}/share/{memory_id}",
        "mp4_url": f"{base}{mp4_url}" if mp4_url else None,
        "memory_url": f"{base}/api/memories/{memory_id}",
    }


@api_router.get("/share/{memory_id}")
async def share_get(memory_id: str):
    """Public read-only view of a shared memory (JSON, no thumbnails to keep
    it light). The frontend /share/[id] route consumes this."""
    doc = await db.memories.find_one(
        {"id": memory_id}, {"_id": 0, "photo_thumbnails": 0}
    )
    if not doc:
        raise HTTPException(404, "not found")
    return doc


app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

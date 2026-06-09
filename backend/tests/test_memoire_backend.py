"""Memoire backend integration tests covering all endpoints."""
import os
import io
import base64
import time
import uuid
import pytest
import requests
from PIL import Image, ImageDraw

# Use external Expo backend URL for true E2E
BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://travel-memories-ai.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"


def _make_jpeg_b64(seed: int = 0) -> str:
    """Create a real JPEG with visual features (gradients + shapes), not solid color."""
    img = Image.new("RGB", (160, 120), (10 + seed * 7 % 200, 30, 80))
    d = ImageDraw.Draw(img)
    # gradient-ish stripes
    for x in range(0, 160, 8):
        d.line([(x, 0), (x, 120)], fill=((x + seed * 3) % 255, (x * 2) % 255, (255 - x) % 255), width=2)
    d.ellipse((30 + seed, 20, 110 + seed, 90), outline=(255, 255, 0), width=3)
    d.rectangle((10, 10, 50, 50), fill=(200, 50, 50))
    d.text((20, 60), f"P{seed}", fill=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=80)
    return base64.b64encode(buf.getvalue()).decode("ascii")


@pytest.fixture(scope="session")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="session")
def state():
    return {}


# ---------- Health ----------
def test_health(session):
    r = session.get(f"{API}/")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j.get("app") == "memoire"
    assert j.get("ok") is True


def test_cors_headers(session):
    r = session.options(f"{API}/", headers={
        "Origin": "https://example.com",
        "Access-Control-Request-Method": "GET",
    })
    # CORS preflight should reply with access-control-allow-origin
    assert "access-control-allow-origin" in {k.lower() for k in r.headers.keys()}


# ---------- Cluster ----------
def test_cluster_groups_by_gps(session, state):
    now = time.time()
    items = [
        # Paris area (close together <2km)
        {"id": "p1", "lat": 48.8566, "lng": 2.3522, "timestamp": now, "type": "photo"},
        {"id": "p2", "lat": 48.8570, "lng": 2.3530, "timestamp": now + 60, "type": "photo"},
        {"id": "p3", "lat": 48.8580, "lng": 2.3540, "timestamp": now + 120, "type": "photo"},
        # NYC area
        {"id": "n1", "lat": 40.7128, "lng": -74.0060, "timestamp": now + 200, "type": "photo"},
        {"id": "n2", "lat": 40.7138, "lng": -74.0050, "timestamp": now + 260, "type": "photo"},
        # No GPS
        {"id": "x1", "timestamp": now + 300, "type": "photo"},
        {"id": "x2", "timestamp": now + 400, "type": "photo"},
    ]
    r = session.post(f"{API}/cluster", json={"items": items})
    assert r.status_code == 200, r.text
    clusters = r.json().get("clusters", [])
    assert len(clusters) == 3, f"expected 3 clusters, got {len(clusters)}: {clusters}"
    # Validate fields
    for c in clusters:
        assert "id" in c and "item_ids" in c
        assert "start_ts" in c and "end_ts" in c
        assert "lat" in c and "lng" in c
    # find Paris cluster
    paris = next(c for c in clusters if c["lat"] and abs(c["lat"] - 48.857) < 0.1)
    assert set(paris["item_ids"]) == {"p1", "p2", "p3"}
    nyc = next(c for c in clusters if c["lat"] and c["lat"] > 40 and c["lat"] < 41)
    assert set(nyc["item_ids"]) == {"n1", "n2"}
    nogeo = next(c for c in clusters if c["lat"] is None)
    assert set(nogeo["item_ids"]) == {"x1", "x2"}
    state["paris_ids"] = ["p1", "p2", "p3"]


# ---------- Geocode ----------
def test_geocode_paris(session):
    r = session.post(f"{API}/geocode", json={"lat": 48.8566, "lng": 2.3522})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j.get("country") == "France"
    assert "Paris" in (j.get("label") or "")
    # city may be "Paris"
    assert j.get("city") == "Paris" or "Paris" in (j.get("label") or "")


def test_geocode_offgrid_no_crash(session):
    r = session.post(f"{API}/geocode", json={"lat": 0, "lng": 0})
    assert r.status_code == 200, r.text
    j = r.json()
    assert "label" in j and isinstance(j["label"], str) and len(j["label"]) > 0


# ---------- Score ----------
def test_score_with_real_jpegs(session, state):
    items = [
        {"id": "s1", "base64": _make_jpeg_b64(1), "width": 160, "height": 120, "type": "photo"},
        {"id": "s2", "base64": _make_jpeg_b64(2), "width": 160, "height": 120, "type": "photo"},
        {"id": "s3", "base64": _make_jpeg_b64(3), "width": 160, "height": 120, "type": "photo"},
    ]
    r = session.post(f"{API}/score", json={"items": items, "keep": 2}, timeout=90)
    assert r.status_code == 200, r.text
    j = r.json()
    assert "scored" in j and "best_ids" in j
    assert isinstance(j["best_ids"], list)
    assert 1 <= len(j["best_ids"]) <= 2
    valid = {"s1", "s2", "s3"}
    assert all(b in valid for b in j["best_ids"])
    state["score_items"] = items


# ---------- Memories CRUD ----------
def test_create_memory(session, state):
    items = state.get("score_items") or [
        {"id": "s1", "base64": _make_jpeg_b64(1)},
        {"id": "s2", "base64": _make_jpeg_b64(2)},
        {"id": "s3", "base64": _make_jpeg_b64(3)},
    ]
    thumbs = {it["id"]: it["base64"] for it in items}
    payload = {
        "title": "TEST_Paris Trip",
        "clusters": [
            {
                "id": str(uuid.uuid4()),
                "place_name": "Paris, France",
                "lat": 48.8566,
                "lng": 2.3522,
                "photo_ids": [it["id"] for it in items],
                "start_ts": time.time(),
                "end_ts": time.time() + 600,
            }
        ],
        "photo_thumbnails": thumbs,
        "duration_seconds": 12.0,
    }
    r = session.post(f"{API}/memories", json=payload)
    assert r.status_code == 200, r.text
    j = r.json()
    assert "id" in j and j["title"] == "TEST_Paris Trip"
    assert "_id" not in j
    state["memory_id"] = j["id"]


def test_list_memories_excludes_id_and_thumbs(session, state):
    r = session.get(f"{API}/memories")
    assert r.status_code == 200, r.text
    j = r.json()
    assert "memories" in j and isinstance(j["memories"], list)
    found = [m for m in j["memories"] if m.get("id") == state["memory_id"]]
    assert found, "created memory not in list"
    m = found[0]
    assert "_id" not in m, "MongoDB _id leaked"
    assert "photo_thumbnails" not in m, "thumbnails should be excluded in list view"


def test_get_memory_full(session, state):
    r = session.get(f"{API}/memories/{state['memory_id']}")
    assert r.status_code == 200, r.text
    j = r.json()
    assert "_id" not in j
    assert "photo_thumbnails" in j and isinstance(j["photo_thumbnails"], dict)
    assert len(j["photo_thumbnails"]) >= 1
    assert "clusters" in j and len(j["clusters"]) >= 1


# ---------- Export ----------
def test_export_mp4_and_fetch(session, state):
    r = session.post(
        f"{API}/memories/{state['memory_id']}/export",
        json={"seconds_per_photo": 1.5, "fps": 12},
        timeout=120,
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert "url" in j and "filename" in j
    assert j["filename"].endswith(".mp4")
    # Fetch via /api/files/{filename}
    r2 = session.get(f"{API}/files/{j['filename']}", timeout=60)
    assert r2.status_code == 200, r2.text
    assert len(r2.content) > 1000, "mp4 file appears too small"
    state["mp4_filename"] = j["filename"]


# ---------- PATCH /api/memories/{id} ----------
def test_patch_memory_title_and_place_name_clears_mp4(session, state):
    """PATCH with title + clusters should update both, clear mp4_url, exclude _id."""
    mem_id = state["memory_id"]
    # First verify mp4_url is currently set (from previous export test)
    pre = session.get(f"{API}/memories/{mem_id}").json()
    assert pre.get("mp4_url"), "mp4_url should be set after export"
    old_cluster = pre["clusters"][0]
    new_clusters = [{
        "id": old_cluster["id"],
        "place_name": "Lyon, France",
        "lat": old_cluster.get("lat"),
        "lng": old_cluster.get("lng"),
        "photo_ids": old_cluster["photo_ids"],
        "start_ts": old_cluster.get("start_ts"),
        "end_ts": old_cluster.get("end_ts"),
    }]
    r = session.patch(f"{API}/memories/{mem_id}", json={
        "title": "TEST_Lyon Trip",
        "clusters": new_clusters,
    })
    assert r.status_code == 200, r.text
    j = r.json()
    assert "_id" not in j, "MongoDB _id leaked in PATCH response"
    assert j["title"] == "TEST_Lyon Trip"
    assert j["clusters"][0]["place_name"] == "Lyon, France"
    assert j.get("mp4_url") in (None, ""), f"mp4_url should be cleared, got {j.get('mp4_url')}"
    # GET to verify persistence
    g = session.get(f"{API}/memories/{mem_id}").json()
    assert g["title"] == "TEST_Lyon Trip"
    assert g["clusters"][0]["place_name"] == "Lyon, France"
    assert g.get("mp4_url") in (None, "")


def test_patch_memory_partial_title_only(session, state):
    """PATCH with only title should update title (partial update)."""
    mem_id = state["memory_id"]
    pre = session.get(f"{API}/memories/{mem_id}").json()
    old_place = pre["clusters"][0]["place_name"]
    r = session.patch(f"{API}/memories/{mem_id}", json={"title": "TEST_Only Title Update"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["title"] == "TEST_Only Title Update"
    # cluster place_name should be preserved (Lyon from previous test)
    assert j["clusters"][0]["place_name"] == old_place
    assert "_id" not in j


def test_patch_memory_empty_body_returns_400(session, state):
    r = session.patch(f"{API}/memories/{state['memory_id']}", json={})
    assert r.status_code == 400, r.text


def test_patch_memory_nonexistent_returns_404(session):
    r = session.patch(f"{API}/memories/does-not-exist-{uuid.uuid4()}",
                      json={"title": "ghost"})
    assert r.status_code == 404, r.text


def test_patch_memory_empty_title_falls_back(session, state):
    """Empty title string ('') should fall back to 'Untitled Memory'."""
    mem_id = state["memory_id"]
    r = session.patch(f"{API}/memories/{mem_id}", json={"title": ""})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["title"] == "Untitled Memory", f"expected fallback, got {j['title']!r}"
    # Whitespace-only should also fall back
    r2 = session.patch(f"{API}/memories/{mem_id}", json={"title": "   "})
    assert r2.status_code == 200, r2.text
    assert r2.json()["title"] == "Untitled Memory"
    # restore a real title for downstream tests
    session.patch(f"{API}/memories/{mem_id}", json={"title": "TEST_Paris Trip"})


def test_patch_end_to_end_unknown_to_paris_then_export(session):
    """End-to-end: create with 'Unknown Location' -> PATCH to 'Paris, France'
    -> verify GET -> export still works -> delete."""
    items = [
        {"id": "e1", "base64": _make_jpeg_b64(11), "width": 160, "height": 120},
        {"id": "e2", "base64": _make_jpeg_b64(12), "width": 160, "height": 120},
    ]
    thumbs = {it["id"]: it["base64"] for it in items}
    cluster_id = str(uuid.uuid4())
    create_payload = {
        "title": "TEST_E2E Original",
        "clusters": [{
            "id": cluster_id,
            "place_name": "Unknown Location",
            "lat": 48.8566,
            "lng": 2.3522,
            "photo_ids": [it["id"] for it in items],
            "start_ts": time.time(),
            "end_ts": time.time() + 300,
        }],
        "photo_thumbnails": thumbs,
        "duration_seconds": 6.0,
    }
    rc = session.post(f"{API}/memories", json=create_payload)
    assert rc.status_code == 200, rc.text
    mid = rc.json()["id"]

    try:
        # PATCH rename
        rp = session.patch(f"{API}/memories/{mid}", json={
            "title": "TEST_E2E Paris Trip",
            "clusters": [{
                "id": cluster_id,
                "place_name": "Paris, France",
                "lat": 48.8566,
                "lng": 2.3522,
                "photo_ids": [it["id"] for it in items],
                "start_ts": create_payload["clusters"][0]["start_ts"],
                "end_ts": create_payload["clusters"][0]["end_ts"],
            }],
        })
        assert rp.status_code == 200, rp.text
        pj = rp.json()
        assert pj["title"] == "TEST_E2E Paris Trip"
        assert pj["clusters"][0]["place_name"] == "Paris, France"
        assert "_id" not in pj

        # GET verify
        rg = session.get(f"{API}/memories/{mid}")
        gj = rg.json()
        assert gj["title"] == "TEST_E2E Paris Trip"
        assert gj["clusters"][0]["place_name"] == "Paris, France"

        # Export still works post-edit
        rx = session.post(f"{API}/memories/{mid}/export",
                          json={"seconds_per_photo": 1.0, "fps": 12},
                          timeout=120)
        assert rx.status_code == 200, rx.text
        xj = rx.json()
        assert xj["filename"].endswith(".mp4")
        rf = session.get(f"{API}/files/{xj['filename']}", timeout=60)
        assert rf.status_code == 200 and len(rf.content) > 1000
    finally:
        session.delete(f"{API}/memories/{mid}")


# ---------- Iteration 3: Music ----------
def test_list_music(session):
    r = session.get(f"{API}/music")
    assert r.status_code == 200, r.text
    j = r.json()
    assert "tracks" in j
    tracks = j["tracks"]
    assert len(tracks) == 4, f"expected 4 tracks, got {len(tracks)}"
    ids = {t["id"] for t in tracks}
    assert ids == {"cinematic", "joyful", "mellow", "nostalgic"}, f"got {ids}"
    for t in tracks:
        assert "name" in t and "mood" in t and "url" in t
        assert t["url"].startswith("/api/music/")
        assert t["url"].endswith(".mp3")


def test_get_music_file(session):
    r = session.get(f"{API}/music/cinematic.mp3")
    assert r.status_code == 200, r.text
    ct = r.headers.get("content-type", "")
    assert "audio/mpeg" in ct, f"unexpected content-type: {ct}"
    assert len(r.content) > 1000, "mp3 body too small"


def test_get_music_404(session):
    r = session.get(f"{API}/music/nonexistent.mp3")
    assert r.status_code == 404


# ---------- Iteration 3: PATCH music_track ----------
def test_patch_music_track_persists_and_clears_mp4(session, state):
    mem_id = state["memory_id"]
    # First, ensure there's an mp4 to clear by exporting
    rx = session.post(f"{API}/memories/{mem_id}/export",
                      json={"seconds_per_photo": 1.0, "fps": 12}, timeout=120)
    assert rx.status_code == 200, rx.text
    pre = session.get(f"{API}/memories/{mem_id}").json()
    assert pre.get("mp4_url"), "mp4_url should be set after export"

    r = session.patch(f"{API}/memories/{mem_id}", json={"music_track": "joyful"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j.get("music_track") == "joyful"
    assert j.get("mp4_url") in (None, ""), "mp4_url should be cleared on music change"
    assert "_id" not in j
    # GET verifies persistence
    g = session.get(f"{API}/memories/{mem_id}").json()
    assert g.get("music_track") == "joyful"


def test_patch_music_track_empty_stores_null(session, state):
    mem_id = state["memory_id"]
    r = session.patch(f"{API}/memories/{mem_id}", json={"music_track": "   "})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j.get("music_track") in (None, ""), f"expected null/empty, got {j.get('music_track')!r}"
    # Set it back for downstream tests
    session.patch(f"{API}/memories/{mem_id}", json={"music_track": "joyful"})


# ---------- Iteration 3: Share ----------
def test_share_renders_mp4_and_returns_urls(session, state):
    mem_id = state["memory_id"]
    # Ensure mp4 not present
    session.patch(f"{API}/memories/{mem_id}", json={"music_track": "joyful"})
    r = session.post(f"{API}/memories/{mem_id}/share", timeout=180)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j.get("share_url") and j.get("mp4_url") and j.get("memory_url")
    assert j["share_url"].endswith(f"/share/{mem_id}")
    assert j["mp4_url"].endswith(f"/api/files/{mem_id}.mp4")
    state["share_mp4_url"] = j["mp4_url"]


def test_share_idempotent(session, state):
    mem_id = state["memory_id"]
    r1 = session.post(f"{API}/memories/{mem_id}/share", timeout=120).json()
    r2 = session.post(f"{API}/memories/{mem_id}/share", timeout=120).json()
    assert r1["share_url"] == r2["share_url"]
    assert r1["mp4_url"] == r2["mp4_url"]


def test_share_nonexistent_404(session):
    r = session.post(f"{API}/memories/does-not-exist-{uuid.uuid4()}/share")
    assert r.status_code == 404


def test_share_get_returns_memory_without_thumbnails(session, state):
    mem_id = state["memory_id"]
    r = session.get(f"{API}/share/{mem_id}")
    assert r.status_code == 200, r.text
    j = r.json()
    assert "_id" not in j
    assert "photo_thumbnails" not in j
    assert "title" in j
    assert "clusters" in j
    assert "music_track" in j
    assert "mp4_url" in j


def test_share_get_nonexistent_404(session):
    r = session.get(f"{API}/share/does-not-exist-{uuid.uuid4()}")
    assert r.status_code == 404


# ---------- Iteration 3: E2E MP4 with music ----------
def test_e2e_mp4_with_music(session):
    """Create memory with music_track='joyful' + 1 cluster + 1 photo, share,
    then fetch the MP4 and verify it's > 5KB and (if ffprobe is available)
    has an aac audio stream."""
    photo_b64 = _make_jpeg_b64(42)
    cluster_id = str(uuid.uuid4())
    payload = {
        "title": "TEST_E2E Music Memory",
        "clusters": [{
            "id": cluster_id,
            "place_name": "Paris, France",
            "lat": 48.8566,
            "lng": 2.3522,
            "photo_ids": ["m1"],
            "start_ts": time.time(),
            "end_ts": time.time() + 60,
        }],
        "photo_thumbnails": {"m1": photo_b64},
        "music_track": "joyful",
        "duration_seconds": 3.0,
    }
    rc = session.post(f"{API}/memories", json=payload)
    assert rc.status_code == 200, rc.text
    mid = rc.json()["id"]
    try:
        rs = session.post(f"{API}/memories/{mid}/share", timeout=180)
        assert rs.status_code == 200, rs.text
        sj = rs.json()
        assert sj.get("mp4_url")
        # Fetch the MP4
        rf = session.get(f"{API}/files/{mid}.mp4", timeout=60)
        assert rf.status_code == 200
        ct = rf.headers.get("content-type", "")
        assert "video/mp4" in ct or "application/octet-stream" in ct, f"unexpected ct: {ct}"
        assert len(rf.content) > 5 * 1024, f"mp4 too small: {len(rf.content)} bytes"
        # ffprobe — assert aac audio stream is present
        import shutil as _sh
        import subprocess as _sp
        import tempfile as _tf
        if _sh.which("ffprobe"):
            with _tf.NamedTemporaryFile(suffix=".mp4", delete=False) as tf:
                tf.write(rf.content)
                tf.flush()
                probe = _sp.run(
                    ["ffprobe", "-v", "error", "-show_entries",
                     "stream=codec_type,codec_name", "-of", "default=nw=1",
                     tf.name],
                    capture_output=True, text=True, timeout=30,
                )
                out = probe.stdout
                assert "codec_type=audio" in out, f"no audio stream: {out}"
                assert "aac" in out.lower(), f"no aac codec: {out}"
    finally:
        session.delete(f"{API}/memories/{mid}")


# ---------- Delete ----------
def test_delete_memory(session, state):
    r = session.delete(f"{API}/memories/{state['memory_id']}")
    assert r.status_code == 200, r.text
    assert r.json().get("ok") is True
    r2 = session.get(f"{API}/memories/{state['memory_id']}")
    assert r2.status_code == 404


def test_delete_nonexistent_returns_404(session):
    r = session.delete(f"{API}/memories/does-not-exist-{uuid.uuid4()}")
    assert r.status_code == 404


# ---------- Iteration 4: Custom music upload ----------
# Helper: path to a small real mp3 we can re-use as the upload source
_BUNDLED_MP3 = "/app/backend/_media/music/cinematic.mp3"


def _upload_custom_mp3(session, name: str = "TEST_my_song") -> dict:
    """Upload the bundled cinematic.mp3 as a custom track. Returns response json."""
    with open(_BUNDLED_MP3, "rb") as f:
        files = {"file": ("my_song.mp3", f, "audio/mpeg")}
        data = {"name": name}
        # Use a fresh session: requests Session has Content-Type=application/json
        # set globally which interferes with multipart; use raw requests.post.
        r = requests.post(f"{API}/music/upload", files=files, data=data, timeout=60)
    return r


def test_list_music_has_custom_field(session):
    """Every bundled track now includes custom=False boolean."""
    r = session.get(f"{API}/music")
    assert r.status_code == 200, r.text
    tracks = r.json()["tracks"]
    bundled = [t for t in tracks if t["id"] in {"cinematic", "joyful", "mellow", "nostalgic"}]
    assert len(bundled) == 4
    for t in bundled:
        assert "custom" in t, f"missing 'custom' on {t['id']}"
        assert t["custom"] is False, f"bundled {t['id']} should have custom=False"


def test_upload_custom_music_roundtrip(session, state):
    """Upload mp3 -> appears in list with custom=True -> file fetchable."""
    r = _upload_custom_mp3(session, "TEST_roundtrip")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["id"].startswith("custom_"), f"id missing prefix: {j['id']}"
    assert j["name"] == "TEST_roundtrip"
    assert j["filename"] == "my_song.mp3"
    assert j["url"] == f"/api/music/{j['id']}.mp3"
    assert j["custom"] is True
    assert j["mood"] == "Your upload"
    track_id = j["id"]
    state["custom_track_id"] = track_id

    # GET /api/music includes the uploaded track with custom=True
    lr = session.get(f"{API}/music")
    assert lr.status_code == 200
    tracks = lr.json()["tracks"]
    matches = [t for t in tracks if t["id"] == track_id]
    assert matches, f"uploaded track {track_id} missing from list"
    assert matches[0]["custom"] is True
    assert matches[0]["name"] == "TEST_roundtrip"

    # GET /api/music/{id}.mp3 returns 200 audio/mpeg
    fr = session.get(f"{API}/music/{track_id}.mp3", timeout=30)
    assert fr.status_code == 200
    assert "audio/mpeg" in fr.headers.get("content-type", "")
    assert len(fr.content) > 1000


def test_upload_rejects_non_audio_content_type():
    """Posting a text/plain file should return 400."""
    files = {"file": ("hack.txt", b"this is not audio", "text/plain")}
    r = requests.post(f"{API}/music/upload", files=files, timeout=30)
    assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text}"


def test_upload_rejects_empty_file():
    """Empty body should return 400."""
    files = {"file": ("empty.mp3", b"", "audio/mpeg")}
    r = requests.post(f"{API}/music/upload", files=files, timeout=30)
    assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text}"


def test_delete_bundled_track_returns_400(session):
    """Only custom tracks are deletable — bundled 'cinematic' -> 400."""
    r = session.delete(f"{API}/music/cinematic")
    assert r.status_code == 400, r.text
    # And bundled file still works
    fr = session.get(f"{API}/music/cinematic.mp3")
    assert fr.status_code == 200


def test_delete_custom_nonexistent_returns_404(session):
    r = session.delete(f"{API}/music/custom_nonexistent")
    assert r.status_code == 404, r.text


def test_delete_custom_music_removes_file_and_is_idempotent(session, state):
    """Delete the custom track uploaded earlier and verify cleanup + idempotency."""
    track_id = state.get("custom_track_id")
    if not track_id:
        # Upload a fresh one for this test if previous didn't set state
        up = _upload_custom_mp3(session, "TEST_to_delete")
        assert up.status_code == 200
        track_id = up.json()["id"]

    # First delete -> ok
    r = session.delete(f"{API}/music/{track_id}")
    assert r.status_code == 200, r.text
    assert r.json().get("ok") is True

    # Track removed from listing
    lr = session.get(f"{API}/music")
    assert lr.status_code == 200
    assert not any(t["id"] == track_id for t in lr.json()["tracks"])

    # File no longer fetchable
    fr = session.get(f"{API}/music/{track_id}.mp3")
    assert fr.status_code == 404

    # Idempotency — second delete returns 404
    r2 = session.delete(f"{API}/music/{track_id}")
    assert r2.status_code == 404
    state.pop("custom_track_id", None)


# ---------- Iteration 5: cover_photo_id picker ----------
def _create_memory_with_thumbs(session, thumbs: dict, title: str = "TEST_Cover Memory") -> str:
    """Helper: create a memory with given photo_thumbnails dict; return memory id."""
    payload = {
        "title": title,
        "clusters": [{
            "id": str(uuid.uuid4()),
            "place_name": "Paris, France",
            "lat": 48.8566,
            "lng": 2.3522,
            "photo_ids": list(thumbs.keys()),
            "start_ts": time.time(),
            "end_ts": time.time() + 60,
        }],
        "photo_thumbnails": thumbs,
        "duration_seconds": 3.0,
        "cover_b64": next(iter(thumbs.values())),
    }
    r = session.post(f"{API}/memories", json=payload)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_patch_cover_photo_id_updates_cover_and_preserves_mp4(session):
    """PATCH cover_photo_id='p2' -> cover_b64 becomes thumbnails['p2'].
    Since only the cover changed, the rendered mp4_url MUST remain intact
    (cache invalidation rules narrowed in iteration 5)."""
    thumbs = {"p1": "AAA", "p2": "BBB"}
    mid = _create_memory_with_thumbs(session, thumbs, "TEST_Cover Preserve MP4")
    try:
        # Seed a fake mp4_url directly via PATCH-then-export is heavy; we use
        # the share/export flow with real thumbs to bake a real mp4 url. But
        # "AAA"/"BBB" aren't valid b64 images for ffmpeg, so substitute real
        # thumbs first via update, run export, then PATCH to fake b64 for the
        # cover-only test. Simpler: just use _make_jpeg_b64 for thumbs so the
        # export works.
        pass
    finally:
        session.delete(f"{API}/memories/{mid}")

    # Real run with valid JPEG thumbs so we can export an mp4
    real_thumbs = {"p1": _make_jpeg_b64(101), "p2": _make_jpeg_b64(102)}
    mid = _create_memory_with_thumbs(session, real_thumbs, "TEST_Cover Preserve MP4")
    try:
        # Render an mp4 so mp4_url is set
        rx = session.post(f"{API}/memories/{mid}/export",
                          json={"seconds_per_photo": 1.0, "fps": 12}, timeout=120)
        assert rx.status_code == 200, rx.text
        pre = session.get(f"{API}/memories/{mid}").json()
        old_mp4 = pre.get("mp4_url")
        assert old_mp4, "mp4_url should be set after export"
        old_cover = pre.get("cover_b64")

        # PATCH cover only
        r = session.patch(f"{API}/memories/{mid}", json={"cover_photo_id": "p2"})
        assert r.status_code == 200, r.text
        j = r.json()
        assert "_id" not in j
        assert j.get("cover_b64") == real_thumbs["p2"], "cover_b64 should match p2 thumbnail"
        assert j.get("cover_b64") != old_cover, "cover should have changed (was p1)"
        # mp4 must be preserved
        assert j.get("mp4_url") == old_mp4, \
            f"mp4_url should be preserved on cover-only change, got {j.get('mp4_url')!r}"

        # GET verifies persistence
        g = session.get(f"{API}/memories/{mid}").json()
        assert g.get("cover_b64") == real_thumbs["p2"]
        assert g.get("mp4_url") == old_mp4
    finally:
        session.delete(f"{API}/memories/{mid}")


def test_patch_cover_photo_id_with_raw_bytes():
    """Spec-mandated case: thumbnails {'p1':'AAA','p2':'BBB'} + PATCH cover_photo_id='p2'
    -> cover_b64 must be 'BBB' (exact match)."""
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    thumbs = {"p1": "AAA", "p2": "BBB"}
    mid = _create_memory_with_thumbs(s, thumbs, "TEST_Cover Raw Bytes")
    try:
        r = s.patch(f"{API}/memories/{mid}", json={"cover_photo_id": "p2"})
        assert r.status_code == 200, r.text
        j = r.json()
        assert j.get("cover_b64") == "BBB", f"expected cover_b64=='BBB', got {j.get('cover_b64')!r}"
        # No mp4 was rendered, so mp4_url should be None/absent — and unchanged
        assert j.get("mp4_url") in (None, ""), j.get("mp4_url")
    finally:
        s.delete(f"{API}/memories/{mid}")


def test_patch_cover_photo_id_invalid_returns_400(session):
    """cover_photo_id pointing to non-existent thumbnail -> 400."""
    thumbs = {"p1": "AAA", "p2": "BBB"}
    mid = _create_memory_with_thumbs(session, thumbs, "TEST_Cover Invalid")
    try:
        r = session.patch(f"{API}/memories/{mid}",
                          json={"cover_photo_id": "nonexistent_id"})
        assert r.status_code == 400, r.text
        # Verify cover_b64 not changed
        g = session.get(f"{API}/memories/{mid}").json()
        assert g.get("cover_b64") == "AAA", "cover should not have changed on 400"
    finally:
        session.delete(f"{API}/memories/{mid}")


def test_patch_cover_photo_id_nonexistent_memory_returns_404(session):
    r = session.patch(f"{API}/memories/does-not-exist-{uuid.uuid4()}",
                      json={"cover_photo_id": "p1"})
    assert r.status_code == 404, r.text


def test_patch_title_and_cover_together_updates_both_and_clears_mp4(session):
    """PATCH {title: 'X', cover_photo_id: 'p2'} -> BOTH title AND cover_b64 update.
    Because title also changed, mp4_url SHOULD be cleared."""
    real_thumbs = {"p1": _make_jpeg_b64(201), "p2": _make_jpeg_b64(202)}
    mid = _create_memory_with_thumbs(session, real_thumbs, "TEST_Combo Original")
    try:
        # Render an mp4 first
        rx = session.post(f"{API}/memories/{mid}/export",
                          json={"seconds_per_photo": 1.0, "fps": 12}, timeout=120)
        assert rx.status_code == 200, rx.text
        pre = session.get(f"{API}/memories/{mid}").json()
        assert pre.get("mp4_url"), "mp4_url should be set after export"

        # Combined PATCH
        r = session.patch(f"{API}/memories/{mid}", json={
            "title": "TEST_Combo Updated",
            "cover_photo_id": "p2",
        })
        assert r.status_code == 200, r.text
        j = r.json()
        assert "_id" not in j
        assert j.get("title") == "TEST_Combo Updated"
        assert j.get("cover_b64") == real_thumbs["p2"], "cover_b64 should match p2"
        # mp4 should be cleared because title changed
        assert j.get("mp4_url") in (None, ""), \
            f"mp4_url should be cleared when title changes, got {j.get('mp4_url')!r}"

        # GET verifies
        g = session.get(f"{API}/memories/{mid}").json()
        assert g.get("title") == "TEST_Combo Updated"
        assert g.get("cover_b64") == real_thumbs["p2"]
        assert g.get("mp4_url") in (None, "")
    finally:
        session.delete(f"{API}/memories/{mid}")


def test_e2e_custom_music_baked_into_mp4(session):
    """Upload custom mp3 -> create memory using it -> share -> ffprobe aac stream
    -> cleanup."""
    # 1) Upload
    up = _upload_custom_mp3(session, "TEST_e2e_custom")
    assert up.status_code == 200, up.text
    track_id = up.json()["id"]

    photo_b64 = _make_jpeg_b64(77)
    cluster_id = str(uuid.uuid4())
    mem_id = None
    try:
        # 2) Create memory referencing the custom track
        payload = {
            "title": "TEST_E2E Custom Music",
            "clusters": [{
                "id": cluster_id,
                "place_name": "Paris, France",
                "lat": 48.8566,
                "lng": 2.3522,
                "photo_ids": ["c1"],
                "start_ts": time.time(),
                "end_ts": time.time() + 60,
            }],
            "photo_thumbnails": {"c1": photo_b64},
            "music_track": track_id,
            "duration_seconds": 3.0,
        }
        rc = session.post(f"{API}/memories", json=payload)
        assert rc.status_code == 200, rc.text
        mem_id = rc.json()["id"]
        assert rc.json().get("music_track") == track_id

        # 3) Share -> renders MP4 with custom music
        rs = session.post(f"{API}/memories/{mem_id}/share", timeout=180)
        assert rs.status_code == 200, rs.text
        sj = rs.json()
        assert sj.get("mp4_url", "").endswith(f"/api/files/{mem_id}.mp4")

        # 4) Fetch + ffprobe — aac audio stream present
        rf = session.get(f"{API}/files/{mem_id}.mp4", timeout=60)
        assert rf.status_code == 200
        assert len(rf.content) > 5 * 1024
        import shutil as _sh
        import subprocess as _sp
        import tempfile as _tf
        assert _sh.which("ffprobe"), "ffprobe required for this test"
        with _tf.NamedTemporaryFile(suffix=".mp4", delete=False) as tf:
            tf.write(rf.content)
            tf.flush()
            probe = _sp.run(
                ["ffprobe", "-v", "error", "-show_entries",
                 "stream=codec_type,codec_name", "-of", "default=nw=1",
                 tf.name],
                capture_output=True, text=True, timeout=30,
            )
            out = probe.stdout
            assert "codec_type=audio" in out, f"no audio stream: {out}"
            assert "aac" in out.lower(), f"no aac codec: {out}"
    finally:
        # 5) Cleanup memory and custom track
        if mem_id:
            session.delete(f"{API}/memories/{mem_id}")
        session.delete(f"{API}/music/{track_id}")

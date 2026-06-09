# Memoire — Cinematic Memory Video App

## Vision
Like iOS Memories, but better: pick a holiday's photos & videos, the app auto-clusters them by GPS + time, deduplicates similar shots, picks the best frames with AI, and plays back a cinematic film with animated map slides between each location.

## Stack
- **Frontend:** Expo SDK 54 (React Native), expo-router (stack), expo-image-picker, expo-location, expo-audio, expo-video, expo-clipboard, expo-sharing, expo-file-system, react-native-reanimated (Ken Burns + transitions), react-native-draggable-flatlist (drag-to-reorder), expo-blur, expo-linear-gradient, expo-image.
- **Backend:** FastAPI + Motor (MongoDB), httpx (Nominatim reverse geocoding), emergentintegrations (Claude Sonnet 4.6 vision), ffmpeg + Pillow for MP4 export with baked-in music.
- **AI:** Claude Sonnet 4.6 via Emergent LLM key — ranks photos in each cluster for diversity, composition and emotional weight; falls back to a resolution-based heuristic.
- **Theme:** Design-agent "6 Glass / Luxe DARK" — Deep Obsidian (#080808) + Antique Gold (#D4AF37). Serif display for hero text.

## Flow
1. **Library (`/`)** — cinematic hero, list of saved memory films, gold "Create Memory" FAB.
2. **Picker (`/picker`)** — multi-select photos/videos from gallery with EXIF GPS + timestamp, 3-col grid, glass footer CTA.
3. **Clustering (`/clustering`)** — calls `/api/cluster` (haversine + time gap), `/api/score` (Claude vision picks best 4), `/api/geocode` (Nominatim → city, country). Editable memory title; per-cluster editable place name (tap to rename when GPS gives "Unknown"). **Soundtrack picker** (4 bundled moods + upload your own MP3, tap-to-preview). **Drag-to-reorder photos** within each cluster (long-press a thumb). **Up/down arrows** on each cluster header reorder the entire location in the timeline.
4. **Player (`/player`)** — full-screen cinematic playback with title slide → animated map zoom-in → Ken Burns photos + place labels. **Background music loops** through the chosen track. Tap to reveal glass controls: close, progress dots, restart, **edit** (rename title/locations, **pick the library cover photo** from a horizontal strip of all photos in the memory), play/pause, download MP4, **share link** (copies the public share URL + opens OS share sheet).
5. **MP4 Export** — backend renders title card + map cards + photos via Pillow, then muxes the chosen music track (bundled OR uploaded) in with ffmpeg (`-stream_loop -1 -shortest -c:a aac`).
6. **Public Share Page (`/share/[id]`)** — web-friendly read-only viewer; auto-plays the MP4 with native controls. "Open App" CTA. Powered by `GET /api/share/{id}` which excludes thumbnails for a lighter payload.

## Backend API (all under `/api`)
- `POST /cluster` — group items by GPS (≤2km) + time gap (≤24h)
- `POST /score` — Claude vision ranks photos in a cluster, picks N best
- `POST /geocode` — reverse geocode via OSM Nominatim
- `GET /music`, `GET /music/{file}` — bundled royalty-free tracks (generated at startup)
- `POST /memories`, `GET /memories`, `GET /memories/{id}`, `PATCH /memories/{id}`, `DELETE /memories/{id}` — title / clusters / music_track partial updates; mp4_url + cached MP4 invalidated on change
- `POST /memories/{id}/export` — ffmpeg MP4 composition (music baked in)
- `POST /memories/{id}/share` — ensures MP4 exists, returns public share + mp4 + memory urls
- `GET /share/{id}` — public, lightweight (no thumbnails)
- `GET /files/{filename}` — serve generated MP4

## Testing
- **37/37** backend tests pass (`/app/backend/tests/test_memoire_backend.py`). Includes ffprobe verification that the MP4 contains a real AAC audio stream (both bundled and custom-uploaded music).

## Smart enhancement
The share-link feature is the growth loop: a recipient gets a beautiful auto-playing memory video without installing anything, then sees a gold "Open App" CTA — turning every shared memory into a viral acquisition surface.
turning every shared memory into a viral acquisition surface.

# Memoire — Cinematic Memory Video App

## Vision
Like iOS Memories, but better: pick a holiday's photos & videos, the app auto-clusters them by GPS + time, deduplicates similar shots, picks the best frames with AI, and plays back a cinematic film with animated map slides between each location.

## Stack
- **Frontend:** Expo SDK 54 (React Native), expo-router (stack), expo-image-picker, expo-location, react-native-reanimated (Ken Burns + transitions), expo-blur, expo-linear-gradient, expo-image, expo-sharing, expo-file-system.
- **Backend:** FastAPI + Motor (MongoDB), httpx (Nominatim reverse geocoding), emergentintegrations (Claude Sonnet 4.6 vision), ffmpeg + Pillow for MP4 export.
- **AI:** Claude Sonnet 4.6 via Emergent LLM key — ranks photos in each cluster for diversity, composition and emotional weight; falls back to a resolution-based heuristic.
- **Theme:** Design-agent personality "6 Glass / Luxe DARK" — Deep Obsidian (#080808) + Antique Gold (#D4AF37). Serif display (Cormorant Garamond stand-in), Geist for UI.

## Flow
1. **Library (`/`)** — cinematic hero, list of saved memory films, gold "Create Memory" FAB.
2. **Picker (`/picker`)** — multi-select photos & videos from gallery (with EXIF GPS + timestamp), 3-column edge-to-edge grid, gold checkmarks, glass footer CTA.
3. **Clustering (`/clustering`)** — calls `/api/cluster` (haversine + time gap), `/api/score` (Claude vision picks best 4 per location), `/api/geocode` (OSM Nominatim → city, country). Shows each location as a card with map header + horizontal best-shots row.
4. **Player (`/player`)** — full-screen cinematic playback: title slide → animated map zoom-in per cluster (place name, coords, gold pin pulse) → Ken Burns on each photo with location label. Tap to reveal glass top/bottom controls (close, play/pause, restart, share/export).
5. **MP4 Export** — backend uses Pillow + ffmpeg to render real MP4 (title card + map cards + photos) downloadable + shareable via `expo-sharing`.

## Backend API (all under `/api`)
- `POST /cluster` — group items by GPS proximity (≤2km) + time gap (≤24h).
- `POST /score` — Claude vision ranks photos in a cluster, picks N best.
- `POST /geocode` — reverse geocode via OSM Nominatim.
- `POST /memories`, `GET /memories`, `GET /memories/{id}`, `DELETE /memories/{id}`.
- `POST /memories/{id}/export` — ffmpeg MP4 composition.
- `GET /files/{filename}` — serve generated MP4.

## Smart enhancement
A clean upsell loop: the export & share button surfaces only after the in-app film completes a play-through. This drives the moment of delight → share virality, the primary growth engine for a memory app.

import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  Dimensions,
  Modal,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Image } from "expo-image";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSequence,
  withDelay,
  Easing,
  cancelAnimation,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";
import { BlurView } from "expo-blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import * as Clipboard from "expo-clipboard";
import { useAudioPlayer } from "expo-audio";

import { API, BACKEND_URL, colors, fonts, heroImages, radius, spacing } from "@/src/theme";

const { width: SW, height: SH } = Dimensions.get("window");

type Slide =
  | { kind: "title"; title: string; subtitle: string }
  | { kind: "map"; place: string; lat?: number; lng?: number; index: number }
  | { kind: "photo"; uri: string; place: string };

type Memory = {
  id: string;
  title: string;
  clusters: { id: string; place_name: string; lat?: number; lng?: number; photo_ids: string[] }[];
  photo_thumbnails: Record<string, string>;
  music_track?: string | null;
  mp4_url?: string;
};

const PHOTO_MS = 3500;
const MAP_MS = 3000;
const TITLE_MS = 3000;

export default function PlayerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [memory, setMemory] = useState<Memory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [shareLinkToast, setShareLinkToast] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Background music
  const musicUrl =
    memory?.music_track && memory.music_track !== "ambient"
      ? `${BACKEND_URL}/api/music/${memory.music_track}.mp3`
      : null;
  const musicPlayer = useAudioPlayer(musicUrl);

  useEffect(() => {
    if (!musicPlayer) return;
    try {
      musicPlayer.loop = true;
      musicPlayer.volume = 0.7;
      if (playing && musicUrl) {
        musicPlayer.play();
      } else {
        musicPlayer.pause();
      }
    } catch {}
  }, [playing, musicPlayer, musicUrl]);

  useEffect(() => {
    fetch(`${API}/memories/${id}`)
      .then((r) => r.json())
      .then((m) => {
        setMemory(m);
        if (m?.mp4_url) setExportUrl(m.mp4_url);
      })
      .catch((e) => setError(String(e)));
  }, [id]);

  const slides = useMemo<Slide[]>(() => {
    if (!memory) return [];
    const out: Slide[] = [];
    const subtitlePlaces = memory.clusters
      .map((c) => (c.place_name || "").split(",")[0])
      .filter(Boolean)
      .slice(0, 3)
      .join(" · ");
    out.push({ kind: "title", title: memory.title, subtitle: subtitlePlaces });
    memory.clusters.forEach((c, i) => {
      out.push({ kind: "map", place: c.place_name, lat: c.lat, lng: c.lng, index: i + 1 });
      c.photo_ids.forEach((pid) => {
        const b64 = memory.photo_thumbnails[pid];
        if (b64) {
          out.push({
            kind: "photo",
            uri: `data:image/jpeg;base64,${b64}`,
            place: c.place_name,
          });
        }
      });
    });
    return out;
  }, [memory]);

  const advance = useCallback(() => {
    setIdx((i) => (i + 1 >= slides.length ? 0 : i + 1));
  }, [slides.length]);

  useEffect(() => {
    if (!playing || slides.length === 0) return;
    const slide = slides[idx];
    const dur =
      slide?.kind === "photo" ? PHOTO_MS : slide?.kind === "map" ? MAP_MS : TITLE_MS;
    timerRef.current = setTimeout(advance, dur);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [idx, playing, slides, advance]);

  // Auto-hide controls
  useEffect(() => {
    if (!controlsVisible) return;
    const t = setTimeout(() => setControlsVisible(false), 4000);
    return () => clearTimeout(t);
  }, [controlsVisible, idx]);

  const onTap = () => setControlsVisible((v) => !v);

  const togglePlay = () => setPlaying((p) => !p);

  const restart = () => {
    setIdx(0);
    setPlaying(true);
  };

  const exportMp4 = async () => {
    if (!memory) return;
    setExporting(true);
    try {
      const r = await fetch(`${API}/memories/${memory.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds_per_photo: 2.5, fps: 24 }),
      });
      const j = await r.json();
      if (j.url) {
        setExportUrl(j.url);
      }
    } catch (e) {
      console.warn("export", e);
    } finally {
      setExporting(false);
    }
  };

  const shareMp4 = async () => {
    if (!exportUrl || !memory) return;
    try {
      const remote = `${BACKEND_URL}${exportUrl}`;
      const local = `${FileSystem.cacheDirectory}${memory.id}.mp4`;
      const dl = await FileSystem.downloadAsync(remote, local);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(dl.uri, { mimeType: "video/mp4" });
      }
    } catch (e) {
      console.warn("share", e);
    }
  };

  const shareLink = async () => {
    if (!memory) return;
    try {
      const r = await fetch(`${API}/memories/${memory.id}/share`, { method: "POST" });
      const j = await r.json();
      const url = `${BACKEND_URL}${j.share_url || `/share/${memory.id}`}`;
      await Clipboard.setStringAsync(url);
      setShareLinkToast("Link copied to clipboard");
      setTimeout(() => setShareLinkToast(null), 2500);
      if (j.mp4_url && !exportUrl) {
        setExportUrl(j.mp4_url);
      }
      // Also offer OS share sheet
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(url, { dialogTitle: memory.title });
      }
    } catch (e) {
      console.warn("share link", e);
    }
  };

  const saveEdits = async (
    newTitle: string,
    newPlaceNames: Record<string, string>,
    newCoverId?: string | null
  ) => {
    if (!memory) return;
    const newClusters = memory.clusters.map((c) => ({
      ...c,
      place_name: newPlaceNames[c.id] ?? c.place_name,
    }));
    try {
      const body: any = { title: newTitle, clusters: newClusters };
      if (newCoverId) body.cover_photo_id = newCoverId;
      const r = await fetch(`${API}/memories/${memory.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const updated = await r.json();
      // preserve photo_thumbnails on client
      setMemory({ ...memory, ...updated, photo_thumbnails: memory.photo_thumbnails });
      setExportUrl(null);
      setEditing(false);
      setIdx(0);
      setPlaying(true);
    } catch (e) {
      console.warn("patch", e);
    }
  };

  if (error)
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Failed to load memory</Text>
      </View>
    );

  if (!memory || slides.length === 0)
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );

  const slide = slides[idx];

  return (
    <Pressable onPress={onTap} style={styles.root} testID="player-screen">
      <SlideView slide={slide} idx={idx} playing={playing} />

      {/* Top + bottom controls */}
      {controlsVisible && (
        <>
          <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
            <Pressable onPress={() => router.back()} style={styles.glassBtn} testID="player-close-btn">
              <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
              <Ionicons name="close" size={20} color={colors.onSurface} />
            </Pressable>
            <View style={styles.progressWrap}>
              {slides.map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.progressDot,
                    i === idx && styles.progressDotActive,
                    i < idx && { backgroundColor: colors.brandSecondary },
                  ]}
                />
              ))}
            </View>
            <View style={styles.glassBtn}>
              <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
              <Text style={styles.counter}>
                {idx + 1}/{slides.length}
              </Text>
            </View>
          </View>

          <View style={[styles.bottomBar, { paddingBottom: insets.bottom + spacing.lg }]}>
            <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
            <LinearGradient
              colors={["transparent", "rgba(8,8,8,0.85)"]}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.controlsRow}>
              <Pressable onPress={restart} style={styles.ctrlBtn} testID="player-restart-btn">
                <Ionicons name="play-skip-back" size={20} color={colors.onSurface} />
              </Pressable>
              <Pressable
                onPress={() => {
                  setPlaying(false);
                  setEditing(true);
                }}
                style={styles.ctrlBtn}
                testID="player-edit-btn"
              >
                <Ionicons name="create-outline" size={20} color={colors.onSurface} />
              </Pressable>
              <Pressable onPress={togglePlay} style={styles.playBtn} testID="player-playpause-btn">
                <Ionicons
                  name={playing ? "pause" : "play"}
                  size={28}
                  color={colors.onBrand}
                />
              </Pressable>

              {exportUrl ? (
                <Pressable onPress={shareMp4} style={styles.ctrlBtn} testID="player-share-btn">
                  <Ionicons name="share-outline" size={20} color={colors.brand} />
                </Pressable>
              ) : (
                <Pressable
                  onPress={exportMp4}
                  style={styles.ctrlBtn}
                  disabled={exporting}
                  testID="player-export-btn"
                >
                  {exporting ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : (
                    <Ionicons name="download-outline" size={20} color={colors.brand} />
                  )}
                </Pressable>
              )}
              <Pressable onPress={shareLink} style={styles.ctrlBtn} testID="player-link-btn">
                <Ionicons name="link-outline" size={20} color={colors.brand} />
              </Pressable>
            </View>
            <Text style={styles.titleSm}>
              {memory.music_track && memory.music_track !== "ambient"
                ? `🎵 ${memory.music_track.toUpperCase()}  ·  ${memory.title}`
                : memory.title}
            </Text>
          </View>
        </>
      )}

      {shareLinkToast && (
        <View style={[styles.toast, { bottom: insets.bottom + 180 }]} pointerEvents="none">
          <Ionicons name="checkmark-circle" size={16} color={colors.brand} />
          <Text style={styles.toastText}>{shareLinkToast}</Text>
        </View>
      )}

      <EditSheet
        visible={editing}
        memory={memory}
        onClose={() => setEditing(false)}
        onSave={saveEdits}
      />
    </Pressable>
  );
}

function EditSheet({
  visible,
  memory,
  onClose,
  onSave,
}: {
  visible: boolean;
  memory: Memory;
  onClose: () => void;
  onSave: (title: string, placeNames: Record<string, string>, coverId?: string | null) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(memory.title);
  const [names, setNames] = useState<Record<string, string>>({});
  const [coverId, setCoverId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // All best-shot photo ids across clusters (these are the photos available
  // in photo_thumbnails). Order matches the playback order.
  const allPhotoIds = React.useMemo(() => {
    const ids: string[] = [];
    memory.clusters.forEach((c) => c.photo_ids.forEach((p) => ids.push(p)));
    return ids.filter((id) => memory.photo_thumbnails?.[id]);
  }, [memory]);

  useEffect(() => {
    if (visible) {
      setTitle(memory.title);
      const m: Record<string, string> = {};
      memory.clusters.forEach((c) => (m[c.id] = c.place_name));
      setNames(m);
      setCoverId(null); // null = unchanged
    }
  }, [visible, memory]);

  const submit = async () => {
    setSaving(true);
    try {
      await onSave(title.trim() || "Untitled Memory", names, coverId);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      testID="edit-sheet"
    >
      <Pressable style={editStyles.backdrop} onPress={onClose} />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={editStyles.sheetWrap}
      >
        <View style={[editStyles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={editStyles.grabber} />
          <View style={editStyles.headerRow}>
            <Text style={editStyles.heading}>Edit Memory</Text>
            <Pressable onPress={onClose} testID="edit-close-btn">
              <Ionicons name="close" size={22} color={colors.onSurfaceTertiary} />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: spacing.lg }}
            showsVerticalScrollIndicator={false}
          >
            <Text style={editStyles.label}>TITLE</Text>
            <TextInput
              testID="edit-title-input"
              value={title}
              onChangeText={setTitle}
              style={editStyles.titleInput}
              placeholder="Untitled Memory"
              placeholderTextColor={colors.onSurfaceTertiary}
            />

            {allPhotoIds.length > 0 && (
              <>
                <Text style={[editStyles.label, { marginTop: spacing.lg }]}>COVER PHOTO</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={editStyles.coverRow}
                >
                  {allPhotoIds.map((pid) => {
                    const isSelected = coverId === pid;
                    const uri = `data:image/jpeg;base64,${memory.photo_thumbnails[pid]}`;
                    return (
                      <Pressable
                        key={pid}
                        onPress={() => setCoverId(isSelected ? null : pid)}
                        testID={`edit-cover-${pid}`}
                        style={[editStyles.coverTile, isSelected && editStyles.coverTileSelected]}
                      >
                        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                        {isSelected && (
                          <View style={editStyles.coverCheck}>
                            <Ionicons name="checkmark" size={14} color={colors.onBrand} />
                          </View>
                        )}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            )}

            <Text style={[editStyles.label, { marginTop: spacing.lg }]}>LOCATIONS</Text>
            {memory.clusters.map((c, i) => (
              <View key={c.id} style={editStyles.placeRow}>
                <View style={editStyles.placeIdx}>
                  <Text style={editStyles.placeIdxText}>{i + 1}</Text>
                </View>
                <TextInput
                  testID={`edit-place-input-${c.id}`}
                  value={names[c.id] ?? ""}
                  onChangeText={(t) => setNames((p) => ({ ...p, [c.id]: t }))}
                  placeholder="Place name"
                  placeholderTextColor={colors.onSurfaceTertiary}
                  style={editStyles.placeInput}
                />
              </View>
            ))}
          </ScrollView>

          <Pressable
            onPress={submit}
            disabled={saving}
            style={[editStyles.saveBtn, saving && { opacity: 0.6 }]}
            testID="edit-save-btn"
          >
            {saving ? (
              <ActivityIndicator color={colors.onBrand} />
            ) : (
              <Text style={editStyles.saveText}>Save Changes</Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SlideView({ slide, idx, playing }: { slide: Slide; idx: number; playing: boolean }) {
  const scale = useSharedValue(1.02);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const opacity = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(scale);
    cancelAnimation(tx);
    cancelAnimation(ty);
    cancelAnimation(opacity);

    const dur =
      slide.kind === "photo" ? PHOTO_MS : slide.kind === "map" ? MAP_MS : TITLE_MS;
    opacity.value = 0;
    opacity.value = withSequence(
      withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) }),
      withDelay(dur - 900, withTiming(0.85, { duration: 500 }))
    );

    if (slide.kind === "photo") {
      // Ken Burns
      const dir = idx % 2 === 0 ? 1 : -1;
      scale.value = 1.02;
      scale.value = withTiming(1.18, { duration: dur, easing: Easing.linear });
      tx.value = 0;
      ty.value = 0;
      tx.value = withTiming(dir * 22, { duration: dur, easing: Easing.linear });
      ty.value = withTiming(-12, { duration: dur, easing: Easing.linear });
    } else if (slide.kind === "map") {
      scale.value = 1.4;
      scale.value = withTiming(1.0, { duration: dur, easing: Easing.out(Easing.cubic) });
      tx.value = 0;
      ty.value = 0;
    } else {
      scale.value = 1.08;
      scale.value = withTiming(1.0, { duration: dur, easing: Easing.out(Easing.cubic) });
    }
  }, [idx, slide.kind, opacity, scale, tx, ty]);

  const aStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: scale.value },
      { translateX: tx.value },
      { translateY: ty.value },
    ],
    opacity: opacity.value,
  }));

  if (slide.kind === "title") {
    return (
      <View style={styles.slideRoot}>
        <Image source={{ uri: heroImages.hero }} style={StyleSheet.absoluteFill} contentFit="cover" />
        <LinearGradient
          colors={["rgba(8,8,8,0.2)", "rgba(8,8,8,0.5)", "#080808"]}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View style={[styles.titleCenter, aStyle]}>
          <Text style={styles.titleEyebrow}>A MEMOIRE FILM</Text>
          <Text style={styles.titleHero}>{slide.title}</Text>
          {slide.subtitle ? <Text style={styles.titleSub}>{slide.subtitle}</Text> : null}
        </Animated.View>
      </View>
    );
  }

  if (slide.kind === "map") {
    return (
      <View style={styles.slideRoot}>
        <Animated.View style={[StyleSheet.absoluteFill, aStyle]}>
          <Image source={{ uri: heroImages.map }} style={StyleSheet.absoluteFill} contentFit="cover" />
        </Animated.View>
        <LinearGradient
          colors={["rgba(8,8,8,0.1)", "rgba(8,8,8,0.4)", "rgba(8,8,8,0.95)"]}
          locations={[0, 0.5, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.mapPin} pointerEvents="none">
          <View style={styles.mapPinDot} />
          <View style={styles.mapPinRing} />
        </View>
        <View style={[styles.mapTextWrap, { bottom: SH * 0.18 }]}>
          <Text style={styles.mapEyebrow}>STOP {slide.index}</Text>
          <Text style={styles.mapPlace}>{slide.place}</Text>
          {slide.lat != null && slide.lng != null && (
            <Text style={styles.mapCoords}>
              {slide.lat.toFixed(4)}°  ·  {slide.lng.toFixed(4)}°
            </Text>
          )}
        </View>
      </View>
    );
  }

  // photo
  return (
    <View style={styles.slideRoot}>
      <Animated.View style={[StyleSheet.absoluteFill, aStyle]}>
        <Image source={{ uri: slide.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      </Animated.View>
      <LinearGradient
        colors={["rgba(8,8,8,0.4)", "transparent", "rgba(8,8,8,0.8)"]}
        locations={[0, 0.4, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.photoLabel, { bottom: SH * 0.16 }]}>
        <Ionicons name="location" size={12} color={colors.brand} />
        <Text style={styles.photoLabelText}>{slide.place}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  errorText: { color: colors.onError },
  slideRoot: { flex: 1, backgroundColor: "#000" },
  topBar: {
    position: "absolute", top: 0, left: 0, right: 0,
    flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.md,
    paddingBottom: spacing.md, gap: spacing.sm,
  },
  glassBtn: {
    width: 40, height: 40, borderRadius: 20, overflow: "hidden",
    alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: "rgba(255,255,255,0.08)",
  },
  counter: { color: colors.onSurface, fontSize: 11, fontWeight: "600" },
  progressWrap: { flex: 1, flexDirection: "row", gap: 3, paddingHorizontal: spacing.sm },
  progressDot: { flex: 1, height: 3, backgroundColor: "rgba(255,255,255,0.2)", borderRadius: 2 },
  progressDotActive: { backgroundColor: colors.brand },
  bottomBar: {
    position: "absolute", left: 0, right: 0, bottom: 0,
    paddingTop: spacing.xl, paddingHorizontal: spacing.lg,
    overflow: "hidden",
  },
  controlsRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    gap: spacing.lg, paddingHorizontal: spacing.xl,
  },
  ctrlBtn: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: "rgba(255,255,255,0.1)",
  },
  playBtn: {
    width: 68, height: 68, borderRadius: 34, backgroundColor: colors.brand,
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: colors.brandSecondary,
  },
  titleSm: { color: colors.onSurfaceTertiary, textAlign: "center", marginTop: spacing.md, fontSize: 12, letterSpacing: 2, textTransform: "uppercase" },
  titleCenter: { position: "absolute", left: spacing.xl, right: spacing.xl, top: SH * 0.36, alignItems: "center" },
  titleEyebrow: { color: colors.brand, fontSize: 11, letterSpacing: 6, marginBottom: spacing.md },
  titleHero: { color: colors.onSurface, fontSize: 44, fontFamily: fonts.display, textAlign: "center", lineHeight: 50 },
  titleSub: { color: colors.onSurfaceTertiary, marginTop: spacing.md, fontSize: 13, letterSpacing: 3, textTransform: "uppercase" },
  mapPin: {
    position: "absolute", left: SW / 2 - 12, top: SH / 2 - 12,
    width: 24, height: 24, alignItems: "center", justifyContent: "center",
  },
  mapPinDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.brand, borderWidth: 2, borderColor: "#fff" },
  mapPinRing: { position: "absolute", width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: colors.brand, opacity: 0.4 },
  mapTextWrap: { position: "absolute", left: spacing.xl, right: spacing.xl, alignItems: "center" },
  mapEyebrow: { color: colors.brand, fontSize: 11, letterSpacing: 6 },
  mapPlace: { color: colors.onSurface, fontSize: 32, fontFamily: fonts.display, textAlign: "center", marginTop: spacing.sm },
  mapCoords: { color: colors.onSurfaceTertiary, fontSize: 12, marginTop: spacing.sm, letterSpacing: 2 },
  photoLabel: {
    position: "absolute", alignSelf: "center",
    flexDirection: "row", alignItems: "center", gap: 6,
    paddingHorizontal: spacing.md, paddingVertical: 6,
    backgroundColor: "rgba(0,0,0,0.5)", borderRadius: radius.pill,
    borderWidth: 1, borderColor: "rgba(212,175,55,0.3)",
  },
  photoLabelText: { color: colors.onSurface, fontSize: 12, letterSpacing: 2 },
});

const editStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)" },
  sheetWrap: { justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.surfaceSecondary,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    maxHeight: SH * 0.85,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceTertiary,
    marginBottom: spacing.lg,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.lg,
  },
  heading: { color: colors.onSurface, fontSize: 22, fontFamily: fonts.display },
  label: {
    color: colors.brand,
    fontSize: 10,
    letterSpacing: 3,
    marginBottom: spacing.sm,
  },
  titleInput: {
    color: colors.onSurface,
    fontSize: 22,
    fontFamily: fonts.display,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    marginBottom: spacing.sm,
  },
  placeIdx: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.brandTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  placeIdxText: { color: colors.brand, fontSize: 12, fontWeight: "700" },
  placeInput: {
    flex: 1,
    color: colors.onSurface,
    fontSize: 15,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  saveBtn: {
    backgroundColor: colors.brand,
    height: 52,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: colors.brandSecondary,
  },
  saveText: { color: colors.onBrand, fontWeight: "700", letterSpacing: 0.5, fontSize: 15 },
  coverRow: { gap: spacing.sm, paddingVertical: spacing.xs },
  coverTile: {
    width: 76, height: 76, borderRadius: radius.md, overflow: "hidden",
    backgroundColor: colors.surfaceTertiary, borderWidth: 2, borderColor: "transparent",
    flexShrink: 0,
  },
  coverTileSelected: { borderColor: colors.brand },
  coverCheck: {
    position: "absolute", top: 4, right: 4,
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: colors.brand,
    alignItems: "center", justifyContent: "center",
  },
});

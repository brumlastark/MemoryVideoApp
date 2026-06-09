import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  Dimensions,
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
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
            </View>
            <Text style={styles.titleSm}>{memory.title}</Text>
          </View>
        </>
      )}
    </Pressable>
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

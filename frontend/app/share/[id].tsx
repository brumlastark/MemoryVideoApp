import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useVideoPlayer, VideoView } from "expo-video";

import { API, BACKEND_URL, colors, fonts, radius, spacing } from "@/src/theme";

type Shared = {
  id: string;
  title: string;
  clusters: { id: string; place_name: string }[];
  cover_b64?: string;
  music_track?: string | null;
  mp4_url?: string | null;
};

export default function SharePage() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [memory, setMemory] = useState<Shared | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API}/share/${id}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`status ${r.status}`);
        return r.json();
      })
      .then(setMemory)
      .catch((e) => setError(String(e)));
  }, [id]);

  const mp4Full =
    memory?.mp4_url
      ? memory.mp4_url.startsWith("http")
        ? memory.mp4_url
        : `${BACKEND_URL}${memory.mp4_url}`
      : null;

  const videoPlayer = useVideoPlayer(mp4Full, (p) => {
    p.loop = true;
    p.muted = false;
    p.play();
  });

  if (error)
    return (
      <View style={styles.center}>
        <Ionicons name="cloud-offline-outline" size={48} color={colors.onSurfaceTertiary} />
        <Text style={styles.errTitle}>Memory not found</Text>
        <Text style={styles.errSub}>This shared memory may have been removed.</Text>
      </View>
    );

  if (!memory)
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );

  const subtitle = (memory.clusters || [])
    .map((c) => c.place_name.split(",")[0])
    .filter(Boolean)
    .slice(0, 4)
    .join(" · ");

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.brand}>MEMOIRE</Text>
        <Pressable
          onPress={() => router.replace("/")}
          style={styles.openBtn}
          testID="share-open-app-btn"
        >
          <Text style={styles.openBtnText}>Open App</Text>
          <Ionicons name="arrow-forward" size={14} color={colors.onBrand} />
        </Pressable>
      </View>

      <View style={styles.videoWrap}>
        {mp4Full ? (
          <VideoView
            player={videoPlayer}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            allowsFullscreen
            nativeControls
            testID="share-video"
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
            {memory.cover_b64 && (
              <Image
                source={{ uri: `data:image/jpeg;base64,${memory.cover_b64}` }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
              />
            )}
            <LinearGradient
              colors={["rgba(8,8,8,0.4)", "rgba(8,8,8,0.95)"]}
              style={StyleSheet.absoluteFill}
            />
            <View style={{ alignItems: "center" }}>
              <ActivityIndicator color={colors.brand} />
              <Text style={styles.renderingText}>Rendering memory film…</Text>
            </View>
          </View>
        )}
      </View>

      <View style={styles.info}>
        <Text style={styles.eyebrow}>A MEMOIRE FILM</Text>
        <Text style={styles.title}>{memory.title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface, gap: spacing.md, padding: spacing.xl },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
  },
  brand: { color: colors.brand, letterSpacing: 5, fontSize: 14, fontWeight: "700" },
  openBtn: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: colors.brand,
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill,
  },
  openBtnText: { color: colors.onBrand, fontWeight: "700", fontSize: 12, letterSpacing: 1 },
  videoWrap: {
    aspectRatio: 16 / 9,
    backgroundColor: "#000",
    marginHorizontal: spacing.lg,
    borderRadius: radius.lg,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
  },
  info: { paddingHorizontal: spacing.lg, paddingTop: spacing.xl, alignItems: "center" },
  eyebrow: { color: colors.brand, letterSpacing: 6, fontSize: 11 },
  title: { color: colors.onSurface, fontSize: 32, fontFamily: fonts.display, marginTop: spacing.sm, textAlign: "center" },
  subtitle: { color: colors.onSurfaceTertiary, marginTop: spacing.sm, letterSpacing: 2, fontSize: 12, textTransform: "uppercase", textAlign: "center" },
  errTitle: { color: colors.onSurface, fontSize: 22, fontFamily: fonts.display },
  errSub: { color: colors.onSurfaceTertiary, fontSize: 13, textAlign: "center" },
  renderingText: { color: colors.onSurface, fontSize: 13, marginTop: spacing.md },
});

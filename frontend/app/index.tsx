import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  FlatList,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";

import { API, colors, fonts, heroImages, radius, spacing } from "@/src/theme";

type MemoryRow = {
  id: string;
  title: string;
  cover_b64?: string;
  duration_seconds?: number;
  created_at?: string;
  clusters?: { place_name: string }[];
  mp4_url?: string;
};

export default function LibraryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [memories, setMemories] = useState<MemoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API}/memories`);
      const j = await r.json();
      setMemories(j.memories || []);
    } catch (e) {
      console.warn("load memories", e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onCreate = () => router.push("/picker");

  const renderItem = ({ item }: { item: MemoryRow }) => {
    const cover = item.cover_b64
      ? `data:image/jpeg;base64,${item.cover_b64}`
      : heroImages.preview;
    const places = (item.clusters || []).map((c) => c.place_name).filter(Boolean);
    const subtitle = places.slice(0, 3).join(" · ") || "Untitled Journey";
    return (
      <Pressable
        testID={`memory-card-${item.id}`}
        style={styles.card}
        onPress={() => router.push({ pathname: "/player", params: { id: item.id } })}
      >
        <Image source={{ uri: cover }} style={styles.cardImage} contentFit="cover" />
        <LinearGradient
          colors={["transparent", "rgba(8,8,8,0.4)", "#080808"]}
          locations={[0, 0.5, 1]}
          style={styles.cardScrim}
        />
        <View style={styles.cardContent}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={styles.cardSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <View style={styles.playPill}>
          <Ionicons name="play" size={14} color={colors.onBrand} />
        </View>
      </Pressable>
    );
  };

  const empty = !loading && memories.length === 0;

  return (
    <View style={styles.root}>
      {/* Hero header */}
      <View style={[styles.hero, { paddingTop: insets.top + spacing.lg }]}>
        <Image
          source={{ uri: heroImages.hero }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
        <LinearGradient
          colors={["rgba(8,8,8,0.2)", "rgba(8,8,8,0.6)", "#080808"]}
          locations={[0, 0.6, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.heroContent}>
          <Text style={styles.heroEyebrow}>MEMOIRE</Text>
          <Text style={styles.heroTitle}>Your Memories,{"\n"}Mastered.</Text>
          <Text style={styles.heroSub}>
            Cinematic films from your photos & places.
          </Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={colors.brand} />
        </View>
      ) : empty ? (
        <View style={styles.emptyWrap}>
          <Image source={{ uri: heroImages.empty }} style={styles.emptyImg} />
          <Text style={styles.emptyTitle}>No memories yet.</Text>
          <Text style={styles.emptySub}>
            Pick a holiday set and we&apos;ll craft your first film.
          </Text>
        </View>
      ) : (
        <FlatList
          data={memories}
          keyExtractor={(i) => i.id}
          renderItem={renderItem}
          contentContainerStyle={{
            paddingHorizontal: spacing.lg,
            paddingBottom: 120 + insets.bottom,
            paddingTop: spacing.xl,
            gap: spacing.lg,
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load();
              }}
              tintColor={colors.brand}
            />
          }
        />
      )}

      {/* Floating gold CTA */}
      <Pressable
        testID="create-memory-fab"
        onPress={onCreate}
        style={[styles.fab, { bottom: insets.bottom + spacing.lg }]}
      >
        <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.fabInner}>
          <Ionicons name="sparkles" size={18} color={colors.onBrand} />
          <Text style={styles.fabText}>Create Memory</Text>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  hero: { height: 280, justifyContent: "flex-end", paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  heroContent: {},
  heroEyebrow: {
    color: colors.brand,
    letterSpacing: 6,
    fontSize: 11,
    fontFamily: fonts.text,
    marginBottom: spacing.sm,
  },
  heroTitle: {
    color: colors.onSurface,
    fontSize: 38,
    lineHeight: 42,
    fontFamily: fonts.display,
    fontWeight: "400",
  },
  heroSub: {
    color: colors.onSurfaceSecondary,
    marginTop: spacing.sm,
    fontSize: 14,
    fontFamily: fonts.text,
  },
  loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  emptyImg: { width: 160, height: 160, opacity: 0.35, borderRadius: radius.lg },
  emptyTitle: {
    color: colors.onSurface,
    fontSize: 24,
    fontFamily: fonts.display,
    marginTop: spacing.xl,
    textAlign: "center",
  },
  emptySub: {
    color: colors.onSurfaceTertiary,
    fontSize: 14,
    textAlign: "center",
    marginTop: spacing.sm,
    maxWidth: 280,
  },
  card: {
    height: 220,
    borderRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: colors.surfaceSecondary,
  },
  cardImage: { ...StyleSheet.absoluteFillObject },
  cardScrim: { ...StyleSheet.absoluteFillObject },
  cardContent: { position: "absolute", left: spacing.lg, right: spacing.lg, bottom: spacing.lg },
  cardTitle: {
    color: colors.onSurface,
    fontSize: 24,
    fontFamily: fonts.display,
    fontWeight: "500",
  },
  cardSubtitle: {
    color: colors.onSurfaceTertiary,
    fontSize: 12,
    marginTop: 4,
    letterSpacing: 2,
    textTransform: "uppercase",
  },
  playPill: {
    position: "absolute",
    top: spacing.lg,
    right: spacing.lg,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  fab: {
    position: "absolute",
    alignSelf: "center",
    height: 56,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.brandSecondary,
  },
  fabInner: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.brand,
  },
  fabText: {
    color: colors.onBrand,
    fontWeight: "600",
    fontSize: 15,
    letterSpacing: 1,
  },
});

import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { BlurView } from "expo-blur";

import { API, colors, fonts, heroImages, radius, spacing } from "@/src/theme";
import { memoryDraft, ClusterPreview, MediaItem } from "@/src/store/memoryDraft";
import { MusicPicker } from "@/src/components/MusicPicker";
import DraggableFlatList, {
  RenderItemParams,
  ScaleDecorator,
} from "react-native-draggable-flatlist";

export default function ClusteringScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clusters, setClusters] = useState<ClusterPreview[]>([]);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [title, setTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [musicTrack, setMusicTrack] = useState<string | null>("cinematic");
  const items = memoryDraft.get().items;

  const computedTitle = useMemo(() => {
    const t = clusters
      .map((c) => (c.placeName || "").split(",")[0].trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(" & ");
    return t || "Untitled Memory";
  }, [clusters]);

  useEffect(() => {
    if (!editingTitle && !title) setTitle(computedTitle);
  }, [computedTitle, editingTitle, title]);

  const updateClusterName = (id: string, name: string) => {
    setClusters((prev) =>
      prev.map((c) => (c.id === id ? { ...c, placeName: name } : c))
    );
  };

  const reorderCluster = (id: string, newOrder: string[]) => {
    setClusters((prev) =>
      prev.map((c) => (c.id === id ? { ...c, bestIds: newOrder } : c))
    );
  };

  const moveCluster = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= clusters.length) return;
    setClusters((prev) => {
      const next = [...prev];
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  };

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        setProgress("Clustering by GPS & time…");
        const clusterRes = await fetch(`${API}/cluster`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: items.map((i) => ({
              id: i.id,
              lat: i.lat,
              lng: i.lng,
              timestamp: i.timestamp,
              type: i.type,
              width: i.width,
              height: i.height,
            })),
          }),
        });
        const cj = await clusterRes.json();
        if (cancelled) return;

        const previews: ClusterPreview[] = [];
        for (let idx = 0; idx < cj.clusters.length; idx++) {
          const c = cj.clusters[idx];
          setProgress(
            `Curating ${idx + 1} of ${cj.clusters.length}…`
          );

          // Score with AI for best shots
          const clusterItems: MediaItem[] = items.filter((i) => c.item_ids.includes(i.id));
          let bestIds = clusterItems.slice(0, 4).map((i) => i.id);
          try {
            const scoreRes = await fetch(`${API}/score`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                items: clusterItems.slice(0, 8).map((i) => ({
                  id: i.id,
                  base64: i.base64,
                  width: i.width,
                  height: i.height,
                  type: i.type,
                })),
                keep: Math.min(4, clusterItems.length),
              }),
            });
            const sj = await scoreRes.json();
            if (sj.best_ids && sj.best_ids.length) bestIds = sj.best_ids;
          } catch {}

          // Reverse geocode for place name
          let placeName = "Unknown Location";
          if (c.lat != null && c.lng != null) {
            try {
              const gr = await fetch(`${API}/geocode`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ lat: c.lat, lng: c.lng }),
              });
              const gj = await gr.json();
              placeName = gj.label || placeName;
            } catch {}
          }

          previews.push({
            id: c.id,
            lat: c.lat,
            lng: c.lng,
            placeName,
            itemIds: c.item_ids,
            bestIds,
            startTs: c.start_ts,
            endTs: c.end_ts,
          });
        }

        if (cancelled) return;
        setClusters(previews);
        memoryDraft.set({ clusters: previews });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (e: any) {
        setError(String(e?.message || e));
      } finally {
        setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [items]);

  const save = async () => {
    setSaving(true);
    try {
      // Compose payload
      const photoThumbnails: Record<string, string> = {};
      items.forEach((i) => {
        if (i.base64) photoThumbnails[i.id] = i.base64;
      });
      const cover =
        clusters.length && clusters[0].bestIds[0]
          ? items.find((i) => i.id === clusters[0].bestIds[0])?.base64
          : undefined;

      const finalTitle = (title || computedTitle).trim() || "Untitled Memory";

      const body = {
        title: finalTitle,
        cover_b64: cover,
        clusters: clusters.map((c) => ({
          id: c.id,
          place_name: c.placeName,
          lat: c.lat,
          lng: c.lng,
          photo_ids: c.bestIds,
          start_ts: c.startTs,
          end_ts: c.endTs,
        })),
        photo_thumbnails: photoThumbnails,
        music_track: musicTrack || null,
        duration_seconds: clusters.reduce((s, c) => s + c.bestIds.length * 2.5 + 3, 0),
      };

      const r = await fetch(`${API}/memories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({ pathname: "/player", params: { id: j.id } });
    } catch (e) {
      console.warn("save", e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable onPress={() => router.back()} style={styles.iconBtn} testID="cluster-back-btn">
          <Ionicons name="chevron-back" size={22} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.headerTitle}>Smart Clustering</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={styles.loading} testID="clustering-loading">
          <View style={styles.pulse}>
            <Image source={{ uri: heroImages.map }} style={styles.pulseImg} />
            <View style={styles.pulseRing} />
          </View>
          <Text style={styles.loadingTitle}>Analyzing memories…</Text>
          <Text style={styles.loadingSub}>{progress}</Text>
        </View>
      ) : error ? (
        <View style={styles.loading}>
          <Text style={styles.loadingTitle}>Clustering failed</Text>
          <Text style={styles.loadingSub}>{error}</Text>
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 0}
        >
          <ScrollView
          contentContainerStyle={{
            padding: spacing.lg,
            paddingBottom: 140 + insets.bottom,
            gap: spacing.lg,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Memory title editor */}
          <View style={styles.titleBlock}>
            <Text style={styles.titleEyebrow}>MEMORY TITLE</Text>
            <View style={styles.titleRow}>
              <TextInput
                testID="memory-title-input"
                value={title}
                onChangeText={(t) => {
                  setTitle(t);
                  setEditingTitle(true);
                }}
                placeholder="Untitled Memory"
                placeholderTextColor={colors.onSurfaceTertiary}
                style={styles.titleInput}
                returnKeyType="done"
              />
              <Ionicons name="create-outline" size={18} color={colors.brand} />
            </View>
          </View>

          <Text style={styles.summary}>
            Found{" "}
            <Text style={{ color: colors.brand }}>
              {clusters.length} location{clusters.length !== 1 && "s"}
            </Text>{" "}
            across {items.length} moments
          </Text>

          <MusicPicker
            selectedId={musicTrack}
            onSelect={(id) => setMusicTrack(id)}
          />

          {clusters.map((c, idx) => (
            <ClusterCard
              key={c.id}
              cluster={c}
              index={idx}
              total={clusters.length}
              onRename={(name) => updateClusterName(c.id, name)}
              onReorder={(newOrder) => reorderCluster(c.id, newOrder)}
              onMove={(dir) => moveCluster(idx, dir)}
            />
          ))}
        </ScrollView>
        </KeyboardAvoidingView>
      )}

      {!loading && !error && clusters.length > 0 && (
        <View style={[styles.footerWrap, { paddingBottom: insets.bottom + spacing.lg }]}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <LinearGradient
            colors={["rgba(8,8,8,0.3)", "rgba(8,8,8,0.95)"]}
            style={StyleSheet.absoluteFill}
          />
          <Pressable
            testID="generate-memory-btn"
            onPress={save}
            disabled={saving}
            style={[styles.cta, saving && { opacity: 0.6 }]}
          >
            {saving ? (
              <ActivityIndicator color={colors.onBrand} />
            ) : (
              <>
                <Ionicons name="film" size={18} color={colors.onBrand} />
                <Text style={styles.ctaText}>Generate Memory Video</Text>
              </>
            )}
          </Pressable>
        </View>
      )}
    </View>
  );
}

function ClusterCard({
  cluster,
  index,
  total,
  onRename,
  onReorder,
  onMove,
}: {
  cluster: ClusterPreview;
  index: number;
  total: number;
  onRename: (name: string) => void;
  onReorder: (newOrder: string[]) => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const items = memoryDraft.get().items;
  const best = cluster.bestIds
    .map((id) => items.find((i) => i.id === id))
    .filter(Boolean) as MediaItem[];

  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(cluster.placeName);

  const dateStr = cluster.startTs
    ? new Date(cluster.startTs * 1000).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "";

  const unresolved =
    !cluster.lat ||
    !cluster.lng ||
    /^\d+\.\d+,\s*-?\d+\.\d+$/.test(cluster.placeName) ||
    cluster.placeName.toLowerCase().startsWith("unknown");

  const commit = () => {
    const name = draftName.trim();
    if (name) onRename(name);
    setEditing(false);
  };

  return (
    <View style={cardStyles.card}>
      <View style={cardStyles.mapWrap}>
        <Image source={{ uri: heroImages.map }} style={StyleSheet.absoluteFill} contentFit="cover" />
        <LinearGradient
          colors={["rgba(8,8,8,0.1)", "rgba(8,8,8,0.85)"]}
          style={StyleSheet.absoluteFill}
        />
        <View style={cardStyles.mapText}>
          <View style={cardStyles.headerLine}>
            <Text style={cardStyles.placeEyebrow}>LOCATION {index + 1}</Text>
            <View style={cardStyles.moveRow}>
              <Pressable
                onPress={() => onMove(-1)}
                disabled={index === 0}
                style={[cardStyles.moveBtn, index === 0 && cardStyles.moveBtnDisabled]}
                testID={`cluster-move-up-${cluster.id}`}
              >
                <Ionicons name="chevron-up" size={14} color={index === 0 ? colors.onSurfaceTertiary : colors.brand} />
              </Pressable>
              <Pressable
                onPress={() => onMove(1)}
                disabled={index === total - 1}
                style={[cardStyles.moveBtn, index === total - 1 && cardStyles.moveBtnDisabled]}
                testID={`cluster-move-down-${cluster.id}`}
              >
                <Ionicons name="chevron-down" size={14} color={index === total - 1 ? colors.onSurfaceTertiary : colors.brand} />
              </Pressable>
            </View>
          </View>
          {editing ? (
            <View style={cardStyles.editRow}>
              <TextInput
                testID={`cluster-name-input-${cluster.id}`}
                value={draftName}
                onChangeText={setDraftName}
                autoFocus
                onSubmitEditing={commit}
                onBlur={commit}
                placeholder="Add location name"
                placeholderTextColor={colors.onSurfaceTertiary}
                style={cardStyles.placeInput}
                returnKeyType="done"
              />
              <Pressable
                onPress={commit}
                style={cardStyles.saveBtn}
                testID={`cluster-name-save-${cluster.id}`}
              >
                <Ionicons name="checkmark" size={16} color={colors.onBrand} />
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={() => {
                setDraftName(unresolved ? "" : cluster.placeName);
                setEditing(true);
              }}
              style={cardStyles.editRow}
              testID={`cluster-name-edit-${cluster.id}`}
            >
              <Text
                style={[
                  cardStyles.placeName,
                  unresolved && { color: colors.onSurfaceTertiary, fontStyle: "italic" },
                ]}
                numberOfLines={1}
              >
                {unresolved ? "Tap to name this place" : cluster.placeName}
              </Text>
              <Ionicons name="create-outline" size={16} color={colors.brand} />
            </Pressable>
          )}
          <View style={cardStyles.metaRow}>
            <Ionicons name="images" size={12} color={colors.onSurfaceTertiary} />
            <Text style={cardStyles.metaText}>
              {cluster.itemIds.length} captured · {best.length} picked
            </Text>
            {dateStr ? <Text style={cardStyles.metaDate}>{dateStr}</Text> : null}
          </View>
        </View>
      </View>
      <DraggableFlatList
        data={best}
        keyExtractor={(i) => i.id}
        horizontal
        showsHorizontalScrollIndicator={false}
        activationDistance={6}
        containerStyle={{ paddingVertical: spacing.sm }}
        contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.md }}
        onDragEnd={({ data }) => onReorder(data.map((d) => d.id))}
        renderItem={({ item, drag, isActive, getIndex }: RenderItemParams<MediaItem>) => {
          const i = getIndex() ?? 0;
          return (
            <ScaleDecorator>
              <Pressable
                onLongPress={drag}
                delayLongPress={120}
                disabled={isActive}
                style={[cardStyles.thumb, isActive && { opacity: 0.7 }]}
                testID={`cluster-${cluster.id}-thumb-${i}`}
              >
                <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                {i === 0 && (
                  <View style={cardStyles.bestBadge}>
                    <Ionicons name="sparkles" size={10} color={colors.onBrand} />
                    <Text style={cardStyles.bestText}>BEST</Text>
                  </View>
                )}
                <View style={cardStyles.dragHandle}>
                  <Ionicons name="reorder-three" size={14} color={colors.onSurface} />
                </View>
              </Pressable>
            </ScaleDecorator>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerTitle: { color: colors.onSurface, fontSize: 17, fontWeight: "600" },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: "center", justifyContent: "center",
    backgroundColor: colors.surfaceSecondary,
  },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.xl },
  pulse: { width: 140, height: 140, borderRadius: 70, alignItems: "center", justifyContent: "center" },
  pulseImg: { ...StyleSheet.absoluteFillObject, borderRadius: 70, opacity: 0.6 },
  pulseRing: { ...StyleSheet.absoluteFillObject, borderRadius: 70, borderWidth: 2, borderColor: colors.brand, opacity: 0.5 },
  loadingTitle: { color: colors.onSurface, fontSize: 22, fontFamily: fonts.display, marginTop: spacing.lg },
  loadingSub: { color: colors.onSurfaceTertiary, fontSize: 13 },
  summary: { color: colors.onSurfaceSecondary, fontSize: 14, marginBottom: spacing.sm },
  titleBlock: {
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  titleEyebrow: { color: colors.brand, fontSize: 10, letterSpacing: 3 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  titleInput: {
    flex: 1,
    color: colors.onSurface,
    fontSize: 24,
    fontFamily: fonts.display,
    paddingVertical: 4,
  },
  footerWrap: {
    position: "absolute", left: 0, right: 0, bottom: 0,
    paddingTop: spacing.md, paddingHorizontal: spacing.lg,
    overflow: "hidden",
  },
  cta: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm,
    height: 56, borderRadius: radius.pill, backgroundColor: colors.brand,
    borderWidth: 1, borderColor: colors.brandSecondary,
  },
  ctaText: { color: colors.onBrand, fontWeight: "700", letterSpacing: 0.5, fontSize: 15 },
});

const cardStyles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
  },
  mapWrap: { height: 150, justifyContent: "flex-end" },
  mapText: { padding: spacing.lg },
  headerLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  moveRow: { flexDirection: "row", gap: 6 },
  moveBtn: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: "rgba(8,8,8,0.55)",
    borderWidth: 1, borderColor: colors.borderStrong,
    alignItems: "center", justifyContent: "center",
  },
  moveBtnDisabled: { opacity: 0.4 },
  placeEyebrow: { color: colors.brand, fontSize: 10, letterSpacing: 3 },
  placeName: { color: colors.onSurface, fontSize: 22, fontFamily: fonts.display, marginTop: 4, flex: 1 },
  editRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: 4 },
  placeInput: {
    flex: 1,
    color: colors.onSurface,
    fontSize: 22,
    fontFamily: fonts.display,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.brand,
  },
  saveBtn: {
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: colors.brand,
    alignItems: "center", justifyContent: "center",
  },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
  metaText: { color: colors.onSurfaceTertiary, fontSize: 11 },
  metaDate: { color: colors.onSurfaceTertiary, fontSize: 11, marginLeft: "auto" },
  thumb: {
    width: 110, height: 110, borderRadius: radius.md, overflow: "hidden",
    backgroundColor: colors.surfaceTertiary,
  },
  bestBadge: {
    position: "absolute", top: 6, left: 6, backgroundColor: colors.brand,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4,
    flexDirection: "row", alignItems: "center", gap: 3,
  },
  bestText: { color: colors.onBrand, fontSize: 9, fontWeight: "700", letterSpacing: 0.5 },
  dragHandle: {
    position: "absolute", bottom: 4, right: 4,
    backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 8,
    paddingHorizontal: 3, paddingVertical: 1,
  },
});

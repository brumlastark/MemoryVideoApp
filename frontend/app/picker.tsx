import React, { useEffect, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  FlatList,
  Dimensions,
} from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as Haptics from "expo-haptics";
import * as FileSystem from "expo-file-system/legacy";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";

import { colors, fonts, radius, spacing } from "@/src/theme";
import { memoryDraft, MediaItem } from "@/src/store/memoryDraft";

const W = Dimensions.get("window").width;
const COL = 3;
const GAP = 2;
const TILE = (W - GAP * (COL - 1)) / COL;

export default function PickerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);

  const pick = useCallback(async () => {
    setLoading(true);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setLoading(false);
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images", "videos"],
        allowsMultipleSelection: true,
        selectionLimit: 0,
        quality: 0.6,
        exif: true,
        base64: false,
      });
      if (result.canceled) {
        setLoading(false);
        return;
      }

      const next: MediaItem[] = [];
      for (const a of result.assets) {
        const exif: any = (a as any).exif || {};
        // GPS may be in different fields depending on platform
        let lat: number | undefined;
        let lng: number | undefined;
        if (typeof exif.GPSLatitude === "number") lat = exif.GPSLatitude;
        if (typeof exif.GPSLongitude === "number") lng = exif.GPSLongitude;
        if (exif["{GPS}"]?.Latitude) lat = exif["{GPS}"].Latitude;
        if (exif["{GPS}"]?.Longitude) lng = exif["{GPS}"].Longitude;
        if (lat !== undefined && exif.GPSLatitudeRef === "S") lat = -Math.abs(lat);
        if (lng !== undefined && exif.GPSLongitudeRef === "W") lng = -Math.abs(lng);

        let timestamp: number | undefined;
        if (exif.DateTimeOriginal) {
          // format: "YYYY:MM:DD HH:MM:SS"
          const s = String(exif.DateTimeOriginal).replace(
            /^(\d{4}):(\d{2}):(\d{2})/,
            "$1-$2-$3"
          );
          const t = Date.parse(s);
          if (!Number.isNaN(t)) timestamp = t / 1000;
        }
        if (!timestamp && (a as any).creationTime) {
          timestamp = (a as any).creationTime / 1000;
        }
        if (!timestamp) timestamp = Date.now() / 1000;

        // build small thumbnail base64 (resize via FileSystem read of original;
        // we just take the original here at the lower quality already set)
        let base64: string | undefined;
        try {
          base64 = await FileSystem.readAsStringAsync(a.uri, {
            encoding: FileSystem.EncodingType.Base64,
          });
        } catch {
          base64 = undefined;
        }

        next.push({
          id: a.assetId || `${a.uri}-${next.length}`,
          uri: a.uri,
          base64,
          lat,
          lng,
          timestamp,
          type: a.type === "video" ? "video" : "photo",
          width: a.width,
          height: a.height,
        });
      }

      setItems((prev) => [...prev, ...next]);
      setSelected((prev) => {
        const s = new Set(prev);
        next.forEach((n) => s.add(n.id));
        return s;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  // Auto-open picker on mount
  useEffect(() => {
    pick();
  }, [pick]);

  const toggle = (id: string) => {
    Haptics.selectionAsync();
    setSelected((prev) => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  };

  const onContinue = () => {
    const chosen = items.filter((i) => selected.has(i.id));
    if (chosen.length === 0) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    memoryDraft.set({ items: chosen, clusters: [] });
    router.push("/clustering");
  };

  return (
    <View style={styles.root}>
      {/* Sticky header */}
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable
          onPress={() => router.back()}
          style={styles.iconBtn}
          testID="picker-back-btn"
        >
          <Ionicons name="chevron-back" size={22} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.headerTitle}>Select Photos</Text>
        <Pressable
          onPress={pick}
          style={styles.iconBtn}
          testID="picker-add-more"
        >
          <Ionicons name="add" size={22} color={colors.brand} />
        </Pressable>
      </View>

      {items.length === 0 ? (
        <View style={styles.empty}>
          {loading ? (
            <ActivityIndicator color={colors.brand} />
          ) : (
            <>
              <Ionicons name="images-outline" size={48} color={colors.onSurfaceTertiary} />
              <Text style={styles.emptyText}>
                Pick photos & videos from your library
              </Text>
              <Pressable onPress={pick} style={styles.bigBtn} testID="picker-pick-btn">
                <Text style={styles.bigBtnText}>Open Gallery</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          numColumns={COL}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={{
            gap: GAP,
            paddingBottom: 140 + insets.bottom,
          }}
          renderItem={({ item }) => {
            const isSelected = selected.has(item.id);
            return (
              <Pressable
                testID={`tile-${item.id}`}
                onPress={() => toggle(item.id)}
                style={{ width: TILE, height: TILE }}
              >
                <Image
                  source={{ uri: item.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
                {item.type === "video" && (
                  <View style={styles.vidBadge}>
                    <Ionicons name="videocam" size={12} color="#fff" />
                  </View>
                )}
                {item.lat !== undefined && (
                  <View style={styles.geoBadge}>
                    <Ionicons name="location" size={10} color={colors.brand} />
                  </View>
                )}
                {isSelected && (
                  <>
                    <View style={styles.tint} />
                    <View style={styles.check}>
                      <Ionicons name="checkmark" size={16} color={colors.onBrand} />
                    </View>
                  </>
                )}
              </Pressable>
            );
          }}
        />
      )}

      {selected.size > 0 && (
        <View style={[styles.footerWrap, { bottom: 0, paddingBottom: insets.bottom + spacing.lg }]}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <LinearGradient
            colors={["rgba(8,8,8,0.3)", "rgba(8,8,8,0.95)"]}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.footer}>
            <View>
              <Text style={styles.footerCount}>{selected.size} selected</Text>
              <Text style={styles.footerHint}>
                {items.filter((i) => i.lat !== undefined && selected.has(i.id)).length}{" "}
                with GPS
              </Text>
            </View>
            <Pressable
              testID="picker-analyze-btn"
              onPress={onContinue}
              style={styles.cta}
            >
              <Text style={styles.ctaText}>Analyze & Group</Text>
              <Ionicons name="arrow-forward" size={16} color={colors.onBrand} />
            </Pressable>
          </View>
        </View>
      )}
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
    backgroundColor: colors.surface,
  },
  headerTitle: { color: colors.onSurface, fontSize: 17, fontFamily: fonts.text, fontWeight: "600" },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: "center", justifyContent: "center",
    backgroundColor: colors.surfaceSecondary,
  },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.lg, padding: spacing.xl },
  emptyText: { color: colors.onSurfaceTertiary, fontSize: 14, textAlign: "center" },
  bigBtn: { backgroundColor: colors.brand, paddingHorizontal: spacing.xl, paddingVertical: 14, borderRadius: radius.pill, marginTop: spacing.md },
  bigBtnText: { color: colors.onBrand, fontWeight: "600" },
  vidBadge: { position: "absolute", top: 6, left: 6, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  geoBadge: { position: "absolute", top: 6, right: 6, backgroundColor: "rgba(0,0,0,0.6)", padding: 3, borderRadius: 10 },
  tint: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(38,38,38,0.45)" },
  check: { position: "absolute", bottom: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.brand, alignItems: "center", justifyContent: "center" },
  footerWrap: { position: "absolute", left: 0, right: 0, paddingTop: spacing.md, paddingHorizontal: spacing.lg, overflow: "hidden" },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  footerCount: { color: colors.onSurface, fontSize: 16, fontWeight: "600" },
  footerHint: { color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 },
  cta: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.brand, paddingHorizontal: spacing.lg, height: 48, borderRadius: radius.pill },
  ctaText: { color: colors.onBrand, fontWeight: "700", letterSpacing: 0.5 },
});

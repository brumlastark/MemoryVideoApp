import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer } from "expo-audio";

import { API, BACKEND_URL, colors, fonts, radius, spacing } from "@/src/theme";

export type MusicTrack = {
  id: string;
  name: string;
  mood: string;
  url: string;
};

export function MusicPicker({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewing, setPreviewing] = useState<string | null>(null);

  const previewUrl =
    previewing && tracks.length
      ? `${BACKEND_URL}${tracks.find((t) => t.id === previewing)?.url}`
      : null;
  const player = useAudioPlayer(previewUrl);

  useEffect(() => {
    fetch(`${API}/music`)
      .then((r) => r.json())
      .then((j) => setTracks(j.tracks || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (previewing && player) {
      try {
        player.seekTo(0);
        player.play();
      } catch {}
    } else if (player) {
      try {
        player.pause();
      } catch {}
    }
  }, [previewing, player]);

  // Auto-stop preview after 6s
  useEffect(() => {
    if (!previewing) return;
    const t = setTimeout(() => setPreviewing(null), 6000);
    return () => clearTimeout(t);
  }, [previewing]);

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.eyebrow}>SOUNDTRACK</Text>
        <Pressable
          onPress={() => onSelect(null)}
          testID="music-clear-btn"
          style={{ padding: 4 }}
        >
          <Text style={[styles.mutedLink, !selectedId && { color: colors.brand }]}>
            {selectedId ? "Mute" : "Muted"}
          </Text>
        </Pressable>
      </View>
      {loading ? (
        <ActivityIndicator color={colors.brand} style={{ marginTop: spacing.md }} />
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.sm, paddingTop: spacing.sm }}
        >
          {tracks.map((t) => {
            const isSelected = t.id === selectedId;
            const isPreviewing = previewing === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => onSelect(t.id)}
                testID={`music-track-${t.id}`}
                style={[styles.chip, isSelected && styles.chipSelected]}
              >
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation?.();
                    setPreviewing(isPreviewing ? null : t.id);
                  }}
                  hitSlop={8}
                  style={styles.playDot}
                >
                  <Ionicons
                    name={isPreviewing ? "pause" : "play"}
                    size={14}
                    color={isSelected ? colors.onBrand : colors.brand}
                  />
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[styles.chipTitle, isSelected && { color: colors.onBrand }]}
                  >
                    {t.name}
                  </Text>
                  <Text
                    style={[styles.chipMood, isSelected && { color: colors.onBrand, opacity: 0.7 }]}
                  >
                    {t.mood}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  eyebrow: { color: colors.brand, fontSize: 10, letterSpacing: 3 },
  mutedLink: { color: colors.onSurfaceTertiary, fontSize: 12, letterSpacing: 1 },
  chip: {
    minWidth: 180,
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexShrink: 0,
  },
  chipSelected: {
    backgroundColor: colors.brand,
    borderColor: colors.brandSecondary,
  },
  playDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(212,175,55,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  chipTitle: { color: colors.onSurface, fontSize: 14, fontFamily: fonts.text, fontWeight: "600" },
  chipMood: { color: colors.onSurfaceTertiary, fontSize: 11, marginTop: 1 },
});

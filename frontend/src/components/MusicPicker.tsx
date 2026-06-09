import React, { useEffect, useState, useCallback } from "react";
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
import * as DocumentPicker from "expo-document-picker";
import * as Haptics from "expo-haptics";

import { API, BACKEND_URL, colors, fonts, radius, spacing } from "@/src/theme";

export type MusicTrack = {
  id: string;
  name: string;
  mood: string;
  url: string;
  custom?: boolean;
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
  const [uploading, setUploading] = useState(false);

  const loadTracks = useCallback(async () => {
    try {
      const r = await fetch(`${API}/music`);
      const j = await r.json();
      setTracks(j.tracks || []);
    } catch {}
    finally {
      setLoading(false);
    }
  }, []);

  const previewUrl =
    previewing && tracks.length
      ? `${BACKEND_URL}${tracks.find((t) => t.id === previewing)?.url}`
      : null;
  const player = useAudioPlayer(previewUrl);

  useEffect(() => {
    loadTracks();
  }, [loadTracks]);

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

  const uploadCustom = useCallback(async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: "audio/*",
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      setUploading(true);
      const form = new FormData();
      // React Native form-data shape
      form.append("file", {
        uri: asset.uri,
        name: asset.name || "track.mp3",
        type: asset.mimeType || "audio/mpeg",
      } as any);
      const up = await fetch(`${API}/music/upload`, {
        method: "POST",
        body: form,
      });
      if (!up.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }
      const created = await up.json();
      await loadTracks();
      onSelect(created.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      console.warn("upload music", e);
    } finally {
      setUploading(false);
    }
  }, [loadTracks, onSelect]);

  const deleteCustom = useCallback(
    async (id: string) => {
      try {
        await fetch(`${API}/music/${id}`, { method: "DELETE" });
        if (selectedId === id) onSelect(null);
        await loadTracks();
      } catch {}
    },
    [loadTracks, onSelect, selectedId]
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.eyebrow}>SOUNDTRACK</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <Pressable
            onPress={uploadCustom}
            disabled={uploading}
            testID="music-upload-btn"
            style={styles.uploadBtn}
          >
            {uploading ? (
              <ActivityIndicator size="small" color={colors.brand} />
            ) : (
              <>
                <Ionicons name="add" size={14} color={colors.brand} />
                <Text style={styles.uploadText}>Upload</Text>
              </>
            )}
          </Pressable>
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
                    numberOfLines={1}
                  >
                    {t.name}
                  </Text>
                  <Text
                    style={[styles.chipMood, isSelected && { color: colors.onBrand, opacity: 0.7 }]}
                    numberOfLines={1}
                  >
                    {t.mood}
                  </Text>
                </View>
                {t.custom && (
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation?.();
                      deleteCustom(t.id);
                    }}
                    hitSlop={8}
                    testID={`music-delete-${t.id}`}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={14}
                      color={isSelected ? colors.onBrand : colors.onSurfaceTertiary}
                    />
                  </Pressable>
                )}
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
  uploadBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.brandSecondary,
    backgroundColor: colors.brandTertiary,
  },
  uploadText: { color: colors.brand, fontSize: 11, fontWeight: "700", letterSpacing: 1 },
});

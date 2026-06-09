// Memoire — design tokens derived from design_guidelines.json
export const colors = {
  surface: "#080808",
  onSurface: "#F2F2F2",
  surfaceSecondary: "#1A1A1A",
  onSurfaceSecondary: "#E0E0E0",
  surfaceTertiary: "#262626",
  onSurfaceTertiary: "#C0C0C0",
  brand: "#D4AF37",
  brandSecondary: "#AA8A2A",
  brandTertiary: "#332B1A",
  onBrand: "#080808",
  border: "#262626",
  borderStrong: "#3A3A3A",
  divider: "#1A1A1A",
  success: "#2D4F35",
  onSuccess: "#8ED99F",
  error: "#5A2222",
  onError: "#ECA8A8",
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
};

export const radius = {
  sm: 6,
  md: 12,
  lg: 20,
  pill: 999,
};

export const fonts = {
  display: "serif", // System serif stand-in for Cormorant Garamond
  text: "System",
};

export const heroImages = {
  hero:
    "https://images.unsplash.com/photo-1500993855538-c6a99f437aa7?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NDk1Nzl8MHwxfHNlYXJjaHwxfHxjaW5lbWF0aWMlMjBsYW5kc2NhcGUlMjBzdW5zZXQlMjBtb3VudGFpbnxlbnwwfHx8fDE3ODA5NzgwNzN8MA&ixlib=rb-4.1.0&q=85",
  preview:
    "https://images.unsplash.com/photo-1681641095463-b4d3693a0ee3?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NTY2OTF8MHwxfHNlYXJjaHwxfHxmcmllbmRzJTIwbGF1Z2hpbmclMjBmaWxtJTIwZ3JhaW4lMjB2aW50YWdlfGVufDB8fHx8MTc4MDk3ODA3M3ww&ixlib=rb-4.1.0&q=85",
  map:
    "https://images.unsplash.com/photo-1569336415962-a4bd9f69cd83?crop=entropy&cs=srgb&fm=jpg&ixid=M3w4NjA2MDV8MHwxfHNlYXJjaHwxfHx0cmF2ZWwlMjBtYXAlMjByb3V0ZSUyMHRvcCUyMGRvd258ZW58MHx8fHwxNzgwOTc4MDczfDA&ixlib=rb-4.1.0&q=85",
  empty:
    "https://images.unsplash.com/photo-1666360128776-1c80197203ec?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NDk1ODB8MHwxfHNlYXJjaHwxfHxlbXB0eSUyMHBob3RvJTIwYWxidW0lMjB2aW50YWdlJTIwZmxhdGxheXxlbnwwfHx8fDE3ODA5NzgwODh8MA&ixlib=rb-4.1.0&q=85",
};

export const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL || "";
export const API = `${BACKEND_URL}/api`;

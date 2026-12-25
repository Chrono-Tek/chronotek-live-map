export const MAP_COLORS = {
  calm: "#10b981",
  critical: "#ef4444",
  warning: "#f59e0b",
  travel: "#06b6d4",
  coverage: "#a855f7",
} as const;

export const MAP_LEGEND = [
  {
    id: "calm",
    color: MAP_COLORS.calm,
    swatch: "dot",
    label: "Muted emerald · Healthy jobsite / on-the-clock (schematic in-fence slots)",
  },
  {
    id: "critical",
    color: MAP_COLORS.critical,
    swatch: "dot",
    label: "Crimson red · Critical alert / urgent exception",
  },
  {
    id: "warning",
    color: MAP_COLORS.warning,
    swatch: "dot",
    label: "Amber / yellow · Warning / downstream risk / slow travel / site GPS calibration",
  },
  {
    id: "travel",
    color: MAP_COLORS.travel,
    swatch: "arc",
    label: "Cyan blue arc & dot · Active or recent travel between jobsites",
  },
  {
    id: "coverage",
    color: MAP_COLORS.coverage,
    swatch: "dot",
    label: "Violet / purple · Coverage gap (*Any Employee, *Open Schedule, or late/uncovered)",
  },
  {
    id: "rings",
    color: MAP_COLORS.calm,
    halo: MAP_COLORS.critical,
    swatch: "ring",
    label: "Dashed/translucent ring & halo · Jobsite tracking radius (continuousTrackingRadiusMeters) & off-site GPS accuracy halo",
  },
] as const;

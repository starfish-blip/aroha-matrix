export type TrinalLayoutMode = "equilateral-60" | "orthographic-369";

export interface TrinalPillarSpec {
  id: "I1" | "I2" | "E3";
  label: string;
  clockHint: string;
  radius: number;
  color: string;
  baseAngleRad: number;
  type: string;
}

export interface TrinalFrameConfig {
  mode: TrinalLayoutMode;
  isSynthesized: boolean;
  baseSpeed: number;
  globalAngle: number;
  swayAmplitudeRad: number;
  centerX: number;
  centerY: number;
  datumY: number;
}

/**
 * Mode A ("equilateral-60"): 120-degree radial spacing around center (60-degree equilateral triangle
 * for equal radii), while keeping 6:00 and 9:00 clock-face markers visible as orientation references.
 * Mode B ("orthographic-369"): 9:00 (PI), 3:00 (0), and 6:00 (PI/2) anchors with 12:00 fixed Observer
 * and vertical projection onto the Datum plane.
 */
export function getPillarsForMode(mode: TrinalLayoutMode): TrinalPillarSpec[] {
  if (mode === "equilateral-60") {
    const startOffset = Math.PI / 2; // 6:00 reference start
    return [
      {
        id: "I1",
        label: "Pillar A [Ref ~06:00 / 60° Eq]",
        clockHint: "6:00 ref",
        radius: 200,
        color: "#3388ff",
        baseAngleRad: startOffset,
        type: "Equilateral Anchor 1"
      },
      {
        id: "I2",
        label: "Pillar B [+120° / 60° Eq]",
        clockHint: "6:00 + 120°",
        radius: 200,
        color: "#33ff88",
        baseAngleRad: startOffset + (2 * Math.PI) / 3,
        type: "Equilateral Anchor 2"
      },
      {
        id: "E3",
        label: "Pillar C [+240° / 60° Eq]",
        clockHint: "6:00 + 240°",
        radius: 200,
        color: "#ff3366",
        baseAngleRad: startOffset + (4 * Math.PI) / 3,
        type: "Equilateral Anchor 3"
      }
    ];
  }

  return [
    {
      id: "I1",
      label: "Input 1 [09:00]",
      clockHint: "9:00 (180°)",
      radius: 180,
      color: "#3388ff",
      baseAngleRad: Math.PI,
      type: "Physical Base"
    },
    {
      id: "I2",
      label: "Input 2 [03:00]",
      clockHint: "3:00 (0°)",
      radius: 180,
      color: "#33ff88",
      baseAngleRad: 0,
      type: "Symbolic Code"
    },
    {
      id: "E3",
      label: "Emergent [06:00]",
      clockHint: "6:00 (90°)",
      radius: 260,
      color: "#ff3366",
      baseAngleRad: Math.PI / 2,
      type: "Synthesis Field"
    }
  ];
}

export function computePillarAngle(
  pillar: TrinalPillarSpec,
  cfg: TrinalFrameConfig
): number {
  if (cfg.isSynthesized) {
    return pillar.baseAngleRad;
  }
  const sway = Math.sin(cfg.globalAngle + pillar.baseAngleRad) * cfg.swayAmplitudeRad;
  return pillar.baseAngleRad + sway;
}
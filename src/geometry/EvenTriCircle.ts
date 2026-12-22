export type CircleIncrementMode = "even-120-equilateral" | "clock-cardinal";

export interface CircleNodePoint {
  mark: 3 | 6 | 9;
  angleRad: number;
  angleDeg: number;
  x: number;
  y: number;
}

/**
 * Places marks 3, 6, and 9 either at EVEN 120-degree increments around a circle
 * (forming a 60-degree interior-angle equilateral triangle) or at literal clock angles.
 */
export function getTriCirclePoints(
  mode: CircleIncrementMode,
  centerX: number,
  centerY: number,
  radius: number,
  startOffsetRad = 0
): CircleNodePoint[] {
  const marks: Array<3 | 6 | 9> = [3, 6, 9];

  return marks.map((mark, index) => {
    const angleRad =
      mode === "even-120-equilateral"
        ? startOffsetRad + index * ((2 * Math.PI) / 3)
        : mark === 3
          ? 0
          : mark === 6
            ? Math.PI / 2
            : Math.PI;

    const normalizedDeg = (((angleRad * 180) / Math.PI) % 360 + 360) % 360;

    return {
      mark,
      angleRad,
      angleDeg: Number(normalizedDeg.toFixed(2)),
      x: Number((centerX + radius * Math.cos(angleRad)).toFixed(4)),
      y: Number((centerY + radius * Math.sin(angleRad)).toFixed(4))
    };
  });
}
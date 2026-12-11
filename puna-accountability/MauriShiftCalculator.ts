export interface MauriState {
  integrity: number | null;
  connectivity: number | null;
  clarity: number | null;
  capability: number | null;
  continuity: number | null;
}

export function calculateMauriShift(
  previous: MauriState,
  current: MauriState
) {
  const dimensions = Object.keys(previous) as (keyof MauriState)[];

  const shifts = Object.fromEntries(
    dimensions.map(key => [
      key,
      previous[key] === null || current[key] === null
        ? null
        : current[key]! - previous[key]!
    ])
  );

  const values = Object.values(shifts).filter(
    (value): value is number => value !== null
  );

  const positive = values.filter(v => v > 0).length;
  const negative = values.filter(v => v < 0).length;

  let classification = "UNKNOWN";

  if (values.length > 0) {
    if (positive > 0 && negative > 0) classification = "MIXED";
    else if (positive > 0) classification = "POSITIVE";
    else if (negative > 0) classification = "NEGATIVE";
    else classification = "NEUTRAL";
  }

  return { shifts, classification };
}

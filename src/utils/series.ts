export function crossedAbove(left: readonly number[], right: readonly number[], index: number): boolean {
  if (index <= 0) {
    return false;
  }

  const previousLeft = left[index - 1];
  const previousRight = right[index - 1];
  const currentLeft = left[index];
  const currentRight = right[index];

  return (
    previousLeft !== undefined &&
    previousRight !== undefined &&
    currentLeft !== undefined &&
    currentRight !== undefined &&
    previousLeft <= previousRight &&
    currentLeft > currentRight
  );
}

export function crossedBelow(left: readonly number[], right: readonly number[], index: number): boolean {
  if (index <= 0) {
    return false;
  }

  const previousLeft = left[index - 1];
  const previousRight = right[index - 1];
  const currentLeft = left[index];
  const currentRight = right[index];

  return (
    previousLeft !== undefined &&
    previousRight !== undefined &&
    currentLeft !== undefined &&
    currentRight !== undefined &&
    previousLeft >= previousRight &&
    currentLeft < currentRight
  );
}

export function rollingMean(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }

  const sum = values.reduce((total, value) => total + value, 0);
  return sum / values.length;
}

export function standardDeviation(values: readonly number[]): number {
  if (values.length <= 1) {
    return 0;
  }

  const mean = rollingMean(values);
  const variance =
    values.reduce((total, value) => total + (value - mean) ** 2, 0) / (values.length - 1);

  return Math.sqrt(variance);
}

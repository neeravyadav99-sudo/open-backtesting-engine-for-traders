export function sma(values, length, index = values.length - 1) {
  const end = Math.min(index, values.length - 1);
  if (end < 0) return null;
  let sum = 0;
  let count = 0;
  for (let i = end; i >= 0 && count < length; i -= 1) {
    const value = values[i];
    if (Number.isFinite(value)) {
      sum += value;
      count += 1;
    }
  }
  return count < length ? null : sum / count;
}

export function emaSeries(values, length) {
  const out = [];
  const alpha = 2 / (length + 1);
  let previous = null;
  for (let i = 0; i < values.length; i += 1) {
    const value = Number(values[i]);
    if (!Number.isFinite(value)) {
      out.push(previous);
      continue;
    }
    previous = previous === null ? value : alpha * value + (1 - alpha) * previous;
    out.push(previous);
  }
  return out;
}

export function ema(values, length, index = values.length - 1) {
  return emaSeries(values.slice(0, index + 1), length).at(-1) ?? null;
}

export function wmaSeries(values, length) {
  const period = Math.max(1, Math.round(length));
  const out = new Array(values.length).fill(null);
  const weightSum = (period * (period + 1)) / 2;
  for (let i = 0; i < values.length; i += 1) {
    if (i < period - 1) continue;
    let sum = 0;
    let valid = true;
    for (let offset = 0; offset < period; offset += 1) {
      const value = Number(values[i - offset]);
      if (!Number.isFinite(value)) {
        valid = false;
        break;
      }
      sum += value * (period - offset);
    }
    out[i] = valid ? sum / weightSum : null;
  }
  return out;
}

export function rsiSeries(values, length = 14) {
  const out = new Array(values.length).fill(null);
  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);

    if (i <= length) {
      avgGain += gain;
      avgLoss += loss;
      if (i === length) {
        avgGain /= length;
        avgLoss /= length;
      }
    } else {
      avgGain = (avgGain * (length - 1) + gain) / length;
      avgLoss = (avgLoss * (length - 1) + loss) / length;
    }

    if (i >= length) {
      if (avgLoss === 0) {
        out[i] = 100;
      } else {
        const rs = avgGain / avgLoss;
        out[i] = 100 - 100 / (1 + rs);
      }
    }
  }

  return out;
}

export function atrSeries(bars, length = 14) {
  const tr = bars.map((bar, index) => {
    const previousClose = bars[index - 1]?.close ?? bar.close;
    return Math.max(
      bar.high - bar.low,
      Math.abs(bar.high - previousClose),
      Math.abs(bar.low - previousClose),
    );
  });

  const out = new Array(bars.length).fill(null);
  let current = 0;
  for (let i = 0; i < tr.length; i += 1) {
    if (i < length) {
      current += tr[i];
      if (i === length - 1) {
        current /= length;
        out[i] = current;
      }
    } else {
      current = (current * (length - 1) + tr[i]) / length;
      out[i] = current;
    }
  }
  return out;
}

export function highest(values, length, index = values.length - 1) {
  const start = Math.max(0, index - length + 1);
  return Math.max(...values.slice(start, index + 1));
}

export function lowest(values, length, index = values.length - 1) {
  const start = Math.max(0, index - length + 1);
  return Math.min(...values.slice(start, index + 1));
}

export function crossover(left, right, index) {
  if (index <= 0) return false;
  const lp = valueAt(left, index - 1);
  const rp = valueAt(right, index - 1);
  const lc = valueAt(left, index);
  const rc = valueAt(right, index);
  return [lp, rp, lc, rc].every(Number.isFinite) && lp <= rp && lc > rc;
}

export function crossunder(left, right, index) {
  if (index <= 0) return false;
  const lp = valueAt(left, index - 1);
  const rp = valueAt(right, index - 1);
  const lc = valueAt(left, index);
  const rc = valueAt(right, index);
  return [lp, rp, lc, rc].every(Number.isFinite) && lp >= rp && lc < rc;
}

function valueAt(value, index) {
  return Array.isArray(value) ? value[index] : value;
}

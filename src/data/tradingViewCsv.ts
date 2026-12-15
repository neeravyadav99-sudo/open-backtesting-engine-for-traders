import type { Bar } from "../types.js";

const TIMESTAMP_HEADERS = ["time", "timestamp", "date"];
const OPEN_HEADERS = ["open"];
const HIGH_HEADERS = ["high"];
const LOW_HEADERS = ["low"];
const CLOSE_HEADERS = ["close"];
const VOLUME_HEADERS = ["volume", "vol"];

export function parseTradingViewCsv(csv: string): Bar[] {
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    return [];
  }

  const rows = lines.map(parseCsvLine);
  const headers = rows[0]?.map(normalizeHeader) ?? [];
  const body = rows.slice(1);

  const timestampIndex = findRequiredColumn(headers, TIMESTAMP_HEADERS);
  const openIndex = findRequiredColumn(headers, OPEN_HEADERS);
  const highIndex = findRequiredColumn(headers, HIGH_HEADERS);
  const lowIndex = findRequiredColumn(headers, LOW_HEADERS);
  const closeIndex = findRequiredColumn(headers, CLOSE_HEADERS);
  const volumeIndex = findOptionalColumn(headers, VOLUME_HEADERS);

  return body.map((row) => {
    const timestampRaw = row[timestampIndex] ?? "";
    const timestamp = normalizeTimestamp(timestampRaw);

    return {
      timestamp,
      open: parseNumber(row[openIndex]),
      high: parseNumber(row[highIndex]),
      low: parseNumber(row[lowIndex]),
      close: parseNumber(row[closeIndex]),
      volume: volumeIndex === -1 ? 0 : parseNumber(row[volumeIndex]),
    };
  });
}

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (character === "\"") {
      if (inQuotes && nextCharacter === "\"") {
        current += "\"";
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (character === "," && !inQuotes) {
      values.push(current);
      current = "";
      continue;
    }

    current += character;
  }

  values.push(current);
  return values.map((value) => value.trim());
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/\s+/g, "_");
}

function findRequiredColumn(headers: readonly string[], candidates: readonly string[]): number {
  const index = findOptionalColumn(headers, candidates);
  if (index === -1) {
    throw new Error(`Missing required CSV column. Expected one of: ${candidates.join(", ")}`);
  }
  return index;
}

function findOptionalColumn(headers: readonly string[], candidates: readonly string[]): number {
  return headers.findIndex((header) => candidates.includes(header));
}

function normalizeTimestamp(raw: string): string {
  const cleaned = raw.replace(/^"|"$/g, "").trim();
  if (cleaned.includes("T")) {
    return cleaned.endsWith("Z") ? cleaned : `${cleaned}Z`;
  }
  if (cleaned.includes(" ")) {
    return cleaned.replace(" ", "T").endsWith("Z") ? cleaned.replace(" ", "T") : `${cleaned.replace(" ", "T")}Z`;
  }
  return cleaned;
}

function parseNumber(raw: string | undefined): number {
  if (raw === undefined) {
    return 0;
  }

  const normalized = raw.replace(/,/g, "");
  const parsed = Number(normalized);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid numeric value in CSV: ${raw}`);
  }
  return parsed;
}

type DataTableColumnWidthInput = {
  header?: string | null;
  schemaType?: string | null;
  sampleValue?: unknown;
};

type DataTableColumnKind = "boolean" | "date" | "json" | "number" | "text";

const MIN_DATA_TABLE_COLUMN_WIDTH = 96;
const MAX_DATA_TABLE_COLUMN_WIDTH = 360;
const DEFAULT_DATA_TABLE_COLUMN_WIDTH = 220;

export function getDataTableColumnWidth({
  header,
  schemaType,
  sampleValue,
}: DataTableColumnWidthInput): number {
  const kind = getDataTableColumnKind(schemaType, sampleValue);
  const baseWidth = getBaseWidthForKind(kind);
  const headerWidth = clamp(
    (header?.trim().length ?? 0) * 8 + 48,
    MIN_DATA_TABLE_COLUMN_WIDTH,
    MAX_DATA_TABLE_COLUMN_WIDTH,
  );

  return Math.max(baseWidth, headerWidth);
}

export function getDataTableColumnSizing(input: DataTableColumnWidthInput): {
  maxSize: number;
  minSize: number;
  size: number;
} {
  const size = getDataTableColumnWidth(input);

  return {
    size,
    minSize: size,
    maxSize: size,
  };
}

export { DEFAULT_DATA_TABLE_COLUMN_WIDTH };

function getDataTableColumnKind(
  schemaType?: string | null,
  sampleValue?: unknown,
): DataTableColumnKind {
  const normalizedSchemaType = schemaType?.trim().toLowerCase();

  if (normalizedSchemaType) {
    if (
      normalizedSchemaType.includes("int") ||
      normalizedSchemaType.includes("decimal") ||
      normalizedSchemaType.includes("numeric") ||
      normalizedSchemaType.includes("float") ||
      normalizedSchemaType.includes("double") ||
      normalizedSchemaType.includes("real")
    ) {
      return "number";
    }

    if (
      normalizedSchemaType.includes("date") ||
      normalizedSchemaType.includes("time") ||
      normalizedSchemaType.includes("year")
    ) {
      return "date";
    }

    if (
      normalizedSchemaType.includes("bool") ||
      normalizedSchemaType === "bit"
    ) {
      return "boolean";
    }

    if (
      normalizedSchemaType.includes("json") ||
      normalizedSchemaType.includes("array") ||
      normalizedSchemaType.includes("object") ||
      normalizedSchemaType.includes("map")
    ) {
      return "json";
    }
  }

  if (typeof sampleValue === "number" || typeof sampleValue === "bigint") {
    return "number";
  }

  if (typeof sampleValue === "boolean") {
    return "boolean";
  }

  if (sampleValue instanceof Date) {
    return "date";
  }

  if (Array.isArray(sampleValue) || isPlainObject(sampleValue)) {
    return "json";
  }

  return "text";
}

function getBaseWidthForKind(kind: DataTableColumnKind): number {
  if (kind === "number") {
    return 140;
  }

  if (kind === "boolean") {
    return 110;
  }

  if (kind === "date") {
    return 170;
  }

  if (kind === "json") {
    return 280;
  }

  return DEFAULT_DATA_TABLE_COLUMN_WIDTH;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

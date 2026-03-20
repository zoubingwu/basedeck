import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface DataTableCellMeta {
  displayName: string;
  icon: LucideIcon;
  type: "text" | "number" | "date" | "option" | "multiOption";
  dataType?: string;
}

export interface DataTableCellDetail {
  label: string;
  value: string;
}

const CELL_PREVIEW_LIMIT = 10000;

export function renderDataTableCellValue(value: unknown): ReactNode {
  if (value === null || value === undefined) {
    return <span className="text-muted-foreground italic">NULL</span>;
  }

  if (value === "") {
    return <span className="text-muted-foreground italic">EMPTY</span>;
  }

  return formatDataTableCellValue(value, "preview").slice(
    0,
    CELL_PREVIEW_LIMIT,
  );
}

export function isDataTableCellExpandable(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "";
}

export function getDataTableCellType(
  value: unknown,
  schemaType?: string | null,
): string {
  const normalizedSchemaType = schemaType?.trim();
  if (normalizedSchemaType) {
    return normalizedSchemaType;
  }

  if (Array.isArray(value)) {
    return "array";
  }

  if (value instanceof Date) {
    return "date";
  }

  if (value === null) {
    return "null";
  }

  return typeof value;
}

export function getDataTableCellValueText(value: unknown): string {
  if (value === null || value === undefined) {
    return "NULL";
  }

  if (value === "") {
    return "EMPTY";
  }

  return formatDataTableCellValue(value, "full");
}

export function getDataTableCellDetails(value: unknown): DataTableCellDetail[] {
  if (typeof value === "string") {
    return [{ label: "Length", value: String(value.length) }];
  }

  if (Array.isArray(value)) {
    return [{ label: "Items", value: String(value.length) }];
  }

  if (isRecord(value)) {
    return [{ label: "Keys", value: String(Object.keys(value).length) }];
  }

  return [];
}

function formatDataTableCellValue(
  value: unknown,
  mode: "full" | "preview",
): string {
  if (typeof value === "string") {
    return formatStringValue(value, mode);
  }

  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value) || isRecord(value)) {
    try {
      return JSON.stringify(value, jsonReplacer, mode === "full" ? 2 : 0);
    } catch {
      return String(value);
    }
  }

  return String(value);
}

function formatStringValue(value: string, mode: "full" | "preview"): string {
  const parsedJson = parseJsonLikeString(value);
  if (parsedJson === undefined) {
    return value;
  }

  return JSON.stringify(parsedJson, jsonReplacer, mode === "full" ? 2 : 0);
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") {
    return `${value}n`;
  }

  return value;
}

function parseJsonLikeString(value: string): unknown {
  const trimmed = value.trim();
  if (
    trimmed.length < 2 ||
    (!trimmed.startsWith("{") && !trimmed.startsWith("["))
  ) {
    return undefined;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

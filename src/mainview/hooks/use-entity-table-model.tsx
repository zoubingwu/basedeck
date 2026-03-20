import type { EntityDataPage } from "@shared/contracts";
import {
  type CellContext,
  type ColumnDef,
  getCoreRowModel,
  getPaginationRowModel,
  type PaginationState,
  type Table as ReactTable,
  type Updater,
  useReactTable,
} from "@tanstack/react-table";
import { useMemoizedFn } from "ahooks";
import { CalendarIcon, HashIcon, TypeIcon } from "lucide-react";
import { useMemo } from "react";
import {
  type DataTableCellMeta,
  renderDataTableCellValue,
} from "@/lib/data-table-cell";

type TableRowData = Record<string, any>;

type UseEntityTableModelInput = {
  entityData: EntityDataPage | undefined;
  pageIndex: number;
  pageSize: number;
  setPagination: (pageIndex: number, pageSize: number) => void;
  totalRowCount: number | undefined;
};

export function useEntityTableModel({
  entityData,
  pageIndex,
  pageSize,
  setPagination,
  totalRowCount,
}: UseEntityTableModelInput): ReactTable<TableRowData> {
  const columns = useMemo<ColumnDef<TableRowData>[]>(() => {
    const renderCell = (info: CellContext<TableRowData, unknown>) =>
      renderDataTableCellValue(info.getValue());

    if (!entityData?.fields) {
      return [];
    }

    return entityData.fields.map(
      (field): ColumnDef<TableRowData> => ({
        accessorKey: field.name,
        header: field.name,
        cell: renderCell,
        meta: {
          displayName: field.name,
          icon: getColumnIcon(field.type),
          type: getColumnFilterType(field.type),
          dataType: field.type,
        } as DataTableCellMeta,
      }),
    );
  }, [entityData?.fields]);

  const pagination = useMemo(
    () => ({
      pageIndex,
      pageSize,
    }),
    [pageIndex, pageSize],
  );

  const pageCount = useMemo(() => {
    if (totalRowCount != null && totalRowCount >= 0) {
      return Math.ceil(totalRowCount / pageSize);
    }
    return -1;
  }, [pageSize, totalRowCount]);

  const handlePaginationChange = useMemoizedFn(
    (updaterOrValue: Updater<PaginationState>) => {
      const nextPagination =
        typeof updaterOrValue === "function"
          ? updaterOrValue(pagination)
          : updaterOrValue;

      setPagination(nextPagination.pageIndex, nextPagination.pageSize);
    },
  );

  const data = useMemo(() => entityData?.rows ?? [], [entityData]);

  return useReactTable({
    data,
    columns,
    state: {
      pagination,
    },
    manualPagination: true,
    pageCount,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    defaultColumn: {
      minSize: 0,
      size: Number.MAX_SAFE_INTEGER,
      maxSize: Number.MAX_SAFE_INTEGER,
    },
  });
}

function getColumnFilterType(fieldType: string): "date" | "number" | "text" {
  const normalizedType = fieldType.trim().toLowerCase();

  if (
    normalizedType.includes("int") ||
    normalizedType.includes("decimal") ||
    normalizedType.includes("numeric") ||
    normalizedType.includes("float") ||
    normalizedType.includes("double") ||
    normalizedType.includes("real")
  ) {
    return "number";
  }

  if (
    normalizedType.includes("date") ||
    normalizedType.includes("time") ||
    normalizedType.includes("year")
  ) {
    return "date";
  }

  return "text";
}

function getColumnIcon(fieldType: string) {
  const filterType = getColumnFilterType(fieldType);

  if (filterType === "number") {
    return HashIcon;
  }

  if (filterType === "date") {
    return CalendarIcon;
  }

  return TypeIcon;
}

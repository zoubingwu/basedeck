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
import { useMemo } from "react";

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
    const renderCell = (info: CellContext<TableRowData, unknown>) => {
      const value = info.getValue();
      if (value === null || value === undefined) {
        return <span className="text-muted-foreground italic">NULL</span>;
      }
      if (value === "") {
        return <span className="text-muted-foreground italic">EMPTY</span>;
      }
      return String(value).slice(0, 10000);
    };

    if (!entityData?.fields) {
      return [];
    }

    return entityData.fields.map(
      (field): ColumnDef<TableRowData> => ({
        accessorKey: field.name,
        header: field.name,
        cell: renderCell,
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

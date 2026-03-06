import type { DataEntityRef, EntityDataPage } from "@shared/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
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
import { toast } from "sonner";
import { api } from "@/bridge";

type TableRowData = Record<string, any>;

export type TableViewState = "init" | "loading" | "data" | "empty";

function entityTitle(entity: DataEntityRef | null): string {
  if (!entity) {
    return "";
  }

  const namespaceTitle = entity.namespaceDisplayName || entity.namespace;
  if (namespaceTitle) {
    return `${namespaceTitle}.${entity.name}`;
  }

  return entity.name;
}

type UseEntityTableStateInput = {
  appendActivityLog: (log: string) => void;
  isInitializing: boolean;
  pageIndex: number;
  pageSize: number;
  selectedEntity: DataEntityRef | null;
  setPagination: (pageIndex: number, pageSize: number) => void;
};

export function useEntityTableState({
  appendActivityLog,
  isInitializing,
  pageIndex,
  pageSize,
  selectedEntity,
  setPagination,
}: UseEntityTableStateInput): {
  table: ReactTable<TableRowData>;
  tableViewState: TableViewState;
  totalRowCount: number | undefined;
} {
  const { data: entityData, isFetching: isFetchingEntityData } = useQuery<
    EntityDataPage,
    Error
  >({
    enabled: Boolean(selectedEntity),
    queryKey: ["entityData", selectedEntity, pageSize, pageIndex],
    queryFn: async () => {
      if (!selectedEntity) {
        throw new Error("entity selection is required");
      }

      const titleTarget = entityTitle(selectedEntity);

      try {
        appendActivityLog(`Fetching data from ${titleTarget}...`);
        const response = await api.query.readEntity({
          entity: selectedEntity,
          limit: pageSize,
          offset: pageIndex * pageSize,
        });
        appendActivityLog(`Fetched data from ${titleTarget}`);
        return response;
      } catch (error: unknown) {
        appendActivityLog(
          `Error fetching ${titleTarget}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        toast.error("Error fetching entity data", {
          description:
            error instanceof Error ? error.message : String(error ?? "unknown"),
        });
        throw error;
      }
    },
    placeholderData: keepPreviousData,
  });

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

  const totalRowCount = entityData?.totalRows;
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

  const table = useReactTable({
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

  const tableViewState: TableViewState = (() => {
    if (isInitializing) {
      return "init";
    }

    if (isFetchingEntityData) {
      return "loading";
    }

    if (selectedEntity && entityData?.fields?.length) {
      return "data";
    }

    return "empty";
  })();

  return {
    table,
    tableViewState,
    totalRowCount,
  };
}

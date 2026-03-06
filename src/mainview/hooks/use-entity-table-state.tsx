import type { DataEntityRef } from "@shared/contracts";
import type { Table as ReactTable } from "@tanstack/react-table";
import {
  type TableViewState,
  useEntityDataQuery,
} from "./use-entity-data-query";
import { useEntityTableModel } from "./use-entity-table-model";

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
  table: ReactTable<Record<string, any>>;
  tableViewState: TableViewState;
  totalRowCount: number | undefined;
} {
  const { entityData, tableViewState, totalRowCount } = useEntityDataQuery({
    appendActivityLog,
    isInitializing,
    pageIndex,
    pageSize,
    selectedEntity,
  });
  const table = useEntityTableModel({
    entityData,
    pageIndex,
    pageSize,
    setPagination,
    totalRowCount,
  });

  return {
    table,
    tableViewState,
    totalRowCount,
  };
}

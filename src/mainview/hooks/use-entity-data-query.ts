import type { DataEntityRef, EntityDataPage } from "@shared/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/bridge";
import { queryKeys } from "@/lib/query-keys";

export type TableViewState = "init" | "loading" | "data" | "empty";

function entityCacheKey(entity: DataEntityRef | null): string {
  if (!entity) {
    return "";
  }

  return [
    entity.connectorKind,
    entity.entityType,
    entity.namespace || "",
    entity.name,
  ].join(":");
}

type UseEntityDataQueryInput = {
  connectionId?: string | null;
  isInitializing: boolean;
  pageIndex: number;
  pageSize: number;
  selectedEntity: DataEntityRef | null;
};

export function useEntityDataQuery({
  connectionId,
  isInitializing,
  pageIndex,
  pageSize,
  selectedEntity,
}: UseEntityDataQueryInput) {
  const {
    data: entityData,
    error: entityDataError,
    isFetching: isFetchingEntityData,
    refetch: refetchEntityData,
  } = useQuery<EntityDataPage, Error>({
    enabled: Boolean(selectedEntity),
    queryKey: queryKeys.entityData(
      connectionId,
      entityCacheKey(selectedEntity),
      pageSize,
      pageIndex,
    ),
    queryFn: async () => {
      if (!selectedEntity) {
        throw new Error("entity selection is required");
      }

      return await api.query.readEntity({
        entity: selectedEntity,
        limit: pageSize,
        offset: pageIndex * pageSize,
      });
    },
    meta: {
      errorMode: "inline",
    },
    placeholderData: keepPreviousData,
  });

  const hasSelectedEntityData =
    Boolean(selectedEntity) &&
    entityData?.entity.connectorKind === selectedEntity?.connectorKind &&
    entityData?.entity.entityType === selectedEntity?.entityType &&
    entityData?.entity.namespace === selectedEntity?.namespace &&
    entityData?.entity.name === selectedEntity?.name;

  const tableViewState: TableViewState = (() => {
    if (isInitializing) {
      return "init";
    }

    if (isFetchingEntityData && !hasSelectedEntityData) {
      return "loading";
    }

    if (hasSelectedEntityData && entityData?.fields?.length) {
      return "data";
    }

    return "empty";
  })();

  return {
    entityData,
    entityDataError,
    isRefreshingCurrentPage: isFetchingEntityData && hasSelectedEntityData,
    refetchCurrentPage: refetchEntityData,
    tableViewState,
    totalRowCount: entityData?.totalRows,
  };
}

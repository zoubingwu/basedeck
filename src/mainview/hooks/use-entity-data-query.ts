import type { DataEntityRef, EntityDataPage } from "@shared/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/bridge";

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

type UseEntityDataQueryInput = {
  appendActivityLog: (log: string) => void;
  isInitializing: boolean;
  pageIndex: number;
  pageSize: number;
  selectedEntity: DataEntityRef | null;
};

export function useEntityDataQuery({
  appendActivityLog,
  isInitializing,
  pageIndex,
  pageSize,
  selectedEntity,
}: UseEntityDataQueryInput) {
  const {
    data: entityData,
    isFetching: isFetchingEntityData,
    refetch: refetchEntityData,
  } = useQuery<EntityDataPage, Error>({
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
    isRefreshingCurrentPage: isFetchingEntityData && hasSelectedEntityData,
    refetchCurrentPage: refetchEntityData,
    tableViewState,
    totalRowCount: entityData?.totalRows,
  };
}

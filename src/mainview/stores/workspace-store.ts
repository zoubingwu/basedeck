import type { DataEntityRef } from "@shared/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type UpdateStatusState = "idle" | "installing" | "ready";

export const DEFAULT_PAGE_SIZE = 50;
export const DEFAULT_DB_TREE_WIDTH = 240;
export const DEFAULT_AI_PANEL_WIDTH = 300;

const LAYOUT_STORAGE_KEY = "velodeck:workspace-layout";

type WorkspaceStore = {
  selectedEntity: DataEntityRef | null;
  selectedEntityNodeId: string;
  pageSize: number;
  pageIndex: number;
  activityLog: string[];
  dbTreeWidth: number;
  aiPanelWidth: number;
  showAIPanel: boolean;
  updateStatus: UpdateStatusState;
  selectEntity: (entity: DataEntityRef) => void;
  setPagination: (pageIndex: number, pageSize: number) => void;
  appendActivityLog: (log: string) => void;
  setDbTreeWidth: (width: number) => void;
  setAiPanelWidth: (width: number) => void;
  toggleAIPanel: () => void;
  setUpdateStatus: (status: UpdateStatusState) => void;
  resetRuntime: () => void;
};

const runtimeDefaults = {
  selectedEntity: null,
  selectedEntityNodeId: "",
  pageSize: DEFAULT_PAGE_SIZE,
  pageIndex: 0,
  activityLog: [],
  updateStatus: "idle" as UpdateStatusState,
};

export const useWorkspaceStore = create<WorkspaceStore>()(
  persist(
    (set) => ({
      ...runtimeDefaults,
      dbTreeWidth: DEFAULT_DB_TREE_WIDTH,
      aiPanelWidth: DEFAULT_AI_PANEL_WIDTH,
      showAIPanel: false,
      selectEntity: (entity) =>
        set({
          selectedEntity: entity,
          selectedEntityNodeId: entity.nodeId || "",
          pageIndex: 0,
        }),
      setPagination: (pageIndex, pageSize) =>
        set({
          pageIndex: Math.max(0, Math.trunc(pageIndex)),
          pageSize: Math.max(1, Math.trunc(pageSize)),
        }),
      appendActivityLog: (log) =>
        set((state) => ({
          activityLog: [...state.activityLog, log],
        })),
      setDbTreeWidth: (width) => set({ dbTreeWidth: width }),
      setAiPanelWidth: (width) => set({ aiPanelWidth: width }),
      toggleAIPanel: () =>
        set((state) => ({
          showAIPanel: !state.showAIPanel,
        })),
      setUpdateStatus: (status) => set({ updateStatus: status }),
      resetRuntime: () =>
        set({
          ...runtimeDefaults,
        }),
    }),
    {
      name: LAYOUT_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        dbTreeWidth: state.dbTreeWidth,
        aiPanelWidth: state.aiPanelWidth,
        showAIPanel: state.showAIPanel,
      }),
    },
  ),
);

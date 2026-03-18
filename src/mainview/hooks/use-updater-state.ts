import { useMemoizedFn } from "ahooks";
import { useEffect, useRef } from "react";
import { api, onEvent } from "@/bridge";
import type { UpdateStatusState } from "@/stores/workspace-store";

const UPDATE_CHECK_INTERVAL_MS = 8 * 60 * 60 * 1000;
const UPDATE_INSTALLING_MESSAGE = "Installing update...";
const UPDATE_READY_MESSAGE = "Click to restart and update";
const INSTALLING_UPDATE_STATUSES = new Set([
  "download-starting",
  "checking-local-tar",
  "local-tar-found",
  "local-tar-missing",
  "fetching-patch",
  "patch-found",
  "patch-not-found",
  "downloading-patch",
  "applying-patch",
  "extracting-version",
  "patch-chain-complete",
  "downloading-full-bundle",
  "download-progress",
  "decompressing",
  "applying",
  "extracting",
  "replacing-app",
  "launching-new-version",
]);

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error ?? "unknown error");
}

type UseUpdaterStateInput = {
  activityLog: string[];
  appendActivityLog: (log: string) => void;
  setUpdateStatus: (status: UpdateStatusState) => void;
  updateStatus: UpdateStatusState;
};

export function useUpdaterState({
  activityLog,
  appendActivityLog,
  setUpdateStatus,
  updateStatus,
}: UseUpdaterStateInput) {
  const updateFlowRunningRef = useRef(false);
  const applyUpdateRunningRef = useRef(false);
  const updateCheckTimerRef = useRef<number | null>(null);

  const runAutoUpdateCheck = useMemoizedFn(async (silent = false) => {
    if (updateFlowRunningRef.current || updateStatus === "ready") {
      return;
    }

    updateFlowRunningRef.current = true;

    try {
      const localInfo = await api.updater.getLocalInfo();
      if (localInfo.channel === "dev" || !localInfo.baseUrl.trim()) {
        return;
      }

      const checkResult = await api.updater.checkForUpdate();
      if (checkResult.updateReady) {
        setUpdateStatus("ready");
        return;
      }

      if (checkResult.error || !checkResult.updateAvailable) {
        if (checkResult.updateMode === "manual" && !silent) {
          if (
            checkResult.entitlementLimited &&
            checkResult.latestOverallVersion
          ) {
            appendActivityLog(
              `A newer Pro release (${checkResult.latestOverallVersion}) exists, but this install is already on the newest version allowed for your license.`,
            );
          } else if (checkResult.version) {
            appendActivityLog(
              `Pro update ${checkResult.version} is available. Use Check for Updates from the app menu to download it.`,
            );
          }
        }
        return;
      }

      if (checkResult.updateMode === "manual") {
        if (!silent && checkResult.version) {
          appendActivityLog(
            `Pro update ${checkResult.version} is available. Use Check for Updates from the app menu to download it.`,
          );
        }
        return;
      }

      setUpdateStatus("installing");
      const downloadResult = await api.updater.downloadUpdate();

      if (downloadResult.error) {
        setUpdateStatus("idle");
        appendActivityLog(`Update download failed: ${downloadResult.error}`);
        return;
      }

      if (downloadResult.updateReady) {
        setUpdateStatus("ready");
      }
    } catch (error) {
      setUpdateStatus("idle");
      if (!silent) {
        appendActivityLog(`Update check failed: ${toErrorMessage(error)}`);
      }
    } finally {
      updateFlowRunningRef.current = false;
    }
  });

  const applyDownloadedUpdate = useMemoizedFn(async () => {
    if (applyUpdateRunningRef.current || updateStatus !== "ready") {
      return;
    }

    applyUpdateRunningRef.current = true;

    try {
      setUpdateStatus("installing");
      await api.updater.applyUpdate();
    } catch (error) {
      setUpdateStatus("idle");
      appendActivityLog(`Update apply failed: ${toErrorMessage(error)}`);
    } finally {
      applyUpdateRunningRef.current = false;
    }
  });

  useEffect(() => {
    void runAutoUpdateCheck();
    updateCheckTimerRef.current = window.setInterval(() => {
      void runAutoUpdateCheck(true);
    }, UPDATE_CHECK_INTERVAL_MS);

    const cleanupUpdateStatus = onEvent("app:update:status", (payload) => {
      if (payload.status === "download-complete") {
        setUpdateStatus("ready");
        return;
      }

      if (INSTALLING_UPDATE_STATUSES.has(payload.status)) {
        setUpdateStatus("installing");
        return;
      }

      if (payload.status === "error") {
        setUpdateStatus("idle");
        appendActivityLog(`Update failed: ${payload.message}`);
      }
    });

    return () => {
      cleanupUpdateStatus();
      if (updateCheckTimerRef.current !== null) {
        window.clearInterval(updateCheckTimerRef.current);
        updateCheckTimerRef.current = null;
      }
    };
  }, [runAutoUpdateCheck, setUpdateStatus]);

  const hasUpdatePriority = updateStatus !== "idle";
  const showUpdateInstalling = updateStatus === "installing";
  const showUpdateReady = updateStatus === "ready";
  const statusBarMessage = hasUpdatePriority
    ? showUpdateReady
      ? UPDATE_READY_MESSAGE
      : UPDATE_INSTALLING_MESSAGE
    : activityLog.length > 0
      ? activityLog[activityLog.length - 1]
      : "";

  return {
    applyDownloadedUpdate,
    hasUpdatePriority,
    showUpdateInstalling,
    showUpdateReady,
    statusBarMessage,
  };
}

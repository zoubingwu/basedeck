import { useMemoizedFn } from "ahooks";
import { useEffect, useRef, useState } from "react";
import { api, onEvent } from "@/bridge";
import type { UpdateStatusState } from "@/stores/workspace-store";

const UPDATE_CHECK_INTERVAL_MS = 8 * 60 * 60 * 1000;
const UPDATE_INSTALLING_MESSAGE = "Updating...";
const UPDATE_READY_MESSAGE = "Click to restart and update";
const UPDATE_CHECK_FAILED_MESSAGE = "Update check failed";
const UPDATE_LIMITED_MESSAGE = "Update not included";
const UPDATE_DOWNLOAD_FAILED_MESSAGE = "Download failed";
const UPDATE_APPLY_FAILED_MESSAGE = "Install failed";
const UPDATE_FAILED_MESSAGE = "Update failed";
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

type UseUpdaterStateInput = {
  setUpdateStatus: (status: UpdateStatusState) => void;
  updateStatus: UpdateStatusState;
};

export function useUpdaterState({
  setUpdateStatus,
  updateStatus,
}: UseUpdaterStateInput) {
  const updateFlowRunningRef = useRef(false);
  const applyUpdateRunningRef = useRef(false);
  const updateCheckTimerRef = useRef<number | null>(null);
  const [updateMessage, setUpdateMessage] = useState("");

  const setReadyState = useMemoizedFn(() => {
    setUpdateMessage("");
    setUpdateStatus("ready");
  });

  const runAutoUpdateCheck = useMemoizedFn(async (silent = false) => {
    if (updateFlowRunningRef.current || updateStatus === "ready") {
      return;
    }

    updateFlowRunningRef.current = true;

    try {
      const localInfo = await api.updater.getLocalInfo();
      if (localInfo.channel === "dev") {
        return;
      }

      const checkResult = await api.updater.checkForUpdate();
      if (checkResult.updateReady) {
        setReadyState();
        return;
      }

      if (checkResult.error) {
        setUpdateStatus("idle");
        if (!silent) {
          setUpdateMessage(UPDATE_CHECK_FAILED_MESSAGE);
        }
        return;
      }

      if (!checkResult.updateAvailable) {
        setUpdateStatus("idle");
        if (
          !silent &&
          checkResult.entitlementLimited &&
          checkResult.latestPublicVersion
        ) {
          setUpdateMessage(UPDATE_LIMITED_MESSAGE);
        } else if (!silent) {
          setUpdateMessage("");
        }
        return;
      }

      setUpdateMessage("");
      setUpdateStatus("installing");
      const downloadResult = await api.updater.downloadUpdate();

      if (downloadResult.error) {
        setUpdateStatus("idle");
        setUpdateMessage(UPDATE_DOWNLOAD_FAILED_MESSAGE);
        return;
      }

      if (downloadResult.updateReady) {
        setReadyState();
      }
    } catch (error) {
      setUpdateStatus("idle");
      if (!silent) {
        setUpdateMessage(UPDATE_CHECK_FAILED_MESSAGE);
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
    } catch {
      setUpdateStatus("idle");
      setUpdateMessage(UPDATE_APPLY_FAILED_MESSAGE);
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
        setReadyState();
        return;
      }

      if (INSTALLING_UPDATE_STATUSES.has(payload.status)) {
        setUpdateStatus("installing");
        return;
      }

      if (payload.status === "error") {
        setUpdateStatus("idle");
        setUpdateMessage(UPDATE_FAILED_MESSAGE);
      }
    });

    return () => {
      cleanupUpdateStatus();
      if (updateCheckTimerRef.current !== null) {
        window.clearInterval(updateCheckTimerRef.current);
        updateCheckTimerRef.current = null;
      }
    };
  }, [runAutoUpdateCheck, setReadyState, setUpdateStatus]);

  const hasUpdatePriority = updateStatus !== "idle";
  const showUpdateInstalling = updateStatus === "installing";
  const showUpdateReady = updateStatus === "ready";
  const statusBarMessage = hasUpdatePriority
    ? showUpdateReady
      ? UPDATE_READY_MESSAGE
      : UPDATE_INSTALLING_MESSAGE
    : updateMessage;

  return {
    applyDownloadedUpdate,
    hasUpdatePriority,
    showUpdateInstalling,
    showUpdateReady,
    statusBarMessage,
  };
}

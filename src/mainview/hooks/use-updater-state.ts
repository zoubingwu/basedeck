import { useMemoizedFn } from "ahooks";
import { useEffect, useRef, useState } from "react";
import { api, onEvent } from "@/bridge";
import { getUpdateRetryDelayMs } from "@/lib/update-retry-policy";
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
  const retryTimerRef = useRef<number | null>(null);
  const nextRetryAttemptRef = useRef(1);
  const [updateMessage, setUpdateMessage] = useState("");
  const [canRetryUpdate, setCanRetryUpdate] = useState(false);

  const clearRetryTimer = useMemoizedFn(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  });

  const resetRetryState = useMemoizedFn(() => {
    clearRetryTimer();
    nextRetryAttemptRef.current = 1;
    setCanRetryUpdate(false);
  });

  const setIdleMessage = useMemoizedFn(
    (message: string, options?: { retryable?: boolean }) => {
      setUpdateStatus("idle");
      setUpdateMessage(message);
      setCanRetryUpdate(options?.retryable === true);
    },
  );

  const setReadyState = useMemoizedFn(() => {
    resetRetryState();
    setUpdateMessage("");
    setUpdateStatus("ready");
  });

  const handleUpdateFailure = useMemoizedFn(
    (message: string, options?: { showImmediately?: boolean }) => {
      setUpdateStatus("idle");

      if (options?.showImmediately === true) {
        resetRetryState();
        setIdleMessage(message, { retryable: true });
        return;
      }

      if (retryTimerRef.current !== null) {
        return;
      }

      const retryAttempt = nextRetryAttemptRef.current;
      const retryDelayMs = getUpdateRetryDelayMs(retryAttempt);
      if (retryDelayMs !== null) {
        nextRetryAttemptRef.current += 1;
        setUpdateMessage("");
        setCanRetryUpdate(false);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          void runAutoUpdateCheck(true);
        }, retryDelayMs);
        return;
      }

      setIdleMessage(message, { retryable: true });
    },
  );

  const runAutoUpdateCheck = useMemoizedFn(async (silent = false) => {
    if (updateFlowRunningRef.current || updateStatus === "ready") {
      return;
    }

    updateFlowRunningRef.current = true;
    let failureMessage = UPDATE_CHECK_FAILED_MESSAGE;

    try {
      const localInfo = await api.updater.getLocalInfo();
      if (localInfo.channel === "dev") {
        resetRetryState();
        setUpdateMessage("");
        return;
      }

      const checkResult = await api.updater.checkForUpdate();
      if (checkResult.updateReady) {
        setReadyState();
        return;
      }

      if (checkResult.error) {
        handleUpdateFailure(UPDATE_CHECK_FAILED_MESSAGE);
        return;
      }

      resetRetryState();

      if (!checkResult.updateAvailable) {
        if (
          !silent &&
          checkResult.entitlementLimited &&
          checkResult.latestPublicVersion
        ) {
          setIdleMessage(UPDATE_LIMITED_MESSAGE);
        } else {
          setIdleMessage("");
        }
        return;
      }

      setUpdateMessage("");
      setCanRetryUpdate(false);
      setUpdateStatus("installing");
      failureMessage = UPDATE_DOWNLOAD_FAILED_MESSAGE;
      const downloadResult = await api.updater.downloadUpdate();

      if (downloadResult.error) {
        handleUpdateFailure(UPDATE_DOWNLOAD_FAILED_MESSAGE);
        return;
      }

      if (downloadResult.updateReady) {
        setReadyState();
      }
    } catch {
      handleUpdateFailure(failureMessage);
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
      handleUpdateFailure(UPDATE_APPLY_FAILED_MESSAGE, {
        showImmediately: true,
      });
    } finally {
      applyUpdateRunningRef.current = false;
    }
  });

  const retryUpdateCheck = useMemoizedFn(async () => {
    resetRetryState();
    setUpdateMessage("");
    await runAutoUpdateCheck();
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
        resetRetryState();
        setUpdateMessage("");
        setUpdateStatus("installing");
        return;
      }

      if (payload.status === "error") {
        handleUpdateFailure(UPDATE_FAILED_MESSAGE);
      }
    });

    return () => {
      cleanupUpdateStatus();
      clearRetryTimer();
      if (updateCheckTimerRef.current !== null) {
        window.clearInterval(updateCheckTimerRef.current);
        updateCheckTimerRef.current = null;
      }
    };
  }, [
    clearRetryTimer,
    handleUpdateFailure,
    resetRetryState,
    runAutoUpdateCheck,
    setReadyState,
    setUpdateStatus,
  ]);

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
    canRetryUpdate,
    hasUpdatePriority,
    retryUpdateCheck,
    showUpdateInstalling,
    showUpdateReady,
    statusBarMessage,
  };
}

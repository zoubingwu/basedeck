import { DEFAULT_WEBSITE_URL } from "@shared/app-identity";
import {
  type ConnectionProfile,
  type ConnectorFormField,
  type ConnectorKind,
  type ConnectorManifest,
  hasProAccess,
  isConnectorKind,
} from "@shared/contracts";
import { readBooleanOption, readStringOption } from "@shared/options";
import { Loader } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/bridge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAppShellStore } from "@/stores/app-shell-store";
import { getBigQueryCredentialUiState } from "./connection-form-bigquery";

type ConnectionFormDialogProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onConnectionSaved: (id: string, profile: ConnectionProfile) => void;
  defaultValues: {
    id: string;
    name: string;
    profile: ConnectionProfile;
  } | null;
  isEditing?: boolean;
  savedConnections: Record<string, ConnectionProfile>;
  connectorManifests: ConnectorManifest[];
};

const falseyTLSValues = new Set([
  "0",
  "false",
  "no",
  "off",
  "disable",
  "disabled",
  "none",
]);

const BIGQUERY_JSON_KEY_GUIDE_URL = `${DEFAULT_WEBSITE_URL}/guides/bigquery-json-key`;
const D1_API_TOKEN_GUIDE_URL = `${DEFAULT_WEBSITE_URL}/guides/cloudflare-d1-api-token`;
const EXISTING_BIGQUERY_KEY_LABEL = "Current JSON key stored in Keychain";
const COMPACT_FIELD_KEYS = new Set([
  "host",
  "port",
  "user",
  "password",
  "dbName",
  "useTLS",
  "projectId",
  "defaultDataset",
  "accountId",
  "databaseId",
  "sshHost",
  "sshPort",
  "sshUser",
  "sshPassword",
  "sshPassphrase",
]);

function createDefaultOptions(
  manifest: ConnectorManifest | undefined,
): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const field of manifest?.formFields || []) {
    if (field.defaultValue !== undefined) {
      options[field.key] = field.defaultValue;
      continue;
    }

    if (field.type === "boolean") {
      options[field.key] = false;
      continue;
    }

    options[field.key] = "";
  }

  return options;
}

function createDefaultProfile(
  manifests: ConnectorManifest[],
  kind?: ConnectorKind,
): ConnectionProfile {
  const selected =
    manifests.find((item) => item.kind === kind) || manifests[0] || null;

  return {
    kind: selected?.kind || "mysql",
    options: createDefaultOptions(selected || undefined),
  };
}

function parseConnectionString(connectionString: string): ConnectionProfile {
  const input = connectionString.trim();
  if (!input) {
    throw new Error("Connection string cannot be empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error(
      "Invalid URL format. Example: mysql://user:password@host:3306/dbname?tls=true",
    );
  }

  const protocol = parsed.protocol.toLowerCase();
  const isMySQL = ["mysql:", "mysql2:"].includes(protocol);
  const isTiDB = protocol === "tidb:";
  const isPostgres = ["postgres:", "postgresql:"].includes(protocol);

  if (!isMySQL && !isTiDB && !isPostgres) {
    throw new Error(
      "Unsupported protocol. Use mysql://, tidb://, postgres://, or postgresql://",
    );
  }

  if (!parsed.hostname) {
    throw new Error("Connection URL must include a host.");
  }

  const tlsRaw =
    parsed.searchParams.get("tls") ??
    parsed.searchParams.get("ssl") ??
    parsed.searchParams.get("ssl-mode") ??
    parsed.searchParams.get("sslmode");

  const tlsValue = tlsRaw?.trim().toLowerCase();
  const useTLS =
    tlsValue === undefined
      ? parsed.hostname.includes(".tidbcloud.com")
      : !falseyTLSValues.has(tlsValue);

  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));

  if (isMySQL || isTiDB) {
    return {
      kind: isTiDB ? "tidb" : "mysql",
      options: {
        host: parsed.hostname,
        port: parsed.port || (isTiDB ? "4000" : "3306"),
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        dbName,
        useTLS,
      },
    };
  }

  return {
    kind: "postgres",
    options: {
      host: parsed.hostname,
      port: parsed.port || "5432",
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      dbName,
      useTLS,
    },
  };
}

function isImportableKind(kind: ConnectorKind): boolean {
  return kind === "mysql" || kind === "tidb" || kind === "postgres";
}

function shouldRenderField(
  profile: ConnectionProfile,
  field: ConnectorFormField,
): boolean {
  if (profile.kind === "bigquery") {
    return (
      field.key === "projectId" ||
      field.key === "defaultDataset" ||
      field.key === "serviceAccountJson"
    );
  }

  const sshEnabled = readBooleanOption(profile.options, "sshEnabled", false);

  if (field.key.startsWith("ssh")) {
    if (field.key === "sshEnabled") {
      return true;
    }

    if (!sshEnabled) {
      return false;
    }

    if (field.key === "sshPrivateKeyPath" || field.key === "sshPassphrase") {
      return readBooleanOption(profile.options, "sshUseKey", false);
    }

    return true;
  }

  return true;
}

function isSecretField(field: ConnectorFormField): boolean {
  return field.type === "password" || field.secret === true;
}

function mergeFieldDescription(
  description: string | undefined,
  detail: string,
): string {
  return description ? `${description} ${detail}` : detail;
}

function getSecretFieldUiState(
  field: ConnectorFormField,
  input: {
    value: string;
    isEditing: boolean;
    willDeleteOnSave: boolean;
  },
): {
  helperText: string;
  placeholder: string | undefined;
} {
  if (input.willDeleteOnSave) {
    return {
      helperText: mergeFieldDescription(
        field.description,
        "Save to remove the stored value from Keychain.",
      ),
      placeholder: "Will delete on save",
    };
  }

  const hasDraftValue = input.value.trim().length > 0;

  if (hasDraftValue) {
    return {
      helperText: mergeFieldDescription(
        field.description,
        input.isEditing
          ? "New value will replace the stored value in Keychain when you save."
          : "Will be saved in Keychain when you save.",
      ),
      placeholder: field.placeholder,
    };
  }

  if (input.isEditing) {
    return {
      helperText: mergeFieldDescription(
        field.description,
        "Current value is stored in Keychain and is not shown. Leave blank to keep it, enter a new value to replace it, or clear and save to remove it.",
      ),
      placeholder: "Leave blank to keep stored value",
    };
  }

  return {
    helperText: mergeFieldDescription(
      field.description,
      field.required
        ? "Saved in Keychain when you save."
        : "If provided, saved in Keychain when you save.",
    ),
    placeholder: field.placeholder,
  };
}

function isSSHField(field: ConnectorFormField): boolean {
  return field.key.startsWith("ssh");
}

function isCompactField(field: ConnectorFormField): boolean {
  return COMPACT_FIELD_KEYS.has(field.key);
}

function getFieldSpanClass(
  field: ConnectorFormField,
  expandSingleField = false,
): string {
  if (expandSingleField || !isCompactField(field)) {
    return "sm:col-span-2";
  }

  return "sm:col-span-1";
}

function buildFieldRows(fields: ConnectorFormField[]): ConnectorFormField[][] {
  const rows: ConnectorFormField[][] = [];
  let pendingCompactField: ConnectorFormField | null = null;

  for (const field of fields) {
    if (!isCompactField(field)) {
      if (pendingCompactField) {
        rows.push([pendingCompactField]);
        pendingCompactField = null;
      }

      rows.push([field]);
      continue;
    }

    if (pendingCompactField) {
      rows.push([pendingCompactField, field]);
      pendingCompactField = null;
      continue;
    }

    pendingCompactField = field;
  }

  if (pendingCompactField) {
    rows.push([pendingCompactField]);
  }

  return rows;
}

export function ConnectionFormDialog({
  isOpen,
  onOpenChange,
  onConnectionSaved,
  defaultValues,
  isEditing,
  savedConnections,
  connectorManifests,
}: ConnectionFormDialogProps) {
  const licenseState = useAppShellStore((state) => state.licenseState);
  const openUpgradePrompt = useAppShellStore(
    (state) => state.openUpgradePrompt,
  );
  const initialProfile = useMemo(
    () =>
      defaultValues?.profile ||
      createDefaultProfile(connectorManifests, connectorManifests[0]?.kind),
    [connectorManifests, defaultValues],
  );

  const [formState, setFormState] = useState<ConnectionProfile>(initialProfile);
  const [connectionName, setConnectionName] = useState<string>(
    defaultValues?.name || "",
  );
  const [connectionString, setConnectionString] = useState("");
  const [bigQueryCredentialFileName, setBigQueryCredentialFileName] =
    useState("");
  const [isImportPopoverOpen, setIsImportPopoverOpen] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const testInFlightRef = useRef(false);
  const testRequestIdRef = useRef(0);
  const proAccess = hasProAccess(licenseState);

  const resetTestState = () => {
    testRequestIdRef.current += 1;
    testInFlightRef.current = false;
    setIsTesting(false);
  };

  const handleDialogOpenChange = (open: boolean) => {
    if (!open) {
      setIsImportPopoverOpen(false);
      resetTestState();
      setIsSaving(false);
    }

    onOpenChange(open);
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const next =
      defaultValues?.profile ||
      createDefaultProfile(connectorManifests, connectorManifests[0]?.kind);

    setFormState(next);
    setConnectionName(defaultValues?.name || "");
    setConnectionString("");
    setBigQueryCredentialFileName("");
    setIsImportPopoverOpen(false);
    resetTestState();
    setIsSaving(false);
  }, [connectorManifests, defaultValues, isOpen]);

  const selectedManifest = useMemo(
    () =>
      connectorManifests.find((item) => item.kind === formState.kind) ||
      connectorManifests[0] ||
      null,
    [connectorManifests, formState.kind],
  );
  const communityConnectionLimitReached =
    !proAccess && !isEditing && Object.keys(savedConnections).length >= 2;

  const handleKindChange = (kind: string) => {
    if (!isConnectorKind(kind)) {
      return;
    }

    const manifest = connectorManifests.find((item) => item.kind === kind);

    setFormState((prev) => ({
      ...createDefaultProfile(connectorManifests, kind),
      id: prev.id,
      name: prev.name,
      options: createDefaultOptions(manifest),
    }));
    setBigQueryCredentialFileName("");
  };

  const updateOption = (key: string, value: unknown) => {
    setFormState((prev) => ({
      ...prev,
      options: {
        ...prev.options,
        [key]: value,
      },
    }));
  };

  const handleConnectionStringImport = () => {
    try {
      const parsed = parseConnectionString(connectionString);
      const manifest = connectorManifests.find(
        (item) => item.kind === parsed.kind,
      );

      setFormState((prev) => ({
        ...prev,
        kind: parsed.kind,
        options: {
          ...createDefaultOptions(manifest),
          ...parsed.options,
        },
      }));
      setConnectionString("");
      setIsImportPopoverOpen(false);
      toast.success("Connection URL imported", {
        description: "Host, port, user, database, and TLS settings are filled.",
      });
    } catch (error: unknown) {
      toast.error("Invalid Connection URL", {
        description:
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Could not parse connection URL.",
      });
    }
  };

  const handlePickSQLiteFile = async () => {
    try {
      const selectedPath = await api.window.pickSQLiteFile({
        currentPath: readStringOption(formState.options, "filePath"),
      });
      if (!selectedPath) {
        return;
      }

      updateOption("filePath", selectedPath);
    } catch (error: unknown) {
      toast.error("Choose File Failed", {
        description:
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Unable to open file picker.",
      });
    }
  };

  const handlePickPrivateKeyFile = async () => {
    try {
      const selectedPath = await api.window.pickPrivateKeyFile({
        currentPath: readStringOption(formState.options, "sshPrivateKeyPath"),
      });
      if (!selectedPath) {
        return;
      }

      updateOption("sshPrivateKeyPath", selectedPath);
    } catch (error: unknown) {
      toast.error("Choose Private Key Failed", {
        description:
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Unable to open private key picker.",
      });
    }
  };

  const handlePickBigQueryCredentialFile = async () => {
    try {
      const importedCredential = await api.window.pickBigQueryCredentialFile(
        {},
      );
      if (!importedCredential) {
        return;
      }

      updateOption("serviceAccountJson", importedCredential.content);
      setBigQueryCredentialFileName(importedCredential.fileName);
      toast.success("Credential Imported", {
        description:
          "The BigQuery JSON key will be stored in Keychain when you save.",
      });
    } catch (error: unknown) {
      toast.error("Choose Credential File Failed", {
        description:
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Unable to import the BigQuery credential file.",
      });
    }
  };

  const handleOpenGuide = async (label: string, url: string) => {
    try {
      const opened = await api.window.openExternalUrl({ url });
      if (!opened) {
        toast.error(`Could not open ${label}`, {
          description: url,
        });
      }
    } catch (error: unknown) {
      toast.error(`Could not open ${label}`, {
        description: error instanceof Error ? error.message : url,
      });
    }
  };

  const handleOpenBigQueryGuide = async () =>
    handleOpenGuide("BigQuery setup guide", BIGQUERY_JSON_KEY_GUIDE_URL);

  const handleOpenD1Guide = async () =>
    handleOpenGuide("Cloudflare D1 setup guide", D1_API_TOKEN_GUIDE_URL);

  const handleTestConnection = async () => {
    if (testInFlightRef.current) {
      return;
    }

    const requestId = testRequestIdRef.current + 1;
    testRequestIdRef.current = requestId;
    testInFlightRef.current = true;
    setIsTesting(true);
    try {
      const success = await api.connection.testConnection({
        profile: formState,
      });
      if (requestId !== testRequestIdRef.current) {
        return;
      }

      if (success) {
        toast.success("Connection Successful", {
          description: "Successfully connected to the connector.",
        });
      } else {
        toast.error("Connection Test Failed", {
          description: "Could not connect.",
        });
      }
    } catch (error: unknown) {
      toast.error("Connection Test Error", {
        description:
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "An unknown error occurred.",
      });
    } finally {
      if (requestId !== testRequestIdRef.current) {
        return;
      }

      testInFlightRef.current = false;
      setIsTesting(false);
    }
  };

  const handleSave = async (event?: FormEvent<HTMLFormElement>) => {
    if (event) {
      event.preventDefault();
    }

    const name = connectionName.trim();
    if (!name) {
      toast.error("Missing Connection Name", {
        description: "Please provide a name to save this connection.",
      });
      return;
    }

    if (communityConnectionLimitReached) {
      openUpgradePrompt("connections");
      return;
    }

    setIsSaving(true);
    try {
      const isNameTaken = Object.entries(savedConnections).some(
        ([id, details]) => {
          if (isEditing && defaultValues?.id === id) {
            return false;
          }
          return details.name === name;
        },
      );

      if (isNameTaken) {
        toast.error("Connection Name Already Exists", {
          description: "Please choose a different name.",
        });
        return;
      }

      const profileToSave: ConnectionProfile = {
        ...formState,
        name,
        id: isEditing ? defaultValues?.id || "" : "",
      };

      const savedConnectionId = await api.connection.saveConnection({
        profile: profileToSave,
      });

      toast.success("Connection Saved", {
        description: `Connection '${name}' saved successfully.`,
      });

      onConnectionSaved(savedConnectionId, {
        ...profileToSave,
        id: savedConnectionId,
      });
      onOpenChange(false);
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        error.message.includes("up to 2 saved connections")
      ) {
        openUpgradePrompt("connections");
        return;
      }

      toast.error("Save Error", {
        description:
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Could not save connection.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const renderField = (
    field: ConnectorFormField,
    expandSingleField = false,
  ) => {
    const sensitive = isSecretField(field);
    const fieldValue = readStringOption(formState.options, field.key);
    const willDeleteOnSave = formState.options[field.key] === null;
    const secretFieldUiState = sensitive
      ? getSecretFieldUiState(field, {
          value: fieldValue,
          isEditing: Boolean(isEditing),
          willDeleteOnSave,
        })
      : null;
    const helperText = secretFieldUiState?.helperText ?? field.description;
    const showD1GuideLink = field.key === "apiToken" && formState.kind === "d1";

    if (!shouldRenderField(formState, field)) {
      return null;
    }

    if (field.key === "serviceAccountJson" && formState.kind === "bigquery") {
      const hasImportedValue =
        readStringOption(formState.options, "serviceAccountJson").trim()
          .length > 0;
      const uiState = getBigQueryCredentialUiState({
        value: readStringOption(formState.options, "serviceAccountJson"),
        isEditing: Boolean(isEditing),
        willDeleteOnSave: formState.options.serviceAccountJson === null,
      });
      const selectedFileLabel = uiState.willDeleteOnSave
        ? "No file chosen"
        : bigQueryCredentialFileName ||
          (isEditing && !hasImportedValue
            ? EXISTING_BIGQUERY_KEY_LABEL
            : "No file chosen");
      const selectedFileLabelClassName =
        bigQueryCredentialFileName || (isEditing && !uiState.willDeleteOnSave)
          ? "text-foreground"
          : "text-muted-foreground";

      return (
        <div
          key={field.key}
          data-testid="connection-form-field"
          data-field-key={field.key}
          className="space-y-2 sm:col-span-2"
        >
          <Label>{field.label}</Label>
          <div data-testid="connection-form-bigquery-credential-panel">
            <div className="flex items-center gap-2">
              <div
                className={`flex h-9 min-w-0 flex-1 items-center rounded-md border border-input bg-muted/20 px-3 text-sm ${selectedFileLabelClassName}`}
              >
                <span className="truncate">{selectedFileLabel}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handlePickBigQueryCredentialFile}
                data-testid="connection-form-bigquery-import-button"
              >
                {uiState.primaryActionLabel}
              </Button>
              {uiState.showClear ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="px-3"
                  onClick={() => {
                    updateOption(field.key, null);
                    setBigQueryCredentialFileName("");
                  }}
                  data-testid="connection-form-bigquery-clear-button"
                >
                  Clear
                </Button>
              ) : null}
            </div>
            <div className="mt-2 space-y-1">
              {uiState.statusText ? (
                <p className="text-xs font-medium text-foreground">
                  {uiState.statusText}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {uiState.helperText}
              </p>
              <Button
                type="button"
                variant="link"
                className="h-auto px-0 py-0 text-xs"
                onClick={handleOpenBigQueryGuide}
                data-testid="connection-form-bigquery-guide-link"
              >
                How to get a BigQuery JSON key
              </Button>
            </div>
          </div>
        </div>
      );
    }

    if (field.key === "sshEnabled") {
      const enabled = readBooleanOption(formState.options, field.key, false);
      return (
        <div
          key={field.key}
          data-testid="connection-form-ssh-toggle"
          data-field-key={field.key}
          className="sm:col-span-2 pt-2"
        >
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant={enabled ? "default" : "outline"}
              onClick={() => updateOption(field.key, !enabled)}
              data-testid="connection-form-ssh-toggle-button"
            >
              Over SSH
            </Button>
          </div>
        </div>
      );
    }

    if (field.type === "boolean") {
      const enabled = readBooleanOption(
        formState.options,
        field.key,
        Boolean(field.defaultValue),
      );

      return (
        <div
          key={field.key}
          data-testid="connection-form-field"
          data-field-key={field.key}
          className={`${getFieldSpanClass(field, expandSingleField)} space-y-2`}
        >
          <Label aria-hidden="true" className="pointer-events-none opacity-0">
            {field.label}
          </Label>
          <Label htmlFor={field.key} className="flex h-9 items-center gap-2">
            <Checkbox
              id={field.key}
              data-testid="connection-form-field-checkbox"
              data-field-key={field.key}
              checked={enabled}
              onCheckedChange={(checked) =>
                updateOption(field.key, checked === true)
              }
            />
            {field.label}
          </Label>
          {field.description && (
            <p className="text-xs text-muted-foreground">{field.description}</p>
          )}
        </div>
      );
    }

    if (field.type === "select") {
      return (
        <div
          key={field.key}
          data-testid="connection-form-field"
          data-field-key={field.key}
          className={`${getFieldSpanClass(field, expandSingleField)} space-y-2`}
        >
          <Label htmlFor={field.key}>{field.label}</Label>
          <select
            id={field.key}
            data-testid="connection-form-field-select"
            data-field-key={field.key}
            value={readStringOption(formState.options, field.key)}
            onChange={(event) => updateOption(field.key, event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {(field.options || []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {helperText && (
            <p className="text-xs text-muted-foreground">{helperText}</p>
          )}
        </div>
      );
    }

    if (field.type === "textarea") {
      return (
        <div
          key={field.key}
          data-testid="connection-form-field"
          data-field-key={field.key}
          className="space-y-2 sm:col-span-2"
        >
          <Label htmlFor={field.key}>{field.label}</Label>
          <div className="space-y-2">
            <textarea
              id={field.key}
              data-testid="connection-form-field-textarea"
              data-field-key={field.key}
              value={fieldValue}
              onChange={(event) => updateOption(field.key, event.target.value)}
              className="min-h-28 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              placeholder={secretFieldUiState?.placeholder ?? field.placeholder}
            />
            {helperText && (
              <p className="text-xs text-muted-foreground">{helperText}</p>
            )}
            {sensitive && isEditing && (
              <Button
                type="button"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => updateOption(field.key, null)}
                data-testid="connection-form-clear-secret-button"
                data-field-key={field.key}
              >
                {willDeleteOnSave ? "Will delete on save" : "Clear saved value"}
              </Button>
            )}
          </div>
        </div>
      );
    }

    if (field.type === "file") {
      const isSQLiteFileField = field.key === "filePath";
      const isPrivateKeyFileField = field.key === "sshPrivateKeyPath";
      const handlePickFile = isSQLiteFileField
        ? handlePickSQLiteFile
        : isPrivateKeyFileField
          ? handlePickPrivateKeyFile
          : null;

      return (
        <div
          key={field.key}
          data-testid="connection-form-field"
          data-field-key={field.key}
          className="space-y-2 sm:col-span-2"
        >
          <Label htmlFor={field.key}>{field.label}</Label>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Input
                id={field.key}
                data-testid="connection-form-field-input"
                data-field-key={field.key}
                value={fieldValue}
                readOnly={isSQLiteFileField}
                onChange={(event) =>
                  updateOption(field.key, event.target.value)
                }
                className="flex-1"
                autoComplete="off"
                placeholder={
                  secretFieldUiState?.placeholder ?? field.placeholder
                }
              />
              {handlePickFile ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handlePickFile}
                  data-testid="connection-form-file-picker-button"
                  data-field-key={field.key}
                >
                  {isPrivateKeyFileField ? "Import Key" : "Choose File"}
                </Button>
              ) : null}
            </div>
            {helperText ? (
              <p className="text-xs text-muted-foreground">{helperText}</p>
            ) : null}
          </div>
        </div>
      );
    }

    return (
      <div
        key={field.key}
        data-testid="connection-form-field"
        data-field-key={field.key}
        className={`${getFieldSpanClass(field, expandSingleField)} space-y-2`}
      >
        <Label htmlFor={field.key}>{field.label}</Label>
        <div className="space-y-2">
          <Input
            id={field.key}
            data-testid="connection-form-field-input"
            data-field-key={field.key}
            type={field.type === "password" ? "password" : "text"}
            value={fieldValue}
            onChange={(event) => updateOption(field.key, event.target.value)}
            autoComplete="off"
            placeholder={secretFieldUiState?.placeholder ?? field.placeholder}
          />
          {helperText && (
            <p className="text-xs text-muted-foreground">{helperText}</p>
          )}
          {sensitive && isEditing && (
            <Button
              type="button"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => updateOption(field.key, null)}
              data-testid="connection-form-clear-secret-button"
              data-field-key={field.key}
            >
              {willDeleteOnSave ? "Will delete on save" : "Clear saved value"}
            </Button>
          )}
          {showD1GuideLink ? (
            <Button
              type="button"
              variant="link"
              className="h-auto px-0 py-0 text-xs"
              onClick={handleOpenD1Guide}
              data-testid="connection-form-d1-guide-link"
            >
              How to get a Cloudflare API token for D1
            </Button>
          ) : null}
        </div>
      </div>
    );
  };

  const selectedFields = selectedManifest?.formFields || [];
  const nonSSHFields = selectedFields.filter((field) => !isSSHField(field));
  const visibleNonSSHFields = nonSSHFields.filter((field) =>
    shouldRenderField(formState, field),
  );
  const sshToggleField =
    selectedFields.find((field) => field.key === "sshEnabled") || null;
  const sshFields = selectedFields.filter(
    (field) => isSSHField(field) && field.key !== "sshEnabled",
  );
  const visibleSSHFields = sshFields.filter((field) =>
    shouldRenderField(formState, field),
  );
  const nonSSHFieldRows = buildFieldRows(visibleNonSSHFields);
  const sshFieldRows = buildFieldRows(visibleSSHFields);
  const sshEnabled = readBooleanOption(formState.options, "sshEnabled", false);

  return (
    <Dialog open={isOpen} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        data-testid="connection-form-dialog"
        className="max-h-[90vh] overflow-hidden sm:max-w-[760px]"
      >
        <DialogHeader>
          <DialogTitle>
            {isEditing ? "Edit Connection" : "Add Connection"}
          </DialogTitle>
          <DialogDescription>
            Configure and save your connection profile.
          </DialogDescription>
        </DialogHeader>

        <form data-testid="connection-form" onSubmit={handleSave}>
          <div
            data-testid="connection-form-fields"
            className="max-h-[62vh] space-y-4 overflow-y-auto py-4 px-1"
          >
            <div className="grid items-end gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="connectionName">Name</Label>
                <Input
                  id="connectionName"
                  data-testid="connection-form-name-input"
                  value={connectionName}
                  onChange={(event) => setConnectionName(event.target.value)}
                  placeholder="e.g., Prod PG, Local SQLite"
                  autoComplete="off"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="connectionKind">Type</Label>
                <select
                  id="connectionKind"
                  data-testid="connection-form-kind-select"
                  value={formState.kind}
                  onChange={(event) => handleKindChange(event.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  {connectorManifests.map((manifest) => (
                    <option key={manifest.kind} value={manifest.kind}>
                      {manifest.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {nonSSHFieldRows.map((row, rowIndex) => (
              <div
                key={`connection-form-row:${rowIndex}:${row.map((field) => field.key).join(":")}`}
                className="grid items-start gap-4 sm:grid-cols-2"
              >
                {row.map((field) => renderField(field, row.length === 1))}
              </div>
            ))}

            {sshToggleField ? renderField(sshToggleField) : null}

            {sshToggleField ? (
              <div
                data-testid="connection-form-ssh-fields"
                className={sshEnabled ? "space-y-4" : "hidden"}
              >
                {sshFieldRows.map((row, rowIndex) => (
                  <div
                    key={`connection-form-ssh-row:${rowIndex}:${row.map((field) => field.key).join(":")}`}
                    className="grid items-start gap-4 sm:grid-cols-2"
                  >
                    {row.map((field) => renderField(field, row.length === 1))}
                  </div>
                ))}
              </div>
            ) : null}

            {communityConnectionLimitReached ? (
              <div
                data-testid="connection-form-license-limit-note"
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground"
              >
                Community mode includes up to 2 saved connections. Activate Pro
                in Preferences to save more.
              </div>
            ) : null}
          </div>

          <DialogFooter className="sm:justify-between">
            {isImportableKind(formState.kind) ? (
              <Popover
                open={isImportPopoverOpen}
                onOpenChange={setIsImportPopoverOpen}
              >
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="connection-form-import-url-button"
                  >
                    Import from URL
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  data-testid="connection-form-import-popover"
                  className="w-[420px] space-y-3"
                >
                  <Input
                    data-testid="connection-form-import-url-input"
                    value={connectionString}
                    onChange={(event) =>
                      setConnectionString(event.target.value)
                    }
                    placeholder="mysql://user:password@host:3306/dbname"
                  />
                  <Button
                    type="button"
                    onClick={handleConnectionStringImport}
                    className="w-full"
                    data-testid="connection-form-import-submit-button"
                  >
                    Import
                  </Button>
                </PopoverContent>
              </Popover>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving || isTesting}
                  data-testid="connection-form-cancel-button"
                >
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                variant="outline"
                onClick={handleTestConnection}
                disabled={isSaving || isTesting}
                data-testid="connection-form-test-button"
              >
                {isTesting ? (
                  <>
                    <Loader className="h-4 w-4 animate-spin" />
                    Testing...
                  </>
                ) : (
                  "Test Connection"
                )}
              </Button>
              <Button
                type="submit"
                disabled={isSaving || isTesting}
                data-testid="connection-form-save-button"
              >
                {isSaving ? (
                  <>
                    <Loader className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save"
                )}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type BigQueryCredentialUiState = {
  helperText: string;
  primaryActionLabel: string;
  statusText: string;
  showClear: boolean;
  willDeleteOnSave: boolean;
};

export function getBigQueryCredentialUiState(input: {
  value: string;
  isEditing: boolean;
  willDeleteOnSave: boolean;
}): BigQueryCredentialUiState {
  if (input.willDeleteOnSave) {
    return {
      helperText: "Save to remove the stored credential.",
      primaryActionLabel: "Choose JSON Key",
      statusText: "Will delete on save",
      showClear: false,
      willDeleteOnSave: true,
    };
  }

  const hasImportedValue = input.value.trim().length > 0;

  if (hasImportedValue) {
    return {
      helperText:
        "Imported credential will be stored in Keychain when you save.",
      primaryActionLabel: "Choose JSON Key",
      statusText: "",
      showClear: true,
      willDeleteOnSave: false,
    };
  }

  if (input.isEditing) {
    return {
      helperText:
        "Saved credentials are not shown here. Import to replace, or clear and save to remove.",
      primaryActionLabel: "Choose JSON Key",
      statusText: "",
      showClear: true,
      willDeleteOnSave: false,
    };
  }

  return {
    helperText:
      "Imports a Google service account JSON key and stores it in Keychain.",
    primaryActionLabel: "Choose JSON Key",
    statusText: "",
    showClear: false,
    willDeleteOnSave: false,
  };
}

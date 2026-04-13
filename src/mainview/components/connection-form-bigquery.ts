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
      helperText: "Save to remove the stored JSON key from secure storage.",
      primaryActionLabel: "Choose JSON Key",
      statusText: "Will delete on save",
      showClear: false,
      willDeleteOnSave: true,
    };
  }

  const hasImportedValue = input.value.trim().length > 0;

  if (hasImportedValue) {
    return {
      helperText: input.isEditing
        ? "Imported JSON key will replace the stored key in secure storage when you save."
        : "Imported JSON key will be stored in secure storage when you save.",
      primaryActionLabel: "Choose JSON Key",
      statusText: "",
      showClear: true,
      willDeleteOnSave: false,
    };
  }

  if (input.isEditing) {
    return {
      helperText:
        "Current JSON key is stored in secure storage and is not shown. Import a new file to replace it, or clear and save to remove it.",
      primaryActionLabel: "Choose JSON Key",
      statusText: "",
      showClear: true,
      willDeleteOnSave: false,
    };
  }

  return {
    helperText:
      "Import a Google service account JSON key. It will be stored in secure storage when you save.",
    primaryActionLabel: "Choose JSON Key",
    statusText: "",
    showClear: false,
    willDeleteOnSave: false,
  };
}

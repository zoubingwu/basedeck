import type { ConnectorFormField } from "../../shared/contracts";

export const SSH_TUNNEL_FORM_FIELDS: ConnectorFormField[] = [
  {
    key: "sshEnabled",
    label: "Over SSH",
    type: "boolean",
    defaultValue: false,
  },
  {
    key: "sshHost",
    label: "Server",
    type: "text",
    placeholder: "bastion.example.com",
  },
  {
    key: "sshPort",
    label: "Port",
    type: "text",
    placeholder: "22",
  },
  {
    key: "sshUser",
    label: "User",
    type: "text",
    placeholder: "ubuntu",
  },
  {
    key: "sshPassword",
    label: "Password",
    type: "password",
    placeholder: "Enter SSH password",
  },
  {
    key: "sshUseKey",
    label: "Use SSH key",
    type: "boolean",
    defaultValue: false,
  },
  {
    key: "sshPrivateKeyPath",
    label: "Private Key",
    type: "file",
    placeholder: "~/.ssh/id_ed25519",
    description:
      "Leave empty to use IdentityFile from ~/.ssh/config when available.",
  },
  {
    key: "sshPassphrase",
    label: "Passphrase",
    type: "password",
    placeholder: "Optional",
  },
];

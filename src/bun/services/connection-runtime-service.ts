import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import type { ConnectionProfile } from "../../shared/contracts";
import type { ConnectionCredentialService } from "./connection-credential-service";
import {
  type ResolvedSSHConnectionOptions,
  SSHConfigService,
} from "./ssh-config-service";
import {
  isSSHTunnelEnabled,
  readSSHOptionSnapshot,
  supportsSSHTunnel,
} from "./ssh-options";
import { SSHTunnelService, type TunnelHandle } from "./ssh-tunnel-service";

export type ResolvedRuntimeConnection = {
  displayProfile: ConnectionProfile;
  runtimeProfile: ConnectionProfile;
  tunnelHandle: TunnelHandle | null;
};

type ResolveConnectionOptions = {
  onTunnelDidClose?: (error?: Error) => void;
};

export class ConnectionRuntimeService {
  private readonly sshConfigService: SSHConfigService;
  private readonly sshTunnelService: SSHTunnelService;

  constructor(
    private readonly credentialService: ConnectionCredentialService,
    options: {
      sshConfigService?: SSHConfigService;
      sshTunnelService?: SSHTunnelService;
    } = {},
  ) {
    this.sshConfigService = options.sshConfigService || new SSHConfigService();
    this.sshTunnelService = options.sshTunnelService || new SSHTunnelService();
  }

  async resolveProfileForTest(
    profile: ConnectionProfile,
  ): Promise<ResolvedRuntimeConnection> {
    const inflated =
      await this.credentialService.resolveProfileForTest(profile);
    return this.resolveRuntimeConnection(inflated);
  }

  async resolveSavedConnectionForConnect(
    connectionId: string,
    options: ResolveConnectionOptions = {},
  ): Promise<ResolvedRuntimeConnection> {
    const inflated =
      await this.credentialService.resolveConnectionForConnect(connectionId);
    return this.resolveRuntimeConnection(inflated, options);
  }

  async resolveSavedConnectionForOperation(
    connectionId: string,
  ): Promise<ResolvedRuntimeConnection> {
    const inflated =
      await this.credentialService.resolveConnectionForConnect(connectionId);
    return this.resolveRuntimeConnection(inflated);
  }

  async resolveRuntimeConnection(
    profile: ConnectionProfile,
    options: ResolveConnectionOptions = {},
  ): Promise<ResolvedRuntimeConnection> {
    const displayProfile =
      this.credentialService.sanitizeConnectedProfile(profile);

    if (!isSSHTunnelEnabled(profile)) {
      return {
        displayProfile,
        runtimeProfile: structuredClone(profile),
        tunnelHandle: null,
      };
    }

    if (!supportsSSHTunnel(profile.kind)) {
      throw createAppError(
        APP_ERROR_CODES.SSH_CONFIG_INVALID,
        `connector '${profile.kind}' does not support Over SSH`,
      );
    }

    const resolvedSSH = this.sshConfigService.resolve(
      readSSHOptionSnapshot(profile),
    );
    const tunnelHandle = await this.sshTunnelService.openTunnel(resolvedSSH, {
      onDidClose: options.onTunnelDidClose,
    });

    return {
      displayProfile,
      runtimeProfile: this.buildRuntimeProfile(
        profile,
        resolvedSSH,
        tunnelHandle,
      ),
      tunnelHandle,
    };
  }

  private buildRuntimeProfile(
    profile: ConnectionProfile,
    ssh: ResolvedSSHConnectionOptions,
    tunnelHandle: TunnelHandle,
  ): ConnectionProfile {
    return {
      ...structuredClone(profile),
      options: {
        ...structuredClone(profile.options),
        host: tunnelHandle.localHost,
        port: String(tunnelHandle.localPort),
        sshHost: ssh.hostAlias,
      },
    };
  }
}

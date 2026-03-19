import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import type { ConnectionProfile } from "../../shared/contracts";
import type { TunnelHandle } from "./ssh-tunnel-service";

type ActiveConnectionState = {
  id: string;
  displayProfile: ConnectionProfile;
  runtimeProfile: ConnectionProfile;
  tunnelHandle: TunnelHandle | null;
};

export class SessionService {
  private activeConnection: ActiveConnectionState | null = null;

  setActiveConnection(input: {
    connectionId: string;
    displayProfile: ConnectionProfile;
    runtimeProfile: ConnectionProfile;
    tunnelHandle?: TunnelHandle | null;
  }): void {
    this.activeConnection = {
      id: input.connectionId,
      displayProfile: {
        ...input.displayProfile,
        id: input.connectionId,
      },
      runtimeProfile: {
        ...input.runtimeProfile,
        id: input.connectionId,
      },
      tunnelHandle: input.tunnelHandle || null,
    };
  }

  clearActiveConnection(): void {
    this.activeConnection = null;
  }

  getActiveConnection(): ConnectionProfile | null {
    return this.activeConnection?.runtimeProfile || null;
  }

  getActiveDisplayConnection(): ConnectionProfile | null {
    return this.activeConnection?.displayProfile || null;
  }

  getActiveState(): ActiveConnectionState | null {
    return this.activeConnection;
  }

  getActiveConnectionId(): string {
    return this.activeConnection?.id || "";
  }

  getActiveTunnelHandle(): TunnelHandle | null {
    return this.activeConnection?.tunnelHandle || null;
  }

  ensureActiveConnection(): { id: string; profile: ConnectionProfile } {
    if (!this.activeConnection || !this.activeConnection.id) {
      throw createAppError(
        APP_ERROR_CODES.ACTIVE_CONNECTION_REQUIRED,
        "no active database connection established for this session",
      );
    }

    return {
      id: this.activeConnection.id,
      profile: this.activeConnection.runtimeProfile,
    };
  }
}

import type { ConnectionProfile } from "@shared/contracts";
import { readStringOption } from "@shared/options";
import {
  Clock,
  Cloud,
  Database,
  File,
  Loader,
  type LucideIcon,
  MoreHorizontal,
  Server,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type ConnectionCardProps = {
  id: string;
  name: string;
  profile: ConnectionProfile;
  connectorLabel: string;
  onConnect: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onEdit: (id: string, profile: ConnectionProfile) => void;
  isConnecting: boolean;
  lastUsed: string;
};

type ConnectionSummaryMeta = {
  icon: LucideIcon;
  text: string;
};

function getConnectionSummaryMeta(
  profile: ConnectionProfile,
): ConnectionSummaryMeta {
  const options = profile.options;
  const host = readStringOption(options, "host");
  const port = readStringOption(options, "port");
  const user = readStringOption(options, "user");
  const filePath = readStringOption(options, "filePath");
  const projectId = readStringOption(options, "projectId");
  const databaseId = readStringOption(options, "databaseId");
  const accountId = readStringOption(options, "accountId");

  if (host || port) {
    const endpoint = [host, port].filter((item) => item).join(":");
    return {
      icon: Server,
      text: user ? `${endpoint} (${user})` : endpoint,
    };
  }

  if (filePath) {
    return {
      icon: File,
      text: filePath,
    };
  }

  const cloudIdentifier = projectId || databaseId || accountId;

  if (cloudIdentifier) {
    return {
      icon: Cloud,
      text: cloudIdentifier,
    };
  }

  return {
    icon: Server,
    text: profile.kind,
  };
}

export const ConnectionCard = ({
  id,
  name,
  profile,
  connectorLabel,
  onConnect,
  onDelete,
  onEdit,
  isConnecting,
  lastUsed,
}: ConnectionCardProps) => {
  const [isDeleting, setIsDeleting] = useState(false);

  const summaryMeta = useMemo(
    () => getConnectionSummaryMeta(profile),
    [profile],
  );
  const SummaryIcon = summaryMeta.icon;

  const handleDeleteConfirm = async () => {
    setIsDeleting(true);
    try {
      await onDelete(id);
    } catch (error) {
      console.error("Delete error:", error);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleOpenEditForm = () => {
    onEdit(id, profile);
  };

  return (
    <Card
      data-testid="connection-card"
      data-connection-id={id}
      className="flex flex-col justify-between h-full shadow-sm hover:shadow-md transition-shadow duration-200 gap-4"
    >
      <CardHeader className="">
        <div className="space-y-1 min-w-0">
          <CardTitle className="text-lg break-words">{name}</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="flex-grow space-y-2 text-sm text-muted-foreground">
        <div className="flex items-center gap-2">
          <SummaryIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">{summaryMeta.text}</span>
        </div>
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 shrink-0" />
          <span className="truncate">{connectorLabel}</span>
        </div>
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 shrink-0" />
          <span>Last used: {lastUsed}</span>
        </div>
      </CardContent>
      <CardFooter className="flex items-center justify-between gap-2">
        <Button
          onClick={() => onConnect(id)}
          disabled={isConnecting || isDeleting}
          className="flex-grow"
          data-testid="connection-card-connect-button"
          data-connection-id={id}
        >
          {isConnecting ? (
            <>
              <Loader className="h-4 w-4 animate-spin" />
              Connecting...
            </>
          ) : (
            <>Connect</>
          )}
        </Button>

        <AlertDialog>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                disabled={isConnecting || isDeleting}
                data-testid="connection-card-menu-button"
                data-connection-id={id}
              >
                <MoreHorizontal className="h-4 w-4" />
                <span className="sr-only">More options for {name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              data-testid="connection-card-menu"
              data-connection-id={id}
            >
              <DropdownMenuItem
                onClick={handleOpenEditForm}
                disabled={isConnecting || isDeleting}
                data-testid="connection-card-edit-button"
                data-connection-id={id}
              >
                Edit
              </DropdownMenuItem>

              <AlertDialogTrigger asChild>
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive focus:bg-destructive/10"
                  disabled={isConnecting || isDeleting}
                  data-testid="connection-card-delete-button"
                  data-connection-id={id}
                >
                  Delete
                </DropdownMenuItem>
              </AlertDialogTrigger>
            </DropdownMenuContent>
          </DropdownMenu>

          <AlertDialogContent
            data-testid="connection-card-delete-dialog"
            data-connection-id={id}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Are you sure?</AlertDialogTitle>
              <AlertDialogDescription>
                This action cannot be undone. Delete connection '{name}'?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                data-testid="connection-card-delete-cancel-button"
                data-connection-id={id}
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                data-testid="connection-card-delete-confirm-button"
                data-connection-id={id}
              >
                {isDeleting && <Loader className="h-4 w-4 animate-spin" />}
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardFooter>
    </Card>
  );
};

import { DEFAULT_WEBSITE_URL } from "@shared/app-identity";
import { CrownIcon } from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";
import { api } from "@/bridge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type UpgradePromptKind,
  useAppShellStore,
} from "@/stores/app-shell-store";

const PRICING_URL = `${DEFAULT_WEBSITE_URL}/pricing/`;

function dialogCopy(kind: UpgradePromptKind | null): {
  title: string;
  description: string;
} {
  if (kind === "connections") {
    return {
      title: "Unlock More Connections",
      description:
        "Community includes up to 2 saved database connections. Upgrade to Pro to save more connections on this desktop.",
    };
  }

  return {
    title: "Unlock More Tabs",
    description:
      "Community includes up to 2 open tabs at the same time. Upgrade to Pro to keep more tabs open while you work.",
  };
}

function UpgradePromptDialog() {
  const [openingPricing, setOpeningPricing] = useState(false);
  const upgradePromptKind = useAppShellStore(
    (state) => state.upgradePromptKind,
  );
  const closeUpgradePrompt = useAppShellStore(
    (state) => state.closeUpgradePrompt,
  );
  const copy = dialogCopy(upgradePromptKind);

  const handleOpenPricing = async () => {
    setOpeningPricing(true);
    try {
      const opened = await api.window.openExternalUrl({
        url: PRICING_URL,
      });
      if (!opened) {
        toast.error("Could not open pricing", {
          description: PRICING_URL,
        });
        return;
      }
      closeUpgradePrompt();
    } finally {
      setOpeningPricing(false);
    }
  };

  return (
    <Dialog
      open={upgradePromptKind !== null}
      onOpenChange={(open) => {
        if (!open) {
          closeUpgradePrompt();
        }
      }}
    >
      <DialogContent
        data-testid="upgrade-prompt-dialog"
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CrownIcon className="size-5" />
            {copy.title}
          </DialogTitle>
          <DialogDescription data-testid="upgrade-prompt-dialog-description">
            {copy.description}
          </DialogDescription>
        </DialogHeader>



        <DialogFooter>
          <Button
            type="button"
            onClick={() => void handleOpenPricing()}
            disabled={openingPricing}
            data-testid="upgrade-prompt-dialog-pricing-button"
          >
            Upgrade to Pro
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default memo(UpgradePromptDialog);

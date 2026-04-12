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
import { useAppShellStore } from "@/stores/app-shell-store";

const PRICING_URL = `${DEFAULT_WEBSITE_URL}/pricing/`;

function dialogCopy(): {
  title: string;
  description: string;
} {
  return {
    title: "Support BaseDeck",
    description:
      "The free beta includes the full product. If BaseDeck is useful, you can buy a supporter key to back development and lock in the earliest price.",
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
  const copy = dialogCopy();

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
            View pricing
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default memo(UpgradePromptDialog);

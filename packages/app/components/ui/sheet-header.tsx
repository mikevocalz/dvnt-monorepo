import { ChevronLeft, X } from "lucide-react-native";
import { IconButton } from "@nyc-tron/ui/components/IconButton";
import { Toolbar } from "@nyc-tron/ui/components/Toolbar";

import { color, semantic } from "@dvnt/app/lib/theme/tokens";

import { SHEET_HEADER_LABELS, sheetHeaderToolbar } from "./sheet-header-model";

interface SheetHeaderProps {
  title: string;
  onClose: () => void;
  onBack?: () => void;
}

/**
 * Header for a sheet: title, optional Back, Close. Rendered by NYC-Tron UI's
 * Toolbar and IconButton, which give the title its heading role and both
 * controls a 44pt target (they were 32pt with hit slop).
 */
export function SheetHeader({ title, onClose, onBack }: SheetHeaderProps) {
  const toolbar = sheetHeaderToolbar(title, onBack !== undefined);
  return (
    <Toolbar
      title={title}
      density={toolbar.density}
      unstyled={toolbar.unstyled}
      className={toolbar.className}
      titleClassName={toolbar.titleClassName}
      actionsLabel={toolbar.actionsLabel}
      leading={
        toolbar.showBack ? (
          <IconButton
            aria-label={SHEET_HEADER_LABELS.back}
            size="sm"
            variant="outline"
            onPress={onBack}
            icon={<ChevronLeft size={22} color={semantic.text} />}
          />
        ) : undefined
      }
      actions={
        <IconButton
          aria-label={SHEET_HEADER_LABELS.close}
          size="sm"
          variant="outline"
          onPress={onClose}
          icon={<X size={22} color={color.magenta} />}
        />
      }
    />
  );
}

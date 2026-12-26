import type { ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

interface TouchSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Read out by screen readers when the sheet opens. */
  description?: ReactNode;
  /** Keep the description for screen readers only. */
  hideDescription?: boolean;
  children: ReactNode;
}

/**
 * A full-screen sheet for anything with typing in it. The phone editor
 * uses these rather than drawers from the bottom, because the keyboard
 * opens over the bottom half of the screen and would cover both the field
 * and its button. Here fields start at the top and the rest scrolls.
 */
const TouchSheet = ({ open, onClose, title, description, hideDescription, children }: TouchSheetProps) => (
  <DialogPrimitive.Root open={open} onOpenChange={(v) => !v && onClose()}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Content
        // Focusing the first field would open the keyboard over the sheet
        // before anyone has read it. Fields that should, focus themselves.
        onOpenAutoFocus={(e) => e.preventDefault()}
        aria-describedby={description ? undefined : ''}
        className="fixed inset-0 z-50 flex flex-col bg-background outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-8 data-[state=open]:fade-in-0 data-[state=open]:duration-200"
      >
        <header
          className="shrink-0 border-b border-border bg-card"
          style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
        >
          <div className="mx-auto flex h-14 w-full max-w-xl items-center justify-between pl-5 pr-2">
            <DialogPrimitive.Title className="truncate font-display text-lg font-bold text-foreground">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close"
              className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"
            >
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div
            className="mx-auto w-full max-w-xl px-5 pt-5"
            style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))' }}
          >
            {description && (
              <DialogPrimitive.Description className={hideDescription ? 'sr-only' : 'mb-5 text-[15px] leading-relaxed text-muted-foreground'}>
                {description}
              </DialogPrimitive.Description>
            )}
            {children}
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
);

export default TouchSheet;

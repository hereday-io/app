import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import TouchSheet from '@/components/editor/touch/TouchSheet';
import { isTouchScreen } from '@/lib/touchEditor';
import { cn } from '@/lib/utils';

interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Beside the title on a computer. */
  icon?: ReactNode;
  description: ReactNode;
  /** For a description that only repeats the title: read out, not shown. */
  hideDescriptionOnTouch?: boolean;
  /** Sizing for the window on a computer. */
  className?: string;
  children: ReactNode;
}

/**
 * A window with something to fill in. On a computer it is the usual
 * centered dialog. On a phone or tablet it takes the whole screen and
 * leaves the keyboard down until a field is tapped, because a centered
 * window ends up half behind the keyboard with its buttons out of reach.
 */
const FormDialog = ({
  open, onOpenChange, title, icon, description, hideDescriptionOnTouch, className = 'sm:max-w-md', children,
}: FormDialogProps) => {
  const [touch] = useState(isTouchScreen);

  if (touch) {
    return (
      <TouchSheet
        open={open}
        onClose={() => onOpenChange(false)}
        title={title}
        description={description}
        hideDescription={hideDescriptionOnTouch}
      >
        <div className="[&_input:not([readonly])]:h-12">{children}</div>
      </TouchSheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={className}>
        <DialogHeader>
          <DialogTitle className={cn('font-display', icon && 'flex items-center gap-2')}>
            {icon}
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
};

/**
 * The row of buttons that ends the form: Cancel and the main button on a
 * computer, one full-width button on a phone, where the X is the way out.
 */
export const FormDialogActions = ({ onCancel, children }: { onCancel: () => void; children: ReactNode }) => {
  const [touch] = useState(isTouchScreen);
  if (touch) return <div className="pt-2 [&_button]:h-12 [&_button]:w-full [&_button]:text-base">{children}</div>;
  return (
    <div className="flex justify-end gap-2 pt-2">
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      {children}
    </div>
  );
};

export default FormDialog;

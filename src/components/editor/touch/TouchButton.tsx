import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The app's button at thumb size. Phones keep the hover color on a button
 * after it's tapped, which on the outline style is solid teal and reads as
 * switched on, so these answer to being pressed instead.
 */
const TouchButton = ({ className, variant, ...props }: ButtonProps) => (
  <Button
    variant={variant}
    className={cn(
      'h-12 gap-2 text-base',
      variant === 'outline' && 'hover:bg-background hover:text-foreground active:bg-secondary',
      variant === 'ghost' && 'hover:bg-transparent hover:text-current active:bg-secondary',
      variant === undefined && 'hover:bg-primary active:bg-primary/85',
      className,
    )}
    {...props}
  />
);

export default TouchButton;

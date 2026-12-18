import { format } from 'date-fns';
import type { Deal } from './types';

/**
 * Two ways a deal is off limits for email. Do not contact is permanent and
 * covers everything; an unsubscribe (email_opted_out_at) covers email and
 * contact forms, and leaves calls open. The database enforces both
 * (CR002, CR005); these only keep the panel from offering what it refuses.
 */
type OptOut = Pick<Deal, 'is_dnc' | 'email_opted_out_at'>;

/** May someone write to this person today? */
export const canEmail = (deal: OptOut): boolean => !deal.is_dnc && !deal.email_opted_out_at;

/** Would an email dated `day` (YYYY-MM-DD) come after they unsubscribed? */
export const unsubscribedBy = (deal: OptOut, day: string): boolean =>
  !!deal.email_opted_out_at && day >= format(new Date(deal.email_opted_out_at), 'yyyy-MM-dd');

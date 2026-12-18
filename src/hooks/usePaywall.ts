import { FREE_LIMITS } from '@/lib/plans';

interface UsePaywallOptions {
  isPaid: boolean;
}

export function usePaywall({ isPaid }: UsePaywallOptions) {
  const canAddRoute = (currentCount: number) => isPaid || currentCount < FREE_LIMITS.routes;
  const canAddPoi = (currentCount: number) => isPaid || currentCount < FREE_LIMITS.markers;

  return { canAddRoute, canAddPoi, limits: FREE_LIMITS };
}

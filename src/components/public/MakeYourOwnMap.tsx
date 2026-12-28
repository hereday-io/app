import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { FIRST_EVENT } from '@/lib/returnTo';

/**
 * The way from Hereday's sample map to making one. Only on the sample:
 * organizers' own maps are for their runners, not for advertising us.
 */
const MakeYourOwnMap = () => {
  const { session } = useAuth();
  return (
    <Link
      to={session ? FIRST_EVENT : '/signup'}
      className="inline-flex h-11 items-center whitespace-nowrap rounded-full bg-primary px-4 text-sm max-[359px]:px-3 max-[359px]:text-xs font-semibold text-primary-foreground shadow-lg hover:bg-primary/90 active:scale-95 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
    >
      Make your own map
    </Link>
  );
};

export default MakeYourOwnMap;

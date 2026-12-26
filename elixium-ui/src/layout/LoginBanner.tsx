import {useState} from 'react';
import {KeyRound, X} from 'lucide-react';
import {Button} from '@/shared/components/ui/Button';
import {useAppStore} from '@/store/app-store';
import {useLoginCheck} from '@/shared/lib/api';
import {useDeezerLogin} from '@/shared/hooks/useDeezerLogin';
import type {Service} from '@/types';

/** What stops working, in terms of what somebody would notice. */
const CONSEQUENCE: Partial<Record<Service, {name: string; effect: string}>> = {
  deezer: {
    name: 'Deezer',
    effect: 'Songs play as 30-second previews and won’t download until you log in again.',
  },
  qobuz: {
    name: 'Qobuz',
    effect: 'Nothing on Qobuz will load, play or download until you update your token.',
  },
};

/** Settings loads on demand, so the section may not be there for a moment. */
const showAuthentication = (attempt = 0) => {
  const section = document.getElementById('settings-authentication');
  if (section) section.scrollIntoView({behavior: 'smooth', block: 'start'});
  else if (attempt < 20) window.setTimeout(() => showAuthentication(attempt + 1), 100);
};

/**
 * Says when a login has stopped working, before it is discovered the hard way.
 *
 * An ARL lapses on its own and nothing announced it: songs began stopping at
 * thirty seconds, downloads failed with "Require user auth", and neither names
 * the cause. Only shown for the service in use, and only when the service
 * itself refused the login — a dropped connection is not an expired one.
 */
export function LoginBanner() {
  const service = useAppStore((s) => s.service);
  const page = useAppStore((s) => s.currentPage);
  const setPage = useAppStore((s) => s.setPage);
  const [dismissed, setDismissed] = useState<Service[]>([]);
  const {data} = useLoginCheck(service);
  const deezerLogin = useDeezerLogin();

  const about = CONSEQUENCE[service];
  const refused = data?.ok === false && data.reason !== 'auth_failed';
  if (!about || !refused || dismissed.includes(service)) return null;

  // Straight to Deezer where that is possible, otherwise to the field to fill in.
  const canLogIn = service === 'deezer' && deezerLogin.available;

  const title =
    data.reason === 'missing_credential' ? `${about.name} isn’t signed in` : `Your ${about.name} login has expired`;

  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-border bg-surface-bg py-2 pl-4 pr-2 sm:pl-6"
    >
      <KeyRound size={16} className="shrink-0 text-warning" />
      <p className="min-w-0 flex-1 text-xs text-text-secondary sm:text-sm">
        <span className="font-semibold text-text-primary">{title}.</span> {about.effect}
      </p>
      <Button
        size="sm"
        className="shrink-0"
        disabled={deezerLogin.busy}
        onClick={() => {
          if (canLogIn) {
            deezerLogin.login();
            return;
          }
          if (page !== 'settings') setPage('settings');
          showAuthentication();
        }}
      >
        {canLogIn ? 'Log in' : 'Update'}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss"
        className="shrink-0"
        onClick={() => setDismissed((list) => [...list, service])}
      >
        <X size={15} />
      </Button>
    </div>
  );
}

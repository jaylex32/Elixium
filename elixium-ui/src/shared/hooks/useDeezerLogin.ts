import {useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {toast} from 'sonner';
import {http, type VerifyResult} from '@/shared/lib/api';
import {desktop} from '@/shared/lib/desktop';
import {useSettingsStore} from '@/store/settings-store';

/**
 * Log in on Deezer's own page, where this build can open one.
 *
 * The desktop and Android apps can show a window and read the cookie it ends up
 * with. A browser cannot: no page is allowed another site's cookies, so there
 * `available` is false and pasting an ARL stays the way in.
 */
export function useDeezerLogin() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const open = desktop()?.deezerLogin;

  const login = async () => {
    if (!open || busy) return;
    setBusy(true);
    try {
      const arl = await open();
      // Closed without signing in, which needs no comment.
      if (!arl) return;

      // Only this one value: whatever else is unsaved in Settings stays unsaved.
      await http.patch('/v1/settings', {cookies: {arl}});
      const {isDirty, update, markClean} = useSettingsStore.getState();
      update({deezerArl: arl});
      if (!isDirty) markClean();

      const answer = await http.post('/v1/services/deezer/verify');
      const result = (answer.data?.data ?? answer.data) as VerifyResult;
      queryClient.setQueryData(['login', 'deezer'], result);
      if (result.ok) {
        toast.success(result.account ? `Logged in to Deezer as ${result.account}` : 'Logged in to Deezer');
      } else {
        toast.error('Deezer did not accept that login', {description: result.message});
      }
    } catch (error) {
      toast.error('Could not log in to Deezer', {description: error instanceof Error ? error.message : undefined});
    } finally {
      setBusy(false);
    }
  };

  return {available: Boolean(open), busy, login};
}

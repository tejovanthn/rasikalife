import { useFetcher } from 'react-router';
import type { DisplayScript } from '~/sessions.server';

/**
 * The reader's lyrics script, and the way to change it. The change posts to the root action,
 * which sets the cookie; React Router then reloads every loader on the page by itself.
 *
 * Do not add an effect that revalidates when the post is done. `useRevalidator()` returns a new
 * object each time a reload starts or ends, so such an effect triggers itself: in Dec 2026 one
 * script change made a tab reload its data up to 125 times a second until it was closed, and
 * that was 76% of all requests to the site.
 */
export function useDisplayScript(current: DisplayScript | undefined) {
  const fetcher = useFetcher();
  const pending = fetcher.formData?.get('script') as DisplayScript | null | undefined;
  return {
    script: pending ?? current ?? 'iast',
    setScript: (script: DisplayScript) => {
      fetcher.submit({ script }, { method: 'POST', action: '/' });
    },
    isPending: fetcher.state !== 'idle',
  };
}

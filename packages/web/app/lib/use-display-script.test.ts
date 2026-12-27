// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createMemoryRouter, useLoaderData } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useDisplayScript } from './use-display-script';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useDisplayScript', () => {
  it('reloads the page data once after a script change, and not again', async () => {
    let stored = 'iast';
    const loader = vi.fn(() => ({ script: stored }));
    let latest: ReturnType<typeof useDisplayScript> | undefined;

    function Root() {
      const { script } = useLoaderData() as { script: 'iast' };
      latest = useDisplayScript(script);
      return createElement('p', null, latest.script);
    }

    const router = createMemoryRouter(
      [
        {
          id: 'root',
          path: '/',
          loader,
          action: async ({ request }) => {
            stored = String((await request.formData()).get('script'));
            return { success: true };
          },
          Component: Root,
        },
      ],
      { hydrationData: { loaderData: { root: { script: 'iast' } } } }
    );
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => root.render(createElement(RouterProvider, { router })));
    expect(loader).not.toHaveBeenCalled();

    await act(async () => latest?.setScript('devanagari'));
    // Long enough for a reload loop to run many times.
    await act(async () => new Promise(resolve => setTimeout(resolve, 200)));

    expect(host.textContent).toBe('devanagari');
    expect(latest?.isPending).toBe(false);
    expect(loader).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});

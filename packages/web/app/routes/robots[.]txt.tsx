import type { LoaderFunction } from 'react-router';
import { buildRobotsTxt } from '~/lib/robots';

export const loader: LoaderFunction = async () =>
  new Response(buildRobotsTxt(), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain',
      'Cache-Control': 'public, max-age=86400', // Cache for 24 hours
    },
  });

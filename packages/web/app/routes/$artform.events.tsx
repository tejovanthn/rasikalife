import { ART_FORMS, ART_FORM_LABELS } from '@rasika/core/domain/event/client';
import { data, useLoaderData } from 'react-router';
import type { LoaderFunctionArgs, MetaFunction } from 'react-router';
import { client } from '~/api.server';
import { EntityPagination } from '~/components/EntityPagination';
import { EventList } from '~/components/EventCard';
import { EmptyState } from '~/components/shared/EmptyState';
import { BreadcrumbStructuredData, ItemListStructuredData } from '~/components/structured-data';
import { anyUpcoming, cacheConcertPage, forwardCacheControl } from '~/lib/page-cache';
import { eventListItems } from '~/lib/structured-data';
import { generateEventUrl } from '~/lib/url-slug';

export const headers = forwardCacheControl;

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const artForm = params.artform;
  if (!artForm || !ART_FORMS.has(artForm)) {
    throw new Response('Not Found', { status: 404 });
  }

  const url = new URL(request.url);
  const nextToken = url.searchParams.get('nextToken');
  const page = Number(url.searchParams.get('page') || '1');

  try {
    const result = await client.event.byArtForm.query({
      artForm,
      limit: 20,
      nextToken: nextToken || undefined,
    });

    return data(
      {
        artForm,
        label: ART_FORM_LABELS[artForm] || artForm,
        events: result.items,
        nextToken: result.nextToken,
        hasMore: result.hasMore,
        currentPage: page,
      },
      { headers: { 'Cache-Control': cacheConcertPage(request, anyUpcoming(result.items)) } }
    );
  } catch (error) {
    console.error(`Failed to load ${artForm} events:`, error);
    throw new Response('Failed to load events', { status: 500 });
  }
};

export const meta: MetaFunction<typeof loader> = ({ data: loaderData }) => {
  const label = loaderData?.label ?? 'Art Form';
  const artForm = loaderData?.artForm;
  const canonicalUrl = artForm ? `https://rasika.life/${artForm}/events` : undefined;
  return [
    {
      title:
        artForm === 'carnatic'
          ? 'Carnatic Music Concerts | Rasika.life'
          : `${label} Events | Rasika.life`,
    },
    {
      name: 'description',
      content:
        artForm === 'carnatic'
          ? 'Upcoming Carnatic music concerts, with the date, venue and artists for each.'
          : `Upcoming ${label} events, with the date, venue and artists for each.`,
    },
    ...(canonicalUrl ? [{ tagName: 'link', rel: 'canonical', href: canonicalUrl }] : []),
  ];
};

interface EventItem {
  id: string;
  title: string;
  startDateTime: string;
  endDateTime?: string;
  venueName?: string;
  organiserName?: string;
  artists?: Array<{ title?: string; name: string; role?: string }>;
  tags?: string[];
  entryType?: string;
  posterUrl?: string;
}

export default function ArtFormEvents() {
  const { artForm, label, events, nextToken, hasMore, currentPage } = useLoaderData<{
    artForm: string;
    label: string;
    events: EventItem[];
    nextToken: string | null;
    hasMore: boolean;
    currentPage: number;
  }>();

  return (
    <main className="container mx-auto px-4 py-8 max-w-6xl">
      <header className="mb-8">
        <h1 className="page-title">{label} Events</h1>
        <p className="text-xl text-muted-foreground">
          Upcoming {label.toLowerCase()} events and performances
        </p>
      </header>

      {events.length === 0 ? (
        <EmptyState message={`No upcoming ${label.toLowerCase()} events at the moment.`} />
      ) : (
        <>
          <EventList events={events} className="max-w-3xl" />

          <div className="mt-8">
            <EntityPagination
              currentPage={currentPage}
              hasMore={hasMore}
              nextToken={nextToken}
              baseUrl={`/${artForm}/events`}
            />
          </div>
        </>
      )}
      <BreadcrumbStructuredData
        items={[
          { name: 'Home', item: 'https://rasika.life' },
          { name: 'Events', item: 'https://rasika.life/events' },
          { name: `${label} Events`, item: `https://rasika.life/${artForm}/events` },
        ]}
      />
      <ItemListStructuredData items={eventListItems(events, generateEventUrl)} />
    </main>
  );
}

import { Link } from 'react-router';
import type { MetaFunction } from 'react-router';
import { Breadcrumb } from '~/components/Breadcrumb';
import { ARADHANA, COMPOSER_PATH, PANCHARATNA } from '~/lib/thyagaraja-aradhana';

const PAGE_URL = 'https://rasika.life/thyagaraja-aradhana';
const TITLE = `Thyagaraja Aradhana ${ARADHANA.year}: Pancharatna day, 26 January`;
const DESCRIPTION = `The ${ARADHANA.number} Thyagaraja Aradhana Pancharatna day at Thiruvaiyaru is ${ARADHANA.dateLabel}. The five Pancharatna kritis in order, with ragas and lyrics.`;

export const meta: MetaFunction = () => [
  { title: TITLE },
  { name: 'description', content: DESCRIPTION },
  { property: 'og:title', content: TITLE },
  { property: 'og:description', content: DESCRIPTION },
  { property: 'og:type', content: 'article' },
  { property: 'og:url', content: PAGE_URL },
  { property: 'og:image', content: 'https://rasika.life/og-image.png' },
  { tagName: 'link', rel: 'canonical', href: PAGE_URL },
];

export default function ThyagarajaAradhana() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Breadcrumb
        items={[
          { label: 'Home', path: '/' },
          { label: 'Thyagaraja Aradhana', path: '/thyagaraja-aradhana' },
        ]}
      />
      <h1 className="text-3xl font-bold">Thyagaraja Aradhana {ARADHANA.year}: Pancharatna day</h1>
      <p className="mt-4">
        <strong>{ARADHANA.dateLabel}</strong>, at Thiruvaiyaru, Tamil Nadu. It is the{' '}
        {ARADHANA.number} aradhana.
      </p>
      <p className="mt-4">
        The aradhana marks the day{' '}
        <Link to={COMPOSER_PATH} className="underline">
          Thyagaraja
        </Link>{' '}
        attained samadhi in 1847: Bahula Panchami in the month of Pushya. On that day, musicians sit
        together at his samadhi on the bank of the Kaveri and sing his five Pancharatna kritis as
        one group.
      </p>

      <h2 className="mt-10 text-2xl font-bold">The five Pancharatna kritis, in order</h2>
      <p className="mt-2 text-muted-foreground">All five are set to Adi tala.</p>
      <ol className="mt-4 list-decimal space-y-3 pl-6">
        {PANCHARATNA.map(kriti => (
          <li key={kriti.title}>
            <Link to={kriti.path} className="underline">
              {kriti.title}
            </Link>
            , raga{' '}
            <Link to={kriti.ragaPath} className="underline">
              {kriti.raga}
            </Link>
          </li>
        ))}
      </ol>

      <h2 className="mt-10 text-2xl font-bold">If you are going, or singing at home</h2>
      <p className="mt-2">
        The festival runs for several days around the Pancharatna day. Check the dates and timings
        with the{' '}
        <a href={ARADHANA.source} className="underline" rel="noopener noreferrer" target="_blank">
          organisers in Thiruvaiyaru
        </a>{' '}
        before you book travel.
      </p>
      <p className="mt-4">
        To practise, set your sruti on the{' '}
        <a href="https://talapettige.rasika.life/" className="underline">
          online tanpura and tala
        </a>
        . For aradhana concerts near you, see{' '}
        <Link to="/events" className="underline">
          upcoming events
        </Link>
        .
      </p>
    </div>
  );
}

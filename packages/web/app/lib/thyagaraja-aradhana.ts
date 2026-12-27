/**
 * Content for /thyagaraja-aradhana. The date is the Pancharatna day at Thiruvaiyaru, taken from
 * the Thiruvaiyaru aradhana site and Deccan Chronicle (checked 27 December 2026). Sources differ
 * on the first and last day of the festival, so the page gives only this day. Change it each year.
 */
export const ARADHANA = {
  year: 2027,
  date: '2027-01-26',
  dateLabel: 'Tuesday, 26 January 2027',
  number: '180th',
  source: 'https://thiruvaiyaruthyagarajaaradhana.org/',
};

const composition = (slug: string) => `/carnatic/compositions/${slug}`;
const raga = (slug: string) => `/carnatic/ragas/${slug}`;

/** The five Pancharatna kritis, in the order they are sung. All are in Adi tala. */
export const PANCHARATNA = [
  {
    title: 'Jagadananda Karaka',
    raga: 'Nata',
    path: composition('jagadananda-karaka-38avTX3PDSFtX7jhxzyy4rY3dJu'),
    ragaPath: raga('naattai-38avAgF80ajaZvN1iYHlzMbVHsJ'),
  },
  {
    title: 'Duduku Gala',
    raga: 'Gaula',
    path: composition('duduku-gala-nanne-dora-38avR7KWq0gSZuaJnDyGV7u3qAL'),
    ragaPath: raga('gaula-38avCaXJPorqf6Dpu8ZvgbwpkmP'),
  },
  {
    title: 'Sadhinchene',
    raga: 'Arabhi',
    path: composition('sadhi~ncene-38avz2oxBkUP4qqNEpLNzY68ZpR'),
    ragaPath: raga('arabhi-38avFMe9pVRdNc2LJZxU6CWkGF1'),
  },
  {
    title: 'Kanakana Ruchira',
    raga: 'Varali',
    path: composition('kana-kana-rucira-38avdu4dCzb2WsjzwZc9uZLgGxj'),
    ragaPath: raga('varali-38avFBHpZd1cCIOjGeZyE2iSyRE'),
  },
  {
    title: 'Endaro Mahanubhavulu',
    raga: 'Sri',
    path: composition('endaro-mahanubhavu-38avRV3Vh5VQ7DmxegQIOsk0d4q'),
    ragaPath: raga('shree-38avEoBSpYYp4h0XcLOqxlEf7Ts'),
  },
];

export const COMPOSER_PATH = '/artists/tyaagaraaja-38avQeqVQNRMIWavYmPvKEhydpC';

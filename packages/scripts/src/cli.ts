import { Command } from 'commander';
import { Resource } from 'sst';

function setup() {
  process.env.DYNAMODB_TABLE = Resource.RasikaTable.name;
  process.env.SEARCH_INDEX_BUCKET = Resource.SearchIndexBucket.name;
}

const program = new Command();

program.name('rasika').description('Rasika.life admin CLI');

program
  .command('reindex')
  .description('Rebuild and store the search index')
  .action(async () => {
    setup();
    const { reindex } = await import('./reindex.js');
    await reindex();
  });

program
  .command('clear-page-cache')
  .description('Clear the CloudFront page cache, after a data change that ran no reindex')
  .action(async () => {
    setup();
    const { invalidateSiteCache } = await import('@rasika/core/site-cache');
    await invalidateSiteCache('cli clear-page-cache', { force: true });
  });

program
  .command('seed:content')
  .description('Write static content pages (about, privacy, etc.), updating them by path')
  .option('-n, --dry-run', 'List what would be created or updated')
  .option('--prune', 'Delete every copy of a page but the oldest')
  .action(async (opts: { dryRun?: boolean; prune?: boolean }) => {
    setup();
    const { seedContent } = await import('./addContent.js');
    await seedContent(opts);
  });

program
  .command('seed:admin')
  .description('Promote a user to admin role')
  .argument('<email>', 'User email address')
  .action(async (email: string) => {
    setup();
    const { seedAdmin } = await import('./seed-admin.js');
    await seedAdmin(email);
  });

program
  .command('bulk-upload')
  .description('Bulk upload compositions from data/full-normalized.json')
  .option('-d, --drop', 'Drop all existing data before uploading')
  .argument('[limit]', 'Max compositions to process')
  .action(async (limit: string | undefined, opts: { drop?: boolean }) => {
    setup();
    const { bulkUpload } = await import('./bulkUpload.js');
    await bulkUpload({
      drop: opts.drop,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
    });
  });

program
  .command('enrich-ragas')
  .description('Enrich raga entities from data/ragas.json')
  .option('-n, --dry-run', 'Preview changes without writing to the database')
  .action(async (opts: { dryRun?: boolean }) => {
    setup();
    const { enrichRagas } = await import('./enrichRagas.js');
    await enrichRagas({ dryRun: opts.dryRun });
  });

program
  .command('repair-uppercase-keys')
  .description('Repair rows damaged by the uppercase-key bug and delete the phantoms')
  .option('--apply', 'Write the repairs (default is a dry run)')
  .action(async (opts: { apply?: boolean }) => {
    setup();
    const { repairUppercaseKeys } = await import('./repairUppercaseKeys.js');
    await repairUppercaseKeys({ apply: opts.apply });
  });

program
  .command('dedup-ragas')
  .description('Find duplicate ragas for review, then merge the pairs marked in the CSV')
  .option('--apply', 'Merge the rows marked "merge" in --file, instead of reporting')
  .option('--file <path>', 'Reviewed CSV to apply', 'raga-duplicates.csv')
  .option('--out <path>', 'Where to write the report', 'raga-duplicates.csv')
  .option('-n, --dry-run', 'With --apply, list the merges without writing')
  .option(
    '--impressions <path>',
    'Search Console page export (JSON [{page, impressions}]); the page with more impressions survives'
  )
  .action(
    async (opts: {
      apply?: boolean;
      file: string;
      out: string;
      dryRun?: boolean;
      impressions?: string;
    }) => {
      setup();
      const mod = await import('./dedupRagas.js');
      if (opts.apply) {
        await mod.applyDuplicateRagaMerges({ file: opts.file, dryRun: opts.dryRun });
      } else {
        await mod.reportDuplicateRagas({ out: opts.out, impressions: opts.impressions });
      }
    }
  );

program
  .command('ssp-match')
  .description('Match SSP raga records to stored ragas and write a review CSV')
  .option('--books-dir <path>', 'The rasika-books checkout (default ~/codes/rasika-books)')
  .option('--out <path>', 'Review CSV to write', 'ssp-ragas.csv')
  .action(async (opts: { booksDir?: string; out: string }) => {
    setup();
    const { matchSspToRagas } = await import('./sspImport.js');
    await matchSspToRagas(opts);
  });

program
  .command('ssp-apply')
  .description('Write SSP facts and citations onto the ragas marked "apply", with a manifest')
  .requiredOption('--file <path>', 'Reviewed CSV from ssp-match')
  .requiredOption('--user <id>', 'Admin user id (the run acts as this user)')
  .option('-n, --dry-run', 'Plan and report without writing')
  .option('--only <set>', '"melas" or "janyas"')
  .option('--books-dir <path>', 'The rasika-books checkout (default ~/codes/rasika-books)')
  .action(
    async (opts: {
      file: string;
      user: string;
      dryRun?: boolean;
      only?: string;
      booksDir?: string;
    }) => {
      setup();
      const { applySsp } = await import('./sspImport.js');
      await applySsp({ ...opts, userId: opts.user });
    }
  );

program
  .command('ssp-undo')
  .description('Take back an ssp-apply run, wholly or for the raga ids given')
  .requiredOption('--manifest <path>', 'The .applied-*.json that ssp-apply wrote')
  .option('--only <ids>', 'Comma-separated raga ids', (v: string) => v.split(','))
  .option('-n, --dry-run', 'Report without writing')
  .action(async (opts: { manifest: string; only?: string[]; dryRun?: boolean }) => {
    setup();
    const { undoSsp } = await import('./sspImport.js');
    await undoSsp(opts);
  });

program
  .command('ssp-people-match')
  .description('Match SSP people to stored artists and write a review CSV')
  .option('--books-dir <path>', 'The rasika-books checkout (default ~/codes/rasika-books)')
  .option('--out <path>', 'Review CSV to write', 'ssp-people.csv')
  .action(async (opts: { booksDir?: string; out: string }) => {
    setup();
    const { matchSspToPeople } = await import('./sspPeople.js');
    await matchSspToPeople(opts);
  });

program
  .command('ssp-people-apply')
  .description('Create the people marked "create" and patch those marked "attach", with a manifest')
  .requiredOption('--file <path>', 'Reviewed CSV from ssp-people-match')
  .requiredOption('--user <id>', 'Admin user id (the run acts as this user)')
  .option('-n, --dry-run', 'Plan and report without writing')
  .option('--books-dir <path>', 'The rasika-books checkout (default ~/codes/rasika-books)')
  .action(async (opts: { file: string; user: string; dryRun?: boolean; booksDir?: string }) => {
    setup();
    const { applySspPeople } = await import('./sspPeople.js');
    await applySspPeople({ ...opts, userId: opts.user });
  });

program
  .command('ssp-people-undo')
  .description('Take back an ssp-people-apply run, wholly or for the artist ids given')
  .requiredOption('--manifest <path>', 'The .applied-*.json that ssp-people-apply wrote')
  .option('--only <ids>', 'Comma-separated artist ids', (v: string) => v.split(','))
  .option('-n, --dry-run', 'Report without writing')
  .action(async (opts: { manifest: string; only?: string[]; dryRun?: boolean }) => {
    setup();
    const { undoSspPeople } = await import('./sspPeople.js');
    await undoSspPeople(opts);
  });

program
  .command('crawl-fetch')
  .description(
    'Download event listings and posters from the crawl sites (robots.txt checked; no AWS)'
  )
  .option('--source <names>', 'Comma-separated: apps4u,mdnd (default: all)', (v: string) =>
    v.split(',')
  )
  .option('--dir <path>', 'Where downloads go (default: data/crawl). Use a new empty directory')
  .option('--year <n>', 'apps4u season year', (v: string) => Number.parseInt(v, 10))
  .option('--no-posters', 'Skip poster downloads')
  .option('--from <date>', 'mdnd month paging: first day, YYYY-MM-DD (default today, India)')
  .option('--through <date>', 'mdnd month paging: last day (default 2027-01-31)')
  .action(
    async (opts: {
      source?: string[];
      dir?: string;
      year?: number;
      posters: boolean;
      from?: string;
      through?: string;
    }) => {
      const { crawlFetch } = await import('./crawlEvents.js');
      await crawlFetch({
        sources: opts.source,
        dir: opts.dir,
        year: opts.year,
        noPosters: !opts.posters,
        from: opts.from,
        through: opts.through,
      });
    }
  );

program
  .command('crawl-coverage')
  .description('Show how much of the season mdnd holds and which apps4u rows it lacks (no network)')
  .option('--dir <path>', 'The crawl-fetch directory')
  .option('--json', 'Print the whole report as JSON')
  .action(async (opts: { dir?: string; json?: boolean }) => {
    const { crawlCoverage } = await import('./crawlEvents.js');
    crawlCoverage(opts);
  });

program
  .command('crawl-extract')
  .description(
    'Read each mdnd poster with the repo poster extractor (Gemini); saves JSON, writes no database'
  )
  .option('--dir <path>', 'The crawl-fetch directory')
  .option('--limit <n>', 'Read at most n posters this run', (v: string) => Number.parseInt(v, 10))
  .option('--only <ids>', 'Comma-separated mdnd source ids, e.g. mdnd-10773', (v: string) =>
    v.split(',')
  )
  .option('-n, --dry-run', 'List the posters that would be sent, call nothing')
  .option(
    '--delay <seconds>',
    'Pause between posters (each is 2 Gemini calls; free tier: use 25)',
    (v: string) => Number.parseFloat(v)
  )
  .action(
    async (opts: {
      dir?: string;
      limit?: number;
      only?: string[];
      dryRun?: boolean;
      delay?: number;
    }) => {
      const { crawlExtract } = await import('./crawlEvents.js');
      await crawlExtract({ ...opts, delaySeconds: opts.delay });
    }
  );

program
  .command('crawl-match')
  .description(
    'Match crawled events to stored records and write a dry-run manifest (reads, never writes)'
  )
  .option('--dir <path>', 'The crawl-fetch directory')
  .option('--out <path>', 'Manifest JSON to write (default: <dir>/crawl-manifest.json)')
  .option('--offline', 'Do not read the database: nothing is matched and every row is held')
  .action(async (opts: { dir?: string; out?: string; offline?: boolean }) => {
    if (!opts.offline) setup();
    const { crawlMatch } = await import('./crawlEvents.js');
    await crawlMatch(opts);
  });

program
  .command('crawl-apply')
  .description('Create the events marked "create" in a reviewed manifest, as submitted events')
  .requiredOption('--manifest <path>', 'Reviewed manifest from crawl-match')
  .requiredOption('--user <id>', 'Admin user id (the run acts as this user)')
  .option('-n, --dry-run', 'List what would be created, write nothing')
  .option('--only <keys>', 'Comma-separated manifest keys', (v: string) => v.split(','))
  .action(async (opts: { manifest: string; user: string; dryRun?: boolean; only?: string[] }) => {
    setup();
    try {
      const { Resource } = await import('sst');
      const res = Resource as unknown as Record<string, { name?: string; url?: string }>;
      process.env.EVENT_POSTERS_BUCKET = res.EventPosters?.name ?? '';
      process.env.EVENT_POSTERS_CDN_URL = res.EventPostersCdn?.url ?? '';
    } catch {
      // A dry run needs neither.
    }
    const { crawlApply } = await import('./crawlEvents.js');
    await crawlApply({
      manifest: opts.manifest,
      userId: opts.user,
      dryRun: opts.dryRun,
      only: opts.only,
    });
  });

program
  .command('crawl-undo')
  .description('Soft-delete the events a crawl-apply run created')
  .requiredOption('--manifest <path>', 'The .applied-*.json that crawl-apply wrote')
  .option('-n, --dry-run', 'Report without writing')
  .action(async (opts: { manifest: string; dryRun?: boolean }) => {
    setup();
    const { crawlUndo } = await import('./crawlEvents.js');
    await crawlUndo(opts);
  });

program
  .command('admin-csv-export')
  .description('Export a domain to the admin CSV, the same shape /admin/data/<domain> downloads')
  .requiredOption('--domain <name>', 'artist, raga, tala, composition, venue, organiser, ...')
  .requiredOption('--out <path>', 'Where to write the CSV')
  .action(async (opts: { domain: string; out: string }) => {
    setup();
    const { exportDomainCsv } = await import('./adminCsv.js');
    await exportDomainCsv(opts);
  });

program
  .command('generate-melakarta-links')
  .description('Write the melakarta-links.ts map from the resolved source of truth')
  .option(
    '--out <path>',
    'Where to write the map (default: packages/web/app/lib/melakarta-links.ts)'
  )
  .action(async (opts: { out?: string }) => {
    setup();
    const { generateMelakartaLinks } = await import('./generateMelakartaLinks.js');
    await generateMelakartaLinks({ out: opts.out });
  });

program
  .command('admin-csv-import')
  .description('Land an edited admin CSV, blank cells meaning "leave alone"')
  .requiredOption('--domain <name>', 'artist, raga, tala, composition, venue, organiser, ...')
  .requiredOption('--file <path>', 'The edited CSV')
  .requiredOption('--user <id>', 'User id to attribute the writes to')
  .option('-n, --dry-run', 'Parse and report without writing')
  .action(async (opts: { domain: string; file: string; user: string; dryRun?: boolean }) => {
    setup();
    const { importDomainCsv } = await import('./adminCsv.js');
    await importDomainCsv({
      domain: opts.domain,
      file: opts.file,
      userId: opts.user,
      dryRun: opts.dryRun,
    });
  });

program
  .command('research-batches')
  .description('Write self-contained research packets for another agent to fill')
  .requiredOption('--domain <name>', 'raga or artist')
  .requiredOption('--out-dir <dir>', 'Where to write the batch files')
  .option('--size <n>', 'Records per batch', (v: string) => Number.parseInt(v, 10), 25)
  .option('--all', 'Include records that already have every researched field')
  .option('--limit <n>', 'Only the first n records', (v: string) => Number.parseInt(v, 10))
  .option('--ids <file>', 'Only these ids, one per line, in this order')
  .option('--exclude-ids <file>', 'Skip these ids, one per line')
  .option(
    '--min-events <n>',
    'artist only: skip artists with fewer appearances than this (default 1)',
    (v: string) => Number.parseInt(v, 10)
  )
  .action(
    async (opts: {
      domain: string;
      outDir: string;
      size: number;
      all?: boolean;
      limit?: number;
      ids?: string;
      excludeIds?: string;
      minEvents?: number;
    }) => {
      setup();
      const { writeResearchBatches } = await import('./research.js');
      await writeResearchBatches({
        domain: opts.domain,
        outDir: opts.outDir,
        size: opts.size,
        onlyMissing: !opts.all,
        limit: opts.limit,
        idsFile: opts.ids,
        excludeFile: opts.excludeIds,
        minEvents: opts.minEvents,
      });
    }
  );

program
  .command('research-ingest')
  .description('Validate returned research packets into an admin CSV, refusing what fails')
  .requiredOption('--domain <name>', 'The domain the batches were cut from')
  .requiredOption('--dir <dir>', 'Directory holding the *.result.json files')
  .requiredOption('--out <path>', 'Where to write the merged admin CSV')
  .option('--report <path>', 'Where to write the refusals as CSV')
  .action(async (opts: { domain: string; dir: string; out: string; report?: string }) => {
    setup();
    const { ingestResearch } = await import('./research.js');
    await ingestResearch(opts);
  });

program
  .command('tala-cleanup')
  .description('Report the tala table with a suggested decision, then apply a reviewed CSV')
  .option('--apply', 'Apply the decisions in --file, instead of reporting')
  .option('--file <path>', 'Reviewed CSV to apply', 'tala-cleanup.csv')
  .option('--out <path>', 'Where to write the report', 'tala-cleanup.csv')
  .option('-n, --dry-run', 'With --apply, list the changes without writing')
  .action(async (opts: { apply?: boolean; file: string; out: string; dryRun?: boolean }) => {
    setup();
    const mod = await import('./talaCleanup.js');
    if (opts.apply) await mod.applyTalaCleanup({ file: opts.file, dryRun: opts.dryRun });
    else await mod.reportTalaCleanup({ out: opts.out });
  });

program
  .command('lyrics-batches')
  .description('Write lyrics packets, rules already applied, for a reader to check')
  .requiredOption('--out-dir <dir>', 'Where to write the batch files')
  .option('--size <n>', 'Compositions per batch', (v: string) => Number.parseInt(v, 10), 50)
  .option('--limit <n>', 'Only the first n compositions', (v: string) => Number.parseInt(v, 10))
  .option('--ids <file>', 'Only these ids: one per line, or a source-apply manifest')
  .action(async (opts: { outDir: string; size: number; limit?: number; ids?: string }) => {
    setup();
    const { writeLyricsBatches } = await import('./lyrics.js');
    await writeLyricsBatches(opts);
  });

program
  .command('lyrics-ingest')
  .description('Validate returned lyrics packets into an admin CSV, refusing what changed words')
  .requiredOption('--dir <dir>', 'Directory holding the packets and *.result.json files')
  .requiredOption('--out <path>', 'Where to write the admin CSV')
  .option('--report <path>', 'Where to write the refusals as CSV')
  .action(async (opts: { dir: string; out: string; report?: string }) => {
    setup();
    const { ingestLyrics } = await import('./lyrics.js');
    await ingestLyrics(opts);
  });

program
  .command('lyrics-junk')
  .description('Remove scraped navigation, indexes and page headers from lyrics, into an admin CSV')
  .requiredOption('--out <path>', 'Where to write the admin CSV')
  .requiredOption('--report <path>', 'Where to write the list of removed lines')
  .action(async (opts: { out: string; report: string }) => {
    setup();
    const { reportLyricsJunk } = await import('./lyrics.js');
    await reportLyricsJunk(opts);
  });

program
  .command('lyrics-meanings')
  .description('Flag English lines inside lyrics, then move the reviewed ones into meaning')
  .option('--apply', 'Build an admin CSV from the reviewed --file, instead of reporting')
  .option('--file <path>', 'Reviewed CSV to apply', 'lyrics-meanings.csv')
  .option('--out <path>', 'Where to write the report, or the admin CSV with --apply')
  .action(async (opts: { apply?: boolean; file: string; out?: string }) => {
    setup();
    const mod = await import('./lyrics.js');
    if (opts.apply) {
      await mod.applyLyricsMeanings({
        file: opts.file,
        out: opts.out ?? 'lyrics-meanings-import.csv',
      });
    } else {
      await mod.reportLyricsMeanings({ out: opts.out ?? 'lyrics-meanings.csv' });
    }
  });

program
  .command('source-fetch')
  .description('Download an outside source of compositions (cached) and parse it')
  .requiredOption('--source <name>', 'e.g. shivkumar')
  .action(async (opts: { source: string }) => {
    const { fetchSource } = await import('./sourceImport.js');
    await fetchSource(opts);
  });

program
  .command('source-match')
  .description('Match a fetched source against our compositions, for review')
  .requiredOption('--source <name>', 'e.g. shivkumar')
  .option('--out <path>', 'Review CSV to write', 'source-matches.csv')
  .action(async (opts: { source: string; out: string }) => {
    setup();
    const { matchSource } = await import('./sourceImport.js');
    await matchSource(opts);
  });

program
  .command('source-csv')
  .description('Build an admin CSV from the reviewed source-match file')
  .requiredOption('--source <name>', 'e.g. shivkumar')
  .option('--file <path>', 'Reviewed CSV', 'source-matches.csv')
  .option('--out <path>', 'Admin CSV to write', 'source-import.csv')
  .action(async (opts: { source: string; file: string; out: string }) => {
    setup();
    const { buildSourceCsv } = await import('./sourceImport.js');
    await buildSourceCsv(opts);
  });

program
  .command('source-apply')
  .description('Write a source-csv file and record what changed in a manifest, for undo')
  .requiredOption('--source <name>', 'e.g. shivkumar')
  .requiredOption('--file <path>', 'Admin CSV from source-csv')
  .requiredOption('--user <id>', 'Admin user id recorded on the writes')
  .option('-n, --dry-run', 'Plan and report without writing')
  .action(async (opts: { source: string; file: string; user: string; dryRun?: boolean }) => {
    setup();
    const { applySource } = await import('./sourceImport.js');
    await applySource({ ...opts, userId: opts.user });
  });

program
  .command('source-undo')
  .description('Take back a source-apply run, wholly or for the ids given')
  .requiredOption('--manifest <path>', 'The .applied-*.json that source-apply wrote')
  .option('--only <ids>', 'Comma-separated composition, artist, raga or tala ids', (v: string) =>
    v.split(',')
  )
  .option('-n, --dry-run', 'Report without writing')
  .action(async (opts: { manifest: string; only?: string[]; dryRun?: boolean }) => {
    setup();
    const { undoSource } = await import('./sourceImport.js');
    await undoSource(opts);
  });

program
  .command('migrate-composition-sources')
  .description('Move each legacy sourceAttribution into the sources list')
  .option('-n, --dry-run', 'Count without writing')
  .action(async (opts: { dryRun?: boolean }) => {
    setup();
    const { migrateCompositionSources } = await import('./sourceImport.js');
    await migrateCompositionSources(opts);
  });

program
  .command('admin-clear-fields')
  .description('Remove attributes outright, which a blank CSV cell cannot do')
  .requiredOption('--domain <name>', 'venue or organiser')
  .requiredOption('--id <id>', 'The record to correct')
  .requiredOption('--fields <list>', 'Comma-separated attribute names', (v: string) => v.split(','))
  .option('-n, --dry-run', 'Report what is set without removing it')
  .action(async (opts: { domain: string; id: string; fields: string[]; dryRun?: boolean }) => {
    setup();
    const { clearDomainFields } = await import('./adminCsv.js');
    await clearDomainFields(opts);
  });

program
  .command('dedup-places')
  .description('Find duplicate venues and organisers for review, then merge the pairs marked')
  .option('--apply', 'Merge the rows marked "merge" in --file, instead of reporting')
  .option('--file <path>', 'Reviewed CSV to apply', 'place-duplicates.csv')
  .option('--out <path>', 'Where to write the report', 'place-duplicates.csv')
  .option('-n, --dry-run', 'With --apply, list the merges without writing')
  .action(async (opts: { apply?: boolean; file: string; out: string; dryRun?: boolean }) => {
    setup();
    const mod = await import('./dedupPlaces.js');
    if (opts.apply) {
      await mod.applyDuplicatePlaceMerges({ file: opts.file, dryRun: opts.dryRun });
    } else {
      await mod.reportDuplicatePlaces({ out: opts.out });
    }
  });

program
  .command('event-duplicates')
  .description(
    'Find likely duplicate upcoming events and festivals for review, then merge the rows marked'
  )
  .option('--apply', 'Merge the rows marked "merge" in --file, instead of reporting')
  .option('--file <path>', 'Reviewed CSV to apply', 'event-duplicates.csv')
  .option('--out <path>', 'Where to write the report', 'event-duplicates.csv')
  .option('--from <date>', 'Only events and festivals from this day (YYYY-MM-DD); default today')
  .option('-n, --dry-run', 'With --apply, list the merges without writing')
  .action(
    async (opts: {
      apply?: boolean;
      file: string;
      out: string;
      from?: string;
      dryRun?: boolean;
    }) => {
      setup();
      const mod = await import('./dedupEvents.js');
      if (opts.apply) {
        await mod.applyDuplicateEventMerges({ file: opts.file, dryRun: opts.dryRun });
      } else {
        await mod.reportDuplicateEvents({ out: opts.out, from: opts.from });
      }
    }
  );

program
  .command('merge-artists')
  .description('Merge reviewed artist duplicates, copying blank fields onto the kept record first')
  .requiredOption('--file <path>', 'CSV with keep_id and merge_id columns')
  .option('-n, --dry-run', 'List the merges and copied fields without writing')
  .action(async (opts: { file: string; dryRun?: boolean }) => {
    setup();
    const { mergeArtists } = await import('./mergeArtists.js');
    await mergeArtists(opts);
  });

program
  .command('rebuild-collaborators')
  .description('Rebuild artist collaborator lists from the approved event history')
  .option('-n, --dry-run', 'Preview changes without writing to the database')
  .option('--artist <id>', 'Rebuild collaborators for a single artist only')
  .action(async (opts: { dryRun?: boolean; artist?: string }) => {
    setup();
    const { rebuildCollaborators } = await import('./rebuildCollaborators.js');
    await rebuildCollaborators({ dryRun: opts.dryRun, artistId: opts.artist });
  });

program
  .command('rebuild-repertoire')
  .description("Rebuild each artist's most-performed repertoire from their events' setlists")
  .option('-n, --dry-run', 'Preview changes without writing to the database')
  .option('--artist <id>', 'Rebuild repertoire for a single artist only')
  .action(async (opts: { dryRun?: boolean; artist?: string }) => {
    setup();
    const { rebuildRepertoire } = await import('./rebuildRepertoire.js');
    await rebuildRepertoire({ dryRun: opts.dryRun, artistId: opts.artist });
  });

// The three steps of the bio-structuring pipeline, in the order they must run. Extraction
// seeds the fields; the import lands the reviewed rows; only then is the rewrite safe, because
// by that point nothing is being deleted, only relocated.
program
  .command('extract-artist-bios')
  .description('Extract structured facts from artist biographies into a CSV for review')
  .option('-n, --dry-run', 'Print the first rows instead of writing a file')
  .option('--artist <id>', 'Process a single artist only')
  .option('--limit <n>', 'Process at most this many artists', Number)
  .option('--out <path>', 'Where to write the CSV')
  .action(async (opts: { dryRun?: boolean; artist?: string; limit?: number; out?: string }) => {
    setup();
    const { extractArtistBios } = await import('./extractArtistBios.js');
    await extractArtistBios({
      dryRun: opts.dryRun,
      artistId: opts.artist,
      limit: opts.limit,
      out: opts.out,
    });
  });

program
  .command('import-bio-extractions')
  .description('Land reviewed bio-extraction rows as moderation edits and affiliation links')
  .requiredOption('--file <path>', 'The reviewed CSV, with the decision column filled in')
  .requiredOption('--user <id>', 'User id to attribute the edits to')
  .option('-n, --dry-run', 'Report what would be written without writing it')
  .action(async (opts: { file: string; user: string; dryRun?: boolean }) => {
    setup();
    const { importBioExtractions } = await import('./importBioExtractions.js');
    await importBioExtractions({ file: opts.file, userId: opts.user, dryRun: opts.dryRun });
  });

program
  .command('rewrite-artist-bios')
  .description('Shorten biographies to narrative only, once their facts are stored as fields')
  .requiredOption('--user <id>', 'User id to attribute the edits to')
  .option('-n, --dry-run', 'Print the rewrites without creating edits')
  .option('--artist <id>', 'Process a single artist only')
  .option('--limit <n>', 'Process at most this many artists', Number)
  .option(
    '--min-fields <n>',
    'Skip artists with fewer populated structured fields than this (default 2)',
    Number
  )
  .action(
    async (opts: {
      user: string;
      dryRun?: boolean;
      artist?: string;
      limit?: number;
      minFields?: number;
    }) => {
      setup();
      const { rewriteArtistBios } = await import('./rewriteArtistBios.js');
      await rewriteArtistBios({
        userId: opts.user,
        dryRun: opts.dryRun,
        artistId: opts.artist,
        limit: opts.limit,
        minFields: opts.minFields,
      });
    }
  );

program
  .command('backfill-photo-dimensions')
  .description('Store width and height on gallery photographs that have none')
  .option('-n, --dry-run', 'Report the measurements without writing them')
  .option('--artist <id>', 'Only this artist’s photographs')
  .option('--force', 'Re-measure photographs that already carry dimensions')
  .action(async (opts: { dryRun?: boolean; artist?: string; force?: boolean }) => {
    setup();
    const { backfillPhotoDimensions } = await import('./backfillPhotoDimensions.js');
    await backfillPhotoDimensions({
      dryRun: opts.dryRun,
      artistId: opts.artist,
      force: opts.force,
    });
  });

program
  .command('rebuild-featured')
  .description("Rebuild each artist's featured-performance list from live isFeatured rows")
  .option('-n, --dry-run', 'Preview changes without writing to the database')
  .action(async (opts: { dryRun?: boolean }) => {
    setup();
    const { rebuildFeatured } = await import('./rebuildFeatured.js');
    await rebuildFeatured({ dryRun: opts.dryRun });
  });

program
  .command('enrich-venues-organisers')
  .description('Fill venue and organiser fields derivable from the events already stored')
  .option('--apply', 'Write the fills (default is a dry run)')
  .option('--venues-only', 'Only touch venues')
  .option('--organisers-only', 'Only touch organisers')
  .action(async (opts: { apply?: boolean; venuesOnly?: boolean; organisersOnly?: boolean }) => {
    setup();
    const { enrichVenuesOrganisers } = await import('./enrichVenuesOrganisers.js');
    await enrichVenuesOrganisers({
      apply: opts.apply,
      venuesOnly: opts.venuesOnly,
      organisersOnly: opts.organisersOnly,
    });
  });

program
  .command('enrich-artists')
  .description('Fill artist.instrument from the roles credited on the events they played')
  .option('--apply', 'Write the fills (default is a dry run)')
  .option('--limit <n>', 'How many fills to print', Number)
  .action(async (opts: { apply?: boolean; limit?: number }) => {
    setup();
    const { enrichArtists } = await import('./enrichArtists.js');
    await enrichArtists({ apply: opts.apply, limit: opts.limit });
  });

program
  .command('sync:instagram')
  .description(
    'Scrape Instagram profiles linked to artists, venues, and organisers for event posts'
  )
  .option('--handle <name>', 'Scrape a single Instagram handle')
  .option('-n, --dry-run', 'Show what would be scraped without writing to the database')
  .option('-r, --reprocess', 'Reprocess all posts (ignore previously seen post IDs)')
  .action(async (opts: { handle?: string; dryRun?: boolean; reprocess?: boolean }) => {
    setup();
    const { syncInstagram } = await import('./syncInstagram.js');
    await syncInstagram({ handle: opts.handle, dryRun: opts.dryRun, reprocess: opts.reprocess });
  });

program
  .command('backfill:webp')
  .description(
    'Convert existing S3 poster images to WebP (skips images that already have a .webp sibling)'
  )
  .option('-n, --dry-run', 'Preview conversions without writing to S3')
  .option('--prefix <prefix>', 'S3 key prefix to scan', 'posters/')
  .action(async (opts: { dryRun?: boolean; prefix?: string }) => {
    const { backfillWebp } = await import('./backfillWebp.js');
    await backfillWebp({ dryRun: opts.dryRun, prefix: opts.prefix });
  });

program
  .command('restore-event')
  .description('Undo a soft-deleted event: clear deletedAt, rebuild collaborators, reindex')
  .argument('<id>', 'Event ID')
  .option('--dry-run', 'Show what would be restored without writing')
  .action(async (id: string, options: { dryRun?: boolean }) => {
    setup();
    const { restoreEvent } = await import('./restoreEvent.js');
    await restoreEvent(id, { dryRun: options.dryRun });
  });

program
  .command('check:id')
  .description('Fetch raw entity data from the table by ID (tries all entity types)')
  .argument('<id>', 'Entity ID')
  .action(async (id: string) => {
    setup();
    const { checkEvent } = await import('./check-id.js');
    await checkEvent(id);
  });

program
  .command('geocode-venues')
  .description('Fill venue coordinates, city and PIN from map links and PIN centroids')
  .option('--apply', 'Write the changes (default is a dry run)')
  .option('--out <path>', 'Write the planned changes as CSV')
  .action(async (opts: { apply?: boolean; out?: string }) => {
    setup();
    const { geocodeVenues } = await import('./geocodeVenues.js');
    await geocodeVenues(opts);
  });

program
  .command('search-volume-keywords')
  .description('Write the phrases to ask Keyword Planner for, per composition or raga')
  .requiredOption('--domain <domain>', 'composition or raga')
  .requiredOption('--out <path>', 'CSV of id,name,keyword')
  .action(async (opts: { domain: 'composition' | 'raga'; out: string }) => {
    setup();
    const { searchVolumeKeywords } = await import('./searchVolume.js');
    await searchVolumeKeywords(opts);
  });

program
  .command('search-volume-import')
  .description('Store the best Keyword Planner volume on each composition or raga')
  .requiredOption('--domain <domain>', 'composition or raga')
  .requiredOption('--keywords <path>', 'The CSV search-volume-keywords wrote')
  .requiredOption(
    '--volumes <paths...>',
    'Keyword Planner downloads (or CSVs of keyword,avg_monthly_searches), one per upload'
  )
  .option('--dry-run', 'Print the ranking without writing')
  .action(
    async (opts: {
      domain: 'composition' | 'raga';
      keywords: string;
      volumes: string[];
      dryRun?: boolean;
    }) => {
      setup();
      const { searchVolumeImport } = await import('./searchVolume.js');
      await searchVolumeImport(opts);
    }
  );

program
  .command('pin-centroids')
  .description('Build core/src/shared/pin-centroids.json from Nominatim (no AWS needed)')
  .option('--out <path>', 'Output file', '../core/src/shared/pin-centroids.json')
  .option('--ranges <list>', 'PIN ranges, e.g. 560001-560300,600001-600130')
  .action(async (opts: { out: string; ranges?: string }) => {
    const { buildPinCentroids } = await import('./pinCentroids.js');
    await buildPinCentroids(opts);
  });

program.parseAsync(process.argv);

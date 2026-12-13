import type { ActionFunction } from 'react-router';
import { data } from 'react-router';
import { createServerClient } from '~/api.server';
import { requireUser } from '~/lib/auth.server';

export const action: ActionFunction = async ({ request }) => {
  await requireUser(request);
  const serverClient = await createServerClient(request);
  const body = await request.json();

  if (body.intent === 'getUploadUrl') {
    try {
      const result = await serverClient.event.getUploadUrl.mutate({
        fileName: body.fileName,
        contentType: body.contentType,
      });
      return data({
        uploadUrl: result.uploadUrl,
        posterUrl: result.posterUrl,
        posterUploadId: result.uploadId,
      });
    } catch (error) {
      console.error('Failed to get upload URL:', error);
      return data({ error: 'Failed to get upload URL' }, { status: 500 });
    }
  }

  if (body.intent === 'checkHash') {
    try {
      const result = await serverClient.event.checkPosterHash.query({ hash: body.hash });
      return data(result);
    } catch (error) {
      console.error('Failed to check poster hash:', error);
      return data({ duplicate: false });
    }
  }

  if (body.intent === 'nearDuplicates') {
    try {
      const matches = await serverClient.event.nearDuplicates.query({ drafts: body.drafts });
      return data({ matches });
    } catch (error) {
      // The check is a courtesy; failing it must not block a submission.
      console.error('Failed to check for duplicate events:', error);
      return data({ matches: {} });
    }
  }

  if (body.intent === 'similarFestivals') {
    try {
      const festivals = await serverClient.event.similarFestivals.query({
        id: body.id,
        name: body.name,
        startDate: body.startDate,
        endDate: body.endDate,
      });
      return data({ festivals });
    } catch (error) {
      console.error('Failed to check for similar festivals:', error);
      return data({ festivals: [] });
    }
  }

  if (body.intent === 'extract') {
    try {
      const result = await serverClient.event.startPosterExtraction.mutate({
        posterUploadId: body.posterUploadId,
        posterUrl: body.posterUrl,
        posterHash: body.posterHash ?? undefined,
        existingFestivalId: body.existingFestivalId,
      });
      return data(result);
    } catch (error) {
      console.error('[API] Failed to start poster extraction:', error);
      return data({ error: 'Failed to read the poster. Please try again.' }, { status: 500 });
    }
  }

  if (body.intent === 'extractStatus') {
    try {
      return data(await serverClient.event.posterExtractionStatus.query({ jobId: body.jobId }));
    } catch (error) {
      console.error('[API] Failed to check poster extraction:', error);
      return data({ error: 'Failed to check the poster' }, { status: 500 });
    }
  }

  if (body.intent === 'extractFromInstagram') {
    try {
      const result = await serverClient.event.extractFromInstagramUrl.mutate({
        instagramUrl: body.instagramUrl,
        existingFestivalId: body.existingFestivalId,
      });
      return data({
        extraction: result.extraction,
        festivalId: result.festivalId,
        eventIds: result.eventIds,
        posterUrl: result.posterUrl,
      });
    } catch (error) {
      console.error('[API] Failed to extract from Instagram URL:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to extract from Instagram URL.';
      return data({ error: message }, { status: 500 });
    }
  }

  if (body.intent === 'submit') {
    try {
      const results = await serverClient.event.submitVerified.mutate({
        festivalId: body.festivalId,
        festivalData: body.festivalData,
        intoFestivalId: body.intoFestivalId,
        events: body.events,
      });
      return data({ success: true, eventIds: results.map(e => e.id) });
    } catch (error) {
      // The server refused a likely duplicate the verify step did not catch. Say which.
      if (error instanceof Error && error.message.startsWith('Likely duplicate')) {
        return data({ error: error.message }, { status: 409 });
      }
      console.error('Failed to submit events:', error);
      return data({ error: 'Failed to submit events' }, { status: 500 });
    }
  }

  return data({ error: 'Invalid intent' }, { status: 400 });
};

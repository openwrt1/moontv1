/* eslint-disable no-console */
import { NextResponse } from 'next/server';

import { getAvailableApiSites, getCacheTime } from '@/lib/config';
import { searchFromApi } from '@/lib/downstream';

export const runtime = 'edge';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q');

  if (!query) {
    const cacheTime = await getCacheTime();
    return NextResponse.json(
      { results: [] },
      {
        headers: {
          'Cache-Control': `public, max-age=${cacheTime}, s-maxage=${cacheTime}`,
          'CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
          'Vercel-CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
        },
      }
    );
  }

  const apiSites = await getAvailableApiSites();
  const requestId = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  console.log(`[SearchAPI][${requestId}] q=${query}, sites=${apiSites.length}`);

  const SEARCH_GLOBAL_TIMEOUT_MS = 12000;
  const globalController = new AbortController();
  const collectedResults: Awaited<ReturnType<typeof searchFromApi>> = [];

  const searchPromises = apiSites.map(async (site) => {
    const siteResults = await searchFromApi(site, query, {
      requestId,
      originalQuery: query,
      signal: globalController.signal,
    });
    if (siteResults.length > 0) {
      collectedResults.push(...siteResults);
    }
    return siteResults;
  });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<'timeout'>((resolve) => {
      timeoutId = setTimeout(() => {
        globalController.abort();
        resolve('timeout');
      }, SEARCH_GLOBAL_TIMEOUT_MS);
    });

    const outcome = await Promise.race([
      Promise.allSettled(searchPromises).then(() => 'done' as const),
      timeoutPromise,
    ]);

    if (outcome === 'timeout') {
      console.warn(
        `[SearchAPI][${requestId}] ⏱️ 全局搜索达到 ${SEARCH_GLOBAL_TIMEOUT_MS}ms 上限，提前返回已收集的 ${collectedResults.length} 条结果`
      );
    }

    const cacheTime = await getCacheTime();

    return NextResponse.json(
      { results: collectedResults },
      {
        headers: {
          'Cache-Control': `public, max-age=${cacheTime}, s-maxage=${cacheTime}`,
          'CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
          'Vercel-CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
        },
      }
    );
  } catch (error) {
    return NextResponse.json({ error: '搜索失败' }, { status: 500 });
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

import { fetchPublicUrl } from "./publicFetch.ts";
import { removeHtmlElementBlocks, stripHtmlTags } from "./htmlText.ts";
import { decodeHtmlEntities } from "./oxylowCrawler.ts";

export interface WebSearchSource {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

const SEARCH_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const WIKI_USER_AGENT =
  "OxygenLowSoftware/1.0 (https://oxygenlow.com; support@oxygenlow.com)";

const MAX_QUERY_CHARS = 256;
const MAX_SNIPPET_CHARS = 420;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function cleanText(value: string): string {
  if (!value) return "";
  const withoutBlocks = removeHtmlElementBlocks(value, ["script", "style"]);
  return decodeHtmlEntities(stripHtmlTags(withoutBlocks))
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeResultUrl(raw: string): string | null {
  if (!raw) return null;
  let value = decodeHtmlEntities(raw).trim();
  if (!value) return null;

  // DuckDuckGo wraps result links in redirect URLs, e.g.
  // //duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com
  if (value.includes("uddg=")) {
    try {
      const match = value.match(/[?&]uddg=([^&]+)/);
      if (match) value = decodeURIComponent(match[1]);
    } catch {
      // Keep the original value and let URL parsing below reject it if needed.
    }
  }

  if (value.startsWith("//")) value = `https:${value}`;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    // Drop DuckDuckGo's own ad/redirect endpoints when they could not be
    // unwrapped, so the overview never links to a search-provider URL.
    if (
      /(^|\.)duckduckgo\.com$/i.test(parsed.hostname) &&
      /^\/(?:y\.js|l\/)/i.test(parsed.pathname)
    ) {
      return null;
    }
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function addSource(
  results: WebSearchSource[],
  source: WebSearchSource,
  limit: number
): void {
  if (results.length >= limit) return;
  if (!source.url || !source.domain) return;
  if (results.some((existing) => existing.url === source.url)) return;
  results.push(source);
}

async function fetchDuckDuckGoResults(
  query: string,
  limit: number
): Promise<WebSearchSource[]> {
  try {
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await fetchPublicUrl(
      searchUrl,
      {
        headers: {
          "User-Agent": SEARCH_USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(6000),
      },
      MAX_RESPONSE_BYTES
    );

    if (!res.ok) return [];
    const html = await res.text();
    if (!html.includes("result__")) return [];

    const results: WebSearchSource[] = [];
    const titleMatches = Array.from(
      html.matchAll(
        /<a\b(?=[^>]*class="[^"]*result__a[^"]*")[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
      )
    );

    for (let index = 0; index < titleMatches.length && results.length < limit; index++) {
      const match = titleMatches[index];
      const url = normalizeResultUrl(match[1]);
      const title = cleanText(match[2]);
      if (!url || !title) continue;

      const start = (match.index ?? 0) + match[0].length;
      const nextStart = titleMatches[index + 1]?.index ?? html.length;
      const block = html.slice(start, Math.min(nextStart, start + 4000));
      const snippetMatch =
        block.match(
          /<(?:a|div)\b(?=[^>]*class="[^"]*result__snippet[^"]*")[^>]*>([\s\S]*?)<\/(?:a|div)>/i
        ) || block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)</i);

      addSource(
        results,
        {
          title,
          url,
          domain: domainFromUrl(url),
          snippet: cleanText(snippetMatch?.[1] || "").slice(0, MAX_SNIPPET_CHARS),
        },
        limit
      );
    }

    // Some DuckDuckGo responses omit result__a but still expose snippet anchors.
    if (results.length === 0) {
      const snippetMatches = Array.from(
        html.matchAll(
          /<a\b(?=[^>]*class="[^"]*result__snippet[^"]*")[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
        )
      );
      for (const match of snippetMatches) {
        if (results.length >= limit) break;
        const url = normalizeResultUrl(match[1]);
        const snippet = cleanText(match[2]);
        if (!url || !snippet) continue;
        const domain = domainFromUrl(url);
        addSource(
          results,
          {
            title: domain || url,
            url,
            domain,
            snippet: snippet.slice(0, MAX_SNIPPET_CHARS),
          },
          limit
        );
      }
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchWikipediaResults(
  query: string,
  limit: number
): Promise<WebSearchSource[]> {
  try {
    const searchLimit = Math.min(4, Math.max(1, limit));
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&utf8=1&format=json&srlimit=${searchLimit}&origin=*`;
    const searchRes = await fetchPublicUrl(
      searchUrl,
      {
        headers: {
          "User-Agent": WIKI_USER_AGENT,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(6000),
      },
      MAX_RESPONSE_BYTES
    );

    if (!searchRes.ok) return [];
    const searchData: any = await searchRes.json();
    const hits = Array.isArray(searchData?.query?.search)
      ? searchData.query.search
      : [];
    if (hits.length === 0) return [];

    const titles = hits
      .map((hit: any) => (typeof hit?.title === "string" ? hit.title : ""))
      .filter(Boolean)
      .slice(0, searchLimit);
    if (titles.length === 0) return [];

    const results: WebSearchSource[] = [];
    const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(
      titles.join("|")
    )}&format=json&origin=*`;
    const extractRes = await fetchPublicUrl(
      extractUrl,
      {
        headers: {
          "User-Agent": WIKI_USER_AGENT,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(6000),
      },
      MAX_RESPONSE_BYTES
    );

    if (extractRes.ok) {
      const extractData: any = await extractRes.json();
      const pages = extractData?.query?.pages;
      if (pages && typeof pages === "object") {
        for (const page of Object.values(pages) as any[]) {
          if (results.length >= limit) break;
          const title = typeof page?.title === "string" ? page.title : "";
          const extract = typeof page?.extract === "string" ? page.extract.trim() : "";
          if (!title || !extract) continue;
          const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(
            title.replace(/ /g, "_")
          )}`;
          addSource(
            results,
            {
              title: `Wikipedia: ${title}`,
              url,
              domain: "en.wikipedia.org",
              snippet: extract.slice(0, MAX_SNIPPET_CHARS),
            },
            limit
          );
        }
      }
    }

    // Fall back to search snippets when the extracts endpoint returns nothing.
    if (results.length === 0) {
      for (const hit of hits) {
        if (results.length >= limit) break;
        const title = typeof hit?.title === "string" ? hit.title : "";
        if (!title) continue;
        const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(
          title.replace(/ /g, "_")
        )}`;
        addSource(
          results,
          {
            title: `Wikipedia: ${title}`,
            url,
            domain: "en.wikipedia.org",
            snippet: cleanText(
              typeof hit?.snippet === "string" ? hit.snippet : ""
            ).slice(0, MAX_SNIPPET_CHARS),
          },
          limit
        );
      }
    }

    return results;
  } catch {
    return [];
  }
}

/**
 * Fetches a small set of relevant public web results for a query.
 * DuckDuckGo and Wikipedia are queried in parallel; either can fail without
 * affecting the other. Results are deduplicated by URL and domain.
 */
export async function searchWeb(
  query: string,
  limit = 6
): Promise<WebSearchSource[]> {
  const cleanQuery =
    typeof query === "string" ? query.trim().slice(0, MAX_QUERY_CHARS) : "";
  if (!cleanQuery) return [];

  const safeLimit = Math.max(1, Math.min(10, Math.floor(limit)));
  const [duckResults, wikiResults] = await Promise.allSettled([
    fetchDuckDuckGoResults(cleanQuery, safeLimit),
    fetchWikipediaResults(cleanQuery, safeLimit),
  ]);

  const merged: WebSearchSource[] = [];
  const seenUrls = new Set<string>();
  const seenDomains = new Set<string>();

  const push = (source: WebSearchSource) => {
    if (merged.length >= safeLimit) return;
    const urlKey = source.url.toLowerCase();
    const domainKey = source.domain.toLowerCase();
    if (!urlKey || !domainKey || seenUrls.has(urlKey) || seenDomains.has(domainKey)) {
      return;
    }
    seenUrls.add(urlKey);
    seenDomains.add(domainKey);
    merged.push(source);
  };

  if (duckResults.status === "fulfilled") duckResults.value.forEach(push);
  if (wikiResults.status === "fulfilled") wikiResults.value.forEach(push);

  return merged;
}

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

const QUERY_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "nor", "so", "yet", "for", "of",
  "to", "in", "on", "at", "by", "with", "from", "into", "onto", "over",
  "under", "between", "among", "about", "as", "if", "then", "than", "that",
  "this", "these", "those", "it", "its", "is", "are", "was", "were", "be",
  "been", "being", "am", "do", "does", "did", "done", "can", "could",
  "should", "would", "will", "shall", "may", "might", "must", "have", "has",
  "had", "having", "what", "how", "why", "when", "where", "who", "whom",
  "whose", "which", "i", "you", "he", "she", "we", "they", "me", "him",
  "her", "us", "them", "my", "your", "his", "our", "their", "best", "good",
  "great", "top", "generally", "usually", "commonly", "typically", "often",
  "make", "makes", "made", "making", "construct", "constructs", "constructed",
  "constructing", "use", "uses", "used", "using", "type", "types", "kind",
  "kinds", "example", "examples", "rules", "rule", "clean", "cleaning",
  "care", "maintain", "maintaining", "maintenance", "repair", "repairing",
  "fix", "fixing", "tips", "tip", "guide", "guides", "choose", "choosing",
  "buy", "buying", "out", "up", "down", "off", "again", "once", "here",
  "there", "all", "any", "both", "each", "few", "more", "most", "other",
  "some", "such", "no", "not", "only", "own", "same", "too", "very", "just",
  "also", "through", "during", "before", "after", "above", "below", "across",
  "along", "upon", "via", "per", "etc", "get", "got", "need", "needs",
  "want", "wants", "look", "looks", "find", "finds", "see", "tells", "tell",
  "show", "shows", "give", "gives",
]);

const FURNITURE_QUERY_TERMS = new Set([
  "table", "tables", "chair", "chairs", "desk", "desks", "sofa", "sofas",
  "couch", "couches", "cabinet", "cabinets", "bookshelf", "bookshelves",
  "wardrobe", "wardrobes", "dresser", "dressers", "nightstand", "nightstands",
]);

// Common non-furniture senses of "table" (and similar words). When one of
// these appears, the query is not about furniture and no hint is added.
const NON_FURNITURE_QUERY_TERMS = new Set([
  "periodic", "database", "sql", "html", "css", "spreadsheet", "tennis",
  "poker", "billiard", "billiards", "snooker", "league", "routing", "hash",
  "truth", "multiplication", "mathematical", "math", "statistics", "data",
  "shuffleboard", "foosball", "air", "hockey", "water", "pool", "ping",
  "pong", "tabletop", "roleplaying", "rpg", "game", "games", "football",
  "soccer", "operating", "surgical", "examination", "exam", "massage",
  "medical", "dental", "dissection", "autopsy",
]);

function contentQueryTerms(value: string): string[] {
  const matches = value.toLowerCase().match(/[a-z0-9]+/g) || [];
  return matches.filter((term) => term.length > 1 && !QUERY_STOPWORDS.has(term));
}

function stemTerm(term: string): string {
  if (term.length > 4 && term.endsWith("ies")) return `${term.slice(0, -3)}y`;
  if (term.length > 3 && term.endsWith("s") && !term.endsWith("ss") && !term.endsWith("is")) {
    return term.slice(0, -1);
  }
  return term;
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

/** Content words in a Wikipedia title, lowercased and stemmed. */
function wikiTitleTokens(title: string): Set<string> {
  const withoutQualifier = title.replace(/\([^)]*\)/g, " ").toLowerCase();
  return new Set(
    (withoutQualifier.match(/[a-z0-9]+/g) || [])
      .filter((term) => term.length > 1 && !QUERY_STOPWORDS.has(term))
      .map(stemTerm)
  );
}

/** Returns the most specific content term in a query (usually its head noun). */
export function getQueryHeadTerm(query: string): string {
  const terms = contentQueryTerms(query);
  return terms.length > 0 ? stemTerm(terms[terms.length - 1]) : "";
}

/** True when a piece of text contains the given (already stemmed) term. */
export function textMatchesQueryTerm(value: string, term: string): boolean {
  if (!term) return true;
  const tokens = value.toLowerCase().match(/[a-z0-9]+/g) || [];
  return tokens.some((token) => stemTerm(token) === term);
}

/**
 * True when a Wikipedia title is made up only of terms from the user's query
 * (ignoring stopwords), e.g. "Dining table" for "what are dining tables made
 * of". These exact-title matches are much more relevant than natural-language
 * search hits like "Deck (building)".
 */
function isExactQueryTitle(title: string, queryTerms: Set<string>): boolean {
  const tokens = Array.from(wikiTitleTokens(title));
  if (tokens.length < 2) return false;
  return tokens.every((token) => queryTerms.has(token));
}

/**
 * Ranks a Wikipedia hit for a natural-language query. Title matches matter
 * most, snippet matches show the page actually discusses the query, and the
 * share of title words that appear in the query keeps focused titles (e.g.
 * "Table tennis") above partial matches (e.g. "Para table tennis").
 */
function scoreWikiHit(
  hit: any,
  queryTermList: string[],
  queryTerms: Set<string>,
  headTerm: string,
  index: number
): number {
  const titleTokens = wikiTitleTokens(
    typeof hit?.title === "string" ? hit.title : ""
  );
  const snippetText = cleanText(
    typeof hit?.snippet === "string" ? hit.snippet : ""
  ).toLowerCase();
  const snippetTokens = new Set<string>(
    (snippetText.match(/[a-z0-9]+/g) || [])
      .filter((term) => term.length > 1)
      .map(stemTerm)
  );

  let score = 0;
  let titleMatches = 0;
  for (const term of queryTermList) {
    const stemmed = stemTerm(term);
    if (titleTokens.has(stemmed)) {
      score += stemmed === headTerm ? 4 : 2;
      titleMatches += 1;
    }
    if (snippetTokens.has(stemmed)) {
      score += stemmed === headTerm ? 2 : 1;
    }
  }

  if (titleTokens.size > 0) {
    score += (titleMatches / titleTokens.size) * 3;
    // Slightly demote titles that bolt on words the query never mentioned,
    // e.g. "Table saw" for a question about table materials.
    score -= titleTokens.size - titleMatches;
  }

  if (
    typeof hit?.title === "string" &&
    isExactQueryTitle(hit.title, queryTerms)
  ) {
    score += 8;
  }

  // Keep the search engine's original ordering as a tiebreaker.
  return score - index * 0.01;
}

/**
 * True when a hit is actually about the query rather than sharing one common
 * word with it. The title must mention the head noun (e.g. "table") or at
 * least two query terms; this drops results like "Material Girl" for a
 * question about table materials.
 */
function isRelevantWikiHit(
  hit: any,
  queryTermList: string[],
  headTerm: string
): boolean {
  const titleTokens = wikiTitleTokens(
    typeof hit?.title === "string" ? hit.title : ""
  );
  const matchesQueryTerm = (term: string) =>
    titleTokens.has(stemTerm(term));

  // A page whose title is just the topic (e.g. "Table (furniture)") is a good
  // match even if the snippet is short.
  if (
    headTerm &&
    titleTokens.size === 1 &&
    titleTokens.has(headTerm)
  ) {
    return true;
  }

  if (headTerm && titleTokens.has(headTerm)) {
    // The title names the topic but adds qualifiers (e.g. "Folding table",
    // "Separate Tables"). Only keep it when the page itself also mentions
    // another part of the query, so films and unrelated "table" articles are
    // filtered out.
    const otherTerms = queryTermList.filter(
      (term) => stemTerm(term) !== headTerm
    );
    if (otherTerms.length === 0) return false;
    const snippetTokens = new Set(
      cleanText(typeof hit?.snippet === "string" ? hit.snippet : "")
        .toLowerCase()
        .match(/[a-z0-9]+/g)
        ?.map(stemTerm) || []
    );
    return otherTerms.some((term) => snippetTokens.has(stemTerm(term)));
  }

  const matched = queryTermList.filter(matchesQueryTerm).length;
  return matched >= 2;
}

async function fetchWikiSearchHits(
  searchQuery: string,
  limit: number
): Promise<any[]> {
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      searchQuery
    )}&utf8=1&format=json&srlimit=${limit}&origin=*`;
    const res = await fetchPublicUrl(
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
    if (!res.ok) return [];
    const data: any = await res.json();
    return Array.isArray(data?.query?.search) ? data.query.search : [];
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
    const queryTermList = contentQueryTerms(query);
    let cleanedQuery = queryTermList.slice(0, 6).join(" ");

    // "Table" is ambiguous (furniture, database, periodic, sports...). When
    // the query clearly refers to furniture, add a hint so Wikipedia returns
    // "Table (furniture)" instead of an unrelated table article.
    const hasFurnitureTerm = queryTermList.some((term) =>
      FURNITURE_QUERY_TERMS.has(term)
    );
    const hasNonFurnitureTerm = queryTermList.some((term) =>
      NON_FURNITURE_QUERY_TERMS.has(term)
    );
    if (hasFurnitureTerm && !hasNonFurnitureTerm) {
      cleanedQuery = `${cleanedQuery} furniture`.trim();
    }

    // The cleaned keyword query reflects the user's intent better than the
    // raw natural-language question, so prefer its hits when ranking.
    const searchQueries =
      cleanedQuery && cleanedQuery !== query.trim().toLowerCase()
        ? [cleanedQuery, query]
        : [query];

    const hitLists = await Promise.all(
      searchQueries.map((value) => fetchWikiSearchHits(value, searchLimit))
    );

    const mergedHits: any[] = [];
    const seenTitles = new Set<string>();
    for (const list of hitLists) {
      for (const hit of list) {
        const title = typeof hit?.title === "string" ? hit.title : "";
        if (!title) continue;
        const key = normalizeTitleKey(title);
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);
        mergedHits.push(hit);
      }
    }
    if (mergedHits.length === 0) return [];

    const queryTerms = new Set(queryTermList.map(stemTerm));
    const headTerm =
      queryTermList.length > 0
        ? stemTerm(queryTermList[queryTermList.length - 1])
        : "";
    const rankedHits = mergedHits
      .map((hit, index) => ({
        hit,
        score: scoreWikiHit(hit, queryTermList, queryTerms, headTerm, index),
      }))
      .sort((a, b) => b.score - a.score);

    // Prefer hits whose title actually names the topic. If the filter removes
    // everything (e.g. a very unusual query), keep the ranked hits rather than
    // showing no sources at all.
    const relevantHits = rankedHits.filter(({ hit }) =>
      isRelevantWikiHit(hit, queryTermList, headTerm)
    );
    const hits = (relevantHits.length > 0 ? relevantHits : rankedHits).map(
      (entry) => entry.hit
    );
    // Searching four titles improves recall for ranking, but only the two best
    // Wikipedia matches are surfaced. Filling the third slot with a marginal
    // article (e.g. "Table saw" for a table-materials question) hurts more than
    // showing fewer sources.
    const titles = hits
      .map((hit: any) => (typeof hit?.title === "string" ? hit.title : ""))
      .filter(Boolean)
      .slice(0, Math.min(2, searchLimit));
    if (titles.length === 0) return [];

    const results: WebSearchSource[] = [];
    // exlimit defaults to 1, which would silently drop every requested page
    // after the first one, so ask for all of them.
    const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exlimit=max&titles=${encodeURIComponent(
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
        const pageByTitle = new Map<string, any>();
        for (const page of Object.values(pages) as any[]) {
          const title = typeof page?.title === "string" ? page.title : "";
          if (title) pageByTitle.set(normalizeTitleKey(title), page);
        }

        // Iterate our ranked titles rather than the API's object order so the
        // best match is the first source shown.
        for (const title of titles) {
          if (results.length >= limit) break;
          const page = pageByTitle.get(normalizeTitleKey(title));
          const extract =
            typeof page?.extract === "string" ? page.extract.trim() : "";
          if (!page || !extract) continue;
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

  const push = (source: WebSearchSource) => {
    if (merged.length >= safeLimit) return;
    const urlKey = source.url.toLowerCase();
    if (!urlKey || seenUrls.has(urlKey)) return;
    seenUrls.add(urlKey);
    merged.push(source);
  };

  if (duckResults.status === "fulfilled") duckResults.value.forEach(push);
  if (wikiResults.status === "fulfilled") wikiResults.value.forEach(push);

  return merged;
}

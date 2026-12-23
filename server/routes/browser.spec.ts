import { describe, it, expect, vi } from "vitest";
import {
  browserRouter,
  _resetBrowserOverviewCacheForTesting,
} from "./browser";
import {
  isPathAllowed,
  parseRobotsTxt,
  isUserAgentMatch,
  getRobotsRules,
  extractPageData,
  extractReaderArticle,
  decodeHtmlEntities,
  searchOxylowIndex,
  getOxylowSuggestions,
  saveIndex,
  waitForDomainSlot,
  OXYLOW_USER_AGENT,
  OXYLOW_CONTACT_EMAIL,
} from "../lib/oxylowCrawler";

describe("Browser Router & oxylow-search crawler", () => {
  it("has compliant user agent and support contact email", () => {
    expect(OXYLOW_USER_AGENT).toContain("oxylow-search/1.0");
    expect(OXYLOW_USER_AGENT).toContain("support@oxygenlow.com");
    expect(OXYLOW_CONTACT_EMAIL).toBe("support@oxygenlow.com");
  });

  it("rejects missing url for proxy", async () => {
    const req = new Request("http://localhost/proxy");
    const res = await browserRouter.fetch(req);
    expect(res.status).toBe(400);
  });

  it("rejects private/internal IP for proxy", async () => {
    const req = new Request("http://localhost/proxy?url=http://127.0.0.1:8080");
    const res = await browserRouter.fetch(req);
    expect(res.status).toBe(502);
  });

  it("rejects non-http/https protocol for proxy", async () => {
    const req = new Request("http://localhost/proxy?url=file:///etc/passwd");
    const res = await browserRouter.fetch(req);
    expect(res.status).toBe(502);
  });

  it("returns search results and suggestions", async () => {
    const req = new Request("http://localhost/search?q=oxygen");
    const res = await browserRouter.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("results");
    expect(Array.isArray(body.results)).toBe(true);

    const sugReq = new Request("http://localhost/suggestions?q=oxy");
    const sugRes = await browserRouter.fetch(sugReq);
    expect(sugRes.status).toBe(200);
    const sugBody = await sugRes.json();
    expect(sugBody).toHaveProperty("suggestions");
  });

  it("decodes HTML entities accurately", () => {
    expect(decodeHtmlEntities("Oxygen Low&#039;s Software &amp; Tools")).toBe(
      "Oxygen Low's Software & Tools"
    );
    expect(decodeHtmlEntities("&quot;Hello&quot; &lt;World&gt; &copy; 2026")).toBe(
      '"Hello" <World> © 2026'
    );
    expect(decodeHtmlEntities("Special&#x20;Chars&#x21;")).toBe("Special Chars!");
  });

  it("extracts page metadata with decoded HTML entities accurately", () => {
    const sampleHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Oxygen Low&#039;s &amp; Co</title>
          <meta name="description" content="A comprehensive &quot;test&quot; description &amp; guide.">
          <meta name="keywords" content="test, vitest, crawler, bot">
          <link rel="icon" href="/favicon.ico">
        </head>
        <body>
          <h1>Main &amp; Heading</h1>
          <h2>Subheading &mdash; Part 1</h2>
          <p>Here is some sample readable text content on the page.</p>
          <a href="/about">About Us</a>
          <a href="https://example.com/contact">Contact Us</a>
        </body>
      </html>
    `;

    const extracted = extractPageData(sampleHtml, "https://example.com/home");
    expect(extracted.title).toBe("Oxygen Low's & Co");
    expect(extracted.description).toBe('A comprehensive "test" description & guide.');
    expect(extracted.keywords).toContain("vitest");
    expect(extracted.headings).toContain("Main & Heading");
    expect(extracted.headings).toContain("Subheading — Part 1");
    expect(extracted.favicon).toBe("https://example.com/favicon.ico");
    expect(extracted.links).toContain("https://example.com/about");
    expect(extracted.links).toContain("https://example.com/contact");
  });

  it("extracts structured reader article without boilerplate", () => {
    const articleHtml = `
      <!DOCTYPE html>
      <html>
        <head><title>Clean Article Title</title></head>
        <body>
          <header><nav><a href="/">Home</a><a href="/menu">Menu</a></nav></header>
          <article>
            <h1>Understanding Web Security</h1>
            <p>Web security is essential for all applications running in modern browsers.</p>
            <p>Content Security Policies help prevent cross-site scripting and unauthorized data exfiltration.</p>
          </article>
          <footer><p>&copy; 2026 All Rights Reserved</p></footer>
        </body>
      </html>
    `;

    const article = extractReaderArticle(articleHtml, "https://example.com/article");
    expect(article.title).toBe("Clean Article Title");
    expect(article.paragraphs.length).toBeGreaterThanOrEqual(2);
    expect(article.content).toContain("Understanding Web Security");
    expect(article.content).toContain("Content Security Policies help prevent");
    expect(article.content).not.toContain("Menu");
    expect(article.readingTimeMinutes).toBeGreaterThanOrEqual(1);
  });

  it("evaluates robots.txt allow and disallow paths correctly", () => {
    const rules = {
      disallow: ["/admin", "/private/", "/api/"],
      allow: ["/api/public"],
    };

    expect(isPathAllowed("/", rules)).toBe(true);
    expect(isPathAllowed("/blog/post-1", rules)).toBe(true);
    expect(isPathAllowed("/admin", rules)).toBe(false);
    expect(isPathAllowed("/admin/users", rules)).toBe(false);
    expect(isPathAllowed("/private/secret", rules)).toBe(false);
    expect(isPathAllowed("/api/internal", rules)).toBe(false);
    expect(isPathAllowed("/api/public", rules)).toBe(true);
  });

  it("strictly honors User-agent: oxylow-search with Disallow: / even when User-agent: * has Allow: /", () => {
    const robotsTxt = `
      User-agent: *
      Allow: /
      Disallow: /admin

      User-agent: oxylow-search
      Disallow: /
    `;

    const parsed = parseRobotsTxt(robotsTxt, "oxylow-search");
    expect(parsed.disallow).toEqual(["/"]);
    expect(parsed.allow).toEqual([]);

    expect(isPathAllowed("/", parsed)).toBe(false);
    expect(isPathAllowed("/about", parsed)).toBe(false);
    expect(isPathAllowed("/index.html", parsed)).toBe(false);
  });

  it("isolates specific user-agent group and prevents leaking * rules into specific bot rules", () => {
    const robotsTxt = `
      User-agent: *
      Disallow: /all-secret
      Allow: /all-public
      Crawl-delay: 5

      User-agent: oxylow-search
      Disallow: /oxylow-secret
      Allow: /oxylow-secret/allowed
      Crawl-delay: 2
    `;

    const parsedOxylow = parseRobotsTxt(robotsTxt, "oxylow-search");
    expect(parsedOxylow.disallow).toEqual(["/oxylow-secret"]);
    expect(parsedOxylow.allow).toEqual(["/oxylow-secret/allowed"]);
    expect(parsedOxylow.crawlDelayMs).toBe(2000);

    expect(isPathAllowed("/all-secret", parsedOxylow)).toBe(true); // Specific group didn't disallow /all-secret
    expect(isPathAllowed("/oxylow-secret", parsedOxylow)).toBe(false);
    expect(isPathAllowed("/oxylow-secret/allowed", parsedOxylow)).toBe(true);
    expect(isPathAllowed("/oxylow-secret/blocked", parsedOxylow)).toBe(false);

    // Generic bot fallback
    const parsedGeneric = parseRobotsTxt(robotsTxt, "some-other-bot");
    expect(parsedGeneric.disallow).toEqual(["/all-secret"]);
    expect(parsedGeneric.allow).toEqual(["/all-public"]);
    expect(parsedGeneric.crawlDelayMs).toBe(5000);
  });

  it("correctly separates user-agent groups even without blank lines between them", () => {
    const robotsTxt = `User-agent: Googlebot
Disallow: /google-blocked
User-agent: oxylow-search
Disallow: /
User-agent: *
Disallow: /fallback-blocked`;

    const parsedOxylow = parseRobotsTxt(robotsTxt, "oxylow-search");
    expect(parsedOxylow.disallow).toEqual(["/"]);
    expect(parsedOxylow.allow).toEqual([]);
    expect(isPathAllowed("/", parsedOxylow)).toBe(false);

    const parsedGoogle = parseRobotsTxt(robotsTxt, "googlebot");
    expect(parsedGoogle.disallow).toEqual(["/google-blocked"]);
    expect(isPathAllowed("/", parsedGoogle)).toBe(true);
    expect(isPathAllowed("/google-blocked", parsedGoogle)).toBe(false);

    const parsedStar = parseRobotsTxt(robotsTxt, "unknown-bot");
    expect(parsedStar.disallow).toEqual(["/fallback-blocked"]);
    expect(isPathAllowed("/", parsedStar)).toBe(true);
    expect(isPathAllowed("/fallback-blocked", parsedStar)).toBe(false);
  });

  it("matches wildcards and end-of-path anchors accurately", () => {
    const rules = {
      disallow: ["/*.php$", "/private/*", "/temp*"],
      allow: ["/private/public.php$", "/temp/safe"],
    };

    expect(isPathAllowed("/index.php", rules)).toBe(false);
    expect(isPathAllowed("/index.php?query=1", rules)).toBe(true); // $ anchors to end of URL
    expect(isPathAllowed("/index.php/extra", rules)).toBe(true);
    expect(isPathAllowed("/private/secret", rules)).toBe(false);
    expect(isPathAllowed("/private/public.php", rules)).toBe(true);
    expect(isPathAllowed("/temp-cache/file", rules)).toBe(false);
    expect(isPathAllowed("/temp/safe/file", rules)).toBe(true);
  });

  it("resolves rule specificity (longest match wins and equal-length Allow wins)", () => {
    // Disallow /admin (len 6) vs Allow /admin/public (len 13)
    const rules = {
      disallow: ["/admin", "/equal/path"],
      allow: ["/admin/public", "/equal/path"],
    };

    expect(isPathAllowed("/admin/internal", rules)).toBe(false);
    expect(isPathAllowed("/admin/public", rules)).toBe(true);
    expect(isPathAllowed("/admin/public/profile", rules)).toBe(true);
    // Equal length test: /equal/path (both len 11) -> Allow wins
    expect(isPathAllowed("/equal/path", rules)).toBe(true);
  });

  it("matches user agent variants case-insensitively and with version tokens", () => {
    expect(isUserAgentMatch("oxylow-search", "oxylow-search")).toBe(true);
    expect(isUserAgentMatch("Oxylow-Search", "oxylow-search")).toBe(true);
    expect(isUserAgentMatch("oxylow-search/1.0", "oxylow-search")).toBe(true);
    expect(isUserAgentMatch("oxylow", "oxylow-search")).toBe(true);
    expect(isUserAgentMatch("oxylowbot", "oxylow-search")).toBe(true);
    expect(isUserAgentMatch("oxylow-aisearch", "oxylow-search")).toBe(true);
    expect(isUserAgentMatch("googlebot", "oxylow-search")).toBe(false);
    expect(isUserAgentMatch("*", "oxylow-search")).toBe(false);
  });

  it("enforces delay between requests to the same domain", async () => {
    const testDomain = "test-domain-delay.com";
    const start = Date.now();

    await waitForDomainSlot(testDomain, 50);
    await waitForDomainSlot(testDomain, 50);

    const duration = Date.now() - start;
    expect(duration).toBeGreaterThanOrEqual(45);
  });

  it("ranks relevant pages accurately (e.g. images search ranks image tools top over passing mentions)", () => {
    saveIndex([
      {
        id: "p-cursor",
        url: "https://cursor.com",
        domain: "cursor.com",
        title: "Cursor - The AI Code Editor",
        description: "Build software faster with intelligent AI pair programmer.",
        headings: ["Features", "Pricing"],
        keywords: ["ai", "editor", "code"],
        bodyPreview: "Imagine building software faster with an intelligent code editor that handles images and assets.",
        indexedAt: new Date().toISOString(),
      },
      {
        id: "p-image-gen",
        url: "https://images.oxygenlow.com",
        domain: "images.oxygenlow.com",
        title: "Free AI Images & Image Generator",
        description: "Generate high quality AI images, photos, and digital art with multiple styles.",
        headings: ["AI Images Studio", "Generate Images"],
        keywords: ["images", "image generator", "photos", "art"],
        bodyPreview: "Create stunning custom images with our free AI image generator.",
        indexedAt: new Date().toISOString(),
      },
      {
        id: "p-kaspersky",
        url: "https://kaspersky.com/blog/video-threats",
        domain: "kaspersky.com",
        title: "Cybersecurity Threats in Enterprise Networks",
        description: "Comprehensive guide to ransomware, malware, and cyber defense.",
        headings: ["Network Defense", "Threat Intel"],
        keywords: ["security", "antivirus", "malware"],
        bodyPreview: "Security warnings regarding video conferencing application vulnerabilities and patching schedules.",
        indexedAt: new Date().toISOString(),
      },
      {
        id: "p-video-trimmer",
        url: "https://video.oxygenlow.com/trimmer",
        domain: "video.oxygenlow.com",
        title: "Video Editor & Video Trimmer Tool",
        description: "Trim, convert, and edit video files directly in your browser without uploading.",
        headings: ["Browser Video Trimmer", "Fast Video Tools"],
        keywords: ["video", "video trimmer", "video converter", "editor"],
        bodyPreview: "Edit, cut, and trim video clips locally in your browser with high speed.",
        indexedAt: new Date().toISOString(),
      },
    ]);

    // Test 1: Searching for "images" should rank image generator highest, not cursor.com
    const imageResults = searchOxylowIndex("images");
    expect(imageResults.results.length).toBeGreaterThan(0);
    expect(imageResults.results[0].domain).toBe("images.oxygenlow.com");

    // Test 2: Searching for "video" should rank video trimmer tool highest, not kaspersky
    const videoResults = searchOxylowIndex("video");
    expect(videoResults.results.length).toBeGreaterThan(0);
    expect(videoResults.results[0].domain).toBe("video.oxygenlow.com");
  });

  it("ensures domains can only appear once in search results", () => {
    saveIndex([
      {
        id: "p1",
        url: "https://example.com/page1",
        domain: "example.com",
        title: "Developer Guide",
        description: "Official developer guide documentation",
        headings: ["Docs"],
        keywords: ["guide"],
        bodyPreview: "Learn how to develop",
        indexedAt: new Date().toISOString(),
      },
      {
        id: "p2",
        url: "https://example.com/page2",
        domain: "example.com",
        title: "Developer Overview",
        description: "Overview page",
        headings: ["Overview"],
        keywords: ["overview"],
        bodyPreview: "Short overview",
        indexedAt: new Date().toISOString(),
      },
      {
        id: "p3",
        url: "https://another-domain.org/developer",
        domain: "another-domain.org",
        title: "Developer Portal",
        description: "Another site developer portal",
        headings: ["Portal"],
        keywords: ["developer"],
        bodyPreview: "Developer tools and portal",
        indexedAt: new Date().toISOString(),
      },
    ]);

    const { results, total } = searchOxylowIndex("developer");
    expect(total).toBe(2);
    expect(results).toHaveLength(2);
    const domains = results.map((r) => r.domain);
    expect(new Set(domains)).toEqual(new Set(["example.com", "another-domain.org"]));
    expect(results.filter((r) => r.domain === "example.com")).toHaveLength(1);
    expect(results.filter((r) => r.domain === "another-domain.org")).toHaveLength(1);
  });

  it("returns a useful snippet containing the matched terms", () => {
    saveIndex([
      {
        id: "p-snippet",
        url: "https://example.com/security",
        domain: "example.com",
        title: "Application Security Guide",
        description: "A practical guide to securing web applications.",
        headings: ["Security"],
        keywords: ["security", "web"],
        bodyPreview: "Short preview.",
        bodyText:
          "This long guide explains how to secure a web application. It covers authentication, authorization, input validation, and security headers in depth.",
        wordCount: 120,
        indexedAt: new Date().toISOString(),
      },
    ]);

    const { results } = searchOxylowIndex("input validation");
    expect(results).toHaveLength(1);
    expect(results[0].snippet).toContain("input validation");
    expect(results[0].matchedTerms).toEqual(
      expect.arrayContaining(["input", "validation"])
    );
  });

  it("handles quoted-only queries", () => {
    saveIndex([
      {
        id: "p-quoted",
        url: "https://example.com/validation",
        domain: "example.com",
        title: "Validation Guide",
        description: "Guide to validating input.",
        headings: ["Validation"],
        keywords: ["validation"],
        bodyPreview: "Input validation matters.",
        bodyText: "Good input validation prevents injection attacks.",
        indexedAt: new Date().toISOString(),
      },
    ]);

    const { results } = searchOxylowIndex('"input validation"');
    expect(results).toHaveLength(1);
    expect(results[0].domain).toBe("example.com");
  });

  it("allows multiple pages from the same domain when explicitly requested", () => {
    const indexedAt = new Date().toISOString();
    saveIndex([
      {
        id: "d1",
        url: "https://docs.example.com/widget/api",
        domain: "docs.example.com",
        title: "Widget API Reference",
        description: "Widget API reference documentation",
        headings: ["Widget API"],
        keywords: ["widget"],
        bodyPreview: "Widget API reference",
        bodyText: "The widget API reference documents every endpoint.",
        indexedAt,
      },
      {
        id: "d2",
        url: "https://docs.example.com/widget/examples",
        domain: "docs.example.com",
        title: "Widget API Examples",
        description: "Widget API examples and tutorials",
        headings: ["Widget API"],
        keywords: ["widget"],
        bodyPreview: "Widget API examples",
        bodyText: "Widget API examples show common integration patterns.",
        indexedAt,
      },
      {
        id: "d3",
        url: "https://other.example.org/widget",
        domain: "other.example.org",
        title: "Widget Guide",
        description: "A guide to widgets",
        headings: ["Widgets"],
        keywords: ["widget"],
        bodyPreview: "Widget guide",
        bodyText: "A guide to choosing and using widgets.",
        indexedAt,
      },
    ]);

    const capped = searchOxylowIndex("widget");
    expect(capped.total).toBe(2);
    expect(capped.results.filter((r) => r.domain === "docs.example.com")).toHaveLength(1);

    const expanded = searchOxylowIndex("widget", 1, 10, { perDomainLimit: 3 });
    expect(expanded.total).toBe(3);
    expect(expanded.results.filter((r) => r.domain === "docs.example.com")).toHaveLength(2);
  });

  it("suggests a correction for a misspelled query", () => {
    saveIndex([
      {
        id: "p-image",
        url: "https://images.example.com",
        domain: "images.example.com",
        title: "Image Generator",
        description: "Generate images with AI.",
        headings: ["Image Generator"],
        keywords: ["image", "generator"],
        bodyPreview: "Generate images with AI.",
        bodyText: "Create high quality images with the image generator.",
        indexedAt: new Date().toISOString(),
      },
    ]);

    const { results, suggestion } = searchOxylowIndex("imges");
    expect(results.length).toBeGreaterThan(0);
    expect(suggestion).toBe("image");
  });

  it("supports the site: operator", () => {
    const indexedAt = new Date().toISOString();
    saveIndex([
      {
        id: "s1",
        url: "https://example.com/widget",
        domain: "example.com",
        title: "Widget for Example",
        description: "A widget",
        headings: ["Widget"],
        keywords: ["widget"],
        bodyPreview: "Widget page",
        bodyText: "This widget belongs to example.com.",
        indexedAt,
      },
      {
        id: "s2",
        url: "https://other.com/widget",
        domain: "other.com",
        title: "Widget for Other",
        description: "A widget",
        headings: ["Widget"],
        keywords: ["widget"],
        bodyPreview: "Widget page",
        bodyText: "This widget belongs to other.com.",
        indexedAt,
      },
    ]);

    const { results } = searchOxylowIndex("site:example.com widget");
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((r) => r.domain === "example.com" || r.domain.endsWith(".example.com"))).toBe(
      true
    );
  });

  it("clamps page and page size at the API boundary", async () => {
    const req = new Request("http://localhost/search?q=oxygen&page=-5&pageSize=9999");
    const res = await browserRouter.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(50);
  });

  it("builds an AI overview with the Pollinations community model and up to three sources", async () => {
    _resetBrowserOverviewCacheForTesting();
    saveIndex([]);

    let pollinationsBody: any = null;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any, init?: any) => {
        const url = String(input);
        if (url.includes("html.duckduckgo.com")) {
          return new Response(
            `<a class="result__a" href="https://example.com/table-materials">Table Materials Guide</a>` +
              `<a class="result__snippet" href="https://example.com/table-materials">Tables are commonly made from wood, metal, glass, and engineered boards.</a>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        if (url.includes("en.wikipedia.org")) {
          return new Response(JSON.stringify({ query: { search: [] } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("gen.pollinations.ai")) {
          pollinationsBody = JSON.parse(init?.body || "{}");
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      "Tables are commonly made from wood, metal, glass, and engineered wood products. Wood remains the most common material for dining and household tables.",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({ error: "unexpected" }), {
          status: 500,
        });
      });

    try {
      const res = await browserRouter.fetch(
        new Request(
          "http://localhost/overview?q=what%20materials%20are%20tables%20made%20of%3F"
        )
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.overview).toContain("wood");
      expect(body.sources).toHaveLength(1);
      expect(body.sources[0].domain).toBe("example.com");
      expect(body.sources.length).toBeLessThanOrEqual(3);
      expect(pollinationsBody?.model).toBe(
        "community/YoannDev90/vercel-nemotron-3.5-lightning:free"
      );
      expect(pollinationsBody?.messages?.[1]?.content).toContain(
        "general knowledge question"
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("falls back to Pollinations classic when the Pollinations free model fails", async () => {
    _resetBrowserOverviewCacheForTesting();
    saveIndex([]);

    let classicCalled = false;
    let classicBody: any = null;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any, init?: any) => {
        const url = String(input);
        if (url.includes("html.duckduckgo.com")) {
          return new Response(
            `<a class="result__a" href="https://example.org/table-guide">Table Guide</a>` +
              `<a class="result__snippet">A short guide to table materials.</a>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        if (url.includes("en.wikipedia.org")) {
          return new Response(JSON.stringify({ query: { search: [] } }), {
            status: 200,
          });
        }
        if (url.includes("gen.pollinations.ai")) {
          return new Response(
            JSON.stringify({ error: { message: "busy" } }),
            { status: 429 }
          );
        }
        if (url.includes("text.pollinations.ai")) {
          classicCalled = true;
          classicBody = JSON.parse(init?.body || "{}");
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: "Classic overview: tables are often wooden.",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("stablehorde.net")) {
          throw new Error("Horde fallback must not be called");
        }
        return new Response(JSON.stringify({ error: "unexpected" }), {
          status: 500,
        });
      });

    try {
      const res = await browserRouter.fetch(
        new Request("http://localhost/overview?q=fallback-free-test")
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.overview).toContain("Classic overview");
      expect(classicCalled).toBe(true);
      expect(classicBody?.model).toBe("openai-fast");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("returns sources without an error when every AI provider fails", async () => {
    _resetBrowserOverviewCacheForTesting();
    saveIndex([]);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any) => {
        const url = String(input);
        if (url.includes("html.duckduckgo.com")) {
          return new Response(
            `<a class="result__a" href="https://example.net/resource">Example Resource</a>` +
              `<a class="result__snippet">Useful resource snippet.</a>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        if (url.includes("en.wikipedia.org")) {
          return new Response(JSON.stringify({ query: { search: [] } }), {
            status: 200,
          });
        }
        if (
          url.includes("gen.pollinations.ai") ||
          url.includes("text.pollinations.ai") ||
          url.includes("stablehorde.net")
        ) {
          return new Response(JSON.stringify({ error: "down" }), {
            status: 503,
          });
        }
        return new Response(JSON.stringify({ error: "unexpected" }), {
          status: 500,
        });
      });

    try {
      const res = await browserRouter.fetch(
        new Request("http://localhost/overview?q=both-providers-down-test")
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.overview).toBeNull();
      expect(body.sources).toHaveLength(1);
      expect(body.sources[0].url).toBe("https://example.net/resource");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("falls back to the Pollinations classic model when the free model fails", async () => {
    _resetBrowserOverviewCacheForTesting();
    saveIndex([]);

    let classicBody: any = null;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any, init?: any) => {
        const url = String(input);
        if (url.includes("html.duckduckgo.com")) {
          return new Response(
            `<a class="result__a" href="https://example.com/tables">Table Guide</a>` +
              `<a class="result__snippet">A guide to table materials.</a>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        if (url.includes("en.wikipedia.org")) {
          return new Response(JSON.stringify({ query: { search: [] } }), {
            status: 200,
          });
        }
        if (url.includes("gen.pollinations.ai")) {
          return new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
          });
        }
        if (url.includes("stablehorde.net")) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: { content: "" },
                  finish_reason: "length",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("text.pollinations.ai")) {
          classicBody = JSON.parse(init?.body || "{}");
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      "Tables are usually made of **wood**, *metal*, or glass [1].",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({ error: "unexpected" }), {
          status: 500,
        });
      });

    try {
      const res = await browserRouter.fetch(
        new Request("http://localhost/overview?q=classic-fallback-test")
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.overview).toBe(
        "Tables are usually made of wood, metal, or glass."
      );
      expect(classicBody?.model).toBe("openai-fast");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("drops DuckDuckGo ad redirects from overview sources", async () => {
    _resetBrowserOverviewCacheForTesting();
    saveIndex([]);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any) => {
        const url = String(input);
        if (url.includes("html.duckduckgo.com")) {
          return new Response(
            `<a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=ads.example">Sponsored Tables</a>` +
              `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Ftables">Table Guide</a>` +
              `<a class="result__snippet" href="https://example.com/tables">A guide to choosing table materials.</a>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        if (url.includes("en.wikipedia.org")) {
          return new Response(JSON.stringify({ query: { search: [] } }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ error: "down" }), { status: 503 });
      });

    try {
      const res = await browserRouter.fetch(
        new Request("http://localhost/overview?q=table%20materials%20ad%20filter")
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.overview).toBeNull();
      expect(body.sources).toHaveLength(1);
      expect(body.sources[0].url).toBe("https://example.com/tables");
      expect(
        body.sources.some((source: any) => source.domain.includes("duckduckgo"))
      ).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

import { describe, it, expect, vi } from "vitest";
import {
  searchWeb,
  getQueryHeadTerm,
  textMatchesQueryTerm,
} from "./webSearch";

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const CLEANED_HITS = [
  {
    title: "Table (furniture)",
    snippet: "A table is a piece of furniture with a raised flat top.",
  },
  {
    title: "Folding table",
    snippet:
      "Many folding tables are made of lightweight materials to increase portability.",
  },
  { title: "List of furniture types", snippet: "Types of furniture." },
];

const RAW_HITS = [
  { title: "Material Girl", snippet: "Material Girl is a song by Madonna." },
  {
    title: "Table saw",
    snippet:
      "A table saw is a woodworking tool. The drive mechanism sits below a table that supports the material, usually wood.",
  },
  {
    title: "Separate Tables (film)",
    snippet: "Separate Tables is a 1958 American drama film.",
  },
  { title: "Furniture", snippet: "Furniture supports human activities." },
];

const WIKI_EXTRACTS: Record<string, string> = {
  "Material Girl": "Material Girl is a song by Madonna.",
  "Table saw":
    "A table saw is a woodworking tool. The blade supports the material, usually wood.",
  "Separate Tables (film)": "Separate Tables is a 1958 American drama film.",
  "Folding table":
    "Many folding tables are made of lightweight materials to increase portability.",
  "Table (furniture)":
    "A table is a piece of furniture with a raised flat top and legs.",
  "List of furniture types": "Types of furniture.",
  Furniture: "Furniture supports human activities.",
};

describe("webSearch source relevance", () => {
  it("treats trailing filler words as stopwords when finding the head noun", () => {
    expect(
      getQueryHeadTerm("what material are tables generally made out of")
    ).toBe("table");
    expect(getQueryHeadTerm("table tennis rules")).toBe("tennis");
  });

  it("matches a query term against page text", () => {
    expect(textMatchesQueryTerm("Made of wood and steel", "wood")).toBe(true);
    expect(textMatchesQueryTerm("Made of wood and steel", "table")).toBe(false);
  });

  it("drops Wikipedia pages that are not about the query topic", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any) => {
        const url = String(input);
        if (url.includes("list=search")) {
          const search = new URL(url).searchParams.get("srsearch") || "";
          return jsonResponse({
            query: { search: search.includes("furniture") ? CLEANED_HITS : RAW_HITS },
          });
        }
        if (url.includes("prop=extracts")) {
          const pages: Record<string, unknown> = {};
          Object.entries(WIKI_EXTRACTS).forEach(([title, extract], index) => {
            pages[String(index)] = { title, extract };
          });
          return jsonResponse({ query: { pages } });
        }
        return new Response(null, { status: 500 });
      });

    try {
      const results = await searchWeb(
        "what material are tables generally made out of",
        6
      );
      const titles = results.map((source) => source.title);

      expect(titles[0]).toBe("Wikipedia: Table (furniture)");
      expect(titles).toContain("Wikipedia: Folding table");
      expect(titles).not.toContain("Wikipedia: Separate Tables (film)");
      expect(titles).not.toContain("Wikipedia: Material Girl");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

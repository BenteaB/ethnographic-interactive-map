import * as cheerio from "cheerio";
import type { MediaAsset, SourceCitation } from "../../src/types/region.ts";
import { normalizeRegionName } from "../../src/lib/normalize.ts";
import { fetchCached } from "./fetch.ts";

export type EtnomonMonument = {
  name: string;
  localName: string;
  museum: string;
  provenance: string;
  zone: string;
  ethnicity: string;
  dating: string;
  imageSrc?: string;
};

export type EtnomonResult = {
  monuments: EtnomonMonument[];
  images: MediaAsset[];
  citation: SourceCitation;
};

const ETNOMON_ORIGIN = "https://etnomon.cimec.ro";

function isMonumentPhoto(src: string | undefined): boolean {
  if (!src) return false;
  return !src.includes("placeholder_timbru") && !src.includes("/images/logo.gif");
}

function resolveImageSrc(rawSrc: string | undefined): string | undefined {
  if (!rawSrc) return undefined;
  if (rawSrc.startsWith("http")) return rawSrc;
  return `${ETNOMON_ORIGIN}${rawSrc.startsWith("/") ? rawSrc : `/${rawSrc}`}`;
}

type ColumnMap = {
  num: number;
  name: number;
  localName: number;
  museum: number;
  provenance: number;
  zone: number;
  ethnicity: number;
  dating: number;
};

const FALLBACK_COLUMN_MAP: ColumnMap = {
  num: 0,
  name: 2,
  localName: 3,
  museum: 4,
  provenance: 5,
  zone: 6,
  ethnicity: 7,
  dating: 8
};

const HEADER_KEYWORDS: Record<keyof ColumnMap, string[]> = {
  num: ["număr", "numar", "nr.", "id"],
  name: ["name", "denumire", "monument"],
  localName: ["local", "localitate"],
  museum: ["muzeu", "museum"],
  provenance: ["proveniență", "provenance"],
  zone: ["zona", "zone"],
  ethnicity: ["etnie", "ethnicitate"],
  dating: ["data", "dată", "epoch"]
};

function inferColumnIndices($: ReturnType<typeof cheerio.load>): ColumnMap | null {
  const headerCells = $("table.table thead tr").first().find("th, td");
  if (headerCells.length === 0) return null;

  const headerTexts = Array.from(headerCells).map((h) =>
    $(h).text().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
  );

  const findIndex = (keywords: string[]): number => {
    for (let i = 0; i < headerTexts.length; i++) {
      if (keywords.some((kw) => headerTexts[i].includes(kw))) return i;
    }
    return -1;
  };

  const candidate: Partial<ColumnMap> = {};
  const entries = Object.entries(HEADER_KEYWORDS) as [keyof ColumnMap, string[]][];
  for (const [field, keywords] of entries) {
    candidate[field] = findIndex(keywords);
  }

  const isValid = entries.every(([field]) => candidate[field] !== undefined && candidate[field]! >= 0);
  return isValid ? (candidate as ColumnMap) : null;
}

function parseMonumentTable(html: string): EtnomonMonument[] {
  const $ = cheerio.load(html);
  const monuments: EtnomonMonument[] = [];

  const inferred = inferColumnIndices($);
  if (!inferred) {
    console.warn("ETNOMON: table headers not recognized; falling back to positional column mapping.");
  }
  const columnMap = inferred ?? FALLBACK_COLUMN_MAP;

  $("table.table tr").each((_index, row) => {
    const $row = $(row);
    const cells = $row.find("td");
    if (cells.length < 8) return;

    const numText = $(cells[columnMap.num]).text().replace(/\s/g, "");
    if (!numText || Number.isNaN(Number(numText))) return;

    const cellText = (idx: number) => $(cells[idx]).text().replace(/\s+/g, " ").trim();

    monuments.push({
      name: cellText(columnMap.name),
      localName: cellText(columnMap.localName),
      museum: cellText(columnMap.museum),
      provenance: cellText(columnMap.provenance),
      zone: cellText(columnMap.zone),
      ethnicity: cellText(columnMap.ethnicity),
      dating: cellText(columnMap.dating),
      imageSrc: resolveImageSrc($row.find("td.img img").attr("src"))
    });
  });

  return monuments;
}

function zoneMatches(monumentZone: string, zoneQueries: string[]): boolean {
  const normalizedMonumentZone = normalizeRegionName(monumentZone);
  return zoneQueries.some((query) => {
    const normalizedQuery = normalizeRegionName(query);
    return (
      normalizedMonumentZone.includes(normalizedQuery) ||
      normalizedQuery.includes(normalizedMonumentZone)
    );
  });
}

function monumentCaption(monument: EtnomonMonument): string {
  return [monument.museum, monument.provenance, monument.dating].filter(Boolean).join(" · ");
}

function buildImages(
  monuments: EtnomonMonument[],
  subzoneId: string,
  citation: SourceCitation
): MediaAsset[] {
  return monuments
    .filter((monument) => isMonumentPhoto(monument.imageSrc))
    .slice(0, 6)
    .map((monument, index) => ({
      id: `${subzoneId}-etnomon-img-${index + 1}`,
      src: monument.imageSrc!,
      alt: monument.localName || monument.name,
      credit: monumentCaption(monument) ? `ETNOMON · ${monumentCaption(monument)}` : "ETNOMON",
      sources: [citation]
    }));
}

export async function fetchEtnomonZone(
  zoneQuery: string,
  subzoneId: string,
  allZoneQueries: string[] = [zoneQuery]
): Promise<EtnomonResult | null> {
  const url = `${ETNOMON_ORIGIN}/index.asp?zona=${encodeURIComponent(zoneQuery)}`;

  try {
    const { html, retrievedAt } = await fetchCached(url);
    const allMonuments = parseMonumentTable(html);
    const monuments = allMonuments.filter((monument) => zoneMatches(monument.zone, allZoneQueries));
    if (monuments.length === 0) return null;

    const citation: SourceCitation = {
      url,
      title: `ETNOMON – ${zoneQuery}`,
      retrievedAt,
      license: "Institutul Național al Patrimoniului",
      excerpt: `${monuments.length} monumente etnografice`
    };

    const images = buildImages(monuments, subzoneId, citation);

    return { monuments, images, citation };
  } catch {
    return null;
  }
}

export async function fetchEtnomonForSubzone(
  zoneQueries: string[],
  subzoneId: string
): Promise<EtnomonResult | null> {
  for (const query of zoneQueries) {
    const result = await fetchEtnomonZone(query, subzoneId, zoneQueries);
    if (result && result.monuments.length > 0) {
      return result;
    }
  }
  return null;
}

export async function fetchAllEtnomonPages(
  zoneQuery: string,
  subzoneId: string,
  zoneQueries: string[] = [zoneQuery],
  maxPages = 5
): Promise<EtnomonResult | null> {
  const allMonuments: EtnomonMonument[] = [];
  let citation: SourceCitation | null = null;

  for (let page = 1; page <= maxPages; page += 1) {
    const pageParam = page === 1 ? "" : `&page=${page}`;
    const url = `${ETNOMON_ORIGIN}/index.asp?zona=${encodeURIComponent(zoneQuery)}${pageParam}`;
    try {
      const { html, retrievedAt } = await fetchCached(url);
      const pageMonuments = parseMonumentTable(html).filter((monument) =>
        zoneMatches(monument.zone, zoneQueries)
      );
      if (pageMonuments.length === 0) break;
      allMonuments.push(...pageMonuments);
      citation = {
        url,
        title: `ETNOMON – ${zoneQuery}`,
        retrievedAt,
        license: "Institutul Național al Patrimoniului",
        excerpt: `${pageMonuments.length} monumente (pagina ${page})`
      };
    } catch {
      break;
    }
  }

  if (allMonuments.length === 0 || !citation) return null;

  const images = buildImages(allMonuments, subzoneId, citation);

  return { monuments: allMonuments, images, citation };
}

import { z } from "zod";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { regionIds } from "@/types/region";
import type { RegionId as EthnographicRegionId } from "@/types/region";
import countyToRegionData from "../../data/seeds/county-to-region.json";

export type RegionId = EthnographicRegionId | "unmapped";

export type RegionFeatureProperties = {
  regionId: RegionId;
  name: string;
  county: string;
  subzone: string;
  historicalRegion: string;
};

type CountyFeatureProperties = {
  shapeName: string;
  shapeISO: string;
  shapeID: string;
  shapeGroup: string;
  shapeType: string;
};

export type CountyFeatureCollection = FeatureCollection<
  Polygon | MultiPolygon,
  CountyFeatureProperties
>;

export type RegionFeatureCollection = FeatureCollection<
  Polygon | MultiPolygon,
  RegionFeatureProperties
>;

export type CountyMeta = {
  regionId: EthnographicRegionId;
  name: string;
  subzone: string;
  historicalRegion: string;
};

const countyMetaSchema = z.object({
  regionId: z.enum(regionIds),
  name: z.string().min(1),
  subzone: z.string().min(1),
  historicalRegion: z.string().min(1)
});

export const countyToRegion: Record<string, CountyMeta> = z
  .record(z.string(), countyMetaSchema)
  .parse(countyToRegionData);

function normalizeCountyName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function toEthnographicGeo(countyGeo: CountyFeatureCollection): RegionFeatureCollection {
  return {
    type: "FeatureCollection",
    features: countyGeo.features.map((feature) => {
      const normalizedCountyName = normalizeCountyName(feature.properties.shapeName);
      const region = countyToRegion[normalizedCountyName];

      if (!region) {
        console.warn(
          `County "${feature.properties.shapeName}" (normalized: "${normalizedCountyName}") is not mapped to an ethnographic region.`
        );
        return {
          ...feature,
          properties: {
            regionId: "unmapped",
            name: "Unknown Region",
            county: feature.properties.shapeName,
            subzone: "N/A",
            historicalRegion: "N/A"
          }
        };
      }

      return {
        ...feature,
        properties: {
          regionId: region.regionId,
          name: region.name,
          county: feature.properties.shapeName,
          subzone: region.subzone,
          historicalRegion: region.historicalRegion
        }
      };
    })
  };
}

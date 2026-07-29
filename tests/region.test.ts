import { describe, expect, it } from "vitest";
import { classifyRegion, MINDANAO_BBOX } from "../src/region.js";

describe("classifyRegion", () => {
  it("classifies by bbox first when coords are inside Mindanao", () => {
    expect(classifyRegion({ latitude: 7.0, longitude: 124.0, place: "anywhere" })).toBe("mindanao");
  });
  it("classifies by keyword when coords don't match", () => {
    expect(classifyRegion({ latitude: 0, longitude: 0, place: "Davao offshore" })).toBe("mindanao");
  });
  it("classifies as Philippines for Luzon coords", () => {
    expect(classifyRegion({ latitude: 14.6, longitude: 121.0, place: "Manila" })).toBe("philippines");
  });
  it("classifies as Asia for Japan", () => {
    expect(classifyRegion({ latitude: 35.7, longitude: 139.7, place: "Tokyo" })).toBe("asia");
  });
  it("falls back to global for unknown regions", () => {
    expect(classifyRegion({ latitude: -33, longitude: 151, place: "Sydney" })).toBe("global");
  });
  it("handles missing coords gracefully", () => {
    expect(classifyRegion({ latitude: null, longitude: null, place: "Mindanao" })).toBe("mindanao");
    expect(classifyRegion({ latitude: null, longitude: null, place: "Tonga" })).toBe("asia"); // matches Asia keywords
    expect(classifyRegion({ latitude: null, longitude: null, place: "Atlantis" })).toBe("global");
  });
  it("respects MINDANAO_BBOX bounds inclusively", () => {
    expect(classifyRegion({ latitude: MINDANAO_BBOX.minLatitude, longitude: MINDANAO_BBOX.minLongitude })).toBe("mindanao");
    expect(classifyRegion({ latitude: MINDANAO_BBOX.maxLatitude, longitude: MINDANAO_BBOX.maxLongitude })).toBe("mindanao");
  });
});

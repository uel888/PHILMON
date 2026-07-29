import { describe, expect, it } from "vitest";
import {
  DEFAULT_MINDANAO_BBOX,
  containsKeyword,
  isInsideBoundingBox,
  isMindanaoPriority,
} from "../src/mindanaoDetector.js";

describe("mindanaoDetector", () => {
  describe("isInsideBoundingBox", () => {
    it("accepts a point clearly inside the bbox", () => {
      expect(isInsideBoundingBox(7.5, 124.0)).toBe(true);
    });

    it("rejects a point south of the bbox", () => {
      expect(isInsideBoundingBox(4.9, 124.0)).toBe(false);
    });

    it("rejects a point north of the bbox", () => {
      expect(isInsideBoundingBox(10.1, 124.0)).toBe(false);
    });

    it("rejects a point west of the bbox", () => {
      expect(isInsideBoundingBox(7.5, 121.4)).toBe(false);
    });

    it("rejects a point east of the bbox", () => {
      expect(isInsideBoundingBox(7.5, 126.9)).toBe(false);
    });

    it("accepts boundary coordinates inclusively", () => {
      expect(isInsideBoundingBox(DEFAULT_MINDANAO_BBOX.minLatitude, DEFAULT_MINDANAO_BBOX.minLongitude)).toBe(true);
      expect(isInsideBoundingBox(DEFAULT_MINDANAO_BBOX.maxLatitude, DEFAULT_MINDANAO_BBOX.maxLongitude)).toBe(true);
    });
  });

  describe("containsKeyword", () => {
    it("detects Mindanao case-insensitively", () => {
      expect(containsKeyword(["100km E of mindanao"])).toBe(true);
    });

    it("detects Davao", () => {
      expect(containsKeyword(["S of Davao"])).toBe(true);
    });

    it("detects Zamboanga, Surigao, Cotabato", () => {
      expect(containsKeyword(["Zamboanga"])).toBe(true);
      expect(containsKeyword(["surigao del norte"])).toBe(true);
      expect(containsKeyword(["North Cotabato"])).toBe(true);
    });

    it("returns false when no keyword matches", () => {
      expect(containsKeyword(["Fiji region"])).toBe(false);
    });

    it("ignores null and empty strings", () => {
      expect(containsKeyword([null, undefined, ""])).toBe(false);
    });
  });

  describe("isMindanaoPriority", () => {
    it("flags an in-bbox event even if the place string is foreign", () => {
      expect(
        isMindanaoPriority({
          latitude: 7.0,
          longitude: 124.0,
          place: "somewhere",
          title: null,
        }),
      ).toBe(true);
    });

    it("flags an out-of-bbox event when the place contains a keyword", () => {
      expect(
        isMindanaoPriority({
          latitude: -2.0,
          longitude: 150.0,
          place: "Celebes Sea near Mindanao",
          title: null,
        }),
      ).toBe(true);
    });

    it("returns false for an event that is neither in-bbox nor keyword-matching", () => {
      expect(
        isMindanaoPriority({
          latitude: -18.0,
          longitude: 177.5,
          place: "Fiji region",
          title: "M 7.1 - Fiji",
        }),
      ).toBe(false);
    });
  });
});

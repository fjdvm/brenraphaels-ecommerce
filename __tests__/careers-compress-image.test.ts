import { describe, expect, it } from "vitest";

import { COMPRESS_ABOVE_BYTES, compressedName, scaleFor, shouldCompress } from "@/lib/careers/compress-image";

describe("image compression rules", () => {
  it("compresses only JPG and PNG files over 1 MB", () => {
    expect(shouldCompress({ type: "image/jpeg", size: COMPRESS_ABOVE_BYTES + 1 })).toBe(true);
    expect(shouldCompress({ type: "image/png", size: 5_000_000 })).toBe(true);
    expect(shouldCompress({ type: "image/jpeg", size: 500_000 })).toBe(false);
    expect(shouldCompress({ type: "application/pdf", size: 9_000_000 })).toBe(false);
  });

  it("renames the result to a JPG and fits the longest side to 2000 px without enlarging", () => {
    expect(compressedName("scan.final.png")).toBe("scan.final.jpg");
    expect(scaleFor(4000, 3000)).toBe(0.5);
    expect(scaleFor(800, 600)).toBe(1);
  });
});

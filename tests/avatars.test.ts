import { describe, expect, it } from "vitest";
import { CLIENT_AVATAR_ASSET_PATH, CLIENT_AVATAR_KEYS, avatarSrc } from "@/components/avatar-paths";
import { AVATAR_ASSET_PATH, AVATAR_KEYS } from "@/db/catalog";

describe("catalog and client avatar paths", () => {
  it("defines the 8 canonical avatars", () => {
    expect(AVATAR_KEYS).toEqual([
      "beanie",
      "lily",
      "glasses",
      "scarf",
      "headphones",
      "beret",
      "sprout",
      "nightcap",
    ]);
    expect(AVATAR_ASSET_PATH.beanie).toBe("/assets/avatars/ruined.png");
    expect(AVATAR_ASSET_PATH.lily).toBe("/assets/avatars/lily-blooming.png");
    for (const key of AVATAR_KEYS) {
      if (key !== "beanie" && key !== "lily") {
        expect(AVATAR_ASSET_PATH[key]).toBe(`/assets/avatars/${key}.png`);
      }
    }
  });

  it("mirrors the catalog exactly", () => {
    expect(CLIENT_AVATAR_ASSET_PATH).toEqual(AVATAR_ASSET_PATH);
    expect([...CLIENT_AVATAR_KEYS].sort()).toEqual([...AVATAR_KEYS].sort());
  });

  it("resolves every avatar key", () => {
    for (const key of AVATAR_KEYS) expect(avatarSrc(key)).toBe(AVATAR_ASSET_PATH[key]);
  });
});

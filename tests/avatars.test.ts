import { describe, expect, it } from "vitest";
import { CLIENT_AVATAR_ASSET_PATH, CLIENT_AVATAR_KEYS, avatarSrc } from "@/components/avatar-paths";
import { AVATAR_ASSET_PATH, AVATAR_KEYS } from "@/db/catalog";

describe("client avatar paths", () => {
  it("mirrors the catalog exactly", () => {
    expect(CLIENT_AVATAR_ASSET_PATH).toEqual(AVATAR_ASSET_PATH);
    expect([...CLIENT_AVATAR_KEYS].sort()).toEqual([...AVATAR_KEYS].sort());
  });

  it("resolves every avatar key", () => {
    for (const key of AVATAR_KEYS) expect(avatarSrc(key)).toBe(AVATAR_ASSET_PATH[key]);
  });
});

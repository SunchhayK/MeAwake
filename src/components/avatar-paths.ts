import type { AvatarKey } from "@/lib/api-types";

/**
 * Client-safe mirror of `AVATAR_ASSET_PATH` from `@/db/catalog`. Importing the
 * catalog in a client component pulls drizzle and the whole schema into the
 * browser bundle. `tests/avatars.test.ts` keeps the two in sync.
 */
export const CLIENT_AVATAR_ASSET_PATH = {
  beanie: "/assets/avatars/ruined.png",
  lily: "/assets/avatars/lily-blooming.png",
} as const satisfies Record<AvatarKey, string>;

export const CLIENT_AVATAR_KEYS = Object.keys(CLIENT_AVATAR_ASSET_PATH) as AvatarKey[];

export function avatarSrc(key: AvatarKey): string {
  return CLIENT_AVATAR_ASSET_PATH[key] ?? CLIENT_AVATAR_ASSET_PATH.beanie;
}

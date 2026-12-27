import type { AvatarKey } from "@/lib/api-types";

/**
 * Client-safe mirror of `AVATAR_ASSET_PATH` from `@/db/catalog`. Importing the
 * catalog in a client component pulls drizzle and the whole schema into the
 * browser bundle. `tests/avatars.test.ts` keeps the two in sync.
 */
export const CLIENT_AVATAR_ASSET_PATH = {
  beanie: "/assets/avatars/ruined.png",
  lily: "/assets/avatars/lily-blooming.png",
  glasses: "/assets/avatars/glasses.png",
  scarf: "/assets/avatars/scarf.png",
  headphones: "/assets/avatars/headphones.png",
  beret: "/assets/avatars/beret.png",
  sprout: "/assets/avatars/sprout.png",
  nightcap: "/assets/avatars/nightcap.png",
} as const satisfies Record<string, string>;

export type ClientAvatarKey = keyof typeof CLIENT_AVATAR_ASSET_PATH;

// Compile-time check that every server AvatarKey has a client entry.
type _EnsureAllAvatarKeys = AvatarKey extends ClientAvatarKey ? true : never;
const _allAvatarKeysCovered: _EnsureAllAvatarKeys = true;
void _allAvatarKeysCovered;

export const CLIENT_AVATAR_KEYS = Object.keys(CLIENT_AVATAR_ASSET_PATH) as ClientAvatarKey[];

export function avatarSrc(key: AvatarKey | ClientAvatarKey): string {
  return (
    CLIENT_AVATAR_ASSET_PATH[key as ClientAvatarKey] ??
    CLIENT_AVATAR_ASSET_PATH.beanie
  );
}

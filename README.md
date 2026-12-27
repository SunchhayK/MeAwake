# MeAwake

A private web app for two partners in a long-distance relationship to raise a shared pixel duck together across timezones. Built for a six-month internship apart, it pairs a live reunion countdown with daily check-ins, shared photos, and a three-story isometric cottage you decorate together.

<p align="center">
  <img src="public/assets/house-cottage.png" alt="MeAwake 3-story isometric pixel cottage" width="320" />
</p>

## Inside the house

MeAwake is mobile-first and installable as a PWA. There is no top header bar and no bottom navigation bar. Every status readout and control lives directly inside the three-story connected cottage:

- **1F Living.** Twin window clocks show both partners' local times, awake status, and live day or night window tinting. The hanging wall calendar tracks the reunion countdown, streak, and daily quests. Below the windows sit the windowsill prompt envelope, a split food bowl with twin care pips, the duck's bed, and a four-slot souvenir shelf.
- **2F Loft.** Tapping objects in the attic opens slide-up sheets for Memories, Shop, and Journey. Memories collects shared photos and notes. Shop sells hats, furniture, and souvenirs for Stars. Journey tracks the reunion timeline, milestones, partner settings, sound toggle, and invite link.
- **3F Garden.** A glass conservatory with a duck pond where the duck climbs up to swim.

The duck walks across floors, climbs the wooden staircases between levels, and syncs its room across both partners' devices. A small level and EXP plate moves underneath it and opens Pet Status when tapped.

## How it works

1. **Hatch together.** Your house starts with an egg. Once both partners warm it, it hatches into a Lv. 1 duckling and grows through young at Lv. 5, teen at Lv. 15, adult at Lv. 30, and radiant flair at Lv. 45.
2. **Feed the shared bowl.** Log a quick check-in note, upload a photo, answer the daily prompt, or record a shared moment to fill your half of the bowl and earn EXP and Stars.
3. **Keep a timezone-safe streak.** Each partner's day rolls over at 4:00 AM local time. When both partners feed the duck in the same cycle, the bowl fills and the streak goes up. Every 14 streak days awards a Cozy Blanket freeze token, up to 2 stored, to cover missed days.
4. **Decorate 16 slots across 3 floors.** Spend Stars on hats, souvenirs, and furniture. Enter Decorate Mode from Shop, Pet Status, or by long-pressing any floor to place items across living, loft, garden, pond, wall, rug, and shelf slots.

## Tech stack

- Next.js 16 with App Router and Turbopack, React 19, TypeScript, and Tailwind CSS 4
- PostgreSQL with Drizzle ORM
- Passcode login with signed session cookies and private `/join/<token>` partner invites
- Vitest for unit and PostgreSQL integration tests

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create `.env.local` from `.env.example` and fill in `DATABASE_URL` and a `SESSION_SECRET` of at least 32 characters:

   ```bash
   cp .env.example .env.local
   node -e 'console.log(require("crypto").randomBytes(48).toString("base64url"))'
   ```

   Leave `TRUST_PROXY=0` when running directly or in local dev so untrusted clients cannot spoof `X-Forwarded-For` or `X-Real-IP` to bypass IP rate limits. Set `TRUST_PROXY=1` only when your reverse proxy is configured to overwrite (not append to) `X-Forwarded-For` or `X-Real-IP` (for example, Nginx `proxy_set_header X-Forwarded-For $remote_addr` or Caddy).

3. Prepare PostgreSQL and push the schema. If you use a local `pg_db` Docker container, `db:setup` creates the `meawake` role and database for you:

   ```bash
   npm run db:setup
   npm run db:push
   ```

4. Start the development server:

   ```bash
   npm run dev
   ```

5. Open `http://localhost:3000/onboarding` in your browser to create your house, pick names, cities, avatars, and trip dates, then send the generated `/join/<token>` link to your partner.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Next.js dev server |
| `npm run build` | Build the production bundle |
| `npm run start` | Run the production server |
| `npm run typecheck` | Run TypeScript type checking |
| `npm test` | Run Vitest unit and integration tests |
| `npm run db:setup` | Create the local `meawake` role and database in `pg_db` |
| `npm run db:push` | Push the Drizzle schema to `DATABASE_URL` |
| `npm run db:seed` | Refresh the static item and milestone catalog |
| `npm run db:reset` | Truncate all app tables so `/onboarding` runs fresh |

## Project layout

- `src/app` holds Next.js routes, PWA manifest, and API handlers under `src/app/api`.
- `src/components` holds the interactive isometric cottage stage, duck movement AI, slide-up sheets, onboarding wizard, and pixel UI components.
- `src/db` holds the Drizzle schema, static shop and milestone catalog, and seed script.
- `src/lib/game` holds pure game logic for progression, streaks, timezones, countdowns, quests, and prompts.
- `public/assets` holds the cottage artwork, depth overlay layers, duck sprites, furniture, props, and avatars.
- `tests` holds the Vitest suite.

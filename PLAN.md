# MeAwake Product Plan

A mobile-first, isometric 2.5D cozy pixel home web app where two partners raise a growing duck together during a 6-month internship in Montreal.

## 1. Core Idea

Long-distance apps fail when they feel like daily homework or punish busy schedules. MeAwake turns tiny, async moments across timezones into food and care for a shared pixel pet.

- **Low-friction baseline**: Feeding takes 10 seconds on a busy day.
- **Async by design**: One partner leaves a treat, note, or photo when waking up or going to bed. The other sees the pet enjoying it hours later.
- **Story-driven countdown**: The 6-month return timer shapes the pet's room, dialogue, and milestones instead of sitting as a plain clock.

## 2. Daily Loop

1. Open the app on your phone (saved to your home screen as a PWA).
2. Check the room: see your pet's mood, both local times, who is awake or asleep, today's split food bowl, and anything your partner left behind.
3. Do one feeding activity. Your half of the bowl fills immediately, the pet eats, and your partner gets a ping.
4. Once both partners feed the pet in the same cycle, the full meal triggers and the shared streak increases by 1.

### Feeding Activities

| Activity           | Time    | What You Do                                                             | Pet Reward                                            |
| ------------------ | ------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| **Quick Check-in** | ~10 sec | Tap "I'm awake" or "Goodnight", pick a pixel mood, optional 1-line note | Daily kibble (`+20 EXP`, fills your half of the bowl) |
| **Photo Drop**     | ~30 sec | Upload 1 snapshot with a short caption                                  | Warm treat (`+30 EXP` + saved to Memory Timeline)     |
| **Daily Prompt**   | ~1 min  | Answer one rotating question; partner's answer unlocks after both reply | Sweet berry (`+25 EXP` + saved to Memory Timeline)    |
| **Shared Moment**  | ~15 sec | Log a call, movie night, or game session                                | Feast (`+50 EXP` + bonus stars)                       |

Any single activity counts toward your daily feed. Every feed awards **EXP** (filling the visible EXP bar to level up and evolve) and **Stars** (spent in the shop). EXP awards have gentle daily caps per activity type (for example, up to 2 check-ins and 2 photo drops per day) so leveling stays steady rather than spammy, while you can still post unlimited notes and photos for memories.

### Daily & Weekly Quests

A quick **Quests** button on the Room screen shows 2 to 3 bite-sized goals that grant bonus EXP and Stars:

- **Core Daily Quest (always active)**: _Full Bowl_: both partners feed the pet today (`+40 EXP`, `+10 Stars`).
- **Rotating Daily Quests (1 to 2 per day)**: Examples include _Leave a note (5+ words)_ (`+20 EXP`), _Drop a photo of your day_ (`+30 EXP`), _Both answer today's prompt_ (`+35 EXP`), or _Pet your companion 5 times_ (`+10 EXP`).
- **Weekly Co-op Quest**: Log at least one shared call, movie night, or game session together (`+100 EXP`, `+30 Stars`).

## 3. Continuous Pet Growth (EXP Bar, Levels & Evolutions)

Your pet shows a live pixel **EXP bar** right in the Room (`Lv. 12 • 140 / 200 EXP`) with floating `+EXP` popups whenever either partner completes an activity or quest.

- **Frequent level-ups**: Every level requires a smoothly scaling amount of EXP (`80 + (level - 1) * 15`), so normal couple activity triggers a level-up every 2 to 4 days, rewarding a celebration animation and bonus Stars.
- **Evolution milestones**: Reaching key levels evolves your pet into its next life stage, paced so realistic consistency (around 60% to 75% of days) hits Adult well before Day 0, while higher levels keep rewarding flair through the end of the 6 months.

| Stage                  | Unlock Level | Typical Pace    | Visuals & Behavior                                                                                                                                |
| ---------------------- | ------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Egg**             | Lv. 0        | Day 1           | Warm speckled cream-and-butter egg in a woven nest. Both partners tap to warm and name it; once both confirm, it hatches into Lv. 1.              |
| **2. Duckling (Baby)** | Lv. 1        | Weeks 1 to 3    | Tiny fluffy butter-yellow duckling with oversized orange feet, wobbly waddle, small bites from the bowl, frequent naps on the rug.                |
| **3. Young Duckling**  | Lv. 5        | Months 1 to 2   | Slightly taller cream-and-yellow feathers, hops around the isometric room, peeks out the windows, unlocks tiny starter accessories (sprout, bow). |
| **4. Teen Duck**       | Lv. 15       | Months 2 to 4   | Plump expressive duck with little wing flaps, inspects furniture and Montreal souvenirs, wears full hats and scarves.                             |
| **5. Adult Duck**      | Lv. 30       | Months 4 to 6   | Round cozy call-duck form, confident waddle, packs a tiny suitcase in the final two weeks, celebrates Day 0 reunion with confetti.                |
| **Radiant Flair**      | Lv. 45+      | Late Trip Bonus | Keeps leveling past Adult with a tiny golden crown and floating pixel star sparkles so the EXP bar stays rewarding all 6 months.                  |

- **Shared evolution moments**: When the pet levels into a new stage, the evolution animation replays once for each partner on their next open, so the timezone gap never makes someone miss it growing up.
- **Growth log**: Each evolution posts an automatic card in the Memories timeline and appears as a "From Egg to Reunion" strip on the Day 0 keepsake page.
- **Subtle personality flair**: Your most frequent activity slightly colors the pet's idle props (for example, a tiny camera if you share lots of photos, or tiny headphones if you log lots of calls and movie nights).

## 4. Timezone-Safe Streaks & Pet Care

- **Fair daily reset**: Each partner's day resets at 4:00 AM their own local time, so late-night check-ins still count for "today".
- **No pet death**: Missing days changes the pet's mood, never kills it.
  - **Thriving**: Both fed today. Bouncy animations, playing with room items, hearts on tap.
  - **Waiting**: One partner fed. Pet sits near the half-full bowl peeking at the window.
  - **Sleepy**: Missed 1 to 2 days. Curled under a blanket holding an empty bowl.
  - **Hibernating**: Missed 3+ days. Asleep in bed until either partner checks in to wake it up.
- **Cozy Blanket (Streak Freeze)**: Earn 1 automatic freeze every 14-day streak (up to 2 stored) so flights, deadlines, or travel days do not erase a long streak.
- **Star Economy**: Every activity earns pixel stars spent in a shared shop for hats, snacks, wallpaper, and furniture. Decorating the room creates small surprises for the other partner to notice when they wake up.

## 5. Interactive 6-Month Countdown

The return timer is built directly into the room and pet behavior.

- **Countdown Pill**: Always visible at the top with days left and a subtle 6-month progress bar.
- **Tap-to-React**: Tapping the timer triggers phase-specific animations and rotating dialogue bubbles:
  - **Days 180 to 121 (Settling In)**: Bundled up, curious, getting used to the routine.
  - **Days 120 to 61 (Mid-Trip Rhythm)**: Cozy, proud of the streak, showing off souvenirs.
  - **Days 60 to 15 (Counting Down)**: Crossing days off a tiny pixel wall calendar.
  - **Days 14 to 2 (Final Stretch)**: Tiny suitcase appears on the floor; pet packs items.
  - **Final 24 Hours**: Holding a pixel boarding pass, bouncing around the room.
- **Milestone Unlocks**:
  - **Day 1 (Egg Hatch)**: Warm and hatch the egg together to spawn your baby pet.
  - **Every 30 Days**: Unlock a small Montreal or couple souvenir prop in the room (bagel, maple leaf, snow globe, metro ticket, mini poutine).
  - **Halfway Mark (Day 90)**: Special celebration banner and golden room item.
  - **Day 0 (Reunion)**: Confetti event plus a keepsake recap page (Egg-to-Adult growth strip, total streak, total feeds, photo highlights, answered prompts, and final room snapshot).

## 6. Mobile-First Screen Map

Keep navigation tight so it feels like a handheld toy with 4 clear tabs.

1. **Room (Home)**
   - Top bar: Dual local clocks (Montreal + Home), awake/asleep indicator, streak count, interactive countdown pill.
   - Center stage: Isometric 2.5D cozy pixel corner room with two city windows (left wall for Montreal sky, right wall for Home sky), your duck waddling across the rug (tap to pet for hearts and tiny quacks), split food bowl, partner's latest speech bubble, and a compact **Duck Name + Level + EXP bar** strip with a quick **Quests** badge.
   - Bottom dock: 4 quick buttons (`Check-in`, `Photo`, `Prompt`, `Moment`).
2. **Memories**
   - Chronological scrapbook of notes, photos, unlocked prompt pairs, and milestone cards.
   - Simple filter tabs (`All`, `Photos`, `Prompts`).
3. **Shop & Decor**
   - Shared star balance, pixel hats/accessories, and room furniture toggles.
4. **Milestones & Settings**
   - 6-month milestone path, trip dates, timezone settings, and notification preferences.

## 7. Notifications

Phone browsers need a nudge to build a habit. Two clean options:

- **PWA Web Push**: Native phone notifications once installed via "Add to Home Screen" (works on iOS 16.4+ and Android).
- **Bot Ping (Simpler Backup)**: Instant message through a private Telegram bot or Discord webhook whenever your partner feeds the pet, drops a photo, or answers a prompt.

## 8. Phased Roadmap (6+ Weeks)

### Phase 1: Playable Core (Weeks 1 to 2)

- Private 2-user sign-in (just the two of you, no public signup clutter).
- Mobile-first PWA shell and pixel room screen.
- Egg-to-Baby hatching sequence plus core pet states (`idle`, `eating`, `happy`, `waiting`, `sleepy`) and tap-to-pet hearts.
- Quick check-in flow, split food bowl, live EXP bar + level-up system, core Daily Quest, and timezone-safe streak logic.
- Interactive countdown timer with phase-based reactions.

### Phase 2: Activities & Memories (Weeks 3 to 4)

- Photo drops with client-side compression before upload.
- Daily prompt deck with mutual-reveal lock.
- Shared moment logger (calls, movies, games) plus rotating Daily & Weekly Quests.
- Full evolution stages (`Duckling -> Young Duckling -> Teen Duck -> Adult Duck`) triggered by level milestones, with per-partner evolution replay and Memory Timeline cards.
- Partner ping notifications.

### Phase 3: Cozy Polish & Milestones (Weeks 5 to 6+)

- Star economy, shared shop, pet accessories, and room furniture placement.
- Dual city windows on the two angled walls reflecting Montreal and Home's real day/night cycles (optional live weather).
- Automatic 30-day Montreal souvenirs and final-stretch suitcase/ticket props.
- Day 0 reunion screen and 6-month keepsake summary (including Egg-to-Adult strip).
- Optional pixel sound effects with mute toggle, plus a dry run together before departure.

## 9. Locked Decisions & Technical Blueprint

### Product Decisions

- **Theme & Aesthetic**: Isometric 2.5D cozy pixel home diorama (cutaway corner room like _Unpacking_) in **pastel sage green, butter yellow, warm birch wood, and morning sunlight**. Soft warm-brown pixel outlines instead of harsh pure black.
- **Pet**: A growing **duck** that starts as a speckled egg warmed by both partners on Day 1, hatches into a Lv. 1 butter-yellow duckling, and earns EXP from activities and Daily/Weekly Quests on a visible EXP bar to level up continuously and evolve (`Lv. 5 Young Duckling`, `Lv. 15 Teen Duck`, `Lv. 30 Adult Duck`, `Lv. 45+ Radiant Flair`).
- **Dual-City Architecture**: Two angled walls each hold a cozy pixel window: the left window shows Montreal's live day/night sky and seasonal cues, while the right window shows Home's live sky.
- **Pixel Art Workflow**: Generate base isometric room layers, props, and duck sprites, then clean and pack them into crisp integer-scaled sprite sheets (`image-rendering: pixelated`) per growth stage (`egg`, `duckling`, `young`, `teen`, `adult`).
- **Notifications**: Dual support for PWA Web Push (VAPID via Service Worker for home-screen installs) plus an optional Telegram bot or Discord webhook ping for instant delivery.

### Color Palette Tokens

- **Sage Walls & Foliage**: `#DCE8D8` (mist sage), `#A8C3A4` (pastel sage), `#7FA37C` (deep sage)
- **Butter Yellow & Sunlight**: `#FFF9E6` (morning sun cream), `#F7E396` (butter yellow), `#F4C95D` (warm yolk gold)
- **Wood & Cozy Neutrals**: `#F2DFC4` (pale birch), `#D9B382` (honey wood), `#B88B58` (walnut trim)
- **Duck & Warm Accents**: `#F2994A` (tangerine beak/feet), `#E67E5A` (terracotta blush)
- **Soft Pixel Outlines**: `#4A3F35` (warm espresso ink)

### Stack

- **Frontend & API**: Next.js (App Router) + TypeScript + Tailwind CSS, built as a mobile-first PWA (`manifest.json`, service worker, safe-area padding for iOS/Android).
- **Database**: PostgreSQL (with Drizzle or Prisma ORM) for users, pet state, feed logs, prompts, streaks, and room inventory.
- **Photo Storage**: S3-compatible Object Storage for Photo Drops, with client-side resize/WebP compression before upload (keeps uploads fast and storage tiny).
- **Auth**: Lightweight private 2-person auth (seeded couple accounts or single-use invite link with session cookies) so nobody else can access your room.

### Core Data Model (Minimal Schema)

| Table            | Purpose                                                                                                                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `partners`       | The two users (`id`, `name`, `timezone`, `awake_status`, `last_seen_at`, `push_subscription`)                                                                                                                          |
| `couple_state`   | Shared config and progress (`trip_start_date`, `return_date`, `pet_name`, `pet_level`, `pet_exp`, `pet_stage`, `egg_warmed_by`, `stage_seen_by`, `current_streak`, `longest_streak`, `freeze_tokens`, `stars_balance`) |
| `activities`     | Every feed event (`id`, `partner_id`, `local_cycle_date`, `type`, `mood`, `note`, `photo_key`, `exp_earned`, `stars_earned`, `created_at`)                                                                             |
| `quests`         | Active daily and weekly quests with progress, completion status, and claimed EXP/star rewards (`id`, `cycle_date`, `scope`, `quest_key`, `progress`, `target`, `completed_at`)                                         |
| `prompt_entries` | Daily prompt questions and each partner's answer; partner B's answer stays hidden in API responses until partner A submits (or the day passes)                                                                         |
| `room_items`     | Catalog and unlock/equipped state for hats, furniture, wallpapers, and 30-day Montreal souvenirs (`item_id`, `category`, `unlocked_at`, `is_equipped`, `slot`)                                                         |
| `milestones`     | Unlocked countdown, growth, and streak milestones (`key`, `unlocked_at`, `seen_by_partner_ids`)                                                                                                                        |

### Rendering the Isometric 2.5D Cozy Room

- Render the cutaway diorama on a crisp fixed logical pixel grid (e.g., `240x220` virtual pixels scaled cleanly to phone screens with `image-rendering: pixelated`) using a `6x6` isometric floor tile grid plus left/right wall slots.
- Depth-sorted layer order (painter's algorithm by `tileX + tileY`):
  1. Soft sage-cream backdrop + subtle floating dust motes / sunbeams.
  2. Dual sky layers behind the left (Montreal) and right (Home) windows with live day/sunset/night palettes.
  3. Isometric corner room shell (birch wood floor, sage wainscoting walls, window frames, baseboards).
  4. Flat floor rugs and wall hangings (pixel countdown calendar, framed photo spot, shelves with Montreal souvenirs).
  5. Depth-sorted 2.5D objects: furniture, split food bowl (`empty`, `half`, `full`), suitcase prop, and the waddling duck sprite (with equipped hat accessory).
  6. Floating UI overlays (tap-to-pet hearts, tiny `quack!` / partner speech bubble, `+EXP` popups, and evolution sparkles).

## 10. Suggested Next Steps

1. **Generate early visual concepts**: Create a concept image of the pastel sage & butter-yellow isometric pixel room and the duck's 5 growth stages so the look is nailed down before coding.
2. **Build an interactive mobile Room prototype**: Mock up the Home Room screen with the isometric diorama, clickable duck, EXP bar, Quests drawer, and countdown reaction so you can feel it on a phone.
3. **Scaffold the full app**: Initialize Next.js + TypeScript + Tailwind PWA + PostgreSQL schema and build Phase 1.

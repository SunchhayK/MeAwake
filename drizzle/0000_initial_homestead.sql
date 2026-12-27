CREATE TYPE "public"."activity_type" AS ENUM('checkin', 'photo', 'prompt', 'moment', 'pet', 'treat', 'feast', 'gift');--> statement-breakpoint
CREATE TYPE "public"."awake_status" AS ENUM('awake', 'asleep');--> statement-breakpoint
CREATE TYPE "public"."chapter_type" AS ENUM('countdown', 'open_ended', 'living_together', 'next_trip');--> statement-breakpoint
CREATE TYPE "public"."gift_kind" AS ENUM('note', 'photo', 'treat');--> statement-breakpoint
CREATE TYPE "public"."partner_slug" AS ENUM('you', 'partner');--> statement-breakpoint
CREATE TYPE "public"."pet_species" AS ENUM('duck', 'cat', 'bunny', 'frog', 'corgi');--> statement-breakpoint
CREATE TYPE "public"."pet_stage" AS ENUM('egg', 'duckling', 'young', 'teen', 'adult', 'baby', 'grown');--> statement-breakpoint
CREATE TYPE "public"."pet_temperament" AS ENUM('bold', 'shy', 'sleepy');--> statement-breakpoint
CREATE TYPE "public"."quest_scope" AS ENUM('daily', 'weekly');--> statement-breakpoint
CREATE TYPE "public"."relationship_type" AS ENUM('couple', 'friends', 'family', 'roommates');--> statement-breakpoint
CREATE TYPE "public"."treat_type" AS ENUM('kibble', 'warm_treat', 'sweet_berry', 'cake_slice', 'warm_milk', 'dumpling', 'biscuit');--> statement-breakpoint
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"local_cycle_date" date NOT NULL,
	"type" "activity_type" NOT NULL,
	"mood" text,
	"note" text,
	"photo_key" text,
	"exp_earned" integer DEFAULT 0 NOT NULL,
	"stars_earned" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chapters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"chapter_type" "chapter_type" NOT NULL,
	"title" text NOT NULL,
	"start_date" timestamp with time zone NOT NULL,
	"end_date" timestamp with time zone,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"summary_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hidden_gifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"room" text NOT NULL,
	"hotspot_key" text NOT NULL,
	"from_slug" text NOT NULL,
	"kind" "gift_kind" NOT NULL,
	"note" text,
	"photo_key" text,
	"treat_type" "treat_type",
	"found_at" timestamp with time zone,
	"found_by_slug" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "house_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_equipped" boolean DEFAULT false NOT NULL,
	"placed_room" text,
	"placed_slot" text
);
--> statement-breakpoint
CREATE TABLE "house_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"slug" "partner_slug" NOT NULL,
	"name" text NOT NULL,
	"city_label" text NOT NULL,
	"timezone" text NOT NULL,
	"avatar_key" text DEFAULT 'beanie' NOT NULL,
	"awake_status" "awake_status" DEFAULT 'asleep' NOT NULL,
	"last_seen_at" timestamp with time zone,
	"passcode_hash" text NOT NULL,
	"push_subscription" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "house_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"milestone_key" text NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_by_member_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "houses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_name" text DEFAULT 'Cozy Homestead' NOT NULL,
	"relationship_type" "relationship_type" DEFAULT 'couple' NOT NULL,
	"chapter_type" "chapter_type" DEFAULT 'countdown' NOT NULL,
	"chapter_title" text DEFAULT 'Our Chapter' NOT NULL,
	"chapter_start_date" timestamp with time zone NOT NULL,
	"chapter_end_date" timestamp with time zone,
	"current_streak" integer DEFAULT 0 NOT NULL,
	"longest_streak" integer DEFAULT 0 NOT NULL,
	"last_streak_cycle" date,
	"lifetime_full_bowls" integer DEFAULT 0 NOT NULL,
	"freeze_tokens" integer DEFAULT 0 NOT NULL,
	"stars_balance" integer DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"solo_started" boolean DEFAULT false NOT NULL,
	"housewarming_unlocked" boolean DEFAULT false NOT NULL,
	"pending_adoption" jsonb,
	"vinyl_song" jsonb,
	"feast_tray" jsonb,
	"invite_token" text,
	"invited_partner_name" text,
	"invited_partner_city" text,
	"invite_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "houses_invite_token_unique" UNIQUE("invite_token"),
	CONSTRAINT "houses_freeze_tokens_range" CHECK ("houses"."freeze_tokens" between 0 and 2),
	CONSTRAINT "houses_stars_nonnegative" CHECK ("houses"."stars_balance" >= 0),
	CONSTRAINT "houses_lifetime_bowls_nonnegative" CHECK ("houses"."lifetime_full_bowls" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pantry_treats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"treat_type" "treat_type" NOT NULL,
	"earned_by_slug" text,
	"saved_for_slug" text,
	"note" text,
	"used_at" timestamp with time zone,
	"fed_to_pet_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"species" "pet_species" NOT NULL,
	"coat" text NOT NULL,
	"temperament" "pet_temperament" DEFAULT 'bold' NOT NULL,
	"name" text,
	"stage" "pet_stage" DEFAULT 'egg' NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"exp" integer DEFAULT 0 NOT NULL,
	"room" text DEFAULT 'living' NOT NULL,
	"moved_by" text,
	"moved_at" timestamp with time zone,
	"is_starter" boolean DEFAULT false NOT NULL,
	"egg_warmed_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stage_seen_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"equipped_head_key" text,
	"equipped_neck_key" text,
	"full_bowls_with_pet" integer DEFAULT 0 NOT NULL,
	"picked_by_slug" text,
	"named_by_slug" text,
	"favorite_treat_discovered_by" text,
	"adopted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompt_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"cycle_date" date NOT NULL,
	"prompt_text" text NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"house_id" uuid NOT NULL,
	"cycle_date" date NOT NULL,
	"scope" "quest_scope" NOT NULL,
	"quest_key" text NOT NULL,
	"title" text NOT NULL,
	"target" integer NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"exp_reward" integer DEFAULT 0 NOT NULL,
	"stars_reward" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_partner_id_house_members_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."house_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chapters" ADD CONSTRAINT "chapters_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hidden_gifts" ADD CONSTRAINT "hidden_gifts_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "house_items" ADD CONSTRAINT "house_items_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "house_members" ADD CONSTRAINT "house_members_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "house_milestones" ADD CONSTRAINT "house_milestones_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pantry_treats" ADD CONSTRAINT "pantry_treats_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pantry_treats" ADD CONSTRAINT "pantry_treats_fed_to_pet_id_pets_id_fk" FOREIGN KEY ("fed_to_pet_id") REFERENCES "public"."pets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pets" ADD CONSTRAINT "pets_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_entries" ADD CONSTRAINT "prompt_entries_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quests" ADD CONSTRAINT "quests_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activities_house_partner_cycle_idx" ON "activities" USING btree ("house_id","partner_id","local_cycle_date");--> statement-breakpoint
CREATE INDEX "activities_house_created_idx" ON "activities" USING btree ("house_id","created_at");--> statement-breakpoint
CREATE INDEX "activities_house_photo_key_idx" ON "activities" USING btree ("house_id","photo_key");--> statement-breakpoint
CREATE INDEX "chapters_house_created_idx" ON "chapters" USING btree ("house_id","created_at");--> statement-breakpoint
CREATE INDEX "hidden_gifts_house_found_idx" ON "hidden_gifts" USING btree ("house_id","found_at");--> statement-breakpoint
CREATE INDEX "hidden_gifts_house_photo_idx" ON "hidden_gifts" USING btree ("house_id","photo_key");--> statement-breakpoint
CREATE UNIQUE INDEX "house_items_house_item_uq" ON "house_items" USING btree ("house_id","item_key");--> statement-breakpoint
CREATE UNIQUE INDEX "house_members_house_slug_uq" ON "house_members" USING btree ("house_id","slug");--> statement-breakpoint
CREATE INDEX "house_members_house_idx" ON "house_members" USING btree ("house_id");--> statement-breakpoint
CREATE UNIQUE INDEX "house_milestones_house_milestone_uq" ON "house_milestones" USING btree ("house_id","milestone_key");--> statement-breakpoint
CREATE INDEX "pantry_treats_house_used_idx" ON "pantry_treats" USING btree ("house_id","used_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pets_house_species_uq" ON "pets" USING btree ("house_id","species");--> statement-breakpoint
CREATE INDEX "pets_house_idx" ON "pets" USING btree ("house_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_entries_house_cycle_uq" ON "prompt_entries" USING btree ("house_id","cycle_date");--> statement-breakpoint
CREATE UNIQUE INDEX "quests_house_scope_cycle_key_uq" ON "quests" USING btree ("house_id","scope","cycle_date","quest_key");
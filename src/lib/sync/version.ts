/**
 * The database schema this build of the app needs to run (see database/migrations). v15 still
 * runs on 14: migration 015 (organisers) is optional, and not running it is the off switch, so the
 * app never nags you to run it. The phone learns whether 015 is there from the pull (meta "f8").
 */
export const REQUIRED_SCHEMA_VERSION = 14;
export const REQUIRED_MIGRATION_FILE = "014_friends_v14.sql";
/** Optional: turns on organisers (F8) and per-trip sync cursors. */
export const ORGANISERS_SCHEMA_VERSION = 15;
export const ORGANISERS_MIGRATION_FILE = "015_organisers.sql";

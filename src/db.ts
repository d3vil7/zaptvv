import { generateInviteCode, hashPassword } from "./crypto";
import { DEFAULT_CATALOG } from "./data/defaultCatalog";
import type {
  CatalogChannel,
  ChannelSourceRow,
  ChannelVideoRow,
  UserChannelRow,
  UserRow,
  VideoItem,
} from "./types";
import { fetchVideosForYouTubeChannel } from "./youtube";

let schemaInitialized = false;

export const STUDIO_GRADIENTS = [
  "linear-gradient(135deg, #fde68a 0%, #fca5a5 100%)",
  "linear-gradient(135deg, #a7f3d0 0%, #93c5fd 100%)",
  "linear-gradient(135deg, #ddd6fe 0%, #fbcfe8 100%)",
  "linear-gradient(135deg, #bae6fd 0%, #c7d2fe 100%)",
  "linear-gradient(135deg, #fed7aa 0%, #fde047 100%)",
  "linear-gradient(135deg, #bbf7d0 0%, #fde68a 100%)",
  "linear-gradient(135deg, #fecdd3 0%, #e9d5ff 100%)",
  "linear-gradient(135deg, #cbd5e1 0%, #94a3b8 100%)",
];

export function pickGradient(seedIndex: number): string {
  return STUDIO_GRADIENTS[Math.abs(seedIndex) % STUDIO_GRADIENTS.length];
}

/**
 * Self-healing schema & seed bootstrap.
 * Ensures tables exist and official 40 channels + @demo showcase handle are seeded
 * even if the user deploys to Cloudflare before manually running D1 migrations.
 */
export async function ensureDbInitialized(db: D1Database): Promise<void> {
  if (schemaInitialized) return;

  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS official_channels (
      channel_number INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS official_videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_number INTEGER NOT NULL,
      youtube_video_id TEXT NOT NULL,
      source_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      duration INTEGER NOT NULL,
      aspect_ratio REAL NOT NULL DEFAULT 1.778,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(channel_number, youtube_video_id)
    )`),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_official_videos_ch ON official_videos(channel_number, enabled)`
    ),
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      handle TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS invite_codes (
      code TEXT PRIMARY KEY,
      created_by TEXT,
      used_by TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      used_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS user_channels (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      channel_number INTEGER NOT NULL,
      name TEXT NOT NULL,
      gradient TEXT NOT NULL DEFAULT 'linear-gradient(135deg, #bae6fd 0%, #c7d2fe 100%)',
      aspect_ratio REAL NOT NULL DEFAULT 1.778,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_user_channels_user ON user_channels(user_id, channel_number)`
    ),
    db.prepare(`CREATE TABLE IF NOT EXISTS channel_sources (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      youtube_channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      handle TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(channel_id, youtube_channel_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS channel_videos (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      youtube_video_id TEXT NOT NULL,
      source_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      duration INTEGER NOT NULL DEFAULT 600,
      aspect_ratio REAL NOT NULL DEFAULT 1.778,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(channel_id, youtube_video_id)
    )`),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_channel_videos_ch ON channel_videos(channel_id)`
    ),
    db.prepare(`CREATE TABLE IF NOT EXISTS sync_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`),
  ]);

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM official_channels`)
    .first<{ cnt: number }>();

  if (!countRow || Number(countRow.cnt) === 0) {
    const seedStmts: D1PreparedStatement[] = [];
    for (const ch of DEFAULT_CATALOG) {
      seedStmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO official_channels (channel_number, id, name) VALUES (?, ?, ?)`
          )
          .bind(ch.channelNumber, ch.id, ch.name)
      );
      for (const v of ch.videos) {
        seedStmts.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO official_videos (channel_number, youtube_video_id, source_id, title, duration, aspect_ratio) VALUES (?, ?, ?, ?, ?, ?)`
            )
            .bind(
              ch.channelNumber,
              v.id,
              v.sourceId || "",
              v.title || "",
              v.duration,
              v.r || 1.778
            )
        );
      }
    }

    // Seed a public @demo Studio showcase account with 3 themed channels so /@demo works out of the box
    const demoUserId = "00000000-0000-4000-8000-000000000001";
    const demoPw = await hashPassword("demo1234");
    seedStmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO users (id, handle, email, password_hash, display_name) VALUES (?, ?, ?, ?, ?)`
        )
        .bind(demoUserId, "demo", "demo@zaptv.local", demoPw, "ZAPTV Demo Network")
    );
    seedStmts.push(
      db
        .prepare(`INSERT OR IGNORE INTO invite_codes (code, created_by) VALUES (?, ?)`)
        .bind(generateInviteCode(), demoUserId)
    );

    const demoPicks = [1, 36, 8]; // Science & Tech, Programming, Music
    demoPicks.forEach((catNum, idx) => {
      const srcCat = DEFAULT_CATALOG.find((c) => c.channelNumber === catNum);
      if (!srcCat) return;
      const chId = `demo-ch-${idx + 1}`;
      seedStmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO user_channels (id, user_id, channel_number, name, gradient, aspect_ratio) VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(chId, demoUserId, idx + 1, srcCat.name, pickGradient(idx), 1.778)
      );
      for (const v of srcCat.videos) {
        seedStmts.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO channel_videos (id, channel_id, youtube_video_id, source_id, title, duration, aspect_ratio) VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              `${chId}-${v.id}`,
              chId,
              v.id,
              v.sourceId || "",
              v.title || "",
              v.duration,
              v.r || 1.778
            )
        );
      }
    });

    // Batch in chunks of 80 statements for D1 efficiency
    for (let i = 0; i < seedStmts.length; i += 80) {
      await db.batch(seedStmts.slice(i, i + 80));
    }
  }

  schemaInitialized = true;
}

/**
 * Loads all 40 official channels and their enabled videos from D1 (falling back to DEFAULT_CATALOG).
 */
export async function loadOfficialCatalog(db: D1Database): Promise<CatalogChannel[]> {
  try {
    await ensureDbInitialized(db);
    const [chRes, vidRes] = await db.batch([
      db.prepare(
        `SELECT channel_number, id, name FROM official_channels ORDER BY channel_number ASC`
      ),
      db.prepare(
        `SELECT channel_number, youtube_video_id, source_id, title, duration, aspect_ratio
         FROM official_videos
         WHERE enabled = 1
         ORDER BY channel_number ASC, id ASC`
      ),
    ]);

    const chRows = (chRes.results || []) as Array<{
      channel_number: number;
      id: string;
      name: string;
    }>;
    if (chRows.length === 0) return DEFAULT_CATALOG;

    const vidRows = (vidRes.results || []) as Array<{
      channel_number: number;
      youtube_video_id: string;
      source_id: string;
      title: string;
      duration: number;
      aspect_ratio: number;
    }>;

    const byCh = new Map<number, VideoItem[]>();
    for (const vr of vidRows) {
      const list = byCh.get(vr.channel_number) || [];
      list.push({
        id: vr.youtube_video_id,
        sourceId: vr.source_id || "",
        title: vr.title || undefined,
        duration: Number(vr.duration) || 600,
        r: Number(vr.aspect_ratio) || 1.778,
      });
      byCh.set(vr.channel_number, list);
    }

    return chRows.map((c) => ({
      channelNumber: Number(c.channel_number),
      id: c.id,
      name: c.name,
      videos: byCh.get(Number(c.channel_number)) || [],
    }));
  } catch {
    return DEFAULT_CATALOG;
  }
}

/**
 * Loads custom Studio channels & videos for `/@<handle>`.
 */
export async function loadHandleCatalog(
  db: D1Database,
  handle: string
): Promise<{ user: UserRow | null; channels: CatalogChannel[] }> {
  await ensureDbInitialized(db);
  const cleanHandle = handle.trim().toLowerCase().replace(/^@/, "");
  const user = await db
    .prepare(`SELECT * FROM users WHERE handle = ?`)
    .bind(cleanHandle)
    .first<UserRow>();

  if (!user) {
    return { user: null, channels: [] };
  }

  const chRes = await db
    .prepare(
      `SELECT * FROM user_channels WHERE user_id = ? ORDER BY channel_number ASC, created_at ASC`
    )
    .bind(user.id)
    .all<UserChannelRow>();

  const userChannels = chRes.results || [];
  if (userChannels.length === 0) {
    return { user, channels: [] };
  }

  const vidRes = await db
    .prepare(
      `SELECT cv.*
       FROM channel_videos cv
       INNER JOIN user_channels uc ON uc.id = cv.channel_id
       WHERE uc.user_id = ?
       ORDER BY cv.created_at ASC`
    )
    .bind(user.id)
    .all<ChannelVideoRow>();

  const vidsByCh = new Map<string, VideoItem[]>();
  for (const v of vidRes.results || []) {
    const arr = vidsByCh.get(v.channel_id) || [];
    arr.push({
      id: v.youtube_video_id,
      sourceId: v.source_id || "",
      title: v.title || undefined,
      duration: Number(v.duration) || 600,
      r: Number(v.aspect_ratio) || Number(1.778),
    });
    vidsByCh.set(v.channel_id, arr);
  }

  const catalog: CatalogChannel[] = [];
  let seq = 1;
  for (const uc of userChannels) {
    const videos = vidsByCh.get(uc.id) || [];
    if (videos.length === 0) continue;
    catalog.push({
      channelNumber: seq,
      id: uc.id,
      name: uc.name,
      videos,
    });
    seq += 1;
  }

  return { user, channels: catalog };
}

/**
 * Incremental Cron Sync respecting Cloudflare Workers Free Tier's 50-subrequest limit.
 * Rotates through at most `batchSize` channels per invocation using `sync_state`.
 */
export async function runIncrementalYouTubeSync(
  db: D1Database,
  apiKey?: string,
  batchSize = 6
): Promise<{ syncedChannels: number; insertedVideos: number; nextCursor: number }> {
  await ensureDbInitialized(db);
  if (!apiKey) {
    return { syncedChannels: 0, insertedVideos: 0, nextCursor: 1 };
  }

  const cursorRow = await db
    .prepare(`SELECT value FROM sync_state WHERE key = 'official_cursor'`)
    .first<{ value: string }>();
  let startCh = cursorRow ? Number(cursorRow.value) || 1 : 1;
  if (startCh < 1 || startCh > 40) startCh = 1;

  let syncedChannels = 0;
  let insertedVideos = 0;
  let chNum = startCh;

  for (let i = 0; i < batchSize; i++) {
    const existingSources = await db
      .prepare(
        `SELECT DISTINCT source_id FROM official_videos WHERE channel_number = ? AND source_id LIKE 'UC%' LIMIT 2`
      )
      .bind(chNum)
      .all<{ source_id: string }>();

    const stmts: D1PreparedStatement[] = [];
    for (const row of existingSources.results || []) {
      const freshVideos = await fetchVideosForYouTubeChannel(
        row.source_id,
        apiKey,
        4
      );
      for (const fv of freshVideos) {
        stmts.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO official_videos (channel_number, youtube_video_id, source_id, title, duration, aspect_ratio)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
            .bind(chNum, fv.id, fv.sourceId, fv.title || "", fv.duration, fv.r)
        );
      }
    }

    if (stmts.length > 0) {
      const res = await db.batch(stmts);
      for (const r of res) {
        insertedVideos += Number(r.meta?.changes || 0);
      }
    }

    syncedChannels += 1;
    chNum = chNum >= 40 ? 1 : chNum + 1;
  }

  await db
    .prepare(
      `INSERT INTO sync_state (key, value, updated_at) VALUES ('official_cursor', ?, unixepoch())
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(String(chNum))
    .run();

  return { syncedChannels, insertedVideos, nextCursor: chNum };
}

export async function getChannelSourcesAndVideos(
  db: D1Database,
  channelId: string
): Promise<{ sources: ChannelSourceRow[]; videos: ChannelVideoRow[] }> {
  const [sRes, vRes] = await db.batch([
    db
      .prepare(
        `SELECT * FROM channel_sources WHERE channel_id = ? ORDER BY created_at DESC`
      )
      .bind(channelId),
    db
      .prepare(
        `SELECT * FROM channel_videos WHERE channel_id = ? ORDER BY created_at DESC`
      )
      .bind(channelId),
  ]);
  return {
    sources: (sRes.results || []) as ChannelSourceRow[],
    videos: (vRes.results || []) as ChannelVideoRow[],
  };
}

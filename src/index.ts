import {
  generateInviteCode,
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from "./crypto";
import {
  ensureDbInitialized,
  getChannelSourcesAndVideos,
  loadHandleCatalog,
  loadOfficialCatalog,
  pickGradient,
  runIncrementalYouTubeSync,
} from "./db";
import { buildWireSchedule } from "./scheduler";
import type { Env, UserChannelRow, UserRow } from "./types";
import {
  fetchVideosForYouTubeChannel,
  parseYouTubeVideoId,
  resolveSingleYouTubeVideo,
  searchYouTubeSources,
} from "./youtube";

const SESSION_COOKIE = "zaptv_session";
const SESSION_TTL_SECONDS = 30 * 24 * 3600;

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function buildSessionCookie(token: string, requestUrl: string, maxAge = SESSION_TTL_SECONDS): string {
  const isHttps = new URL(requestUrl).protocol === "https:";
  const securePart = isHttps ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${securePart}`;
}

async function getAuthenticatedUser(request: Request, env: Env): Promise<UserRow | null> {
  await ensureDbInitialized(env.DB);
  const cookies = parseCookies(request.headers.get("Cookie"));
  const authHeader = request.headers.get("Authorization");
  const rawToken =
    cookies[SESSION_COOKIE] ||
    (authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "");
  if (!rawToken) return null;

  const tokenHash = await sha256Hex(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `SELECT u.*
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  )
    .bind(tokenHash, nowSec)
    .first<UserRow>();

  return row || null;
}

async function handleOfficialSchedule(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const cacheSeconds = Math.max(
    5,
    Math.min(300, Number(env.SCHEDULE_CACHE_SECONDS || "30") || 30)
  );
  const url = new URL(request.url);
  // Bucket edge cache key into discrete windows so `?t=<Date.now()>` queries share edge cache!
  const bucket = Math.floor(Date.now() / (cacheSeconds * 1000));
  const cacheKey = new Request(`${url.origin}/__cache/lists/list.json?b=${bucket}`);
  const cache = caches.default;

  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const catalog = await loadOfficialCatalog(env.DB);
  const schedule = buildWireSchedule(catalog, nowSec);
  const resp = jsonResponse(schedule, 200, {
    "Cache-Control": `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}`,
  });

  ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

async function handleUserSchedule(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const handle = (url.searchParams.get("handle") || "").trim().toLowerCase();
  if (!handle) {
    return jsonResponse({ error: "Missing handle parameter." }, 400);
  }
  const { user, channels } = await loadHandleCatalog(env.DB, handle);
  if (!user) {
    return jsonResponse({ error: `Handle @${handle} not found.` }, 200);
  }
  if (channels.length === 0) {
    return jsonResponse(
      { error: `@${handle} has no active channels with videos yet.` },
      200
    );
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const schedule = buildWireSchedule(channels, nowSec);
  return jsonResponse(schedule, 200, {
    "Cache-Control": "no-store",
  });
}

async function handleStudioApi(
  request: Request,
  env: Env,
  subpath: string
): Promise<Response> {
  await ensureDbInitialized(env.DB);
  const method = request.method.toUpperCase();
  const inviteRequired = String(env.INVITE_REQUIRED || "false").toLowerCase() === "true";

  // GET /api/studio/session
  if (subpath === "/session" && method === "GET") {
    const user = await getAuthenticatedUser(request, env);
    if (!user) {
      return jsonResponse({
        authenticated: false,
        inviteRequired,
        hasYouTubeApiKey: Boolean(env.YOUTUBE_API_KEY),
      });
    }
    const invitesRes = await env.DB.prepare(
      `SELECT code, used_by, created_at, used_at FROM invite_codes WHERE created_by = ? ORDER BY created_at DESC`
    )
      .bind(user.id)
      .all();

    return jsonResponse({
      authenticated: true,
      inviteRequired,
      hasYouTubeApiKey: Boolean(env.YOUTUBE_API_KEY),
      user: {
        id: user.id,
        handle: user.handle,
        email: user.email,
        displayName: user.display_name || user.handle,
      },
      invites: invitesRes.results || [],
    });
  }

  // POST /api/studio/signup
  if (subpath === "/signup" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      handle?: string;
      email?: string;
      password?: string;
      inviteCode?: string;
    };
    const handle = (body.handle || "").trim().toLowerCase().replace(/^@/, "");
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";
    const inviteCode = (body.inviteCode || "").trim().toUpperCase();

    if (!/^[a-z0-9_-]{2,32}$/.test(handle)) {
      return jsonResponse(
        { error: "Username must be 2–32 characters (a-z, 0-9, _, -)." },
        400
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: "Please enter a valid email address." }, 400);
    }
    if (password.length < 6) {
      return jsonResponse({ error: "Password must be at least 6 characters." }, 400);
    }

    if (inviteRequired) {
      if (!inviteCode) {
        return jsonResponse({ error: "Invite code is required." }, 400);
      }
      const inv = await env.DB.prepare(
        `SELECT code, used_by FROM invite_codes WHERE code = ?`
      )
        .bind(inviteCode)
        .first<{ code: string; used_by: string | null }>();
      if (!inv || inv.used_by) {
        return jsonResponse({ error: "Invalid or already used invite code." }, 400);
      }
    }

    const existing = await env.DB.prepare(
      `SELECT id FROM users WHERE handle = ? OR email = ?`
    )
      .bind(handle, email)
      .first();
    if (existing) {
      return jsonResponse({ error: "Username or email is already taken." }, 409);
    }

    const userId = crypto.randomUUID();
    const pwHash = await hashPassword(password);
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;

    const stmts: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO users (id, handle, email, password_hash, display_name) VALUES (?, ?, ?, ?, ?)`
      ).bind(userId, handle, email, pwHash, handle),
      env.DB.prepare(
        `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`
      ).bind(tokenHash, userId, expiresAt),
      env.DB.prepare(
        `INSERT INTO invite_codes (code, created_by) VALUES (?, ?)`
      ).bind(generateInviteCode(), userId),
      env.DB.prepare(
        `INSERT INTO invite_codes (code, created_by) VALUES (?, ?)`
      ).bind(generateInviteCode(), userId),
    ];

    if (inviteRequired && inviteCode) {
      stmts.push(
        env.DB.prepare(
          `UPDATE invite_codes SET used_by = ?, used_at = unixepoch() WHERE code = ?`
        ).bind(userId, inviteCode)
      );
    }

    await env.DB.batch(stmts);

    return jsonResponse(
      {
        ok: true,
        user: { id: userId, handle, email, displayName: handle },
      },
      201,
      { "Set-Cookie": buildSessionCookie(token, request.url) }
    );
  }

  // POST /api/studio/login
  if (subpath === "/login" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      username?: string;
      password?: string;
    };
    const identifier = (body.username || "").trim().toLowerCase().replace(/^@/, "");
    const password = body.password || "";

    if (!identifier || !password) {
      return jsonResponse({ error: "Username and password are required." }, 400);
    }

    const user = await env.DB.prepare(
      `SELECT * FROM users WHERE handle = ? OR email = ?`
    )
      .bind(identifier, identifier)
      .first<UserRow>();

    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return jsonResponse({ error: "Invalid username or password." }, 401);
    }

    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
    await env.DB.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`
    )
      .bind(tokenHash, user.id, expiresAt)
      .run();

    return jsonResponse(
      {
        ok: true,
        user: {
          id: user.id,
          handle: user.handle,
          email: user.email,
          displayName: user.display_name || user.handle,
        },
      },
      200,
      { "Set-Cookie": buildSessionCookie(token, request.url) }
    );
  }

  // POST /api/studio/logout
  if (subpath === "/logout" && method === "POST") {
    const cookies = parseCookies(request.headers.get("Cookie"));
    if (cookies[SESSION_COOKIE]) {
      const tokenHash = await sha256Hex(cookies[SESSION_COOKIE]);
      await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`)
        .bind(tokenHash)
        .run();
    }
    return jsonResponse({ ok: true }, 200, {
      "Set-Cookie": buildSessionCookie("", request.url, 0),
    });
  }

  // Require auth for all remaining Studio endpoints
  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return jsonResponse({ error: "Authentication required." }, 401);
  }

  // POST /api/studio/profile
  if (subpath === "/profile" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      displayName?: string;
      newPassword?: string;
    };
    const displayName = (body.displayName || user.handle).trim().slice(0, 48);
    if (body.newPassword && body.newPassword.length >= 6) {
      const newHash = await hashPassword(body.newPassword);
      await env.DB.prepare(
        `UPDATE users SET display_name = ?, password_hash = ? WHERE id = ?`
      )
        .bind(displayName, newHash, user.id)
        .run();
    } else {
      await env.DB.prepare(`UPDATE users SET display_name = ? WHERE id = ?`)
        .bind(displayName, user.id)
        .run();
    }
    return jsonResponse({ ok: true, displayName });
  }

  // POST /api/studio/invites
  if (subpath === "/invites" && method === "POST") {
    const code = generateInviteCode();
    await env.DB.prepare(
      `INSERT INTO invite_codes (code, created_by) VALUES (?, ?)`
    )
      .bind(code, user.id)
      .run();
    return jsonResponse({ ok: true, code });
  }

  // GET /api/studio/channels
  if (subpath === "/channels" && method === "GET") {
    const res = await env.DB.prepare(
      `SELECT uc.*,
              (SELECT COUNT(*) FROM channel_sources cs WHERE cs.channel_id = uc.id) AS source_count,
              (SELECT COUNT(*) FROM channel_videos cv WHERE cv.channel_id = uc.id) AS video_count
       FROM user_channels uc
       WHERE uc.user_id = ?
       ORDER BY uc.channel_number ASC, uc.created_at ASC`
    )
      .bind(user.id)
      .all();
    return jsonResponse({ channels: res.results || [] });
  }

  // POST /api/studio/channels
  if (subpath === "/channels" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      aspectRatio?: number;
    };
    const name = (body.name || "").trim().toLowerCase();
    if (!name || name.length > 48) {
      return jsonResponse({ error: "Channel name is required (max 48 chars)." }, 400);
    }
    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(MAX(channel_number), 0) AS max_num FROM user_channels WHERE user_id = ?`
    )
      .bind(user.id)
      .first<{ cnt: number; max_num: number }>();

    if ((countRow?.cnt || 0) >= 40) {
      return jsonResponse({ error: "Maximum 40 channels per account." }, 400);
    }
    const nextNum = (countRow?.max_num || 0) + 1;
    const channelId = crypto.randomUUID();
    const gradient = pickGradient(nextNum - 1);
    const aspectRatio = Number(body.aspectRatio) === 1.333 ? 1.333 : 1.778;

    await env.DB.prepare(
      `INSERT INTO user_channels (id, user_id, channel_number, name, gradient, aspect_ratio)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(channelId, user.id, nextNum, name, gradient, aspectRatio)
      .run();

    return jsonResponse(
      {
        ok: true,
        channel: {
          id: channelId,
          channel_number: nextNum,
          name,
          gradient,
          aspect_ratio: aspectRatio,
          source_count: 0,
          video_count: 0,
        },
      },
      201
    );
  }

  // GET /api/studio/sources/search?q=...
  if (subpath === "/sources/search" && method === "GET") {
    const url = new URL(request.url);
    const q = url.searchParams.get("q") || "";
    const results = await searchYouTubeSources(q, env.YOUTUBE_API_KEY);
    return jsonResponse({ results });
  }

  // Channel-scoped endpoints: /channels/:channelId[/...]
  const chMatch = /^\/channels\/([^/]+)(\/.*)?$/.exec(subpath);
  if (chMatch) {
    const channelId = decodeURIComponent(chMatch[1]);
    const rest = chMatch[2] || "";

    const channel = await env.DB.prepare(
      `SELECT * FROM user_channels WHERE id = ? AND user_id = ?`
    )
      .bind(channelId, user.id)
      .first<UserChannelRow>();

    if (!channel) {
      return jsonResponse({ error: "Channel not found." }, 404);
    }

    if (rest === "" && method === "GET") {
      const { sources, videos } = await getChannelSourcesAndVideos(env.DB, channelId);
      return jsonResponse({ channel, sources, videos });
    }

    if (rest === "" && method === "PATCH") {
      const body = (await request.json().catch(() => ({}))) as {
        name?: string;
        aspectRatio?: number;
      };
      const newName = (body.name || channel.name).trim().toLowerCase().slice(0, 48);
      const newRatio =
        Number(body.aspectRatio) === 1.333
          ? 1.333
          : Number(body.aspectRatio) === 1.778
            ? 1.778
            : channel.aspect_ratio;
      await env.DB.prepare(
        `UPDATE user_channels SET name = ?, aspect_ratio = ? WHERE id = ?`
      )
        .bind(newName, newRatio, channelId)
        .run();
      return jsonResponse({ ok: true, name: newName, aspect_ratio: newRatio });
    }

    if (rest === "" && method === "DELETE") {
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM channel_videos WHERE channel_id = ?`).bind(channelId),
        env.DB.prepare(`DELETE FROM channel_sources WHERE channel_id = ?`).bind(channelId),
        env.DB.prepare(`DELETE FROM user_channels WHERE id = ?`).bind(channelId),
      ]);
      // Re-number remaining channels sequentially 1..N
      const rem = await env.DB.prepare(
        `SELECT id FROM user_channels WHERE user_id = ? ORDER BY channel_number ASC, created_at ASC`
      )
        .bind(user.id)
        .all<{ id: string }>();
      const renum = (rem.results || []).map((r, i) =>
        env.DB.prepare(`UPDATE user_channels SET channel_number = ? WHERE id = ?`).bind(
          i + 1,
          r.id
        )
      );
      if (renum.length > 0) await env.DB.batch(renum);
      return jsonResponse({ ok: true });
    }

    // POST /api/studio/channels/:id/sources
    if (rest === "/sources" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as {
        youtubeChannelId?: string;
        title?: string;
        handle?: string;
        thumbnailUrl?: string;
      };
      const ytChId = (body.youtubeChannelId || "").trim();
      if (!ytChId) {
        return jsonResponse({ error: "youtubeChannelId is required." }, 400);
      }

      const sourceId = crypto.randomUUID();
      const videos = await fetchVideosForYouTubeChannel(ytChId, env.YOUTUBE_API_KEY, 10);

      const stmts: D1PreparedStatement[] = [
        env.DB.prepare(
          `INSERT OR REPLACE INTO channel_sources (id, channel_id, youtube_channel_id, title, handle, thumbnail_url)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(
          sourceId,
          channelId,
          ytChId,
          body.title || ytChId,
          body.handle || "",
          body.thumbnailUrl || ""
        ),
      ];

      for (const v of videos) {
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO channel_videos (id, channel_id, youtube_video_id, source_id, title, duration, aspect_ratio)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            crypto.randomUUID(),
            channelId,
            v.id,
            ytChId,
            v.title || "",
            v.duration,
            v.r || channel.aspect_ratio || 1.778
          )
        );
      }

      await env.DB.batch(stmts);
      const updated = await getChannelSourcesAndVideos(env.DB, channelId);
      return jsonResponse({
        ok: true,
        addedVideos: videos.length,
        sources: updated.sources,
        videos: updated.videos,
      });
    }

    // DELETE /api/studio/channels/:id/sources/:sourceRowId
    const delSourceMatch = /^\/sources\/([^/]+)$/.exec(rest);
    if (delSourceMatch && method === "DELETE") {
      const sourceRowId = decodeURIComponent(delSourceMatch[1]);
      const src = await env.DB.prepare(
        `SELECT youtube_channel_id FROM channel_sources WHERE id = ? AND channel_id = ?`
      )
        .bind(sourceRowId, channelId)
        .first<{ youtube_channel_id: string }>();
      if (src) {
        await env.DB.batch([
          env.DB.prepare(
            `DELETE FROM channel_videos WHERE channel_id = ? AND source_id = ?`
          ).bind(channelId, src.youtube_channel_id),
          env.DB.prepare(`DELETE FROM channel_sources WHERE id = ?`).bind(sourceRowId),
        ]);
      }
      const updated = await getChannelSourcesAndVideos(env.DB, channelId);
      return jsonResponse({ ok: true, sources: updated.sources, videos: updated.videos });
    }

    // POST /api/studio/channels/:id/videos (add direct YouTube video URL or ID)
    if (rest === "/videos" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as {
        videoUrlOrId?: string;
        duration?: number;
      };
      const vidId = parseYouTubeVideoId(body.videoUrlOrId || "");
      if (!vidId) {
        return jsonResponse(
          { error: "Please enter a valid YouTube video URL or 11-character ID." },
          400
        );
      }
      const customDuration =
        Number.isFinite(Number(body.duration)) && Number(body.duration) >= 15
          ? Math.floor(Number(body.duration))
          : undefined;

      const resolved = await resolveSingleYouTubeVideo(
        vidId,
        env.YOUTUBE_API_KEY,
        customDuration || 900
      );
      if (!resolved) {
        return jsonResponse(
          { error: "Could not verify YouTube video (check if public & embeddable)." },
          400
        );
      }
      const finalDuration = customDuration || resolved.duration;

      await env.DB.prepare(
        `INSERT INTO channel_videos (id, channel_id, youtube_video_id, source_id, title, duration, aspect_ratio)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(channel_id, youtube_video_id)
         DO UPDATE SET title = excluded.title, duration = excluded.duration`
      )
        .bind(
          crypto.randomUUID(),
          channelId,
          resolved.id,
          resolved.sourceId,
          resolved.title,
          finalDuration,
          resolved.r || channel.aspect_ratio || 1.778
        )
        .run();

      const updated = await getChannelSourcesAndVideos(env.DB, channelId);
      return jsonResponse({ ok: true, videos: updated.videos });
    }

    // DELETE /api/studio/channels/:id/videos/:videoRowId
    const delVidMatch = /^\/videos\/([^/]+)$/.exec(rest);
    if (delVidMatch && method === "DELETE") {
      const videoRowId = decodeURIComponent(delVidMatch[1]);
      await env.DB.prepare(
        `DELETE FROM channel_videos WHERE id = ? AND channel_id = ?`
      )
        .bind(videoRowId, channelId)
        .run();
      const updated = await getChannelSourcesAndVideos(env.DB, channelId);
      return jsonResponse({ ok: true, videos: updated.videos });
    }
  }

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Official 40-channel schedule endpoint (exact ytch.tv wire path)
    if (pathname === "/lists/list.json") {
      return handleOfficialSchedule(request, env, ctx);
    }

    // 2. Custom @handle schedule endpoint (exact ytch.tv wire path + clean alias)
    if (
      pathname === "/studio/api/schedule/list.php" ||
      pathname === "/api/schedule"
    ) {
      return handleUserSchedule(request, env);
    }

    // 3. Studio API routes
    if (pathname.startsWith("/api/studio/")) {
      return handleStudioApi(request, env, pathname.slice("/api/studio".length));
    }

    // 4. Manual YouTube sync trigger (optional admin endpoint)
    if (pathname === "/api/admin/sync" && request.method === "POST") {
      if (env.ADMIN_SYNC_TOKEN) {
        const auth = request.headers.get("Authorization");
        if (auth !== `Bearer ${env.ADMIN_SYNC_TOKEN}`) {
          return jsonResponse({ error: "Unauthorized" }, 401);
        }
      }
      const result = await runIncrementalYouTubeSync(env.DB, env.YOUTUBE_API_KEY, 8);
      return jsonResponse({ ok: true, ...result });
    }

    // 5. Custom TV broadcast handle route: /@<handle> -> serve main TV player index.html
    if (/^\/@[A-Za-z0-9._-]+\/?$/.test(pathname)) {
      return env.ASSETS.fetch(new Request(new URL("/index.html", request.url)));
    }

    // 6. Clean Studio subroutes fallback
    if (pathname === "/studio" || pathname === "/studio/") {
      return env.ASSETS.fetch(new Request(new URL("/studio/index.html", request.url)));
    }
    if (pathname === "/studio/terms" || pathname === "/studio/terms/") {
      return env.ASSETS.fetch(new Request(new URL("/studio/terms.html", request.url)));
    }
    if (pathname === "/studio/privacy" || pathname === "/studio/privacy/") {
      return env.ASSETS.fetch(new Request(new URL("/studio/privacy.html", request.url)));
    }

    // 7. Static assets fallback
    return env.ASSETS.fetch(request);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(runIncrementalYouTubeSync(env.DB, env.YOUTUBE_API_KEY, 6));
  },
} satisfies ExportedHandler<Env>;

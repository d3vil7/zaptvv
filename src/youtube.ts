import { DEFAULT_CATALOG } from "./data/defaultCatalog";
import type { VideoItem } from "./types";

export interface ResolvedSource {
  youtubeChannelId: string;
  title: string;
  handle: string;
  thumbnailUrl: string;
  sampleVideos: VideoItem[];
}

export interface ResolvedVideo {
  id: string;
  title: string;
  sourceId: string;
  authorName: string;
  duration: number;
  r: number;
}

/**
 * Extracts an 11-character YouTube video ID from a raw ID or various YouTube URL formats.
 */
export function parseYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const seg = url.pathname.split("/").filter(Boolean)[0] || "";
      if (/^[A-Za-z0-9_-]{11}$/.test(seg)) return seg;
    }
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      const v = url.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        ["embed", "shorts", "live", "v"].includes(parts[0]) &&
        /^[A-Za-z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    // Ignore URL parse error
  }
  return null;
}

/**
 * Parses ISO-8601 duration (e.g. PT1H23M45S) into total seconds.
 */
export function parseIso8601Duration(iso: string): number {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(iso.trim());
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  return hours * 3600 + mins * 60 + secs;
}

/**
 * Extracts a channel ID (UC...) or @handle from user input if present.
 */
export function parseChannelIdentifier(input: string): {
  channelId?: string;
  handle?: string;
  query: string;
} {
  const trimmed = input.trim();
  if (/^UC[A-Za-z0-9_-]{22}$/.test(trimmed)) {
    return { channelId: trimmed, query: trimmed };
  }
  if (/^@[A-Za-z0-9._-]{2,40}$/.test(trimmed)) {
    return { handle: trimmed, query: trimmed.slice(1) };
  }
  try {
    if (trimmed.includes("youtube.com")) {
      const u = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts[0] === "channel" && parts[1] && /^UC[A-Za-z0-9_-]{22}$/.test(parts[1])) {
        return { channelId: parts[1], query: parts[1] };
      }
      if (parts[0] && parts[0].startsWith("@")) {
        return { handle: parts[0], query: parts[0].slice(1) };
      }
    }
  } catch {
    // Ignore
  }
  return { query: trimmed };
}

/**
 * Builds an in-memory index of curated creator sources from the 40 built-in YTCH channels
 * so Studio source search works immediately even without YOUTUBE_API_KEY.
 */
export function searchCuratedCatalogSources(query: string): ResolvedSource[] {
  const q = query.trim().toLowerCase();
  const bySource = new Map<
    string,
    { category: string; videos: VideoItem[] }
  >();

  for (const ch of DEFAULT_CATALOG) {
    for (const v of ch.videos) {
      if (!v.sourceId) continue;
      const existing = bySource.get(v.sourceId);
      if (existing) {
        if (!existing.videos.some((x) => x.id === v.id)) {
          existing.videos.push(v);
        }
      } else {
        bySource.set(v.sourceId, {
          category: ch.name,
          videos: [v],
        });
      }
    }
  }

  const matches: ResolvedSource[] = [];
  for (const [sourceId, data] of bySource.entries()) {
    const label = `${data.category.toUpperCase()} Creator (${sourceId.slice(0, 10)}…)`;
    if (
      !q ||
      data.category.toLowerCase().includes(q) ||
      sourceId.toLowerCase().includes(q)
    ) {
      const firstVid = data.videos[0];
      matches.push({
        youtubeChannelId: sourceId,
        title: label,
        handle: `@${data.category.replace(/[^a-z0-9]+/gi, "")}_${sourceId.slice(2, 7)}`,
        thumbnailUrl: firstVid
          ? `https://i.ytimg.com/vi/${firstVid.id}/hqdefault.jpg`
          : "",
        sampleVideos: data.videos,
      });
    }
    if (matches.length >= 18) break;
  }
  return matches;
}

/**
 * Fetches latest video IDs and titles from YouTube's public Atom RSS feed (zero API key needed).
 */
export async function fetchChannelRssVideos(
  channelId: string
): Promise<Array<{ id: string; title: string }>> {
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId)) return [];
  try {
    const resp = await fetch(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; ZAPTV/1.0)",
        },
      }
    );
    if (!resp.ok) return [];
    const xml = await resp.text();
    const entries = xml.split("<entry>").slice(1);
    const out: Array<{ id: string; title: string }> = [];
    for (const entry of entries) {
      const idMatch = /<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/.exec(entry);
      const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(entry);
      if (idMatch) {
        const rawTitle = (titleMatch ? titleMatch[1] : "")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .trim();
        out.push({ id: idMatch[1], title: rawTitle });
      }
      if (out.length >= 10) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Resolves video title, author, and aspect ratio via YouTube's free public oEmbed endpoint,
 * optionally enriched with exact duration via YouTube Data API v3 if YOUTUBE_API_KEY is configured.
 */
export async function resolveSingleYouTubeVideo(
  videoId: string,
  apiKey?: string,
  fallbackDuration = 900
): Promise<ResolvedVideo | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;

  if (apiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=${encodeURIComponent(
        videoId
      )}&key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(apiUrl);
      if (resp.ok) {
        const data = (await resp.json()) as {
          items?: Array<{
            id: string;
            snippet?: { title?: string; channelId?: string; channelTitle?: string };
            contentDetails?: { duration?: string };
            status?: { embeddable?: boolean };
          }>;
        };
        const item = data.items?.[0];
        if (item && item.status?.embeddable !== false) {
          const dur = parseIso8601Duration(item.contentDetails?.duration || "");
          return {
            id: videoId,
            title: item.snippet?.title || videoId,
            sourceId: item.snippet?.channelId || "",
            authorName: item.snippet?.channelTitle || "",
            duration: dur > 0 ? dur : fallbackDuration,
            r: 1.778,
          };
        }
      }
    } catch {
      // Fallback to oEmbed below
    }
  }

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const resp = await fetch(oembedUrl);
    if (!resp.ok) return null;
    const meta = (await resp.json()) as {
      title?: string;
      author_name?: string;
      author_url?: string;
      width?: number;
      height?: number;
    };
    const ratio =
      meta.width && meta.height && meta.height > 0
        ? Number((meta.width / meta.height).toFixed(3))
        : 1.778;
    let sourceHandle = "";
    if (meta.author_url) {
      try {
        const u = new URL(meta.author_url);
        sourceHandle = u.pathname.split("/").filter(Boolean)[0] || "";
      } catch {
        // Ignore
      }
    }
    return {
      id: videoId,
      title: meta.title || videoId,
      sourceId: sourceHandle || meta.author_name || "",
      authorName: meta.author_name || "",
      duration: Math.max(30, Math.floor(fallbackDuration)),
      r: ratio,
    };
  } catch {
    return null;
  }
}

/**
 * Searches YouTube channels using YouTube Data API v3 (if apiKey provided) + curated fallback.
 */
export async function searchYouTubeSources(
  query: string,
  apiKey?: string
): Promise<ResolvedSource[]> {
  const parsed = parseChannelIdentifier(query);
  const results: ResolvedSource[] = [];

  if (apiKey && query.trim()) {
    try {
      if (parsed.channelId) {
        const chResp = await fetch(
          `https://www.googleapis.com/youtube/v3/channels?part=snippet&id=${encodeURIComponent(
            parsed.channelId
          )}&key=${encodeURIComponent(apiKey)}`
        );
        if (chResp.ok) {
          const chJson = (await chResp.json()) as {
            items?: Array<{
              id: string;
              snippet?: {
                title?: string;
                customUrl?: string;
                thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
              };
            }>;
          };
          for (const item of chJson.items || []) {
            results.push({
              youtubeChannelId: item.id,
              title: item.snippet?.title || item.id,
              handle: item.snippet?.customUrl || `@${item.id.slice(0, 10)}`,
              thumbnailUrl:
                item.snippet?.thumbnails?.medium?.url ||
                item.snippet?.thumbnails?.default?.url ||
                "",
              sampleVideos: [],
            });
          }
        }
      } else if (parsed.handle) {
        const chResp = await fetch(
          `https://www.googleapis.com/youtube/v3/channels?part=snippet&forHandle=${encodeURIComponent(
            parsed.handle
          )}&key=${encodeURIComponent(apiKey)}`
        );
        if (chResp.ok) {
          const chJson = (await chResp.json()) as {
            items?: Array<{
              id: string;
              snippet?: {
                title?: string;
                customUrl?: string;
                thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
              };
            }>;
          };
          for (const item of chJson.items || []) {
            results.push({
              youtubeChannelId: item.id,
              title: item.snippet?.title || item.id,
              handle: item.snippet?.customUrl || parsed.handle,
              thumbnailUrl:
                item.snippet?.thumbnails?.medium?.url ||
                item.snippet?.thumbnails?.default?.url ||
                "",
              sampleVideos: [],
            });
          }
        }
      }

      if (results.length === 0) {
        const sResp = await fetch(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=6&q=${encodeURIComponent(
            parsed.query
          )}&key=${encodeURIComponent(apiKey)}`
        );
        if (sResp.ok) {
          const sJson = (await sResp.json()) as {
            items?: Array<{
              id?: { channelId?: string };
              snippet?: {
                channelId?: string;
                title?: string;
                thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
              };
            }>;
          };
          for (const item of sJson.items || []) {
            const cid = item.id?.channelId || item.snippet?.channelId;
            if (!cid) continue;
            results.push({
              youtubeChannelId: cid,
              title: item.snippet?.title || cid,
              handle: `@${(item.snippet?.title || cid).replace(/\s+/g, "").toLowerCase()}`,
              thumbnailUrl:
                item.snippet?.thumbnails?.medium?.url ||
                item.snippet?.thumbnails?.default?.url ||
                "",
              sampleVideos: [],
            });
          }
        }
      }
    } catch {
      // Fallback below
    }
  }

  // If user pasted a direct UC... channel ID without API key, verify via public RSS feed!
  if (results.length === 0 && parsed.channelId) {
    const rssVids = await fetchChannelRssVideos(parsed.channelId);
    if (rssVids.length > 0) {
      results.push({
        youtubeChannelId: parsed.channelId,
        title: `YouTube Channel (${parsed.channelId.slice(0, 10)}…)`,
        handle: `@${parsed.channelId.slice(0, 12)}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${rssVids[0].id}/hqdefault.jpg`,
        sampleVideos: rssVids.map((rv) => ({
          id: rv.id,
          sourceId: parsed.channelId!,
          title: rv.title,
          duration: 900,
          r: 1.778,
        })),
      });
    }
  }

  const curated = searchCuratedCatalogSources(query);
  for (const c of curated) {
    if (!results.some((r) => r.youtubeChannelId === c.youtubeChannelId)) {
      results.push(c);
    }
  }

  return results.slice(0, 16);
}

/**
 * Fetches embeddable long-form videos for a YouTube channel (UC...) using only 2 quota units
 * (playlistItems.list on UU... uploads playlist + videos.list), falling back to curated/RSS.
 */
export async function fetchVideosForYouTubeChannel(
  youtubeChannelId: string,
  apiKey?: string,
  maxItems = 8
): Promise<VideoItem[]> {
  // 1. If API key is available and channelId starts with UC, use low-quota uploads playlist UU...
  if (apiKey && /^UC[A-Za-z0-9_-]{22}$/.test(youtubeChannelId)) {
    const uploadsPlaylistId = "UU" + youtubeChannelId.slice(2);
    try {
      const plResp = await fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=${Math.min(
          15,
          maxItems * 2
        )}&playlistId=${encodeURIComponent(uploadsPlaylistId)}&key=${encodeURIComponent(
          apiKey
        )}`
      );
      if (plResp.ok) {
        const plJson = (await plResp.json()) as {
          items?: Array<{ contentDetails?: { videoId?: string } }>;
        };
        const ids = (plJson.items || [])
          .map((i) => i.contentDetails?.videoId || "")
          .filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id));

        if (ids.length > 0) {
          const vResp = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=${encodeURIComponent(
              ids.join(",")
            )}&key=${encodeURIComponent(apiKey)}`
          );
          if (vResp.ok) {
            const vJson = (await vResp.json()) as {
              items?: Array<{
                id: string;
                snippet?: { title?: string };
                contentDetails?: { duration?: string };
                status?: { embeddable?: boolean; privacyStatus?: string };
              }>;
            };
            const out: VideoItem[] = [];
            for (const v of vJson.items || []) {
              if (v.status?.embeddable === false) continue;
              const dur = parseIso8601Duration(v.contentDetails?.duration || "");
              // Skip YouTube Shorts (< 90s) and live streams (0s)
              if (dur < 90) continue;
              out.push({
                id: v.id,
                sourceId: youtubeChannelId,
                title: v.snippet?.title || "",
                duration: dur,
                r: 1.778,
              });
              if (out.length >= maxItems) break;
            }
            if (out.length > 0) return out;
          }
        }
      }
    } catch {
      // Fall through to curated / RSS fallback
    }
  }

  // 2. Check built-in curated catalog videos for this sourceId (exact known durations!)
  const curatedMatches: VideoItem[] = [];
  for (const ch of DEFAULT_CATALOG) {
    for (const v of ch.videos) {
      if (v.sourceId === youtubeChannelId && !curatedMatches.some((x) => x.id === v.id)) {
        curatedMatches.push(v);
      }
    }
  }
  if (curatedMatches.length > 0) {
    return curatedMatches.slice(0, maxItems);
  }

  // 3. Fallback to public YouTube RSS feed
  const rssVids = await fetchChannelRssVideos(youtubeChannelId);
  return rssVids.slice(0, maxItems).map((rv) => ({
    id: rv.id,
    sourceId: youtubeChannelId,
    title: rv.title,
    duration: 900,
    r: 1.778,
  }));
}

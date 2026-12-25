import { encodeYtchVideoId } from "./crypto";
import type {
  CatalogChannel,
  VideoItem,
  WireChannelSchedule,
  WireScheduleMap,
  WireScheduledVideo,
} from "./types";

/**
 * FNV-1a 32-bit string hash for deterministic cycle seeding.
 */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Fast Mulberry32 seeded PRNG returning [0, 1).
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically permutes a canonical video list for a specific (channelId, cycleIndex).
 * Time-invariant: any edge node at any moment gets the exact same permutation for a cycle.
 */
function permuteForCycle(
  channelId: string,
  cycleIndex: number,
  canonicalVideos: VideoItem[]
): VideoItem[] {
  const copy = canonicalVideos.slice();
  if (copy.length <= 1) return copy;
  const rng = mulberry32(fnv1a32(`${channelId}:${cycleIndex}`));
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Builds a rolling, globally wall-clock-synchronized schedule window for one channel.
 * Every viewer tuning in at `nowSec` lands on the exact same video and playback offset.
 */
export function buildChannelSchedule(
  channel: CatalogChannel,
  nowSec: number,
  windowSize = 6
): WireChannelSchedule {
  const valid = channel.videos
    .filter(
      (v) =>
        /^[A-Za-z0-9_-]{11}$/.test(v.id) &&
        Number.isFinite(v.duration) &&
        v.duration > 0
    )
    .map((v) => ({
      ...v,
      duration: Math.max(15, Math.floor(v.duration)),
      r: Number.isFinite(v.r) && v.r > 0 ? Number(v.r) : 1.778,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  if (valid.length === 0) {
    return {
      id: channel.id,
      name: channel.name,
      timeNow: nowSec,
      videos: {},
    };
  }

  const totalCycleDuration = valid.reduce((sum, v) => sum + v.duration, 0);
  const currentCycleIndex = Math.floor(nowSec / totalCycleDuration);
  const currentCycleStart = currentCycleIndex * totalCycleDuration;

  const cycleVideos = permuteForCycle(channel.id, currentCycleIndex, valid);

  let cursor = currentCycleStart;
  let activeIdx = 0;
  let activePlayAt = currentCycleStart;

  for (let i = 0; i < cycleVideos.length; i++) {
    const dur = cycleVideos[i].duration;
    if (nowSec >= cursor && nowSec < cursor + dur) {
      activeIdx = i;
      activePlayAt = cursor;
      break;
    }
    cursor += dur;
  }

  const scheduled: Record<string, WireScheduledVideo> = {};
  const count = Math.max(2, Math.min(windowSize, Math.max(valid.length, 4)));

  let cIdx = currentCycleIndex;
  let list = cycleVideos;
  let idxInCycle = activeIdx;
  let nextPlayAt = activePlayAt;

  for (let slot = 1; slot <= count; slot++) {
    if (idxInCycle >= list.length) {
      cIdx += 1;
      list = permuteForCycle(channel.id, cIdx, valid);
      idxInCycle = 0;
    }
    const item = list[idxInCycle];
    const wireItem: WireScheduledVideo = {
      id: encodeYtchVideoId(item.id),
      sourceId: item.sourceId || "",
      playAt: nextPlayAt,
      duration: item.duration,
      r: item.r,
    };
    if (item.title) {
      wireItem.title = item.title;
    }
    scheduled[String(slot)] = wireItem;
    nextPlayAt += item.duration;
    idxInCycle += 1;
  }

  return {
    id: channel.id,
    name: channel.name,
    timeNow: nowSec,
    videos: scheduled,
  };
}

/**
 * Builds the complete YTCH wire schedule object keyed "1".."N".
 */
export function buildWireSchedule(
  channels: CatalogChannel[],
  nowSec = Math.floor(Date.now() / 1000)
): WireScheduleMap {
  const sorted = channels
    .slice()
    .sort((a, b) => a.channelNumber - b.channelNumber);
  const result: WireScheduleMap = {};
  let seq = 1;
  for (const ch of sorted) {
    if (ch.videos.length === 0) continue;
    result[String(seq)] = buildChannelSchedule(ch, nowSec);
    seq += 1;
  }
  return result;
}

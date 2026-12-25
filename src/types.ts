export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  YOUTUBE_API_KEY?: string;
  ADMIN_SYNC_TOKEN?: string;
  INVITE_REQUIRED?: string;
  SCHEDULE_CACHE_SECONDS?: string;
}

export interface VideoItem {
  id: string; // 11-char YouTube video ID
  sourceId: string; // YouTube channel ID (UC...) or creator handle
  title?: string;
  duration: number; // duration in seconds
  r: number; // aspect ratio (e.g. 1.778 for 16:9, 1.333 for 4:3)
}

export interface CatalogChannel {
  channelNumber: number;
  id: string;
  name: string;
  videos: VideoItem[];
}

export interface WireScheduledVideo {
  id: string; // 22-char XOR-encoded hex string matching ytch.tv client format
  sourceId: string;
  playAt: number;
  duration: number;
  r: number;
  title?: string;
}

export interface WireChannelSchedule {
  id: string;
  name: string;
  timeNow: number;
  videos: Record<string, WireScheduledVideo>;
}

export type WireScheduleMap = Record<string, WireChannelSchedule>;

export interface UserRow {
  id: string;
  handle: string;
  email: string;
  password_hash: string;
  display_name: string;
  created_at: number;
}

export interface UserChannelRow {
  id: string;
  user_id: string;
  channel_number: number;
  name: string;
  gradient: string;
  aspect_ratio: number;
  created_at: number;
}

export interface ChannelSourceRow {
  id: string;
  channel_id: string;
  youtube_channel_id: string;
  title: string;
  handle: string;
  thumbnail_url: string;
  created_at: number;
}

export interface ChannelVideoRow {
  id: string;
  channel_id: string;
  youtube_video_id: string;
  source_id: string;
  title: string;
  duration: number;
  aspect_ratio: number;
  created_at: number;
}

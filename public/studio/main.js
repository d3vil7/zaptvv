/* ZAPTV Studio Frontend - Custom Synchronized TV Channel Builder */

let currentUser = null;
let studioConfig = { inviteRequired: false, hasYouTubeApiKey: false };
let userChannels = [];
let userInvites = [];
let activeChannel = null;
let editingChannelId = null;
let currentView = "auth";

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${m}:${String(rem).padStart(2, "0")}`;
}

async function apiFetch(path, options = {}) {
  const resp = await fetch(`/api/studio${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

function showError(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!msg) {
    el.style.display = "none";
    el.textContent = "";
  } else {
    el.textContent = msg;
    el.style.display = "block";
  }
}

window.openApp = function (viewName) {
  currentView = viewName;
  document.querySelectorAll(".app").forEach((el) => {
    el.style.display = "none";
  });

  const nav = document.getElementById("studio-nav");
  if (viewName === "auth") {
    document.getElementById("view-auth").style.display = "block";
    nav.style.display = "none";
    return;
  }

  nav.style.display = "block";
  document.querySelectorAll(".nav .item").forEach((el) => {
    el.classList.remove("item-selected");
  });

  if (viewName === "channels") {
    document.getElementById("view-channels").style.display = "block";
    document.getElementById("nav-channels").classList.add("item-selected");
    loadChannels();
  } else if (viewName === "channel-detail") {
    document.getElementById("view-channel-detail").style.display = "block";
    document.getElementById("nav-channels").classList.add("item-selected");
  } else if (viewName === "analytics") {
    document.getElementById("view-analytics").style.display = "block";
    document.getElementById("nav-analytics").classList.add("item-selected");
    loadOverview();
  } else if (viewName === "profile") {
    document.getElementById("view-profile").style.display = "block";
    document.getElementById("nav-profile").classList.add("item-selected");
    renderProfile();
  }
};

window.toggleAuthForm = function (mode) {
  showError("login-error", "");
  showError("signup-error", "");
  document.getElementById("auth-login-box").style.display =
    mode === "login" ? "flex" : "none";
  document.getElementById("auth-signup-box").style.display =
    mode === "signup" ? "flex" : "none";
};

async function initSession() {
  try {
    const data = await apiFetch("/session");
    studioConfig.inviteRequired = Boolean(data.inviteRequired);
    studioConfig.hasYouTubeApiKey = Boolean(data.hasYouTubeApiKey);
    document.getElementById("signup-invite-row").style.display =
      studioConfig.inviteRequired ? "flex" : "none";

    const hint = document.getElementById("source-search-hint");
    if (hint) {
      hint.textContent = studioConfig.hasYouTubeApiKey
        ? "Search any YouTube channel live via YouTube Data API v3, or pick curated creators."
        : "Browse curated ZAPTV creators or paste any UC... YouTube Channel ID (RSS sync).";
    }

    if (data.authenticated && data.user) {
      currentUser = data.user;
      userInvites = data.invites || [];
      updateHandleLinks();
      openApp("channels");
    } else {
      currentUser = null;
      openApp("auth");
    }
  } catch {
    openApp("auth");
  }
}

function updateHandleLinks() {
  if (!currentUser) return;
  const sub = document.getElementById("channels-handle-subtitle");
  if (sub) sub.textContent = `${location.origin}/@${currentUser.handle}`;
  const topLink = document.getElementById("watch-live-top");
  if (topLink) topLink.href = `/@${currentUser.handle}`;
}

window.watchMyBroadcast = function () {
  if (!currentUser) return;
  window.open(`/@${currentUser.handle}`, "_blank");
};

window.handleLogin = async function () {
  showError("login-error", "");
  const username = document.getElementById("login-username").value.trim();
  const password = document.getElementById("login-password").value;
  const btn = document.getElementById("btn-login");
  btn.disabled = true;
  try {
    await apiFetch("/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    await initSession();
  } catch (err) {
    showError("login-error", err.message);
  } finally {
    btn.disabled = false;
  }
};

window.handleSignup = async function () {
  showError("signup-error", "");
  const handle = document.getElementById("signup-handle").value.trim();
  const email = document.getElementById("signup-email").value.trim();
  const password = document.getElementById("signup-password").value;
  const inviteCode = document.getElementById("signup-invite").value.trim();
  const btn = document.getElementById("btn-signup");
  btn.disabled = true;
  try {
    await apiFetch("/signup", {
      method: "POST",
      body: JSON.stringify({ handle, email, password, inviteCode }),
    });
    await initSession();
  } catch (err) {
    showError("signup-error", err.message);
  } finally {
    btn.disabled = false;
  }
};

window.handleLogout = async function () {
  await apiFetch("/logout", { method: "POST" }).catch(() => {});
  currentUser = null;
  openApp("auth");
};

async function loadChannels() {
  const grid = document.getElementById("channels-grid");
  try {
    const data = await apiFetch("/channels");
    userChannels = data.channels || [];
    if (userChannels.length === 0) {
      grid.style.display = "block";
      grid.innerHTML = `<div class="note">
        <div style="font-weight: 700; color: #222; margin-bottom: 0.4rem;">No channels yet</div>
        <div>Tap the <strong>+</strong> button below to create your first synchronized TV channel.</div>
      </div>`;
      return;
    }
    grid.style.display = "grid";
    grid.innerHTML = userChannels
      .map((ch) => {
        const num = Number(ch.channel_number);
        const pad = num < 10 ? `0${num}` : String(num);
        const vCount = Number(ch.video_count || 0);
        return `<div class="channel-card" style="background: ${esc(ch.gradient)};" onclick="openChannelDetail('${esc(ch.id)}')">
          <div class="top-row">
            <span class="ch-badge">CH ${pad}</span>
            <img src="/studio/icons/tv.svg" alt="" style="width: 1.1rem; opacity: 0.65;">
          </div>
          <div>
            <div class="title">${esc(ch.name)}</div>
            <div class="meta">${vCount} video${vCount === 1 ? "" : "s"} ${vCount === 0 ? "• off air" : "• on air"}</div>
          </div>
        </div>`;
      })
      .join("");
  } catch (err) {
    grid.innerHTML = `<div class="note">${esc(err.message)}</div>`;
  }
}

window.openChannelDetail = async function (channelId) {
  try {
    const data = await apiFetch(`/channels/${encodeURIComponent(channelId)}`);
    activeChannel = data.channel;
    const num = Number(activeChannel.channel_number);
    const pad = num < 10 ? `0${num}` : String(num);
    document.getElementById("detail-channel-title").textContent =
      `CH ${pad} • ${activeChannel.name}`;
    renderChannelDetailLists(data.sources || [], data.videos || []);
    openApp("channel-detail");
  } catch (err) {
    alert(err.message);
  }
};

function renderChannelDetailLists(sources, videos) {
  document.getElementById("detail-source-count").textContent = String(sources.length);
  document.getElementById("detail-video-count").textContent = String(videos.length);

  const sEl = document.getElementById("detail-sources-list");
  if (sources.length === 0) {
    sEl.innerHTML = `<div class="note" style="padding: 1.1rem;">No creator sources attached yet.</div>`;
  } else {
    sEl.innerHTML = sources
      .map(
        (s) => `<div class="source">
          <div class="thumbnail">
            ${s.thumbnail_url ? `<img src="${esc(s.thumbnail_url)}" alt="">` : ""}
          </div>
          <div class="info">
            <div class="title">${esc(s.title)}</div>
            <div class="handle">${esc(s.handle || s.youtube_channel_id)}</div>
          </div>
          <button type="button" class="action-btn button-secondary" onclick="removeSource('${esc(s.id)}')">Remove</button>
        </div>`
      )
      .join("");
  }

  const vEl = document.getElementById("detail-videos-list");
  if (videos.length === 0) {
    vEl.innerHTML = `<div class="note" style="padding: 1.1rem;">Add a Creator Source or Video URL to put this channel on the air.</div>`;
  } else {
    vEl.innerHTML = videos
      .map(
        (v) => `<div class="source">
          <div class="thumbnail thumb-rect">
            <img src="https://i.ytimg.com/vi/${esc(v.youtube_video_id)}/mqdefault.jpg" alt="">
          </div>
          <div class="info">
            <div class="title">${esc(v.title || v.youtube_video_id)}</div>
            <div class="handle">${esc(v.youtube_video_id)} • ${formatDuration(v.duration)}</div>
          </div>
          <button type="button" class="action-btn button-secondary" onclick="removeVideo('${esc(v.id)}')">Delete</button>
        </div>`
      )
      .join("");
  }
}

window.toggleChannelMenu = function (e) {
  e.stopPropagation();
  document.getElementById("channel-menu").classList.toggle("channel-menu-show");
};

document.addEventListener("click", () => {
  const menu = document.getElementById("channel-menu");
  if (menu) menu.classList.remove("channel-menu-show");
});

window.handlePlusButton = function () {
  if (currentView === "channel-detail" && activeChannel) {
    openAddSourceModal();
  } else {
    openCreateChannelModal();
  }
};

window.openModal = function (id) {
  document.getElementById(id).style.display = "block";
};

window.closeModal = function (id) {
  document.getElementById(id).style.display = "none";
};

window.openCreateChannelModal = function () {
  editingChannelId = null;
  showError("modal-channel-error", "");
  document.getElementById("modal-channel-heading").textContent = "New Channel";
  document.getElementById("btn-save-channel").textContent = "Create Channel";
  document.getElementById("input-channel-name").value = "";
  document.getElementById("input-channel-ratio").value = "1.778";
  openModal("modal-channel");
};

window.openRenameChannelModal = function () {
  if (!activeChannel) return;
  editingChannelId = activeChannel.id;
  showError("modal-channel-error", "");
  document.getElementById("modal-channel-heading").textContent = "Edit Channel";
  document.getElementById("btn-save-channel").textContent = "Save Changes";
  document.getElementById("input-channel-name").value = activeChannel.name;
  document.getElementById("input-channel-ratio").value =
    Number(activeChannel.aspect_ratio) === 1.333 ? "1.333" : "1.778";
  openModal("modal-channel");
};

window.submitChannelModal = async function () {
  showError("modal-channel-error", "");
  const name = document.getElementById("input-channel-name").value.trim();
  const aspectRatio = Number(document.getElementById("input-channel-ratio").value);
  const btn = document.getElementById("btn-save-channel");
  btn.disabled = true;
  try {
    if (editingChannelId) {
      await apiFetch(`/channels/${encodeURIComponent(editingChannelId)}`, {
        method: "PATCH",
        body: JSON.stringify({ name, aspectRatio }),
      });
      closeModal("modal-channel");
      await openChannelDetail(editingChannelId);
    } else {
      const res = await apiFetch("/channels", {
        method: "POST",
        body: JSON.stringify({ name, aspectRatio }),
      });
      closeModal("modal-channel");
      await openChannelDetail(res.channel.id);
    }
  } catch (err) {
    showError("modal-channel-error", err.message);
  } finally {
    btn.disabled = false;
  }
};

window.handleDeleteChannel = async function () {
  if (!activeChannel) return;
  if (!confirm(`Delete channel "${activeChannel.name}"?`)) return;
  try {
    await apiFetch(`/channels/${encodeURIComponent(activeChannel.id)}`, {
      method: "DELETE",
    });
    activeChannel = null;
    openApp("channels");
  } catch (err) {
    alert(err.message);
  }
};

window.openAddSourceModal = function () {
  document.getElementById("input-source-query").value = "";
  openModal("modal-source");
  searchSources();
};

let lastSourceSearchResults = [];

window.searchSources = async function () {
  const q = document.getElementById("input-source-query").value.trim();
  const container = document.getElementById("source-search-results");
  container.innerHTML = `<div class="subnote" style="text-align: center; padding: 1rem;">Searching sources…</div>`;
  try {
    const data = await apiFetch(`/sources/search?q=${encodeURIComponent(q)}`);
    lastSourceSearchResults = data.results || [];
    if (lastSourceSearchResults.length === 0) {
      container.innerHTML = `<div class="subnote" style="text-align: center; padding: 1rem;">No matching sources found. Try a category like "science", "music", or paste a UC... channel ID.</div>`;
      return;
    }
    container.innerHTML = lastSourceSearchResults
      .map(
        (item, idx) => `<div class="source">
          <div class="thumbnail">
            ${item.thumbnailUrl ? `<img src="${esc(item.thumbnailUrl)}" alt="">` : ""}
          </div>
          <div class="info">
            <div class="title">${esc(item.title)}</div>
            <div class="handle">${esc(item.handle || item.youtubeChannelId)}</div>
          </div>
          <button type="button" class="action-btn" onclick="attachSourceByIndex(${idx}, this)">+ Add</button>
        </div>`
      )
      .join("");
  } catch (err) {
    container.innerHTML = `<div class="subnote" style="color: var(--red);">${esc(err.message)}</div>`;
  }
};

window.attachSourceByIndex = async function (idx, btn) {
  if (!activeChannel) return;
  const item = lastSourceSearchResults[idx];
  if (!item) return;
  btn.disabled = true;
  btn.textContent = "Adding…";
  try {
    const data = await apiFetch(
      `/channels/${encodeURIComponent(activeChannel.id)}/sources`,
      {
        method: "POST",
        body: JSON.stringify({
          youtubeChannelId: item.youtubeChannelId,
          title: item.title,
          handle: item.handle,
          thumbnailUrl: item.thumbnailUrl,
        }),
      }
    );
    renderChannelDetailLists(data.sources || [], data.videos || []);
    btn.textContent = "Added";
  } catch (err) {
    alert(err.message);
    btn.disabled = false;
    btn.textContent = "+ Add";
  }
};

window.removeSource = async function (sourceRowId) {
  if (!activeChannel) return;
  try {
    const data = await apiFetch(
      `/channels/${encodeURIComponent(activeChannel.id)}/sources/${encodeURIComponent(sourceRowId)}`,
      { method: "DELETE" }
    );
    renderChannelDetailLists(data.sources || [], data.videos || []);
  } catch (err) {
    alert(err.message);
  }
};

// Zero-API-key client-side YouTube IFrame duration probe
let ytApiLoaded = false;
function ensureYtIframeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  return new Promise((resolve) => {
    if (!ytApiLoaded) {
      ytApiLoaded = true;
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      if (prev) prev();
      resolve();
    };
    setTimeout(resolve, 3000);
  });
}

function extractVideoIdClient(input) {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    if (u.hostname.includes("youtu.be")) {
      return u.pathname.split("/").filter(Boolean)[0] || null;
    }
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length >= 2) return parts[1];
  } catch {
    // Ignore
  }
  return null;
}

async function probeVideoDurationInBrowser(videoId) {
  await ensureYtIframeApi();
  if (!window.YT || !window.YT.Player) return null;
  return new Promise((resolve) => {
    const host = document.getElementById("yt-duration-probe");
    const el = document.createElement("div");
    host.innerHTML = "";
    host.appendChild(el);
    let settled = false;
    let probePlayer = null;
    const finish = (dur) => {
      if (settled) return;
      settled = true;
      try {
        if (probePlayer && probePlayer.destroy) probePlayer.destroy();
      } catch {
        // Ignore
      }
      host.innerHTML = "";
      resolve(dur);
    };
    const timer = setTimeout(() => finish(null), 4000);
    try {
      probePlayer = new YT.Player(el, {
        videoId,
        width: 1,
        height: 1,
        playerVars: { autoplay: 0, controls: 0, mute: 1 },
        events: {
          onReady: (ev) => {
            clearTimeout(timer);
            const d = Math.floor(Number(ev.target.getDuration()) || 0);
            finish(d > 0 ? d : null);
          },
          onError: () => {
            clearTimeout(timer);
            finish(null);
          },
        },
      });
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

window.openAddVideoModal = function () {
  showError("modal-video-error", "");
  document.getElementById("input-video-url").value = "";
  document.getElementById("input-video-duration").value = "";
  openModal("modal-video");
};

window.submitAddVideo = async function () {
  if (!activeChannel) return;
  showError("modal-video-error", "");
  const videoUrlOrId = document.getElementById("input-video-url").value.trim();
  const manualDur = Number(document.getElementById("input-video-duration").value);
  const btn = document.getElementById("btn-add-video");
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = "Resolving metadata…";

  try {
    let duration = Number.isFinite(manualDur) && manualDur >= 15 ? manualDur : undefined;
    if (!duration && !studioConfig.hasYouTubeApiKey) {
      const vid = extractVideoIdClient(videoUrlOrId);
      if (vid) {
        const probed = await probeVideoDurationInBrowser(vid);
        if (probed && probed >= 15) duration = probed;
      }
    }

    const data = await apiFetch(
      `/channels/${encodeURIComponent(activeChannel.id)}/videos`,
      {
        method: "POST",
        body: JSON.stringify({ videoUrlOrId, duration }),
      }
    );
    renderChannelDetailLists(
      document.querySelectorAll("#detail-sources-list .source").length
        ? (await apiFetch(`/channels/${encodeURIComponent(activeChannel.id)}`)).sources
        : [],
      data.videos || []
    );
    closeModal("modal-video");
  } catch (err) {
    showError("modal-video-error", err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
};

window.removeVideo = async function (videoRowId) {
  if (!activeChannel) return;
  try {
    const detail = await apiFetch(
      `/channels/${encodeURIComponent(activeChannel.id)}/videos/${encodeURIComponent(videoRowId)}`,
      { method: "DELETE" }
    );
    const full = await apiFetch(`/channels/${encodeURIComponent(activeChannel.id)}`);
    renderChannelDetailLists(full.sources || [], detail.videos || []);
  } catch (err) {
    alert(err.message);
  }
};

async function loadOverview() {
  if (!currentUser) return;
  const statsEl = document.getElementById("overview-stats");
  const onAirEl = document.getElementById("on-air-list");
  try {
    const [chData, schedResp] = await Promise.all([
      apiFetch("/channels"),
      fetch(`/studio/api/schedule/list.php?handle=${encodeURIComponent(currentUser.handle)}`).then((r) =>
        r.json()
      ),
    ]);
    const channels = chData.channels || [];
    const totalVids = channels.reduce((s, c) => s + Number(c.video_count || 0), 0);
    const activeCount = channels.filter((c) => Number(c.video_count || 0) > 0).length;

    statsEl.innerHTML = `
      <div class="stat-card"><div class="num">${channels.length}</div><div class="lbl">Channels</div></div>
      <div class="stat-card"><div class="num">${activeCount}</div><div class="lbl">On Air</div></div>
      <div class="stat-card"><div class="num">${totalVids}</div><div class="lbl">Videos</div></div>
    `;

    if (!schedResp || schedResp.error) {
      onAirEl.innerHTML = `<div class="note">${esc(schedResp?.error || "No channels currently airing.")}</div>`;
      return;
    }

    const keys = Object.keys(schedResp).sort((a, b) => Number(a) - Number(b));
    onAirEl.innerHTML = keys
      .map((k) => {
        const ch = schedResp[k];
        const firstSlot = ch.videos?.["1"];
        const pad = Number(k) < 10 ? `0${k}` : k;
        const elapsed = firstSlot ? Math.max(0, ch.timeNow - firstSlot.playAt) : 0;
        return `<div class="source">
          <div class="info">
            <div class="title">CH ${pad} • ${esc(ch.name.toUpperCase())}</div>
            <div class="handle">${
              firstSlot
                ? `Live at ${formatDuration(elapsed)} / ${formatDuration(firstSlot.duration)}${firstSlot.title ? " — " + esc(firstSlot.title) : ""}`
                : "Standby"
            }</div>
          </div>
          <a class="pill-link" href="/@${esc(currentUser.handle)}" target="_blank" rel="noopener">Tune In</a>
        </div>`;
      })
      .join("");
  } catch (err) {
    onAirEl.innerHTML = `<div class="note">${esc(err.message)}</div>`;
  }
}

function renderProfile() {
  if (!currentUser) return;
  document.getElementById("profile-public-url").textContent =
    `${location.origin}/@${currentUser.handle}`;
  document.getElementById("profile-display-name").value =
    currentUser.displayName || currentUser.handle;
  document.getElementById("profile-new-password").value = "";

  const invEl = document.getElementById("profile-invites-list");
  if (!userInvites.length) {
    invEl.innerHTML = `<div class="subnote">No invite codes generated yet.</div>`;
  } else {
    invEl.innerHTML = userInvites
      .map(
        (inv) => `<div class="invite">
          <code style="font-size: 0.82rem;">${esc(inv.code)}</code>
          <span class="subnote">${inv.used_by ? "Used" : "Available"}</span>
        </div>`
      )
      .join("");
  }
}

window.copyPublicUrl = async function (btn) {
  if (!currentUser) return;
  const url = `${location.origin}/@${currentUser.handle}`;
  try {
    await navigator.clipboard.writeText(url);
    btn.textContent = "COPIED";
    setTimeout(() => {
      btn.textContent = "COPY";
    }, 1400);
  } catch {
    alert(url);
  }
};

window.handleSaveProfile = async function (btn) {
  const displayName = document.getElementById("profile-display-name").value.trim();
  const newPassword = document.getElementById("profile-new-password").value;
  btn.disabled = true;
  try {
    const res = await apiFetch("/profile", {
      method: "POST",
      body: JSON.stringify({ displayName, newPassword }),
    });
    currentUser.displayName = res.displayName;
    document.getElementById("profile-new-password").value = "";
    btn.textContent = "Saved!";
    setTimeout(() => {
      btn.textContent = "Save Changes";
    }, 1400);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
};

window.handleGenerateInvite = async function () {
  try {
    const res = await apiFetch("/invites", { method: "POST" });
    userInvites.unshift({ code: res.code, used_by: null });
    renderProfile();
  } catch (err) {
    alert(err.message);
  }
};

initSession();

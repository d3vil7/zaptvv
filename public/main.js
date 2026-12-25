/* ZAPTV Player - 24/7 Synchronized Internet Television */

const YTCH_XOR_KEY = "6X93>._R`a]<W&UVrZ+fuX1Q";
const YTCH_XOR_BYTE = Array.from(YTCH_XOR_KEY)
  .map((c) => c.charCodeAt(0))
  .reduce((a, b) => a ^ b, 0);

function decodeVideoId(encoded) {
  if (typeof encoded === "string" && /^[0-9a-fA-F]{22}$/.test(encoded)) {
    return encoded
      .match(/.{1,2}/g)
      .map((hex) => String.fromCharCode(parseInt(hex, 16) ^ YTCH_XOR_BYTE))
      .join("");
  }
  return encoded;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// DOM References
const channelNameEl = document.querySelector(".channel-name");
const muteIcon = document.querySelector(".muteIcon");
const control = document.querySelector(".control");
const controlT1 = document.querySelector(".control .t-1");
const controlT2 = document.querySelector(".control .t-2");
const powerScreen = document.querySelector(".power-screen");
const smpteScreen = document.getElementById("smpte");
const staticCanvas = document.getElementById("static-noise");
const volumeStepsEl = document.getElementById("volume-steps");
const volumeTextEl = document.getElementById("volume-text");
const volumeBarsEl = document.getElementById("volume-bars");
const info = document.querySelector(".info");
const guide = document.querySelector(".guide");
const videoIdTextEl = document.querySelector(".videoIdElement .text");
const videoIdBoxEl = document.querySelector(".videoIdElement");
const channelNamesDiv = document.querySelector(".guide .wrapper .content");
const displayChannelNameCheckbox = document.querySelector("#display-channel-name-checkbox");
const showTitleCheckbox = document.querySelector("#show-title-checkbox");
const showCaptionsCheckbox = document.querySelector("#show-captions-checkbox");
const showStaticCheckbox = document.querySelector("#show-static-checkbox");
const subtitleLangSelect = document.getElementById("subtitle-lang-select");
const subtitleSizeSelect = document.getElementById("subtitle-size-select");
const settingsSubtitleStatus = document.getElementById("settings-subtitle-status");
const remoteCcBtn = document.getElementById("remote-cc-btn");
const remoteLangBtn = document.getElementById("remote-lang-btn");
const remoteLangText = document.getElementById("remote-lang-text");
const ccPopover = document.getElementById("cc-popover");
const popoverCcToggle = document.getElementById("popover-cc-toggle");
const popoverSubtitleStatus = document.getElementById("popover-subtitle-status");
const popoverLangList = document.getElementById("popover-lang-list");
const popoverSizeBtns = document.getElementById("popover-size-btns");
const notifyNewChannel = document.querySelector(".notify-new-channel");

const SUBTITLE_LANGUAGES = [
  { code: "auto", label: "原声默认 (Original)", short: "AUTO", ytName: "Original" },
  { code: "zh-Hans", label: "简体中文", short: "中文", ytName: "Chinese (Simplified)" },
  { code: "zh-Hant", label: "繁體中文", short: "繁中", ytName: "Chinese (Traditional)" },
  { code: "en", label: "English", short: "EN", ytName: "English" },
  { code: "ja", label: "日本語", short: "日本語", ytName: "Japanese" },
  { code: "ko", label: "한국어", short: "한국어", ytName: "Korean" },
  { code: "es", label: "Español", short: "ES", ytName: "Spanish" },
  { code: "fr", label: "Français", short: "FR", ytName: "French" },
  { code: "de", label: "Deutsch", short: "DE", ytName: "German" },
  { code: "ru", label: "Русский", short: "RU", ytName: "Russian" },
  { code: "pt", label: "Português", short: "PT", ytName: "Portuguese" },
  { code: "ar", label: "العربية", short: "AR", ytName: "Arabic" },
];
const broadcastSourceLabel = document.getElementById("broadcast-source-label");
const networkSwitchLink = document.getElementById("network-switch-link");

// Determine if watching official 40-channel TV or a custom /@handle broadcast
const activeHandle = (() => {
  const parts = location.pathname.split("/@");
  if (parts.length > 1 && parts[1]) {
    return parts[1].replace(/\/+$/, "").trim();
  }
  return null;
})();

const storagePrefix = activeHandle ? `handle_${activeHandle.toLowerCase()}_` : "";

if (activeHandle) {
  document.title = `@${activeHandle} • ZAPTV`;
  if (broadcastSourceLabel) {
    broadcastSourceLabel.textContent = `Custom Broadcast: @${activeHandle}`;
  }
  if (networkSwitchLink) {
    networkSwitchLink.href = "/";
    networkSwitchLink.textContent = "Back to Official 40 Channels";
  }
}

// Player & UI State
let player = null;
let playingNow = "";
let playingNowOrder = "1";
let startAt = 0;
let vids = {};
let volume = 70;
let channelNumber = 1;
let lastChannelNumber = 1;
let timeOffset = 0;
let erroredVideoIds = new Set();

let channelNameFadeoutTimer = null;
let controllerFadeoutTimer = null;
let numberInputTimer = null;
let channelNameInvalidTimer = null;
let volumeFadeTimer = null;
let staticAnimFrame = null;
let captionRetryTimer = null;

let isMin = false;
let isMuted = true;
let isOn = true;
let showInfo = false;
let showGuide = false;
let showCcPopover = false;
let detectedCaptionTracks = [];
let subtitleStatusMessage = "Subtitles off";
let captionRetryCount = 0;
let isControlSwipe = false;
let didDragControl = false;
let keyBindSet = false;
let touchStartX = 0;
let touchMoveX = 0;
let controlCurrPos = 0;
let distanceMoved = 0;
let channelNumberInput = "";

// Initialize persisted preferences
displayChannelNameCheckbox.checked = localStorage.getItem("displayChannelName") == "1";
showCaptionsCheckbox.checked = localStorage.getItem("showCaptions") == "1";
showTitleCheckbox.checked = localStorage.getItem("showTitle") == "1";

if (localStorage.getItem("showStatic") === null) {
  localStorage.setItem("showStatic", "1");
}
showStaticCheckbox.checked = localStorage.getItem("showStatic") == "1";

function detectDefaultSubtitleLang() {
  const nav = (navigator.language || "").toLowerCase();
  if (nav.startsWith("zh-tw") || nav.startsWith("zh-hk") || nav.startsWith("zh-hant")) {
    return "zh-Hant";
  }
  if (nav.startsWith("zh")) {
    return "zh-Hans";
  }
  const base = nav.split("-")[0];
  const matched = SUBTITLE_LANGUAGES.find((l) => l.code.toLowerCase() === base);
  return matched ? matched.code : "zh-Hans";
}

if (localStorage.getItem("subtitleLang") === null) {
  localStorage.setItem("subtitleLang", detectDefaultSubtitleLang());
}
if (localStorage.getItem("subtitleFontSize") === null) {
  localStorage.setItem("subtitleFontSize", "0");
}

let subtitleLang = localStorage.getItem("subtitleLang") || "zh-Hans";
let subtitleFontSize = Number(localStorage.getItem("subtitleFontSize") || "0");
if (!Number.isFinite(subtitleFontSize) || subtitleFontSize < -1 || subtitleFontSize > 2) {
  subtitleFontSize = 0;
}

function getSubtitleLangMeta(code) {
  const preset = SUBTITLE_LANGUAGES.find(
    (l) => l.code.toLowerCase() === String(code || "").toLowerCase()
  );
  if (preset) return preset;
  const native = detectedCaptionTracks.find(
    (t) => String(t.languageCode || "").toLowerCase() === String(code || "").toLowerCase()
  );
  if (native) {
    const lbl = native.displayName || native.languageName || native.languageCode;
    return {
      code: native.languageCode,
      label: lbl,
      short: String(native.languageCode).toUpperCase().slice(0, 5),
      ytName: native.languageName || lbl,
    };
  }
  return {
    code: code || "auto",
    label: code || "Auto",
    short: String(code || "AUTO").toUpperCase().slice(0, 5),
    ytName: code || "Original",
  };
}

function findMatchingNativeTrack(tracks, targetCode) {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  if (!targetCode || targetCode === "auto") {
    return tracks.find((t) => t.is_default) || tracks[0];
  }
  const lc = targetCode.toLowerCase();
  const exact = tracks.find((t) => String(t.languageCode || "").toLowerCase() === lc);
  if (exact) return exact;

  if (lc === "zh-hans") {
    return (
      tracks.find((t) => {
        const c = String(t.languageCode || "").toLowerCase();
        return c === "zh-cn" || c === "zh-sg" || c === "zh";
      }) || null
    );
  }
  if (lc === "zh-hant") {
    return (
      tracks.find((t) => {
        const c = String(t.languageCode || "").toLowerCase();
        return c === "zh-tw" || c === "zh-hk" || c === "zh-mo";
      }) || null
    );
  }

  const base = lc.split("-")[0];
  return (
    tracks.find((t) => {
      const c = String(t.languageCode || "").toLowerCase();
      return c === base || c.startsWith(`${base}-`);
    }) || null
  );
}

function buildCombinedLanguageOptions() {
  const options = SUBTITLE_LANGUAGES.map((item) => {
    const nativeMatch =
      item.code === "auto"
        ? detectedCaptionTracks[0] || null
        : findMatchingNativeTrack(detectedCaptionTracks, item.code);
    let badge = "";
    if (item.code === "auto") {
      badge = nativeMatch ? String(nativeMatch.languageCode || "CC").toUpperCase() : "ORIG";
    } else if (nativeMatch) {
      badge = nativeMatch.kind === "asr" ? "AUTO-CC" : "CC";
    } else if (detectedCaptionTracks.length > 0) {
      badge = "AI 译";
    }
    return { ...item, badge };
  });

  // Append any extra native tracks from the video not already covered by presets
  for (const t of detectedCaptionTracks) {
    const code = String(t.languageCode || "");
    if (!code) continue;
    const alreadyCovered = SUBTITLE_LANGUAGES.some(
      (p) =>
        p.code !== "auto" &&
        (p.code.toLowerCase() === code.toLowerCase() ||
          findMatchingNativeTrack([t], p.code) !== null)
    );
    if (!alreadyCovered) {
      const lbl = t.displayName || t.languageName || code;
      options.push({
        code,
        label: lbl,
        short: code.toUpperCase().slice(0, 5),
        ytName: t.languageName || lbl,
        badge: t.kind === "asr" ? "AUTO-CC" : "CC",
      });
    }
  }
  return options;
}

function renderSubtitleControls() {
  const enabled = localStorage.getItem("showCaptions") == "1";
  showCaptionsCheckbox.checked = enabled;

  const meta = getSubtitleLangMeta(subtitleLang);
  if (remoteCcBtn) {
    remoteCcBtn.classList.toggle("cc-active", enabled);
  }
  if (remoteLangBtn) {
    remoteLangBtn.classList.toggle("cc-active", enabled);
  }
  if (remoteLangText) {
    remoteLangText.textContent = `${meta.short} ▾`;
  }
  if (popoverCcToggle) {
    popoverCcToggle.textContent = enabled ? "ON" : "OFF";
    popoverCcToggle.classList.toggle("active", enabled);
  }
  if (popoverSubtitleStatus) {
    popoverSubtitleStatus.textContent = subtitleStatusMessage;
  }
  if (settingsSubtitleStatus) {
    settingsSubtitleStatus.textContent = subtitleStatusMessage;
  }

  const allOptions = buildCombinedLanguageOptions();

  if (subtitleLangSelect) {
    subtitleLangSelect.innerHTML = allOptions
      .map(
        (opt) =>
          `<option value="${escapeHtml(opt.code)}"${
            opt.code.toLowerCase() === subtitleLang.toLowerCase() ? " selected" : ""
          }>${escapeHtml(opt.label)}${opt.badge ? ` [${escapeHtml(opt.badge)}]` : ""}</option>`
      )
      .join("");
  }

  if (subtitleSizeSelect) {
    subtitleSizeSelect.value = String(subtitleFontSize);
  }

  if (popoverLangList) {
    popoverLangList.innerHTML = allOptions
      .map((opt) => {
        const isSel = opt.code.toLowerCase() === subtitleLang.toLowerCase();
        return `<button type="button" class="cc-lang-item${
          isSel ? " selected" : ""
        }" onclick="setSubtitleLanguage('${escapeHtml(opt.code)}', true)">
          <span>${escapeHtml(opt.label)}</span>
          ${opt.badge ? `<span class="badge">${escapeHtml(opt.badge)}</span>` : ""}
        </button>`;
      })
      .join("");
  }

  if (popoverSizeBtns) {
    popoverSizeBtns.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("selected", Number(btn.dataset.size) === subtitleFontSize);
    });
  }
}

const storedChKey = `${storagePrefix}storedChannelNumber`;
const storedLastChKey = `${storagePrefix}storedLastChannelNumber`;

if (localStorage.getItem(storedChKey) === null) {
  channelNumber = 1;
  localStorage.setItem(storedChKey, String(channelNumber));
} else {
  channelNumber = Number(localStorage.getItem(storedChKey)) || 1;
}

if (localStorage.getItem(storedLastChKey) === null) {
  lastChannelNumber = channelNumber;
  localStorage.setItem(storedLastChKey, String(lastChannelNumber));
} else {
  lastChannelNumber = Number(localStorage.getItem(storedLastChKey)) || channelNumber;
}

if (localStorage.getItem("storedVolume") === null) {
  volume = 70;
  localStorage.setItem("storedVolume", "70");
} else {
  volume = Number(localStorage.getItem("storedVolume"));
  if (!Number.isFinite(volume)) volume = 70;
}

// CRT Static Noise Canvas Effect
function startStaticEffect(durationMs = 450) {
  if (!staticCanvas || localStorage.getItem("showStatic") != "1") return;
  const ctx = staticCanvas.getContext("2d");
  if (!ctx) return;

  const w = 240;
  const h = 160;
  if (staticCanvas.width !== w) staticCanvas.width = w;
  if (staticCanvas.height !== h) staticCanvas.height = h;

  staticCanvas.style.opacity = "0.85";
  const endTime = performance.now() + durationMs;

  if (staticAnimFrame) cancelAnimationFrame(staticAnimFrame);

  function drawFrame(now) {
    if (now >= endTime) {
      stopStaticEffect();
      return;
    }
    const img = ctx.createImageData(w, h);
    const buf = new Uint32Array(img.data.buffer);
    for (let i = 0; i < buf.length; i++) {
      const v = (Math.random() * 255) | 0;
      buf[i] = (220 << 24) | (v << 16) | (v << 8) | v;
    }
    ctx.putImageData(img, 0, 0);
    staticAnimFrame = requestAnimationFrame(drawFrame);
  }

  staticAnimFrame = requestAnimationFrame(drawFrame);
}

function stopStaticEffect() {
  if (staticAnimFrame) {
    cancelAnimationFrame(staticAnimFrame);
    staticAnimFrame = null;
  }
  if (staticCanvas) {
    staticCanvas.style.opacity = "0";
  }
}

function showSmpte(visible) {
  if (smpteScreen) {
    smpteScreen.style.opacity = visible ? "1" : "0";
  }
}

function showVolumeOsd(customLabel) {
  if (!volumeStepsEl || !volumeTextEl || !volumeBarsEl) return;
  clearTimeout(volumeFadeTimer);

  if (customLabel) {
    volumeTextEl.textContent = customLabel;
  } else if (isMuted || volume <= 0) {
    volumeTextEl.textContent = "MUTED";
  } else {
    volumeTextEl.textContent = `VOLUME ${volume}`;
  }

  const barCount = isMuted ? 0 : Math.round(volume / 5);
  let barsHtml = "";
  for (let i = 0; i < barCount; i++) {
    barsHtml += '<div class="step"></div>';
  }
  volumeBarsEl.innerHTML = barsHtml;
  volumeStepsEl.style.opacity = "1";

  volumeFadeTimer = setTimeout(() => {
    volumeStepsEl.style.opacity = "0";
  }, 1500);
}

function showStatusOsd(message) {
  if (!volumeStepsEl || !volumeTextEl || !volumeBarsEl) return;
  clearTimeout(volumeFadeTimer);
  volumeTextEl.textContent = message;
  volumeBarsEl.innerHTML = "";
  volumeStepsEl.style.opacity = "1";
  volumeFadeTimer = setTimeout(() => {
    volumeStepsEl.style.opacity = "0";
  }, 1600);
}

// Close subtitle popover when clicking outside remote / popover
document.addEventListener("click", (e) => {
  if (!showCcPopover || !ccPopover) return;
  if (
    !ccPopover.contains(e.target) &&
    (!remoteLangBtn || !remoteLangBtn.contains(e.target)) &&
    (!remoteCcBtn || !remoteCcBtn.contains(e.target))
  ) {
    closeSubtitlePopover();
  }
});

renderSubtitleControls();

// Mouse wake-up when remote is minimized + horizontal remote swipe
document.body.addEventListener("mousemove", (e) => {
  if (isMin) {
    control.style.opacity = "1";
    channelNameEl.style.opacity = "1";
    clearTimeout(controllerFadeoutTimer);
    clearTimeout(channelNameFadeoutTimer);
    controllerFadeoutTimer = setTimeout(() => {
      control.style.opacity = "0";
    }, 3000);
    channelNameFadeoutTimer = setTimeout(() => {
      channelNameEl.style.opacity = "0";
    }, 3000);
  }
  controlSwipeMove(e.clientX);
});

control.addEventListener(
  "touchstart",
  (e) => {
    if (e.touches && e.touches[0]) {
      controlSwipeDown(e.touches[0].clientX);
    }
  },
  { passive: true }
);

control.addEventListener("mousedown", (e) => {
  controlSwipeDown(e.clientX);
});

// Suppress click on buttons if user actually dragged horizontally to swipe pages
control.addEventListener(
  "click",
  (e) => {
    if (didDragControl) {
      e.stopPropagation();
      e.preventDefault();
      didDragControl = false;
    }
  },
  true
);

document.addEventListener(
  "touchmove",
  (e) => {
    if (e.touches && e.touches[0]) {
      controlSwipeMove(e.touches[0].clientX);
    }
  },
  { passive: true }
);

document.addEventListener("touchend", () => controlSwipeEnd());
document.addEventListener("mouseup", () => controlSwipeEnd());

guide.querySelector(".bg").addEventListener("click", toggleGuide);
info.querySelector(".bg").addEventListener("click", toggleInfo);

function controlSwipeDown(x) {
  if (!isMin) {
    isControlSwipe = true;
    didDragControl = false;
    distanceMoved = 0;
    touchStartX = x;
  }
}

function controlSwipeMove(x) {
  if (!isControlSwipe) return;
  touchMoveX = x;
  distanceMoved = touchMoveX - touchStartX;
  if (Math.abs(distanceMoved) > 8) {
    didDragControl = true;
  }
  let t = distanceMoved + controlCurrPos;
  if (t > 10) t = 10;
  if (t < -control.offsetWidth - 10) t = -control.offsetWidth - 10;
  controlT1.style.transform = `translateX(${t}px)`;
  controlT2.style.transform = `translateX(${t}px)`;
}

function controlSwipeEnd() {
  if (!isControlSwipe) return;
  if (distanceMoved > 20) {
    controlCurrPos = 0;
  } else if (distanceMoved < -20) {
    controlCurrPos = -control.offsetWidth;
  }
  controlT1.style.transform = `translateX(${controlCurrPos}px)`;
  controlT2.style.transform = `translateX(${controlCurrPos}px)`;
  isControlSwipe = false;
  distanceMoved = 0;
}

function resizePlayer() {
  if (!player || typeof player.setSize !== "function") return;
  const widthFactor = window.innerWidth < 520 ? 1.0 : 0.6;
  player.setSize(Math.round(window.innerWidth * widthFactor), window.innerHeight);
  // Keep swipe offset aligned if page 2 is active
  if (!isMin && controlCurrPos < 0) {
    controlCurrPos = -control.offsetWidth;
    controlT1.style.transform = `translateX(${controlCurrPos}px)`;
    controlT2.style.transform = `translateX(${controlCurrPos}px)`;
  }
}

async function getList() {
  const endpoint = activeHandle
    ? `/studio/api/schedule/list.php?handle=${encodeURIComponent(activeHandle)}&t=${Date.now()}`
    : `/lists/list.json?t=${Date.now()}`;

  try {
    const resp = await fetch(endpoint);
    if (!resp.ok) {
      console.error("Failed to fetch schedule:", resp.status);
      showSmpte(true);
      return;
    }
    const data = await resp.json();
    if (data && Object.prototype.hasOwnProperty.call(data, "error")) {
      showSmpte(true);
      channelNameEl.textContent = String(data.error).toUpperCase();
      control.style.display = "flex";
      return;
    }
    vids = data || {};
    onListReady();
  } catch (err) {
    console.error("Schedule fetch error:", err);
    showSmpte(true);
  }
}

function totalChannelCount() {
  return Object.keys(vids).length;
}

function showChannelNumber(chNum) {
  const total = totalChannelCount();
  if (!total || !vids[chNum]) return;

  const padded = chNum < 10 ? `0${chNum}` : String(chNum);
  let html = `CH ${padded}`;

  if (localStorage.getItem("displayChannelName") == "1" && vids[chNum]) {
    html += ` [${escapeHtml(vids[chNum].name)}]`;
  }

  let videoTitle = "";
  if (player && typeof player.getVideoData === "function") {
    const vd = player.getVideoData();
    if (vd && vd.title) {
      videoTitle = vd.title;
    }
  }
  if (!videoTitle && vids[chNum]?.videos?.[playingNowOrder]?.title) {
    videoTitle = vids[chNum].videos[playingNowOrder].title;
  }

  if (localStorage.getItem("showTitle") == "1" && videoTitle) {
    html += `<div class="video-title"><span></span>${escapeHtml(videoTitle)}</div>`;
  }

  channelNameEl.innerHTML = html;
}

function sync(chNum) {
  playingNow = "";
  const ch = vids[chNum];
  if (!ch || !ch.videos) return false;

  const now = Math.floor(Date.now() / 1000) - timeOffset;
  const entries = Object.entries(ch.videos).sort((a, b) => Number(a[0]) - Number(b[0]));

  for (const [orderKey, item] of entries) {
    const decoded = decodeVideoId(item.id);
    if (erroredVideoIds.has(decoded) && entries.length > 1) {
      continue;
    }
    const playAt = Number(item.playAt);
    const duration = Number(item.duration);
    if (now >= playAt && now < playAt + duration) {
      playingNowOrder = orderKey;
      playingNow = item.id;
      startAt = now - playAt;
      if (startAt < 10) startAt = 0;
      return true;
    }
  }

  // Fallback if the active slot was skipped due to an unembeddable video error
  for (const [orderKey, item] of entries) {
    const decoded = decodeVideoId(item.id);
    if (!erroredVideoIds.has(decoded)) {
      playingNowOrder = orderKey;
      playingNow = item.id;
      startAt = 0;
      return true;
    }
  }

  return false;
}

function playChannel(chNum, refreshIfOutOfSync) {
  const count = totalChannelCount();
  if (chNum > 0 && chNum <= count) {
    const items = channelNamesDiv.querySelectorAll(".item");
    items.forEach((el) => el.classList.remove("item-selected"));
    if (items[chNum - 1]) {
      items[chNum - 1].classList.add("item-selected");
    }

    control.style.display = "flex";
    clearTimeout(channelNameFadeoutTimer);

    if (player && typeof player.pauseVideo === "function") {
      player.pauseVideo();
    }

    if (channelNumber !== chNum) {
      lastChannelNumber = channelNumber;
      localStorage.setItem(storedLastChKey, String(lastChannelNumber));
    }
    channelNumber = chNum;
    localStorage.setItem(storedChKey, String(chNum));

    showChannelNumber(chNum);
    channelNameEl.style.opacity = "1";
    startStaticEffect(500);
    showSmpte(false);
    clearTimeout(captionRetryTimer);
    detectedCaptionTracks = [];
    captionRetryCount = 0;

    if (sync(chNum)) {
      const ytId = decodeVideoId(playingNow);
      player.loadVideoById(ytId, startAt);
      player.setVolume(volume);
      player.setPlaybackRate(1);
    } else if (refreshIfOutOfSync) {
      getList();
    } else {
      showSmpte(true);
    }
  } else {
    channelNameEl.textContent = "INVALID";
    clearTimeout(channelNameInvalidTimer);
    channelNameInvalidTimer = setTimeout(() => {
      showChannelNumber(channelNumber);
    }, 1200);
  }

  channelNameFadeoutTimer = setTimeout(() => {
    if (isMin) {
      channelNameEl.style.opacity = "0";
    }
  }, 3000);
}

// Load YouTube IFrame API
(function loadYouTubeApi() {
  const tag = document.createElement("script");
  tag.src = "https://www.youtube.com/iframe_api";
  tag.async = true;
  const firstScript = document.getElementsByTagName("script")[0];
  firstScript.parentNode.insertBefore(tag, firstScript);
})();

window.onYouTubeIframeAPIReady = function () {
  player = new YT.Player("player", {
    height: 400,
    width: 700,
    playerVars: {
      playsinline: 1,
      disablekb: 1,
      enablejsapi: 1,
      iv_load_policy: 3,
      cc_load_policy: 1,
      cc_lang_pref: subtitleLang === "auto" ? "en" : subtitleLang,
      controls: 0,
      rel: 0,
      autoplay: 1,
      mute: 1,
      origin: window.location.origin,
    },
    events: {
      onReady: onPlayerReady,
      onStateChange: onPlayerStateChange,
      onApiChange: onPlayerApiChange,
      onAutoplayBlocked: onAutoplayBlocked,
      onError: onErrorOccurred,
    },
  });
  resizePlayer();
  window.addEventListener("resize", resizePlayer, true);
};

function onPlayerReady() {
  getList();
}

function onErrorOccurred(event) {
  console.warn("YouTube Player error:", event?.data);
  const badId = decodeVideoId(playingNow);
  if (badId) {
    erroredVideoIds.add(badId);
  }
  showSmpte(true);
  setTimeout(() => {
    if (!isOn) return;
    if (sync(channelNumber)) {
      showSmpte(false);
      player.loadVideoById(decodeVideoId(playingNow), startAt);
    }
  }, 900);
}

function onPlayerApiChange() {
  applyCaptionsPreference();
}

function scheduleCaptionRetry() {
  clearTimeout(captionRetryTimer);
  if (captionRetryCount >= 4) {
    if (localStorage.getItem("showCaptions") == "1" && detectedCaptionTracks.length === 0) {
      subtitleStatusMessage = "No captions provided by this video";
      renderSubtitleControls();
    }
    return;
  }
  const delays = [450, 950, 1800, 3000];
  const delay = delays[captionRetryCount] || 1500;
  captionRetryCount += 1;
  captionRetryTimer = setTimeout(() => {
    applyCaptionsPreference(true);
  }, delay);
}

function applyCaptionsPreference(isRetry = false) {
  const enabled = localStorage.getItem("showCaptions") == "1";
  const langMeta = getSubtitleLangMeta(subtitleLang);

  if (!player || typeof player.setOption !== "function") {
    subtitleStatusMessage = enabled ? `Subtitles on (${langMeta.label})` : "Subtitles off";
    renderSubtitleControls();
    return;
  }

  try {
    if (typeof player.loadModule === "function") {
      player.loadModule("captions");
    }
  } catch {
    // Ignore
  }

  try {
    if (typeof player.getOption === "function") {
      const tracks = player.getOption("captions", "tracklist");
      if (Array.isArray(tracks) && tracks.length > 0) {
        detectedCaptionTracks = tracks;
      }
    }
  } catch {
    // Tracklist not ready yet
  }

  if (!enabled) {
    clearTimeout(captionRetryTimer);
    try {
      player.setOption("captions", "track", {});
    } catch {
      // Ignore
    }
    subtitleStatusMessage =
      detectedCaptionTracks.length > 0
        ? `Subtitles off (${detectedCaptionTracks.length} track${
            detectedCaptionTracks.length > 1 ? "s" : ""
          } available)`
        : "Subtitles off";
    renderSubtitleControls();
    return;
  }

  try {
    player.setOption("captions", "fontSize", subtitleFontSize);
  } catch {
    // Ignore
  }

  if (detectedCaptionTracks.length === 0) {
    try {
      player.setOption("captions", "track", {
        languageCode: subtitleLang === "auto" ? "en" : subtitleLang,
      });
    } catch {
      // Ignore
    }
    subtitleStatusMessage =
      captionRetryCount >= 4
        ? "No captions provided by this video"
        : `Loading subtitles (${langMeta.label})…`;
    renderSubtitleControls();
    if (!isRetry || captionRetryCount < 4) {
      scheduleCaptionRetry();
    }
    return;
  }

  clearTimeout(captionRetryTimer);
  const directTrack = findMatchingNativeTrack(detectedCaptionTracks, subtitleLang);

  try {
    if (directTrack) {
      player.setOption("captions", "track", directTrack);
      const trackLabel =
        directTrack.displayName || directTrack.languageName || directTrack.languageCode;
      subtitleStatusMessage = `Active track: ${trackLabel}`;
    } else {
      const baseTrack =
        detectedCaptionTracks.find((t) => t.is_translateable !== false) ||
        detectedCaptionTracks[0];

      let transEntry = null;
      try {
        const transList = player.getOption("captions", "translationLanguages");
        if (Array.isArray(transList)) {
          const targetLc = subtitleLang.toLowerCase();
          transEntry =
            transList.find(
              (item) => String(item.languageCode || "").toLowerCase() === targetLc
            ) ||
            (targetLc === "zh-hans"
              ? transList.find((item) =>
                  ["zh-hans", "zh-cn", "zh"].includes(
                    String(item.languageCode || "").toLowerCase()
                  )
                )
              : null) ||
            (targetLc === "zh-hant"
              ? transList.find((item) =>
                  ["zh-hant", "zh-tw", "zh-hk"].includes(
                    String(item.languageCode || "").toLowerCase()
                  )
                )
              : null);
        }
      } catch {
        // Ignore
      }

      player.setOption("captions", "track", {
        ...baseTrack,
        translationLanguage: transEntry || {
          languageCode: subtitleLang,
          languageName: langMeta.ytName,
        },
      });
      const srcCode = String(baseTrack.languageCode || "SRC").toUpperCase();
      subtitleStatusMessage = `Auto-translate: ${srcCode} → ${langMeta.label}`;
    }
  } catch {
    subtitleStatusMessage = `Subtitles on (${langMeta.label})`;
  }

  renderSubtitleControls();
}

function onListReady() {
  const count = totalChannelCount();
  if (count === 0) {
    showSmpte(true);
    control.style.display = "flex";
    return;
  }

  if (channelNumber > count || channelNumber < 1) {
    channelNumber = 1;
  }

  const clientNow = Math.floor(Date.now() / 1000);
  if (vids[channelNumber] && Object.prototype.hasOwnProperty.call(vids[channelNumber], "timeNow")) {
    timeOffset = clientNow - Number(vids[channelNumber].timeNow);
  }

  printGuide();
  playChannel(channelNumber, false);
  showChannelNumber(channelNumber);
  control.style.display = "flex";

  if (localStorage.getItem("controlPanelMin") == "1" && !isMin) {
    toggleControl();
  }

  if (localStorage.getItem("controlAnimate") === null) {
    controlT1.style.animation = "2s swipeControl";
    controlT2.style.animation = "2s swipeControl";
    localStorage.setItem("controlAnimate", "1");
  }

  applyCaptionsPreference();

  if (!keyBindSet) {
    keyBindSet = true;
    document.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "Escape") {
        if (showCcPopover) closeSubtitlePopover();
        if (showGuide) toggleGuide();
        if (showInfo) toggleInfo();
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        switchChannel(1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        switchChannel(-1);
      } else if (e.key === "+" || e.key === "=" || e.key === "ArrowRight") {
        e.preventDefault();
        changeVolume(5);
      } else if (e.key === "-" || e.key === "_" || e.key === "ArrowLeft") {
        e.preventDefault();
        changeVolume(-5);
      } else if (e.key === "m" || e.key === "M") {
        toggleMute();
      } else if (e.key === "c" || e.key === "C") {
        toggleShowCaptions();
      } else if (e.key === "l" || e.key === "L") {
        toggleSubtitlePopover();
      } else if (e.key === " ") {
        e.preventDefault();
        toggleGuide();
      } else if (e.key === "Shift") {
        toggleControl();
      } else if (e.key === "Enter") {
        goToChannel();
      } else if (e.key === "Backspace" || e.key === "r" || e.key === "R") {
        recallChannel();
      } else if (e.key === "i" || e.key === "I") {
        toggleInfo();
      } else if (e.key === "f" || e.key === "F") {
        toggleFullScreen();
      } else if (/^[0-9]$/.test(e.key)) {
        numberInput(e.key);
      }
    });
  }
}

function onPlayerStateChange(event) {
  showChannelNumber(channelNumber);
  videoIdBoxEl.removeEventListener("click", copyUrl);

  const state = event.data;
  if (state === -1) {
    videoIdTextEl.textContent = "UNSTARTED";
  } else if (state === 0) {
    // ENDED
    videoIdTextEl.textContent = "ENDED";
    const chVids = vids[channelNumber]?.videos || {};
    if (Object.keys(chVids).length <= Number(playingNowOrder)) {
      getList();
    } else {
      playChannel(channelNumber, false);
    }
  } else if (state === 1) {
    // PLAYING
    stopStaticEffect();
    showSmpte(false);

    const prevStart = startAt;
    const prevId = playingNow;
    const prevOrder = playingNowOrder;

    if (sync(channelNumber)) {
      if (prevId === playingNow && prevOrder === playingNowOrder) {
        if (Math.abs(prevStart - startAt) > 12) {
          player.seekTo(startAt, true);
        }
      } else {
        player.loadVideoById(decodeVideoId(playingNow), startAt);
      }
    } else {
      getList();
    }

    applyCaptionsPreference();
    showChannelNumber(channelNumber);
    videoIdTextEl.textContent = "COPY URL";
    videoIdBoxEl.addEventListener("click", copyUrl);
    resizePlayer();
  } else if (state === 2) {
    videoIdTextEl.textContent = "PAUSED";
  } else if (state === 3) {
    videoIdTextEl.textContent = "BUFFERING";
  } else if (state === 5) {
    videoIdTextEl.textContent = "VIDEO CUED";
  }
}

async function copyUrl() {
  if (!player || typeof player.getVideoUrl !== "function") return;
  const url = player.getVideoUrl();
  try {
    await navigator.clipboard.writeText(url);
    videoIdTextEl.textContent = "URL COPIED TO CLIPBOARD";
  } catch {
    videoIdTextEl.textContent = "FAILED TO COPY";
  }
  setTimeout(() => {
    videoIdTextEl.textContent = "COPY URL";
  }, 1500);
}

function onAutoplayBlocked() {
  console.log("Autoplay blocked by browser policy.");
}

// Exposed UI handlers
function toggleMute() {
  if (!isOn || !player) return;
  if (player.isMuted()) {
    player.unMute();
    isMuted = false;
    muteIcon.src = "/img/volume-2.svg";
    if (volume === 0) volume = 5;
    player.setVolume(volume);
    localStorage.setItem("storedVolume", String(volume));
  } else {
    muteIcon.src = "/img/volume-x.svg";
    player.mute();
    isMuted = true;
  }
  showVolumeOsd();
}

function switchChannel(delta) {
  if (!isOn) return;
  const count = totalChannelCount();
  if (!count) return;
  let next = channelNumber + delta;
  if (next < 1) next = count;
  if (next > count) next = 1;
  playChannel(Number(next), true);
}

function toggleControl() {
  clearTimeout(controllerFadeoutTimer);
  clearTimeout(channelNameFadeoutTimer);
  const minEls = document.querySelectorAll(".min");
  const wRows = document.querySelectorAll(".control .w");
  const minImg = document.querySelector(".minimizeImg");

  if (isMin) {
    localStorage.setItem("controlPanelMin", "0");
    control.style.opacity = "1";
    channelNameEl.style.opacity = "1";
    minEls.forEach((el) => {
      el.style.display = "flex";
    });
    isMin = false;
    minImg.src = "/img/minimize-2.svg";
    control.style.width = "10rem";
    controlT2.style.display = "block";
    controlT2.style.animation = "none";
    controlCurrPos = 0;
    controlT1.style.transform = "translateX(0px)";
    controlT2.style.transform = "translateX(0px)";
    wRows.forEach((el) => {
      el.style.margin = "0 0 0.5rem 0";
    });
  } else {
    localStorage.setItem("controlPanelMin", "1");
    closeSubtitlePopover();
    minEls.forEach((el) => {
      el.style.display = "none";
    });
    minImg.src = "/img/maximize-2.svg";
    control.style.width = "auto";
    controlT1.style.transform = "translateX(0px)";
    controlT2.style.display = "none";
    isMin = true;
    wRows.forEach((el) => {
      el.style.margin = "0";
    });
    controllerFadeoutTimer = setTimeout(() => {
      control.style.opacity = "0";
    }, 3000);
    channelNameFadeoutTimer = setTimeout(() => {
      channelNameEl.style.opacity = "0";
    }, 3000);
  }
  resizePlayer();
}

function togglePower() {
  if (isOn) {
    isOn = false;
    closeSubtitlePopover();
    stopStaticEffect();
    if (player && typeof player.pauseVideo === "function") {
      player.pauseVideo();
    }
    powerScreen.style.display = "block";
  } else {
    isOn = true;
    powerScreen.style.display = "none";
    playChannel(channelNumber, true);
  }
}

function toggleInfo() {
  if (showInfo) {
    showInfo = false;
    info.style.display = "none";
  } else {
    if (showGuide) toggleGuide();
    showInfo = true;
    info.style.display = "flex";
  }
}

function toggleGuide() {
  if (showGuide) {
    showGuide = false;
    guide.style.display = "none";
  } else {
    if (showInfo) toggleInfo();
    showGuide = true;
    guide.style.display = "flex";
    if (notifyNewChannel) notifyNewChannel.style.display = "none";
    const selected = channelNamesDiv.querySelector(".item-selected");
    if (selected) {
      selected.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }
}

function changeVolume(delta) {
  if (!isOn || !player) return;
  volume += delta;
  if (volume > 0) {
    player.unMute();
    isMuted = false;
    muteIcon.src = "/img/volume-2.svg";
  }
  if (volume >= 100) volume = 100;
  if (volume <= 0) {
    volume = 0;
    muteIcon.src = "/img/volume-x.svg";
    player.mute();
    isMuted = true;
  }
  localStorage.setItem("storedVolume", String(volume));
  player.setVolume(volume);
  showVolumeOsd();
}

function toggleFullScreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    return;
  }
  const target = document.documentElement;
  if (target.requestFullscreen) {
    target.requestFullscreen();
  } else if (target.webkitRequestFullscreen) {
    target.webkitRequestFullscreen();
  } else if (target.msRequestFullscreen) {
    target.msRequestFullscreen();
  }
}

document.addEventListener("fullscreenchange", () => {
  const icon = document.querySelector(".control .full-screen-icon");
  if (icon) {
    icon.src = document.fullscreenElement ? "/img/minimize.svg" : "/img/maximize.svg";
  }
});

function toggleDisplayChannelName() {
  const next = localStorage.getItem("displayChannelName") == "1" ? "0" : "1";
  displayChannelNameCheckbox.checked = next === "1";
  localStorage.setItem("displayChannelName", next);
  showChannelNumber(channelNumber);
}

function toggleShowCaptions() {
  const next = localStorage.getItem("showCaptions") == "1" ? "0" : "1";
  showCaptionsCheckbox.checked = next === "1";
  localStorage.setItem("showCaptions", next);
  captionRetryCount = 0;
  applyCaptionsPreference();
  const meta = getSubtitleLangMeta(subtitleLang);
  showStatusOsd(next === "1" ? `SUBTITLES ON [${meta.short}]` : "SUBTITLES OFF");
}

function setSubtitleLanguage(langCode, autoEnable = false) {
  if (!langCode) return;
  subtitleLang = langCode;
  localStorage.setItem("subtitleLang", subtitleLang);
  if (autoEnable && localStorage.getItem("showCaptions") != "1") {
    localStorage.setItem("showCaptions", "1");
    showCaptionsCheckbox.checked = true;
  }
  captionRetryCount = 0;
  applyCaptionsPreference();
  const meta = getSubtitleLangMeta(subtitleLang);
  const isEnabled = localStorage.getItem("showCaptions") == "1";
  showStatusOsd(
    isEnabled ? `SUBTITLES: ${meta.label}` : `SUBTITLE LANG: ${meta.label} (OFF)`
  );
}

function setSubtitleFontSize(sizeVal) {
  const parsed = Number(sizeVal);
  if (!Number.isFinite(parsed) || parsed < -1 || parsed > 2) return;
  subtitleFontSize = parsed;
  localStorage.setItem("subtitleFontSize", String(subtitleFontSize));
  applyCaptionsPreference();
  const names = { "-1": "SMALL", "0": "NORMAL", "1": "LARGE", "2": "EXTRA LARGE" };
  showStatusOsd(`SUBTITLE SIZE: ${names[String(subtitleFontSize)] || "NORMAL"}`);
}

function toggleSubtitlePopover(event) {
  if (event && typeof event.stopPropagation === "function") {
    event.stopPropagation();
  }
  if (!isOn || !ccPopover) return;
  if (showCcPopover) {
    closeSubtitlePopover();
  } else {
    if (isMin) toggleControl();
    showCcPopover = true;
    renderSubtitleControls();
    ccPopover.classList.add("open");
  }
}

function closeSubtitlePopover() {
  showCcPopover = false;
  if (ccPopover) {
    ccPopover.classList.remove("open");
  }
}

function toggleShowTitle() {
  const next = localStorage.getItem("showTitle") == "1" ? "0" : "1";
  showTitleCheckbox.checked = next === "1";
  localStorage.setItem("showTitle", next);
  showChannelNumber(channelNumber);
}

function toggleShowStatic() {
  const next = localStorage.getItem("showStatic") == "1" ? "0" : "1";
  showStaticCheckbox.checked = next === "1";
  localStorage.setItem("showStatic", next);
  if (next === "0") stopStaticEffect();
}

function numberInput(digit) {
  if (!isOn) return;
  clearTimeout(numberInputTimer);
  clearTimeout(channelNameFadeoutTimer);
  clearTimeout(channelNameInvalidTimer);
  if (channelNumberInput.length >= 3) {
    channelNumberInput = "";
  }
  channelNumberInput += String(digit);
  channelNameEl.textContent = channelNumberInput;
  channelNameEl.style.opacity = "1";
  numberInputTimer = setTimeout(() => {
    goToChannel();
  }, 1800);
}

function recallChannel() {
  if (isOn && lastChannelNumber !== channelNumber) {
    playChannel(Number(lastChannelNumber), true);
  }
}

function goToChannel() {
  if (!isOn) return;
  clearTimeout(numberInputTimer);
  clearTimeout(channelNameFadeoutTimer);
  clearTimeout(channelNameInvalidTimer);
  if (channelNumberInput !== "") {
    const target = Number(channelNumberInput);
    channelNumberInput = "";
    if (target !== channelNumber) {
      playChannel(target, true);
      return;
    }
  }
  channelNumberInput = "";
  showChannelNumber(channelNumber);
}

function printGuide() {
  let html = "";
  const keys = Object.keys(vids).sort((a, b) => Number(a) - Number(b));
  for (const key of keys) {
    const num = Number(key);
    const padded = num < 10 ? `0${num}` : String(num);
    const selectedCls = num === channelNumber ? " item-selected" : "";
    html += `<div class="item${selectedCls}" onclick="toggleGuide();playChannel(${num}, true);">
      <div class="name">channel ${padded}</div>
      <div class="value">${escapeHtml(vids[key].name)}</div>
    </div>`;
  }
  channelNamesDiv.innerHTML = html;
}

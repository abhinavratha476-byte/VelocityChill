const { execFile } = require('node:child_process');
const { Readable } = require('node:stream');

const inFlightResolves = new Map();
const saavnCache = new Map();
let ytdlpAvailable = true;

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function normMusicText(s) {
  return decodeHtmlEntities(s)
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchYouTubeOembed(videoId) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`, {
      signal: AbortSignal.timeout(3500),
    });
    if (!r.ok) return null;
    const j = await r.json();
    let title = String(j.title || '').trim();
    let author = String(j.author_name || '').replace(/\s*-\s*Topic$/i, '').trim();
    if (title.includes(' - ')) {
      const idx = title.indexOf(' - ');
      const left = title.slice(0, idx).trim();
      const right = title.slice(idx + 3).trim();
      if (!author || left.toLowerCase().includes(author.toLowerCase()) || author.toLowerCase().includes(left.toLowerCase())) {
        author = author || left;
        title = right.replace(/\s*\((official|audio|music\s*video|lyric).*?\)/gi, '').trim();
      }
    }
    return { title, author };
  } catch {
    return null;
  }
}

/**
 * Resolves exact 320kbps AAC MP4 stream URL via JioSaavn public API + CDN Referer header.
 * Strictly validates both title and artist match so covers/remixes never masquerade as the requested song.
 */
async function resolveViaJioSaavn(title, artist, targetDurSec = 0) {
  const cleanTitle = decodeHtmlEntities(title).replace(/\(.*?\)|\[.*?\]|official|audio|lyrics|lyric video/gi, '').trim();
  const cleanArtist = decodeHtmlEntities(artist).replace(/\s*-\s*Topic$/i, '').trim();
  if (!cleanTitle) return null;

  const cacheKey = `${normMusicText(cleanArtist)}__${normMusicText(cleanTitle)}`;
  const cached = saavnCache.get(cacheKey);
  if (cached && Date.now() - cached.resolvedAt < 60 * 60 * 1000) {
    return cached;
  }

  const genericArtist = !cleanArtist || /^(youtube|youtube music|youtube audio|direct link|various artists)$/i.test(cleanArtist);
  const query = genericArtist ? cleanTitle : `${cleanArtist} ${cleanTitle}`;
  const mixRe = /\b(slowed|sped\s*up|reverb|nightcore|8d|remix|karaoke|instrumental|cover|lofi)\b/i;
  const wantMix = mixRe.test(title);
  const wantT = normMusicText(cleanTitle);
  const wantA = genericArtist ? '' : normMusicText(cleanArtist);

  try {
    const r = await fetch(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=in&includeMetaTags=1&q=${encodeURIComponent(query)}`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (!r.ok) return null;
    const json = await r.json();
    const list = Array.isArray(json?.results) ? json.results : [];

    let bestItem = null;
    let bestScore = -1;
    for (const item of list.slice(0, 8)) {
      const rawSong = decodeHtmlEntities(item.song || '');
      if (!wantMix && mixRe.test(rawSong)) continue;
      const enc = item.more_info?.encrypted_media_url || item.encrypted_media_url;
      if (!enc) continue;

      const hitT = normMusicText(rawSong);
      if (!hitT || !(hitT === wantT || hitT.includes(wantT) || wantT.includes(hitT))) continue;

      const rawArtists = decodeHtmlEntities([item.primary_artists, item.more_info?.music, item.singers].filter(Boolean).join(' '));
      const hitA = normMusicText(rawArtists);
      if (wantA) {
        const artistTokens = wantA.split(' ').filter((w) => w.length >= 3);
        const artistMatch = hitA.includes(wantA) || wantA.includes(hitA) || artistTokens.some((tok) => hitA.includes(tok));
        if (!artistMatch) continue;
      }

      const dur = Number(item.duration || item.more_info?.duration || 0) || 200;
      if (targetDurSec > 25 && dur > 25 && Math.abs(dur - targetDurSec) > 18) continue;

      let score = hitT === wantT ? 10 : 5;
      if (wantA && hitA.includes(wantA)) score += 6;
      if (targetDurSec > 20 && dur > 20) score += Math.max(0, 4 - Math.abs(dur - targetDurSec) * 0.2);
      if (score > bestScore) {
        bestScore = score;
        bestItem = { item, enc, rawSong, rawArtists, dur };
      }
    }

    if (!bestItem) return null;

    const ar = await fetch(
      `https://www.jiosaavn.com/api.php?__call=song.generateAuthToken&url=${encodeURIComponent(bestItem.enc)}&bitrate=320&api_version=4&_format=json&ctx=web6dot0&_marker=0`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (!ar.ok) return null;
    const aj = await ar.json();
    if (!aj?.auth_url) return null;

    const entry = {
      videoId: cacheKey,
      title: bestItem.rawSong,
      author: cleanArtist || bestItem.rawArtists,
      url: aj.auth_url,
      mimeType: 'audio/mp4',
      contentLength: 0,
      durationSec: bestItem.dur,
      userAgent: 'Mozilla/5.0',
      httpHeaders: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.jiosaavn.com/' },
      captionUrl: '',
      fromSaavn: true,
      resolvedAt: Date.now(),
    };
    saavnCache.set(cacheKey, entry);
    return entry;
  } catch {
    return null;
  }
}

const IOS_CLIENTS = [
  {
    clientName: 'IOS',
    clientVersion: '20.10.4',
    clientId: '5',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    osName: 'iPhone',
    osVersion: '18.3.2.22D82',
    deviceMake: 'Apple',
    deviceModel: 'iPhone16,2',
  },
  {
    clientName: 'ANDROID_MUSIC',
    clientVersion: '8.39.42',
    clientId: '21',
    userAgent: 'com.google.android.apps.youtube.music/8.39.42 (Linux; U; Android 15; en_US; Pixel 9 Pro; Build/AP4A.250205.002) gzip',
    osName: 'Android',
    osVersion: '15',
    deviceMake: 'Google',
    deviceModel: 'Pixel 9 Pro',
    androidSdkVersion: 35,
  },
  {
    clientName: 'IOS',
    clientVersion: '21.26.4',
    clientId: '5',
    userAgent: 'com.google.ios.youtube/21.26.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    osName: 'iPhone',
    osVersion: '18.3.2.22D82',
    deviceMake: 'Apple',
    deviceModel: 'iPhone16,2',
  },
  {
    clientName: 'ANDROID_VR',
    clientVersion: '1.65.10',
    clientId: '28',
    userAgent: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android',
    osVersion: '12L',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: 32,
  },
];

let cachedVisitorData = '';
let visitorFetchedAt = 0;
const streamCache = new Map();

async function getVisitorData() {
  if (cachedVisitorData && Date.now() - visitorFetchedAt < 25 * 60 * 1000) {
    return cachedVisitorData;
  }
  try {
    const res = await fetch('https://www.youtube.com/sw.js_data', {
      headers: { 'User-Agent': IOS_CLIENTS[0].userAgent },
    });
    if (res.ok) {
      const txt = await res.text();
      const m = txt.match(/"([^"]{15,48})"/);
      if (m) {
        cachedVisitorData = m[1];
        visitorFetchedAt = Date.now();
      }
    }
  } catch {
    // ignore visitor fetch error
  }
  return cachedVisitorData;
}

function parseDurationText(txt) {
  if (!txt) return 0;
  const parts = String(txt).trim().split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function extractRunsText(runs) {
  if (!Array.isArray(runs)) return '';
  return runs.map((r) => r?.text || '').join('').trim();
}

/**
 * Searches YouTube Music Innertube (WEB_REMIX) just like OpenTune, falling back to
 * YouTube HTML search if needed, returning verified songs with videoId, title, artist, and duration.
 */
async function searchYouTubeAudio(query, targetDurSec = 0) {
  const results = [];
  const seen = new Set();

  // 1. OpenTune-style YouTube Music Songs search (WEB_REMIX)
  try {
    const ytMusicRes = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20241218.01.00',
            hl: 'en',
            gl: 'US',
          },
        },
        query,
        params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ==',
      }),
    });

    if (ytMusicRes.ok) {
      const json = await ytMusicRes.json();
      const tabs = json?.contents?.tabbedSearchResultsRenderer?.tabs || [];
      for (const tab of tabs) {
        const secs = tab?.tabRenderer?.content?.sectionListRenderer?.contents || [];
        for (const sec of secs) {
          const items = sec?.musicShelfRenderer?.contents || [];
          for (let idx = 0; idx < items.length; idx++) {
            const item = items[idx]?.musicResponsiveListItemRenderer;
            if (!item) continue;
            const vid =
              item?.playlistItemData?.videoId ||
              item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
            if (!vid || seen.has(vid)) continue;
            seen.add(vid);

            const cols = item?.flexColumns || [];
            const title = extractRunsText(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs) || 'Unknown';
            const metaText = extractRunsText(cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs);
            const metaParts = metaText.split('•').map((s) => s.trim()).filter(Boolean);
            const filteredMeta = metaParts.filter((p) => !/^(song|video|single|ep|album)$/i.test(p));
            const artist = (filteredMeta[0] || metaParts[0] || 'YouTube Music').trim();
            const lastMeta = metaParts[metaParts.length - 1] || '';
            const dur = parseDurationText(lastMeta) || targetDurSec || 200;
            const thumbs = item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
            const thumbnail = Array.isArray(thumbs) && thumbs.length > 0 ? String(thumbs[thumbs.length - 1].url || '') : '';

            let score = 95 - idx * 4;
            if (targetDurSec > 20 && dur > 20) {
              const diff = Math.abs(dur - targetDurSec);
              if (diff <= 5) score += 30;
              else if (diff <= 15) score += 12;
            }
            results.push({ videoId: vid, title, channel: artist, durationSec: dur, thumbnail, score });
          }
        }
      }
    }
  } catch {
    // fallback below
  }

  if (results.length >= 4) {
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, 12);
  }

  // 2. Fallback standard YouTube search
  try {
    const searchQuery = /\b(audio|lyrics|lyric|topic|official)\b/i.test(query) ? query : `${query} official audio`;
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
      if (m) {
        const data = JSON.parse(m[1]);
        const sections = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        for (const sec of sections) {
          for (const item of sec?.itemSectionRenderer?.contents || []) {
            const vr = item.videoRenderer;
            const vid = vr?.videoId;
            if (!vid || seen.has(vid)) continue;
            seen.add(vid);
            const title = String(vr.title?.runs?.[0]?.text || 'Unknown');
            const channel = String(vr.ownerText?.runs?.[0]?.text || 'YouTube');
            const dur = parseDurationText(vr.lengthText?.simpleText) || 200;
            if (dur <= 30 || dur > 720) continue;
            const thumbs = vr.thumbnail?.thumbnails;
            const thumbnail = Array.isArray(thumbs) && thumbs.length > 0 ? String(thumbs[0].url || '') : '';
            results.push({ videoId: vid, title, channel, durationSec: dur, thumbnail, score: 50 });
          }
        }
      }
    }
  } catch {
    // return whatever we gathered
  }

  return results.slice(0, 12);
}

/**
 * Resolves a full-song playable audio stream URL via yt-dlp (with Node EJS runtime),
 * avoiding the ~1 MB 403 cutoff imposed on unauthenticated mobile Innertube clients.
 */
function resolveViaYtDlp(videoId) {
  if (!ytdlpAvailable) return Promise.resolve({ missingBinary: true, entry: null });
  return new Promise((resolve) => {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--no-cache-dir',
      '--socket-timeout',
      '10',
      '--retries',
      '2',
      '--js-runtimes',
      `node:${process.execPath}`,
      '-j',
      '-f',
      'ba[ext=m4a]/ba[acodec^=mp4a]/ba',
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
    execFile('yt-dlp', args, { maxBuffer: 12 * 1024 * 1024, timeout: 60000 }, (err, stdout) => {
      if (err) {
        if (err.code === 'ENOENT') ytdlpAvailable = false;
        resolve({ missingBinary: err.code === 'ENOENT', entry: null });
        return;
      }
      try {
        const j = JSON.parse(stdout);
        if (!j?.url) {
          resolve({ missingBinary: false, entry: null });
          return;
        }
        const subGroup = j.subtitles?.en || j.automatic_captions?.en || [];
        const json3Sub = Array.isArray(subGroup) ? subGroup.find((s) => s.ext === 'json3') : null;
        const mime =
          j.ext === 'm4a' || String(j.acodec || '').startsWith('mp4a')
            ? 'audio/mp4'
            : j.ext === 'webm' || String(j.acodec || '').includes('opus')
              ? 'audio/webm'
              : 'audio/mp4';
        const httpHeaders = j.http_headers && typeof j.http_headers === 'object' ? { ...j.http_headers } : {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        };
        resolve({
          missingBinary: false,
          entry: {
            videoId,
            title: String(j.title || ''),
            author: String(j.artist || j.uploader || j.channel || '').replace(/\s*-\s*Topic$/i, '').trim(),
            url: j.url,
            mimeType: mime,
            contentLength: Number(j.filesize || j.filesize_approx || 0) || 0,
            durationSec: Number(j.duration || 0) || 200,
            userAgent: httpHeaders['User-Agent'] || 'Mozilla/5.0',
            httpHeaders,
            captionUrl: json3Sub?.url || '',
            fromYtDlp: true,
            resolvedAt: Date.now(),
          },
        });
      } catch {
        resolve({ missingBinary: false, entry: null });
      }
    });
  });
}

/**
 * Resolves a direct playable audio stream URL + YouTube caption URL, deduplicating concurrent requests.
 */
async function resolveAudioStream(videoId) {
  const cached = streamCache.get(videoId);
  if (cached && Date.now() - cached.resolvedAt < 120 * 60 * 1000) {
    return cached;
  }
  if (inFlightResolves.has(videoId)) {
    return inFlightResolves.get(videoId);
  }

  const work = (async () => {
    const ytdlpRes = await resolveViaYtDlp(videoId);
    if (ytdlpRes.entry) {
      streamCache.set(videoId, ytdlpRes.entry);
      return ytdlpRes.entry;
    }

    // Fallback to raw Innertube only when yt-dlp binary is absent on the system.
    if (!ytdlpRes.missingBinary) return null;

    const visitorData = await getVisitorData();
    for (const client of IOS_CLIENTS) {
      try {
        const payload = {
          context: {
            client: {
              clientName: client.clientName,
              clientVersion: client.clientVersion,
              osName: client.osName,
              osVersion: client.osVersion,
              deviceMake: client.deviceMake,
              deviceModel: client.deviceModel,
              androidSdkVersion: client.androidSdkVersion,
              hl: 'en',
              gl: 'US',
              visitorData,
            },
          },
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
        };
        const headers = {
          'Content-Type': 'application/json',
          'User-Agent': client.userAgent,
          'X-YouTube-Client-Name': client.clientId,
          'X-YouTube-Client-Version': client.clientVersion,
        };
        if (visitorData) headers['X-Goog-Visitor-Id'] = visitorData;

        const r = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        if (!r.ok) continue;
        const pj = await r.json();
        if (pj?.playabilityStatus?.status !== 'OK') continue;

        const formats = pj?.streamingData?.adaptiveFormats || [];
        const audioOnly = formats
          .filter((f) => typeof f.url === 'string' && String(f.mimeType || '').startsWith('audio/'))
          .sort((a, b) => {
            const aMp4 = String(a.mimeType).includes('audio/mp4') ? 1 : 0;
            const bMp4 = String(b.mimeType).includes('audio/mp4') ? 1 : 0;
            if (aMp4 !== bMp4) return bMp4 - aMp4;
            return (b.bitrate || 0) - (a.bitrate || 0);
          });

        const picked = audioOnly[0];
        if (!picked?.url) continue;

        const tracks = pj?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
        const captionTrack = tracks.find((t) => /^en/i.test(t.languageCode || '')) || tracks[0] || null;
        const durationSec = Number(pj?.videoDetails?.lengthSeconds || 0) || Math.round((Number(picked.approxDurationMs || 0)) / 1000) || 200;

        const entry = {
          videoId,
          title: String(pj?.videoDetails?.title || ''),
          author: String(pj?.videoDetails?.author || '').replace(/\s*-\s*Topic$/i, '').trim(),
          url: picked.url,
          mimeType: String(picked.mimeType || 'audio/mp4').split(';')[0],
          contentLength: Number(picked.contentLength || 0) || 0,
          durationSec,
          userAgent: client.userAgent,
          httpHeaders: { 'User-Agent': client.userAgent },
          captionUrl: captionTrack?.baseUrl ? `${captionTrack.baseUrl}&fmt=json3` : '',
          fromYtDlp: false,
          resolvedAt: Date.now(),
        };
        streamCache.set(videoId, entry);
        return entry;
      } catch {
        // try next client
      }
    }
    return null;
  })();

  inFlightResolves.set(videoId, work);
  try {
    return await work;
  } finally {
    inFlightResolves.delete(videoId);
  }
}

function prewarmAudioStream(videoId) {
  if (!videoId || streamCache.has(videoId) || inFlightResolves.size > 0) return;
  void resolveAudioStream(videoId).catch(() => {});
}

/**
 * Proxies audio bytes seamlessly for any track:
 * 1. Tries fast 320kbps AAC CDN (strictly verified title + artist match -> <1s, zero BotGuard/403).
 * 2. Falls back to yt-dlp / Innertube YouTube audio for YouTube-exclusive tracks & alternates.
 */
async function proxyAudioStream(videoId, req, res, opts = {}) {
  let title = String(opts.title || '').trim();
  let artist = String(opts.artist || '').trim();
  const targetDurSec = Number(opts.targetDurSec || 0) || 0;
  let fallbackQuery = String(opts.fallbackQuery || '').trim();

  if (!title && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    const oem = await fetchYouTubeOembed(videoId);
    if (oem) {
      title = oem.title;
      artist = artist || oem.author;
    }
  }
  if (!fallbackQuery && title) {
    fallbackQuery = `${artist && artist !== 'YouTube Music' ? artist + ' ' : ''}${title}`.trim();
  }

  let activeVid = videoId;
  let entry = title ? await resolveViaJioSaavn(title, artist, targetDurSec) : null;

  if (!entry) {
    entry = await resolveAudioStream(activeVid);
  }

  if (!entry && fallbackQuery) {
    const cleanWordRe = /\b(slowed|sped\s*up|reverb|nightcore|8d|remix|karaoke|instrumental|cover)\b/i;
    const normTitle = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/\(.*?\)|\[.*?\]|[^a-z0-9 ]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const wantMix = cleanWordRe.test(fallbackQuery);
    const alts = await searchYouTubeAudio(fallbackQuery, targetDurSec);
    for (const alt of alts) {
      if (alt.videoId === videoId) continue;
      if (!wantMix && cleanWordRe.test(alt.title)) continue;
      if (targetDurSec > 25 && alt.durationSec > 25 && Math.abs(alt.durationSec - targetDurSec) > 18) continue;
      const altNorm = normTitle(alt.title);
      const qNorm = normTitle(fallbackQuery);
      if (!altNorm || !(qNorm.includes(altNorm) || altNorm.includes(qNorm.split(' ').slice(0, 2).join(' ')))) continue;
      const candidateEntry = await resolveAudioStream(alt.videoId);
      if (candidateEntry) {
        activeVid = alt.videoId;
        entry = candidateEntry;
        break;
      }
    }
  }

  if (!entry) {
    res.statusCode = 404;
    res.end('Audio stream unavailable');
    return;
  }

  const baseHeaders = entry.httpHeaders || { 'User-Agent': entry.userAgent };
  const reqHeaders = { ...baseHeaders };
  if (req.headers.range) reqHeaders.Range = req.headers.range;

  let mediaRes = await fetch(entry.url, { headers: reqHeaders });
  if (mediaRes.status === 403 || mediaRes.status === 410) {
    if (entry.fromSaavn) {
      saavnCache.delete(entry.videoId);
      entry = await resolveViaJioSaavn(title, artist, targetDurSec);
    } else {
      streamCache.delete(activeVid);
      entry = await resolveAudioStream(activeVid);
    }
    if (!entry) {
      res.statusCode = 502;
      res.end('Stream refresh failed');
      return;
    }
    const refreshHeaders = { ...(entry.httpHeaders || { 'User-Agent': entry.userAgent }) };
    if (req.headers.range) refreshHeaders.Range = req.headers.range;
    mediaRes = await fetch(entry.url, { headers: refreshHeaders });
  }

  res.statusCode = mediaRes.status;
  res.setHeader('Content-Type', mediaRes.headers.get('content-type') || entry.mimeType || 'audio/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  const cr = mediaRes.headers.get('content-range');
  if (cr) res.setHeader('Content-Range', cr);
  const cl = mediaRes.headers.get('content-length');
  if (cl) res.setHeader('Content-Length', cl);
  res.setHeader('Cache-Control', 'no-store');

  if (!mediaRes.body) {
    res.end();
    return;
  }
  const nodeStream = Readable.fromWeb(mediaRes.body);
  nodeStream.on('error', () => {
    if (!res.destroyed) res.destroy();
  });
  res.on('close', () => {
    if (!res.writableEnded) nodeStream.destroy();
  });
  nodeStream.pipe(res);
}

function parseLrcServer(lrcText) {
  const out = [];
  const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const rawLine of String(lrcText || '').split(/\r?\n/)) {
    tagRe.lastIndex = 0;
    const times = [];
    let match;
    while ((match = tagRe.exec(rawLine)) !== null) {
      const m = Number(match[1]);
      const s = Number(match[2]);
      const frac = match[3] ? Number(match[3].padEnd(3, '0').slice(0, 3)) / 1000 : 0;
      times.push(m * 60 + s + frac);
    }
    const text = rawLine.replace(tagRe, '').trim();
    if (times.length > 0 && text) {
      for (const t of times) out.push({ timeSec: t, text });
    }
  }
  out.sort((a, b) => a.timeSec - b.timeSec);
  return out;
}

/**
 * OpenTune-style synced lyrics fetcher: LRCLIB + LyricsPlus mirrors + YouTube player captions.
 */
async function fetchSyncedLyrics({ videoId = '', title = '', artist = '', durationSec = 0 }) {
  const cleanTitle = title.replace(/\(.*?\)|\[.*?\]|official|audio|lyrics|lyric video/gi, '').trim() || title;
  const cleanArtist = artist.replace(/\s*-\s*Topic$/i, '').trim();

  // 1. LRCLIB exact + search (ignore sparse/placeholder entries with < 4 lines when richer lyrics exist)
  let fallbackShortLines = [];
  try {
    if (cleanTitle && cleanArtist) {
      const gUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}${durationSec > 10 ? `&duration=${Math.round(durationSec)}` : ''}`;
      const r = await fetch(gUrl, { headers: { Accept: 'application/json' } });
      if (r.ok) {
        const j = await r.json();
        if (j?.syncedLyrics) {
          const parsed = parseLrcServer(j.syncedLyrics);
          if (parsed.length >= 4) return { lines: parsed, source: 'LRCLIB' };
          if (parsed.length > 0) fallbackShortLines = parsed;
        }
      }
    }
    const sQ = `${cleanArtist} ${cleanTitle}`.trim();
    if (sQ) {
      const sr = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(sQ)}`, {
        headers: { Accept: 'application/json' },
      });
      if (sr.ok) {
        const arr = await sr.json();
        const normT = cleanTitle.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
        const normA = cleanArtist.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
        const scored = (Array.isArray(arr) ? arr : [])
          .filter((x) => Boolean(x.syncedLyrics))
          .map((x) => {
            const parsed = parseLrcServer(x.syncedLyrics);
            const xt = String(x.trackName || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
            const xa = String(x.artistName || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
            const titleExact = xt === normT ? 2 : normT && xt && (xt.includes(normT) || normT.includes(xt)) ? 1 : 0;
            const artistMatch = normA && xa && (xa.includes(normA) || normA.includes(xa)) ? 1 : 0;
            const richScore = parsed.length >= 4 ? 10 : 0;
            return { parsed, score: richScore + titleExact * 4 + artistMatch * 3 + Math.min(parsed.length, 60) * 0.05 };
          })
          .filter((x) => x.parsed.length > 0)
          .sort((a, b) => b.score - a.score);
        if (scored[0] && scored[0].parsed.length >= 4) {
          return { lines: scored[0].parsed, source: 'LRCLIB' };
        }
        if (scored[0] && fallbackShortLines.length === 0) {
          fallbackShortLines = scored[0].parsed;
        }
      }
    }
  } catch {
    // try LyricsPlus
  }

  // 2. OpenTune LyricsPlus mirrors
  for (const host of ['https://lyricsplus.prjktla.my.id', 'https://lyricsplus.binimum.org']) {
    try {
      const u = `${host}/v2/lyrics/get?title=${encodeURIComponent(cleanTitle)}&artist=${encodeURIComponent(cleanArtist)}${durationSec > 10 ? `&duration=${Math.round(durationSec)}` : ''}`;
      const r = await fetch(u, { signal: AbortSignal.timeout(4500) });
      if (!r.ok) continue;
      const data = await r.json();
      const lines = (data?.lyrics || [])
        .filter((l) => typeof l.time === 'number' && (l.text || (Array.isArray(l.syllabus) && l.syllabus.length)))
        .map((l) => ({
          timeSec: l.time / 1000,
          text: String(l.text || l.syllabus.map((s) => s.text || '').join('')).trim(),
        }))
        .filter((l) => l.text);
      if (lines.length > 0) return { lines, source: 'LyricsPlus' };
    } catch {
      // try next mirror
    }
  }

  // 3. YouTube timed captions fallback (from Innertube captionTracks)
  if (videoId) {
    try {
      const entry = await resolveAudioStream(videoId);
      if (entry?.captionUrl) {
        const cr = await fetch(entry.captionUrl, { headers: { 'User-Agent': entry.userAgent } });
        if (cr.ok) {
          const cj = await cr.json();
          const lines = (cj?.events || [])
            .map((ev) => {
              const t = Number(ev.tStartMs || 0) / 1000;
              const txt = (ev.segs || []).map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
              return txt ? { timeSec: t, text: txt } : null;
            })
            .filter(Boolean);
          if (lines.length > 0) return { lines, source: 'YouTube Captions' };
        }
      }
    } catch {
      // ignore caption errors
    }
  }

  if (fallbackShortLines.length > 0) return { lines: fallbackShortLines, source: 'LRCLIB' };
  return { lines: [], source: 'None' };
}

module.exports = { searchYouTubeAudio, resolveAudioStream, prewarmAudioStream, proxyAudioStream, fetchSyncedLyrics, fetchYouTubeOembed };

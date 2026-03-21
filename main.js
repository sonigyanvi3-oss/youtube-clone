'use strict';



const YT_API_BASE = 'https://www.googleapis.com/youtube/v3';
const MAX_RESULTS = 24;



let apiKey = localStorage.getItem('yt_clone_apikey') || '';
let currentQuery = 'trending';
let nextPageToken = '';
let ytPlayer = null;
let currentVideoId = null;
let liked = new Set(JSON.parse(localStorage.getItem('liked') || '[]'));
let subscribed = new Set(JSON.parse(localStorage.getItem('subscribed') || '[]'));
let theme = localStorage.getItem('yt_theme') || 'dark';
let sidebarCollapsed = false;
let descExpanded = false;

// ── HELPERS ───────────────────────────────────────────────────────────────────

const $ = id => document.getElementById(id);
const fmtNum = n => {
  if (!n) return '';
  n = parseInt(n);
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return n.toString();
};
const timeAgo = iso => {
  if (!iso) return '';
  const diff = (Date.now() - new Date(iso)) / 1000;
  if (diff < 3600) return Math.floor(diff / 60) + ' minutes ago';
  if (diff < 86400) return Math.floor(diff / 3600) + ' hours ago';
  if (diff < 2592000) return Math.floor(diff / 86400) + ' days ago';
  if (diff < 31536000) return Math.floor(diff / 2592000) + ' months ago';
  return Math.floor(diff / 31536000) + ' years ago';
};
const parseDuration = iso => {
  if (!iso) return '';
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return '';
  const h = parseInt(m[1] || 0), min = parseInt(m[2] || 0), s = parseInt(m[3] || 0);
  if (h > 0) return `${h}:${String(min).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return `${min}:${String(s).padStart(2,'0')}`;
};
const channelInitial = name => (name || '?')[0].toUpperCase();

// ── API FETCH ─────────────────────────────────────────────────────────────────

async function ytFetch(endpoint, params) {
  const url = new URL(`${YT_API_BASE}/${endpoint}`);
  Object.entries({ key: apiKey, ...params }).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `HTTP ${res.status}`);
  }
  return res.json();
}

async function searchVideos(query, pageToken = '') {
  return ytFetch('search', {
    part: 'snippet',
    q: query,
    type: 'video',
    maxResults: MAX_RESULTS,
    pageToken,
    relevanceLanguage: 'en',
    safeSearch: 'none'
  });
}

async function getVideoDetails(ids) {
  return ytFetch('videos', {
    part: 'snippet,contentDetails,statistics',
    id: ids.join(',')
  });
}

async function getChannelDetails(ids) {
  return ytFetch('channels', {
    part: 'snippet,statistics',
    id: ids.join(',')
  });
}

async function getRelatedVideos(videoId) {
  return ytFetch('search', {
    part: 'snippet',
    relatedToVideoId: videoId,
    type: 'video',
    maxResults: 15
  }).catch(() => ({ items: [] }));
}

// ── RENDER GRID ───────────────────────────────────────────────────────────────

function renderSkeletons(n = 24) {
  $('yt-grid').innerHTML = Array.from({ length: n }, () => `
    <div class="yt-card">
      <div class="skel skel-thumb"></div>
      <div class="card-body">
        <div class="skel skel-avatar"></div>
        <div style="flex:1">
          <div class="skel skel-line" style="width:92%;margin-top:2px"></div>
          <div class="skel skel-line" style="width:65%"></div>
          <div class="skel skel-line" style="width:50%"></div>
        </div>
      </div>
    </div>
  `).join('');
}

async function loadVideos(query, append = false) {
  if (!apiKey) {
    renderDemoCards();
    return;
  }
  if (!append) {
    renderSkeletons(MAX_RESULTS);
    nextPageToken = '';
  }
  try {
    const searchData = await searchVideos(query, append ? nextPageToken : '');
    nextPageToken = searchData.nextPageToken || '';
    $('load-more-area').style.display = nextPageToken ? 'block' : 'none';

    if (!searchData.items?.length) {
      $('yt-grid').innerHTML = `<div style="grid-column:1/-1;padding:60px 0;text-align:center;color:var(--yt-text2)">No results found for "<strong>${query}</strong>"</div>`;
      return;
    }

    const videoIds = searchData.items.map(i => i.id.videoId).filter(Boolean);
    const [detailsData] = await Promise.all([getVideoDetails(videoIds)]);
    const detailsMap = {};
    detailsData.items?.forEach(v => { detailsMap[v.id] = v; });

    const cards = searchData.items.map(item => {
      const vid = item.id.videoId;
      if (!vid) return '';
      const detail = detailsMap[vid];
      const snip = detail?.snippet || item.snippet;
      const stats = detail?.statistics || {};
      const duration = parseDuration(detail?.contentDetails?.duration);
      const thumb = snip?.thumbnails?.high?.url || snip?.thumbnails?.medium?.url || snip?.thumbnails?.default?.url || '';
      const title = snip?.title || '';
      const channel = snip?.channelTitle || '';
      const views = stats?.viewCount ? fmtNum(stats.viewCount) + ' views' : '';
      const ago = timeAgo(snip?.publishedAt);
      const chInitial = channelInitial(channel);

      return `
        <div class="yt-card" data-vid="${vid}" data-title="${encodeURIComponent(title)}" data-channel="${encodeURIComponent(channel)}" tabindex="0" role="button" aria-label="${title}">
          <div class="card-thumb-wrap">
            <img src="${thumb}" alt="" loading="lazy" onerror="this.src='https://picsum.photos/seed/${vid}/480/270'" />
            <div class="card-hover-play">
              <svg height="48" viewBox="0 0 24 24" width="48"><path fill="white" d="M8 5v14l11-7z"/></svg>
            </div>
            ${duration === 'LIVE' ? '<span class="live-tag">● LIVE</span>' : duration ? `<span class="card-duration">${duration}</span>` : ''}
          </div>
          <div class="card-body">
            <div class="card-ch-avatar">${chInitial}</div>
            <div class="card-info">
              <div class="card-title">${title}</div>
              <div class="card-channel">
                ${channel}
                <svg class="verified-check" height="14" viewBox="0 0 24 24" width="14"><path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
              </div>
              <div class="card-stats">${[views, ago].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    if (append) {
      $('yt-grid').insertAdjacentHTML('beforeend', cards);
    } else {
      $('yt-grid').innerHTML = cards;
    }

    // Bind clicks
    $('yt-grid').querySelectorAll('.yt-card[data-vid]').forEach(card => {
      card.addEventListener('click', () => openWatch(card.dataset.vid, decodeURIComponent(card.dataset.title), decodeURIComponent(card.dataset.channel)));
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') openWatch(card.dataset.vid, decodeURIComponent(card.dataset.title), decodeURIComponent(card.dataset.channel)); });
    });

  } catch (e) {
    $('yt-grid').innerHTML = `
      <div style="grid-column:1/-1;padding:48px 24px;text-align:center;">
        <div style="color:var(--yt-red);font-size:16px;margin-bottom:8px">⚠ API Error</div>
        <div style="color:var(--yt-text2);font-size:14px">${e.message}</div>
        <div style="color:var(--yt-text3);font-size:13px;margin-top:8px">Check your API key and make sure YouTube Data API v3 is enabled.</div>
      </div>`;
    console.error('YouTube API error:', e);
  }
}

// Demo cards 
function renderDemoCards() {
  const demos = [
    { vid: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', channel: 'Rick Astley', views: '1.4B views', ago: '15 years ago', dur: '3:33' },
    { vid: 'kJQP7kiw5Fk', title: 'Despacito', channel: 'Luis Fonsi', views: '8.3B views', ago: '7 years ago', dur: '4:42' },
    { vid: 'JGwWNGJdvx8', title: 'Shape of You', channel: 'Ed Sheeran', views: '6.1B views', ago: '7 years ago', dur: '4:24' },
    { vid: 'CevxZvSJLk8', title: 'Uptown Funk', channel: 'Mark Ronson ft Bruno Mars', views: '5.0B views', ago: '9 years ago', dur: '4:00' },
    { vid: 'OPf0YbXqDm0', title: 'Mark Ronson - Uptown Funk', channel: 'Mark Ronson', views: '4.4B views', ago: '9 years ago', dur: '3:52' },
    { vid: 'RgKAFK5djSk', title: 'See You Again', channel: 'Wiz Khalifa', views: '5.6B views', ago: '9 years ago', dur: '3:58' },
    { vid: 'YQHsXMglC9A', title: 'Hello', channel: 'Adele', views: '3.3B views', ago: '8 years ago', dur: '6:07' },
    { vid: '09R8_2nJtjg', title: 'Sugar', channel: 'Maroon 5', views: '3.6B views', ago: '10 years ago', dur: '5:02' },
    { vid: 'nfWlot6h_JM', title: 'Shake It Off', channel: 'Taylor Swift', views: '3.7B views', ago: '10 years ago', dur: '3:39' },
    { vid: 'KQ6zr6kCPj8', title: 'PPAP', channel: 'Piko-Taro', views: '300M views', ago: '7 years ago', dur: '0:45' },
    { vid: 'fLexgOxsZu0', title: 'Minecraft Tutorial', channel: 'Minecraft', views: '45M views', ago: '3 years ago', dur: '12:30' },
    { vid: 'OE7wUr1QLIY', title: 'Funny Moments Compilation', channel: 'Viral Clips', views: '12M views', ago: '1 year ago', dur: '10:22' },
  ];

  $('yt-grid').innerHTML = demos.map(d => `
    <div class="yt-card" data-vid="${d.vid}" data-title="${encodeURIComponent(d.title)}" data-channel="${encodeURIComponent(d.channel)}" tabindex="0" role="button" aria-label="${d.title}">
      <div class="card-thumb-wrap">
        <img src="https://img.youtube.com/vi/${d.vid}/hqdefault.jpg" alt="" loading="lazy" />
        <div class="card-hover-play">
          <svg height="48" viewBox="0 0 24 24" width="48"><path fill="white" d="M8 5v14l11-7z"/></svg>
        </div>
        <span class="card-duration">${d.dur}</span>
      </div>
      <div class="card-body">
        <div class="card-ch-avatar">${channelInitial(d.channel)}</div>
        <div class="card-info">
          <div class="card-title">${d.title}</div>
          <div class="card-channel">${d.channel}
            <svg class="verified-check" height="14" viewBox="0 0 24 24" width="14"><path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
          </div>
          <div class="card-stats">${d.views} · ${d.ago}</div>
        </div>
      </div>
    </div>
  `).join('');

  $('yt-grid').querySelectorAll('.yt-card[data-vid]').forEach(card => {
    card.addEventListener('click', () => openWatch(card.dataset.vid, decodeURIComponent(card.dataset.title), decodeURIComponent(card.dataset.channel)));
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') openWatch(card.dataset.vid, decodeURIComponent(card.dataset.title), decodeURIComponent(card.dataset.channel)); });
  });
}

// ── WATCH PAGE ────────────────────────────────────────────────────────────────

async function openWatch(videoId, title, channelName) {
  currentVideoId = videoId;
  descExpanded = false;

  // Show watch page
  $('watch-page').style.display = 'block';
  document.body.style.overflow = 'hidden';

  // Set basic info immediately
  $('watch-title').textContent = decodeURIComponent(title || '');
  $('watch-ch-name').textContent = decodeURIComponent(channelName || '');
  $('watch-ch-avatar').textContent = channelInitial(decodeURIComponent(channelName || ''));
  $('watch-ch-subs').textContent = '';
  $('desc-stats').textContent = '';
  $('desc-text').textContent = 'Loading...';
  $('desc-text').classList.remove('expanded');
  $('desc-toggle').textContent = 'Show more';
  $('like-count').textContent = 'Like';

  // Subscribe state
  const subBtn = $('subscribe-btn');
  subBtn.textContent = subscribed.has(videoId) ? 'Subscribed' : 'Subscribe';
  subBtn.classList.toggle('subscribed', subscribed.has(videoId));

  // Like state
  $('like-btn').classList.toggle('liked', liked.has(videoId));

  // Init/update player
  initOrLoadPlayer(videoId);

  // Load related 
  loadRelated(videoId);

  
  if (apiKey) {
    try {
      const data = await getVideoDetails([videoId]);
      const v = data.items?.[0];
      if (v) {
        const snip = v.snippet;
        const stats = v.statistics;
        $('watch-title').textContent = snip.title;
        $('watch-ch-name').textContent = snip.channelTitle;
        $('watch-ch-avatar').textContent = channelInitial(snip.channelTitle);
        const views = stats?.viewCount ? fmtNum(stats.viewCount) + ' views' : '';
        const ago = timeAgo(snip.publishedAt);
        $('desc-stats').textContent = [views, ago].filter(Boolean).join('  ·  ');
        $('desc-text').textContent = snip.description || '';
        const likeC = stats?.likeCount ? fmtNum(stats.likeCount) : '';
        $('like-count').textContent = likeC || 'Like';

        getChannelDetails([snip.channelId]).then(chData => {
          const ch = chData.items?.[0];
          if (ch) {
            const subs = ch.statistics?.subscriberCount;
            $('watch-ch-subs').textContent = subs ? fmtNum(subs) + ' subscribers' : '';
          }
        }).catch(() => {});
      }
    } catch (e) {
      console.warn('Video details error:', e);
    }
  } else {
    $('desc-stats').textContent = 'Demo mode — add API key for full details';
    $('desc-text').textContent = 'This is a YouTube clone. Add your YouTube Data API v3 key to load real video information.\n\nThe video above is fully playable via the YouTube IFrame Player API!';
  }
}

function closeWatch() {
  $('watch-page').style.display = 'none';
  document.body.style.overflow = '';
  if (ytPlayer && typeof ytPlayer.stopVideo === 'function') {
    ytPlayer.stopVideo();
  }
  currentVideoId = null;
}

// ── YOUTUBE IFRAME PLAYER ────────────────────────────────────────────────────

let ytApiReady = false;
const pendingVideoId = { id: null };

window.onYouTubeIframeAPIReady = () => {
  ytApiReady = true;
  if (pendingVideoId.id) initOrLoadPlayer(pendingVideoId.id);
};

function initOrLoadPlayer(videoId) {
  if (!ytApiReady) {
    pendingVideoId.id = videoId;
    return;
  }
  if (ytPlayer) {
    ytPlayer.loadVideoById(videoId);
    return;
  }
  // Create player div fresh
  $('yt-iframe-player').innerHTML = '';
  ytPlayer = new YT.Player('yt-iframe-player', {
    videoId,
    playerVars: {
      autoplay: 1,
      rel: 0,
      modestbranding: 1,
      enablejsapi: 1,
      origin: window.location.origin
    },
    events: {
      onReady: e => e.target.playVideo(),
      onError: e => console.warn('Player error:', e.data)
    }
  });
}

// ── RELATED VIDEOS ────────────────────────────────────────────────────────────

async function loadRelated(videoId) {
  $('related-list').innerHTML = Array(8).fill(0).map(() => `
    <div class="rel-card">
      <div class="rel-thumb skel"></div>
      <div class="rel-info">
        <div class="skel skel-line" style="width:90%"></div>
        <div class="skel skel-line" style="width:65%"></div>
        <div class="skel skel-line" style="width:50%"></div>
      </div>
    </div>
  `).join('');

  if (!apiKey) {
    // Demo related
    const demos = [
      { vid: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', channel: 'Rick Astley', views: '1.4B', dur: '3:33' },
      { vid: 'kJQP7kiw5Fk', title: 'Despacito – Luis Fonsi', channel: 'Universal Music', views: '8.3B', dur: '4:42' },
      { vid: 'JGwWNGJdvx8', title: 'Shape of You', channel: 'Ed Sheeran', views: '6.1B', dur: '4:24' },
      { vid: 'CevxZvSJLk8', title: 'Uptown Funk', channel: 'Mark Ronson', views: '4.9B', dur: '4:00' },
      { vid: 'YQHsXMglC9A', title: 'Hello', channel: 'Adele', views: '3.3B', dur: '6:07' },
      { vid: 'RgKAFK5djSk', title: 'See You Again', channel: 'Wiz Khalifa', views: '5.6B', dur: '3:58' },
      { vid: 'nfWlot6h_JM', title: 'Shake It Off', channel: 'Taylor Swift', views: '3.7B', dur: '3:39' },
      { vid: '09R8_2nJtjg', title: 'Sugar', channel: 'Maroon 5', views: '3.6B', dur: '5:02' },
    ].filter(d => d.vid !== videoId);
    renderRelatedCards(demos.map(d => ({
      vid: d.vid,
      thumb: `https://img.youtube.com/vi/${d.vid}/mqdefault.jpg`,
      title: d.title,
      channel: d.channel,
      stats: `${d.views} views`,
      dur: d.dur
    })));
    return;
  }

  try {
    const data = await getRelatedVideos(videoId);
    if (!data.items?.length) { $('related-list').innerHTML = ''; return; }
    const ids = data.items.map(i => i.id?.videoId).filter(Boolean);
    const details = await getVideoDetails(ids);
    const detMap = {};
    details.items?.forEach(v => { detMap[v.id] = v; });

    const items = data.items.map(item => {
      const vid = item.id?.videoId;
      if (!vid) return null;
      const d = detMap[vid];
      const snip = d?.snippet || item.snippet;
      const stats = d?.statistics || {};
      return {
        vid,
        thumb: snip?.thumbnails?.medium?.url || `https://img.youtube.com/vi/${vid}/mqdefault.jpg`,
        title: snip?.title || '',
        channel: snip?.channelTitle || '',
        stats: stats?.viewCount ? fmtNum(stats.viewCount) + ' views' : '',
        dur: parseDuration(d?.contentDetails?.duration)
      };
    }).filter(Boolean);
    renderRelatedCards(items);
  } catch (e) {
    console.warn('Related videos error:', e);
    $('related-list').innerHTML = '';
  }
}

function renderRelatedCards(items) {
  $('related-list').innerHTML = items.map(item => `
    <div class="rel-card" data-vid="${item.vid}" data-title="${encodeURIComponent(item.title)}" data-channel="${encodeURIComponent(item.channel)}">
      <div class="rel-thumb">
        <img src="${item.thumb}" alt="" loading="lazy" onerror="this.src='https://img.youtube.com/vi/${item.vid}/mqdefault.jpg'" />
        ${item.dur ? `<span class="rel-duration">${item.dur}</span>` : ''}
      </div>
      <div class="rel-info">
        <div class="rel-title">${item.title}</div>
        <div class="rel-channel">${item.channel}</div>
        <div class="rel-views">${item.stats}</div>
      </div>
    </div>
  `).join('');

  $('related-list').querySelectorAll('.rel-card').forEach(card => {
    card.addEventListener('click', () => {
      openWatch(card.dataset.vid, decodeURIComponent(card.dataset.title), decodeURIComponent(card.dataset.channel));
    });
  });
}

// ── SEARCH ────────────────────────────────────────────────────────────────────

let searchDebounce = null;
const searchInput = $('search-input');
const searchX = $('search-x');

searchInput.addEventListener('input', () => {
  searchX.style.display = searchInput.value ? 'flex' : 'none';
  clearTimeout(searchDebounce);
  if (!searchInput.value.trim()) return;
  searchDebounce = setTimeout(() => {
    currentQuery = searchInput.value.trim();
    document.querySelectorAll('.yt-chip').forEach(c => c.classList.remove('active'));
    loadVideos(currentQuery);
  }, 500);
});

searchInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && searchInput.value.trim()) {
    currentQuery = searchInput.value.trim();
    document.querySelectorAll('.yt-chip').forEach(c => c.classList.remove('active'));
    loadVideos(currentQuery);
  }
});

$('search-btn').addEventListener('click', () => {
  if (searchInput.value.trim()) {
    currentQuery = searchInput.value.trim();
    document.querySelectorAll('.yt-chip').forEach(c => c.classList.remove('active'));
    loadVideos(currentQuery);
  }
});

searchX.addEventListener('click', () => {
  searchInput.value = '';
  searchX.style.display = 'none';
});

// ── CHIPS ─────────────────────────────────────────────────────────────────────

document.querySelectorAll('.yt-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.yt-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    currentQuery = chip.dataset.q;
    searchInput.value = '';
    searchX.style.display = 'none';
    loadVideos(currentQuery);
  });
});

// ── SIDEBAR ───────────────────────────────────────────────────────────────────

const sidebar = $('yt-sidebar');
const sOverlay = $('s-overlay');
const main = $('yt-main');

$('sidebar-toggle').addEventListener('click', () => {
  if (window.innerWidth <= 900) {
    sidebar.classList.toggle('mobile-open');
    sOverlay.classList.toggle('show');
  } else {
    sidebarCollapsed = !sidebarCollapsed;
    sidebar.classList.toggle('collapsed', sidebarCollapsed);
    main.classList.toggle('sb-collapsed', sidebarCollapsed);
  }
});

sOverlay.addEventListener('click', () => {
  sidebar.classList.remove('mobile-open');
  sOverlay.classList.remove('show');
});

// Sidebar nav items
document.querySelectorAll('.s-item').forEach(item => {
  item.addEventListener('click', e => {
    e.preventDefault();
    document.querySelectorAll('.s-item').forEach(s => s.classList.remove('active'));
    item.classList.add('active');
    const q = item.dataset.q;
    if (q) {
      currentQuery = q;
      searchInput.value = '';
      searchX.style.display = 'none';
      document.querySelectorAll('.yt-chip').forEach(c => c.classList.remove('active'));
      loadVideos(q);
    }
    if (window.innerWidth <= 900) {
      sidebar.classList.remove('mobile-open');
      sOverlay.classList.remove('show');
    }
  });
});

// ── API KEY MODAL ─────────────────────────────────────────────────────────────

$('open-apikey-modal').addEventListener('click', () => {
  $('apikey-modal-wrap').style.display = 'flex';
  $('apikey-field').value = apiKey;
  $('apikey-field').focus();
});
$('apikey-close').addEventListener('click', () => { $('apikey-modal-wrap').style.display = 'none'; });
$('apikey-cancel-btn').addEventListener('click', () => { $('apikey-modal-wrap').style.display = 'none'; });

$('apikey-save-btn').addEventListener('click', () => {
  const val = $('apikey-field').value.trim();
  if (!val) { $('apikey-field').style.borderColor = 'red'; return; }
  apiKey = val;
  localStorage.setItem('yt_clone_apikey', apiKey);
  $('apikey-modal-wrap').style.display = 'none';
  $('api-banner').style.display = 'none';
  loadVideos(currentQuery);
});

$('apikey-field').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('apikey-save-btn').click();
});

// ── LIKE / SUBSCRIBE / DESC ───────────────────────────────────────────────────

$('like-btn').addEventListener('click', () => {
  if (!currentVideoId) return;
  if (liked.has(currentVideoId)) liked.delete(currentVideoId);
  else liked.add(currentVideoId);
  $('like-btn').classList.toggle('liked', liked.has(currentVideoId));
  localStorage.setItem('liked', JSON.stringify([...liked]));
});

$('subscribe-btn').addEventListener('click', () => {
  if (!currentVideoId) return;
  if (subscribed.has(currentVideoId)) subscribed.delete(currentVideoId);
  else subscribed.add(currentVideoId);
  const subBtn = $('subscribe-btn');
  subBtn.textContent = subscribed.has(currentVideoId) ? 'Subscribed' : 'Subscribe';
  subBtn.classList.toggle('subscribed', subscribed.has(currentVideoId));
  localStorage.setItem('subscribed', JSON.stringify([...subscribed]));
});

$('desc-toggle').addEventListener('click', () => {
  descExpanded = !descExpanded;
  $('desc-text').classList.toggle('expanded', descExpanded);
  $('desc-toggle').textContent = descExpanded ? 'Show less' : 'Show more';
});

$('share-btn').addEventListener('click', () => {
  const url = `https://www.youtube.com/watch?v=${currentVideoId}`;
  navigator.clipboard?.writeText(url).then(() => {
    $('share-btn').innerHTML = `<svg height="20" viewBox="0 0 24 24" width="20"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" fill="currentColor"/></svg> Copied!`;
    setTimeout(() => {
      $('share-btn').innerHTML = `<svg height="20" viewBox="0 0 24 24" width="20"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92 1.61 0 2.92-1.31 2.92-2.92s-1.31-2.92-2.92-2.92z" fill="currentColor"/></svg> Share`;
    }, 2000);
  });
});

// Back button + ESC
$('watch-back').addEventListener('click', closeWatch);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('watch-page').style.display !== 'none') closeWatch();
});

// ── HOME LINK ────────────────────────────────────────────────────────────────

$('home-link').addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('.yt-chip').forEach(c => c.classList.toggle('active', c.dataset.q === 'trending'));
  document.querySelectorAll('.s-item').forEach(s => s.classList.toggle('active', s.dataset.q === 'trending'));
  currentQuery = 'trending';
  searchInput.value = '';
  searchX.style.display = 'none';
  loadVideos('trending');
});

// ── LOAD MORE ─────────────────────────────────────────────────────────────────

$('load-more-btn').addEventListener('click', () => loadVideos(currentQuery, true));

// ── THEME ─────────────────────────────────────────────────────────────────────

function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark');
  $('fab-moon').style.display = t === 'dark' ? '' : 'none';
  $('fab-sun').style.display = t === 'light' ? '' : 'none';
  localStorage.setItem('yt_theme', t);
}

$('theme-fab').addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  applyTheme(theme);
});

// ── RESIZE ────────────────────────────────────────────────────────────────────

window.addEventListener('resize', () => {
  if (window.innerWidth > 900) {
    sidebar.classList.remove('mobile-open');
    sOverlay.classList.remove('show');
  }
});



applyTheme(theme);


if (apiKey) {
  $('api-banner').style.display = 'none';
}


loadVideos(currentQuery);

export interface YtAccountSession {
  signedIn: boolean;
  email: string;
  name: string;
  picture: string;
  accessToken: string;
  expiresAt: number;
}

export interface YtUserPlaylist {
  id: string;
  title: string;
  itemCount: number;
  thumbnail: string;
}

export interface YtPlaylistTrack {
  videoId: string;
  title: string;
  artist: string;
}

const CLIENT_ID_KEY = 'velocity_chill_google_client_id';
const SESSION_KEY = 'velocity_chill_yt_session_v1';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface GoogleOAuthClient {
  requestAccessToken(opts?: { prompt?: string }): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient(cfg: {
            client_id: string;
            scope: string;
            callback: (resp: GoogleTokenResponse) => void;
          }): GoogleOAuthClient;
        };
      };
    };
  }
}

export function getStoredGoogleClientId(): string {
  try {
    return localStorage.getItem(CLIENT_ID_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredGoogleClientId(clientId: string): void {
  try {
    localStorage.setItem(CLIENT_ID_KEY, clientId.trim());
  } catch {
    // ignore storage errors
  }
}

export function getYtSession(): YtAccountSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as YtAccountSession;
    if (!parsed.signedIn || !parsed.accessToken || Date.now() > parsed.expiresAt) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signOutYtAccount(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

function loadGsiScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script')), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not reach Google Identity Services'));
    document.head.appendChild(s);
  });
}

export async function signInWithGoogleYouTube(clientIdInput?: string): Promise<YtAccountSession> {
  const clientId = (clientIdInput ?? getStoredGoogleClientId()).trim();
  if (!clientId) {
    throw new Error('Enter your Google OAuth Client ID in Settings > YT Account first.');
  }
  setStoredGoogleClientId(clientId);
  await loadGsiScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) throw new Error('Google OAuth client unavailable.');

  const tokenResp = await new Promise<GoogleTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'Google sign-in cancelled'));
        } else {
          resolve(resp);
        }
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });

  const accessToken = tokenResp.access_token!;
  const expiresAt = Date.now() + Math.max(600, Number(tokenResp.expires_in || 3500)) * 1000;

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const userJson = userRes.ok
    ? ((await userRes.json()) as { email?: string; name?: string; picture?: string })
    : {};

  const session: YtAccountSession = {
    signedIn: true,
    email: userJson.email || 'YouTube User',
    name: userJson.name || userJson.email || 'YouTube Account',
    picture: userJson.picture || '',
    accessToken,
    expiresAt,
  };
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
  return session;
}

export async function fetchUserYouTubePlaylists(accessToken: string): Promise<YtUserPlaylist[]> {
  const url = 'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=24';
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`YouTube API error (${res.status})`);
  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: { title?: string; thumbnails?: { medium?: { url?: string }; default?: { url?: string } } };
      contentDetails?: { itemCount?: number };
    }>;
  };
  return (data.items || []).map((it) => ({
    id: it.id,
    title: it.snippet?.title || 'Untitled Playlist',
    itemCount: it.contentDetails?.itemCount ?? 0,
    thumbnail: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || '',
  }));
}

export async function fetchYouTubePlaylistTracks(accessToken: string, playlistId: string): Promise<YtPlaylistTrack[]> {
  const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(playlistId)}&maxResults=35`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`YouTube playlist fetch error (${res.status})`);
  const data = (await res.json()) as {
    items?: Array<{
      snippet?: { title?: string; videoOwnerChannelTitle?: string };
      contentDetails?: { videoId?: string };
    }>;
  };
  return (data.items || [])
    .filter((it) => Boolean(it.contentDetails?.videoId))
    .map((it) => ({
      videoId: it.contentDetails!.videoId!,
      title: it.snippet?.title || 'YouTube Track',
      artist: (it.snippet?.videoOwnerChannelTitle || 'YouTube Music').replace(/ - Topic$/, ''),
    }));
}

import { useEffect, useRef } from 'react';

/**
 * YouTube playback for imported playlist videos.
 *
 * Uses the IFrame Player API rather than a bare <iframe> so the player can
 * report when a video ends — that drives the same auto-advance the local
 * <video> element gets from onEnded — and so keyboard shortcuts keep working.
 *
 * The API script is fetched from YouTube on first use and only when an external
 * video is actually opened, so a library of local files still plays offline.
 *
 * Opened through an IP address (a phone, tablet or the TV on the local
 * network: http://192.168.1.20:7777), YouTube refuses to play — error 150,
 * "doesn't allow it to play outside YouTube" — because the page embedding it
 * has no real address. There the player lives on a page of the website
 * instead (RELAY_URL), framed here, and the two talk by postMessage. The page
 * gets the same player object either way, so nothing else has to care.
 */

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const IFRAME_API_SRC = 'https://www.youtube.com/iframe_api';

/** The website's player page (homeworkouthero-app/public/embed/youtube.html). */
const RELAY_URL = 'https://homeworkouthero.com/embed/youtube.html';

/** For trying a new copy of the page before it's uploaded: set in the console. */
function relayUrl(): string {
  try {
    const override = localStorage.getItem('hwh.ytRelay');
    if (override && /^https:\/\//.test(override)) return override;
  } catch {
    // No storage: the website's page it is.
  }
  return RELAY_URL;
}

/** An address YouTube won't play under: an IPv4 or IPv6 address rather than a name. */
export function isIpAddress(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':') || hostname.startsWith('[');
}

/** Shared across mounts: the API script must only ever be injected once. */
let apiPromise: Promise<any> | null = null;

function loadIframeApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve, reject) => {
    // YouTube calls this global once the script finishes initialising. Chain any
    // existing handler so we never clobber another listener.
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };

    const script = document.createElement('script');
    script.src = IFRAME_API_SRC;
    script.async = true;
    script.onerror = () => {
      apiPromise = null; // let a later attempt retry once back online
      reject(new Error('Could not load the YouTube player'));
    };
    document.head.appendChild(script);
  });

  return apiPromise;
}

type ErrorReason = 'embed_blocked' | 'unavailable' | 'offline';

/** 101/150 mean the uploader disabled embedding: the video exists and plays on YouTube, just not here. */
const reasonFor = (code: unknown): ErrorReason =>
  code === 101 || code === 150 ? 'embed_blocked' : code === 'api' ? 'offline' : 'unavailable';

type Props = {
  /** YouTube video ID. */
  externalId: string;
  onEnded: () => void;
  onError: (message: ErrorReason) => void;
  /** Receives the player instance so the page can drive keyboard shortcuts. */
  onReady?: (player: any) => void;
  /**
   * TV mode: the remote drives our own controls under the video, so the
   * player's frame is kept out of focus where it would swallow the remote's
   * keys. The player itself is YouTube's own, untouched.
   */
  keepFocusOut?: boolean;
};

export default function YouTubeEmbed(props: Props) {
  return isIpAddress(window.location.hostname) ? <RelayedPlayer {...props} /> : <DirectPlayer {...props} />;
}

/** The player straight on this page: the desktop app and anything with a real address. */
function DirectPlayer({ externalId, onEnded, onError, onReady, keepFocusOut = false }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);

  // Keep the latest callbacks in refs so re-renders don't tear down the player.
  const handlers = useRef({ onEnded, onError, onReady });
  handlers.current = { onEnded, onError, onReady };

  useEffect(() => {
    let cancelled = false;

    loadIframeApi()
      .then(YT => {
        if (cancelled || !hostRef.current) return;

        playerRef.current = new YT.Player(hostRef.current, {
          videoId: externalId,
          playerVars: {
            autoplay: 1,
            rel: 0,          // don't trail unrelated channels' videos
            modestbranding: 1,
            playsinline: 1,
          },
          events: {
            onReady: (event: any) => {
              if (keepFocusOut) {
                const frame = event.target.getIframe?.() as HTMLIFrameElement | undefined;
                if (frame) frame.tabIndex = -1;
              }
              handlers.current.onReady?.(event.target);
            },
            onStateChange: (event: any) => {
              if (event.data === YT.PlayerState.ENDED) handlers.current.onEnded();
            },
            onError: (event: any) => handlers.current.onError(reasonFor(event.data)),
          },
        });
      })
      .catch(() => {
        if (!cancelled) handlers.current.onError('offline');
      });

    return () => {
      cancelled = true;
      try {
        playerRef.current?.destroy();
      } catch {
        // The iframe may already be gone if YouTube tore it down first.
      }
      playerRef.current = null;
    };
  }, [externalId, keepFocusOut]);

  // YT.Player replaces this node with the iframe, so it needs a wrapper it can
  // fill rather than being the sized element itself.
  return (
    <div className="player-youtube">
      <div ref={hostRef} />
    </div>
  );
}

/** How long the website's page gets to say it's ready before we call it unreachable. */
const RELAY_TIMEOUT_MS = 20_000;

/**
 * The player on the website's page, framed. Commands go to the page and the
 * page reports the player's state, time and length back several times a
 * second; the object handed to onReady answers from those reports, with the
 * same method names as YouTube's player.
 */
function RelayedPlayer({ externalId, onEnded, onError, onReady, keepFocusOut = false }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const handlers = useRef({ onEnded, onError, onReady });
  handlers.current = { onEnded, onError, onReady };

  const url = relayUrl();
  const relayOrigin = new URL(url).origin;
  const src = `${url}?v=${encodeURIComponent(externalId)}&origin=${encodeURIComponent(window.location.origin)}`;

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const status = { state: -1, time: 0, duration: 0, muted: false, volume: 100, rate: 1 };
    let ready = false;
    let failed = false;
    const send = (cmd: string, value?: number) => frame.contentWindow?.postMessage({ hwhYt: 1, cmd, value }, relayOrigin);

    const player = {
      playVideo: () => send('play'),
      pauseVideo: () => send('pause'),
      // Answered at once, so a seek shows on the scrubber before the next report.
      seekTo: (seconds: number) => { status.time = seconds; send('seek', seconds); },
      setPlaybackRate: (rate: number) => { status.rate = rate; send('rate', rate); },
      getPlaybackRate: () => status.rate,
      mute: () => { status.muted = true; send('mute'); },
      unMute: () => { status.muted = false; send('unmute'); },
      isMuted: () => status.muted,
      setVolume: (volume: number) => { status.volume = volume; send('volume', volume); },
      getVolume: () => status.volume,
      getCurrentTime: () => status.time,
      getDuration: () => status.duration,
      getPlayerState: () => status.state,
      getIframe: () => frame,
      destroy: () => {},
    };

    const fail = (reason: ErrorReason) => {
      if (failed) return;
      failed = true;
      handlers.current.onError(reason);
    };
    // The page never answering means the website (or the internet) can't be reached.
    const timer = window.setTimeout(() => { if (!ready) fail('offline'); }, RELAY_TIMEOUT_MS);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.origin !== relayOrigin) return;
      const d = event.data;
      if (!d || d.hwhYt !== 1) return;
      if (typeof d.state === 'number') status.state = d.state;
      if (typeof d.time === 'number') status.time = d.time;
      if (typeof d.duration === 'number') status.duration = d.duration;
      if (typeof d.muted === 'boolean') status.muted = d.muted;
      if (typeof d.volume === 'number') status.volume = d.volume;
      if (typeof d.rate === 'number') status.rate = d.rate;

      if (d.type === 'ready' && !ready) {
        ready = true;
        window.clearTimeout(timer);
        handlers.current.onReady?.(player);
      } else if (d.type === 'state' && d.state === 0) {
        handlers.current.onEnded();
      } else if (d.type === 'error') {
        window.clearTimeout(timer);
        fail(reasonFor(d.code));
      }
    };
    window.addEventListener('message', onMessage);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };
  }, [src, relayOrigin]);

  return (
    <div className="player-youtube">
      <iframe
        key={src}
        ref={frameRef}
        src={src}
        title="YouTube video player"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        tabIndex={keepFocusOut ? -1 : undefined}
      />
    </div>
  );
}

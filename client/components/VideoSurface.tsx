import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react';

import { YOUTUBE_FRAME_ALLOW, isLectureTicket, youtubeEmbedUrl } from '../lib/lectureVideo';

/**
 * A YouTube video with none of YouTube in it.
 *
 * «عاوز اقفل اني يظهر علامه اليوتيوب في اسفل الشاشه او انه يضغط علي عنوان
 * الفيديو ويتنقل منه لليوتيوب». The parameters that were supposed to do this —
 * modestbranding and showinfo — have both been retired by YouTube (2023 and
 * 2018), so they sat in the URL doing nothing while the logo and the clickable
 * title stayed exactly where they were. The strips of dark gradient laid over
 * the corners were the next attempt: they covered part of the picture, they
 * only covered the two places somebody had thought of, and they moved whenever
 * YouTube moved its own furniture.
 *
 * This is the version that does not depend on guessing where YouTube will draw
 * things:
 *
 *   controls=0            there is no control bar, so there is no logo in it,
 *                         and no title bar to click. Verified on the live site
 *                         against a real lecture — playing and on hover, the
 *                         frame shows the video and nothing else.
 *   pointer-events: none  the frame cannot be clicked at all. Whatever YouTube
 *                         decides to draw tomorrow, it is not reachable.
 *   everything else ours  play, pause, seek, volume, speed, fullscreen and the
 *                         poster, driven over postMessage.
 *
 * The last part is what makes the first two affordable: taking YouTube's
 * controls away without replacing them would leave a video nobody can pause.
 *
 * Fullscreen goes through this component's own wrapper rather than the frame,
 * because YouTube's native fullscreen chrome puts the title back on screen.
 *
 * Two pieces of branding survive controls=0 and neither is a link: the red play
 * button on the poster and the wordmark on the loading screen. The poster and
 * the spinner here sit on top of both until the video is actually playing.
 *
 * What this is not: a lock. A screen recorder still records, and nothing on a
 * page can stop that. It closes the doors that were standing open.
 */

/** YouTube's player states, as they arrive over postMessage. */
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

const YT_ORIGINS = ['https://www.youtube.com', 'https://www.youtube-nocookie.com'];

const clock = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
};

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

interface VideoSurfaceProps {
  /** The stored URL, obfuscated or not. */
  url: string;
  /** Shown on the poster, and read out to screen readers. Ours, never YouTube's. */
  title?: string;
  autoplay?: boolean;
  /** Where to resume from. */
  startSeconds?: number;
  /** Repeated faintly across the picture — the viewer's own email, usually. */
  watermark?: string;
  /** Called about four times a second while playing. */
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  /** Called each time the video starts playing (not when it merely loads). */
  onPlay?: () => void;
  className?: string;
  /**
   * Fill the box instead of fitting inside it: the frame is drawn 16:9 at the
   * box's full height and centred, so a square box shows a square video whole
   * and the middle of a wide one, with no black bars either way.
   */
  cover?: boolean;
}

export const VideoSurface: React.FC<VideoSurfaceProps> = ({
  url, title, autoplay = false, startSeconds = 0, watermark,
  onTimeUpdate, onEnded, onPlay, className = '', cover = false,
}) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set once YouTube has said anything at all, which ends the handshake. */
  const answered = useRef(false);

  const [state, setState] = useState<number>(-1);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(100);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  /** The CSS fallback, for browsers that will not fullscreen an element. */
  const [expanded, setExpanded] = useState(false);
  /** Until this is true the poster covers the frame, red play button and all. */
  const [started, setStarted] = useState(false);
  /** Where the thumb is while being dragged, so the bar does not fight the user. */
  const [scrubbing, setScrubbing] = useState<number | null>(null);

  // A paid lecture's URL never reaches the browser: what arrives is a signed
  // ticket, /api/media/lectures/<id>?ticket=…&kind=embed, which the server
  // redirects to YouTube. youtubeEmbedUrl finds no video id in that and returns
  // it untouched, which is right — the embed is built on the other side of the
  // redirect. What it cannot carry is what the player wants, so autoplay and
  // the resume position go as query parameters for the redirect to fold in.
  // Without this a paid lecture always restarted from zero.
  //
  // It is recognised by its path. The test was "has kind=embed and does not
  // mention youtu", and once the server began adding provider=youtube to every
  // YouTube ticket, no paid YouTube lecture passed it: the ticket went out with
  // no autoplay and no resume position.
  const ticket = isLectureTicket(url || '') && /[?&]kind=embed\b/.test(url || '');

  // Where to start is decided once per video, and then left alone.
  //
  // The dashboard passes startSeconds={getSavedTime(lecture)} — a value this
  // player itself rewrites about four times a second as it plays. Building the
  // frame's src from the live prop meant every parent render produced a new
  // URL, React rewrote the iframe's src, and the video reloaded and jumped
  // back to wherever it had just been saved. Production's access log showed it
  // plainly: the same lecture's media ticket fetched twice two seconds apart,
  // and one request aborted mid-flight.
  //
  // A resume position is a starting position. It is read when the video
  // changes, and not again while that video is playing.
  const startedFrom = useRef<{ url: string; at: number }>({ url: '', at: 0 });
  if (startedFrom.current.url !== url) startedFrom.current = { url, at: startSeconds };
  const resumeAt = startedFrom.current.at;

  /**
   * On a phone, the first tap has to land on the frame itself.
   *
   * A mobile browser will not start a video because a script asked it to — it
   * wants a real gesture on the player, and playVideo() over postMessage is not
   * one. With the frame sealed behind pointer-events:none there was no way to
   * start a lecture on a phone at all: the poster stayed up, the clock stayed
   * at 0:00, and pressing play did nothing. Reproduced on a touch viewport,
   * which is how it was found rather than reasoned about.
   *
   * So the frame stays tappable until the video has actually started, and is
   * sealed the moment it has. That one tap cannot reach a way out, because
   * controls=0 leaves nothing on that surface to reach: no logo, no title bar,
   * no «watch on YouTube». Everything after it goes through the controls below.
   *
   * On a mouse it is sealed from the first frame, as before.
   */
  const coarsePointer = typeof window !== 'undefined'
    && !!window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
  const sealed = !coarsePointer || started;

  const src = ticket
    ? `${url}${autoplay ? '&autoplay=1' : ''}${resumeAt > 0 ? `&start=${Math.floor(resumeAt)}` : ''}`
    : youtubeEmbedUrl(url, { autoplay, startSeconds: resumeAt, jsApi: true });

  const command = useCallback((func: string, args: unknown[] = []) => {
    frameRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args }), '*');
  }, []);

  // The handshake. Without it YouTube sends no infoDelivery at all, and this
  // component has no idea what the video is doing.
  const listen = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'listening', id: 1 }), '*');
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!YT_ORIGINS.includes(event.origin)) return;
      let data: Record<string, unknown>;
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch { return; }
      if (!data || typeof data !== 'object') return;
      answered.current = true;

      const info = (data.info ?? {}) as Record<string, unknown>;
      if (data.event === 'onReady' || data.event === 'initialDelivery') listen();

      const playerState = typeof data.event === 'string' && data.event === 'onStateChange'
        ? Number(data.info)
        : typeof info.playerState === 'number' ? info.playerState : null;
      if (playerState !== null && Number.isFinite(playerState)) {
        setState(playerState);
        if (playerState === PLAYING) { setStarted(true); onPlay?.(); }
        if (playerState === ENDED) onEnded?.();
      }

      if (typeof info.currentTime === 'number') {
        setCurrent(info.currentTime);
        const known = typeof info.duration === 'number'
          ? info.duration
          : Number((info.progressState as Record<string, unknown> | undefined)?.duration) || 0;
        if (known > 0) setDuration(known);
        if (known > 0) onTimeUpdate?.(info.currentTime, known);
      }
      if (typeof info.duration === 'number' && info.duration > 0) setDuration(info.duration);
      if (typeof info.volume === 'number') setVolume(info.volume);
      if (typeof info.muted === 'boolean') setMuted(info.muted);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [listen, onEnded, onPlay, onTimeUpdate]);

  // A new video means a new frame, so the handshake has to happen again.
  //
  // It repeats until the player answers rather than for a fixed few seconds,
  // and the difference matters more than it looks. Commands go through with or
  // without the handshake; what needs it is YouTube sending state back. So a
  // frame that loads slowly — a paid lecture arrives through a redirect, which
  // is a whole extra round trip — would play with the poster still sitting on
  // top of it, because nothing ever reported that it had started. Audio
  // running behind a play button that looks untouched is indistinguishable
  // from «الفيديو مش شغال».
  useEffect(() => {
    setStarted(false);
    setState(-1);
    setCurrent(0);
    setDuration(0);
    answered.current = false;
    let waited = 0;
    const id = setInterval(() => {
      waited += 500;
      if (answered.current || waited > 20000) { clearInterval(id); return; }
      listen();
    }, 500);
    listen();
    return () => clearInterval(id);
  }, [src, listen]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const playing = state === PLAYING;

  const showChrome = useCallback(() => {
    setChromeVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setChromeVisible(false), 2600);
  }, []);

  // Controls stay put while paused — hiding them then only makes people hunt.
  useEffect(() => {
    if (!playing) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setChromeVisible(true);
    } else showChrome();
  }, [playing, showChrome]);

  const toggle = useCallback(() => {
    if (playing) command('pauseVideo');
    else command('playVideo');
    showChrome();
  }, [playing, command, showChrome]);

  const seekTo = (seconds: number) => {
    const target = Math.max(0, Math.min(seconds, duration || seconds));
    command('seekTo', [target, true]);
    setCurrent(target);
  };

  /**
   * Bigger, by whichever route this browser actually offers.
   *
   * Element.requestFullscreen does not exist on iOS Safari — there, only a
   * <video> element can go fullscreen, and this is an iframe. A button wired
   * only to the Fullscreen API is a button that does nothing at all on an
   * iPhone, which is a large part of who watches these lectures. It can also be
   * refused on desktop for reasons the page does not control.
   *
   * So the API is tried first, and anything other than success falls back to
   * filling the viewport with CSS. The viewer gets a big picture either way,
   * and the fallback keeps what matters: these controls, and a frame that still
   * cannot be clicked.
   */
  const toggleFullscreen = () => {
    if (document.fullscreenElement === wrapRef.current) { void document.exitFullscreen(); return; }
    if (expanded) { setExpanded(false); return; }
    const request = wrapRef.current?.requestFullscreen;
    if (typeof request !== 'function') { setExpanded(true); return; }
    // try/catch as well as .catch(): a refusal can arrive either way. Chrome
    // throws «TypeError: Permissions check failed» synchronously, which a
    // promise handler never sees — the fallback was written with .catch() alone
    // and did nothing at all the first time it was needed.
    try {
      const result = request.call(wrapRef.current) as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') result.catch(() => setExpanded(true));
    } catch { setExpanded(true); }
  };

  // YouTube's own shortcuts are off (disablekb=1) and the frame cannot take
  // focus, so these are the only ones. Space and the arrows are what people
  // reach for.
  const onKeyDown = (event: React.KeyboardEvent) => {
    // Escape leaves the CSS fallback. Real fullscreen already exits on its own,
    // and a viewer who cannot get back out of an expanded video would be stuck.
    if (event.key === 'Escape' && expanded) { setExpanded(false); return; }
    const keys = [' ', 'k', 'ArrowLeft', 'ArrowRight', 'm', 'f'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    showChrome();
    if (event.key === ' ' || event.key === 'k') toggle();
    if (event.key === 'ArrowLeft') seekTo(current - 5);
    if (event.key === 'ArrowRight') seekTo(current + 5);
    if (event.key === 'm') { command(muted ? 'unMute' : 'mute'); setMuted(!muted); }
    if (event.key === 'f') toggleFullscreen();
  };

  // The frame is mounted when the surface comes within a screen of the viewport, not when the page opens: a lecture preview far down a course page
  // used to download YouTube's player (3.5 MB) for a visitor who never scrolled to it.
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const node = wrapRef.current;
    if (near || !node) return undefined;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true); }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);

  const shown = scrubbing ?? current;
  const pct =duration > 0 ? Math.min(100, (shown / duration) * 100) : 0;

  return (
    <div
      ref={wrapRef}
      className={`bg-black overflow-hidden ${
        expanded ? 'fixed inset-0 z-[9999] w-screen h-screen' : 'relative w-full h-full'} ${className}`}
      onMouseMove={showChrome}
      onMouseLeave={() => playing && setChromeVisible(false)}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={onKeyDown}
      tabIndex={0}
      role="region"
      aria-label={title || 'مشغل الفيديو'}
    >
      {near && <iframe
        ref={frameRef}
        src={src}
        className={cover ? 'absolute inset-y-0 left-1/2 h-full w-[177.78%] -translate-x-1/2' : 'absolute inset-0 w-full h-full'}
        // The whole point. Nothing YouTube draws — now or after their next
        // redesign — can be clicked, so nothing it draws can be a way out.
        style={{ pointerEvents: sealed ? 'none' : 'auto' }}
        tabIndex={-1}
        // No fullscreen permission and no allowFullScreen: YouTube's native
        // fullscreen puts the title back on screen. The wrapper goes fullscreen
        // instead, and these controls go with it. The players' origins are
        // named because a paid lecture reaches YouTube through our redirect —
        // see YOUTUBE_FRAME_ALLOW.
        allow={YOUTUBE_FRAME_ALLOW}
        // Stripping the referrer entirely makes YouTube answer «Error 153:
        // Video player configuration error» instead of the video — it uses the
        // Referer to check the embedding domain. This sends the bare origin.
        referrerPolicy="strict-origin-when-cross-origin"
        loading="lazy"
        title={title || 'video'}
      />}

      {/* Ours, per viewer. Not a deterrent to a determined copier; a name on a
          copy that turns up somewhere it should not be. */}
      {watermark && (
        <div className="absolute inset-0 z-10 pointer-events-none select-none overflow-hidden" aria-hidden="true">
          {Array.from({ length: 3 }, (_, row) =>
            Array.from({ length: 2 }, (_, col) => (
              <span
                key={`wm-${row}-${col}`}
                className="absolute text-white/20 text-[10px] font-semibold rotate-[-25deg] whitespace-nowrap"
                style={{ top: `${15 + row * 28}%`, left: `${col * 55}%` }}
              >
                {watermark}
              </span>
            ))
          ).flat()}
        </div>
      )}

      {/* Click anywhere to play or pause. Sits under the control bar so the
          buttons still get their own clicks. */}
      <button
        type="button"
        className={`absolute inset-0 z-20 w-full h-full cursor-pointer ${sealed ? '' : 'pointer-events-none'}`}
        onClick={toggle}
        aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل'}
      />

      {/* The poster. It is here to cover YouTube's red play button and the
          wordmark on its loading screen, both of which survive controls=0. */}
      {!started && (
        <div className={`absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-black ${
          // On a phone the tap has to fall through to the frame: it is the only
          // thing that starts the video. The poster is still what the viewer
          // sees and aims at.
          sealed ? '' : 'pointer-events-none'}`}
        >
          {/* Above the button, not below it: the control bar is drawn on top of
              this and a title underneath disappeared behind it. */}
          {title && (
            <p className="px-6 text-center text-white/90 text-sm font-bold line-clamp-2">{title}</p>
          )}
          <button
            type="button"
            onClick={toggle}
            className="w-16 h-16 rounded-full bg-white/95 hover:bg-white transition flex items-center justify-center shadow-2xl"
            aria-label="تشغيل الفيديو"
          >
            {state === BUFFERING
              ? <Loader2 size={26} className="animate-spin text-gray-900" />
              : <Play size={26} className="text-gray-900 mr-[-3px]" fill="currentColor" />}
          </button>
        </div>
      )}

      {/* Buffering after it has started: our spinner, over YouTube's. */}
      {started && state === BUFFERING && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 pointer-events-none">
          <Loader2 size={34} className="animate-spin text-white/90" />
        </div>
      )}

      <div
        // pointer-events-none on the strip, auto on the controls inside it.
        //
        // The gradient is decoration, and it is tall: pt-8 plus the row is
        // about ninety pixels, which on a phone is half the height of the whole
        // player. It was swallowing every tap aimed at the middle of the
        // picture — including the one tap a mobile browser needs on the frame
        // itself before it will start a video. Found with elementsFromPoint at
        // the centre of the player: the strip, then the iframe underneath it.
        className={`absolute bottom-0 left-0 right-0 z-40 px-3 pb-2 pt-8 bg-gradient-to-t from-black/85 to-transparent transition-opacity duration-200 pointer-events-none ${
          chromeVisible || !started ? 'opacity-100' : 'opacity-0'}`}
        dir="ltr"
      >
        <input
          type="range"
          min={0}
          max={Math.max(duration, 1)}
          step={0.5}
          value={shown}
          onChange={event => setScrubbing(Number(event.target.value))}
          onMouseUp={event => { seekTo(Number((event.target as HTMLInputElement).value)); setScrubbing(null); }}
          onTouchEnd={event => { seekTo(Number((event.target as HTMLInputElement).value)); setScrubbing(null); }}
          className="w-full h-1 appearance-none rounded-full cursor-pointer accent-white pointer-events-auto"
          style={{ background: `linear-gradient(to right, #fff ${pct}%, rgba(255,255,255,0.3) ${pct}%)` }}
          aria-label="موضع التشغيل"
        />
        <div className="flex items-center gap-3 mt-1.5 text-white pointer-events-auto">
          <button type="button" onClick={toggle} aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل'} className="hover:text-white/80 transition">
            {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
          </button>

          <button
            type="button"
            onClick={() => { command(muted ? 'unMute' : 'mute'); setMuted(!muted); }}
            aria-label={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
            className="hover:text-white/80 transition"
          >
            {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={muted ? 0 : volume}
            onChange={event => {
              const next = Number(event.target.value);
              setVolume(next);
              setMuted(next === 0);
              command('setVolume', [next]);
              if (next > 0 && muted) command('unMute');
            }}
            className="w-16 h-1 appearance-none rounded-full cursor-pointer accent-white"
            style={{ background: `linear-gradient(to right, #fff ${muted ? 0 : volume}%, rgba(255,255,255,0.3) ${muted ? 0 : volume}%)` }}
            aria-label="مستوى الصوت"
          />

          <span className="text-[11px] font-mono tabular-nums text-white/90">
            {clock(shown)} / {clock(duration)}
          </span>

          <div className="mr-auto flex items-center gap-3">
            <div className="relative">
              <button
                type="button"
                onClick={() => setSpeedOpen(open => !open)}
                className="text-[11px] font-bold px-1.5 py-0.5 rounded hover:bg-white/15 transition"
                aria-label="سرعة التشغيل"
              >
                {speed}×
              </button>
              {speedOpen && (
                <div className="absolute bottom-7 left-0 bg-black/90 rounded-lg py-1 min-w-[56px]">
                  {SPEEDS.map(rate => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => { setSpeed(rate); command('setPlaybackRate', [rate]); setSpeedOpen(false); }}
                      className={`block w-full px-3 py-1 text-[11px] text-right hover:bg-white/15 transition ${
                        rate === speed ? 'font-bold text-white' : 'text-white/80'}`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={fullscreen || expanded ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
              className="hover:text-white/80 transition"
            >
              {fullscreen || expanded ? <Minimize size={17} /> : <Maximize size={17} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VideoSurface;

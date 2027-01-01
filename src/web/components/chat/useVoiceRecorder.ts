import { useEffect, useRef, useState } from 'react';

/** Longest voice message: about 2.5 min at 24 kbit/s stays under 512 KB, the size WhatsApp plays inline. */
export const VOICE_MAX_SECONDS = 150;

/** First format this browser can record. Chrome/Android: WebM (the server turns it into an Ogg voice note);
 *  Firefox: Ogg; Safari/iPhone: MP4 (sent as an audio file). */
export function voiceMime(): string {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return '';
  for (const m of ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

type State = 'idle' | 'starting' | 'recording';
export type VoiceError = 'unsupported' | 'denied' | 'failed' | 'short';

interface Session {
  mime: string;
  ctx?: AudioContext;
  stream?: MediaStream;
  mr?: MediaRecorder;
  chunks: Blob[];
  send: boolean;
  auto: boolean;
  t0: number;
  timer?: number;
}

export function useVoiceRecorder(opts: { onRecorded: (blob: Blob, info: { seconds: number; auto: boolean }) => void; onError: (e: VoiceError) => void }) {
  const [state, setState] = useState<State>('idle');
  const [seconds, setSeconds] = useState(0);
  const cur = useRef<Session | null>(null);
  const cb = useRef(opts);
  cb.current = opts;

  const cleanup = (s: Session) => {
    clearInterval(s.timer);
    s.stream?.getTracks().forEach((t) => t.stop());
    s.ctx?.close().catch(() => {});
    if (cur.current === s) {
      cur.current = null;
      setState('idle');
      setSeconds(0);
    }
  };

  const stop = (send: boolean, auto = false) => {
    const s = cur.current;
    if (!s) return;
    s.send = send;
    s.auto = auto;
    if (s.mr && s.mr.state !== 'inactive') s.mr.stop(); // onstop finishes the job
    else cleanup(s);
  };

  const start = async () => {
    if (cur.current) return;
    const mime = voiceMime();
    if (!mime) return cb.current.onError('unsupported');
    // WhatsApp voice notes must be mono. Created now, during the tap: later, phones start it muted.
    const needsMono = !mime.startsWith('audio/mp4');
    const s: Session = { mime, chunks: [], send: false, auto: false, t0: 0 };
    try {
      if (needsMono && typeof AudioContext !== 'undefined') s.ctx = new AudioContext();
    } catch {
      /* no Web Audio: record the microphone directly */
    }
    cur.current = s;
    setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      s.stream = stream;
      if (cur.current !== s) return cleanup(s); // cancelled while the permission prompt was open
      let input: MediaStream = stream;
      const channels = stream.getAudioTracks()[0]?.getSettings().channelCount;
      if (s.ctx && channels !== 1) {
        await s.ctx.resume().catch(() => {});
        const src = s.ctx.createMediaStreamSource(stream);
        const dest = s.ctx.createMediaStreamDestination();
        dest.channelCount = 1;
        dest.channelCountMode = 'explicit';
        dest.channelInterpretation = 'speakers';
        src.connect(dest);
        input = dest.stream;
      }
      const mr = new MediaRecorder(input, { mimeType: mime, audioBitsPerSecond: 24_000 });
      s.mr = mr;
      mr.ondataavailable = (e) => {
        if (e.data.size) s.chunks.push(e.data);
      };
      mr.onstop = () => {
        const secs = (Date.now() - s.t0) / 1000;
        const blob = new Blob(s.chunks, { type: mr.mimeType || mime });
        const { send, auto } = s;
        cleanup(s);
        if (!send) return;
        if (secs < 1 || !blob.size) return cb.current.onError('short');
        cb.current.onRecorded(blob, { seconds: secs, auto });
      };
      mr.start(1000);
      s.t0 = Date.now();
      s.timer = window.setInterval(() => {
        const secs = Math.floor((Date.now() - s.t0) / 1000);
        setSeconds(secs);
        if (secs >= VOICE_MAX_SECONDS) stop(true, true);
      }, 250);
      setState('recording');
    } catch (e) {
      cleanup(s);
      const name = (e as Error)?.name;
      cb.current.onError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed');
    }
  };

  // leaving the chat throws an unfinished recording away and frees the microphone
  useEffect(() => () => stop(false), []);

  return { state, seconds, start, send: () => stop(true), cancel: () => stop(false) };
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

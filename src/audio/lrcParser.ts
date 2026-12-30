export interface LyricLine {
  timeSec: number;
  text: string;
}

const TIMESTAMP_RE = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/**
 * Parses standard LRC text into sorted timestamped lines.
 */
export function parseLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    TIMESTAMP_RE.lastIndex = 0;
    const times: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_RE.exec(row)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const fracStr = match[3] || '0';
      const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
      times.push(min * 60 + sec + frac);
    }
    const text = row.replace(TIMESTAMP_RE, '').trim();
    if (times.length > 0 && text.length > 0) {
      for (const t of times) {
        lines.push({ timeSec: t, text });
      }
    }
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

/**
 * Returns the active lyric index at the given playback time (seconds).
 */
export function findActiveLyricIndex(lines: LyricLine[], timeSec: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeSec <= timeSec) active = i;
    else break;
  }
  return active;
}

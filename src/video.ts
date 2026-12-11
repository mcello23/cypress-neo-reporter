import { mkdirSync, existsSync, rmSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { toScreenshotSafeName } from './format';
import type { RecordedTestPayload } from './types';

const FAILED_VIDEO_CRF = 30;
const CLIP_LEAD_MS = 0;
const CLIP_TAIL_MS = 1000;
const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_CLIP_NAME_BYTES = 80;
export const recordedSpecVideos = new Map<string, string>();

interface VideoTools {
  ffmpeg: string;
  ffprobe: string | null;
}

function bundledBinaryPath(cypressBinaryRoot: string, pkg: string, name: string): string | null {
  const binary = process.platform === 'win32' ? `${name}.exe` : name;
  const candidate = join(cypressBinaryRoot, 'node_modules', pkg, `${process.platform}-${process.arch}`, binary);
  return existsSync(candidate) ? candidate : null;
}

export function bundledVideoTools(cypressBinaryRoot: string): VideoTools | null {
  const ffmpeg = bundledBinaryPath(cypressBinaryRoot, '@ffmpeg-installer', 'ffmpeg');
  return ffmpeg ? { ffmpeg, ffprobe: bundledBinaryPath(cypressBinaryRoot, '@ffprobe-installer', 'ffprobe') } : null;
}

function readVideoDurationMs(tools: VideoTools, videoPath: string): number | null {
  if (!tools.ffprobe) return readFfmpegDurationMs(tools.ffmpeg, videoPath);
  const args = ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', videoPath];
  const result = spawnSync(tools.ffprobe, args, { encoding: 'utf-8', timeout: FFMPEG_TIMEOUT_MS });
  const seconds = Number(result.stdout?.trim());
  return result.status === 0 && seconds > 0 ? seconds * 1000 : null;
}

function readFfmpegDurationMs(ffmpegPath: string, videoPath: string): number | null {
  const result = spawnSync(ffmpegPath, ['-hide_banner', '-i', videoPath], { encoding: 'utf-8', timeout: FFMPEG_TIMEOUT_MS });
  const match = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(result.stderr ?? '');
  if (!match) return null;
  const ms = (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000;
  return ms > 0 ? ms : null;
}

function runFfmpeg(ffmpegPath: string, args: string[]): boolean {
  return spawnSync(ffmpegPath, ['-y', ...args], { stdio: 'ignore', timeout: FFMPEG_TIMEOUT_MS }).status === 0;
}

function cutClip(ffmpegPath: string, inputPath: string, outputPath: string, range: { start: number; end: number }): boolean {
  const seek = ['-ss', String(range.start), '-t', String(range.end - range.start)];
  if (runFfmpeg(ffmpegPath, [...seek, '-i', inputPath, '-c', 'copy', outputPath])) return true;
  rmSync(outputPath, { force: true });
  return false;
}

function testVideoDir(specVideoPath: string): string {
  return specVideoPath.replace(/\.mp4$/i, '');
}

function prefixWithinBytes(text: string, maxBytes: number): string {
  let prefix = '';
  for (const char of text) {
    if (Buffer.byteLength(prefix + char) > maxBytes) break;
    prefix += char;
  }
  return prefix;
}

export function testVideoPath(specVideoPath: string, title: string[]): string {
  const name = toScreenshotSafeName(title.join(' '));
  const fileName =
    Buffer.byteLength(name) > MAX_CLIP_NAME_BYTES
      ? `${prefixWithinBytes(name, MAX_CLIP_NAME_BYTES)}-${createHash('sha1').update(name).digest('hex').slice(0, 8)}`
      : name;
  return join(testVideoDir(specVideoPath), `${fileName}.mp4`);
}

export function compressVideo(ffmpegPath: string, videoPath: string): void {
  const tmpPath = `${videoPath}.compressing.mp4`;
  if (runFfmpeg(ffmpegPath, ['-i', videoPath, '-c:v', 'libx264', '-preset', 'fast', '-crf', String(FAILED_VIDEO_CRF), tmpPath])) {
    renameSync(tmpPath, videoPath);
  } else {
    rmSync(tmpPath, { force: true });
    console.warn(`[neo-reporter] Video compression failed for ${videoPath}; keeping it uncompressed.`);
  }
}

export function cutFailedTestVideos(
  tools: VideoTools,
  specVideoPath: string,
  tests: CypressCommandLine.TestResult[],
  recordedAttempt: (test: CypressCommandLine.TestResult) => RecordedTestPayload['attempt']
): boolean {
  const testsMs = tests.reduce((sum, test) => sum + (test.duration || 0), 0);
  if (testsMs === 0) return false;
  const videoMs = readVideoDurationMs(tools, specVideoPath);
  if (!videoMs) return false;
  const preRollMs = Math.max(0, videoMs - testsMs);
  const clips: Array<{ path: string; start: number; end: number }> = [];
  let elapsedMs = preRollMs;
  for (const test of tests) {
    const durationMs = test.duration || 0;
    if (test.attempts?.some(attempt => attempt.state === 'failed')) {
      const firstAttempt = test.attempts.length > 1 ? recordedAttempt(test) : undefined;
      const clipMs = firstAttempt ? firstAttempt.leadMs + firstAttempt.durationMs : durationMs;
      clips.push({
        path: testVideoPath(specVideoPath, test.title),
        start: Math.max(0, elapsedMs - CLIP_LEAD_MS) / 1000,
        end: (elapsedMs + clipMs + CLIP_TAIL_MS) / 1000
      });
    }
    elapsedMs += durationMs;
  }
  if (clips.length === 0) return false;
  mkdirSync(testVideoDir(specVideoPath), { recursive: true });
  return clips.map(clip => cutClip(tools.ffmpeg, specVideoPath, clip.path, clip)).every(Boolean);
}

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Readable } = require('node:stream');
const { isWithin } = require('./library.cjs');

const run = promisify(execFile);
const idPattern = /^[0-9a-f]{64}$/;
let encoder;
let currentProcess;
let generation = 0;

function findBinary(name, appDirectory) {
  const candidates = [
    process.env.LISTPLAYER_FFMPEG && path.join(path.dirname(process.env.LISTPLAYER_FFMPEG), name),
    path.join(appDirectory, name),
    ...String(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(folder => path.join(folder, name)),
    // The owner's existing FFmpeg tools are installed beside this project.
    path.join('D:\\Programmer\\Downloader', name),
  ];
  for (const candidate of candidates) {
    try { if (fs.statSync(candidate).isFile()) return candidate; }
    catch { /* Keep searching. */ }
  }
  return null;
}

async function checkedEntry(library, id) {
  if (!idPattern.test(id)) throw new Error('Media tidak valid.');
  const entry = library?.entries.get(id);
  if (!entry || !entry.mime.startsWith('video/')) throw new Error('Video tidak ada di folder aktif.');
  const resolved = await fsp.realpath(entry.file);
  if (!isWithin(library.root, resolved)) throw new Error('Video berada di luar folder aktif.');
  if (!(await fsp.stat(resolved)).isFile()) throw new Error('Video tidak tersedia.');
  return resolved;
}

async function probe(file, ffprobe) {
  const { stdout } = await run(ffprobe,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file],
    { windowsHide: true, timeout: 10000, maxBuffer: 4096 });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0 || duration > 24 * 3600) {
    throw new Error('Durasi video belum dapat dibaca.');
  }
  return duration;
}

async function chooseEncoder(ffmpeg) {
  if (encoder) return encoder;
  try {
    await run(ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=1',
        '-frames:v', '1', '-c:v', 'h264_nvenc', '-f', 'null', 'NUL'],
      { windowsHide: true, timeout: 7000, maxBuffer: 4096 });
    encoder = 'h264_nvenc';
  } catch {
    encoder = 'libx264';
  }
  return encoder;
}

function stop() {
  generation++;
  if (currentProcess && currentProcess.exitCode === null) currentProcess.kill();
  currentProcess = null;
}

async function prepare(library, id, appDirectory) {
  const ffmpeg = findBinary('ffmpeg.exe', appDirectory);
  const ffprobe = findBinary('ffprobe.exe', appDirectory);
  if (!ffmpeg || !ffprobe) throw new Error('FFmpeg dan FFprobe belum ditemukan.');
  const file = await checkedEntry(library, id);
  const duration = await probe(file, ffprobe);
  const codec = await chooseEncoder(ffmpeg);
  return { url: 'sela://player/transcode/' + id, duration, codec };
}

async function serve(request, library, id, appDirectory) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  if (!idPattern.test(id) || !library?.entries.get(id)?.mime.startsWith('video/')) {
    return new Response(null, { status: 404 });
  }
  const ffmpeg = findBinary('ffmpeg.exe', appDirectory);
  const ffprobe = findBinary('ffprobe.exe', appDirectory);
  if (!ffmpeg || !ffprobe) return new Response(null, { status: 503 });
  // Reserve this request before async validation. A later seek or folder switch
  // invalidates it, so an older probe cannot start a stale FFmpeg process.
  stop();
  const token = generation;
  let file;
  let duration;
  try {
    file = await checkedEntry(library, id);
    duration = await probe(file, ffprobe);
  } catch {
    return new Response(null, { status: 404 });
  }
  const start = Number(new URL(request.url).searchParams.get('start') || 0);
  if (!Number.isFinite(start) || start < 0 || start >= duration) return new Response(null, { status: 400 });
  const codec = await chooseEncoder(ffmpeg);
  if (token !== generation || request.signal.aborted) return new Response(null, { status: 409 });
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(start), '-i', file,
    '-t', String(Math.max(0.1, duration - start)), '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', codec === 'h264_nvenc' ? 'scale=w=min(1920\\,iw):h=-2:flags=fast_bilinear'
      : 'scale=w=min(1280\\,iw):h=-2:flags=fast_bilinear',
    '-c:v', codec, '-pix_fmt', 'yuv420p',
    ...(codec === 'h264_nvenc' ? ['-preset', 'p1', '-b:v', '5M'] : ['-preset', 'ultrafast', '-crf', '25']),
    '-c:a', 'aac', '-b:a', '128k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', 'pipe:1'];
  const child = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  currentProcess = child;
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2048); });
  child.on('error', error => { console.error('Decoder video gagal dimulai.', error.message); });
  child.on('exit', code => {
    if (currentProcess === child) currentProcess = null;
    if (token === generation && code && stderr) console.error('Decoder video berhenti.', stderr);
  });
  request.signal.addEventListener('abort', () => {
    if (currentProcess === child) stop();
  }, { once: true });
  child.stdout.on('error', () => {}); // A canceled video can close its pipe first.
  const body = Readable.toWeb(child.stdout);
  return new Response(body, { status: 200, headers: {
    'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'Accept-Ranges': 'none',
  } });
}

async function openInVlc(library, id, positionSeconds = 0) {
  const file = await checkedEntry(library, id);
  const at = Number(positionSeconds);
  if (!Number.isFinite(at) || at < 0 || at > 24 * 3600) throw new Error('Posisi video tidak valid.');
  const candidates = [
    process.env.LISTPLAYER_VLC,
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'VideoLAN', 'VLC', 'vlc.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'VideoLAN', 'VLC', 'vlc.exe'),
  ];
  const vlc = candidates.find(candidate => candidate && fs.existsSync(candidate));
  if (!vlc) throw new Error('VLC belum ditemukan di komputer ini.');
  const child = spawn(vlc, ['--start-time=' + at.toFixed(3), file],
    { detached: true, windowsHide: false, stdio: 'ignore' });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
  return true;
}

module.exports = { prepare, serve, stop, openInVlc, findBinary };

import {chunkedOutput} from './chunked-output.mjs';
import { Input, BlobSource, MP4, MATROSKA, WEBM, Output, Mp4OutputFormat, Conversion, CanvasSink } from 'mediabunny';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { GifReader } from 'omggif';
import { WavOutputFormat, WebMOutputFormat } from 'mediabunny';

function open(blob) {
  return new Input({ source: new BlobSource(blob), formats: [MP4, MATROSKA, WEBM] });
}

async function frames(blob, width, times, signal, visit) {
  const input = open(blob);
  try {
    const video = await input.getPrimaryVideoTrack();
    const scale = Math.min(1, width / Math.max(video.displayWidth, video.displayHeight));
    const sink = new CanvasSink(video, {
      width: Math.round(video.displayWidth * scale), height: Math.round(video.displayHeight * scale),
      fit: 'contain', poolSize: 2,
    });
    let index = 0;
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      signal.throwIfAborted();
      if (frame) visit(frame.canvas, index);
      if (++index % 4 === 0) await new Promise(done => setTimeout(done, 0));
    }
  } finally { input.dispose(); }
}

export async function filmstrip(blob, duration, canvas, signal) {
  const ctx = canvas.getContext('2d');
  const times = Array.from({length:8}, (_, i) => duration * (i + .5) / 8);
  await frames(blob, 160, times, signal, (image, i) => {
    const scale = Math.max(100 / image.width, 70 / image.height);
    ctx.drawImage(image, (image.width - 100 / scale) / 2, (image.height - 70 / scale) / 2,
      100 / scale, 70 / scale, 100 * i, 0, 100, 70);
  });
}

export async function gif(blob, from, seconds, signal, report, {fps=15, width:limit=480, speed=1}={}) {
  const encoder = GIFEncoder();
  const times = Array.from({length:Math.ceil(seconds * fps)}, (_, i) => from + i / fps);
  let written = 0;
  await frames(blob, limit, times, signal, (image, index) => {
    const {width, height} = image;
    const {data} = image.getContext('2d').getImageData(0,0,width,height);
    const palette = quantize(data, 256);
    encoder.writeFrame(applyPalette(data,palette),width,height,{palette,delay:1000/fps/speed,repeat:0});
    written++;
    report((index + 1) / times.length);
  });
  if (!written) throw new Error('No frames found.');
  encoder.finish();
  return new Blob([encoder.bytes()], {type:'image/gif'});
}

export async function compress(blob, bitrate, signal, report, format='mp4', trim) {
  const input = open(blob);
  try {
    const audio = format === 'wav';
    const webm = format === 'webm';
    const chunks = chunkedOutput();
    const output = new Output({format:audio ? new WavOutputFormat() : webm ? new WebMOutputFormat() : new Mp4OutputFormat(),target:chunks.target});
    const task = await Conversion.init({
      input, output, tracks:'primary', trim,
      video:audio ? {discard:true} : {codec:webm?'vp9':'avc', bitrate, forceTranscode:true},
      audio:audio ? {codec:'pcm-s16'} : {codec:webm?'opus':'aac', bitrate:128000, forceTranscode:true},
    });
    if (!task.isValid || (!audio && task.discardedTracks.length)) throw new Error('Unsupported codec');
    task.onProgress = report;
    signal.throwIfAborted();
    signal.addEventListener('abort', () => task.cancel().catch(() => {}), {once:true});
    await task.execute();
    return chunks.finish(audio?'audio/wav':'video/'+format);
  } finally { input.dispose(); }
}

// Composite partial GIF frames before editing, respecting disposal 2 and 3.
export function decodeGif(bytes) {
  const reader = new GifReader(bytes);
  const {width,height} = reader;
  const count = reader.numFrames();
  if (!count || count > 600 || width*height > 4000000 || width*height*count > 42000000)
    throw new Error('Choose a shorter or lower resolution GIF for editing.');
  const pixels = new Uint8ClampedArray(width*height*4);
  const frames = [];
  for (let i=0;i<count;i++) {
    const frame = reader.frameInfo(i);
    if (frame.x+frame.width>width || frame.y+frame.height>height) throw new Error('Invalid frame bounds.');
    const previous = frame.disposal === 3 ? pixels.slice() : null;
    reader.decodeAndBlitFrameRGBA(i,pixels);
    frames.push({pixels:pixels.slice(),delay:Math.max(20,(frame.delay || 10)*10)});
    if (previous) pixels.set(previous);
    if (frame.disposal === 2) {
      for (let y=frame.y;y<frame.y+frame.height;y++) {
        const offset = (y*width+frame.x)*4;
        pixels.fill(0,offset,offset+frame.width*4);
      }
    }
  }
  return {width,height,frames};
}

export function createWriter() {
  const gif = GIFEncoder();
  return {
    add({data,width,height},delay,repeat) {
      const palette = quantize(data,255);
      const index = applyPalette(data,palette);
      const transparentIndex = palette.length;
      palette.push([0,0,0]);
      for (let i=0;i<index.length;i++) if (data[i*4+3]<128) index[i]=transparentIndex;
      gif.writeFrame(index,width,height,{palette,delay,repeat,transparent:true,transparentIndex,dispose:2});
    },
    finish() {
      gif.finish();
      return new Blob([gif.bytes()],{type:'image/gif'});
    }
  };
}

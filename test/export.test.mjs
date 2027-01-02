import test from 'node:test';
import assert from 'node:assert/strict';
import {AudioSample, AudioSampleSource, Output, WavOutputFormat, Mp4OutputFormat, BufferTarget} from 'mediabunny';
import {chunkedOutput} from '../chunked-output.mjs';

for (const Format of [WavOutputFormat,Mp4OutputFormat]) {
  test('chunked '+Format.name+' matches buffered export including header rewrites', async () => {
    async function encode(target) {
      const output = new Output({format:new Format({fastStart:false}),target});
      const source = new AudioSampleSource({codec:'pcm-s16'});
      output.setMetadataTags({creationTime:new Date(0)});
      output.addAudioTrack(source);
      await output.start();
      for (let i=0;i<24;i++) {
        const data = new Int16Array(48000*2);
        data[0] = i;
        const sample = new AudioSample({data,format:'s16',numberOfChannels:2,sampleRate:48000,timestamp:i});
        await source.add(sample);
        sample.close();
      }
      await output.finalize();
    }
    const chunks = chunkedOutput();
    const buffered = new BufferTarget();
    await encode(chunks.target);
    await encode(buffered);
    const file = chunks.finish('application/octet-stream');
    assert.ok(file.size > 4194304);
    assert.equal(file.size,buffered.buffer.byteLength);
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(buffered.buffer)));
  });
}

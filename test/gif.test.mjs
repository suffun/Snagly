import test from 'node:test';
import assert from 'node:assert/strict';
import {createWriter,decodeGif} from '../public/media.bundle.js';

test('GIF round trip preserves timing and clears transparent areas between frames', async () => {
  const writer = createWriter();
  for (let i=0;i<3;i++) {
    const data = new Uint8ClampedArray(16*16*4);
    data.set([255,0,0,255],4*i);
    writer.add({width:16,height:16,data},100+i*10,0);
  }
  const decoded = decodeGif(new Uint8Array(await writer.finish().arrayBuffer()));
  assert.equal(decoded.frames.length,3);
  decoded.frames.forEach(({pixels,delay},i) => {
    assert.equal(delay,100+i*10);
    assert.equal(pixels[4*i+3],255);
    if (i) assert.equal(pixels[3],0);
  });
});

test('rejects files without GIF headers', () => {
  assert.throws(() => decodeGif(new Uint8Array(20)));
});

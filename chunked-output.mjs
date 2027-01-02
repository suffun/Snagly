import {StreamTarget} from 'mediabunny';

// Keep completed chunks in immutable blobs. Muxers can seek back to patch
// container headers, so preserve the bytes on either side of each write.
export function chunkedOutput() {
  let file = new Blob();
  const stream = new WritableStream({
    write({position,data}) {
      // Some muxers reserve header space and fill it at finalization.
      while (position > file.size) {
        file = new Blob([file,new Uint8Array(Math.min(position-file.size,2*1024*1024))]);
      }
      if (position === file.size) file = new Blob([file,data]);
      else file = new Blob([file.slice(0,position),data,file.slice(position+data.byteLength)]);
    }
  });
  return {
    target:new StreamTarget(stream,{chunked:true,chunkSize:2*1024*1024}),
    finish:type => file.slice(0,file.size,type)
  };
}

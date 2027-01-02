// Studio shares the page's local history and file picker.
(() => {
  const el = id => document.getElementById(id);
  const studio = el('studio');
  const canvas = el('stage-gif');
  const ctx = canvas.getContext('2d');
  const scratch = document.createElement('canvas');
  const message = el('studio-status');
  const first = el('first'), last = el('last'), seek = el('seek-gif');
  const hold = document.querySelector('#hold input');
  const pause = el('pause');
  const exportButton = el('export-gif');
  let images = [], photos, timer, cursor = 0, paused, session = 0;

  const left = el('in-point'), right = el('out-point');
  const fields = [first,last,hold,...['tempo','pixels','direction','crop','caption','gif-name'].map(el)];
  let rotation = 0, states = [], position = -1;

  function syncRange() {
    left.value = first.value;
    right.value = last.value;
    const percent = 100 / Math.max(1,images.length-1);
    const strip = left.parentElement;
    strip.style.setProperty('--start',(+left.value-1)*percent+'%');
    strip.style.setProperty('--end',(images.length-right.value)*percent+'%');
    el('undo').disabled = position <= 0;
    el('redo').disabled = position >= states.length-1;
  }
  function remember() {
    const values = [rotation,...fields.map(field => field.value)];
    if (values.every((value,i) => states[position]?.[i] === value)) return;
    states.splice(position+1,Infinity,values);
    if (states.length > 60) states.shift();
    position = states.length-1;
    syncRange();
  }
  function restore(delta) {
    if (!states[position+delta]) return;
    const values = states[position+=delta];
    rotation = values[0];
    fields.forEach((field,i) => field.value = values[i+1]);
    syncRange();
    tick();
  }
  el('undo').onclick = () => restore(-1);
  el('redo').onclick = () => restore(1);
  el('rotate').onclick = () => { rotation = (rotation+1)%4; remember(); tick(); };
  el('preset').onchange = event => {
    const preset = event.target.value;
    if (!preset) return;
    el('crop').value = preset === 'Chat' ? 'Original' : preset;
    el('pixels').value = preset === 'Chat' ? '240' : '480';
    event.target.value = '';
    remember();
    tick();
  };
  studio.addEventListener('keydown', event => {
    if (el('workspace').hidden || exportButton.disabled || event.target.matches('input, select')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      restore(event.shiftKey ? 1 : -1);
    } else if (event.code === 'Space' && !event.target.matches('button')) {
      event.preventDefault();
      pause.click();
    }
  });
  function storyboard() {
    const bar = el('storyboard'), brush = bar.getContext('2d');
    brush.clearRect(0,0,bar.width,bar.height);
    for (let i=0;i<10;i++) {
      const {pixels,width,height} = images[Math.round((images.length-1)*i/9)];
      scratch.width = width;
      scratch.height = height;
      scratch.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
      const side = Math.min(width,height);
      brush.drawImage(scratch,(width-side)/2,(height-side)/2,side,side,i*84,0,83,88);
    }
  }

  function reset() {
    session++;
    clearTimeout(timer);
    images = [];
    states = [];
    position = -1;
    rotation = 0;
    pause.disabled = seek.disabled = false;
    el('workspace').hidden = true;
    message.textContent = '';
    el('adjust').disabled = exportButton.disabled = el('studio-open').disabled = false;
    exportButton.textContent = 'Save GIF';
  }
  studio.onclose = reset;
  el('studio-link').onclick = () => studio.showModal();
  el('studio-open').onclick = () => el('studio-files').click();
  el('studio-files').onchange = event => {
    pick(event.target.files,'gif');
    event.target.value = '';
  };

  function sequence() {
    const order = [];
    if (!first.validity.valid || !last.validity.valid) return order;
    for (let i = Math.max(1,+first.value); i <= Math.min(images.length,+last.value); i++) order.push(i-1);
    if (el('direction').value === 'Reverse') order.reverse();
    if (el('direction').value === 'Bounce') order.push(...order.slice(1,-1).reverse());
    return order;
  }
  function draw(index) {
    const frame = images[index];
    if (!frame) return;
    const {width,height} = frame;
    scratch.width = width;
    scratch.height = height;
    scratch.getContext('2d').putImageData(new ImageData(frame.pixels,width,height),0,0);
    const original = images[0].width/images[0].height;
    const ratio = {Square:1,Portrait:9/16,Wide:16/9}[el('crop').value] || (rotation%2 ? 1/original : original);
    const edge = +el('pixels').value;
    canvas.width = Math.max(1,Math.round(edge*Math.min(1,ratio)));
    canvas.height = Math.max(1,Math.round(edge*Math.min(1,1/ratio)));
    const scale = Math.max(canvas.width/(rotation%2 ? height : width),canvas.height/(rotation%2 ? width : height));
    ctx.save();
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.rotate(rotation*Math.PI/2);
    ctx.scale(scale,scale);
    ctx.drawImage(scratch,-width/2,-height/2);
    ctx.restore();
    const caption = el('caption').value.trim();
    if (caption) {
      ctx.font = '900 '+Math.round(canvas.width*.075)+'px Nunito, sans-serif';
      ctx.lineWidth = canvas.width*.012;
      ctx.lineJoin = 'round';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'white';
      const args = [caption,canvas.width/2,canvas.height*.9,canvas.width*.9];
      ctx.strokeText(...args);
      ctx.fillText(...args);
    }
    seek.value = index+1;
    el('frame-counter').textContent = (index+1)+' / '+images.length;
    return Math.max(20,(photos ? (+hold.value || .5)*1000 : frame.delay)/+el('tempo').value);
  }
  function tick() {
    clearTimeout(timer);
    const order = sequence();
    if (!order.length) return;
    cursor %= order.length;
    const delay = draw(order[cursor]);
    pause.textContent = paused ? 'Play' : 'Pause';
    if (!paused) timer = setTimeout(() => {cursor++;tick();},delay);
  }
  canvas.onclick = () => pause.click();
  pause.onclick = () => {paused = !paused;tick();};
  seek.oninput = () => {
    paused = true;
    cursor = Math.max(0,sequence().indexOf(+seek.value-1));
    tick();
  };
  el('adjust').onchange = remember;
  el('adjust').oninput = event => {
    if (event.target === left) first.value = Math.min(+left.value,+right.value);
    if (event.target === right) last.value = Math.max(+left.value,+right.value);
    if ([left,right,first,last].includes(event.target)) {
      syncRange();
      cursor = 0;
    }
    if (!el('adjust').querySelector(':invalid')) tick();
  };
  window.openStudio = async files => {
    reset();
    const id = session;
    if (!studio.open) studio.showModal();
    message.textContent = 'Reading frames…';
    try {
      photos = !/\.gif$/i.test(files[0].name);
      if (!photos) {
        if (files.length !== 1 || files[0].size > 32*1024**2) throw new Error('Select one GIF under 32 MB.');
        const media = await import('./media.bundle.js');
        const decoded = media.decodeGif(new Uint8Array(await files[0].arrayBuffer()));
        if (id !== session) return;
        images = decoded.frames.map(frame => ({...frame,width:decoded.width,height:decoded.height}));
      } else {
        if (files.length > 60 || files.some(file => !/\.(png|jpe?g|webp)$/i.test(file.name))) throw new Error('Select up to 60 JPG, PNG or WebP images.');
        for (const file of files) {
          const image = await createImageBitmap(file);
          if (id !== session) { image.close(); return; }
          const scale = Math.min(1,640/Math.max(image.width,image.height));
          const width = scratch.width = Math.max(1,Math.round(image.width*scale));
          const height = scratch.height = Math.max(1,Math.round(image.height*scale));
          const context = scratch.getContext('2d');
          context.drawImage(image,0,0,width,height);
          image.close();
          images.push({width,height,pixels:context.getImageData(0,0,width,height).data});
        }
      }
      storyboard();
      el('pixels').value = '480';
      left.max = right.max = first.max = last.max = seek.max = last.value = images.length;
      first.value = 1;
      el('hold').hidden = !photos;
      hold.value = '.5';
      el('caption').value = '';
      el('tempo').value = '1';
      el('direction').selectedIndex = el('crop').selectedIndex = 0;
      el('gif-name').value = files[0].name.replace(/\.[^.]+$/,'')+'-edit';
      el('workspace').hidden = false;
      message.textContent = '';
      remember();
      cursor = 0;
      paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
      tick();
    } catch (error) { if (id === session) message.textContent = error.message; }
  };
  exportButton.onclick = async () => {
    const invalid = el('adjust').querySelector(':invalid');
    if (invalid) return invalid.reportValidity();
    const order = sequence();
    if (!order.length) { message.textContent = 'First frame must come before the last.'; return; }
    const id = session;
    clearTimeout(timer);
    for (const item of [el('adjust'),pause,seek,exportButton,el('studio-open')]) item.disabled = true;
    try {
      const writer = (await import('./media.bundle.js')).createWriter();
      for (const [n,index] of order.entries()) {
        if (session !== id) return;
        const delay = draw(index);
        writer.add(ctx.getImageData(0,0,canvas.width,canvas.height),delay,0);
        exportButton.textContent = 'Encoding '+(n+1)+' / '+order.length;
        if (n%3 === 0) await new Promise(resolve => setTimeout(resolve,0));
      }
      if (session !== id) return;
      const blob = writer.finish();
      const link = document.createElement('a');
      link.download = (el('gif-name').value.trim().replace(/\.gif$/i,'') || 'Snagly')+'.gif';
      link.href = URL.createObjectURL(blob);
      link.click();
      store('recent',[link.download,...read('recent',[])].slice(0,10));
      setTimeout(() => URL.revokeObjectURL(link.href),60000);
      bubble();
      message.textContent = 'GIF ready · '+formatSize(blob.size);
    } catch { if (id === session) message.textContent = 'Try fewer frames or a smaller resolution.'; }
    finally {
      if (id !== session) return;
      for (const item of [el('adjust'),pause,seek,exportButton,el('studio-open')]) item.disabled = false;
      if (id === session) {exportButton.textContent = 'Save GIF';tick();}
    }
  };
})();

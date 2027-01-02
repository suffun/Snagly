import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

test('photo studio preserves crop, rotation and frame selection through undo/redo',async () => {
  const noop = () => {};
  const context = {
    drawImage:noop, clearRect:noop, putImageData:noop, save:noop, restore:noop,
    translate:noop, rotate:noop, scale:noop, getImageData:() => ({data:[]})
  };
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id,{
      value:'',validity:{valid:true},parentElement:{style:{setProperty:noop}},
      addEventListener:noop,querySelector:()=>null,showModal:noop,getContext:()=>context
    });
    return elements.get(id);
  }
  const window = {};
  runInNewContext(await readFile(new URL('../public/studio.js',import.meta.url),'utf8'),{
    window,document:{getElementById:element,querySelector:element,createElement:element},
    ImageData:class {},createImageBitmap:async () => ({width:400,height:200,close:noop}),
    clearTimeout:noop,matchMedia:()=>({matches:true})
  });
  await window.openStudio([{name:'1.jpg'},{name:'2.jpg'},{name:'3.jpg'}]);
  assert.equal(element('studio-status').textContent,'');
  const stage = element('stage-gif');
  const dimensions = () => [stage.width,stage.height];
  assert.deepEqual(dimensions(),[480,240]);
  element('rotate').onclick();
  assert.deepEqual(dimensions(),[240,480]);
  element('preset').onchange({target:{value:'Portrait'}});
  assert.deepEqual(dimensions(),[270,480]);
  const handle = element('in-point');
  handle.value = '2';
  element('adjust').oninput({target:handle});
  element('adjust').onchange();
  assert.equal(element('frame-counter').textContent,'2 / 3');
  element('undo').onclick();
  assert.equal(element('frame-counter').textContent,'1 / 3');
  element('undo').onclick();
  assert.deepEqual(dimensions(),[240,480]);
  element('redo').onclick();
  assert.deepEqual(dimensions(),[270,480]);
  element('rotate').onclick();
  assert.equal(element('redo').disabled,true);
});

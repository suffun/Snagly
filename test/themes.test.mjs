import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const css = readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
function palette(selector) {
  const rule = css.split('\n'+selector+' {')[1].split('}')[0];
  return Object.fromEntries([...rule.matchAll(/--([a-z-]+):\s*#([0-9a-f]{6})/gi)].map(m=>[m[1],m[2]]));
}
function luminance(hex) {
  const linear = hex.match(/../g).map(pair => parseInt(pair,16)/255)
    .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return .2126*linear[0]+.7152*linear[1]+.0722*linear[2];
}
for (const [theme,sky] of Object.entries({day:'c4ebff',sunrise:'dbcafa',sunset:'ffd1bd',night:'22497c'})) {
  test(theme+' text and button contrast', () => {
    const colors = {...palette(':root'),...palette('body'),...theme==='day'?{}:palette('.'+theme),sky};
    function check(fg,bg) {
      const a = luminance(colors[fg])+.05, b = luminance(colors[bg])+.05;
      const contrast = Math.max(a/b,b/a);
      assert.ok(contrast>=4.5,fg+' on '+bg+' measured '+contrast.toFixed(2));
    }
    for (const fg of ['heading','ink','label','muted','accent']) {
      for (const bg of ['sky','surface','soft','active']) check(fg,bg);
    }
    check('highlight','sky');
    check('ink','ocean');
    check('danger','surface');
    check('on-primary','primary');
    check('on-primary','pressed');
  });
}

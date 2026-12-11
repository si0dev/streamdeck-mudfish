'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {renderDial,trafficTotal,renderTrafficKey}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const base={server:{value:'KT07 IDC',size:26},country:'한국'};
function attrs(svg,id){
  const group=svg.match(new RegExp('<g id="'+id+'"><text ([^>]+)>([^<]*)</text></g>'));
  if(!group)return undefined;
  return {...Object.fromEntries([...group[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map(x=>x.slice(1))),value:group[2]};
}
const geometry=o=>[o.x,o.y,o['font-size'],o['font-weight'],o.fill,o['text-anchor'],o.value];
test('v1.2.3: RTT and fixed-size totals match traffic key units, with no dial arrows',()=>{
  for(const [bytes,rtt,display] of [[159*1024,9,'159 KB'],[15.5*1024**2,28,'15.5 MB'],[Math.round(1.2*1024**3),28,'1.2 GB'],[0,9,'0 B']]){
    const total=trafficTotal(bytes);
    assert.equal(total,display);
    const dial=renderDial({...base,vpn:'연결됨',apply:'적용됨',rtt,total});
    assert.deepEqual(geometry(attrs(dial,'ping')),['12','90','17','700','#7FE3A3','start','RTT '+rtt+'ms']);
    assert.deepEqual(geometry(attrs(dial,'total')),['188','90','14','600','#CBD5E1','end',display]);
    assert.doesNotMatch(dial,/[▼▲]|id="rates"|id="country"/);
    const key=renderTrafficKey({vpn:'연결됨',rtt,total,down:'47 B/s',up:'47 B/s'});
    assert.equal(attrs(key,'traffic-total').value,display);
    assert.match(key,/▼ 47 B\/s.*▲ 47 B\/s/);
  }
});
test('v1.2.3: missing totals show a dash, other views keep PING and country without totals',()=>{
  const render=(vpn,apply,rest={})=>renderDial({...base,vpn,apply,...rest});
  const dial=render('연결됨','적용됨');
  assert.deepEqual(geometry(attrs(dial,'ping')),['12','90','17','700','#8A94A6','start','RTT -ms']);
  assert.deepEqual(geometry(attrs(dial,'total')),['188','90','14','600','#CBD5E1','end','—']);
  for(const [vpn,apply] of [['연결됨','선택'],['미연결','적용됨'],['연결중','연결 45%'],['미실행','런처 미실행']]){
    const svg=render(vpn,apply,{rtt:12,total:'15.5 MB'});
    assert.deepEqual(geometry(attrs(svg,'ping')),['12','90','17','700','#7FE3A3','start','PING 12ms']);
    assert.equal(attrs(svg,'country').value,'한국');
    assert.equal(attrs(svg,'total'),undefined);
    assert.doesNotMatch(svg,/[▼▲]|15\.5 MB/);
  }
});

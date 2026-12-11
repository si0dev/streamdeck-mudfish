'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {renderDial,renderTrafficKey}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const base={server:{value:'KT07 IDC',size:26},country:'한국'};
const group=(svg,id)=>svg.match(new RegExp('<g id="'+id+'">.*?</g>'))[0];

test('v1.2.2 dial: the device screenshot values use full size; wide pairs give way without changing anchors',()=>{
  const draw=(rtt,down,up)=>renderDial({...base,vpn:'연결됨',apply:'적용됨',rtt,down,up});
  const regular=draw(9,'47 B/s','47 B/s');
  assert.match(group(regular,'ping'),/x="12" y="87"[^>]*font-size="15.5" font-weight="800"[^>]*>RTT 9ms/);
  const rates=group(regular,'rates');
  assert.match(rates,/x="190" y="87"[^>]*font-size="12.5" font-weight="700" letter-spacing="-0.57" text-anchor="end"/);
  assert.match(rates,/#93C5FD">▼ 47B\/s.*#C4B5FD">  ▲ 47B\/s/);
  assert.doesNotMatch(rates,/transform=/);
  const firstReduction=draw(9,'128 KB/s','12 KB/s');
  assert.match(group(firstReduction,'ping'),/font-size="15.5"/);
  assert.match(group(firstReduction,'rates'),/font-size="11.5"/);
  assert.doesNotMatch(group(firstReduction,'rates'),/transform=/);
  const fallback=draw(28,'128 KB/s','24 KB/s');
  assert.match(group(fallback,'ping'),/font-size="13.5"/);
  assert.match(group(fallback,'rates'),/font-size="11.5"/);
  assert.doesNotMatch(group(fallback,'rates'),/transform=/);
  assert.match(group(draw(2799,'1023 MB/s','999.9 MB/s'),'rates'),/scale\(0\./);
});

test('v1.2.2 dial: selection and disconnected use 17px PING and retain the country',()=>{
  for(const [vpn,apply] of [['연결됨','선택'],['미연결','적용됨']]){
    const svg=renderDial({...base,vpn,apply,rtt:12});
    assert.match(group(svg,'ping'),/x="12" y="90"[^>]*font-size="17" font-weight="700"[^>]*>PING 12ms/);
    assert.match(group(svg,'country'),/font-size="14" font-weight="600"[^>]*>한국/);
  }
});

test('v1.2.2 traffic: both rows share 20px or the smaller fit and use ink-centered baselines',()=>{
  for(const [down,up,size,first,second] of [
    ['47 B/s','47 B/s',20,63.25,87.25],
    ['1.2 MB/s','512 B/s',20,63.25,87.25],
    ['47 B/s','128.4 MB/s',15,64.69,82.69],
    ['128.4 MB/s','47 B/s',15,64.69,82.69],
    ['47 B/s','1234567.8 MB/s',15,64.69,82.69],
  ]){
    const svg=renderTrafficKey({vpn:'연결됨',down,up});
    const body=group(svg,'traffic-rates');
    assert.match(body,/<rect x="10" y="40" width="124" height="58" rx="10"/);
    const rows=[...body.matchAll(/<text [^>]*?x="20" y="([\d.]+)"[^>]*font-size="(\d+)" font-weight="700"/g)];
    assert.deepEqual(rows.map(([,y,s])=>[+y,+s]),[[first,size],[second,size]]);
    if(up.startsWith('1234567')) assert.match(body,/scale\(0\./);
    else assert.doesNotMatch(body,/transform=/);
    assert.ok(Math.abs((first+second+(.1625-.7875)*size)/2-69)<0.01);
  }
});

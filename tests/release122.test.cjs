'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {renderDial,renderTrafficKey}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const base={server:{value:'KT07 IDC',size:26},country:'한국'};
const group=(svg,id)=>svg.match(new RegExp('<g id="'+id+'">.*?</g>'))[0];

test('dial: connected RTT and total keep both anchors and fixed sizes on the longest reference pair',()=>{
  const draw=(rtt,total)=>renderDial({...base,vpn:'연결됨',apply:'적용됨',rtt,total});
  for(const [rtt,total] of [[9,'159 KB'],[28,'15.5 MB'],[2799,'999.9 GB']]){
    const svg=draw(rtt,total), ping=group(svg,'ping'), volume=group(svg,'total');
    assert.match(ping,/x="12" y="90"[^>]*font-size="17" font-weight="700"[^>]*text-anchor="start"/);
    assert.ok(ping.includes('>RTT '+rtt+'ms</text>'));
    assert.match(volume,/x="188" y="90"[^>]*font-size="14" font-weight="600" fill="#CBD5E1" text-anchor="end"/);
    assert.ok(volume.includes('>'+total+'</text>'));
    assert.doesNotMatch(ping+volume,/transform=/);
    assert.doesNotMatch(svg,/id="rates"|[▼▲]/);
  }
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

'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {createPlugin,nodeLocation,relays,dialServerName,renderDial,renderTrafficKey,renderServerKey,trafficEstimate}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const numbered=[2,3,4,5,6,7,8,10,11,12,13,14,15,16,17,18];
test('KR suffixes, unaffected forms and PBE filtering',()=>{
  for(const n of numbered){
    const name='KR Asia (S. Korea - GNJ IDC) '+n, a=nodeLocation(name);
    assert.deepEqual(a,{location:name,country:'KR',region:'Asia',city:'S. Korea',provider:'GNJ IDC '+n});
    assert.equal(dialServerName(a).value,'GNJ IDC '+n);
  }
  assert.equal(nodeLocation('KR Asia (S. Korea - GNJ IDC)     10   ').provider,'GNJ IDC 10');
  assert.deepEqual(nodeLocation('KR Seoul - KT'),{location:'KR Seoul - KT',country:'KR',region:'Seoul - KT',city:'',provider:''});
  assert.deepEqual(nodeLocation('JP Tokyo (AWS)'),{location:'JP Tokyo (AWS)',country:'JP',region:'Tokyo',city:'AWS',provider:''});
  const pbe='EE Europe (Tallinn - VPS2Day 2) - PBE';
  assert.equal(nodeLocation(pbe).provider,'VPS2Day 2 - PBE');
  assert.equal(relays({staticNodes:[{sid:17,location:pbe}]},[]).length,0);
});
const server=dialServerName(nodeLocation('KR Asia (S. Korea - GNJ IDC) 10'));
test('B dial: connected uses gold cost, live RTT and compact rates without country; selection keeps country/ping',()=>{
  const dial=(apply,vpn='연결됨')=>renderDial({vpn,apply,server,rtt:apply==='선택'?12:28,country:'한국',estimate:'예상 -12원',down:'128 KB/s',up:'24 KB/s'});
  const live=dial('적용됨');
  assert.match(live,/id="estimate"><rect x="108" y="8" width="84" height="24" rx="12" fill="#2A2212" stroke="#5B4518"\/><text x="150" y="24.5"[^>]*font-size="11.5"[^>]*>예상 -12원/);
  assert.match(live,/GNJ IDC 10.*x="12" y="87"[^>]*>RTT 28ms.*x="190" y="87"[^>]*>.*▼ 128KB\/s.*▲ 24KB\/s/);
  const assertDefaultSizes=(svg)=>{
    assert.match(svg,/<g id="ping"><text [^>]*font-size="13.5" font-weight="800"[^>]*>RTT 28ms/);
    const rates=svg.match(/<g id="rates"><text ([^>]+)>/)?.[1];
    assert.match(rates,/font-size="11.5" font-weight="700"/);
    assert.doesNotMatch(rates,/transform=/);
  };
  assertDefaultSizes(live);
  const withRates=(down,up,rtt=28)=>renderDial({vpn:'연결됨',apply:'적용됨',server,rtt,down,up});
  assertDefaultSizes(withRates('1.2 MB/s','512 B/s'));
  const longer=withRates('999.9 KB/s','24 KB/s');
  assert.match(longer,/<g id="ping"><text [^>]*font-size="13.5"/);
  assert.match(longer,/<g id="rates"><text [^>]*font-size="10.5"/);
  assert.doesNotMatch(longer,/<g id="rates"><text [^>]*transform=/);
  const widest=withRates('123456.8 MB/s','987654.2 MB/s',2799);
  assert.match(widest,/<g id="ping"><text [^>]*font-size="12.5"/);
  assert.match(widest,/<g id="rates"><text [^>]*font-size="10.5"[^>]*transform="translate\(190 0\) scale\(0\./);
  assert.doesNotMatch(live,/id="country"|한국|id="apply"/);
  for(const [v,a] of [['연결됨','선택'],['미연결','적용됨'],['연결중','연결 45%'],['연결됨','저장 실패']]){
    const svg=dial(a,v);
    assert.match(svg,/PING (12|28)ms.*한국/);
    assert.doesNotMatch(svg,/id="(estimate|rates)"/);
    if(a==='선택')assert.match(svg,/id="apply".*>선택/);
  }
  const missing=renderDial({vpn:'연결됨',apply:'적용됨',server});
  assert.match(missing,/예상 —.*RTT -ms.*▼ —.*▲ —/);
});
test('keypads: 17px traffic, RTT label, free Full VPN and PING label',()=>{
  const estimate=trafficEstimate(0,{dataPlan:'PPT',progConf:{mudfishFullvpnVid:4}});
  assert.equal(estimate,'무료 VPN');
  const svg=renderTrafficKey({vpn:'연결됨',rtt:28,down:'128 KB/s',up:'24 KB/s',estimate});
  assert.match(svg,/RTT 28ms.*x="10" y="40" width="124" height="58".*font-size="17".*128 KB\/s.*font-size="17".*24 KB\/s.*x="10" y="104" width="124" height="28".*무료 VPN/);
  assert.match(renderServerKey({name:'KT',country:'한국',rtt:12}),/x="12" y="126".*>PING 12ms/);
  assert.match(renderServerKey({name:'KT',country:'한국',offline:true}),/>런처 미실행/);
});
const statusOn={isSignedIn:true,core_running:true,core_ready:true,client_ready:true,item_conf_mode:'simple',os_type:'osx'};
function host(t){
  let status=statusOn, stamp=1796965000000, net={ibytes:40*1024**2,obytes:Math.round(5.5*1024**2)}, ping=28;
  const calls=[], events=[];
  const p=createPlugin({now:()=>stamp,timers:true,send:e=>events.push(e),api:{
    status:async()=>{calls.push('status');if(!status)throw Object.assign(Error(),{code:'OFFLINE'});return status;},
    user:async(s,q)=>{
      calls.push(q?.includes('destinationKey')?'enriched':'user');
      return {staticNodes:[{sid:2,location:'KR Asia (S. Korea - GNJ IDC) 10'},{sid:4,location:'KR Asia (S. Korea - GNJ IDC) 18'}],
        simpleConf:{confSidfrom:2},items:[{iid:5,active:1,destinationRid:3,destinationKey:q?.includes('destinationKey')?'my_item':undefined}],
        payCurrency:'KRW',payExchangeRateto:1,dataPlan:'PPT',progConf:{mudfishFullvpnVid:0}};
    },
    local:async path=>{
      calls.push(path);
      if(path==='/do/status/netstat/bge')return net;
      if(path==='/do/status/pingstat')return [{time:stamp-3000,my_item:ping},{time:stamp,other:99}];
      if(path==='/do/rtt/staticnodes')return {rtts:[{sid:2,rttavg:64},{sid:4,rttavg:12}]};
      if(path==='/do/getconfprogress')return {count:45,total:100};
      assert.fail('unexpected route '+path);
    }
  }});
  t.after(p.close);
  const send=(event,action='relay',payload={})=>p.handle({event,action:'com.hanamehalio.mudfishvpn.'+action,context:action,payload});
  const feedback=()=>events.filter(e=>e.event==='setFeedback');
  const svg=()=>Buffer.from(feedback().at(-1).payload.canvas.split(',')[1],'base64').toString('utf8');
  const count=path=>calls.filter(p=>p===path).length;
  const wait=async check=>{
    const deadline=Date.now()+2400;
    while(!check()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,15));
    assert.ok(check(),'condition satisfied after relay tick');
  };
  return {send,svg,count,feedback,wait,set:s=>{status=s;},rates:()=>{
    net={ibytes:net.ibytes+262144,obytes:net.obytes+49152};stamp+=2000;
  },step:ms=>{stamp+=ms;},ping:r=>{ping=r;}};
}
test('dial-only polls on existing timer, updates values, dedupes feedback and never polls when selecting or disconnected',async t=>{
  const o=host(t), net='/do/status/netstat/bge', ping='/do/status/pingstat';
  await o.send('willAppear');
  assert.equal(o.count('enriched'),1);assert.equal(o.count('user'),0);
  assert.equal(o.count(net),1);assert.equal(o.count(ping),1);
  assert.match(o.svg(),/예상 -12원.*RTT 28ms.*0KB\/s/);
  o.rates();
  await o.wait(()=>o.count(net)===2);
  assert.match(o.svg(),/▼ 128KB\/s.*▲ 24KB\/s/);
  await o.send('didReceiveSettings','relay',{settings:{country:'KR'}});
  const old=o.feedback().length;
  await o.send('didReceiveSettings','relay',{settings:{country:'KR'}});
  assert.equal(o.feedback().length,old);
  await o.send('dialRotate','relay',{ticks:1});
  assert.match(o.svg(),/선택.*PING 12ms.*한국/);
  await o.wait(()=>o.count('status')===3);
  assert.equal(o.count(net),2);assert.equal(o.count(ping),2);
  o.set({...statusOn,core_running:false});
  await o.wait(()=>o.svg().includes('미연결'));
  assert.equal(o.count(net),2);assert.equal(o.count(ping),2);
  assert.equal(o.count('enriched'),1);
});
test('dial waits for confirmed connection; a simultaneous traffic key shares the same enriched request',async t=>{
  const o=host(t), net='/do/status/netstat/bge', ping='/do/status/pingstat';
  o.set({...statusOn,show_confprogress:true});
  await o.send('willAppear');
  assert.equal(o.count(net),0);assert.equal(o.count(ping),0);assert.match(o.svg(),/연결 45%/);
  o.set(null);
  await o.wait(()=>o.svg().includes('런처 미실행'));
  assert.equal(o.count(net),0);assert.equal(o.count(ping),0);
  await o.send('willDisappear');
  o.set(statusOn);o.ping(2800);
  await Promise.all([o.send('willAppear'),o.send('willAppear','traffic')]);
  assert.equal(o.count('enriched'),1);assert.match(o.svg(),/RTT 64ms/);
  assert.ok(o.count(net)>=1);assert.ok(o.count(ping)>=1);
});

test('dial refreshes enriched fields at 60s but keeps the existing relay projection fresh',async t=>{
  const o=host(t), net='/do/status/netstat/bge';
  await o.send('willAppear');
  o.step(5001);
  await o.wait(()=>o.count(net)===2);
  assert.equal(o.count('enriched'),1);
  assert.equal(o.count('user'),1);
  o.step(55000);
  await o.wait(()=>o.count(net)===3);
  assert.equal(o.count('enriched'),2);
  assert.equal(o.count('user'),1);
});

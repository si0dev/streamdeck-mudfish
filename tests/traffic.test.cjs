'use strict';
const assert=require('node:assert/strict'),http=require('node:http');
const {test}=require('node:test');
const {createPlugin,makeApi,trafficDevice,trafficTotal,trafficRate,trafficRtt,trafficEstimate,renderTrafficKey}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const prefix='com.hanamehalio.mudfishvpn.';
const on={isSignedIn:true,core_running:true,core_ready:true,client_ready:true,tuntap_driver:'tun',item_conf_mode:'simple'};
const off={...on,core_running:false};
const user={items:[{active:0,destinationRid:10,destinationKey:'0_0'},{active:1,destinationRid:1,destinationKey:'7_1'}],simpleConf:{confSidfrom:2},payCurrency:'KRW',dataPlan:'PPT',payExchangeRateto:1,progConf:{mudfishFullvpnVid:0}};
const t0=1796899816000;
const fixture=(t,timers=false)=>{
  let stamp=t0, status=on, net={ibytes:10485760,obytes:5767168}, result=[{time:t0,'7_1':28.1}], offline=false;
  const calls=[],events=[], wait=ms=>new Promise(r=>setTimeout(r,ms));
  const p=createPlugin({timers,now:()=>stamp,send:e=>events.push(e),api:{
    status:async()=>{calls.push(['status']);if(offline)throw Object.assign(new Error('offline'),{code:'OFFLINE'});return status;},
    user:async(s,query)=>{calls.push(['user',query]);return user;},
    local:async(path,method,body)=>{
      calls.push([path,method,body]);
      if(path.startsWith('/do/status/netstat/')){if(!net)throw Error();return net;}
      if(path==='/do/status/pingstat')return result;
      if(path==='/do/rtt/staticnodes')return {rtts:[{sid:1,rttavg:12},{sid:2,rttavg:43}]};
      if(path==='/do/getconfprogress')return {total:100,count:45};
      if(path==='/do/mudfish/stop')return {status:409};
      throw Error('Unexpected route '+path);
    }
  }});
  t.after(p.close);
  const send=(event,action='traffic',context=action)=>p.handle({event,action:prefix+action,context});
  const svg=(context='traffic')=>Buffer.from(events.filter(e=>e.event==='setImage'&&e.context===context).at(-1).payload.image.split(',')[1],'base64').toString();
  return {send,svg,calls,events,wait,step:ms=>{stamp+=ms;},net:n=>{net=n;},status:s=>{status=s;},lose:()=>{offline=true;},result:r=>{result=r;}};
};
const count=(o,prefix)=>o.calls.filter(c=>c[0].startsWith(prefix)).length;
test('traffic manifest: exactly one Keypad action, no inspector; state automation disabled for native toggle',()=>{
  const m=require('../com.hanamehalio.mudfishvpn.sdPlugin/manifest.json');
  const a=m.Actions.find(a=>a.UUID===prefix+'traffic');
  assert.deepEqual(a,{UUID:prefix+'traffic',Name:'실시간 트래픽 · RTT',Tooltip:'실시간 트래픽 · RTT',Icon:'imgs/traffic-icon',Controllers:['Keypad'],States:[{Image:'imgs/traffic-key',ShowTitle:false}]});
  assert.equal(m.Actions.find(a=>a.UUID===prefix+'toggle').DisableAutomaticStates,true);
});
test('traffic device matches dashboard selection including macOS precedence',()=>{
  assert.equal(trafficDevice({os_type:'osx',tuntap_driver:'tun'}),'bge');
  assert.equal(trafficDevice({os_type:'win',tuntap_driver:'tun'}),'ath');
  assert.equal(trafficDevice({os_type:'win'}),'msk');
});
test('traffic units: binary counters, rate thresholds and compact decimals',()=>{
  assert.deepEqual([1023,1024,4301,1048576,16252928,Math.round(1.2*1024**3)].map(trafficTotal),['1023 B','1 KB','4.2 KB','1.0 MB','15.5 MB','1.2 GB']);
  assert.deepEqual([undefined,null,999,1000,10*1024,1048576].map(trafficRate),['0 KB/s','—','999 B/s','1 KB/s','10 KB/s','1.0 MB/s']);
});
test('traffic estimate uses dashboard formula and handles plan, currency, free Full VPN and missing values',()=>{
  assert.equal(trafficEstimate(1024**3,user),'예상 -270원');
  assert.equal(trafficEstimate(1024**3,{...user,payCurrency:'USD',payExchangeRateto:0.00075}),'예상 -$0.20');
  assert.equal(trafficEstimate(1024**3,{...user,payCurrency:'AUD',payExchangeRateto:0.01}),'예상 -$2.70');
  assert.equal(trafficEstimate(1024**3,{...user,payCurrency:'CNY',payExchangeRateto:0.1}),'예상 -¥27');
  assert.equal(trafficEstimate(0,{...user,payCurrency:'JPY'}),'예상 -¥0');
  assert.equal(trafficEstimate(1024**3,{...user,dataPlan:'SUB'}),'정액제');
  assert.equal(trafficEstimate(1024**3,{...user,progConf:{mudfishFullvpnVid:42}}),'무료 VPN');
  for(const u of [undefined,{}, {...user,progConf:{}},{...user,payExchangeRateto:null}])assert.equal(trafficEstimate(1024**3,u),'예상 —');
});
test('traffic only uses latest array sample for active item; timestamp/range and applied-SID fallback',()=>{
  const table=[{sid:2,rttavg:42.6},{sid:1,rttavg:10}];
  const previous={time:t0-100,'7_1':92};
  const current={time:t0-1,'7_1':27.9,'0_0':11};
  assert.equal(trafficRtt([current,previous],user,on,table,t0),27.9);
  for(const point of [{...current,'7_1':2800},{...current,time:t0-30001},{...current,time:t0+1},{time:t0},{...current,'7_1':'22'}])
    assert.equal(trafficRtt([point],user,on,table,t0),42.6);
  assert.equal(trafficRtt([previous,{time:t0,'7_1':0}],user,on,table,t0),42.6);
  assert.equal(trafficRtt({data:[current]},user,on,[],t0),undefined);
  assert.equal(trafficRtt([current],user,on,[],t0+30000),undefined);
  assert.equal(trafficRtt([{time:t0-30000,'7_1':11}],user,on,[],t0),11);
  assert.equal(trafficRtt([],user,{...on,item_conf_mode:'items'},table,t0),undefined);
});
test('traffic manual refresh reads immediately and preserves sample, handles counter reset, invalid timing, stop and restart',async t=>{
  const o=fixture(t);
  await o.send('willAppear');
  assert.deepEqual(o.calls.find(c=>c[0].includes('/netstat/')),['/do/status/netstat/ath','POST',{}]);
  assert.match(o.calls.find(c=>c[0]==='user')[1],/destinationKey.*mudfishFullvpnVid/);
  assert.match(o.svg(),/28ms.*15\.5 MB.*▼ 0 KB\/s.*▲ 0 KB\/s.*예상 -4원/);
  o.step(2000);o.net({ibytes:10485760+262144,obytes:5767168+49152});
  await o.send('keyDown');
  assert.match(o.svg(),/▼ 128 KB\/s.*▲ 24 KB\/s/);
  assert.equal(count(o,'status'),2);assert.equal(count(o,'/do/status/netstat/'),2);
  o.step(2000);o.net({ibytes:1,obytes:2});await o.send('keyDown');
  assert.match(o.svg(),/▼ 0 KB\/s.*▲ 0 KB\/s/);
  for(const dt of [199,10001]){
    o.step(dt);o.net({ibytes:1024,obytes:2048});await o.send('keyDown');
    assert.match(o.svg(),/▼ —.*▲ —/);
  }
  o.status(off);await o.send('keyDown');assert.match(o.svg(),/미연결.*▼ —.*▲ —/);
  o.status(on);await o.send('keyDown');assert.match(o.svg(),/▼ 0 KB\/s.*▲ 0 KB\/s/);
});
test('traffic poll runs only when visible at 1800ms and central is cached between ticks',async t=>{
  const o=fixture(t,true);
  await o.send('willAppear','credit');
  assert.equal(count(o,'/do/status/netstat/'),0);
  await o.send('willAppear');assert.equal(count(o,'/do/status/netstat/'),1);
  await o.wait(1950);assert.equal(count(o,'/do/status/netstat/'),2);
  assert.equal(count(o,'user'),2);
  o.step(60001);
  await o.wait(1800);assert.equal(count(o,'/do/status/netstat/'),3);
  assert.equal(count(o,'user'),3);
  await o.send('willDisappear');
  await o.wait(1890);assert.equal(count(o,'/do/status/netstat/'),3);
});
test('traffic status edge refreshes central without waiting for TTL and multiple keys share it',async t=>{
  const o=fixture(t);
  await Promise.all([o.send('willAppear'),o.send('willAppear','traffic','second')]);
  assert.equal(count(o,'user'),1);
  o.status({...on,show_confprogress:true});
  await Promise.all([o.send('keyDown'),o.send('keyDown','traffic','second')]);
  assert.equal(count(o,'user'),2);
  assert.match(o.svg(),/#4A3410.*연결중.*▼ 0 KB\/s/);
  assert.match(o.svg('second'),/#4A3410.*연결중/);
});
test('traffic bad netstat is neutral; status and sign-in faults are red, RTT fallback is by applied sid',async t=>{
  const o=fixture(t);
  o.net(null);o.result([{time:t0,'7_1':2800}]);
  await o.send('willAppear');
  assert.match(o.svg(),/43ms.*▼ —.*▲ —.*예상 —/);
  assert.doesNotMatch(o.svg(),/#DC2626|#B91C1C/);
  assert.equal(count(o,'/do/rtt/staticnodes'),1);
  o.status({...on,isSignedIn:false});await o.send('keyDown');
  assert.match(o.svg(),/#DC2626.*#B91C1C.*로그인 필요.*▼ —.*▲ —/);
  o.lose();await o.send('keyDown');
  assert.match(o.svg(),/#DC2626.*#B91C1C.*런처 미실행.*▼ —.*▲ —/);
});
test('traffic SVG follows D1 coordinates and colors; unavailable RTT is -ms',()=>{
  const svg=renderTrafficKey({vpn:'연결됨',total:'15.5 MB',down:'128 KB/s',up:'24 KB/s',estimate:'예상 -12원'});
  assert.match(svg,/x="12" y="14" width="(?:[4-7][0-9]|8[0-6])" height="22" rx="11" fill="#17332A"/);
  assert.match(svg,/#7FE3A3" text-anchor="middle">RTT -ms/);
  assert.match(svg,/x="10" y="40" width="124" height="58" rx="10" fill="#131823" stroke="#263042"/);
  assert.match(svg,/x="20" y="63.54" [^>]*font-size="19" font-weight="700" fill="#93C5FD[^>]+>▼ 128 KB\/s/);
  assert.match(svg,/x="20" y="86.34" [^>]*font-size="19" font-weight="700" fill="#C4B5FD[^>]+>▲ 24 KB\/s/);
  assert.match(svg,/x="10" y="104" width="124" height="28" rx="9" fill="#2A2212" stroke="#5B4518"/);
  assert.match(svg,/x="72" y="121" [^>]+#FCD34D[^>]+>예상 -12원/);
});
test('native toggle follows confirmed state, avoids duplicate sends and never writes images',async t=>{
  const o=fixture(t,true);
  const states=()=>o.events.filter(e=>e.event==='setState').map(e=>e.payload.state);
  const title=()=>o.events.filter(e=>e.event==='setTitle').at(-1)?.payload.title;
  await o.send('willAppear','toggle');assert.deepEqual(states(),[1]);assert.equal(title(),'');
  o.status({...on,show_confprogress:true});
  await o.wait(3075);assert.deepEqual(states(),[1,0]);assert.equal(title(),'45%');
  o.status(off);await o.wait(3000);assert.deepEqual(states(),[1,0]);assert.equal(title(),'');
  o.lose();await o.send('keyDown','toggle');
  assert.deepEqual(states(),[1,0]);assert.equal(title(),'런처\n미실행');
  assert.ok(!o.events.some(e=>e.event==='setImage'));
  assert.equal(count(o,'/do/status/netstat/'),0);
});
test('stop rejects with state 0 and error title, not host auto-toggle',async t=>{
  const o=fixture(t);
  await o.send('willAppear','toggle');
  await o.send('keyDown','toggle');
  assert.deepEqual(o.events.filter(e=>e.event==='setState').map(e=>e.payload.state),[1,0]);
  assert.equal(o.events.at(-1).payload.title,'연결\n실패');
  assert.ok(!o.events.some(e=>e.event==='setImage'));
});

test('traffic wire integration uses read-only loopback endpoints with JSON counters and no bearer on localhost',async t=>{
  const calls=[];
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    calls.push({path:req.url,method:req.method,body:Buffer.concat(chunks).toString(),auth:req.headers.authorization});
    const out=req.url==='/do/mudrun/status'?{...on,os_type:'osx',api_server:'api.mudfish.net',jwt:'test-token'}:
      req.url==='/do/status/netstat/bge'?{ibytes:10,obytes:20}:
      req.url==='/do/status/pingstat'?[{time:t0,'7_1':18}]:
      req.url==='/graphql'?{data:{user}}:null;
    res.statusCode=out?200:404;res.end(JSON.stringify(out));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const events=[],p=createPlugin({api:makeApi({base,centralOverride:base}),send:e=>events.push(e),timers:false,now:()=>t0});
  t.after(p.close);
  await p.handle({event:'willAppear',action:prefix+'traffic',context:'traffic'});
  assert.equal(calls.length,4);
  const local=calls.filter(c=>c.path.startsWith('/do/'));
  assert.ok(local.every(c=>c.auth===undefined));
  assert.deepEqual(local.find(c=>c.path.includes('/netstat/')),{path:'/do/status/netstat/bge',method:'POST',body:'{}',auth:undefined});
  assert.equal(local.find(c=>c.path.endsWith('/pingstat')).method,'GET');
  const central=calls.find(c=>c.path==='/graphql');
  assert.match(JSON.parse(central.body).query,/payExchangeRateto.*destinationKey.*mudfishFullvpnVid/);
  const svg=Buffer.from(events.find(e=>e.event==='setImage').payload.image.split(',')[1],'base64').toString();
  assert.match(svg,/18ms.*30 B/);
});
test('traffic hotfix: newest row for the active destination wins over another item',()=>{
  const table=[{sid:2,rttavg:43}];
  const other={time:t0,'0_0':9};
  const own={time:t0-3000,'7_1':26};
  assert.equal(trafficRtt([own,other,{time:t0-4000,'7_1':88}],user,on,table,t0),26);
  assert.equal(trafficRtt([other,{...own,time:t0-30001}],user,on,table,t0),43);
  assert.equal(trafficRtt([other],user,on,table,t0),43);
  assert.equal(trafficRtt([other,{...own,'7_1':2800},{time:t0-4000,'7_1':88}],user,on,table,t0),43);
});
test('traffic hotfix: offline core draws immediately and issues zero netstat calls across two ticks and keyDown',async t=>{
  const o=fixture(t,true);
  o.status(off);
  await o.send('willAppear');
  assert.match(o.svg(),/미연결/);
  assert.equal(count(o,'/do/status/netstat/'),0);
  const deadline=Date.now()+4500;
  while(count(o,'status')<3&&Date.now()<deadline)await o.wait(35);
  assert.equal(count(o,'status'),3,'expected appearance plus two real timer polls');
  assert.equal(count(o,'/do/status/netstat/'),0);
  await o.send('keyDown');
  assert.equal(count(o,'status'),4);
  assert.equal(count(o,'/do/status/netstat/'),0);
});

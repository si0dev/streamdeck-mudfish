
'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto'),{test}=require('node:test');
const {createPlugin,makeApi,nodeLocation,relays,choices,settings,options,main,renderDial,dialServerName,dialPayload,renderServerKey,renderCreditKey,countryCatalog,countryName,badgeCountry}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const prefix='com.hanamehalio.mudfishvpn.';
const catalog=[{sid:1,location:'KR Asia (Seoul - KT)'},{sid:2,location:'KR Asia (Busan - AWS)'},{sid:3,location:'JP Asia (Tokyo - AWS)'},{sid:4,location:'AE Middle East (Dubai - Aliyun)'},{sid:5,location:'KR Asia (Seoul - PBE)'},{sid:6,location:'KR Unknown'}];
const ticks=[{sid:1,rttavg:37.8},{sid:2,rttavg:52},{sid:3,rttavg:44},{sid:4,rttavg:118},{sid:5,rttavg:1}];
const state=(over={})=>({status:200,isSignedIn:true,core_running:false,core_ready:false,client_ready:false,api_server:'api.mudfish.net',item_conf_mode:'simple',jwt:'synthetic-fixture-only',...over});
const clone=o=>JSON.parse(JSON.stringify(o));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function message(event,action='toggle',payload={},context='unit-'+action){return {event,context,action:prefix+action,payload};}
async function listen(server){await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});return server.address().port;}
function cleanUp(t,sv){t.after(()=>{sv.closeAllConnections?.();sv.close();});}
async function mock(t,initial={},{samples=ticks,progress={count:2,total:4},silentInitially=false,routeBody,routeLag=0,progressPlan,readyAfter=2,publicFixture={staticnodes:clone(catalog)},...options}={}){
  let s=state(initial),silent=silentInitially,failStart=0,stallStart=false,failDb=false,stopStarted=false,startStarted=false,checks=0,progressChecks=0,failCentral=false,failRefresh=false;
  const calls=[], event=[];
  let publicReply=publicFixture, publicFailure=false;
  const u={simpleConf:{adnmode:0,confSidfrom:1,confSidto:-1},progConf:{mudfishFullvpnSid:0},staticNodes:clone(catalog),
    items:[{iid:8,active:1,adnmode:0,confSidfrom:1,confSidto:-1,destinationRid:19}]};
  const handler=kind=>async(req,res)=>{
    try {
      const chunks=[];for await(const c of req)chunks.push(c);
      const body=Buffer.concat(chunks).toString(), data=body?JSON.parse(body):undefined;
      calls.push({kind,path:req.url,method:req.method,data,empty:!body,length:req.headers['content-length'],auth:req.headers.authorization});
      res.setHeader('content-type','application/json');
      let out={status:200};
      if(req.url==='/api/staticnodes'){
        assert.equal(req.method,'GET');assert.equal(req.headers.authorization,undefined);
        if(publicFailure)res.statusCode=503;
        out=publicReply;
      }else if(kind==='central'){
        assert.equal(req.headers.authorization,s.jwt);
        if(req.url==='/graphql'){
          out={data:{user:data.variables?{item:{...u.items[0],autorefresh:0}}:u}};
        }else if(req.url==='/simple/conf'){
          if(failCentral)out.status=409;else u.simpleConf.confSidfrom=data.sidFrom;
        }else if(req.url==='/item/conf'){if(failCentral)out.status=409;else u.items[0].confSidfrom=data.sidFrom;}
        else assert.fail('Unexpected central route');
      }else{
        assert.equal(req.headers.authorization,undefined);
        switch(req.url){
          case '/do/mudrun/status':
            if(silent)return;
            if(startStarted&&!stallStart&&++checks>=readyAfter)Object.assign(s,{core_running:true,core_ready:true,client_ready:true});
            if(stopStarted)s=state({item_conf_mode:s.item_conf_mode});
            out=s;break;
          case '/do/getconfprogress':
            if(startStarted){
              progressChecks++;
              if(progressPlan){
                const sample=progressPlan[Math.min(progressChecks-1,progressPlan.length-1)];
                if(sample===null)res.statusCode=503;
                else out=sample;
              }else out=!stallStart&&progressChecks>=2?{count:4,total:4}:progress;
            }else out=progress;
            break;
          case '/do/mudfish/start':
            assert.equal(req.headers['content-length'],'0');
            if(failStart){if(failStart===2)res.statusCode=409;out.status=409;}else{startStarted=true;stopStarted=false;checks=0;progressChecks=0;out.status=201;}
            break;
          case '/do/mudfish/stop':
            assert.equal(req.headers['content-length'],'0');stopStarted=true;startStarted=false;break;
          case '/do/rtt/staticnodes':out={rtts:samples};break;
          case '/do/status/netstat/ath':case '/do/status/netstat/msk':case '/do/status/netstat/bge':out={ibytes:1024,obytes:2048};break;
          case '/do/status/pingstat':out=[];break;
          case '/do/db/simple_conf':case '/do/db/item_conf':if(failDb){res.statusCode=409;out={unused:'history table not available'};}break;
          case '/do/rt/refresh':
            if(routeLag)await pause(routeLag);
            if(failRefresh)out.status=409;
            else if(routeBody!==undefined){res.end(routeBody);return;}
            break;
          default:assert.fail('Unexpected local route');
        }
      }
      res.end(JSON.stringify(out));
    } catch { res.statusCode=500; res.end('{}'); }
  };
  const local=http.createServer(handler('local')),central=http.createServer(handler('central'));
  const lp=await listen(local),cp=await listen(central);cleanUp(t,local);cleanUp(t,central);
  const api=makeApi({base:'http://127.0.0.1:'+lp,centralOverride:'http://127.0.0.1:'+cp,publicOverride:'http://127.0.0.1:'+cp+'/api/staticnodes'});
  const p=createPlugin({api,send:e=>event.push(e),timers:false,pollMs:8,waitMs:500,...options});
  t.after(p.close);
  return {api,p,event,calls,u,publicCount:()=>calls.filter(x=>x.path==='/api/staticnodes').length,publicFail:()=>{publicFailure=true;},publicSet:x=>{publicReply=x;},silence:x=>{silent=x;},set:x=>Object.assign(s,x),failStart:(http=false)=>{failStart=http?2:1;},stall:()=>{stallStart=true;},failDb:()=>{failDb=true;},failRefresh:()=>{failRefresh=true;},failCentral:()=>{failCentral=true;}};
}
const lastTitle=o=>o.event.filter(x=>x.event==='setTitle').at(-1)?.payload.title;
const imagePrefix='data:image/svg+xml;base64,';
const readImage=value=>value?.startsWith(imagePrefix)?Buffer.from(value.slice(imagePrefix.length),'base64').toString('utf8'):'';
const svgOf=payload=>readImage(payload?.canvas);
const readText=(svg,key)=>{
  const group=svg.match(new RegExp('<g id="'+key+'">([\\s\\S]*?)</g>'))?.[1]??'';
  return [...group.matchAll(/<text ([^>]+)>([^<]*)<\/text>/g)].map(([,attrs,value])=>{
    const attr=name=>attrs.match(new RegExp('(?:^| )'+name+'="([^"]+)"'))?.[1];
    return {value,fill:attr('fill'),size:Number(attr('font-size')),y:Number(attr('y'))};
  });
};
const lastKeySvg=(o,key)=>readImage(o.event.filter(x=>x.context==='unit-'+key&&x.event==='setImage').at(-1)?.payload.image);
const lastCredit=o=>readText(lastKeySvg(o,'credit'),'amount')[0]?.value;
const keyServer=o=>readText(lastKeySvg(o,'server'),'server').map(x=>x.value).join(' ');
const keyPing=o=>readText(lastKeySvg(o,'server'),'ping')[0]?.value;
function fromFeedback(payload){
  const svg=svgOf(payload);
  if(!svg)return;
  const read=(key)=>{
    const group=svg.match(new RegExp('<g id="'+key+'">([\\s\\S]*?)</g>'))?.[1]??'';
    const [,attrs,value]=group.match(/<text ([^>]+)>([^<]*)<\/text>/)??[];
    if(!attrs)return;
    const attr=name=>attrs.match(new RegExp(name+'="([^"]+)"'))?.[1];
    const decoded=value.replace(/&(?:amp|lt|gt|quot|#39);/g,c=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"})[c]);
    return {value:decoded,background:group.match(/<rect [^>]*fill="([^"]+)"/)?.[1],color:attr('fill'),font:{size:Number(attr('font-size'))}};
  };
  return {vpn:read('vpn'),apply:read('apply'),server:read('server'),ping:read('ping'),country:read('country')?.value};
}
const lastDial=o=>fromFeedback(o.event.filter(x=>x.event==='setFeedback').at(-1)?.payload);
const writers=o=>o.calls.filter(x=>x.method==='POST'&&x.path!=='/graphql'&&!x.path.startsWith('/do/status/netstat/')||x.path==='/do/rt/refresh');
test('toggle OFF → progress → ON / stop → OFF with empty local POSTs',async t=>{
  const o=await mock(t);
  await o.p.handle(message('willAppear'));assert.equal(lastTitle(o),'');
  await o.p.handle(message('keyDown'));assert.equal(lastTitle(o),'');
  assert.ok(o.event.some(x=>x.payload?.title==='50%'));
  await o.p.handle(message('keyUp'));
  await o.p.handle(message('keyDown'));assert.equal(lastTitle(o),'');
  assert.deepEqual(writers(o).map(x=>[x.path,x.empty]),[['/do/mudfish/start',true],['/do/mudfish/stop',true]]);
});
test('unreachable or not signed in never writes; launcher and login labels',async t=>{
  const o=await mock(t,{isSignedIn:false});
  await o.p.handle(message('willAppear'));assert.equal(lastTitle(o),'로그인\n필요');
  await o.p.handle(message('keyDown'));assert.deepEqual(writers(o),[]);
  const offline=http.createServer();const port=await listen(offline);
  await new Promise(r=>offline.close(r));
  const e=[], p=createPlugin({send:x=>e.push(x),api:makeApi({base:'http://127.0.0.1:'+port}),timers:false});t.after(p.close);
  await p.handle(message('willAppear'));assert.equal(lastTitle({event:e}),'런처\n미실행');
});
test('start rejection, expiry and disappear cancel transition paths',async t=>{
  const a=await mock(t);
  a.failStart();await a.p.handle(message('willAppear'));await a.p.handle(message('keyDown'));assert.equal(lastTitle(a),'연결\n실패');
  const b=await mock(t,{}, {waitMs:80});
  b.stall();await b.p.handle(message('willAppear'));await b.p.handle(message('keyDown'));assert.equal(lastTitle(b),'연결\n실패');
  const c=await mock(t);c.stall();await c.p.handle(message('willAppear'));
  const task=c.p.handle(message('keyDown'));await pause(7);await c.p.handle(message('willDisappear'));
  const count=c.event.length;await task;await pause(20);assert.equal(c.event.length,count);
});
test('server shows configured relay and RTT, immediate key refresh uses exact query',async t=>{
  const o=await mock(t);await o.p.handle(message('willAppear','server'));assert.equal(keyServer(o),'Seoul KT');assert.equal(keyPing(o),'PING 38ms');
  const n=o.calls.length;
  await o.p.handle(message('keyDown','server'));
  const k=o.calls.slice(n);
  assert.ok(k.some(x=>x.path==='/do/rtt/staticnodes'));
  assert.deepEqual(k.find(x=>x.kind==='central').data,{query:'query { user { items { iid name active adnmode confSidfrom confSidto destinationRid } progConf { mudfishFullvpnSid } simpleConf { adnmode confSidfrom confSidto } staticNodes { sid location } } }'});
  assert.equal(writers(o).length,0);
});
test('location fields, absent RTT, PBE and provider-vs-ping ordering',()=>{
  const sample=['AE Middle East (Dubai - Aliyun)','KR Asia (S. Korea - KT)','JP Asia (Tokyo - AWS)'];
  const expect=[['AE','Middle East','Dubai','Aliyun'],['KR','Asia','S. Korea','KT'],['JP','Asia','Tokyo','AWS']];
  for(let i=0;i<sample.length;i++){const x=nodeLocation(sample[i]);const v=[x.country,x.region,x.city,x.provider];assert.deepEqual(v,expect[i]);console.log('parser:',sample[i],'=>',v.join(' | '));}
  assert.equal(nodeLocation('KR Asia').country,'KR');assert.equal(nodeLocation('KR Asia (Seoul)').city,'Seoul');
  const l=relays({staticNodes:catalog},ticks);
  assert.ok(!l.find(n=>n.sid===5));assert.ok(l.find(n=>n.sid===6).rtt===undefined);
  assert.deepEqual(choices(l,settings({})).map(n=>n.sid),[2,1,6]);
  assert.deepEqual(choices(l,settings({sort:'ping'})).map(n=>n.sid),[1,2,6]);
  assert.deepEqual(choices(l,settings({country:'ALL',preferred:'aws, skb'})).map(n=>n.sid),[3,2]);
});
test('dial rotate is cached, PI country and other settings exchange',async t=>{
  const o=await mock(t);await o.p.handle(message('willAppear','relay'));assert.equal(lastDial(o).ping.value,'PING 38ms');
  const old=o.calls.length;
  await o.p.handle(message('dialRotate','relay',{ticks:1}));assert.equal(lastDial(o).ping.value,'PING -ms');
  await o.p.handle(message('dialRotate','relay',{ticks:-1}));assert.equal(lastDial(o).apply,undefined);
  for(const [country,label] of [['JP','일본'],['ALL','전체'],['KR','한국']]){
    await o.p.handle(message('sendToPlugin','relay',{type:'settings',settings:{country}}));
    assert.equal(lastDial(o).country,label);
  }
  assert.equal(o.calls.length,old);
  await o.p.handle(message('propertyInspectorDidAppear','relay'));
  await o.p.handle(message('sendToPlugin','relay',{type:'settings',settings:{sort:'ping',preferred:'AWS'}}));
  assert.equal(lastDial(o).server.value,'Busan · AWS');assert.equal(o.calls.length,old+1);
  assert.ok(o.event.some(x=>x.event==='getSettings'));
  assert.deepEqual(o.event.filter(x=>x.event==='sendToPropertyInspector').at(-1).payload.settings,{sort:'ping',preferred:'AWS',country:'KR'});
  assert.deepEqual(Object.keys(lastDial(o)).sort(),['apply','country','ping','server','vpn']);
});
test('simple save, local history, route refresh ordered and distinct field casing',async t=>{
  const o=await mock(t,{core_running:true,core_ready:true,client_ready:true});
  await o.p.handle(message('willAppear','relay'));await o.p.handle(message('dialRotate','relay',{ticks:-1}));await o.p.handle(message('dialDown','relay'));
  await o.p.handle(message('dialUp','relay'));
  const calls=writers(o);
  assert.deepEqual(calls.map(x=>x.path),['/simple/conf','/do/db/simple_conf','/do/rt/refresh']);
  assert.deepEqual(calls[0].data,{adnMode:0,sidFrom:2,adnSidFrom:-1,adnSidTo:-1});
  assert.deepEqual(calls[0].data,calls[1].data);
  assert.equal(lastDial(o).apply,undefined);
});
test('item save preserves latest fields and orders local before central',async t=>{
  const o=await mock(t,{item_conf_mode:'detailed'});
  await o.p.handle(message('willAppear','relay'));await o.p.handle(message('dialRotate','relay',{ticks:-1}));await o.p.handle(message('dialDown','relay'));
  const calls=writers(o);
  assert.deepEqual(calls.map(x=>x.path),['/do/db/item_conf','/item/conf','/do/mudfish/start']);
  assert.deepEqual(calls[1].data,{iid:8,adnmode:0,active:1,autorefresh:0,destinationRid:19,sidFrom:2,adnSidFrom:-1,adnSidTo:-1});
  assert.deepEqual(calls[0].data,calls[1].data);
});
test('2-hop modes, Full VPN and failed first save do not continue writing',async t=>{
  for(const mode of [1,2]){
    const o=await mock(t);
    o.u.simpleConf.adnmode=mode;
    await o.p.handle(message('willAppear','relay'));await o.p.handle(message('dialDown','relay'));
    assert.deepEqual(writers(o),[]);assert.equal(lastDial(o).apply.value,'2홉 미지원');
  }
  const f=await mock(t,{fullvpn_enabled:true});await f.p.handle(message('willAppear','relay'));await f.p.handle(message('dialDown','relay'));
  assert.deepEqual(writers(f),[]);
  const o=await mock(t);o.failCentral();
  await o.p.handle(message('willAppear','relay'));await o.p.handle(message('dialRotate','relay',{ticks:-1}));await o.p.handle(message('dialDown','relay'));
  assert.deepEqual(writers(o).map(x=>x.path),['/simple/conf']);
});
test('A: local record HTTP 409 in simple and item still reaches route refresh',async t=>{
  for(const mode of ['simple','detailed']){
    const o=await mock(t,{...on,item_conf_mode:mode});o.failDb();
    await o.p.handle(message('willAppear','relay'));await o.p.handle(message('dialRotate','relay',{ticks:-1}));await o.p.handle(message('dialDown','relay'));
    assert.deepEqual(writers(o).map(x=>x.path),mode==='simple'?['/simple/conf','/do/db/simple_conf','/do/rt/refresh']:['/do/db/item_conf','/item/conf','/do/rt/refresh']);
    assert.equal(lastDial(o).apply,undefined);
    console.log('A: '+mode+' local history HTTP 409 -> refresh called after central success');
  }
});
test('unexpected API host sends no credentials or external request',async t=>{
  const o=await mock(t,{api_server:'not-mudfish.invalid'});await o.p.handle(message('willAppear','server'));
  assert.equal(keyServer(o),'서버 주소…');assert.ok(o.calls.every(x=>x.kind==='local'));
});
function serverFrame(text){
  const data=Buffer.from(JSON.stringify(text)), short=data.length<126;
  const h=Buffer.alloc(short?2:4);h[0]=129;h[1]=short?data.length:126;if(!short)h.writeUInt16BE(data.length,2);
  return Buffer.concat([h,data]);
}
test('real loopback SDK WebSocket: register → willAppear → keyDown → ON',async t=>{
  const o=await mock(t);
  const sdk=http.createServer();
  const received=[];let sock;
  sdk.on('upgrade',(req,s)=>{
    sock=s;const accept=crypto.createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
    let buf=Buffer.alloc(0);
    s.on('data',part=>{
      buf=Buffer.concat([buf,part]);while(buf.length>=6){
        const flag=buf[1];assert.ok(flag&128);
        let n=flag&127,i=2;
        if(n===126){if(buf.length<8)return;n=buf.readUInt16BE(2);i=4;}
        if(buf.length<i+4+n)return;
        const mask=buf.subarray(i,i+4),data=Buffer.from(buf.subarray(i+4,i+4+n));buf=buf.subarray(i+4+n);
        for(let j=0;j<n;j++)data[j]^=mask[j%4];
        received.push(JSON.parse(data.toString()));
      }
    });
  });
  const port=await listen(sdk);cleanUp(t,sdk);
  const c=await main(options(['-port',String(port),'-pluginUUID','mock-sdk','-registerEvent','registerPlugin','-info','{}']),o.api);
  t.after(()=>{c.close();sock?.destroy();});
  const until=async f=>{for(let i=0;i<700;i++){if(f())return;await pause(5);}throw Error('SDK smoke wait timed out');};
  await until(()=>received.some(x=>x.event==='registerPlugin'));assert.equal(received[0].uuid,'mock-sdk');
  sock.write(serverFrame(message('willAppear')));await until(()=>received.some(x=>x.event==='setTitle'&&x.payload?.title===''));
  sock.write(serverFrame(message('keyDown')));await until(()=>received.filter(x=>x.event==='setTitle'&&x.payload?.title==='').length===2);
  assert.ok(received.some(x=>x.payload?.title==='50%'));
  assert.ok(received.every(x=>x.event!=='setImage'));
  console.log('SDK registerPlugin → willAppear/OFF → keyDown/START(0 bytes) → status+progress → ON (loopback mocks only)');
});


test('item mode: central save failure must not refresh even if history ran',async t=>{
  const o=await mock(t,{item_conf_mode:'detailed',core_running:true});o.failDb();o.failCentral();
  await o.p.handle(message('willAppear','relay'));await o.p.handle(message('dialRotate','relay',{ticks:-1}));await o.p.handle(message('dialDown','relay'));
  assert.deepEqual(writers(o).map(x=>x.path),['/do/db/item_conf','/item/conf']);
  console.log('A: central failure -> refresh skipped');
});
test('a route failure after central success defers to status without reporting a save failure',async t=>{
  const o=await mock(t,on);o.failRefresh();
  await dial(o,'willAppear');await dial(o,'dialRotate',{ticks:-1});await dial(o,'dialDown');
  assert.deepEqual(paths(o),['/simple/conf','/do/db/simple_conf','/do/rt/refresh']);
  assert.equal(lastDial(o).apply.value,'적용 중');assert.equal(o.u.simpleConf.confSidfrom,2);
  await o.p.handle(message('willAppear','server'));
  assert.equal(lastDial(o).apply,undefined);
});

test('B: local deadline expires but equally slow central response succeeds',async t=>{
  const slow=http.createServer((req,res)=>{const timer=setTimeout(()=>{
    res.setHeader('content-type','application/json');res.end('{"status":200}');
  },2200);res.on('close',()=>clearTimeout(timer));});
  const port=await listen(slow);cleanUp(t,slow);
  const endpoint='http://127.0.0.1:'+port, api=makeApi({base:endpoint,centralOverride:endpoint});
  const [a,b]=await Promise.allSettled([api.status(),api.central(state(),'/graphql',{})]);
  assert.equal(a.status,'rejected');assert.equal(a.reason.code,'OFFLINE');
  assert.equal(b.status,'fulfilled');assert.equal(b.value.status,200);
});
test('B: passes exact budgets and separates local and central connection faults',async()=>{
  let c;
  for(const fault of ['REFUSED','TIMEOUT']){
    const seen=[];
    const api=makeApi({httpCall:async(url,method,body,auth,timeout)=>{seen.push([url.protocol,timeout]);throw Object.assign(new Error('mock'),{code:fault});}});
    await assert.rejects(api.status(),{code:'OFFLINE'});
    await assert.rejects(api.central(state(),'/graphql',{}),{code:'NETWORK'});
    assert.deepEqual(seen,[['http:',2000],['https:',6000]]);
    c=seen;
  }
  console.log('B: local='+c[0][1]+'ms, central='+c[1][1]+'ms; refused/timeout mapped by service');
});
test('C: country-like Korean city uses provider on keypad and dial; Seoul still uses city',async t=>{
  const o=await mock(t);
  o.u.staticNodes[0].location='KR Asia (S. Korea - KT06 IDC)';
  await o.p.handle(message('willAppear','server'));assert.equal(keyServer(o),'KT06 IDC');assert.equal(keyPing(o),'PING 38ms');
  await o.p.handle(message('willAppear','relay'));assert.equal(lastDial(o).server.value,'KT06 IDC');
  o.u.staticNodes[0].location='KR Asia (Seoul - KT)';
  await o.p.handle(message('keyDown','server'));assert.equal(keyServer(o),'Seoul KT');assert.equal(keyPing(o),'PING 38ms');
  console.log('C: KR Asia (S. Korea - KT06 IDC) -> KT06 IDC (key and dial), Seoul KT unchanged');
});


const dial=(o,event,p={})=>o.p.handle(message(event,'relay',p));
const paths=o=>writers(o).map(x=>x.path);
const dialKeys=['apply','country','ping','server','vpn'];
const on={core_running:true,core_ready:true,client_ready:true};
const waitFor=async(check,ms=1200)=>{
  const until=Date.now()+ms;
  while(!check()&&Date.now()<until)await pause(8);
  assert.ok(check(),'condition before deadline');
};
test('104-01: single manifest pixmap gives all five visible elements and no layout commands',async t=>{
  const o=await mock(t);
  await dial(o,'willAppear',{settings:{size:'xlarge'}});
  await dial(o,'dialRotate',{ticks:1});
  await dial(o,'sendToPlugin',{type:'settings',settings:{country:'JP'}});
  assert.deepEqual(Object.keys(lastDial(o)).sort(),dialKeys);
  assert.equal(lastDial(o).country,'일본');
  assert.deepEqual(lastDial(o).vpn,{value:'미연결',background:'#2A2F3A',color:'#B9C2D0',font:{size:13}});
  assert.equal(o.event.filter(x=>x.event==='setFeedbackLayout').length,0);
});
test('103-02: legacy size from saved settings and PI is ignored; never persisted again',async t=>{
  const o=await mock(t);await dial(o,'willAppear',{settings:{size:'large'}});
  await dial(o,'didReceiveSettings',{settings:{size:'large',country:'ALL',sort:'ping'}});
  await dial(o,'sendToPlugin',{type:'settings',settings:{size:'xlarge',sort:'provider',preferred:'KT'}});
  const saved=o.event.filter(x=>x.event==='setSettings').at(-1).payload;
  assert.deepEqual(saved,{sort:'provider',preferred:'KT',country:'ALL'});
  assert.deepEqual(o.event.filter(x=>x.event==='sendToPropertyInspector').at(-1).payload.settings,saved);
  assert.equal(o.event.filter(x=>x.event==='setFeedbackLayout').length,0);
});
test('102-03: same relay / OFF → START only → progress → ON',async t=>{
  const o=await mock(t);await dial(o,'willAppear');await dial(o,'dialDown');
  assert.deepEqual(paths(o),['/do/mudfish/start']);
  assert.ok(o.event.some(x=>fromFeedback(x.payload)?.apply?.value==='연결 50%'&&fromFeedback(x.payload).vpn.value==='연결중'));
  assert.equal(lastDial(o).vpn.value,'연결됨');assert.equal(lastDial(o).apply,undefined);
});
test('102-04: same relay / ON → STOP only → OFF, keypad not touched directly',async t=>{
  const o=await mock(t,on);await o.p.handle(message('willAppear'));await dial(o,'willAppear');
  const from=o.event.length;await dial(o,'dialDown');
  assert.deepEqual(paths(o),['/do/mudfish/stop']);
  assert.ok(o.event.slice(from).every(x=>x.context==='unit-relay'));
  assert.ok(o.event.some(x=>fromFeedback(x.payload)?.apply?.value==='해제 중'));
  assert.equal(lastDial(o).vpn.value,'미연결');assert.equal(lastDial(o).apply,undefined);
});
test('102-05: other relay / OFF → save, history, START → applied sid',async t=>{
  const o=await mock(t);await dial(o,'willAppear');await dial(o,'dialRotate',{ticks:-1});await dial(o,'dialDown');
  assert.deepEqual(paths(o),['/simple/conf','/do/db/simple_conf','/do/mudfish/start']);
  assert.equal(o.u.simpleConf.confSidfrom,2);
  assert.equal(lastDial(o).vpn.value,'연결됨');assert.equal(lastDial(o).apply,undefined);
  assert.ok(o.event.some(x=>fromFeedback(x.payload)?.apply?.value==='적용 중'));
  await dial(o,'dialDown');
  assert.equal(lastDial(o).vpn.value,'미연결');assert.equal(paths(o).at(-1),'/do/mudfish/stop');
  assert.equal(paths(o).filter(x=>x==='/simple/conf').length,1);
});
test('102-06: other relay / ON → save, history, refresh (no START)',async t=>{
  const o=await mock(t,on);await dial(o,'willAppear');await dial(o,'dialRotate',{ticks:-1});await dial(o,'dialDown');
  assert.deepEqual(paths(o),['/simple/conf','/do/db/simple_conf','/do/rt/refresh']);
  assert.equal(lastDial(o).vpn.value,'연결됨');assert.equal(lastDial(o).apply,undefined);
});
test('102-07: 2-hop blocks writes; error goes only in apply',async t=>{
  const o=await mock(t);o.u.simpleConf.adnmode=1;await dial(o,'willAppear');await dial(o,'dialDown');
  assert.deepEqual(paths(o),[]);assert.equal(lastDial(o).apply.value,'2홉 미지원');assert.equal(lastDial(o).server.value,'Seoul · KT');
  assert.equal(lastDial(o).apply.background,'#B91C1C');
});
test('102-08: Full VPN local guard blocks everything after status; central guard read-only',async t=>{
  for(const local of [true,false]){
    const o=await mock(t,{fullvpn_enabled:local});if(!local)o.u.progConf.mudfishFullvpnSid=3;
    await dial(o,'willAppear');o.calls.length=0;await dial(o,'dialDown');
    assert.deepEqual(o.calls.map(x=>x.path),local?['/do/mudrun/status']:['/do/mudrun/status','/graphql']);
    assert.equal(lastDial(o).apply.value,'Full VPN');assert.equal(lastDial(o).server.value,'Seoul · KT');
  }
});
test('102-09: signed out → only status requests, VPN login',async t=>{
  const o=await mock(t,{isSignedIn:false});await dial(o,'willAppear');await dial(o,'dialDown');
  assert.ok(o.calls.length===2&&o.calls.every(x=>x.path==='/do/mudrun/status'));
  assert.deepEqual(lastDial(o).vpn,{value:'로그인',background:'#1E3A5F',color:'#CFE3FF',font:{size:13}});
  assert.equal(lastDial(o).apply.value,'로그인 필요');
});
test('102-10: unresponsive loopback launcher → offline, status only',async t=>{
  const got=[];
  const hung=http.createServer((req)=>got.push(req.url));
  const port=await listen(hung);assert.notEqual(port,8282);cleanUp(t,hung);
  const event=[], p=createPlugin({send:x=>event.push(x),api:makeApi({base:'http://127.0.0.1:'+port}),timers:false});
  t.after(p.close);await dial({p},'willAppear');
  assert.deepEqual(lastDial({event}).vpn,{value:'미실행',background:'#B91C1C',color:'#FEE2E2',font:{size:13}});
  assert.equal(lastDial({event}).apply.value,'런처 미실행');
  assert.deepEqual(got,['/do/mudrun/status']);
});
test('102-11: start JSON/HTTP 409 → temporary failure, saved sid survives re-read',async t=>{
  for(const httpCode of [false,true]){
    const o=await mock(t,{}, {noticeMs:60});o.failStart(httpCode);
    await dial(o,'willAppear');await dial(o,'dialRotate',{ticks:-1});await dial(o,'dialDown');
    assert.equal(lastDial(o).apply.value,'저장 실패');assert.equal(lastDial(o).server.value,'Busan · AWS');
    assert.equal(o.u.simpleConf.confSidfrom,2);assert.equal(lastDial(o).vpn.value,'미연결');
    assert.deepEqual(paths(o),['/simple/conf','/do/db/simple_conf','/do/mudfish/start']);
    const n=o.calls.filter(x=>x.path==='/graphql').length;
    await waitFor(()=>o.calls.filter(x=>x.path==='/graphql').length>n&&lastDial(o).apply===undefined);
    assert.equal(lastDial(o).server.value,'Busan · AWS');assert.equal(o.u.simpleConf.confSidfrom,2);
  }
});
test('104-12: one 200×100 pixmap, SVG Data URI and no external launch code',async t=>{
  const root=path.join(__dirname,'../com.hanamehalio.mudfishvpn.sdPlugin');
  const dir=path.join(root,'layouts');
  assert.deepEqual(fs.readdirSync(dir),['dial.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'dial.json'),'utf8')).items,[{key:'canvas',type:'pixmap',rect:[0,0,200,100]}]);
  const src=fs.readFileSync(path.join(root,'bin/plugin.js'),'utf8');
  assert.doesNotMatch(src,/child_process|\b(?:spawn|exec|execFile)\b|open -a|shell\.openExternal|setFeedbackLayout/);
  const o=await mock(t);await dial(o,'willAppear');
  const payload=o.event.filter(e=>e.event==='setFeedback').at(-1).payload;
  assert.deepEqual(Object.keys(payload),['canvas']);assert.match(payload.canvas,/^data:image\/svg\+xml;base64,/);
  const svg=svgOf(payload);
  assert.equal(svg,renderDial({vpn:'미연결',apply:'적용됨',server:dialServerName(nodeLocation('KR Asia (Seoul - KT)')),rtt:37.8,country:'한국'}));
  assert.match(svg,/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="200" height="100" viewBox="0 0 200 100">/);
  assert.doesNotMatch(svg,/<(?:image|foreignObject)\b|\bhref=|@font-face|dominant-baseline/i);
});
test('102-13: rotation only changes selection badge and performs zero HTTP',async t=>{
  const o=await mock(t);await dial(o,'willAppear');o.calls.length=0;
  assert.equal(lastDial(o).apply,undefined);await dial(o,'dialRotate',{ticks:1});
  assert.equal(lastDial(o).apply.value,'선택');assert.equal(lastDial(o).apply.background,'#2A2F3A');
  await dial(o,'dialRotate',{ticks:-1});assert.equal(lastDial(o).apply,undefined);
  assert.deepEqual(o.calls,[]);
});
test('102-14: credit action KRW, manual refresh and fresh authorization read',async t=>{
  const o=await mock(t);
  const query='query { user { payCredits payCurrency dataPlan } }';
  Object.assign(o.u,{payCredits:3420,payCurrency:'KRW',dataPlan:0});
  await o.p.handle(message('willAppear','credit'));assert.equal(lastCredit(o),'3,420원');assert.equal(lastTitle(o),'');
  o.set({jwt:'second-synthetic-fixture'});o.u.payCredits=-1204;
  await o.p.handle(message('keyDown','credit'));assert.equal(lastCredit(o),'-1,204원');
  assert.deepEqual(o.calls.map(c=>c.path),['/do/mudrun/status','/graphql','/do/mudrun/status','/graphql']);
  assert.deepEqual(o.calls.filter(c=>c.path==='/graphql').map(c=>[c.data.query,c.auth]),[[query,'synthetic-fixture-only'],[query,'second-synthetic-fixture']]);
  assert.equal(writers(o).length,0);
});
test('102-15: currency formats, missing/non-numeric credit, sign-in and launcher unreachable',async t=>{
  const o=await mock(t);await o.p.handle(message('willAppear','credit'));
  for(const [payCredits,payCurrency,expected] of [[12.3,'USD','$12.30'],[-12.34,'AUD','-$12.34'],[1200,'JPY','¥1,200'],[-1200,'CNY','-¥1,200'],[1234,'EUR','1,234 EUR'],[null,'KRW','—'],['1234','KRW','—'],[1234,null,'—']]){
    Object.assign(o.u,{payCredits,payCurrency});
    await o.p.handle(message('keyDown','credit'));assert.equal(lastCredit(o),expected);assert.equal(lastTitle(o),'');
  }
  o.set({isSignedIn:false});const before=o.calls.length;
  await o.p.handle(message('keyDown','credit'));
  assert.equal(lastCredit(o),'—');assert.equal(lastTitle(o),'');assert.deepEqual(o.calls.slice(before).map(c=>c.path),['/do/mudrun/status']);
  const offline=http.createServer();const port=await listen(offline);assert.notEqual(port,8282);
  await new Promise(r=>offline.close(r));
  const event=[], p=createPlugin({send:x=>event.push(x),api:makeApi({base:'http://127.0.0.1:'+port}),timers:false});t.after(p.close);
  await p.handle(message('willAppear','credit'));assert.equal(lastCredit({event}),'—');assert.equal(lastTitle({event}),'');
});
test('104-16: toggle never sets an image, and wait shows a percentage only',async t=>{
  const o=await mock(t,{}, {progress:{count:45,total:100}});
  await o.p.handle(message('willAppear'));assert.equal(lastTitle(o),'');
  await o.p.handle(message('keyDown'));assert.equal(lastTitle(o),'');
  assert.ok(o.event.some(x=>x.payload?.title==='45%'));
  await o.p.handle(message('keyDown'));assert.equal(lastTitle(o),'');
  assert.ok(o.event.every(x=>x.event!=='setImage'));
  assert.deepEqual(paths(o),['/do/mudfish/start','/do/mudfish/stop']);
});
test('102-17: five distinct actions and every declared image, including login and coin, is packaged at both scales',()=>{
  const root=path.join(__dirname,'../com.hanamehalio.mudfishvpn.sdPlugin');
  const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
  assert.equal(m.Version,'1.2.2.0');
  assert.deepEqual(m.OS,[{Platform:'mac',MinimumVersion:'12'},{Platform:'windows',MinimumVersion:'10'}]);
  assert.deepEqual(m.Actions.map(a=>a.UUID).sort(),['credit','relay','server','toggle','traffic'].map(x=>prefix+x));
  assert.equal(m.Actions[0].States[0].FontSize,10);assert.equal(m.Actions[0].States[0].TitleAlignment,'bottom');
  assert.deepEqual(m.Actions[0].States,['off','on'].map(s=>({Image:'imgs/'+s,ShowTitle:true,FontSize:10,TitleAlignment:'bottom'})));
  assert.equal(m.Actions[3].Icon,'imgs/credit-icon');assert.equal(m.Actions[3].States[0].Image,'imgs/credit-key');
  for(const [base,expected] of [[m.Icon,72],[m.CategoryIcon,28],...m.Actions.flatMap(a=>[[a.Icon,a.UUID.endsWith('.traffic')?144:20],...a.States.map(s=>[s.Image,a.UUID.endsWith('.traffic')?144:72])]),...['on','off','wait','warn','login'].map(x=>['imgs/'+x,72])]){
    for(const [suffix,sc] of [['',1],['@2x',2]]){
      const b=fs.readFileSync(path.join(root,base+suffix+'.png'));
      assert.equal(b.readUInt32BE(16),expected*sc);assert.equal(b.readUInt32BE(20),expected*sc);
    }
  }
});
test('104-18: verified location examples preserve provider names and station numbers',async t=>{
  const o=await mock(t);
  o.u.staticNodes=[
    {sid:1,location:'JP Asia (Tokyo - RansomIT 5)'},
    {sid:2,location:'JP Asia (Tokyo - G-Core Labs 3)'},
    {sid:3,location:'JP Asia (Tokyo - Linode3 IDC)'},
    {sid:4,location:'KR Asia (S. Korea - KT06 IDC)'},
    {sid:5,location:'FR Europe (Paris)'},
    {sid:6,location:'GB Europe'},
    {sid:7,location:'US'},
    {sid:8,location:'JP Asia (Tokyo - AAAAAAAAAAAAAAAAAAAA 12345)'}
  ];
  const expect=[
    ['JP Asia (Tokyo - RansomIT 5)','Tokyo · RansomIT 5',19,9.27],
    ['JP Asia (Tokyo - G-Core Labs 3)','G-Core Labs 3',24,7.26],
    ['JP Asia (Tokyo - Linode3 IDC)','Tokyo · Linode3 IDC',18,9.89],
    ['KR Asia (S. Korea - KT06 IDC)','KT06 IDC',26,4.64]
  ];
  await o.p.handle(message('willAppear','server'));
  for(const [sid,expected] of [[1,'RansomIT 5'],[2,'G-Core Labs 3'],[4,'KT06 IDC']]){
    o.u.simpleConf.confSidfrom=sid;
    await o.p.handle(message('keyDown','server'));
    const actual=keyServer(o);
    assert.equal(actual,expected,o.u.staticNodes.find(n=>n.sid===sid).location);
    console.log('keypad '+sid+': '+actual);
  }
  o.u.simpleConf.confSidfrom=1;
  await dial(o,'willAppear',{settings:{country:'ALL'}});
  const found=new Map();
  for(let n=0;n<8;n++){
    const {server}=lastDial(o);found.set(server.value,server.font.size);
    await dial(o,'dialRotate',{ticks:1});
  }
  for(const [raw,value,size,units] of expect){
    assert.equal(found.get(value),size,raw+' → '+value);
    assert.ok(size*units<=180);
    console.log(`crop | ${raw} | ${value} | ${size} | ${(size*units).toFixed(2)} / 180`);
  }
  assert.ok(found.has('Paris')&&found.has('Europe')&&found.has('US'));
  const shortened=[...found.keys()].find(s=>/^A+…$/.test(s));
  assert.equal(shortened,'AAAAAAAAAAAAAAA…');
  assert.equal(found.get(shortened),18);
});
test('104-19: pill labels, colors, geometry and SVG escaping',()=>{
  const variants=[
    ['연결됨','#1B5E43','#D6F8E7','#52D89B'],['미연결','#2A2F3A','#B9C2D0','#7A869A'],
    ['연결중','#4A3410','#FFE3AE','#F5B54A'],['미실행','#B91C1C','#FEE2E2','#F87171'],['로그인','#1E3A5F','#CFE3FF','#60A5FA']
  ];
  const flags=[
    ['적용됨','#17406B','#BFDDFF'],['선택','#2A2F3A','#C3CBD8'],
    ...['연결 0%','연결 45%','연결 99%','적용 중','해제 중','처리 중'].map(x=>[x,'#4A3410','#FFE3AE']),
    ...['런처 미실행','로그인 필요','서버 목록','아이템 없음','2홉 미지원','Full VPN','저장 실패','연결 실패'].map(x=>[x,'#B91C1C','#FEE2E2'])
  ];
  const server={value:`A&B <C> "D" 'E'`,size:18};
  for(const [vpn,bg,fg,dot] of variants)for(const [apply,abg,afg] of flags){
    const svg=renderDial({vpn,apply,server,rtt:150,country:'한국'});
    const f=fromFeedback(dialPayload(svg));
    assert.equal(svgOf(dialPayload(svg)),svg);
    assert.deepEqual(f.vpn,{value:vpn,background:bg,color:fg,font:{size:13}});
    if(apply==='적용됨'){assert.equal(f.apply,undefined);assert.doesNotMatch(svg,/id="apply"/);}
    else assert.deepEqual(f.apply,{value:apply,background:abg,color:afg,font:{size:13}});
    assert.ok(svg.includes(`r="3.5" fill="${dot}"`));
    assert.ok(svg.includes('A&amp;B &lt;C&gt; &quot;D&quot; &#39;E&#39;'));
    assert.equal(f.server.value,server.value);
    if(apply!=='적용됨'){
      const [,left,rx,rw]=svg.match(/id="vpn"><rect x="8" y="8" width="([\d.]+)"[^>]*>[\s\S]*?id="apply"><rect x="([\d.]+)" y="8" width="([\d.]+)"/);
      assert.ok(left>=48&&left<=92&&rw>=48&&rw<=92&&8+Number(left)+8<=Number(rx));
      assert.ok(Math.abs(Number(rx)+Number(rw)-192)<1e-9);
    }
    assert.equal(f.ping.color,'#F5C06A');assert.doesNotMatch(svg,/<g id="ping">[^<]*(?:<text[^>]*>[^<]*<\/text>)?<circle/);
  }
  for(const [rtt,color] of [[149,'#7FE3A3'],[299,'#F5C06A'],[300,'#F08A8A'],[undefined,'#8A94A6']]){
    const svg=renderDial({vpn:'연결됨',apply:'적용됨',server,rtt,country:'일본'});
    const state=fromFeedback(dialPayload(svg));
    assert.equal(state.ping.color,color);assert.equal(state.ping.font.size,15.5);
    assert.doesNotMatch(svg,/<circle[^>]*cx="106"/);
  }
});
test('104-20: launcher timeout persists beyond 4s, no writes, then recovers on successful poll',async t=>{
  const o=await mock(t,{}, {silentInitially:true,timers:true});
  await dial(o,'willAppear');
  assert.equal(lastDial(o).vpn.value,'미실행');assert.equal(lastDial(o).apply.value,'런처 미실행');
  const captured=o.event.filter(x=>x.event==='setFeedback').length;
  await dial(o,'dialDown');
  await pause(4100);
  assert.equal(lastDial(o).apply.value,'런처 미실행');
  assert.equal(o.event.filter(x=>x.event==='setFeedback').length,captured);
  assert.ok(o.calls.length>=2&&o.calls.every(x=>x.path==='/do/mudrun/status'&&x.method==='GET'));
  o.silence(false);
  await waitFor(()=>lastDial(o).apply===undefined,6000);
  assert.equal(lastDial(o).vpn.value,'미연결');assert.deepEqual(paths(o),[]);
});
test('104-21: unchanged content is suppressed per dial context and appearance',async t=>{
  const o=await mock(t);
  await dial(o,'willAppear');
  await dial(o,'dialRotate',{ticks:0});
  await dial(o,'didReceiveSettings',{settings:{size:'large'}});
  assert.equal(o.event.filter(e=>e.event==='setFeedback').length,1);
  const start=o.calls.length;
  await dial(o,'dialRotate',{ticks:1});
  await dial(o,'dialRotate',{ticks:0});
  assert.equal(o.event.filter(e=>e.event==='setFeedback').length,2);
  assert.equal(o.calls.length,start);
  await dial(o,'willDisappear');await dial(o,'willAppear');
  assert.equal(o.event.filter(e=>e.event==='setFeedback').length,3);
});

test('104-22: credit SVG amounts fit below coin, and title is blank',async t=>{
  const o=await mock(t);
  await o.p.handle(message('willAppear','credit'));
  for(const [payCredits,payCurrency,formatted,size,width] of [
    [3420,'KRW','3,420원',30,113.4],[-1204,'KRW','-1,204원',25,119.5],
    [1234567,'KRW','1,234,567원',20,118.8],[12345.67,'USD','$12,345.67',20,118.8]
  ]){
    Object.assign(o.u,{payCredits,payCurrency});await o.p.handle(message('keyDown','credit'));
    const svg=lastKeySvg(o,'credit'),[amount]=readText(svg,'amount');
    assert.deepEqual(amount,{value:formatted,fill:'#F5F8FC',size,y:116});
    assert.match(svg,/<circle cx="72" cy="44" r="17"/);
    assert.ok(44+17<amount.y-amount.size);assert.ok(width<=124);
    assert.equal(lastTitle(o),'');
  }
  assert.match(renderCreditKey(`A&<>"'`),/A&amp;&lt;&gt;&quot;&#39;/);
});
test('104-23: server SVG wraps, fits, shows offline pill, and clears native titles',async t=>{
  const o=await mock(t);
  o.u.staticNodes[0].location='KR Asia (S. Korea - KT06 IDC)';
  await o.p.handle(message('willAppear','server'));
  const svg=lastKeySvg(o,'server');assert.equal(lastTitle(o),'');
  assert.deepEqual(readText(svg,'server').map(x=>[x.value,x.size,x.y]),[['KT06',28,56],['IDC',28,96]]);
  assert.deepEqual(readText(svg,'country')[0],{value:'한국',fill:'#90CCE3',size:22,y:26});
  const split=renderServerKey({name:'Tokyo · RansomIT 5',country:'일본',rtt:112});
  assert.deepEqual(readText(split,'server').map(x=>[x.value,x.size]),[['Tokyo',28],['RansomIT 5',22]]);
  assert.ok(5.42*22<=120&&5.42*23>120);
  const a=http.createServer();const port=await listen(a);await new Promise(r=>a.close(r));
  const event=[], p=createPlugin({send:x=>event.push(x),api:makeApi({base:'http://127.0.0.1:'+port}),timers:false});t.after(p.close);
  await p.handle(message('willAppear','server'));
  assert.equal(lastTitle({event}),'');
  const off=lastKeySvg({event},'server');
  assert.equal(readText(off,'offline')[0].value,'런처 미실행');
  assert.equal(readText(off,'ping').length,0);
  assert.match(off,/<g id="offline"><rect x="12" y="104" width="[\d.]+" height="24" rx="12" fill="#B91C1C"/);
  assert.equal(readText(off,'offline')[0].size,14);
  assert.deepEqual(readText(off,'server').map(x=>[x.value,x.y]),[['서버 없음',77]]);
  for(const [rtt,fill] of [[149,'#7FE3A3'],[150,'#F5C06A'],[300,'#F08A8A'],[undefined,'#8A94A6']]){
    const svg=renderServerKey({name:'Seoul KT',country:'한국',rtt});
    const [item]=readText(svg,'ping');
    assert.equal(item.y,126);assert.equal(item.fill,fill);
    assert.doesNotMatch(svg,/<circle/);
  }
});
test('104-24: all three card renderers share the final slate gradient and border',()=>{
  const cards=[
    renderDial({vpn:'연결됨',apply:'적용됨',server:{value:'Seoul KT',size:26},rtt:38,country:'한국'}),
    renderServerKey({name:'Seoul KT',country:'한국',rtt:38}),renderCreditKey('3,420원')
  ];
  for(const svg of cards){
    assert.match(svg,/<linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1E2534"\/><stop offset="1" stop-color="#171C28"\/><\/linearGradient>/);
    assert.match(svg,/fill="url\(#card\)" stroke="#334155" stroke-width="1"/);
    assert.doesNotMatch(svg,/<(?:image|foreignObject)\b|\bhref=|@font-face|dominant-baseline/i);
    assert.equal(readImage(imagePrefix+Buffer.from(svg).toString('base64')),svg);
  }
});

test('100-25: two server rows have at least 1.3× spacing and notices stay on one row',()=>{
  for(const name of ['KT06 IDC','Tokyo · RansomIT 5','G-Core Labs 3','서울특별시 중계']){
    const rows=readText(renderServerKey({name,country:'한국',rtt:38}),'server');
    assert.equal(rows.length,2);
    assert.ok(rows.every(row=>row.size<=28&&row.size>=20));
    assert.deepEqual(rows.map(row=>row.y),[56,96]);
    assert.ok((rows[1].y-rows[0].y)/Math.max(...rows.map(x=>x.size))>=1.3);
    assert.ok(rows[1].y+0.28*rows[1].size<=104);
  }
  for(const name of ['서버 없음','자동 선택','서버 주소 확인']){
    const rows=readText(renderServerKey({name,country:'전체',rtt:undefined,wrap:false}),'server');
    assert.equal(rows.length,1);
    assert.equal(rows[0].y,77);assert.ok(rows[0].size>=20);
  }
});

test('100-26: fixed SVG dial baselines move the server up and ping/country down',()=>{
  for(const size of [18,19,26]){
    const svg=renderDial({vpn:'연결됨',apply:'적용됨',server:{value:'Tokyo · AWS',size},rtt:45,country:'일본'});
    const [server]=readText(svg,'server'),[ping]=readText(svg,'ping'),[country]=readText(svg,'country');
    assert.equal(server.y,52+size*.35);assert.equal(server.size,size);
    assert.deepEqual([ping.y,ping.size,country],[87,15.5,undefined]);
    assert.ok(ping.y-ping.size>server.y);
    assert.ok(server.y-server.size>8+24);
  }
});

const lastPi=o=>o.event.filter(e=>e.event==='sendToPropertyInspector').at(-1).payload;
test('110-01: catalog is deduplicated, Korean-sorted, preserves exact head and name fallback',()=>{
  const rows=['US North','KR Asia','AE Middle East','JP Asia','DE Europe','DE Europe again','GB Europe','XX Unlisted','lowercase','INVALID',null].map(location=>({location}));
  const {countries,found}=countryCatalog(rows);
  assert.equal(found,7);
  assert.deepEqual(countries.map(c=>c.code),['ALL','KR','JP','DE','US','AE','GB','XX']);
  assert.deepEqual(countries.slice(0,3),[{code:'ALL',name:'전체'},{code:'KR',name:'한국'},{code:'JP',name:'일본'}]);
  assert.deepEqual(countryCatalog([]).countries,countries.slice(0,3));
  assert.equal(countryName('XX'),'XX');
});
test('110-02: arbitrary country preserved, country-only changes merge and empty lists never write',async t=>{
  assert.equal(settings({country:'DE'}).country,'DE');assert.equal(settings({country:'ALL'}).country,'ALL');
  for(const invalid of ['kr','DEU',' DE','DE\n',null,19,['DE']])assert.equal(settings({country:invalid}).country,'KR');
  assert.equal(badgeCountry('CF'),'CF');
  const o=await mock(t);
  o.u.staticNodes.push({sid:31,location:'DE Europe (Berlin - AWS)'},{sid:32,location:'CF Africa (Bangui - AWS)'});
  o.u.simpleConf.confSidfrom=31;
  await dial(o,'willAppear',{settings:{country:'DE',sort:'ping',preferred:'AWS'}});
  assert.equal(lastDial(o).country,'독일');
  assert.equal(lastDial(o).server.value,'Berlin · AWS');
  await o.p.handle(message('willAppear','server'));
  assert.equal(readText(lastKeySvg(o,'server'),'country')[0].value,'독일');
  await dial(o,'sendToPlugin',{type:'settings',settings:{country:'CF'}});
  assert.equal(lastDial(o).country,'CF');
  assert.deepEqual(lastPi(o).settings,{country:'CF',sort:'ping',preferred:'AWS'});
  await dial(o,'sendToPlugin',{type:'settings',settings:{country:'NZ'}});
  assert.equal(lastDial(o).country,'뉴질랜드');assert.equal(lastDial(o).server.value,'서버 없음');
  const calls=o.calls.length;
  await dial(o,'dialRotate',{ticks:1});assert.equal(o.calls.length,calls);
  await dial(o,'touchTap');assert.deepEqual(paths(o),[]);assert.equal(lastDial(o).server.value,'서버 없음');
});
test('110-03: PI includes public countries; 6h cache, reduced retries and account/default fallbacks',async t=>{
  let now=0;
  const o=await mock(t,{}, {now:()=>now,publicFixture:{staticnodes:[{location:'AU Australia'},{location:'US North'}]}});
  o.u.staticNodes.push({sid:7,location:'DE Europe (Berlin - AWS)'});
  await dial(o,'willAppear');
  await Promise.all([dial(o,'propertyInspectorDidAppear'),dial(o,'sendToPlugin',{type:'ready'})]);
  assert.equal(o.publicCount(),1);
  assert.deepEqual(lastPi(o).countries.map(c=>c.code),['ALL','KR','JP','US','AU']);
  const request=o.calls.find(x=>x.path==='/api/staticnodes');
  assert.equal(request.method,'GET');assert.equal(request.auth,undefined);assert.equal(request.data,undefined);
  now=6*60*60*1000-1;
  await dial(o,'propertyInspectorDidAppear');assert.equal(o.publicCount(),1);
  now++;o.publicFail();
  await dial(o,'propertyInspectorDidAppear');assert.equal(o.publicCount(),2);
  assert.ok(lastPi(o).countries.some(c=>c.code==='DE'));
  assert.ok(!lastPi(o).countries.some(c=>c.code==='AU'));
  await dial(o,'propertyInspectorDidAppear');assert.equal(o.publicCount(),2);
  const none=await mock(t,{isSignedIn:false});none.publicFail();
  await dial(none,'willAppear');await dial(none,'propertyInspectorDidAppear');
  assert.deepEqual(lastPi(none).countries.map(c=>c.code),['ALL','KR','JP']);
});
test('110-04: tap and dial press share the four paths; hold never acts',async t=>{
  for(const running of [false,true])for(const different of [false,true]){
    const results=[];
    for(const event of ['touchTap','dialDown']){
      const o=await mock(t,running?on:{});
      await dial(o,'willAppear');
      if(different)await dial(o,'dialRotate',{ticks:-1});
      const before=o.calls.length;await dial(o,'touchTap',{hold:true});assert.equal(o.calls.length,before);
      await dial(o,event);
      assert.equal(lastDial(o).country,lastDial(o).vpn.value==='연결됨'?undefined:'한국');
      results.push([paths(o),lastDial(o).vpn.value,lastDial(o).apply?.value]);
    }
    const expected=different?['/simple/conf','/do/db/simple_conf',running?'/do/rt/refresh':'/do/mudfish/start']:[running?'/do/mudfish/stop':'/do/mudfish/start'];
    assert.deepEqual(results[0],results[1]);assert.deepEqual(results[0][0],expected);
  }
});
test('110-05: VPN dial manifest name, tooltip and runtime trigger descriptions agree',async t=>{
  const m=JSON.parse(fs.readFileSync(path.join(__dirname,'../com.hanamehalio.mudfishvpn.sdPlugin/manifest.json'),'utf8'));
  assert.equal(m.Version,'1.2.2.0');
  const value={rotate:'서버 선택',push:'서버 적용 / 연결·해제',touch:'서버 적용 / 연결·해제'};
  const action=m.Actions.find(a=>a.UUID===prefix+'relay');
  assert.equal(action.Name,'VPN 다이얼');assert.equal(action.Tooltip,'VPN 다이얼');
  const strings=action.Encoder.TriggerDescription;
  assert.deepEqual(strings,{Rotate:value.rotate,Push:value.push,Touch:value.touch});
  const o=await mock(t);await dial(o,'willAppear');
  assert.deepEqual(o.event.find(e=>e.event==='setTriggerDescription').payload,value);
});

test('111-01: show_confprogress controls passive Relay and Toggle ON signal',async t=>{
  const o=await mock(t,{...on,show_confprogress:true},{progress:{count:3,total:4}});
  await dial(o,'willAppear');
  assert.equal(lastDial(o).vpn.value,'연결중');assert.equal(lastDial(o).apply.value,'연결 75%');
  await o.p.handle(message('willAppear','toggle'));assert.equal(lastTitle(o),'75%');
  o.set({show_confprogress:false});
  await o.p.handle(message('willAppear','server'));
  assert.equal(lastDial(o).vpn.value,'연결됨');
  await o.p.handle(message('willAppear','toggle'));assert.equal(lastTitle(o),'');
  o.set({show_confprogress:undefined});
  await o.p.handle(message('keyDown','server'));assert.equal(lastDial(o).vpn.value,'연결됨');
});
test('111-02: start needs ready, configuration finished and successful progress independently',async t=>{
  for(const completion of [{count:9,total:9},{total:0}]){
    const o=await mock(t,{}, {readyAfter:1,progressPlan:[{count:2,total:4},null,completion]});
    await dial(o,'willAppear');await dial(o,'dialDown');
    const frames=o.event.map(x=>fromFeedback(x.payload)).filter(Boolean);
    assert.ok(frames.some(f=>f.vpn.value==='연결중'&&f.apply.value==='연결 50%'));
    assert.equal(frames.at(-1).vpn.value,'연결됨');
    assert.equal(o.calls.filter(x=>x.path==='/do/getconfprogress').length,3);
  }
  const o=await mock(t,{show_confprogress:true},{readyAfter:1,progressPlan:[{total:0}],waitMs:110});
  await dial(o,'willAppear');await dial(o,'dialDown');
  assert.ok(o.event.some(x=>fromFeedback(x.payload)?.apply.value==='연결 100%'));
  assert.ok(o.event.every(x=>fromFeedback(x.payload)?.vpn.value!=='연결됨'));
  assert.equal(lastDial(o).apply.value,'연결 실패');
});
test('111-03: start deadline without valid progress produces connection failure, not ON',async t=>{
  const o=await mock(t,{}, {readyAfter:1,progressPlan:[null],waitMs:105});
  await dial(o,'willAppear');await dial(o,'dialRotate',{ticks:-1});await dial(o,'dialDown');
  assert.equal(o.u.simpleConf.confSidfrom,2);
  assert.equal(lastDial(o).apply.value,'연결 실패');
  assert.ok(o.event.every(x=>fromFeedback(x.payload)?.vpn.value!=='연결됨'));
  await o.p.handle(message('willAppear','server'));
  assert.equal(lastDial(o).vpn.value,'연결중');assert.equal(lastDial(o).apply.value,'연결 실패');
});
test('111-04: OFF external change follows unless a recent different preview is being browsed',async t=>{
  let clock=0;
  const a=await mock(t,{}, {now:()=>clock});
  await dial(a,'willAppear');await oServer(a,'willAppear');
  a.u.simpleConf.confSidfrom=2;
  await oServer(a,'keyDown');
  assert.equal(lastDial(a).server.value,'Busan · AWS');assert.equal(lastDial(a).apply,undefined);
  assert.equal(keyServer(a),'Busan AWS');
  const b=await mock(t,{}, {now:()=>clock});await dial(b,'willAppear');await oServer(b,'willAppear');
  await dial(b,'dialRotate',{ticks:1});
  assert.equal(lastDial(b).server.value,'Unknown');
  clock=1000;b.u.simpleConf.confSidfrom=2;
  await oServer(b,'keyDown');assert.equal(lastDial(b).server.value,'Unknown');assert.equal(lastDial(b).apply.value,'선택');
  assert.equal(keyServer(b),'Busan AWS');
});
function oServer(o,event){return o.p.handle(message(event,'server'));}
test('111-05: dashboard ON edge and subsequent active SID changes supersede a recent rotation',async t=>{
  const o=await mock(t);
  await dial(o,'willAppear');await oServer(o,'willAppear');
  await dial(o,'dialRotate',{ticks:-1});assert.equal(lastDial(o).apply.value,'선택');
  o.set(on);await oServer(o,'keyDown');
  assert.equal(lastDial(o).server.value,'Seoul · KT');assert.equal(lastDial(o).apply,undefined);assert.equal(lastDial(o).vpn.value,'연결됨');
  await dial(o,'dialRotate',{ticks:1});
  assert.equal(lastDial(o).server.value,'Unknown');assert.equal(lastDial(o).apply.value,'선택');
  // No new connection edge: rereading the same SID does not steal the cursor.
  await oServer(o,'keyDown');assert.equal(lastDial(o).server.value,'Unknown');
  o.u.simpleConf.confSidfrom=2;await oServer(o,'keyDown');
  assert.equal(lastDial(o).server.value,'Busan · AWS');assert.equal(lastDial(o).apply,undefined);
  assert.equal(keyServer(o),'Busan AWS');
});
test('111-06: dashboard ON outside country is pinned only for display; next rotation uses saved filter',async t=>{
  const o=await mock(t);
  await dial(o,'willAppear');await oServer(o,'willAppear');
  o.set(on);o.u.simpleConf.confSidfrom=3;
  await oServer(o,'keyDown');
  assert.equal(lastDial(o).server.value,'Tokyo · AWS');assert.equal(lastDial(o).country,undefined);
  assert.equal(lastDial(o).vpn.value,'연결됨');assert.equal(lastDial(o).apply,undefined);
  assert.ok(!o.event.some(x=>x.event==='setSettings'));
  await dial(o,'dialRotate',{ticks:1});
  assert.equal(lastDial(o).server.value,'Busan · AWS');assert.equal(lastDial(o).apply.value,'선택');
  await oServer(o,'keyDown');assert.equal(lastDial(o).server.value,'Busan · AWS');
});
test('111-07: 1.8s periodic polls dedupe, force central refresh on status edge, and share display snapshot',async t=>{
  let clock=0;
  const o=await mock(t,{}, {now:()=>clock,timers:true});
  await Promise.all([dial(o,'willAppear'),oServer(o,'willAppear')]);
  const queries=()=>o.calls.filter(x=>x.path==='/graphql').length;
  const reads=()=>o.calls.filter(x=>x.path==='/do/mudrun/status').length;
  assert.equal(queries(),1);
  const initialReads=reads();
  await waitFor(()=>reads()>initialReads,2400);
  assert.equal(queries(),1);
  clock=1;o.u.simpleConf.confSidfrom=3;o.set(on);
  await waitFor(()=>lastDial(o).vpn.value==='연결됨'&&lastDial(o).server.value==='Tokyo · AWS',2500);
  assert.equal(queries(),2);assert.equal(keyServer(o),'Tokyo AWS');
  clock=4000;const earlier=reads();
  await waitFor(()=>reads()>earlier,2500);
  assert.equal(queries(),2);
  clock=6000;o.u.simpleConf.confSidfrom=2;
  await waitFor(()=>lastDial(o).server.value==='Busan · AWS',2500);
  assert.equal(queries(),3);assert.equal(keyServer(o),'Busan AWS');
});
test('111-08: HTTP 200 with an empty or whitespace route response is a valid apply',async t=>{
  for(const routeBody of ['', '  \n ']){
    const o=await mock(t,on,{routeBody});await dial(o,'willAppear');
    await dial(o,'dialRotate',{ticks:-1});await dial(o,'dialDown');
    assert.deepEqual(paths(o),['/simple/conf','/do/db/simple_conf','/do/rt/refresh']);
    assert.equal(lastDial(o).apply,undefined);assert.equal(lastDial(o).vpn.value,'연결됨');
  }
});
test('111-09: real loopback route response after 2.15s does not use the 2s local timeout',async t=>{
  const o=await mock(t,on,{routeLag:2150,routeBody:''});
  await dial(o,'willAppear');await dial(o,'dialRotate',{ticks:-1});
  const start=Date.now();await dial(o,'dialDown');
  assert.ok(Date.now()-start>=2100);
  assert.equal(lastDial(o).apply,undefined);assert.equal(lastDial(o).vpn.value,'연결됨');
  assert.deepEqual(paths(o),['/simple/conf','/do/db/simple_conf','/do/rt/refresh']);
});

test('111-10: Korean connection labels and dot fit within each status pill',()=>{
  for(const vpn of ['연결됨','미연결']){
    const svg=renderDial({vpn,apply:'적용됨',server:{value:'Seoul KT',size:26},rtt:38,country:'한국'});
    const [,x,w,tx]=svg.match(/id="vpn"><rect x="([\d.]+)" y="8" width="([\d.]+)"[^>]*>.*?<text x="([\d.]+)" /);
    const t=readText(svg,'vpn')[0],textWidth=[...t.value].length*t.size;
    assert.equal(t.value,vpn);assert.equal(t.size,13);assert.equal(Number(w),63);
    assert.ok(Number(tx)+textWidth<=Number(x)+Number(w)-5);
  }
});
 
test('111-11: only nonroutine right pills are drawn, and server errors use the same red theme',()=>{
  const base={vpn:'연결됨',server:{value:'Seoul KT',size:26},rtt:38,country:'한국'};
  const hidden=renderDial({...base,apply:'적용됨'});
  assert.doesNotMatch(hidden,/<g id="apply"|적용됨/);
  assert.match(hidden,/id="estimate".*예상 —/);
  assert.equal((hidden.match(/<rect /g)||[]).length,3); // Card, left VPN pill and right estimate.
  for(const apply of ['선택','연결 45%','요청 실패','서버 목록','런처 미실행']){
    const svg=renderDial({...base,apply});
    const text=fromFeedback(dialPayload(svg)).apply;
    assert.equal(text.value,apply);
    if(!['선택','연결 45%'].includes(apply))assert.equal(text.background,'#B91C1C');
  }
  const off=renderServerKey({name:'서버 없음',country:'전체',offline:true});
  assert.match(off,/<g id="offline"><rect [^>]*fill="#B91C1C"/);
  assert.equal(readText(off,'offline')[0].fill,'#FEE2E2');
  const error=renderServerKey({name:'서버 주소 확인',country:'전체',error:true,wrap:false});
  assert.match(error,/<rect [^>]*stroke="#DC2626"/);
  assert.equal(readText(error,'server')[0].fill,'#FEE2E2');
});

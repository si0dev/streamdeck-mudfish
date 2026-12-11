'use strict';
const http=require('node:http'), https=require('node:https'), crypto=require('node:crypto');
const BASE='com.hanamehalio.mudfishvpn';
const UUID={toggle:BASE+'.toggle', server:BASE+'.server', relay:BASE+'.relay', credit:BASE+'.credit', traffic:BASE+'.traffic'};
const STATUS='/do/mudrun/status', RTT='/do/rtt/staticnodes', PROGRESS='/do/getconfprogress', ROUTE_REFRESH='/do/rt/refresh';
const RELAY_POLL_MS=1800, USER_DATA_TTL_MS=5000, ROTATE_GRACE_MS=3000, ROUTE_TIMEOUT_MS=8000;
const PUBLIC_NODES='https://mudfish.net/api/staticnodes', COUNTRY_TTL_MS=6*60*60*1000;
const RELAY_TRIGGERS={rotate:'서버 선택',push:'서버 적용 / 연결·해제',touch:'서버 적용 / 연결·해제'};
const QUERY='query { user { items { iid name active adnmode confSidfrom confSidto destinationRid } progConf { mudfishFullvpnSid } simpleConf { adnmode confSidfrom confSidto } staticNodes { sid location } } }';
const CREDIT_QUERY='query { user { payCredits payCurrency dataPlan } }';
const TRAFFIC_POLL_MS=1800, TRAFFIC_USER_TTL_MS=60000;
const TRAFFIC_USER_QUERY=QUERY.replace('destinationRid','destinationRid destinationKey')
  .replace('user {','user { payCredits payCurrency payExchangeRateto dataPlan')
  .replace('progConf {','progConf { mudfishFullvpnVid');
const ITEM_QUERY='query ItemConfig($iid: Int!) { user { item(iid: $iid) { iid active adnmode autorefresh destinationRid } } }';

function socket(port,onEvent,onClose){
  const key=crypto.randomBytes(16).toString('base64');
  const accept=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  let sock, pending=Buffer.alloc(0), pieces=[], fragmented=false, size=0, closed=false;
  function close(){ if(closed)return;closed=true;if(sock)sock.destroy();onClose(); }
  function writeFrame(op,data){
    if(!sock||closed)return;
    const n=data.length, extra=n<126?0:n<=65535?2:8;
    const frame=Buffer.allocUnsafe(6+extra+n);
    frame[0]=128|op;frame[1]=128|(extra===0?n:extra===2?126:127);
    if(extra===2)frame.writeUInt16BE(n,2);
    if(extra===8)frame.writeBigUInt64BE(BigInt(n),2);
    const mask=crypto.randomBytes(4), off=2+extra;
    mask.copy(frame,off);
    for(let i=0;i<n;i++)frame[off+4+i]=data[i]^mask[i%4];
    sock.write(frame);
  }
  function consume(chunk){
    if(closed||!chunk.length)return;
    pending=Buffer.concat([pending,chunk]);
    try{
      while(pending.length>=2){
        const first=pending[0],op=first&15, fin=Boolean(first&128), l=pending[1];
        let offset=2, n=l&127;
        if((first&112)||(l&128))return close();
        if(n===126){if(pending.length<4)return;n=pending.readUInt16BE(2);offset=4;}
        else if(n===127){if(pending.length<10)return;const big=pending.readBigUInt64BE(2);if(big>1048576n)return close();n=Number(big);offset=10;}
        if(n>1048576||(op>=8&&(!fin||n>125)))return close();
        if(pending.length<offset+n)return;
        const part=pending.subarray(offset,offset+n);
        pending=pending.subarray(offset+n);
        if(op===8){writeFrame(8,part);return close();}
        if(op===9){writeFrame(10,part);continue;}
        if(op===10)continue;
        if((op===1&&fragmented)||(op===0&&!fragmented)||(op!==1&&op!==0))return close();
        pieces.push(part); size+=part.length;if(size>1048576)return close();
        fragmented=!fin;
        if(fin){
          const msg=Buffer.concat(pieces,size).toString('utf8');
          pieces=[];size=0;
          try{const val=JSON.parse(msg); if(val&&typeof val==='object')onEvent(val);}catch{ /* Ignore an invalid SDK message. */ }
        }
      }
    }catch{close();}
  }
  const rq=http.request({host:'127.0.0.1',port,path:'/',agent:false,headers:{
    Upgrade:'websocket',Connection:'Upgrade','Sec-WebSocket-Key':key,'Sec-WebSocket-Version':'13'
  }});
  let ready;
  const connection=new Promise((resolve,reject)=>{
    ready=resolve;
    rq.on('upgrade',(res,s,head)=>{
      if(res.statusCode!==101||res.headers['sec-websocket-accept']!==accept){s.destroy(); reject(new Error('SDK handshake'));return;}
      sock=s;
      s.setTimeout(0);
      s.on('data',consume);s.on('error',close);s.on('close',close);
      ready({send:(msg)=>writeFrame(1,Buffer.from(JSON.stringify(msg))),close});
      queueMicrotask(()=>consume(head));
    });
    rq.on('response',res=>{res.resume();reject(new Error('SDK handshake'));});
    rq.on('error',reject);
    rq.setTimeout(3500,()=>rq.destroy(new Error('SDK timeout')));
  });
  rq.end();
  return connection;
}
class Fault extends Error{constructor(code){super(code);this.code=code;}}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const LOCAL_TIMEOUT_MS=2000, CENTRAL_TIMEOUT_MS=6000;
function httpJson(url,method='GET',body,auth,timeoutMs=LOCAL_TIMEOUT_MS){
  return new Promise((resolve,reject)=>{
    const bytes=body===undefined?null:Buffer.from(JSON.stringify(body)), headers={Accept:'application/json'};
    if(method==='POST'){ headers['Content-Type']='application/json';headers['Content-Length']=bytes?.length||0; }
    if(auth)headers.Authorization=auth;
    const req=(url.protocol==='https:'?https:http).request(url,{method,headers,agent:false},res=>{
      const parts=[];let len=0;
      res.on('data',part=>{len+=part.length;if(len>4194304){req.destroy(new Fault('RESPONSE'));return;}parts.push(part);});
      res.on('error',()=>reject(new Fault('NETWORK')));
      res.on('end',()=>{
        if(res.statusCode===401||res.statusCode===403){reject(new Fault('SIGNIN'));return;}
        if(res.statusCode<200||res.statusCode>=300){reject(new Fault('HTTP'));return;}
        const text=Buffer.concat(parts,len).toString('utf8');
        if(url.pathname===ROUTE_REFRESH&&!text.trim()){resolve({});return;}
        try{resolve(JSON.parse(text));}
        catch{reject(new Fault('RESPONSE'));}
      });
    });
    const deadline=setTimeout(()=>req.destroy(new Fault('TIMEOUT')),timeoutMs);
    req.on('close',()=>clearTimeout(deadline));
    req.on('error',err=>reject(new Fault(err.code==='ECONNREFUSED'?'REFUSED':err.code==='TIMEOUT'?'TIMEOUT':'NETWORK')));
    req.end(bytes??undefined);
  });
}
function makeApi({base='http://127.0.0.1:8282', httpCall=httpJson, centralOverride, publicOverride}={}){
  const local=async(path,method,body)=>{
    try{return await httpCall(new URL(path,base),method,body,undefined,path===ROUTE_REFRESH?ROUTE_TIMEOUT_MS:LOCAL_TIMEOUT_MS);}
    catch(e){if(e.code==='REFUSED'||e.code==='TIMEOUT')throw new Fault('OFFLINE');throw e;}
  };
  async function status(){
    const s=await local(STATUS);
    if(!s||!([200,'200',undefined].includes(s.status))||typeof s.isSignedIn!=='boolean'||typeof s.core_running!=='boolean')throw new Fault('RESPONSE');
    return s;
  }
  async function central(s,path,body){
    if(!s.isSignedIn||typeof s.jwt!=='string'||!s.jwt.trim())throw new Fault('SIGNIN');
    const host=String(s.api_server??'').toLowerCase();
    // status controls which official server is used, but cannot redirect credentials to an arbitrary host.
    if(!/^(?:[a-z0-9-]+\.)*(?:mudfish\.net|mudfish\.uk)$/.test(host))throw new Fault('HOST');
    try{return await httpCall(new URL(path,centralOverride||('https://'+host)),'POST',body,s.jwt,CENTRAL_TIMEOUT_MS);}
    catch(e){if(e.code==='REFUSED'||e.code==='TIMEOUT')throw new Fault('NETWORK');throw e;}
  }
  async function user(s,query=QUERY,variables){
    const r=await central(s,'/graphql',variables?{query,variables}:{query});
    if(r?.errors?.length&&!r?.data?.user)throw new Fault('QUERY');
    if(!r?.data?.user)throw new Fault('QUERY');
    return r.data.user;
  }
  const publicNodes=()=>httpCall(new URL(publicOverride||PUBLIC_NODES),'GET',undefined,undefined,CENTRAL_TIMEOUT_MS);
  return {local,status,central,user,publicNodes};
}


const LABEL={OFFLINE:'런처 미실행',SIGNIN:'로그인 필요',NETWORK:'통신 오류',RESPONSE:'응답 확인 필요',QUERY:'아이템 조회 실패',HOST:'서버 주소 확인',MODE:'2홉/멀티패스는 미지원',FULL:'Full VPN 해제 필요',NOITEM:'활성 아이템 없음',NODE:'노드 목록 새로고침',PARTIAL:'일부 저장, 확인 필요',REJECT:'요청 실패',TIME:'연결 실패',BUSY:'적용 처리 중'};
const DIAL_ERROR={OFFLINE:'런처 미실행',SIGNIN:'로그인 필요',QUERY:'서버 목록',NODE:'서버 목록',NOITEM:'아이템 없음',MODE:'2홉 미지원',FULL:'Full VPN',BUSY:'처리 중',TIME:'연결 실패'};
const VPN={on:'연결됨',off:'미연결',wait:'연결중',offline:'미실행',signin:'로그인'};
const coreOn=s=>Boolean(s.core_running&&s.core_ready&&s.client_ready&&s.show_confprogress!==true);
const vpnBadge=s=>!s.isSignedIn?VPN.signin:s.show_confprogress===true?VPN.wait:!s.core_running?VPN.off:coreOn(s)?VPN.on:VPN.wait;
const dialWidthUnits=text=>[...text].reduce((n,ch)=>n+(/[0-9A-Z]/.test(ch)?62:/[a-z]/.test(ch)?53:/[ ,.]/.test(ch)?30:/[·…%/]/.test(ch)?50:100),0);
const ERROR_BG='#B91C1C', ERROR_FG='#FEE2E2', ERROR_BORDER='#DC2626';
const VPN_COLORS={
  연결됨:['#1B5E43','#D6F8E7','#52D89B'],미연결:['#2A2F3A','#B9C2D0','#7A869A'],
  연결중:['#4A3410','#FFE3AE','#F5B54A'],미실행:[ERROR_BG,ERROR_FG,'#F87171'],로그인:['#1E3A5F','#CFE3FF','#60A5FA']
};
const DIAL_FONT="-apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', sans-serif";
const XML={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const xml=value=>String(value).replace(/[&<>"'\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu,ch=>XML[ch]??'�');
const dialWidth=(text,size)=>dialWidthUnits(text)*size/100;
const svgText=(value,x,y,size,weight,fill,anchor='start')=>`<text x="${x}" y="${y}" font-family="${DIAL_FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${xml(value)}</text>`;
const dialNameWidth=(text,size)=>dialWidth(text,size)+[...text].reduce((n,ch)=>
  n+(/[WM]/.test(ch)?48:/[A-Z]/.test(ch)?14:/[mw]/.test(ch)?43:/[a-z]/.test(ch)?6:0),0)*size/100;
function svgServerText(value,x,y,size,maxWidth,color='#F5F8FC',measure=dialWidth){
  const text=svgText(value,x,y,size,700,color);
  // Leave a little room for renderers whose bold glyphs are wider than our estimate.
  const scale=Math.min(1,(maxWidth-8)/Math.max(1,measure(value,size)));
  return scale===1?text:text.replace('<text ',`<text transform="translate(${x} 0) scale(${scale.toFixed(4)} 1) translate(-${x} 0)" `);
}
const CARD_GRADIENT='<defs><linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1E2534"/><stop offset="1" stop-color="#171C28"/></linearGradient></defs>';
const card=(w,h,r,border='#334155')=>CARD_GRADIENT+`<rect x="2" y="2" width="${w}" height="${h}" rx="${r}" fill="url(#card)" stroke="${border}" stroke-width="1"/>`;
const pingColor=rtt=>rtt===undefined?'#8A94A6':rtt<150?'#7FE3A3':rtt<300?'#F5C06A':'#F08A8A';
const dataImage=svg=>'data:image/svg+xml;base64,'+Buffer.from(svg,'utf8').toString('base64');
const pingLabel=rtt=>rtt===undefined?'-ms':Math.round(rtt)+'ms';
const compactRate=value=>value.replace(/\s/g,'');
function renderDial({vpn,apply,server,rtt,country,estimate='예상 —',down='—',up='—'}){
  const allInOne=vpn===VPN.on&&apply==='적용됨';
  const [vpnBg,vpnFg,dot]=VPN_COLORS[vpn];
  const [applyBg,applyFg]=apply==='선택'?['#2A2F3A','#C3CBD8']:
    (/^연결 \d+%$/.test(apply)||['적용 중','해제 중','처리 중'].includes(apply))?['#4A3410','#FFE3AE']:[ERROR_BG,ERROR_FG];
  const pillWidth=text=>Math.min(92,Math.max(48,dialWidth(text,13)+24));
  const left=pillWidth(vpn),right=pillWidth(apply),rightX=192-right,baseline=+(20+13*.35).toFixed(2);
  const pill=(x,w,bg)=>`<rect x="${x}" y="8" width="${w}" height="24" rx="12" fill="${bg}"/>`;
  const cost=fitSvgLabel(estimate,120,10.5,11.5);
  const cw=Math.min(130,Math.max(84,Math.ceil(dialWidth(cost.value,cost.size)+16)));
  // Keep the right pill clear of the VPN pill, including for long currency amounts.
  const ew=Math.min(cw,192-(8+left+8)), ex=192-ew;
  const costText=fitSvgLabel(estimate,ew-16,10.5,11.5);
  const estimatePill=`<g id="estimate"><rect x="${ex}" y="8" width="${ew}" height="24" rx="12" fill="#2A2212" stroke="#5B4518"/>${svgText(costText.value,ex+ew/2,24.5,costText.size,700,'#FCD34D','middle')}</g>`;
  const rttText='RTT '+pingLabel(rtt), d='▼ '+compactRate(down), u='▲ '+compactRate(up);
  const rates=d+'  '+u;
  // Use measured advances for the compact telemetry line, with a small tracking
  // adjustment on rates to keep the same glyph sizes across font fallbacks.
  const em={'▼':.70,'▲':.70,'/':.40,' ':.26,'.':.28,R:.67,T:.61,K:.66,M:.91,B:.66,G:.71,m:.88,s:.48,'-':.38,'—':1};
  const lineUnits=text=>[...text].reduce((sum,ch)=>sum+(em[ch]??(/[0-9]/.test(ch)?.56:.70)),0);
  const rttUnits=lineUnits(rttText), rateUnits=lineUnits(rates);
  const lineWidth=190-12-4, overlaps=(r,p)=>rttUnits*r+rateUnits*p>lineWidth;
  const rateSize=overlaps(15.5,12.5)?11.5:12.5, rttSize=overlaps(15.5,rateSize)?13.5:15.5;
  const rateScale=Math.min(1,(lineWidth-rttUnits*rttSize)/Math.max(1,rateUnits*rateSize));
  const liveRates=`<g id="rates"><text x="190" y="87" font-family="${DIAL_FONT}" font-size="${rateSize}" font-weight="700" letter-spacing="-0.57" text-anchor="end" xml:space="preserve"${rateScale<1?` transform="translate(190 0) scale(${rateScale.toFixed(4)} 1) translate(-190 0)"`:''}><tspan fill="#93C5FD">${xml(d)}</tspan><tspan fill="#C4B5FD">  ${xml(u)}</tspan></text></g>`;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">'+
    card(196,96,10)+
    `<g id="vpn">${pill(8,left,vpnBg)}<circle cx="19" cy="20" r="3.5" fill="${dot}"/>${svgText(vpn,26,baseline,13,700,vpnFg)}</g>`+
    (allInOne?estimatePill:apply==='적용됨'?'':`<g id="apply">${pill(rightX,right,applyBg)}${svgText(apply,192-right/2,baseline,13,700,applyFg,'middle')}</g>`)+
    `<g id="server">${svgServerText(server.value,14,+(52+server.size*.35).toFixed(2),server.size,180,undefined,allInOne?dialNameWidth:dialWidth)}</g>`+
    (allInOne?`<g id="ping">${svgText(rttText,12,87,rttSize,800,pingColor(rtt))}</g>`+liveRates:
      `<g id="ping">${svgText('PING '+pingLabel(rtt),12,90,17,700,pingColor(rtt))}</g>`+
      `<g id="country">${svgText(country,186,90,14,600,'#90CCE3','end')}</g>`)+'</svg>';
}
function dialPayload(svg){return {canvas:dataImage(svg)};}
function fitSvgLabel(value,maxWidth,minSize,maxSize){
  const size=dialWidth(value,maxSize)<=maxWidth?maxSize:Math.max(minSize,Math.floor(maxWidth*100/Math.max(1,dialWidthUnits(value))));
  if(dialWidth(value,size)<=maxWidth)return {value,size};
  let left=maxWidth-dialWidth('…',size), short='';
  for(const ch of value){
    left-=dialWidth(ch,size);
    if(left<0)break;
    short+=ch;
  }
  return {value:short.trimEnd()+'…',size};
}
const keyCard=(body,border)=>'<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">'+card(140,140,16,border)+body+'</svg>';
function renderCreditKey(amount){
  const {value,size}=fitSvgLabel(amount,124,20,30);
  const coin='<g id="coin"><circle cx="72" cy="44" r="17" fill="#F2C14E"/><circle cx="72" cy="44" r="11" fill="#D9A63C"/><path d="M 61,41 A 12,12 0 0 1 69,33" fill="none" stroke="#FFE8A5" stroke-width="2" stroke-linecap="round"/></g>';
  return keyCard(coin+`<g id="amount">${svgText(value,72,116,size,700,'#F5F8FC','middle')}</g>`);
}
function renderServerKey({name,country,rtt,offline=false,error=offline,wrap=true}){
  let lines=[name];
  if(wrap&&[...name].length>=6&&name.includes(' ')&&!['서버 없음','자동 선택'].includes(name)&&dialWidth(name,30)>120){
    const dot=name.indexOf(' · ');
    let split=dot>=0?dot:name.lastIndexOf(' ');
    if(dot<0){
      const candidates=[...name.matchAll(/ /g)].map(m=>m.index).reverse();
      split=candidates.find(i=>dialWidth(name.slice(0,i),20)<=120&&dialWidth(name.slice(i+1),20)<=120)??split;
    }
    if(split>0)lines=[name.slice(0,split),name.slice(split+(dot>=0?3:1))];
  }
  const server=lines.map((line,i)=>{
    const {value,size}=fitSvgLabel(line,120,20,lines.length===1?30:28);
    return svgServerText(value,12,lines.length===1?77:56+i*40,size,120,error&&!offline?ERROR_FG:undefined);
  }).join('');
  const status='런처 미실행', width=dialWidth(status,14)+16;
  const bottom=offline?`<g id="offline"><rect x="12" y="104" width="${width}" height="24" rx="12" fill="${ERROR_BG}"/>${svgText(status,12+width/2,120.9,14,700,ERROR_FG,'middle')}</g>`:
    `<g id="ping">${svgServerText('PING '+pingLabel(rtt),12,126,20,122,pingColor(rtt),dialNameWidth)}</g>`;
  return keyCard(`<g id="country">${svgText(country,12,26,22,600,'#90CCE3')}</g><g id="server">${server}</g>${bottom}`,error?ERROR_BORDER:undefined);
}
function clean(x){return String(x??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim();}
function nodeLocation(value){
  const location=clean(value), match=location.match(/^([A-Z]{2})(?=\s|\(|$)\s*/);
  const country=match?.[1]??'', remainder=location.slice(match?.[0].length??0).trim();
  const detail=remainder.match(/^(.*?)\s*\(([^()]*)\)\s*(.*)$/);
  let region=detail?detail[1].trim():remainder, city='', provider='';
  if(detail){
    const split=detail[2].lastIndexOf(' - ');
    if(split>=0){city=detail[2].slice(0,split).trim();provider=detail[2].slice(split+3).trim();}
    else city=detail[2].trim();
    provider=[provider,detail[3].trim()].filter(Boolean).join(' ');
  }
  return {location,country,region,city,provider};
}
const validId=x=>(typeof x==='number'||typeof x==='string'&&/^-?\d+$/.test(x))&&Number.isSafeInteger(Number(x));
const enabled=x=>x===true||x===1||x==='1';
const codeOf=e=>e?.code||'REJECT';
const ncmp=(a,b)=>(a.rtt??Infinity)-(b.rtt??Infinity)||a.sid-b.sid;
function relays(user, samples){
  const map=new Map((Array.isArray(samples)?samples:[]).filter(r=>validId(r.sid)&&r.rttavg!==null&&r.rttavg!==''&&r.rttavg!==undefined&&Number.isFinite(Number(r.rttavg))&&Number(r.rttavg)>=0).map(r=>[Number(r.sid),Number(r.rttavg)]));
  return (Array.isArray(user?.staticNodes)?user.staticNodes:[]).filter(n=>validId(n.sid)&&Number(n.sid)>0&&typeof n.location==='string'&&!n.location.toUpperCase().includes("PBE")).map(n=>({sid:Number(n.sid),...nodeLocation(n.location),rtt:map.get(Number(n.sid))}));
}
const isCountryCode=code=>typeof code==='string'&&code.length===2&&/^[A-Z]{2}$/.test(code);
const COUNTRY_HEAD=['ALL','KR','JP'];
const REGION_NAMES=new Intl.DisplayNames(['ko'],{type:'region',fallback:'none'});
const countryName=code=>code==='ALL'?'전체':code==='KR'?'한국':code==='JP'?'일본':
  isCountryCode(code)?(REGION_NAMES.of(code)||code):'전체';
const badgeCountry=code=>{
  const name=countryName(code);
  return [...name].length>6?code:name;
};
function countryCatalog(nodes){
  const codes=new Set(Array.isArray(nodes)?nodes.map(n=>nodeLocation(n?.location).country).filter(isCountryCode):[]);
  const head=COUNTRY_HEAD.map(code=>({code,name:countryName(code)}));
  const rest=[...codes].filter(code=>!COUNTRY_HEAD.includes(code)).map(code=>({code,name:countryName(code)}));
  rest.sort((a,b)=>a.name.localeCompare(b.name,'ko')||a.code.localeCompare(b.code,'en'));
  return {countries:[...head,...rest],found:codes.size};
}
function settings(s){
  return {sort:s?.sort==='ping'?'ping':'provider',preferred:clean(s?.preferred).slice(0,180),country:(s?.country==='ALL'||isCountryCode(s?.country))?s.country:'KR'};
}
function choices(rows,s){
  const prefs=s.preferred.toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
  return rows.filter(n=>(s.country==='ALL'||n.country===s.country)&&(!prefs.length||prefs.some(p=>n.provider.toLowerCase().includes(p)))).sort(s.sort==='ping'?ncmp:(a,b)=>(a.provider||'\uffff').localeCompare(b.provider||'\uffff','en',{sensitivity:'base'})||ncmp(a,b));
}
function selected(s,user){
  if(s.item_conf_mode==='simple')return {simple:true,target:user?.simpleConf};
  return {simple:false,target:user?.items?.find?.(x=>enabled(x.active))};
}
function koreaCountryAsCity(n){
  if(n?.country!=='KR'||!n.provider)return false;
  const city=n.city.toLowerCase().replace(/[.,-]/g,' ').replace(/\s+/g,' ').trim();
  return ['s korea','south korea','korea','republic of korea','korea republic of','kr','대한민국','한국'].includes(city);
}
function keyServerName(n){
  const combined=[n.city,n.provider].filter(Boolean).join(' ');
  const providerOnly=Boolean(n.provider)&&(!n.city||koreaCountryAsCity(n)||[...combined].length>12);
  const chars=[...clean(providerOnly?n.provider:combined||n.region||n.location)];
  // Provider-only labels can use half a cell for a space: "G-Core Labs 3" fits 12 cells.
  const width=ch=>providerOnly&&ch===' '?1:2;
  if(chars.reduce((n,ch)=>n+width(ch),0)<=24)return chars.join('');
  let left=22, label='';
  for(const ch of chars){
    left-=width(ch);
    if(left<0)break;
    label+=ch;
  }
  return label.trimEnd()+'…';
}
function dialServerName(n){
  const maxWidth=180,minSize=18,maxSize=26;
  const provider=n?.provider;
  let value=n?(koreaCountryAsCity(n)?provider:([n.city,provider].filter(Boolean).join(' · ')||n.region||n.location)):'서버 없음';
  if(provider&&dialWidth(value,minSize)>maxWidth)value=provider;
  return fitSvgLabel(value,maxWidth,minSize,maxSize);
}
const ping=n=>n?.rtt===undefined?'-':Math.round(n.rtt)+'ms';
function creditAmount(value,currency){
  if(typeof value!=='number'||!Number.isFinite(value)||!/^[A-Z]{3}$/.test(currency??''))return '—';
  const negative=value<0?'-':'', absolute=Math.abs(value), decimals=['USD','AUD'].includes(currency)?2:0;
  const amount=absolute.toLocaleString('en-US',{minimumFractionDigits:decimals,maximumFractionDigits:decimals});
  if(currency==='KRW')return negative+amount+'원';
  if(decimals)return negative+'$'+amount;
  if(['JPY','CNY'].includes(currency))return negative+'¥'+amount;
  return negative+amount+' '+currency;
}
const progressNumber=n=>(typeof n==='number'||typeof n==='string'&&n.trim())&&Number.isFinite(Number(n))&&Number(n)>=0?Number(n):null;
function progressPercent(p){
  const total=progressNumber(p?.total), count=progressNumber(p?.count);
  if(total===0)return 100;
  return total!==null&&count!==null?Math.min(100,Math.floor(count/total*100)):null;
}
const trafficDevice=s=>s.os_type==='osx'?'bge':s.tuntap_driver==='tun'?'ath':'msk';
const counter=n=>Number.isFinite(n)&&n>=0;
const scaledKB=n=>n>=10?n.toFixed(0):n.toFixed(1).replace(/\.0$/,'');
function trafficTotal(n){
  if(n<1024)return Math.round(n)+' B';
  if(n<1024**2)return scaledKB(n/1024)+' KB';
  if(n<1024**3)return (n/1024**2).toFixed(1)+' MB';
  return (n/1024**3).toFixed(1)+' GB';
}
function trafficRate(n){
  if(n===null)return '—';
  if(n===undefined||n===0)return '0 KB/s';
  if(n<1000)return Math.round(n)+' B/s';
  if(n<1024**2)return scaledKB(n/1024)+' KB/s';
  return (n/1024**2).toFixed(1)+' MB/s';
}
function trafficEstimate(bytes,u){
  if(!u?.dataPlan)return '예상 —';
  if(u.dataPlan!=='PPT')return '정액제';
  const offer=u.progConf?.mudfishFullvpnVid;
  if(!counter(offer))return '예상 —';
  if(offer>0)return '무료 VPN';
  if(!counter(bytes)||!counter(u.payExchangeRateto))return '예상 —';
  const value=creditAmount(-bytes*2*135/(1024**3)*u.payExchangeRateto,u.payCurrency);
  return '예상 '+(value==='—'||value.startsWith('-')?value:'-'+value);
}
const validTrafficRtt=n=>Number.isFinite(n)&&n>0&&n<2800;
function trafficRtt(points,u,s,rtts,stamp){
  const item=u?.items?.find(x=>enabled(x?.active)&&Number.isFinite(x.destinationRid)&&x.destinationRid>=0&&typeof x.destinationKey==='string'&&x.destinationKey);
  let latest;
  if(item&&Array.isArray(points))for(const row of points){
    if(Number.isFinite(row?.time)&&Object.hasOwn(row,item.destinationKey)&&(!latest||row.time>=latest.time))latest=row;
  }
  const sample=latest?.[item?.destinationKey];
  if(validTrafficRtt(sample)&&stamp>=latest.time&&stamp-latest.time<=30000)return sample;
  const sid=Number(selected(s,u).target?.confSidfrom);
  if(!Number.isInteger(sid)||sid<=0)return undefined;
  const fallback=rtts.find(row=>Number(row?.sid)===sid)?.rttavg;
  return progressNumber(fallback)!==null&&validTrafficRtt(Number(fallback))?Number(fallback):undefined;
}
// Conservative numeral widths for the traffic key, with tighter punctuation.
const rateGlyphUnits={'▼':85,'▲':85,' ':21,'.':19,'/':42,K:66,M:90,B:62,s:48,'—':100};
const keyRateWidth=(text,size)=>[...text].reduce((sum,ch)=>sum+(rateGlyphUnits[ch]??(/[0-9]/.test(ch)?69:72)),0)*size/100;
function renderTrafficKey({vpn=VPN.off,error,total='—',down='—',up='—',estimate='예상 —',rtt,netUnavailable=false}={}){
  const connected=vpn===VPN.on, waiting=vpn===VPN.wait, gray=!waiting&&!connected;
  const [bg,fg]=error?[ERROR_BG,ERROR_FG]:connected?['#17332A','#7FE3A3']:VPN_COLORS[waiting?VPN.wait:VPN.off];
  const label=error?LABEL[error]||'요청 실패':connected?'RTT '+pingLabel(rtt):vpn;
  const size=error&&dialWidth(label,14)+20>108?13:14;
  const w=Math.min(connected?86:error?108:86,Math.max(44,Math.ceil(dialWidth(label,size)+(connected?14:20))));
  const center=12+w/2;
  const scale=Math.min(1,(w-10)/dialWidth(label,size));
  const statusText=svgText(label,center,30,size,700,fg,'middle');
  const fittedStatus=scale===1?statusText:statusText.replace('<text ',`<text transform="translate(${center} 0) scale(${scale.toFixed(4)} 1) translate(-${center} 0)" `);
  const rect=(x,y,w,h,r,fill,stroke='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${stroke?' stroke="'+stroke+'"':''}/>`;
  const volume=error||gray?'—':total;
  const volumeText=svgText(volume,132,31,14,700,'#CBD5E1','end');
  const volumeScale=Math.min(1,(132-12-w-5)/(dialWidth(volume,14)+2));
  const fittedVolume=volumeScale===1?volumeText:volumeText.replace('<text ',`<text transform="translate(132 0) scale(${volumeScale.toFixed(4)} 1) translate(-132 0)" `);
  const cost=error?'—':gray?VPN.off:estimate;
  const fitted=fitSvgLabel(cost,108,12,14);
  const visibleRate=value=>error||gray||netUnavailable?'—':waiting?'0 KB/s':value;
  const downText='▼ '+visibleRate(down), upText='▲ '+visibleRate(up);
  const x=20, rateBoxRight=134, padding=8;
  const width=rateBoxRight-x-padding;
  const fitRate=text=>Math.max(15,Math.min(20,Math.floor(width/keyRateWidth(text,1))));
  const rateFont=Math.min(fitRate(downText),fitRate(upText));
  // Center the group's visible ink, rather than the two baselines.
  const downBaseline=+(69-.2875*rateFont).toFixed(2), upBaseline=+(69+.9125*rateFont).toFixed(2);
  return keyCard(
    `<g id="traffic-status">${rect(12,14,w,22,11,bg)}${fittedStatus}</g>`+
    `<g id="traffic-total">${fittedVolume}</g>`+
    `<g id="traffic-rates">${rect(10,40,124,58,10,'#131823','#263042')}${svgServerText(downText,x,downBaseline,rateFont,rateBoxRight-x,'#93C5FD',keyRateWidth)}${svgServerText(upText,x,upBaseline,rateFont,rateBoxRight-x,'#C4B5FD',keyRateWidth)}</g>`+
    `<g id="traffic-estimate">${rect(10,104,124,28,9,gray||error?'#2A2F3A':'#2A2212',gray||error?'#3A4351':'#5B4518')}${svgText(fitted.value,72,121,fitted.size,700,gray||error?'#B9C2D0':'#FCD34D','middle')}</g>`,error?ERROR_BORDER:undefined);
}
const KEY_ERROR={OFFLINE:'런처\n미실행',SIGNIN:'로그인\n필요'};
function createPlugin({send,api=makeApi(),now=Date.now,timers=true,pollMs=1000,waitMs=60000,noticeMs=4000}={}){
  const contexts=new Map();let busy=false, stateJob, dataJob, progressJob, startUnconfirmed=false;
  let publicCountries, publicUntil=-Infinity, retryCountriesAt=-Infinity, countriesJob;
  let data={user:null,rtts:[],stamp:-Infinity,statusKey:null}, rttStamp=-Infinity;
  let disposed=false, coreTransition=false, trafficCache, trafficJob, trafficRtts, trafficRttJob, trafficRead;
  const active=c=>!disposed&&contexts.get(c.id)===c;
  function emit(c,event,payload){if(active(c))send({event,context:c.id,...(payload?{payload}:{})});}
  function keyTitle(c,title){emit(c,'setTitle',{title,target:0});}
  function keyImage(c,svg){emit(c,'setImage',{image:dataImage(svg),target:0});keyTitle(c,'');}
  function setToggleState(c,state){
    if(c.action!==UUID.toggle||!active(c)||c.toggleState===state)return;
    c.toggleState=state;
    emit(c,'setState',{state});
  }
  const getState=()=>stateJob??(stateJob=api.status().finally(()=>{stateJob=null;}));
  const getProgress=()=>progressJob??(progressJob=api.local(PROGRESS).catch(()=>null).finally(()=>{progressJob=null;}));
  async function observeCore(s){
    if(!s.core_running&&s.show_confprogress!==true&&!busy)startUnconfirmed=false;
    let vpn=vpnBadge(s);
    if(vpn===VPN.on&&startUnconfirmed)vpn=VPN.wait;
    const percent=vpn===VPN.wait?progressPercent(await getProgress()):null;
    if(vpn===VPN.wait&&startUnconfirmed&&!busy&&coreOn(s)&&percent===100){
      startUnconfirmed=false;vpn=VPN.on;
    }
    return {vpn,percent};
  }
  async function getData(s,view,force=false,wantsTraffic=false){
    const statusKey=JSON.stringify([s.core_running,s.show_confprogress===true,s.item_conf_mode,view.vpn===VPN.on]);
    while(dataJob){
      const shared=await dataJob;
      if(shared.statusKey===statusKey)return shared;
    }
    const t=now(), changed=statusKey!==data.statusKey;
    const askUser=force||!data.user||changed||t-data.stamp>=USER_DATA_TTL_MS;
    const askRtt=force||changed||t-rttStamp>=15000;
    if(!askUser&&!askRtt)return data;
    dataJob=(async()=>{
      // An enriched in-flight traffic request also satisfies the relay projection.
      const ask=()=>{
        const key=trafficKey(s,view.vpn);
        const pending=trafficJob?.key===key?trafficJob.promise:
          wantsTraffic&&(trafficCache?.key!==key||t-trafficCache.stamp>=TRAFFIC_USER_TTL_MS)?getTrafficUser(s,key,false):null;
        return pending?.then(user=>user??api.user(s))??api.user(s);
      };
      const [user,rtt]=await Promise.all([askUser?ask():data.user,askRtt?api.local(RTT).catch(()=>null):null]);
      if(askRtt)rttStamp=t;
      data={user,stamp:askUser?t:data.stamp,statusKey,rtts:askRtt?(Array.isArray(rtt?.rtts)?rtt.rtts:[]):data.rtts};
      return data;
    })().finally(()=>{dataJob=null;});
    return dataJob;
  }
  function getTrafficUser(s,statusKey,force){
    if(trafficJob?.key===statusKey)return trafficJob.promise;
    if(!force&&trafficCache?.key===statusKey&&now()-trafficCache.stamp<TRAFFIC_USER_TTL_MS)return Promise.resolve(trafficCache.user);
    const job={key:statusKey};
    const stamp=now();
    job.promise=api.user(s,TRAFFIC_USER_QUERY).catch(()=>null).then(user=>{
      if(trafficJob===job)trafficCache={key:statusKey,stamp,user};
      return user;
    }).finally(()=>{if(trafficJob===job)trafficJob=null;});
    trafficJob=job;
    return job.promise;
  }
  function getTrafficRtts(){
    if(now()-rttStamp<15000)return Promise.resolve(data.rtts);
    if(trafficRtts&&now()-trafficRtts.stamp<15000)return Promise.resolve(trafficRtts.rows);
    return trafficRttJob??(trafficRttJob=api.local(RTT).catch(()=>null).then(r=>{
      const rows=Array.isArray(r?.rtts)?r.rtts:[];
      trafficRtts={stamp:now(),rows};return rows;
    }).finally(()=>{trafficRttJob=null;}));
  }
  const trafficKey=(s,vpn)=>JSON.stringify([vpn,s.core_running,s.item_conf_mode,trafficDevice(s)]);
  function readTraffic(s,vpn){
    const key=trafficKey(s,vpn);
    if(trafficRead?.key===key)return trafficRead.promise;
    const job={key};
    job.promise=Promise.all([
      api.local('/do/status/netstat/'+trafficDevice(s),'POST',{}).then(value=>({value,stamp:now()})).catch(()=>null),
      vpn===VPN.on?api.local('/do/status/pingstat').catch(()=>null):null
    ]).finally(()=>{if(trafficRead===job)trafficRead=null;});
    trafficRead=job;
    return job.promise;
  }
  function sampleTraffic(c,raw,vpn){
    const net=raw?.value;
    if(!counter(net?.ibytes)||!counter(net?.obytes)||!counter(net.ibytes+net.obytes))return {};
    let down,up;
    if(vpn===VPN.on){
      const last=c.trafficSample;
      c.trafficSample={rx:net.ibytes,tx:net.obytes,stamp:raw.stamp};
      if(last){
        const dt=(raw.stamp-last.stamp)/1000;
        down=dt>=0.2&&dt<=10?Math.max(0,net.ibytes-last.rx)/dt:null;
        up=dt>=0.2&&dt<=10?Math.max(0,net.obytes-last.tx)/dt:null;
      }
    }
    return {total:net.ibytes+net.obytes,down:trafficRate(down),up:trafficRate(up)};
  }
  const dialIsApplied=c=>c.vpn===VPN.on&&!c.notice&&!c.progress&&!c.statusProgress&&
    c.preview!==undefined&&c.preview===c.applied;
  const dialMayPoll=c=>!coreTransition&&!c.changing&&dialIsApplied(c);
  async function refreshDialTraffic(c,s,f){
    if(!active(c)||!dialMayPoll(c))return;
    const applied=c.applied;
    const [[raw,points],cached]=await Promise.all([readTraffic(s,VPN.on),getTrafficUser(s,trafficKey(s,VPN.on),false)]);
    if(!active(c)||!dialMayPoll(c)||c.applied!==applied)return;
    const {total,down,up}=sampleTraffic(c,raw,VPN.on);
    // Relay polling supplies fresh active-item/config data; the shared traffic query supplies extra fields.
    const user={items:f.user?.items?.map(item=>({...item,destinationKey:cached?.items?.find(row=>row.iid===item.iid&&row.destinationRid===item.destinationRid)?.destinationKey}))};
    const rtt=trafficRtt(points,user,s,[],now());
    c.trafficView={down,up,rtt,estimate:total===undefined?'예상 —':trafficEstimate(total,cached)};
    feedback(c);
  }
  async function refreshTraffic(c,s,force){
    const vpn=coreTransition?VPN.wait:(await observeCore(s)).vpn;
    if(!active(c))return;
    const key=trafficKey(s,vpn);
    const changed=c.trafficStatus!==key;
    c.trafficStatus=key;
    if(changed||vpn!==VPN.on)c.trafficSample=null;
    if(vpn!==VPN.on&&vpn!==VPN.wait){
      trafficCache=null;
      keyImage(c,renderTrafficKey({vpn}));
      return;
    }
    const [[raw,points],user]=await Promise.all([readTraffic(s,vpn),getTrafficUser(s,key,force)]);
    if(!active(c))return;
    const {total,down,up}=sampleTraffic(c,raw,vpn);
    const hasNet=total!==undefined;
    let rtt;
    if(vpn===VPN.on){
      rtt=trafficRtt(points,user,s,[],now());
      if(rtt===undefined&&user&&Number(selected(s,user).target?.confSidfrom)>0)rtt=trafficRtt(null,user,s,await getTrafficRtts(),now());
    }
    keyImage(c,renderTrafficKey({vpn,rtt,total:hasNet?trafficTotal(total):'—',
      netUnavailable:!hasNet,down,up,
      estimate:hasNet?trafficEstimate(total,user):'예상 —'}));
  }
  function followRelay(c,sid){
    if(sid>0){c.preview=sid;c.pinnedSid=sid;}
    else c.pinnedSid=undefined;
  }
  function renderSnapshot(c,view,rows,target,sid){
    if(!active(c)||c.changing)return;
    if(c.action===UUID.server){
      const n=rows.find(x=>x.sid===sid);
      const name=n?keyServerName(n):sid===-1?(target?'자동 선택':'서버 없음'):'서버 '+sid;
      c.keyCountry=badgeCountry(n?.country||'ALL');
      c.keyName=name;
      keyImage(c,renderServerKey({name,country:c.keyCountry,rtt:n?.rtt,wrap:Boolean(n)}));
      return;
    }
    const changed=c.applied!==sid, goingOn=view.vpn===VPN.on&&c.vpn!==VPN.on;
    const recentlyRotated=now()-(c.lastRotate??-Infinity)<ROTATE_GRACE_MS;
    if(goingOn||changed&&(view.vpn===VPN.on||!recentlyRotated||c.preview===c.applied))followRelay(c,sid);
    if(changed){c.trafficView=null;c.trafficSample=null;}
    c.nodes=rows;c.applied=sid;c.vpn=view.vpn;
    c.statusProgress=view.vpn===VPN.wait&&view.percent!==null?'연결 '+view.percent+'%':null;
    if(c.routePending){c.progress=null;c.routePending=false;}
    feedback(c);
    if(c.piOpen)pi(c);
  }
  function feedback(c){
    const rows=choices(c.nodes,c.settings);
    const pinned=c.pinnedSid>0&&c.pinnedSid===c.preview&&c.preview===c.applied;
    if(!pinned&&!rows.some(x=>x.sid===c.preview))c.preview=rows.some(x=>x.sid===c.applied)?c.applied:rows[0]?.sid;
    const n=rows.find(x=>x.sid===c.preview)||(pinned?(c.nodes.find(x=>x.sid===c.preview)||{sid:c.preview,location:'서버 '+c.preview}):undefined);
    const apply=c.vpn===VPN.offline?DIAL_ERROR.OFFLINE:
      (c.notice||c.progress||c.statusProgress||(n&&n.sid===c.applied?'적용됨':'선택'));
    if(!dialIsApplied(c)){c.trafficView=null;c.trafficSample=null;}
    const telemetry=c.trafficView;
    const rtt=dialIsApplied(c)?telemetry?.rtt??(validTrafficRtt(n?.rtt)?n.rtt:undefined):n?.rtt;
    const svg=renderDial({vpn:c.vpn,apply,server:dialServerName(n),rtt,country:badgeCountry(c.settings.country),
      estimate:telemetry?.estimate,down:telemetry?.down,up:telemetry?.up});
    if(svg===c.lastSvg)return;
    c.lastSvg=svg;
    emit(c,'setFeedback',dialPayload(svg));
  }
  function showDialError(c,e){
    const code=codeOf(e);
    clearTimeout(c.noticeTimer);
    if(code==='OFFLINE'){
      c.vpn=VPN.offline;
      c.notice=null;
      feedback(c);
      return;
    }
    if(code==='SIGNIN')c.vpn=VPN.signin;
    c.notice=DIAL_ERROR[code]||'저장 실패';
    feedback(c);
    c.noticeTimer=setTimeout(()=>{
      c.notice=null;
      if(!active(c))return;
      feedback(c);
      void refresh(c);
    },noticeMs);
    c.noticeTimer.unref?.();
  }
  function error(c,e){
    const code=codeOf(e);
    if(c.action===UUID.relay)showDialError(c,e);
    else if(c.action===UUID.toggle){setToggleState(c,0);keyTitle(c,KEY_ERROR[code]||'연결\n실패');}
    else if(c.action===UUID.traffic){c.trafficStatus=null;c.trafficSample=null;trafficCache=null;keyImage(c,renderTrafficKey({error:code}));}
    else if(c.action===UUID.credit)keyImage(c,renderCreditKey('—'));
    else if(c.action===UUID.server)keyImage(c,renderServerKey({name:code==='OFFLINE'?(c.keyName||'서버 없음'):(LABEL[code]||'요청 실패'),country:c.keyCountry||'전체',offline:code==='OFFLINE',error:true,wrap:code==='OFFLINE'&&Boolean(c.keyName)}));
  }
  async function refresh(c,force=false){
    if(!active(c)||c.changing)return;
    if(c.refreshing){if(!force)return;await c.refreshing.catch(()=>{});if(!active(c)||c.changing)return;}
    const run=(async()=>{
      const s=await (c.action===UUID.credit?api.status():getState());
      if(!active(c)||c.changing)return;
      if(!s.isSignedIn){
        if(c.action===UUID.relay){c.vpn=VPN.signin;c.statusProgress=null;feedback(c);return;}
        throw new Fault('SIGNIN');
      }
      if(c.action===UUID.traffic){await refreshTraffic(c,s,force);return;}
      if(c.action===UUID.credit){
        const u=await api.user(s,CREDIT_QUERY);
        if(active(c))keyImage(c,renderCreditKey(creditAmount(u.payCredits,u.payCurrency)));
        return;
      }
      const view=await observeCore(s);
      if(!active(c)||c.changing)return;
      if(c.action===UUID.toggle){
        setToggleState(c,!coreTransition&&view.vpn===VPN.on?1:0);
        keyTitle(c,view.vpn===VPN.wait?(view.percent===null?'연결중':view.percent+'%'):'');
        return;
      }
      // Keep the VPN label fresh even when the separate central lookup is slow.
      if(c.action===UUID.relay&&c.applied!==undefined&&view.vpn!==VPN.on){
        c.vpn=view.vpn;
        c.statusProgress=view.vpn===VPN.wait&&view.percent!==null?'연결 '+view.percent+'%':null;
        feedback(c);
      }
      const wantsTraffic=view.vpn===VPN.on&&!coreTransition&&[...contexts.values()].some(peer=>
        peer.action===UUID.relay&&!peer.changing&&!peer.notice&&!peer.progress&&
        (peer.applied===undefined||peer.vpn!==VPN.on||dialMayPoll(peer)));
      const f=await getData(s,view,force,wantsTraffic);
      if(!active(c)||c.changing)return;
      const rows=relays(f.user,f.rtts), {target}=selected(s,f.user), sid=Number(target?.confSidfrom??-1);
      for(const peer of contexts.values()){
        if(peer.action===UUID.relay||peer.action===UUID.server)renderSnapshot(peer,view,rows,target,sid);
      }
      if(c.action===UUID.relay&&view.vpn===VPN.on)await refreshDialTraffic(c,s,f);
    })();
    c.refreshing=run;
    try{await run;}catch(e){if(active(c)&&!c.changing){
      if(c.action!==UUID.relay)error(c,e);
      else{
        if(codeOf(e)==='OFFLINE')c.vpn=VPN.offline;
        if(codeOf(e)==='SIGNIN')c.vpn=VPN.signin;
        feedback(c);
      }
    }}finally{if(c.refreshing===run)c.refreshing=null;}
  }
  function sleep(c,ms){
    if(!active(c))return Promise.resolve();
    return new Promise(resolve=>{const t=setTimeout(()=>{c.sleeps.delete(t);resolve();},ms);c.sleeps.set(t,resolve);});
  }
  function renderCore(c,start,s,percent=0){
    if(c.action===UUID.relay){
      c.vpn=s?(start?VPN.on:VPN.off):VPN.wait;
      c.progress=s?null:start?'연결 '+percent+'%':'해제 중';
      c.statusProgress=null;
      if(s&&start)followRelay(c,c.applied);
      feedback(c);
    }else{
      setToggleState(c,s&&start?1:0);
      keyTitle(c,s?'':start?percent+'%':'');
    }
  }
  const startCore=c=>transitionCore(c,true), stopCore=c=>transitionCore(c,false);
  async function transitionCore(c,start){
    coreTransition=true;
    try{await runCoreTransition(c,start);}finally{coreTransition=false;}
  }
  async function runCoreTransition(c,start){
    renderCore(c,start);
    const r=await api.local('/do/mudfish/'+(start?'start':'stop'),'POST');
    if(!(start?[200,201]:[200]).includes(Number(r?.status)))throw new Fault('REJECT');
    startUnconfirmed=start;
    const until=now()+waitMs;
    let percent=0;
    while(active(c)&&now()<until){
      await sleep(c,Math.min(pollMs,Math.max(0,until-now())));
      if(!active(c))return;
      const remaining=until-now();
      if(remaining<=0)break;
      let timer;
      const [s2,progress]=await Promise.race([
        Promise.all([api.status(),start?getProgress():null]),
        new Promise(resolve=>{
          timer=setTimeout(()=>resolve([]),remaining);
          c.sleeps.set(timer,()=>resolve([]));
        })
      ]).finally(()=>{clearTimeout(timer);c.sleeps.delete(timer);});
      if(!active(c))return;
      if(!s2)break;
      if(!s2.isSignedIn)throw new Fault('SIGNIN');
      const sample=progressPercent(progress);
      if(start?coreOn(s2)&&sample===100:!s2.core_running){
        startUnconfirmed=false;renderCore(c,start,s2);return;
      }
      percent=sample??percent;
      renderCore(c,start,null,percent);
    }
    if(active(c)){
      if(c.action===UUID.relay)throw new Fault('TIME');
      keyTitle(c,'연결\n실패');
    }
  }
  async function toggle(c){
    const s=await api.status();
    if(!active(c))return;
    if(!s.isSignedIn)throw new Fault('SIGNIN');
    await (s.core_running?stopCore(c):startCore(c));
  }
  function disposeContext(c){
    if(!c)return;
    clearInterval(c.timer);clearTimeout(c.noticeTimer);
    for(const [t,done] of c.sleeps){clearTimeout(t);done();}
    c.sleeps.clear();
    if(contexts.get(c.id)===c)contexts.delete(c.id);
  }


  async function dialPress(c,sid){
    const s=await api.status();
    if(!active(c))return;
    c.vpn=vpnBadge(s);
    if(!s.isSignedIn)throw new Fault('SIGNIN');
    if(s.fullvpn_enabled)throw new Fault('FULL');
    const u=await api.user(s);
    if(!active(c))return;
    if(Number(u.progConf?.mudfishFullvpnSid)>0)throw new Fault('FULL');
    if(!relays(u,[]).some(x=>x.sid===sid))throw new Fault('NODE');
    const {simple,target}=selected(s,u);
    if(!target)throw new Fault('NOITEM');
    if(!validId(target.adnmode)||Number(target.adnmode)!==0)throw new Fault('MODE');
    c.applied=Number(target.confSidfrom??-1);
    if(c.applied===sid){
      await (s.core_running?stopCore(c):startCore(c));
      return;
    }
    const common={sidFrom:sid,adnSidFrom:-1,adnSidTo:-1};
    let savedCentrally=false;
    const check=r=>{if(Number(r?.status)!==200)throw new Fault('REJECT');};
    // The launcher treats these history writes as optional. Neither a non-JSON response
    // nor a transport failure should block the central save or the route refresh.
    async function record(path,body){try{await api.local(path,'POST',body);}catch{/* Best effort only. */}}
    c.progress='적용 중';
    feedback(c);
    try{
      if(simple){
        const body={adnMode:0,...common};
        check(await api.central(s,'/simple/conf',body));savedCentrally=true;
        await record('/do/db/simple_conf',body);
      }else{
        if(!validId(target.iid)||Number(target.iid)<=0)throw new Fault('NOITEM');
        const iid=Number(target.iid);
        const {item}=await api.user(s,ITEM_QUERY,{iid});
        if(!item||Number(item.iid)!==iid||!enabled(item.active))throw new Fault('NOITEM');
        if(!validId(item.adnmode)||Number(item.adnmode)!==0)throw new Fault('MODE');
        if(!validId(item.destinationRid)||item.autorefresh===null||item.autorefresh===undefined)throw new Fault('RESPONSE');
        if(!active(c))return;
        const body={iid,active:item.active,adnmode:0,autorefresh:item.autorefresh,destinationRid:item.destinationRid,...common};
        await record('/do/db/item_conf',body);
        if(!active(c))return;
        check(await api.central(s,'/item/conf',body));savedCentrally=true;
      }
      data.stamp=-Infinity;
      c.trafficView=null;c.trafficSample=null;
      c.applied=sid;
      if(!active(c))return;
      if(s.core_running){
        try{
          const r=await api.local(ROUTE_REFRESH);
          if(r?.status!==undefined)check(r);
          c.progress=null;
        }catch{
          // The central selection is saved. Let the next status read report routing.
          c.routePending=true;
          c.vpn=VPN.wait;
        }
        feedback(c);
      }else{
        try{await startCore(c);}catch(e){if(codeOf(e)!=='TIME')c.vpn=vpnBadge(s);throw e;}
      }
    }catch(e){
      if(savedCentrally){data.stamp=-Infinity;if(codeOf(e)!=='TIME')throw new Fault('PARTIAL');}
      throw e;
    }
  }
  async function mutate(c,fn){
    if(c.changing)return;
    const dial=c.action===UUID.relay;
    if(busy){if(dial)showDialError(c,new Fault('BUSY'));return;}
    busy=true;c.changing=true;
    if(dial){clearTimeout(c.noticeTimer);c.notice=null;c.progress=null;}
    const before=c.vpn;
    try{await fn();}catch(e){
      if(active(c)){
        if(dial){c.progress=null;if(c.vpn===VPN.wait&&before!==VPN.wait&&!(codeOf(e)==='TIME'&&startUnconfirmed))c.vpn=before;}
        error(c,e);
      }
    }finally{busy=false;c.changing=false;}
  }
  function pi(c){
    const countries=now()<publicUntil?publicCountries:countryCatalog(data.user?.staticNodes).countries;
    if(active(c))send({event:'sendToPropertyInspector',context:c.id,action:c.action,payload:{settings:c.settings,countries}});
  }
  function refreshCountries(){
    if(countriesJob)return countriesJob;
    if(now()<publicUntil||now()<retryCountriesAt)return;
    countriesJob=(async()=>{
      try{
        const result=await api.publicNodes();
        const {countries,found}=countryCatalog(result?.staticnodes);
        if(!found)throw new Fault('RESPONSE');
        publicCountries=countries;
        publicUntil=now()+COUNTRY_TTL_MS;
      }catch{
        retryCountriesAt=now()+60000;
      }
    })().finally(()=>{countriesJob=null;});
    return countriesJob;
  }
  async function openPi(c){
    c.piOpen=true;
    emit(c,'getSettings');
    pi(c);
    const pending=refreshCountries();
    if(pending){await pending;if(c.piOpen)pi(c);}
  }
  function updateSettings(c,value){
    const next=settings({...c.settings,...value});
    if(next.country!==c.settings.country||next.preferred!==c.settings.preferred)c.pinnedSid=undefined;
    c.settings=next;
  }
  function save(c,value){
    updateSettings(c,value);
    emit(c,'setSettings',c.settings);
    feedback(c);pi(c);
  }
  async function handle(msg){
    const id=msg.context, action=msg.action, payload=msg.payload??{};
    if(typeof id!=='string'||disposed)return;
    let c=contexts.get(id);
    if(msg.event==='willAppear'){
      if(!Object.values(UUID).includes(action))return;
      if(c)disposeContext(c);
      c={id,action,settings:settings(payload.settings),nodes:[],sleeps:new Map(),vpn:VPN.offline};
      contexts.set(id,c);
      if(timers){c.timer=setInterval(()=>{void refresh(c);},action===UUID.traffic?TRAFFIC_POLL_MS:action===UUID.credit?60000:action===UUID.relay||action===UUID.server?RELAY_POLL_MS:3000);c.timer.unref?.();}
      if(action===UUID.relay){
        emit(c,'setTriggerDescription',RELAY_TRIGGERS);
        emit(c,'getSettings');
      }
      await refresh(c);return;
    }
    if(msg.event==='willDisappear'){disposeContext(c);return;}
    if(!c||action&&action!==c.action)return;
    if(msg.event==='keyDown'&&c.action===UUID.toggle){await mutate(c,()=>toggle(c));return;}
    if(msg.event==='keyDown'&&(c.action===UUID.server||c.action===UUID.credit||c.action===UUID.traffic)){await refresh(c,true);return;}
    if(msg.event==='keyUp'||msg.event==='dialUp')return;
    if(c.action!==UUID.relay)return;
    if(msg.event==='didReceiveSettings'){
      updateSettings(c,payload.settings);feedback(c);pi(c);return;
    }
    if(msg.event==='propertyInspectorDidAppear'){await openPi(c);return;}
    if(msg.event==='propertyInspectorDidDisappear'){c.piOpen=false;return;}
    if(msg.event==='sendToPlugin'){
      if(payload.type==='settings'&&payload.settings&&typeof payload.settings==='object'){
        const patch={};
        for(const key of ['sort','preferred','country'])if(Object.hasOwn(payload.settings,key))patch[key]=payload.settings[key];
        save(c,patch);
      }else if(payload.type==='ready')await openPi(c);
      return;
    }
    if(c.changing)return;
    if(msg.event==='dialRotate'){
      const ticks=Number(payload.ticks);
      if(!Number.isInteger(ticks)||!ticks)return;
      const rows=choices(c.nodes,c.settings);
      const index=rows.findIndex(n=>n.sid===c.preview);
      c.lastRotate=now();c.pinnedSid=undefined;
      if(rows.length){
        const next=(index<0?(ticks>0?-1:0):index)+ticks;
        c.preview=rows[(next%rows.length+rows.length)%rows.length].sid;
      }
      feedback(c);return;
    }
    if(msg.event==='dialDown'||(msg.event==='touchTap'&&!payload.hold)){await mutate(c,()=>dialPress(c,c.preview));}
  }
  const close=()=>{disposed=true;for(const c of contexts.values())disposeContext(c);};
  return {handle,close};
}
function options(args){
  const values={};
  for(let i=0;i+1<args.length;i+=2)values[args[i]]=args[i+1];
  const port=Number(values['-port']), uuid=values['-pluginUUID'], event=values['-registerEvent'];
  if(!Number.isInteger(port)||port<=0||port>65535||!uuid||event!=='registerPlugin')throw new Error('SDK launch flags');
  return {port,uuid,event};
}
async function main(opts,api){
  let plugin, conn;
  conn=await socket(opts.port,msg=>{if(plugin)void plugin.handle(msg).catch(()=>{});},()=>plugin?.close());
  plugin=createPlugin({send:conn.send,api});
  conn.send({event:opts.event,uuid:opts.uuid});
  return {close:()=>{plugin.close();conn.close();}};
}
if(require.main===module) Promise.resolve().then(()=>main(options(process.argv.slice(2)))).catch(()=>{
  process.stderr.write('Mudfish VPN: Stream Deck 연결 실패\n');process.exitCode=1;
});
module.exports={trafficDevice,trafficTotal,trafficRate,trafficRtt,trafficEstimate,renderTrafficKey,makeApi,createPlugin,nodeLocation,relays,choices,settings,options,main,renderDial,dialServerName,dialPayload,renderCreditKey,renderServerKey,countryCatalog,countryName,badgeCountry};


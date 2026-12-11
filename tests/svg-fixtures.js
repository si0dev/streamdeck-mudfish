'use strict';
const {renderDial,dialPayload,dialServerName,nodeLocation,renderServerKey,renderCreditKey,renderTrafficKey}=require('../com.hanamehalio.mudfishvpn.sdPlugin/bin/plugin.js');
const fixtures=[
  {vpn:'연결됨',apply:'적용됨',server:dialServerName(nodeLocation('JP Asia (Tokyo - RansomIT 5)')),rtt:28,country:'일본',estimate:'예상 -12원',down:'128 KB/s',up:'24 KB/s'},
  {vpn:'연결중',apply:'연결 45%',server:dialServerName(nodeLocation('JP Asia (Tokyo - G-Core Labs 3)')),rtt:173,country:'일본'},
  {vpn:'미실행',apply:'런처 미실행',server:dialServerName(nodeLocation('KR Asia (S. Korea - KT06 IDC)')),country:'한국'},
  {vpn:'연결됨',apply:'선택',server:{value:"A&B <C> \"D\" 'E'",size:18},rtt:300,country:'전체'},
  {vpn:'미실행',apply:'런처 미실행',server:{value:'서버 없음',size:26},country:'한국'},
  {vpn:'연결됨',apply:'선택',server:dialServerName(nodeLocation('KR Asia (S. Korea - GNJ IDC) 10')),rtt:12,country:'한국'},
  {vpn:'연결됨',apply:'적용됨',server:dialServerName(nodeLocation('KR Asia (S. Korea - GNJ IDC) 10')),rtt:2799,country:'한국',estimate:'예상 -$1,234,567.89',down:'1023 MB/s',up:'999.9 MB/s'},
  {vpn:'연결됨',apply:'적용됨',server:dialServerName(nodeLocation('JP Asia (Tokyo - WWWWWWWWWWWW)')),estimate:'무료 VPN',down:'1.2 MB/s',up:'512 B/s'},
  {vpn:'연결됨',apply:'적용됨',server:{value:'서버 없음',size:26},estimate:'정액제'}
];
const dial=fixtures.map((s,i)=>({sample:'dial'+(i+1),svg:renderDial(s),width:200,height:100}));
const serverInput=[
  {name:'KT06 IDC',country:'한국',rtt:12},{name:'Tokyo · RansomIT 5',country:'일본',rtt:112},
  {name:'서버 없음',country:'전체',offline:true},{name:`A&B <C> "D" 'E'`,country:'전체',rtt:300}
];
const server=serverInput.map((s,i)=>({sample:'server'+(i+1),svg:renderServerKey(s),width:144,height:144}));
const credits=['3,420원','1,234,567원','—',`A&<>"'`].map((value,i)=>({sample:'credit'+(i+1),svg:renderCreditKey(value),width:144,height:144}));
const trafficInput=[
  {vpn:'연결됨',rtt:28,total:'15.5 MB',down:'128 KB/s',up:'24 KB/s',estimate:'예상 -12원'},
  {vpn:'미연결'},{error:'OFFLINE'},
  {vpn:'연결중',total:'15.5 MB',estimate:'예상 -12원'},
  {vpn:'연결됨',rtt:2799,total:'999.9 GB',down:'999 B/s',up:'999.9 MB/s',estimate:'예상 -$1,232.44'},
  {error:'MODE'},
  {vpn:'연결됨'},
  {vpn:'연결됨',rtt:12,total:'2.0 MB',down:'1.2 MB/s',up:'512 B/s',estimate:'무료 VPN'}
];
const traffic=trafficInput.map((s,i)=>({sample:'traffic'+(i+1),svg:renderTrafficKey(s),width:144,height:144}));
console.log(JSON.stringify([...dial,...server,...credits,...traffic].map(s=>({...s,...dialPayload(s.svg)}))));


'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{test}=require('node:test');
test('property inspector boot, register and submit without CDN or installed package',()=>{
  const ui=fs.readFileSync(path.resolve(__dirname,'../com.hanamehalio.mudfishvpn.sdPlugin/pi/dial.html'),'utf8');
  assert.doesNotMatch(ui,/<legend>글자 크기|name="size"/);
  const content=/<script>([\s\S]*?)<\/script>/.exec(ui)[1];
  const make=(value,checked=false)=>({value,checked,handlers:{},addEventListener(e,f){this.handlers[e]=f;}});
  const output=make(''),field=make(''),provider=make('provider',true),ping=make('ping');let mock;
  const document={getElementById:n=>n==='preferred'?field:output,querySelectorAll:()=>[provider,ping],activeElement:null};
  class WebSocket{
    static OPEN=1;
    constructor(url){this.url=url;this.readyState=1;this.sent=[];mock=this;}
    send(raw){this.sent.push(JSON.parse(raw));}
  }
  const env=vm.createContext({document,WebSocket,setTimeout,clearTimeout});
  vm.runInContext(content,env);
  const action='com.hanamehalio.mudfishvpn.relay';
  env.connectElgatoStreamDeckSocket('1234','mock-pi','registerPropertyInspector','{}',JSON.stringify({action,payload:{settings:{sort:'ping',preferred:'KT'}}}));
  assert.equal(mock.url,'ws://127.0.0.1:1234');
  assert.equal(ping.checked,true);assert.equal(field.value,'KT');
  mock.onopen();
  assert.deepEqual(mock.sent[0],{event:'registerPropertyInspector',uuid:'mock-pi'});
  assert.deepEqual(mock.sent[1],{event:'sendToPlugin',action,context:'mock-pi',payload:{type:'ready'}});
  ping.checked=false;provider.checked=true;field.value='AWS, SKB';field.handlers.change();
  assert.deepEqual(mock.sent.at(-1).payload,{type:'settings',settings:{sort:'provider',preferred:'AWS, SKB'}});
  mock.onmessage({data:JSON.stringify({event:'sendToPropertyInspector',payload:{settings:{sort:'ping',preferred:'AWS'}}})});
  assert.equal(field.value,'AWS');assert.equal(ping.checked,true);
  document.activeElement=field;field.value='typing';
  mock.onmessage({data:JSON.stringify({event:'didReceiveSettings',payload:{settings:{sort:'ping',preferred:'old',size:'large'}}})});
  assert.equal(field.value,'typing');
  field.handlers.change();assert.equal(Object.hasOwn(mock.sent.at(-1).payload.settings,'size'),false);
  mock.onclose();
});


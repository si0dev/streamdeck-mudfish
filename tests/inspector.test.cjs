
'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{test}=require('node:test');
test('property inspector boot, register and submit without CDN or installed package',()=>{
  const ui=fs.readFileSync(path.resolve(__dirname,'../com.hanamehalio.mudfishvpn.sdPlugin/pi/dial.html'),'utf8');
  assert.doesNotMatch(ui,/<legend>글자 크기|name="size"/);
  const content=/<script>([\s\S]*?)<\/script>/.exec(ui)[1];
  const make=(value,checked=false)=>({value,checked,handlers:{},addEventListener(e,f){this.handlers[e]=f;}});
  const output=make(''),field=make(''),provider=make('provider',true),ping=make('ping'),country=make('KR');let mock;
  class Option{constructor(textContent,value){Object.assign(this,{textContent,value});}}
  country.options=[new Option('전체','ALL'),new Option('한국 (KR)','KR'),new Option('일본 (JP)','JP')];
  country.dataset={};country.replaceChildren=(...options)=>{country.options=options;};
  const document={getElementById:n=>n==='preferred'?field:n==='country'?country:output,querySelectorAll:()=>[provider,ping],activeElement:null};
  class WebSocket{
    static OPEN=1;
    constructor(url){this.url=url;this.readyState=1;this.sent=[];mock=this;}
    send(raw){this.sent.push(JSON.parse(raw));}
  }
  const env=vm.createContext({document,WebSocket,Option,setTimeout,clearTimeout});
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
  mock.onmessage({data:JSON.stringify({event:'sendToPropertyInspector',payload:{settings:{sort:'ping',preferred:'AWS',country:'DE'},countries:[{code:'ALL',name:'전체'},{code:'KR',name:'한국'},{code:'JP',name:'일본'},{code:'DE',name:'독일'}]}})});
  assert.equal(field.value,'AWS');assert.equal(ping.checked,true);
  assert.equal(country.value,'DE');
  assert.deepEqual(country.options.map(o=>[o.value,o.textContent]),[['ALL','전체'],['KR','한국 (KR)'],['JP','일본 (JP)'],['DE','독일 (DE)']]);
  country.value='JP';country.handlers.change();
  assert.deepEqual(mock.sent.at(-1).payload,{type:'settings',settings:{country:'JP'}});
  document.activeElement=field;field.value='typing';
  mock.onmessage({data:JSON.stringify({event:'didReceiveSettings',payload:{settings:{sort:'ping',preferred:'old',size:'large',country:'DE'}}})});
  assert.equal(field.value,'typing');assert.equal(country.value,'DE');
  field.handlers.change();assert.equal(Object.hasOwn(mock.sent.at(-1).payload.settings,'size'),false);
  mock.onclose();
});


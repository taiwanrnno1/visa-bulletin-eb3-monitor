import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../../' + path,import.meta.url),'utf8');
const app = read('web/app.js');
const html = read('web/index.html');
const snapshot = JSON.parse(read('visa_bulletin_state.json'));
const field = 'eb3_all_chargeability_final_action_date';

function harness() {
  const node = () => ({
    dataset:{}, parentElement:{dataset:{}}, value:'', textContent:'', children:[],
    getAttribute(k){return this[k];}, setAttribute(k,v){this[k]=v;}, querySelector(){return this;},
    append(child){this.children.push(child);}, replaceChildren(...children){this.children=children;},
    insertRow(){const row=node();this.append(row);return row;}, insertCell(){return node();}
  });
  const nodes = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],node()]));
  nodes.flight.src = html.match(/id="flight"[^>]*src="([^"]+)"/)[1];
  nodes.flight.srcset = html.match(/id="flight"[^>]*srcset="([^"]+)"/)[1];
  const saved = new Map();
  const ctx = vm.createContext({
    document:{getElementById:id=>nodes[id],createElement:node,createElementNS:node,
      body:node(),documentElement:{classList:{toggle(){}}},querySelectorAll:()=>[],addEventListener(){}},
    window:{setInterval(){},addEventListener(){}},navigator:{},setTimeout:()=>1,clearTimeout(){},
    localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
    snapshot:structuredClone(snapshot)
  });
  const run = code => vm.runInContext(code,ctx);
  run(app.replace(/start\(\);\s*$/, ''));
  return {run,nodes,saved,ctx};
}

test('dashboard uses only known DOM elements and official links', () => {
  const {run,nodes}=harness();
  for(const [,id] of app.matchAll(/\$\("([^"]+)"\)/g)) assert.ok(nodes[id],id);
  assert.ok(run('validSnapshot(snapshot)'));
  assert.equal(run('validSnapshot({...snapshot,history:[]})'),false);
  assert.equal(run('validSnapshot({...snapshot,source_url:"https://example.com/"})'),false);
  assert.doesNotMatch(app,/save-device|appReceiptNum|innerHTML/);
});

test('publication is independent of checking time and unknown dates stay unknown', () => {
  const {run} = harness();
  assert.match(run('publication({published_on:"2026-12-22"})'), /2026 年 12 月 22 日公告/);
  assert.match(run('publication({checked_at:"2026-12-22T23:00:00Z"})'), /待確認/);
  assert.match(run('publication({published_on:"2026-02-29"})'), /待確認/);
  assert.equal(run('movement("15JUN24","15AUG24")'), '前進 61 天');
  assert.equal(run('movement("01SEP24","15MAY24")'), '倒退 109 天');
  assert.equal(run('movement("C","U")'), 'C → U');
});

test('history selection, stale warning, PD edges, local opt-in, clear and public share', () => {
  const {run,nodes,saved,ctx} = harness();
  run('refresh=async()=>{}; start()');
  ctx.snapshot.checked_at=new Date().toISOString();
  ctx.snapshot[field]=ctx.snapshot.history.at(-1)[field]='15AUG24';
  run('render(snapshot,true,snapshot)');
  assert.equal(nodes.noticeText.hidden,true);
  assert.equal(nodes.historyRows.children.length,12);
  for(const size of [6,24]) {
    run('state.range='+size+';renderHistory()');
    assert.equal(nodes.historyRows.children.length,Math.min(size,snapshot.history.length));
    nodes.historySlider.value = '0'; nodes.historySlider.oninput();
    assert.match(nodes.historyPoint.textContent,new RegExp(nodes.chartStart.textContent));
  }
  for(const [value,expected] of [['14AUG24',/早於截止日 1 天/],['15AUG24',/相同/],['2024-08-16',/晚於截止日 1 天/],['31FEB24',/有效日期/]]) {
    nodes.pdInput.value=value; nodes.pdInput.oninput();
    assert.match(nodes.progressBadge.textContent,expected);
  }
  nodes.pdInput.value='2024-07-26';
  nodes.receiptInput.value='IOE1234567890';
  nodes.receiptInput.oninput();
  assert.equal(saved.size,1);
  const event={preventDefault(){}};
  let modalOpened = false;
  nodes.pdModal.showModal = () => { modalOpened = true; };
  nodes.pdForm.onsubmit(event); nodes.caseForm.onsubmit(event);
  assert.ok(modalOpened);
  assert.match(nodes.pdModalText.textContent,/早於截止日 20 天/);
  assert.match(nodes.gapDays.textContent,/20 天/);
  assert.match(html,/assets\/news-title\.png/);
  assert.match(html,/class="ecg-window"/);
  assert.equal(saved.size,3);
  run('render(snapshot,false,snapshot)');
  assert.equal(nodes.noticeText.hidden,false);
  assert.match(nodes.sharePreview.textContent,/備存/);
  assert.doesNotMatch(nodes.sharePreview.textContent,/IOE1234567890|2024-07-26/);
  nodes.clearPd.onclick(); nodes.clearReceipt.onclick();
  assert.equal(saved.size,1);
  assert.equal(nodes.receiptInput.value,'');
});

test('Christmas expires at midnight in Taiwan and does not recur',()=>{
  const {run,nodes}=harness();
  run('seasonalTheme(new Date("2026-12-26T15:59:59Z"))');
  assert.match(nodes.flight.src,/christmas/);
  run('seasonalTheme(new Date("2026-12-26T16:00:00Z"))');
  assert.equal(nodes.flight.src,"../assets/hemi-plane-main.png");
  run('seasonalTheme(new Date("2027-12-25T02:00:00Z"))');
  assert.equal(run("state.theme"),null);
});


test('the classic homepage retains the original artwork, sections and PD dialog',()=>{
  const anchors=['assets/hemi-plane-main.png','assets/news-title.png','class="snapshot"',
    'class="ecg-window"','id="pdForm"','id="shareCard"','id="caseForm"',
    'id="historyChart"','id="pdModal"','assets/heimi-accountant-modal.png'];
  let position=-1;
  for (const anchor of anchors) {
    assert.ok(html.indexOf(anchor)>position,anchor);
    position=html.indexOf(anchor);
  }
});

test('each approved season only swaps classic artwork and decoration, then fully restores',()=>{
  const {run,nodes,ctx,saved}=harness();
  const windows=run('seasons').slice().sort((a,b)=>a.start-b.start);
  let lastEnd=-Infinity;
  run('seasonalTheme(new Date(0));render(snapshot,false,snapshot)');
  const classic=nodes.sharePreview.textContent;
  const plane=nodes.flight;
  const date=nodes.rawDate.textContent;
  assert.equal(plane.src,'../assets/hemi-plane-main.png');
  nodes.pdInput.value='2024-08-01';
  nodes.receiptInput.value='IOE1234567890';
  nodes.historySlider.value='0';
  nodes.historySlider.oninput();
  const selected=nodes.historyPoint.textContent;
  for (const s of windows) {
    assert.ok(Number.isFinite(s.start) && Number.isFinite(s.end) && lastEnd<=s.start && s.start<s.end);
    lastEnd=s.end;
    ctx.s=s;
    run('seasonalTheme(new Date(s.start))');
    assert.equal(run('state.theme === s'),true);
    assert.equal(plane.src,s.flight || '../assets/hemi-plane-main.png');
    if (s.wish) assert.ok(nodes.sharePreview.textContent.includes(s.wish));
    if (s.flight) {
      assert.match(s.flight,/^\.\.\/assets\/[\w.-]+\.(webp|png)$/);
      assert.ok(readFileSync(new URL('../../web/'+s.flight,import.meta.url)).length>0);
    }
    run('seasonalTheme(new Date(s.end-1))');
    assert.equal(run('state.theme === s'),true);
    run('seasonalTheme(new Date(s.end))');
    assert.equal(run('state.theme === s'),false);
    if (windows.some(next=>next.start===s.end)) run('seasonalTheme(new Date(0))');
    assert.equal(plane.src,'../assets/hemi-plane-main.png');
    assert.equal(nodes.sharePreview.textContent,classic);
    assert.equal(nodes.historyPoint.textContent,selected);
    assert.equal(nodes.rawDate.textContent,date);
    assert.equal(nodes.pdInput.value,'2024-08-01');
    assert.equal(nodes.receiptInput.value,'IOE1234567890');
    assert.equal(saved.size,0);
  }
});

test('open and resumed tabs switch at Taiwan boundaries, including a missing image',()=>{
  const {run,nodes,ctx}=harness();
  let ms=Date.parse('2026-12-19T15:59:59.500Z');
  ctx.Date=class extends Date {
    constructor(...args){super(...(args.length ? args : [ms]));}
    static now(){return ms;}
  };
  const events={};
  ctx.document.addEventListener=ctx.window.addEventListener=(name,handler)=>events[name]=handler;
  let timer;
  ctx.setTimeout=(fn,delay)=>{timer={fn,delay};return 1;};
  ctx.clearTimeout=()=>{timer=null;};
  run('refresh=async()=>{};start()');
  assert.equal(timer.delay,500);
  ms+=500;timer.fn();
  assert.match(nodes.flight.src,/christmas/);
  nodes.flight.onerror();
  assert.equal(nodes.flight.src,'../assets/hemi-plane-main.png');
  ms=Date.parse('2026-12-26T15:59:59.999Z');
  events.pageshow();
  assert.equal(timer.delay,1);
  ms++;timer.fn();
  assert.equal(run('state.theme'),null);
  ms-=1000;events.pageshow();
  assert.match(nodes.flight.src,/christmas/);
  ms+=60000;events.visibilitychange();
  assert.equal(nodes.flight.src,'../assets/hemi-plane-main.png');
  assert.equal(run('state.theme'),null);
});

test('no network never claims no change, static backup cannot outrank fresh cloud',async()=>{
  const {run,nodes,ctx}=harness();
  await run('getJSON=async()=>{throw Error()};refresh()');
  assert.match(nodes.connectionStatus.textContent,/無法取得/);
  ctx.cloud = structuredClone(snapshot);
  ctx.cloud.checked_at = new Date().toISOString();
  await run('getJSON=async url=>url.includes("api/status")?{ok:true,state:cloud,stale:false}:snapshot;refresh()');
  assert.equal(nodes.noticeText.hidden,true);
  await run('getJSON=async()=>{throw Error()};refresh()');
  assert.equal(nodes.noticeText.hidden,false);
  assert.equal(nodes.rawDate.textContent,ctx.cloud[field]);
});

test('mocked push opt-in sends only a subscription, cancellation does not re-register',async()=>{
  const {run,nodes,ctx}=harness();
  let sub = null, posts = [];
  const pushManager = {
    getSubscription:async()=>sub,
    async subscribe({applicationServerKey}){
      assert.equal(applicationServerKey.length, 3);
      sub = { toJSON:()=>({endpoint:"fixture"}), unsubscribe:async()=>{ sub=null;return true; } };
      return sub;
    }
  };
  ctx.atob=atob;
  ctx.AbortController=AbortController;
  ctx.window.Notification=ctx.Notification={permission:"granted"};
  ctx.window.PushManager={};
  ctx.navigator.serviceWorker={
    ready:Promise.resolve({pushManager}),register:async()=>{},getRegistration:async()=>({pushManager})
  };
  ctx.fetch=async(url,opts)=>{
    if(opts.method==='POST') posts.push(JSON.parse(opts.body));
    return {ok:true,json:async()=>({ok:true,publicKey:"YWJj"})};
  };
  nodes.enableNotifications.textContent='開啟通知';
  nodes.pdInput.value='2024-01-14';
  nodes.receiptInput.value='EAC1234567890';
  await run('toggleNotifications()');
  assert.deepEqual(posts,[{subscription:{endpoint:'fixture'}}]);
  assert.equal(nodes.enableNotifications.textContent,'取消通知');
  await run('toggleNotifications()');
  assert.equal(sub,null);
  assert.equal(nodes.enableNotifications.textContent,'開啟通知');
  assert.equal(posts.length,1);
});

test('TW to USA flight artwork restores its responsive source and never substitutes preview data', () => {
  const {run,nodes} = harness();
  assert.equal((html.match(/<b>TW<\/b>.*?<b>USA<\/b>/g) || []).length, 2);
  const flight = read('web/flight.js');
  assert.match(flight,/TW → USA/);
  assert.doesNotMatch(html+flight+read('web/flight.css'),/JFK|TPE|紐約|歷史試看|savedSnapshot/);
  assert.doesNotMatch(flight,/receiptInput|pdInput|localStorage/);
  const normal = html.match(/id="flight"[^>]*srcset="([^"]+)"/)[1];
  assert.ok(readFileSync(new URL('../../web/'+normal,import.meta.url)).length);
  run('seasonalTheme(new Date(seasons[0].start))');
  assert.equal(nodes.flight.srcset,"");
  run('seasonalTheme(new Date(seasons[0].end))');
  assert.equal(nodes.flight.srcset,normal);
});

test('date comparison clears with PD and only celebrates an earlier date', () => {
  const {run,nodes,ctx} = harness();
  ctx.snapshot.history.at(-1)[field] = "15AUG24";
  run("render(snapshot,false,snapshot)");
  assert.equal(nodes.distance.hidden,true);
  for (const [day,ready] of [["14AUG24","yes"],["15AUG24","no"],["16AUG24","no"]]) {
    nodes.pdInput.value = day;
    run('renderPd()');
    assert.equal(ctx.document.body.dataset.ready,ready);
    assert.equal(nodes.distance.hidden,false);
  }
  nodes.pdInput.value = "";
  run('renderPd()');
  assert.equal(nodes.distance.hidden,true);
  assert.equal(nodes.from.textContent + nodes.to.textContent,"");
});

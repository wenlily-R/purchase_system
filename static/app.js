
const API='/api'; let ME={};
// V11.55: 防重复提交锁 — 提交类请求(POST/无noDup标记)1.5秒内只发一次, 杜绝"点一下没反应多点几下建了好几张单"
const __dupGuard=new Map();
// V11.134: 全局按钮即时反馈 — 请求发出瞬间提示"处理中", 返回后提示完成/失败
// (解决: 隧道慢时点击后无任何反馈, 用户以为按钮不灵敏反复点)
let __apiPending=0;
function __apiFeed(method){
  if(method==='GET')return;  // 查询类不打扰
  __apiPending++;
  toast('⏳ 处理中...');
}
function __apiDone(){
  if(__apiPending>0)__apiPending--;
  // 不主动隐藏 toast, 由调用方成功/失败提示接管
}
// V11.141: GET请求并发控制 — 同时最多3个在飞(免费隧道带宽窄, 6个列表同时拉会互相排队堵死)
let __getQueue=[],__getFlying=0;
const __GET_MAX=3;
function __getEnqueue(fn){
  return new Promise((res,rej)=>{
    __getQueue.push({fn,res,rej});
    __getPump();
  });
}
function __getPump(){
  while(__getFlying<__GET_MAX&&__getQueue.length){
    const {fn,res,rej}=__getQueue.shift();
    __getFlying++;
    fn().then(x=>{__getFlying--;__getPump();res(x)})
       .catch(e=>{__getFlying--;__getPump();rej(e)});
  }
}
async function api(url,opts={}){
  const method=(opts.method||'GET').toUpperCase();
  if(method!=='GET'&&!opts.noDup){
    const key=url+JSON.stringify(opts.body||'');
    const now=Date.now();
    const last=__dupGuard.get(key)||0;
    if(now-last<1500){return {dup:true,success:true,message:'操作已提交'}}  // 重复点击 → 静默按成功处理, 不重复创建
    __dupGuard.set(key,now);
  }
  // V11.150: GET列表缓存命中 → 秒回(不入队、不重复请求; 免费隧道慢时切页/刷新秒开)
  // V11.157d: opts.noCache=true 跳过缓存强制拉最新
  if(method==='GET'&&!opts.noCache&&!__CACHE_SKIP.some(s=>url.startsWith(s))){
    const _c=__cacheGet(url);if(_c!==null)return _c;
  }
  __apiFeed(method);
  // V11.140/V11.147: 请求超时控制 — 20秒无响应抛错; 计时从请求真正发出开始(排队等待不计时, 否则队列里等久了被误杀)
  const _do=async()=>{
    console.log('[DEBUG] api fetch:', API+url, opts.method||'GET');
    const ctl=new AbortController();
    const tm=setTimeout(()=>ctl.abort(),20000);
    try{
      const r=await fetch(API+url,{headers:{'Content-Type':'application/json'},...opts,credentials:'include',signal:ctl.signal});
      clearTimeout(tm);
      __apiDone();
      console.log('[DEBUG] api response status:', r.status);
      // V11.30: 只有真正的 401(会话失效)才跳登录页; 网络错误/服务端HTML错误页不跳(避免误登出)
      if(r.status==401){console.log('[DEBUG] 401, showLogin');showLogin();throw new Error('login')}
      const ct=r.headers.get('content-type')||'';
      if(!ct.includes('application/json')){
        if(r.status>=400){const e=new Error('服务暂时不可用('+r.status+')，请稍后刷新');e.soft=true;throw e}
        showLogin();throw new Error('not-json')
      }
      const j=await r.json();
      // V11.150: GET成功写缓存
      if(method==='GET'&&!__CACHE_SKIP.some(s=>url.startsWith(s)))__cacheSet(url,j);
      return j
    }catch(e){
      clearTimeout(tm);
      __apiDone();
      if(e.name==='AbortError'){const e2=new Error('请求超时(网络较慢)，请重试');e2.soft=true;throw e2}
      throw e
    }
  };
  // V11.141: GET排队限流, 非GET直接发
  if(method==='GET')return await __getEnqueue(_do);
  const res=await _do();
  // V11.150: 写操作成功后清空列表缓存(保证下次列表/详情拉的是最新数据)
  if(res&&res.success&&!res.dup)__cacheClear();
  return res;
}
function id(s){return document.getElementById(s)}
// V11.55: 轻提示(toast) — 不阻塞操作, 2.5秒自动消失, 替代alert做成功提示
function toast(msg){
  let t=id('__toast');
  if(!t){t=document.createElement('div');t.id='__toast';
    t.style.cssText='position:fixed;top:18px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.78);color:#fff;padding:8px 18px;border-radius:20px;font-size:12px;z-index:99999;transition:opacity .3s;pointer-events:none';
    document.body.appendChild(t)}
  t.textContent=msg;t.style.opacity='1';
  clearTimeout(t._tm);t._tm=setTimeout(()=>{t.style.opacity='0'},2500);
}
// V11.196: 工作台公告展示(置顶优先+最新; 后端已按范围/有效期过滤; 空→占位)
let _NT_CACHE=[];
async function loadNotices(){
  const dn=id('dashNotice');
  if(!dn)return;
  try{_NT_CACHE=await api('/notices',{noCache:true})}catch(e){_NT_CACHE=[]}
  if(!_NT_CACHE.length){
    dn.innerHTML=`<div class="notif-empty"><span class="ic">📢</span><span>暂无系统公告 — 系统运行正常，重要通知将在此发布</span></div>`;
    return;
  }
  dn.innerHTML=_NT_CACHE.slice(0,6).map((n,i)=>`
    <div style="display:flex;gap:8px;align-items:flex-start;padding:5px 2px;border-bottom:${i<Math.min(_NT_CACHE.length,6)-1?'1px dashed #e8edf4':'none'};cursor:pointer" onclick="showNoticeDetail(${n.id})" title="点击查看全文">
      ${n.pinned?`<span style="background:#ff5b4d;color:#fff;font-size:8px;padding:1px 5px;border-radius:3px;flex-shrink:0;margin-top:2px">置顶</span>`:`<span style="color:#d9a514;font-size:10px;flex-shrink:0;margin-top:1px">📢</span>`}
      <div style="flex:1;min-width:0">
        <div style="font-size:11px;font-weight:600;color:#16325c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(n.title)}</div>
        <div style="font-size:8px;color:#aab3c2;margin-top:1px">${esc(n.publisher||'')}${n.publish_at?' · '+(n.publish_at||'').slice(0,19):''}</div>
      </div>
    </div>`).join('');
}
function showNoticeDetail(id){
  const n=_NT_CACHE.find(x=>x.id===id);
  if(!n)return;
  // 内容安全: 只渲染允许的富文本(去除script/iframe等); 图片放行 /uploads/
  let safe=(n.content||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/<iframe[\s\S]*?<\/iframe>/gi,'').replace(/on\w+\s*=/gi,'');
  showDetail('📢 '+n.title,`<div style="font-size:10px;color:#888;margin-bottom:6px">发布人：${esc(n.publisher||'')} ｜ 发布时间：${esc((n.publish_at||n.created_at||'').slice(0,19))}${n.expire_at?` ｜ 有效期至：${esc((n.expire_at||'').slice(0,19))}`:''}</div>
    <div style="font-size:12px;line-height:1.8;color:#333;word-break:break-all">${safe||'（无正文）'}</div>`,
    `<button class="btn btn-o" onclick="closeMod()">关闭</button>`);
}
// V11.159: 顶部消息通知(铃铛+未读角标+下拉列表) — 复用 /api/notifications
async function loadNotif(){
  try{
    const r=await api('/notifications',{noCache:true});
    const list=r||[];
    const bd=id('notifBadge');
    if(bd){bd.textContent=list.length>99?'99+':list.length;bd.style.display=list.length?'block':'none'}
    const box=id('notifBox');
    if(box){
      box.innerHTML=list.length
        ? `<div style="padding:8px 12px;border-bottom:1px solid #eef1f5;display:flex;justify-content:space-between;align-items:center"><b style="font-size:11px">🔔 消息通知</b><button class="btn btn-o btn-sm" onclick="readAllNotif()">全部已读</button></div>`
          + list.map(n=>`<div class="notif-item" ${n.biz_type&&n.biz_id?`onclick="jumpAlert('${n.biz_type}',${n.biz_id})"`:''} title="${n.biz_type&&n.biz_id?'点击跳转对应单据':''}"><div class="nt">${esc(n.title||'')}</div><div class="nc">${esc(n.content||'')}</div><div class="nm">${esc((n.created_at||'').slice(5,16))}</div></div>`).join('')
        : `<div style="padding:22px;text-align:center;color:#9aa8b8">🔕 暂无未读消息</div>`;
    }
  }catch(e){}
}
function toggleNotif(ev){
  if(ev)ev.stopPropagation();
  const box=id('notifBox');if(!box)return;
  box.style.display=box.style.display==='block'?'none':'block';
}
async function readAllNotif(){
  try{await api('/notifications/read',{method:'POST',body:'{}'})}catch(e){}
  loadNotif();
}
// V11.150: 打开弹窗/执行操作防连点 — 600ms内同一入口重复点击直接忽略
// (免费隧道慢时用户连点"详情/比价"会重复发请求、弹窗内容乱跳; confirm/导出连点会叠弹窗/开多个下载)
const __openGuard=new Map();
function __guardOpen(key){const now=Date.now();if(now-(__openGuard.get(key)||0)<600)return true;__openGuard.set(key,now);return false}
// V11.150: 详情弹窗"最新打开者优先" — 慢请求返回时不覆盖用户后来打开的内容(旧响应直接丢弃)
let __dmSeq=0;
// V11.150: GET列表缓存 — 25秒内切页/刷新不重复拉取(免费隧道慢时切页秒开); 任何写操作成功后整体失效
const __CACHE_TTL=25000;
const __CACHE_PREFIX='v11150';
const __CACHE_SKIP=['/me','/public-url','/approvals/pending','/approvals/all-pending','/approvals/rejected','/approvals/overdue','/notifications','/search','/logs','/users','/receivings','/inquiries','/orders'];  // V11.158: 入库验收/询价/订单高频操作必须实时, 不加缓存; V11.168: 审批列表实时拉取(钉钉审批结果同步后页面立即显示)
function __cacheGet(url){try{const raw=sessionStorage.getItem(__CACHE_PREFIX+url);if(!raw)return null;const c=JSON.parse(raw);if(Date.now()-c.t<__CACHE_TTL)return c.d}catch(e){}return null}
function __cacheSet(url,d){try{sessionStorage.setItem(__CACHE_PREFIX+url,JSON.stringify({t:Date.now(),d}))}catch(e){}}
function __cacheClear(){try{const ks=[];for(let i=0;i<sessionStorage.length;i++){const k=sessionStorage.key(i);if(k&&k.startsWith(__CACHE_PREFIX))ks.push(k)}ks.forEach(k=>sessionStorage.removeItem(k))}catch(e){}}
function esc(s){const d=document.createElement('div');d.textContent=s||'';return d.innerHTML}
function showLogin(){id('loginPage').style.display='flex';id('appMain').style.display='none'}
function showApp(){id('loginPage').style.display='none';id('appMain').style.display='block'}

// ================= V11.330: 版本监控 + 自动更新(解决"同事电脑看不到新功能") =================
// 背景: 前端是单页应用, 页面一旦打开就一直跑旧JS; 同事不会主动按 Ctrl+F5, 所以改了功能他们看不到。
// 做法: ①顶部版本号显示真实构建号(点一下=手动检查更新) ②每3分钟+切回标签页时比对 /api/version,
//      发现更新 → 顶部弹更新条, 若当前没有打开任何弹窗则5秒后自动刷新(不打断正在填单的场景)。
let _VER_AT_LOAD='';
function _verBanner(txt,cls){
  let b=id('verUpdateBar');
  if(!b){b=document.createElement('div');b.id='verUpdateBar';
    b.style.cssText='position:fixed;left:0;right:0;top:0;z-index:99999;padding:7px 14px;font-size:12px;text-align:center;'
      +'box-shadow:0 2px 8px rgba(0,0,0,.18);font-family:inherit';
    document.body.appendChild(b);}
  b.style.background=cls==='bad'?'#c62828':(cls==='ok'?'#0f9d58':'#14508c');
  b.style.color='#fff';b.innerHTML=txt;b.style.display='block';
}
async function verWatchCheck(manual){
  try{
    const r=await fetch('/api/version?_='+Date.now(),{credentials:'include',cache:'no-store'});
    const d=await r.json();const v=(d&&d.version)||'';
    if(!v)return;
    const tag=id('appVerTag');
    if(tag)tag.textContent=v.slice(0,7)+(d.date?(' · '+String(d.date).slice(5,16)):'');
    if(!_VER_AT_LOAD){_VER_AT_LOAD=v;return}
    if(v!==_VER_AT_LOAD){
      const idle=!document.querySelector('.mod.show');
      _verBanner('🔧 系统已更新（'+_VER_AT_LOAD.slice(0,7)+' → '+v.slice(0,7)+'）：'+(idle?'5 秒后自动刷新以加载最新功能':'请保存当前填写内容后刷新')
        +' 　<button onclick="location.reload(true)" style="border:0;border-radius:4px;padding:3px 10px;cursor:pointer;font-weight:700">立即刷新</button>','ok');
      if(idle){let n=5;const bar=id('verUpdateBar');
        const t=setInterval(()=>{n--;if(n<=0){clearInterval(t);location.reload(true);return}
          if(bar)bar.innerHTML='🔧 系统已更新（'+_VER_AT_LOAD.slice(0,7)+' → '+v.slice(0,7)+'）：'+n+' 秒后自动刷新　<button onclick="location.reload(true)" style="border:0;border-radius:4px;padding:3px 10px;cursor:pointer;font-weight:700">立即刷新</button>';},1000);
      }
    }else if(manual&&tag){_verBanner('✅ 已是最新版本 '+v.slice(0,7),'ok');setTimeout(()=>{const b=id('verUpdateBar');if(b)b.style.display='none'},2500)}
  }catch(e){}
}
function verWatchInit(){
  const tag=id('appVerTag');
  if(tag){tag.style.cursor='pointer';tag.title='点击检查更新（当前构建号）';tag.onclick=()=>verWatchCheck(true)}
  verWatchCheck(false);
  setInterval(()=>verWatchCheck(false),180000);            // 每 3 分钟
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)verWatchCheck(false)});  // 切回标签页
}

function testDebug(){
  alert('JS正常！用户名输入框ID: '+id('loginUser').id+' 密码框ID: '+id('loginPass').id);
  alert('点击了测试按钮，说明JS可以工作');
}
async function doLogin(){
  console.log('[DEBUG] doLogin called');
  const u=id('loginUser').value,p=id('loginPass').value,err=id('loginErr');
  console.log('[DEBUG] username:', u, 'password length:', p.length);
  try{
    const r=await api('/login',{method:'POST',body:JSON.stringify({username:u,password:p})});
    if(r.success){ME=r.user;showApp();initApp();loadNotif();
      // V11.23: 记住本浏览器登录的账号(下次自动填入, 各人浏览器各记各的, 不互相干扰)
      try{localStorage.setItem('zxny_login_user',u)}catch(e){}
    }
    else{err.style.display='block';err.textContent=r.error||'账号或密码错误'}
  }catch(e){
    err.style.display='block';
    // 区分网络不通与服务器错误, 引导用户用最新链接
    if(e instanceof TypeError || e.name==='TypeError')err.innerHTML='<span style="color:var(--d)">⚠️ 网络不通：链接地址可能已失效（免费地址会变化）。<br>请刷新页面重试，或联系管理员获取最新链接。</span>';
    else err.textContent='连接服务器失败：'+e.message;
  }
}
function doLogout(){api('/logout',{method:'POST'}).catch(()=>{});showLogin()}
// V11.23: 页面加载时自动填入本浏览器上次登录的账号(不再固定显示 admin)
function loadRememberedLogin(){
  try{
    const u=localStorage.getItem('zxny_login_user');
    if(u){id('loginUser').value=u;id('loginPass').focus();const t=id('loginRememberTip');if(t)t.textContent='已记住账号 '+u+' · 输入密码登录';}
  }catch(e){}
}
loadRememberedLogin();

async function dingtalkLogin(){
  try{
    if(!(navigator.userAgent||'').includes('DingTalk')){alert('请在钉钉客户端内打开系统后使用钉钉免登');return}
    const cfg=await api('/dingtalk/jsapi-ticket?url='+encodeURIComponent(location.href.split('#')[0]));
    if(cfg.error){alert(cfg.error);return}
    if(!cfg.agentId||!cfg.corpId){alert('钉钉未配置 AgentId/CorpId, 请联系管理员');return}
    await new Promise((res,rej)=>{const s=document.createElement('script');s.src='https://g.alicdn.com/dingding/dingtalk-jsapi/2.10.4/dingtalk.open.js';s.onload=res;s.onerror=rej;document.head.appendChild(s)});
    dd.config({agentId:cfg.agentId,corpId:cfg.corpId,timeStamp:cfg.timeStamp,nonceStr:cfg.nonceStr,signature:cfg.signature,jsApiList:['runtime.permission.requestAuthCode']});
    dd.ready(()=>{
      dd.runtime.permission.requestAuthCode({corpId:cfg.corpId,onSuccess:async r=>{
        const res=await api('/dingtalk/sso',{method:'POST',body:JSON.stringify({authCode:r.code})});
        if(res.success){ME={name:res.name,role:res.role};showApp();initApp()}
        else alert(res.error||'免登失败');
      },onFail:e=>alert('钉钉授权失败: '+JSON.stringify(e))});
    });
  }catch(e){alert('钉钉免登不可用: '+e.message)}
}

async function feishuLogin(){
  try{
    const r=await fetch('/api/feishu/oauth/url',{credentials:'include'}).then(x=>x.json());
    if(r.url)location.href=r.url;
    else{const err=id('loginErr');err.style.display='block';err.textContent=r.error||'飞书未配置'}
  }catch(e){const err=id('loginErr');err.style.display='block';err.textContent='飞书登录不可用'}
}

// ============ V11.302 全业务列表统一全局搜索(需求:模块一.1) ============
// 覆盖: 采购申请/维修工单(同页)、三方询价、采购订单、合同管理、入库验收、出库管理、退库管理、库存查询、发票管理、发票台账、付款申请、库存盘点、费用登记、月度对账
// 能力: 单号(精准/模糊)+物料名称+供应商+部门 关键词实时过滤; 一键清空; 切页/刷新后保留本次搜索条件(会话级)
// 键=页面容器id(页面div是 p+菜单键), 值=搜索框提示名
const QS_PAGES={pprequests:'采购申请 · 维修工单',pinquiries:'三方询价',porders:'采购订单',pcontracts:'合同管理',
  preceivings:'入库验收',prequisitions:'出库管理',preturns:'退库管理',pinventory:'库存查询（支持品名/规格/货位/批次号）',
  pinvoices:'发票管理',pledger:'发票台账',ppayments:'付款申请',pcounts:'库存盘点',pexpenses:'费用登记',psettlements:'月度对账'};
window._Q=window._Q||{};
function qsInit(){
  Object.keys(QS_PAGES).forEach(pid=>{
    const pg=document.getElementById(pid); if(!pg)return;
    if(window._Q[pid]===undefined){ try{window._Q[pid]=sessionStorage.getItem('qs_'+pid)||''}catch(e){window._Q[pid]=''} }
    if(!pg.querySelector('[data-qs]')){
      const bar=document.createElement('div'); bar.setAttribute('data-qs',pid);
      bar.style.cssText='display:flex;gap:6px;align-items:center;margin:2px 0 6px';
      bar.innerHTML=`<input class="fc" id="qs_${pid}" style="flex:1;max-width:460px" value="${esc(window._Q[pid]||'')}"
        placeholder="🔍 ${QS_PAGES[pid]}：单号 / 物料名称 / 供应商 / 部门 关键词，输入即过滤" oninput="qsGo('${pid}')">
        <button class="btn btn-o btn-sm" onclick="qsClear('${pid}')">✕ 清空</button>
        <span id="qsCnt_${pid}" style="font-size:9px;color:#888"></span>`;
      const h2=pg.querySelector('h2');
      if(h2&&h2.nextSibling)pg.insertBefore(bar,h2.nextSibling); else pg.insertBefore(bar,pg.firstChild);
    }
    qsApply(pid);
  });
}
function qsGo(pid){const el=document.getElementById('qs_'+pid);if(!el)return;window._Q[pid]=el.value.trim();try{sessionStorage.setItem('qs_'+pid,window._Q[pid])}catch(e){}qsApply(pid)}
function qsClear(pid){const el=document.getElementById('qs_'+pid);if(el)el.value='';window._Q[pid]='';try{sessionStorage.removeItem('qs_'+pid)}catch(e){}qsApply(pid)}
function qsApply(pid){
  const pg=document.getElementById(pid);if(!pg)return;
  const kw=(window._Q[pid]||'').toLowerCase();let shown=0,total=0;
  pg.querySelectorAll('table tbody tr').forEach(tr=>{
    const hit=!kw||(tr.innerText||'').toLowerCase().includes(kw);total++;if(hit)shown++;
    tr.style.display=hit?'':'none';
  });
  const c=document.getElementById('qsCnt_'+pid);if(c)c.textContent=kw?('匹配 '+shown+'/'+total+' 行'):'';
}
function qsWatch(){
  Object.keys(QS_PAGES).forEach(pid=>{
    const pg=document.getElementById(pid);if(!pg||pg.__qsObs)return;
    pg.__qsObs=new MutationObserver(()=>{if(!(window._Q[pid]||''))return;clearTimeout(pg.__qsT);pg.__qsT=setTimeout(()=>qsApply(pid),150)});
    pg.__qsObs.observe(pg,{childList:true,subtree:true});
  });
}
function initApp(){
  id('userName').textContent=ME.name+' ('+ME.role+')';
  buildNav();
  // V11.335 库存查询页「📦 临时库存分配」直达按钮(与菜单/权限同一矩阵, 登录后即按岗位显隐)
  try{const _eab=id('invEmgAllocBtn'); if(_eab)_eab.style.display=(['库管员','采购员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role))?'':'none';}catch(e){}
  if(typeof sideScrollInit==='function')sideScrollInit();
  qsInit();qsWatch();   // V11.302 全业务列表统一全局搜索(含切页/刷新保留条件)
  verWatchInit();       // V11.330: 版本监控 + 自动更新提示(同事电脑不用手动Ctrl+F5)
  // V11.18: 预加载公网地址, 供报价链接复制使用(商家必须用公网链接才能打开)
  (async()=>{try{const c=await fetch('/api/public-url',{credentials:'include'}).then(r=>r.json());if(c&&c.url)window._basePublicUrl=c.url}catch(e){}})();
  loadDashboard();
  // V11.192: 钉钉通知/加急"去处理"免登落地 — 打开对应单据详情/审批弹窗
  try{
    const p=new URLSearchParams(location.search).get('dtopen')||'';
    if(p&&p.includes(':')){
      const parts=p.split(':');
      if(parts.length>=2){
        const _bt=parts[0],_bid=parseInt(parts[1]),_act=parts[2]||'detail';
        if(_bt&&_bid){
          setTimeout(()=>{
            if(_act=='approve'&&typeof doApprove==='function'){doApprove(_bt,_bid);return}
            if(typeof viewBiz==='function'){viewBiz(_bt,_bid);return}
          },900);
          // 清理地址栏参数, 避免刷新重复弹
          try{history.replaceState(null,'',location.pathname+location.hash)}catch(e){}
        }
      }
    }
  }catch(e){}
}
function buildNav(){
  const role=ME.role;
  // V11.201: 菜单按岗位分界 — 只显示该角色有权限的板块(与 __pageAllowed 同一矩阵)
  // 岗位矩阵: 采购员=采购+入库进度+库存查看; 财务=财务往来; 员工=申请(自己); 库管/部门负责人=仓储; 领导/管理员全见
  const groups=[
    ['工作台',[['dashboard','📊','工作台']]],
    // V11.221: 设备维修独立成模块(与采购管理菜单分开, 审批中心/工作流各自独立)
    // V11.224c: 导航按"待办"精简(专业导航: 菜单给"要处理的", 流程视图留页面步骤条) —
    //   4项: 全部/报修待提(草稿+驳回)/待技术定损(红点提醒)/已归档; 定损审批在审批中心-维修, 比价/委外/验收在单据详情推进
    // V11.227: 打通四环节流转视图 — 菜单= 报修待提→待技术定损→设备维修(执行中,新增)→已归档/作废, 与单据自动流转环节一一对应
    // V11.230: 左侧菜单按业务流程大面板重排(消除重复/包含): 报修处理(报修提交+技术定损, 原②③合并)→维修执行中(定损审批/比价/委外/验收/发票)→已归档/作废; 全部视图由维修页状态下拉提供
    ['采购管理',[['prequests','📝','采购申请'],['emergency','⚡','应急采购'],['inquiries','🔍','三方询价'],['orders','📋','采购订单'],['contracts','📄','合同管理'],['suppliers','🏢','供应商']]],
    ['仓储库存',[['receivings','📦','入库验收'],['requisitions','📤','出库管理'],['returns','↩️','退库管理'],['inventory','📦','库存查询'],['emgalloc','📦','临时库存分配'],['warehouses','🏢','库房管理'],['counts','📋','库存盘点']]],
    ['财务往来',[['payments','💰','付款申请'],['expenses','💸','费用登记'],['settlements','📊','月度对账'],['invoices','🧾','合并开票'],['ledger','🔍','往来台账'],['small','💼','小额台账']]],
    ['审批中心',[['approvals','✅','审批中心']]],
    ['报表中心',[['reports','📊','报表中心']]],
  ];
  // V11.201: 过滤无权限的菜单项(空组不显示); 审批中心/工作台/报表全员可进(数据按角色过滤)
  let html=groups.map((g,gi)=>{
    const items=g[1].filter(i=>i[0]=='dashboard'||i[0]=='approvals'||i[0]=='reports'||__pageAllowed(i[0]))
      .map(i=>{
        // V11.224c: 菜单项第4元素=维修步骤key → 点击进维修管理并定位该环节; 右侧红点显示待办数(仅draft/damage)
        const step=i[3]||'';
        const click=step?`rpMenuStep('${step}')`:`sw('${i[0]}')`;
        const badge=(step==='todo')?`<span class="badge rp-bdg" id="rpBdg_${step}" style="display:none"></span>`:'';
        return `<div class="si si-sub" onclick="${click}">${i[1]}${i[2]}${badge}</div>`;
      }).join('');
    if(!items)return '';
    return `<div class="si-grp" onclick="toggleGrp(this,${gi})">${g[0]}<span class="arr" style="margin-left:auto">▶</span></div><div class="grp-body" id="grp${gi}">${items}</div>`;
  }).join('');
  if(ME.can_config){html+=`<div class="sl">系统配置</div><div class="si si-sub" onclick="sw('feishu')">✈️飞书</div><div class="si si-sub" onclick="sw('dingtalk')">💬钉钉</div><div class="si si-sub" onclick="sw('system')">⚙️系统设置</div>`}
  id('sideMenu').innerHTML=html;
  // V11.66: 顶部导航 = 六大业务大类全部显示(界面统一, 权限由页面拦截)
  const navCats=[
    {label:'📊 工作台',page:'dashboard'},
    {label:'✅ 审批',page:'approvals',badge:true},
    {label:'📝 采购',page:'prequests'},
    {label:'📦 库房',page:'receivings'},
    {label:'💰 财务',page:'payments'},
    {label:'📈 报表中心',page:'reports'},
    {label:'🚨 预警中心',page:'alerts'},
        {label:'📊 统计大屏',href:'/dashboard'},
      ];
  let navHtml='';
  navCats.forEach(c=>{
    if(c.href){navHtml+=`<a href="${c.href}" title="数据分析统计大屏" style="cursor:pointer">${c.label}</a>`;return}
    navHtml+=`<a onclick="sw('${c.page}')"${c.page=='approvals'?' class="appr-hl" title="待我审批"':''}>${c.label}${c.badge?`<span class="ab" id="navApprBadge"></span>`:''}</a>`;
  });
  id('topnav').innerHTML=navHtml;
  // 待办徽标: 由 loadDashboard 用 my_pending 更新
  window._setNavBadge=function(n){
    const b=id('navApprBadge');
    if(!b)return;
    const a=document.querySelector('.topnav a.appr-hl');
    if(n>0){
      b.style.display='inline-block';b.textContent=n>99?'99+':n;
      if(a)a.classList.add('pulse');   // V11.57b: 有待办才脉冲跳动
    }else{
      b.style.display='none';
      if(a)a.classList.remove('pulse');
    }
  };
}
function toggleGrp(el,gi){
  const body=id('grp'+gi);
  if(!body)return;
  const open=body.style.display!=='none';
  body.style.display=open?'none':'block';
  el.classList.toggle('open',!open);
}
function toggleSide(){
  document.body.classList.toggle('side-collapsed');
  id('sideToggle').textContent=document.body.classList.contains('side-collapsed')?'▶':'◀';
  if(typeof sideScrollSync==='function')sideScrollSync();
}
/* V11.7: 左侧面板独立滚轮组件 —— 始终可见,支持拖拽/点轨道跳转,滚轮滚动时同步 */
function sideScrollSync(){
  const s=id('sideMenu'),bar=id('sideScrollBar'),th=id('sideScrollThumb');
  if(!s||!bar||!th)return;
  const r=s.getBoundingClientRect();
  bar.style.left=(r.right-10)+'px';
  bar.style.top=r.top+'px';
  bar.style.height=r.height+'px';
  const max=s.scrollHeight-s.clientHeight;
  if(max<=0){bar.classList.add('fit');th.style.top='0';th.style.height='100%';return}
  bar.classList.remove('fit');
  const thH=Math.max(28,r.height*r.height/s.scrollHeight);
  th.style.height=thH+'px';
  th.style.top=(s.scrollTop/max*(r.height-thH))+'px';
}
function sideScrollInit(){
  if(id('sideScrollBar'))return;
  const bar=document.createElement('div');bar.id='sideScrollBar';
  const th=document.createElement('div');th.id='sideScrollThumb';
  bar.appendChild(th);document.body.appendChild(bar);
  const s=id('sideMenu');
  let dragging=false,startY=0,startST=0;
  th.addEventListener('pointerdown',e=>{
    if(bar.classList.contains('fit'))return;
    dragging=true;th.classList.add('dragging');
    startY=e.clientY;startST=s.scrollTop;
    th.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  th.addEventListener('pointermove',e=>{
    if(!dragging)return;
    const max=s.scrollHeight-s.clientHeight;
    const trackH=bar.clientHeight,thH=th.clientHeight;
    if(trackH<=thH)return;
    s.scrollTop=startST+(e.clientY-startY)*(max/(trackH-thH));
    sideScrollSync();
  });
  const endDrag=()=>{dragging=false;th.classList.remove('dragging')};
  th.addEventListener('pointerup',endDrag);
  th.addEventListener('pointercancel',endDrag);
  bar.addEventListener('pointerdown',e=>{
    if(e.target!==bar||bar.classList.contains('fit'))return;
    const max=s.scrollHeight-s.clientHeight;
    const trackH=bar.clientHeight,thH=th.clientHeight;
    if(trackH<=thH)return;
    const y=e.clientY-parseFloat(bar.style.top||0)-thH/2;
    s.scrollTop=Math.max(0,Math.min(1,y/(trackH-thH)))*max;
    sideScrollSync();
  });
  s.addEventListener('scroll',sideScrollSync);
  window.addEventListener('resize',sideScrollSync);
  new MutationObserver(sideScrollSync).observe(s,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class']});
  sideScrollSync();
}

function sw(name){
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('act'));
  const t=id('p'+name);if(t)t.classList.add('act');
  // V11.66: 切页前清理旧权限提示 + 恢复被权限隐藏的内容
  document.querySelectorAll('.perm-tip').forEach(el=>el.remove());
  document.querySelectorAll('[data-perm-hidden]').forEach(el=>{el.style.display='';el.removeAttribute('data-perm-hidden')});
  document.querySelectorAll('.si').forEach(a=>a.classList.remove('act'));
  document.querySelectorAll('.topnav a').forEach(a=>a.classList.remove('act'));
  document.querySelectorAll('.si').forEach(a=>{const m=a.getAttribute('onclick');if(m&&m.includes("'"+name+"'"))a.classList.add('act')});
  document.querySelectorAll('.topnav a').forEach(a=>{const m=a.getAttribute('onclick');if(m&&m.includes("'"+name+"'"))a.classList.add('act')});
  const fn={'dashboard':loadDashboard,'prequests':loadPRequests,'orders':loadOrders,'inquiries':loadInquiries,'approvals':loadApprovals,
    'contracts':loadContracts,'receivings':loadReceivings,
    'payments':loadPayments,'inventory':loadInventory,'requisitions':()=>{reqTab(Array.from(document.querySelectorAll('#reqTabs button')).find(b=>b.classList.contains('act'))?.dataset?.z||'inv');loadReqInv();loadRequisitions()},'suppliers':loadSuppliers,'reports':loadReports,'feishu':loadFeishu,
    'dingtalk':loadDingTalk,
    'counts':()=>{loadAdjustments()},
    'warehouses':loadWhTree,
    'emgalloc':loadEmgAlloc,          // V11.332 临时库存分配(应急临时入库→正式库房)
    'emergency':loadEmergency,
    'returns':loadReturns,
    'settlements':loadSettlements,'invoices':loadInvoicePage,'ledger':loadLedger,'system':loadSystem,
    'expenses':loadExpenses,
    'small':loadSmallLedger,'alerts':loadAlertCenter};
  // V11.66: 页面级权限拦截 — 无权限角色看到友好提示(数据级过滤已在后端兜底)
  if(!__pageAllowed(name)){
    const wrap=id('p'+name);
    if(wrap){
      wrap.querySelectorAll('div,table,button,.card,.kpi,.ch,.cb,.tabs').forEach(el=>{
        if(!el.querySelector('.perm-tip')&&el.style.display!=='none'&&!el.hasAttribute('data-perm-hidden')){
          el.style.display='none';el.setAttribute('data-perm-hidden','1');
        }
      });
      if(!wrap.querySelector('.perm-tip')){
        wrap.insertAdjacentHTML('afterbegin',`<div class="perm-tip" style="padding:40px;text-align:center;color:#888;font-size:13px">
          🔒 该功能仅限「${__pageRoles(name)||'特定角色'}」使用<br>
          <span style="font-size:11px;color:#bbb">您的角色: ${esc(ME.role)} · 如需开通请联系管理员</span></div>`);
      }
    }
    return;
  }
  if(fn[name])fn[name]();
  // V11.140: 加载超时提示 — 6秒后若页面仍有"加载中", 提示网络较慢(免费隧道慢时用户知道在等, 不以为卡死)
  clearTimeout(window.__loadTipTm);
  window.__loadTipTm=setTimeout(()=>{
    const pg=id('p'+name);
    if(!pg)return;
    const still=pg.querySelectorAll('.loading');
    if(still.length){
      still.forEach(el=>{if(el.textContent==='加载中...')el.textContent='⏳ 网络较慢，正在加载...'});
    }
  },6000);
}
// V11.66: 页面→允许角色(空=所有人); 系统配置类仅管理员
function __pageRoles(name){
  const cfg={'feishu':'系统管理员','dingtalk':'系统管理员','system':'系统管理员'};
  if(cfg[name])return cfg[name];
  const m={
    // V11.201 岗位矩阵: 采购员=采购链(申请/询价/订单/合同/供应商)+入库进度+库存查看
    'prequests':'采购员、分管领导、总经理、系统管理员、员工、财务',
    'inquiries':'采购员、分管领导、总经理、系统管理员、财务',
    'orders':'采购员、分管领导、总经理、系统管理员、财务',
    'contracts':'采购员、分管领导、总经理、系统管理员、财务',
    'suppliers':'采购员、分管领导、总经理、系统管理员',
    'receivings':'采购员、库管员、部门负责人、财务、分管领导、总经理、系统管理员',
    'inventory':'采购员、库管员、部门负责人、财务、分管领导、总经理、系统管理员',
    'requisitions':'库管员、部门负责人、分管领导、总经理、系统管理员',
    'returns':'库管员、部门负责人、分管领导、总经理、系统管理员',
    'counts':'库管员、分管领导、总经理、系统管理员',
    'warehouses':'库管员、采购员、部门负责人、分管领导、总经理、系统管理员',
    'emgalloc':'库管员、采购员、部门负责人、分管领导、总经理、系统管理员',   // V11.332 临时库存分配
    'emergency':'员工、采购员、库管员、部门负责人、财务、分管领导、总经理、系统管理员',
    'payments':'财务、分管领导、总经理、系统管理员',
    'small':'采购员、库管员、财务、分管领导、总经理、系统管理员',
    'expenses':'财务、分管领导、总经理、系统管理员',
    'settlements':'财务、分管领导、总经理、系统管理员',
    'invoices':'财务、分管领导、总经理、系统管理员',
    'ledger':'财务、分管领导、总经理、系统管理员',
    'approvals':'采购员、库管员、部门负责人、财务、分管领导、总经理、系统管理员、员工',
    'reports':'采购员、库管员、部门负责人、财务、分管领导、总经理、系统管理员',
  };
  return m[name]||'';
}
function __pageAllowed(name){
  const cfg={'feishu':1,'dingtalk':1,'system':1};
  if(cfg[name])return !!(ME.can_config);
  const m={
    // V11.201 岗位矩阵(与 __pageRoles 同步): 写操作按岗位, 审批中心/工作台/报表全员
    'prequests':['采购员','分管领导','总经理','系统管理员','员工','财务'],
    'inquiries':['采购员','分管领导','总经理','系统管理员','财务'],
    'orders':['采购员','分管领导','总经理','系统管理员','财务'],
    'contracts':['采购员','分管领导','总经理','系统管理员','财务'],
    'suppliers':['采购员','分管领导','总经理','系统管理员'],
    'receivings':['采购员','库管员','部门负责人','财务','分管领导','总经理','系统管理员'],
    'inventory':['采购员','库管员','部门负责人','财务','分管领导','总经理','系统管理员'],
    'requisitions':['库管员','部门负责人','分管领导','总经理','系统管理员'],
    'returns':['库管员','部门负责人','分管领导','总经理','系统管理员'],
    'counts':['库管员','分管领导','总经理','系统管理员'],
    'warehouses':['库管员','采购员','部门负责人','分管领导','总经理','系统管理员'],
    'emgalloc':['库管员','采购员','部门负责人','分管领导','总经理','系统管理员'],  // V11.332 临时库存分配
    'emergency':['员工','采购员','库管员','部门负责人','财务','分管领导','总经理','系统管理员'],
    'payments':['财务','分管领导','总经理','系统管理员'],
    'small':['采购员','库管员','财务','分管领导','总经理','系统管理员'],
    'expenses':['财务','分管领导','总经理','系统管理员'],
    'settlements':['财务','分管领导','总经理','系统管理员'],
    'invoices':['财务','分管领导','总经理','系统管理员'],
    'ledger':['财务','分管领导','总经理','系统管理员'],
    'approvals':['采购员','库管员','部门负责人','财务','分管领导','总经理','系统管理员','员工'],
    'reports':['采购员','库管员','部门负责人','财务','分管领导','总经理','系统管理员'],
  };
  const rl=m[name];
  if(!rl)return true;
  return rl.includes(ME.role);
}

function closeMod(){ if(window.__prDraftOn){try{prSaveDraftNow()}catch(e){}} window.__prDraftOn=false; id('detailModal').classList.remove('show') }
// V11.266 防"整页点不动": 弹窗遮罩卡住时 ESC / 点弹窗外空白处 自动关闭(此前遮罩会吞掉全页点击)
document.addEventListener('keydown', e=>{ if(e.key==='Escape'){ const _m=id('detailModal'); if(_m&&_m.classList.contains('show')) closeMod(); } });
// V11.237: 遮罩关闭防误触 — 只有"按下与松开都在遮罩空白处"才关闭; 在面板内按下(拖动滚动条/选中文字)滑到遮罩上松开不再误关
const __dmEl0=id('detailModal');let __dmInCard=false;
if(__dmEl0){
  __dmEl0.addEventListener('pointerdown',e=>{__dmInCard=(e.target!==__dmEl0)},{passive:true});
  __dmEl0.addEventListener('click',e=>{if(e.target===__dmEl0&&!__dmInCard)closeMod()});
}
// V11.159: 点击页面其他区域关闭消息通知下拉
document.addEventListener('click',e=>{
  const nb=id('notifBox');
  if(nb&&nb.style.display==='block'&&!(e.target.closest&&(e.target.closest('#notifBell')||e.target.closest('#notifBox'))))nb.style.display='none';
});
// V11.141: 页面数据自动刷新 — 60秒一次(隧道慢时降低请求频率), 弹窗打开/页面隐藏时跳过
let _curPage='dashboard';
const _sw_orig=sw;
window.sw=function(name){_curPage=name;return _sw_orig(name)};
setInterval(()=>{
  if(document.hidden)return;
  if(!ME||!ME.username)return;
  if(id('loginPage')&&id('loginPage').style.display!=='none')return;
  // V11.141: 弹窗/详情打开时不刷新(避免抢带宽导致按钮卡顿)
  const dm=id('detailModal');
  if(dm&&dm.classList.contains('show'))return;
  const fn={'dashboard':loadDashboard,'prequests':loadPRequests,'orders':loadOrders,'inquiries':loadInquiries,'approvals':loadApprovals,
    'contracts':loadContracts,'receivings':loadReceivings,
    'payments':loadPayments,'inventory':loadInventory,'requisitions':()=>{reqTab(Array.from(document.querySelectorAll('#reqTabs button')).find(b=>b.classList.contains('act'))?.dataset?.z||'inv');loadReqInv();loadRequisitions()},'suppliers':loadSuppliers,'reports':loadReports,'feishu':loadFeishu,
    'dingtalk':loadDingTalk,
    'settlements':loadSettlements,'invoices':loadInvoicePage,'ledger':loadLedger,'system':loadSystem,'small':loadSmallLedger}[_curPage];
  if(fn)fn().catch(()=>{});
},60000);
function showDetail(t,h,f){id('dmTitle').textContent=t;id('dmBody').innerHTML=h;id('dmFooter').innerHTML=f||'<button class="btn btn-o" onclick="closeMod()">关闭</button>';id('detailModal').classList.add('show')}

function tag(s){const m={'已完成':'tg-g','已付款':'tg-g','已通过':'tg-g','已入库':'tg-g','已签收':'tg-g','待审批':'tg-o','待签收':'tg-o','待检验':'tg-o','待入库':'tg-o','验收中':'tg-o','验收完成':'tg-g','审批通过':'tg-b','已签合同':'tg-b','已发货':'tg-b','已到货':'tg-b','已挂账':'tg-b','已驳回':'tg-r','已关闭':'tg-gy','执行中':'tg-b','部分到货，待继续验收':'tg-o','全部已验收':'tg-g'};return `<span class="tag ${m[s]||'tg-gy'}">${esc(s)}</span>`}
function rnder(d,k,h,f){if(!d||!d.length)return'<div style="padding:8px;color:#999;font-size:10px;text-align:center">暂无数据</div>';return `<table><tr>${h.map(x=>`<th>${x}</th>`).join('')}</tr>${d.map(r=>`<tr>${f(r)}</tr>`).join('')}</table>`}
// V11.191: 通用按日期分组渲染(各列表板块统一) — 组头"📅 MM.DD N单", 组内表格同rnder
function groupRnder(d, getDate, h, f){
  if(!d||!d.length)return'<div style="padding:8px;color:#999;font-size:10px;text-align:center">暂无数据</div>';
  const groups={};
  d.forEach(x=>{
    let raw=(getDate(x)||'').slice(0,10).trim();
    if(raw){
      const p=raw.split('-').map(s=>s.padStart(2,'0'));
      if(p.length===3&&p[0].length===4){raw=p.join('-')}
    }
    const key=raw?raw.slice(5).replace('-','.')+'':'未填日期';
    (groups[key]=groups[key]||[]).push(x);
  });
  const keys=Object.keys(groups).sort((a,b)=>b.localeCompare(a));
  let html='';
  keys.forEach(k=>{
    const list=groups[k];
    html+=`<div style="margin:8px 0 4px;font-size:12px;font-weight:700;color:#1f6feb;background:#eef4ff;padding:5px 10px;border-radius:5px">📅 ${k} <span style="font-weight:400;color:#888;font-size:10px">${list.length}单</span></div>`;
    html+=`<table><tr>${h.map(x=>`<th>${x}</th>`).join('')}</tr>${list.map(r=>`<tr>${f(r)}</tr>`).join('')}</table>`;
  });
  return html;
}

// Dashboard (V55: 四板块 - 快捷导航/审批专区/预警中心/数据看板)
async function loadOverdue(){
  // V7.0: 超期未审批清单 + 一键加急
  try{
    const r=await api('/approvals/overdue');
    const box=id('overdueBox');
    if(!r.length){box.innerHTML='<div style="padding:6px;color:#27ae60;font-size:9px">✅ 无超期未审批单据</div>';return}
    const BIZN={purchase_request:'采购申请',purchase_order:'采购订单',inquiry_approval:'比价单',contract:'合同',payment:'付款',receiving:'入库',requisition:'出库',return_request:'退库'};
    box.innerHTML=rnder(r,['doc_no','biz_type','role','wait_hours','biz_id'],['单号','类型','待审角色','已停留','操作'],
      x=>`<td><b>${esc(x.doc_no||('#'+x.biz_id))}</b></td><td>${BIZN[x.biz_type]||x.biz_type}</td><td>${esc(x.role||'')}</td>
      <td><span style="color:${x.wait_hours>48?'#e74c3c':'#e67e22'};font-weight:700">${x.wait_hours??'-'}h</span></td>
      <td style="white-space:nowrap"><button class="btn btn-sm" style="background:#fff3ea;border:1px solid #f8c69a;color:#c05e0a" onclick="urgentRemind('${x.biz_type}',${x.biz_id})">⏰ 钉钉加急催办</button> <button class="btn btn-o btn-sm" onclick="viewBiz('${x.biz_type}',${x.biz_id})">详情</button></td>`);
  }catch(e){id('overdueBox').innerHTML='<div style="color:#e74c3c">加载失败</div>'}
}
async function loadDashboard(){
  try{
    const d=await api('/dashboard');
    const k=d.kpi||{};
    // ① 我的待办 — 统计摘要(数据与跳转逻辑与优化前完全一致)
    if(id('dashTodoStats'))id('dashTodoStats').textContent=`待办 ${(d.my_pending||[]).length} · 加急 ${(d.my_urgent||[]).length} · 已办结 ${(d.i_done||[]).length} · 被驳回 ${(d.rejected||[]).length}`;
    // ③ 数据统计-指标卡(V9: 大屏数字卡+首卡深蓝渐变; 财务脱敏; 点击跳原列表页)
    const showP=k.can_price;
    id('dashKpi').innerHTML=`
      <div class="kc v9-kpi-hero" onclick="sw('payments')" style="cursor:pointer" title="点击查看付款"><div class="kl">本月采购总额</div><div class="kv">${showP?('¥'+(k.month_purchase||0).toFixed(0)):'***'}</div><small>点击下钻付款报表</small></div>
      <div class="kc kc-o" onclick="sw('receivings')" style="cursor:pointer" title="点击查看入库"><div class="kl">待入库订单</div><div class="kv">${k.pending_in}</div></div>
      <div class="kc kc-b" onclick="sw('approvals')" style="cursor:pointer" title="点击查看审批"><div class="kl">待审批单据</div><div class="kv">${k.pending_appr}</div></div>
      <div class="kc kc-r" onclick="sw('approvals')" style="cursor:pointer;background:#fff6f6" title="点击查看加急"><div class="kl">🚨 加急审批</div><div class="kv">${k.urgent_cnt}</div></div>
      <div class="kc kc-r" onclick="sw('payments')" style="cursor:pointer" title="点击查看付款"><div class="kl">超期应付金额</div><div class="kv">${showP?('¥'+(k.overdue_pay||0).toFixed(0)):'***'}</div></div>
      <div class="kc kc-o" onclick="sw('inventory')" style="cursor:pointer" title="点击查看库存"><div class="kl">缺货物料</div><div class="kv">${k.stock_low}</div></div>
      <div class="kc kc-b" onclick="sw('payments')" style="cursor:pointer" title="点击查看付款"><div class="kl">待付款总额</div><div class="kv">${showP?('¥'+(k.pending_pay||0).toFixed(0)):'***'}</div></div>
      <div class="kc kc-g" onclick="sw('orders')" style="cursor:pointer" title="点击查看订单"><div class="kl">订单完成率</div><div class="kv">${k.order_complete_rate||0}%</div></div>
      <div class="kc kc-b" onclick="sw('inventory')" style="cursor:pointer" title="点击查看库存"><div class="kl">库存总量</div><div class="kv">${k.stock_total||0}</div></div>
      <div class="kc kc-r" onclick="sw('inventory')" style="cursor:pointer" title="点击查看库存"><div class="kl">超储物资</div><div class="kv">${k.stock_over||0}</div></div>`;
    // ④ 审批消息专区(待办tab数据, 跳转逻辑不变)
    window._dashAppr=d;
    // V11.5: 顶部导航审批中心待办徽标
    if(window._setNavBadge)window._setNavBadge((d.my_pending||[]).length);
    apprZone('todo');
    // ⑤ 业务预警(V11.267 9.10优化): 首页只放统计卡片+高风险摘要, 明细/处置进独立「预警中心」
    loadAlertSummary();
    // 超期未审批(V7.0)
    loadOverdue();
    // ⑥ 系统公告(V11.196: 从公告表读取, 置顶优先+最新; 按发布范围/有效期过滤在后端; 空→占位)
    loadNotices();
    // ⑦ 消息通知角标
    loadNotif();
  }catch(e){}
}
function alertRow(a){
  const lv=a.level=='red'?'red':a.level=='orange'?'orange':'green';
  const col=lv=='red'?'#e74c3c':lv=='orange'?'#f39c12':'#27ae60';
  const jump=(a.biz_type&&a.biz_id)?` onclick="jumpAlert('${a.biz_type}',${a.biz_id})" style="cursor:pointer"`:``;
  // V11.33: 库存缺货预警 → 一键补货按钮
  const replenish=(a.biz_type=='inventory'&&a.alert_type.includes('缺货')&&a.biz_id)?` <button class="btn btn-p btn-sm" style="padding:1px 8px;font-size:9px" onclick="event.stopPropagation();replenishInv(${a.biz_id})">🛒 一键补货</button>`:'';
  return `<div ${jump} class="v9-alert ${lv}" title="点击直达对应单据">
    <span style="font-weight:700;white-space:nowrap">${lv=='red'?'🔴':lv=='orange'?'🟡':'🟢'}${esc(a.alert_type)}</span>
    <span style="flex:1">${esc(a.title)} — ${esc(a.content)}</span>${replenish}
    <span class="close" onclick="event.stopPropagation();processAlert(${a.id})" title="标记已处理">✕</span></div>`;
}
// V11.33: 库存一键补货 — 生成采购申请(补到安全线)
async function replenishInv(iid){
  if(!confirm('确认一键补货？将自动生成采购申请(补到安全库存线)并提交审批'))return;
  const r=await api(`/inventory/${iid}/replenish`,{method:'POST',body:'{}'});
  if(r.success){alert(`✅ 补货申请 ${r.req_no} 已生成(补${r.qty}个)，已进入审批流程`);loadDashboard()}
  else alert(r.error||'补货失败');
}
async function processAlert(id){
  const r=await api(`/alerts/${id}/process`,{method:'POST',body:JSON.stringify({})});
  if(r.success)loadDashboard();
}
function jumpAlert(t,id2){
  if(t=='inventory')sw('inventory');
  else if(t=='inquiry'){sw('inquiries');setTimeout(()=>showInquiry(id2),350)}
  else if(t=='purchase_order'){sw('orders');setTimeout(()=>showOrder(id2),350)}
  else if(t=='purchase_request'){sw('prequests');setTimeout(()=>showPRequest(id2),350)}
  else if(t=='repair_plan'){sw('approvals')}  // V11.256: 独立维修模块已删除, 存量维修定损审批在审批中心(🔧维修审批分类)收尾
  else if(t=='contract'){sw('contracts');setTimeout(()=>showContract(id2),350)}
  else if(t=='payment')sw('payments');
  else if(t=='supplier')sw('suppliers');
  else if(String(t||'').indexOf('emergency')===0){sw('emergency');setTimeout(()=>emgDetail(id2),350)}
  else sw('approvals');
}
function apprZone(z){
  document.querySelectorAll('#apprZoneTabs button').forEach(b=>b.classList.remove('act'));
  document.querySelectorAll('#apprZoneTabs button').forEach(b=>{if(b.dataset.z==z)b.classList.add('act')});
  const d=window._dashAppr||{};
  const box=id('apprZoneBody');
  const typeName=t=>(({purchase_request:'申请',purchase_order:'订单',contract:'合同',credit:'挂账',payment:'付款',
    emergency_temp:'应急临时审批',emergency_formal:'应急正式审批',emergency_finance:'应急财务复核',
    emergency_extend:'应急延期审批',emergency_convert:'应急转正审批'})[t]||t);
  if(z=='todo'){
    const list=d.my_pending||[];
    id('azTodoN').textContent=list.length;
    const BIZ_IC={purchase_request:'📝',purchase_order:'📋',contract:'📄',credit:'💳',payment:'💰',receiving:'📦',requisition:'📤',
      emergency_temp:'⚡',emergency_formal:'⚡',emergency_finance:'⚡',emergency_extend:'⚡',emergency_convert:'⚡'};  // V11.329 应急采购
    box.innerHTML=list.length?list.map(x=>`<div class="v9-todo${x.urgent?' urgent':''}">
      ${x.urgent?'<span class="uflag">🚨</span>':''}
      <span class="tag" style="background:${x.urgent?'#e74c3c':'#14508c'};color:#fff;min-width:52px;text-align:center">${BIZ_IC[x.biz_type]||''}${typeName(x.biz_type)}</span>
      <b style="min-width:110px">${esc(x.biz_no||('#'+x.biz_id))}</b>
      <span style="flex:1;color:var(--v9-t)">${esc(x.biz_name||'')}</span>
      <span style="color:var(--v9-t2);font-size:10px">待审:${esc(x.role||'')}</span>
      <span style="white-space:nowrap">
        <button class="btn btn-o btn-sm" onclick="viewBiz('${x.biz_type}',${x.biz_id})">查看详情</button>
        ${canApprove(x)?`<button class="btn btn-p btn-sm" onclick="doApprove('${x.biz_type}',${x.biz_id},'${x.role||''}')">✓同意</button> <button class="btn btn-d btn-sm" onclick="doReject('${x.biz_type}',${x.biz_id},'${x.role||''}')">✕驳回</button>`:'<span style="color:#bbb;font-size:10px" title="仅当前节点指定审批人可操作">🔒无权</span>'}
        <button class="btn btn-sm" style="background:#fff3ea;border:1px solid #f8c69a;color:#c05e0a" onclick="urgentRemind('${x.biz_type}',${x.biz_id})" title="向当前审批人钉钉加急提醒">⏰钉钉加急</button>
      </span></div>`).join(''):'<div style="color:#999;font-size:11px;padding:10px;text-align:center">📭 暂无待办</div>';
  }else if(z=='urgent'){
    const list=d.my_urgent||[];
    id('azUrgentN').textContent=list.length;
    box.innerHTML=list.length?list.map(x=>`<div class="v9-todo urgent">
      <span class="uflag">🚨</span><b style="min-width:110px">${esc(x.biz_no||('#'+x.biz_id))}</b>
      <span style="flex:1">${esc(x.biz_name||'')}</span>
      <span style="white-space:nowrap">
        <button class="btn btn-o btn-sm" onclick="viewBiz('${x.biz_type}',${x.biz_id})">查看详情</button>
        ${canApprove(x)?`<button class="btn btn-p btn-sm" onclick="doApprove('${x.biz_type}',${x.biz_id},'${x.role||''}')">✓同意</button> <button class="btn btn-d btn-sm" onclick="doReject('${x.biz_type}',${x.biz_id},'${x.role||''}')">✕驳回</button>`:''}
        <button class="btn btn-sm" style="background:#fff3ea;border:1px solid #f8c69a;color:#c05e0a" onclick="urgentRemind('${x.biz_type}',${x.biz_id})">⏰钉钉加急</button>
      </span></div>`).join(''):'<div style="color:#27ae60;font-size:11px;padding:10px;text-align:center">✅ 暂无加急审批</div>';
  }else if(z=='started'){
    const list=d.i_started||[];
    box.innerHTML=rnder(list,['bt','no','name','status','created_at'],['类型','单号','内容','状态','发起时间'],
      x=>`<td>${esc(x.bt)}</td><td><b>${esc(x.no)}</b></td><td>${esc(x.name||'')}</td><td>${tag(x.status)}</td><td>${esc((x.created_at||'').slice(0,19))}</td>`);
  }else if(z=='done'){
    const list=d.i_done||[];
    box.innerHTML=rnder(list,['biz_type','biz_id','role','status','processed_at'],['类型','单号','我的角色','结果','办结时间'],
      x=>`<td>${typeName(x.biz_type)}</td><td>#${x.biz_id}</td><td>${esc(x.role||'')}</td><td>${x.status=='approved'?'<span style="color:var(--s)">✅ 同意</span>':'<span style="color:var(--d)">❌ 驳回</span>'}</td><td>${esc((x.processed_at||'').slice(0,19))}</td>`);
  }else if(z=='reject'){
    const list=d.rejected||[];
    box.innerHTML=rnder(list,['biz_type','biz_id','cnt','last_comment'],['类型','单号','被驳回次数','最近原因'],
      x=>`<td>${typeName(x.biz_type)}</td><td>#${x.biz_id}</td><td><b style="color:var(--d)">${x.cnt}次</b></td><td>${esc(x.last_comment||'')}</td>`);
  }
}

// Purchase Requests
// 需求44: 申请单价格隔离(员工/部门负责人不显示价格列)
function canSeePrice(){return ['系统管理员','财务','分管领导','总经理'].includes(ME.role)}
async function loadPRequests(){
  const r=await api('/prequests');
  // V11.50: 类型筛选(物资采购/设备维修); V11.226c: 状态筛选(全部状态, 参考维修页)
  const fType=id('reqTypeFilter')?.value||'';
  const fStat=id('reqStatusFilter')?.value||'';
  const fStage=id('reqStageFilter')?.value||'';  // V11.284: 维修阶段筛选
  let filtered=fType?r.filter(x=>(x.req_type||'物资采购')===fType):r;
  if(fStat)filtered=filtered.filter(x=>x.status===fStat);
  if(fStage)filtered=filtered.filter(x=>((x.repair_stage||'').indexOf(fStage)>=0));
  // V11.48: 按申请日期分组展示(像"采购清单8月"按日期分sheet一样)
  // V11.154c: 日期标准化(2026-8-31 → 2026-08-31), 同一天不同格式不再分两个区块
  const groups={};
  filtered.forEach(x=>{
    let d=(x.apply_date||x.created_at||'').slice(0,10).trim();
    if(d){
      const p=d.split('-').map(s=>s.padStart(2,'0'));
      if(p.length===3&&p[0].length===4){d=p.join('-')}
    }
    const key=d?d.slice(5).replace('-','.')+'':'未填日期';  // 2026-08-21 → 08.21
    (groups[key]=groups[key]||[]).push(x);
  });
  const keys=Object.keys(groups).sort((a,b)=>b.localeCompare(a));
  if(!keys.length){id('prequestsTable').innerHTML='<div style="padding:8px;color:#999">暂无申请</div>';return}
  let html='';
  keys.forEach(k=>{
    const list=groups[k];
    html+=`<div style="margin:8px 0 4px;font-size:12px;font-weight:700;color:#1f6feb;background:#eef4ff;padding:5px 10px;border-radius:5px">📅 ${k} <span style="font-weight:400;color:#888;font-size:10px">${list.length}单</span></div>`;
    html+=rnder(list,['req_no','dept','purpose','req_type','status','id'],['编号','部门','用途','类型','状态','驳回','操作'],
      x=>{
        // 类型: 灰色小字不抢色
        const tp = (x.req_type||'物资采购')=='设备维修'
          ? '<span style="color:#8a6d3b;background:#f8f0e3;padding:1px 6px;border-radius:3px;font-size:9px">🛠 维修</span>'
          : '<span style="color:#666;background:#f0f0f0;padding:1px 6px;border-radius:3px;font-size:9px">📦 采购</span>';
        // V11.265: 审批通过的维修单未定损 → 橙色引导(点直达详情补录定损清单)
        const _pendFix = (x.req_type=='设备维修'&&x.status=='已通过'&&!x.repair_done_date&&!x.repair_entrust_type&&!x.repair_converted&&!(x._ord_cnt>0)&&!(x._inq_cnt>0));
        return `<td><b>${esc(x.req_no)}</b>${x.urgent?' <span style="color:#e74c3c;font-weight:700">🚨加急</span>':''}</td><td>${esc(x.dept)}</td><td>${esc(x.purpose||'')}</td>
        <td>${tp}</td>
        <td>${_pendFix?`<span class="tag" style="background:#fff3cd;color:#b7791f;cursor:pointer;border:1px solid #f0d9a0" onclick="showPRequest(${x.id})" title="领导已批准维修：送厂拆解定损后，在详情点【📎 补充定损清单】录入维修项目+估价 → 再发起维修询价">🔧 待厂家定损→详情补录</span>`
          :((x.req_type=='设备维修'&&x.repair_stage)?`<span class="tag" style="background:#eef4ff;color:#1f6feb;border:1px solid #cfe0f5;cursor:pointer" onclick="showPRequest(${x.id})" title="维修阶段（点击查看详情：定损/询价/委托/完工）">${esc(x.repair_stage)}</span>`:tag(x.status))}</td>
        ${rejCell(x)}
        <td style="white-space:nowrap"><button class="lnk" onclick="showPRequest(${x.id})">详情</button>
        <button class="lnk" style="color:var(--s)" onclick="window.open('/api/prequests/${x.id}/download','_blank')">⬇️下载</button>
        <button class="lnk" style="color:#b08900" onclick="editPRequest(${x.id})">✏️修改</button>
        ${x.status=='草稿'?` <button class="lnk" style="color:var(--s);font-weight:600" onclick="submitPRequestDraft(${x.id})">📤 提交审批</button>`:''}
        ${(x.status=='待审批'||x.status=='已通过'||x.status=='已驳回')?` <button class="lnk" style="color:var(--o)" onclick="withdrawDoc('purchase_request',${x.id},'采购申请')">↩️撤回</button>`:''}
        ${x.status!='已作废'?` <button class="lnk" style="color:var(--d)" onclick="delDoc('purchase_request',${x.id},'采购申请')">🗑️删除</button>`:''}</td>`;
      });
  });
  id('prequestsTable').innerHTML=html;
}
// V11.284: 维修记录台账 — 所有维修单一览(阶段/预估/定损/实际/维修商/完工), 可检索可导出
async function showRepairLedger(){
  const r=await api('/repair-ledger');
  if(!r||!r.length){showDetail('🔧 维修记录','<div style="padding:10px;color:#999">暂无设备维修记录</div>','<button class="btn btn-o" onclick="closeMod()">关闭</button>');return}
  let tot=0,done=0,est=0,real=0;
  r.forEach(x=>{tot++;if(x.done_date)done++;est+=(x.est_amt||0);real+=(x.real_amt||0)});
  const rows=r.map(x=>`<tr>
    <td><b>${esc(x.req_no)}</b></td><td style="font-size:9px;color:#666">${esc((x.created_at||'').slice(0,10))}</td>
    <td>${esc(x.device||'—')}</td><td style="font-size:9px;color:#666">${esc((x.fault||'').slice(0,20)||'—')}</td>
    <td style="text-align:right">${(x.est_amt||0).toFixed(2)}</td>
    <td style="text-align:right">${(x.det_amt||0).toFixed(2)}</td>
    <td style="text-align:right;font-weight:700;color:${(x.real_amt||0)>0?'#c0392b':'#999'}">${(x.real_amt||0).toFixed(2)}</td>
    <td>${esc(x.vendor||'—')}</td>
    <td><span class="tag" style="background:#eef4ff;color:#1f6feb;border:1px solid #cfe0f5">${esc(x.stage||x.status||'')}</span></td>
    <td style="font-size:9px;color:#666">${esc(x.done_date||'—')}</td>
    <td><button class="lnk" onclick="closeMod();showPRequest(${x.id})">详情</button></td></tr>`).join('');
  const hh=`<div style="font-size:10px;color:#555;margin-bottom:6px">共 <b>${tot}</b> 张维修单 ｜ 已完工 <b style="color:#16a34a">${done}</b> 张 ｜ 预估合计 ¥${est.toFixed(2)} ｜ 实际合计 <b style="color:#c0392b">¥${real.toFixed(2)}</b> <span style="color:#999">（按阶段筛选请用上方下拉；点单号/详情查看原单）</span></div>
  <div style="overflow-x:auto;max-height:62vh;overflow-y:auto"><table class="tb" style="font-size:10px;min-width:1040px"><thead><tr><th>申请号</th><th>申请日期</th><th>设备</th><th>故障/内容</th><th>预估(元)</th><th>定损合计(元)</th><th>实际金额(元)</th><th>维修商</th><th>阶段</th><th>完工日期</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  showDetail('🔧 维修记录台账',hh,`<button class="btn btn-o" onclick="closeMod()">关闭</button><button class="btn btn-p btn-sm" onclick="window.open('/api/repair-ledger/export','_blank')">⬇️ 导出Excel</button>`);
}
// V11.154: 草稿提交审批 — 采购员检查后手动提交, 创建审批实例进入审批流
async function submitPRequestDraft(id){
  if(!confirm('确认提交审批？提交后进入审批流程，由领导审批。'))return;
  try{
    const r=await api(`/prequests/${id}/resubmit`,{method:'POST',body:JSON.stringify({})});
    if(r.success){alert(`✅ 已提交审批，进入审批流程`);loadPRequests();loadDashboard()}
    else alert(r.error||'提交失败');
  }catch(e){alert('提交失败:'+e.message)}
}
// 需求3: 采购申请驳回后可修改重提
// V8.0: 通用单据编辑(全字段, 保存实时生效) — 支持 申请/订单/合同/入库/出库/库存
let edCount = 0;
async function editDoc(bizType, bid, label){
  // 拉当前数据
  let data;
  if(bizType=='purchase_request'){const d=await api(`/prequests/${bid}`);data={request:d.request,items:d.items}}
  else if(bizType=='purchase_order'){const d=await api(`/orders/${bid}`);data={order:d.order,items:d.items}}
  else if(bizType=='contract'){const c=(await api('/contracts')).find(x=>x.id===bid);data={contract:c}}
  else if(bizType=='receiving'){const d=(await api('/receivings')).find(x=>x.id===bid);data={receiving:d,items:d.items||[]}}
  else if(bizType=='requisition'){const d=(await api('/requisitions')).find(x=>x.id===bid);data={requisition:d,items:[{item_name:d.item_name,spec:d.spec,quantity:d.quantity,unit:d.unit}]}}
  else if(bizType=='inventory'){const d=(await api('/inventory')).find(x=>x.id===bid);data={inventory:d}}
  else {alert('该类型暂不支持编辑');return}
  edCount = 0;
  let h = '';
  // ===== 采购申请 =====
  if(bizType=='purchase_request'){
    const r=data.request;
    const depts=await api('/departments').catch(()=>[]);
    const bs=await api('/budgets').catch(()=>[]);
    h=`<div style="font-size:9px;color:#666;margin-bottom:6px">✏️ 编辑 ${esc(r.req_no)} — 修改后保存实时生效${r.status=='已通过'||r.status=='待审批'?'，已审批单据将重新进入审批流':''}</div>
    <div class="fr"><div class="fg"><label class="fl2">申请部门</label><select class="fc" id="edDept">${depts.map(x=>`<option ${x.name==r.dept?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl2">预算科目</label><select class="fc" id="edBud">${bs.map(x=>`<option value="${x.code}" ${x.code==r.budget_code?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div></div>
    <div class="fr"><div class="fg"><label class="fl2">用途说明 *</label><input class="fc" id="edPurp" value="${esc(r.purpose||'')}"></div>
    <div class="fg"><label class="fl2">目标到货日</label><input class="fc" id="edDate" type="date" value="${esc(r.target_date||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">申请人</label><input class="fc" id="edReq" value="${esc(r.requester||'')}"></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="edRem" value="${esc(r.remark||'')}"></div></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px"><label class="fl2">物资明细(品名/规格/数量/单价/类别/厂家/到货日 均可改)</label><div id="edItems"></div>
    <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="edAddItem('purchase_request')">+ 添加一行</button></div>`;
  }
  // ===== 采购订单 =====
  else if(bizType=='purchase_order'){
    const o=data.order;
    h=`<div style="font-size:9px;color:#666;margin-bottom:6px">✏️ 编辑订单 ${esc(o.order_no)} — 保存实时生效</div>
    <div class="fr"><div class="fg"><label class="fl2">供应商 *</label><input class="fc" id="edSup" value="${esc(o.supplier||'')}"></div>
    <div class="fg"><label class="fl2">交易模式</label>
      <select class="fc" id="edMode" onchange="edModeTip()">
        <option ${o.trade_mode=='货到付款'?'selected':''}>货到付款</option><option ${o.trade_mode=='先款后货'?'selected':''}>先款后货</option>
        <option ${o.trade_mode=='月结'?'selected':''}>月结</option><option ${o.trade_mode=='预付定金'?'selected':''}>预付定金</option>
        <option ${!['货到付款','先款后货','月结','预付定金'].includes(o.trade_mode)?'selected':''}>自定义...</option>
      </select>
      <input class="fc" id="edModeCustom" placeholder="输入自定义交易模式" style="display:none;margin-top:3px" value="${esc(['货到付款','先款后货','月结','预付定金'].includes(o.trade_mode)?'':(o.trade_mode||''))}">
      <label class="fl2" style="margin-top:4px">结算方式</label>
      <select class="fc" id="edSettle" title="决定月底是否进【合同管理→月结汇总】；交易模式选「月结」时自动置为月结，可手工纠正">
        <option ${o.settle_type=='月结'?'':'selected'}>现结</option><option ${o.settle_type=='月结'?'selected':''}>月结</option>
      </select>
      <div style="font-size:8px;color:#999;margin-top:2px">月结订单月底按厂家汇总生成月度结算合同</div>
      <label class="fl2" style="margin-top:4px">付款方式(账期)</label>
      <input class="fc" id="edPayTerm" placeholder="如 月结30天 / 承兑汇票（留空不改）" value="${esc(o.pay_term||'')}">
    </div></div>
    <div class="fr"><div class="fg"><label class="fl2">需求部门</label><input class="fc" id="edReq" value="${esc(o.requester||'')}"></div>
    <div class="fg"><label class="fl2">品类</label><input class="fc" id="edCat" value="${esc(o.category||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">目标日</label><input class="fc" id="edDate" type="date" value="${esc(o.target_date||'')}"></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="edRem" value="${esc(o.remark||'')}"></div></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px"><label class="fl2">商品明细(品名/规格/数量/单价/税率 均可改, 金额自动重算)</label><div id="edItems"></div>
    <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="edAddItem('purchase_order')">+ 添加一行</button></div>`;
  }
  // ===== 合同 =====
  else if(bizType=='contract'){
    const c=data.contract;
    h=`<div style="font-size:9px;color:#666;margin-bottom:6px">✏️ 编辑合同 ${esc(c.contract_no)} — 保存实时生效</div>
    <div class="fr"><div class="fg"><label class="fl2">合同名称 *</label><input class="fc" id="edName" value="${esc(c.contract_name||'')}"></div>
    <div class="fg"><label class="fl2">供应商</label><input class="fc" id="edSup" value="${esc(c.supplier||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">金额(元)</label><input class="fc" id="edAmt" type="number" value="${c.amount||0}"></div>
    <div class="fg"><label class="fl2">签订日期</label><input class="fc" id="edSign" type="date" value="${esc((c.sign_date||'').slice(0,10))}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">开始日期</label><input class="fc" id="edStart" type="date" value="${esc((c.start_date||'').slice(0,10))}"></div>
    <div class="fg"><label class="fl2">结束日期</label><input class="fc" id="edEnd" type="date" value="${esc((c.end_date||'').slice(0,10))}"></div></div>
    <div class="fg"><label class="fl2">合同内容</label><textarea class="fc" id="edContent" rows="3" style="font-size:9px">${esc(c.content||'')}</textarea></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="edRem" value="${esc(c.remark||'')}"></div>`;
  }
  // ===== 入库单 =====
  else if(bizType=='receiving'){
    const r=data.receiving;
    h=`<div style="font-size:9px;color:#666;margin-bottom:6px">✏️ 编辑入库单 ${esc(r.receive_no)} — 保存实时生效</div>
    <div class="fr"><div class="fg"><label class="fl2">仓库</label><input class="fc" id="edWh" value="${esc(r.warehouse||'主库房')}"></div>
    <div class="fg"><label class="fl2">验收人</label><input class="fc" id="edInsp" value="${esc(r.inspector||'')}"></div></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="edRem" value="${esc(r.remark||'')}"></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px"><label class="fl2">商品明细(品名/规格/数量/单位 均可改)</label><div id="edItems"></div>
    <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="edAddItem('receiving')">+ 添加一行</button></div>`;
  }
  // ===== 出库单 =====
  else if(bizType=='requisition'){
    const r=data.requisition;
    h=`<div style="font-size:9px;color:#666;margin-bottom:6px">✏️ 编辑出库单 ${esc(r.req_no)} — 保存实时生效</div>
    <div class="fr"><div class="fg"><label class="fl2">部门</label><input class="fc" id="edDept" value="${esc(r.dept||'')}"></div>
    <div class="fg"><label class="fl2">领用人</label><input class="fc" id="edReq" value="${esc(r.requester||'')}"></div></div>
    <div class="fg"><label class="fl2">用途</label><input class="fc" id="edPurp" value="${esc(r.purpose||'')}"></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px"><label class="fl2">商品明细(品名/规格/数量 均可改)</label><div id="edItems"></div>
    <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="edAddItem('requisition')">+ 添加一行</button></div>`;
    const its = (await api('/requisitions')).find(x=>x.id===bid);
    const items = its && its.item_count>1 ? [] : [{item_name:r.item_name,spec:r.spec,quantity:r.quantity,unit:r.unit}];
    // 尝试从 requisition_items 拿明细
    try{
      const dd = await api(`/requisitions/${bid}`);
      if(dd && dd.items && dd.items.length) data.items = dd.items;
    }catch(e){}
    (data.items||items).forEach(it=>edAddItem('requisition', it));
  }
  // ===== 库存 =====
  else if(bizType=='inventory'){
    const inv=data.inventory;
    h=`<div style="font-size:9px;color:#666;margin-bottom:6px">✏️ 编辑库存物资 ${esc(inv.item_name)} — 保存实时生效</div>
    <div class="fr"><div class="fg"><label class="fl2">物资名称 *</label><input class="fc" id="edName" value="${esc(inv.item_name||'')}"></div>
    <div class="fg"><label class="fl2">规格型号</label><input class="fc" id="edSpec" value="${esc(inv.spec||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">单位</label><input class="fc" id="edUnit" value="${esc(inv.unit||'个')}"></div>
    <div class="fg"><label class="fl2">库存数量</label><input class="fc" id="edQty" type="number" value="${inv.quantity||0}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">含税单价(元)</label><input class="fc" id="edPrice" type="number" value="${inv.price||0}"></div>
    <div class="fg"><label class="fl2">安全库存</label><input class="fc" id="edSafe" type="number" value="${inv.safe_stock||0}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">最大库存</label><input class="fc" id="edMax" type="number" value="${inv.max_stock||0}"></div>
    <div class="fg"><label class="fl2">仓库</label><input class="fc" id="edWh" value="${esc(inv.warehouse||'主库房')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">供应商</label><input class="fc" id="edSup" value="${esc(inv.supplier||'')}"></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="edRem" value="${esc(inv.remark||'')}"></div></div>`;
  }
  id('dmTitle').textContent='✏️ 编辑 '+label;
  id('dmBody').innerHTML=h;
  // 渲染后填充明细(必须等 edItems 存在于 DOM)
  if(data && data.items && data.items.length && bizType!='contract' && bizType!='inventory'){
    data.items.forEach(it=>edAddItem(bizType, it));
  }
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveEditDoc('${bizType}',${bid},'${label}')">💾 保存修改</button>`;
}
// 编辑表单明细行
function edAddItem(bizType, it){
  const c=++edCount;
  it=it||{};
  let cols='';
  if(bizType=='purchase_request'){
    cols=`<input placeholder="品名" id="edN${c}" value="${esc(it.item_name||'')}" style="flex:1.6;min-width:70px"><input placeholder="规格" id="edS${c}" value="${esc(it.spec||'')}" style="flex:1;min-width:50px"><input placeholder="数量" id="edQ${c}" type="number" value="${it.quantity||1}" style="width:48px"><select id="edU${c}" style="width:42px"><option>个</option><option>箱</option><option>桶</option><option>条</option></select><input placeholder="单价" id="edP${c}" type="number" value="${it.estimated_price||0}" style="width:55px">`;
  } else if(bizType=='purchase_order'){
    cols=`<input placeholder="品名" id="edN${c}" value="${esc(it.item_name||'')}" style="flex:1.6;min-width:70px"><input placeholder="规格" id="edS${c}" value="${esc(it.spec||'')}" style="flex:1;min-width:50px"><input placeholder="数量" id="edQ${c}" type="number" value="${it.quantity||1}" style="width:48px"><input placeholder="单价" id="edP${c}" type="number" value="${it.price||0}" style="width:55px"><input placeholder="税率%" id="edT${c}" type="number" value="${it.tax_rate??''}" style="width:45px">`;
  } else if(bizType=='receiving'){
    cols=`<input placeholder="品名" id="edN${c}" value="${esc(it.item_name||'')}" style="flex:1.6;min-width:70px"><input placeholder="规格" id="edS${c}" value="${esc(it.spec||'')}" style="flex:1;min-width:50px"><input placeholder="数量" id="edQ${c}" type="number" value="${it.quantity||1}" style="width:48px"><input placeholder="单位" id="edU${c}" value="${esc(it.unit||'个')}" style="width:42px">`;
  } else if(bizType=='requisition'){
    cols=`<input placeholder="品名" id="edN${c}" value="${esc(it.item_name||'')}" style="flex:1.6;min-width:70px"><input placeholder="规格" id="edS${c}" value="${esc(it.spec||'')}" style="flex:1;min-width:50px"><input placeholder="数量" id="edQ${c}" type="number" value="${it.quantity||1}" style="width:48px">`;
  }
  id('edItems').insertAdjacentHTML('beforeend',`<div style="display:flex;gap:4px;margin:2px 0;align-items:center" id="editm${c}">${cols}<span onclick="this.parentElement.remove()" style="cursor:pointer;color:var(--d);font-size:12px">✕</span></div>`);
}
// 保存编辑(收集表单 → 提交 → 刷新)
async function saveEditDoc(bizType, bid, label){
  const d={};
  if(bizType=='purchase_request'){
    d.dept=id('edDept')?.value;d.budget_code=id('edBud')?.value;d.purpose=id('edPurp')?.value;
    d.target_date=id('edDate')?.value;d.requester=id('edReq')?.value;d.remark=id('edRem')?.value;
    d.items=[];
    document.querySelectorAll('[id^="editm"]').forEach(el=>{
      const c=el.id.replace('editm','');const n=id('edN'+c)?.value;
      if(n)d.items.push({item_name:n,spec:id('edS'+c)?.value||'',quantity:parseFloat(id('edQ'+c)?.value)||1,unit:id('edU'+c)?.value||'个',estimated_price:parseFloat(id('edP'+c)?.value)||0});
    });
  } else if(bizType=='purchase_order'){
    d.supplier=id('edSup')?.value;
    let tm=id('edMode')?.value;
    if(tm=='自定义...'){
      const cv=(id('edModeCustom')?.value||'').trim();
      if(!cv){alert('请输入自定义交易模式');return}
      tm=cv;
    }
    d.trade_mode=tm;d.requester=id('edReq')?.value;
    // V11.336 结算方式/付款方式(账期): 结算方式决定月底是否进月结汇总; 账期文本留空则不改动原值
    d.settle_type=(id('edSettle')?.value||'现结');
    const _pt=(id('edPayTerm')?.value||'').trim();
    if(_pt)d.pay_term=_pt;
    d.category=id('edCat')?.value;d.target_date=id('edDate')?.value;d.remark=id('edRem')?.value;
    d.items=[];
    document.querySelectorAll('[id^="editm"]').forEach(el=>{
      const c=el.id.replace('editm','');const n=id('edN'+c)?.value;
      if(n)d.items.push({item_name:n,spec:id('edS'+c)?.value||'',quantity:parseFloat(id('edQ'+c)?.value)||1,price:parseFloat(id('edP'+c)?.value)||0,tax_rate:(id('edT'+c)?.value==='')?null:parseFloat(id('edT'+c)?.value)});
    });
  } else if(bizType=='contract'){
    d.contract_name=id('edName')?.value;d.supplier=id('edSup')?.value;d.amount=parseFloat(id('edAmt')?.value)||0;
    d.sign_date=id('edSign')?.value;d.start_date=id('edStart')?.value;d.end_date=id('edEnd')?.value;
    d.content=id('edContent')?.value;d.remark=id('edRem')?.value;
  } else if(bizType=='receiving'){
    d.warehouse=id('edWh')?.value;d.inspector=id('edInsp')?.value;d.remark=id('edRem')?.value;
    d.items=[];
    document.querySelectorAll('[id^="editm"]').forEach(el=>{
      const c=el.id.replace('editm','');const n=id('edN'+c)?.value;
      if(n)d.items.push({item_name:n,spec:id('edS'+c)?.value||'',quantity:parseFloat(id('edQ'+c)?.value)||1,unit:id('edU'+c)?.value||'个'});
    });
  } else if(bizType=='requisition'){
    d.dept=id('edDept')?.value;d.requester=id('edReq')?.value;d.purpose=id('edPurp')?.value;
    d.items=[];
    document.querySelectorAll('[id^="editm"]').forEach(el=>{
      const c=el.id.replace('editm','');const n=id('edN'+c)?.value;
      if(n)d.items.push({item_name:n,spec:id('edS'+c)?.value||'',quantity:parseFloat(id('edQ'+c)?.value)||1,unit:'个'});
    });
  } else if(bizType=='inventory'){
    d.item_name=id('edName')?.value;d.spec=id('edSpec')?.value;d.unit=id('edUnit')?.value;
    d.quantity=parseFloat(id('edQty')?.value)||0;d.price=parseFloat(id('edPrice')?.value)||0;
    d.safe_stock=parseFloat(id('edSafe')?.value)||0;d.max_stock=parseFloat(id('edMax')?.value)||0;
    d.warehouse=id('edWh')?.value;d.supplier=id('edSup')?.value;d.remark=id('edRem')?.value;
  }
  if(!d.items||!d.items.length){
    if(bizType!='contract'&&bizType!='inventory'){alert('请至少保留一行明细');return}
  }
  const r=await api(`/docs/${bizType}/${bid}/update`,{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert('✅ '+r.message);closeMod();refreshAfterDel(bizType)}
  else alert('❌ '+(r.error||'保存失败'));
}
async function editPRequest(oid){
  window.__prDraftOn=false; // V11.237: 编辑已有申请不写本地草稿
  // V11.187: 修改采购申请 = 新建申请同一套表单(布局/字段/明细行/附件/加急/类型完全一致), 仅预填当前值
  const d=await api(`/prequests/${oid}`),r=d.request,items=d.items||[];
  id('dmTitle').textContent='📝 修改采购申请 '+r.req_no;
  const depts=await api('/departments').catch(()=>[]);
  const bs=await api('/budgets').catch(()=>[]);
  // 整单附件回显(原有附件+可继续加)
  reqAtts=[];try{reqAtts=JSON.parse(r.attachments||'[]')}catch(e){}
  id('dmBody').innerHTML=`
    <div class="fr"><div class="fg"><label class="fl2">申请单号</label><input class="fc" id="fReqNo" readonly value="${esc(r.req_no)}" style="background:#f5f5f5"></div>
    <div class="fg"><label class="fl2">申请日期</label><input class="fc" id="fReqApplyDate" readonly value="${esc(r.apply_date||'')}" style="background:#f5f5f5"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">业务类型 *</label><select class="fc" id="fReqType" onchange="reqTypeChanged(true)"><option value="物资采购">📦 物资采购（买物资/设备）</option><option value="设备维修">🔧 设备维修（修设备/小额维修）</option><option value="应急紧急采购">⚡ 应急紧急采购（工地抢险急用·先入库后补资料）</option></select></div>
    <div class="fg"><label class="fl2" id="fReqTypeTip" style="color:#b76e00;font-size:9px;align-self:center">📦 买物资: 填物资名称/规格/数量</label></div></div>
    <div id="repairFields" style="display:none;border:1px solid #f0d9b5;background:#fffaf2;border-radius:6px;padding:6px;margin-bottom:6px">
      <div style="font-size:9px;color:#8a6d3b;margin-bottom:4px">🔧 维修信息（维修业务并入采购申请办理；压高压胶管/打黄油/补胎补气等小额透明维修也在此发起）</div>
      <div class="fr"><div class="fg"><label class="fl2">故障设备名称 *</label><input class="fc" id="fReqDev" maxlength="100" placeholder="如: 3号装载机变速箱"></div>
      <div class="fg"><label class="fl2">使用地点</label><input class="fc" id="fReqLoc" maxlength="100" placeholder="如: 生产车间 / 1号线"></div>
      <div class="fg"><label class="fl2">故障描述 / 维修内容 *</label><input class="fc" id="fReqFault" maxlength="300" placeholder="如: 异响漏油, 需厂家拆解定损"></div></div>
      <div style="font-size:8px;color:#999;margin-top:3px">设备送厂家拆解定损后，维修项目清单可补录到下方明细表（物品=维修项目/备件）或整单附图上传定损单。</div>
    </div>
    <div class="fr"><div class="fg"><label class="fl2">申请部门</label>${dselHtml('fReqDept',depts,r.dept,'请选择（选填）','')}</div>
    <div class="fg"><label class="fl2">预算科目</label><select class="fc" id="fReqBud"><option value="">无</option></select></div></div>
    <div class="fr"><div class="fg"><label class="fl2">用途说明 *</label><input class="fc" id="fReqPurp" maxlength="200" value="${esc(r.purpose||'')}"></div>
    <div class="fg"><label class="fl2" id="fReqDateLbl">目标到货日 *</label><input class="fc" id="fReqDate" type="date" value="${esc(r.target_date||'')}"></div></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="fReqRem" maxlength="300" value="${esc(r.remark||'')}"></div>
    <div class="fr"><div class="fg" style="display:flex;align-items:center;gap:6px;padding-top:6px"><input type="checkbox" id="fReqUrgent" style="width:14px;height:14px" ${r.urgent?'checked':''}> <label style="color:#e74c3c;font-weight:600">加急审批</label></div>
    <div class="fg"><label class="fl2">附件上传</label><input class="fc" id="fReqFiles" type="file" multiple onchange="uploadReqAtt(this)"></div></div>
    <div id="reqAttList" style="font-size:9px;color:#666;margin-top:2px"></div>
    ${((r.status=='已驳回'||(r.status=='草稿'&&(r.reject_count||0)>0))&&r.rejected_reason)?`<div style="font-size:9px;color:var(--d);padding:4px 8px;background:#fff5f5;border-radius:4px;margin:4px 0">❌ 驳回原因：${esc(r.rejected_reason)}${r.rejected_by?`（${esc(r.rejected_by)} ${esc((r.rejected_at||'').slice(5,16))}）`:''}</div>`:''}
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px">
      <label class="fl2" id="reqDetailTitle">采购物资明细</label>
      <div style="font-size:9px;color:#8a6d3b;background:#fff8e6;border-radius:4px;padding:3px 6px;margin:2px 0" id="reqDetailTip">✏️ <b>品牌由采购员指定</b>（如 联想/格力，或填"不限"）——发起询价后商家按指定品牌报价；<b>指定质保期(如24个月)同为必填</b>，外网报价不得低于；填品名自动带出库存；用途见上方"用途说明"。表格较宽可左右滑动。</div>
      <div style="overflow-x:auto"><table class="tb" style="font-size:10px;min-width:930px;margin-top:3px"><thead id="reqThHead"></thead><tbody id="reqItemList"></tbody></table></div>
        <div id="reqAddBtns" style="margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button class="btn btn-o btn-sm" onclick="addReqItem()">+ 添加一行</button><button class="btn btn-o btn-sm reqmatonly" onclick="reqPasteFromExcel()">📋 从Excel粘贴</button><span class="reqmatonly" style="color:#999;font-size:9px">粘贴识别 品牌/名称/规格/数量 等列</span></div>
    </div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button>
    <button class="btn btn-w" onclick="doSavePReq(true)">💾 存草稿</button>
    <button class="btn btn-p" onclick="doSavePReq()">✅ 保存并提交审批</button>`;
  // 预算回显
  id('fReqBud').innerHTML='<option value="">无</option>'+bs.map(b=>`<option value="${b.code}" ${b.code==r.budget_code?'selected':''}>${esc(b.name)} (¥${(b.annual_budget||0).toFixed(0)})</option>`).join('');
  // V11.252: 业务类型回显(物资采购/设备维修, 历史单据默认物资) + 维修字段 + 联动
  id('fReqType').value=((r.req_type||'物资采购')=='设备维修')?'设备维修':'物资采购';
  if(id('fReqDev'))id('fReqDev').value=r.repair_device||'';
  if(id('fReqFault'))id('fReqFault').value=r.repair_fault||'';
  if(id('fReqLoc'))id('fReqLoc').value=r.repair_location||'';
  reqTypeChanged();
  // 整单附件列表回显
  reqAtts.forEach(a=>{const _wrap=document.createElement('div');_wrap.style.display='flex';_wrap.style.alignItems='center';_wrap.style.gap='6px';_wrap.innerHTML=`<a href="/uploads/${esc(a)}" target="_blank" style="color:#3370ff">📄 ${esc(a.split('/').pop())}</a><span onclick="this.parentElement.remove()" style="cursor:pointer;color:var(--d)">✕</span>`;id('reqAttList').appendChild(_wrap)});
  // 明细行回显(富字段)
  reqItemCount=0;id('reqItemList').innerHTML='';
  if(items.length)items.forEach(it=>addReqItem(it));
  else addReqItem();
}
// V11.187: 修改采购申请 — 保存动作(doSavePReq)统一在下方; doResubmit 为兼容旧入口包装
async function doResubmit(oid){
  // V11.187: 修改采购申请保存 — 读取与新建一致的字段集(类型/加急/附件/富明细行)
  await doSavePReq(false,oid);
}
async function doSavePReq(asDraft,oid){
  // asDraft=true 存草稿(不进审批); false 保存并提交审批
  const items=[];let _bad=null;
  document.querySelectorAll('#reqItemList [id^="ritem"]').forEach(d=>{
    const i=d.id.replace('ritem','');
    const n=id('rin'+i)?.value;
    if(n){
      const _q=parseFloat(id('riq'+i)?.value)||0;
      // V11.245: 请购数量必填且>0
      if(!(_q>0)){if(!_bad)_bad='「'+n+'」请购数量必须大于0';return}
      items.push({item_name:n,spec:id('ris'+i)?.value||'',quantity:_q,unit:id('riu'+i)?.value||'个',estimated_price:parseFloat(id('rip'+i)?.value)||0,category:id('ric'+i)?.value||'',brand_param:id('rib'+i)?.value||'',arrival_date:id('ria'+i)?.value||'',usage:id('ruse'+i)?.value||'',remark:id('rir'+i)?.value||'',attach:id('riatt'+i)?.dataset?.attach||''});
    }
  });
  if(_bad){alert(_bad);return}
  const _rtEd=(id('fReqType')?.value||'物资采购');
  if(!items.length&&_rtEd!='设备维修'){alert('请填至少一行物资');return}
  // V11.252: 维修类空明细时须填故障设备+描述(草稿可暂存)
  if(!asDraft&&_rtEd=='设备维修'){
    const _dev=(id('fReqDev')?.value||'').trim(),_flt=(id('fReqFault')?.value||'').trim();
    if(!_dev||!_flt){alert('维修类申请请填写故障设备名称与故障描述');return}
  }
  // V11.255: 到货/完工时间管控(编辑保存)
  if(!asDraft){
    const _dc=reqDateCheck(false);
    if(_dc){
      if(_dc.startsWith('err:')){alert(_dc.slice(4));return}
      if(_dc.startsWith('ask:')&&!confirm(_dc.slice(4)))return;
    }
  }
  const body={purpose:id('fReqPurp').value,dept:id('fReqDept')?.value||'',budget_code:id('fReqBud')?.value||'',
    target_date:id('fReqDate').value,remark:id('fReqRem')?.value||'',req_type:_rtEd,repair_device:id('fReqDev')?.value||'',repair_fault:id('fReqFault')?.value||'',repair_location:id('fReqLoc')?.value||'',
    urgent:id('fReqUrgent')?.checked?1:0,attachments:reqAtts||[],apply_date:(id('fReqApplyDate')?.value||'').replace(/年/g,'-').replace(/月/g,'-').replace(/日/g,''),items};
  if(asDraft)body.draft=true;
  const r=await api(`/prequests/${oid}/resubmit`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert(asDraft?'✅ 已存草稿（未提交审批，可稍后继续修改再提交）':'✅ 已保存修改并提交审批，进入审批流程');closeMod();loadPRequests();loadDashboard();loadApprovals&&loadApprovals()}
  else alert(r.error||'保存失败');
}
async function showPRequest(pid){
  // V11.150: 防连点(600ms内重复点击忽略) + 最新打开者优先(慢响应不覆盖新内容)
  if(__guardOpen('pr:'+pid))return;
  const my=++__dmSeq;
  // V11.140: 点击详情立即弹窗加载中, 数据到了再填充
  showDetail('📝 采购申请 #'+pid,'<div class="loading">加载中...</div>');
  let d;
  try{d=await api(`/prequests/${pid}`)}catch(e){if(my!==__dmSeq)return;id('dmBody').innerHTML='<div style="padding:20px;text-align:center;color:#c0392b;font-size:11px">⚠️ 加载失败(网络较慢)，请点击重试 <button class="btn btn-p btn-sm" onclick="showPRequest('+pid+')">重试</button></div>';return}
  const r=d.request,items=d.items,approvals=d.approvals;
  window.__rejItems=[];  // V11.185: 本单被驳回条目集合(统一字符串比较)
  try{window.__rejItems=(r.rejected_items||'')=='__all__'?items.map(x=>String(x.id)):(JSON.parse(r.rejected_items||'[]')||[]).map(String)}catch(e){}
  const _rtSh=((r.req_type||'物资采购')=='设备维修')?'设备维修':'物资采购';
  const _showRep = _rtSh=='设备维修' || (r.repair_converted==1);  // V11.254: 转物资后仍显示维修痕迹
  // V11.252/254: 详情页顶部维修类信息块(审批人一眼识别维修/物资 + 设备/故障 + 选商状态 + 转物资标记)
  const _canOp = ['系统管理员','采购员'].includes(ME.role) || ME.name==r.requester;
  const _repDone = (r.repair_done_date||'').trim();  // V11.258 完工登记标记
  let _entrustTxt='', _entrustBtns='';
  if(_showRep && !r.repair_converted){
    if(_repDone){
      _entrustTxt=`<div style="background:#e8f5e9;border:1px solid #a5d6a7;color:#2e7d32;border-radius:4px;padding:4px 8px;font-size:9px;margin-top:4px">✅ <b>已完工（${esc(_repDone)}）</b>：${esc(r.repair_result||'维修完成')} — 维修件不进库存，本单闭环留痕</div>`;
    } else if(r.repair_entrust_type=='direct'){
      _entrustTxt=`<div style="background:#e8f5e9;border:1px solid #a5d6a7;color:#2e7d32;border-radius:4px;padding:4px 8px;font-size:9px;margin-top:4px">🤝 已直接委托 <b>${esc(r.repair_vendor||'')}</b> ¥${(+r.repair_amount||0).toFixed(2)}（小额透明维修·不走多家询价，线下执行，完工后请登记）</div>`;
      if(_canOp)_entrustBtns=`<div style="margin-top:5px"><button class="btn btn-p btn-sm" onclick="repairDoneUI(${r.id})">✅ 登记完工</button></div>`;
    } else if(d.order){
      _entrustTxt=`<div style="background:#e8f5e9;border:1px solid #a5d6a7;color:#2e7d32;border-radius:4px;padding:4px 8px;font-size:9px;margin-top:4px">📦 已生成维修订单 <b>${esc(d.order.order_no)}</b>（${esc(d.order.status)}；维修项目不是库存物资，不走入库流程，完工后请登记闭环）</div>`;
      if(_canOp)_entrustBtns=`<div style="margin-top:5px"><button class="btn btn-p btn-sm" onclick="repairDoneUI(${r.id})">✅ 登记完工</button></div>`;
    } else if(d.inq && ['询价中','待定标','定标审批中'].includes(d.inq.status)){
      _entrustTxt=`<div style="background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:4px;padding:4px 8px;font-size:9px;margin-top:4px">🔨 维修询价 <b>${esc(d.inq.inq_no)}</b>（${esc(d.inq.status)}，统一开标比价确定维修商后，回到本单登记完工）</div>`;
    } else if(d.inq){
      _entrustTxt=`<div style="background:#f5f5f5;border:1px solid #ddd;color:#777;border-radius:4px;padding:4px 8px;font-size:9px;margin-top:4px">🔨 维修询价 <b>${esc(d.inq.inq_no)}</b>（${esc(d.inq.status)}）</div>`;
    } else if(r.repair_done_date && !(d.inq && ['询价中','待定标','定标审批中'].includes(d.inq.status))){  // V11.283: 已完工→不再显示"补充定损清单/发起询价"等误点按钮
      _entrustTxt=`<div style="background:#e8f5e9;border:1px solid #b7dfc0;color:#1b7a3d;border-radius:4px;padding:4px 8px;font-size:9px;margin-top:4px">✅ 已完成维修（完工登记 ${esc(r.repair_done_date)}）${r.repair_result?'：'+esc(String(r.repair_result).slice(0,60)):''} ｜ 维修件不进库存，本单已闭环。定损资料见下方「📎 附件」</div>`;
    } else if(['已通过','已下单'].includes(r.status) && _canOp){
      _entrustTxt=`<div style="color:#b7791f;font-size:9px;margin-top:4px">⏳ 待选商：厂家拆解定损后 ①点「📎 补充定损清单」录入维修项目/备件及估价 → ②发起维修询价（3-4家，24小时统一开标）或小额透明维修直接委托（压高压胶管/打黄油/补胎补气，不走询价）；维修项目不是库存物资，完成后点「✅ 登记完工」闭环（不进库存）</div>`;
      _entrustBtns=`<div style="margin-top:5px;display:flex;gap:4px;flex-wrap:wrap"><button class="btn btn-o btn-sm" onclick="appendRepairItems(${r.id})">📎 补充定损清单</button> <button class="btn btn-o btn-sm" onclick="showInquiryForm(${r.id})">🔨 发起维修询价</button> <button class="btn btn-o btn-sm" style="color:#8a4b0f;border-color:#d9a05b" onclick="repairDirect(${r.id})">🤝 小额直接委托</button> <button class="btn btn-o btn-sm" style="color:#c0392b;border-color:#e6a5a5" onclick="convertPReq(${r.id})">🔁 定损不可修→转物资</button></div>`;
    }
  }
  let h='';
  if(_showRep){
    h+=`<div style="background:#fff8f0;border:1px solid #f0d9b5;color:#8a4b0f;font-size:10px;padding:5px 8px;border-radius:4px;margin-bottom:6px">${r.repair_converted?'⚠️':'🔧'} <b>${r.repair_converted?'原设备维修申请（已转物资采购）':'设备维修申请'}</b>${r.repair_device?` ｜ 设备: <b>${esc(r.repair_device)}</b>`:''}${r.repair_location?` ｜ 使用地点: <b>${esc(r.repair_location)}</b>`:''}${r.repair_fault?`<br>故障描述: ${esc(r.repair_fault)}`:''}${r.repair_converted?'<br><span style="color:#c0392b">已按定损结论变更为物资采购，走寻价比价采购新设备（维修痕迹保留）</span>':''}${_entrustTxt}</div>${_entrustBtns}`;
  }
  // V11.285: 维修金额变更确认 / 小额直接委托审批 状态提示
  if(_showRep){
    const _cst=r.repair_change_status||'';
    if(_cst==='待确认') h+=`<div style="background:#fff5f5;border:1px solid #f5c6c6;color:#c0392b;font-size:10px;padding:5px 8px;border-radius:4px;margin:4px 0"><b>⚠️ 定损金额超原审批预估 ¥${(r.repair_change_amt||0).toFixed(2)}</b>：维修变更审批中（分管领导确认后才能继续询价/委托）</div>`;
    else if(_cst==='已确认') h+=`<div style="background:#e8f5e9;border:1px solid #b7dfc0;color:#1b7a3d;font-size:10px;padding:5px 8px;border-radius:4px;margin:4px 0">✅ 定损超预估 ¥${(r.repair_change_amt||0).toFixed(2)} 已经分管领导确认</div>`;
    else if(_cst==='已驳回') h+=`<div style="background:#fdeaea;border:1px solid #f0b8b8;color:#c0392b;font-size:10px;padding:5px 8px;border-radius:4px;margin:4px 0">❌ 定损超预估 ¥${(r.repair_change_amt||0).toFixed(2)} 被驳回：请调整定损清单或撤回后重新提交</div>`;
    const _et=r.repair_entrust_type||'';
    if(_et==='direct_pending') h+=`<div style="background:#fff8f0;border:1px solid #f0d9b5;color:#8a4b0f;font-size:10px;padding:5px 8px;border-radius:4px;margin:4px 0">⏳ 小额直接委托 ${esc(r.repair_vendor||'')} ¥${(r.repair_amount||0).toFixed(2)} 待分管领导审批，通过后生效</div>`;
    if(_et==='direct_rejected') h+=`<div style="background:#fdeaea;border:1px solid #f0b8b8;color:#c0392b;font-size:10px;padding:5px 8px;border-radius:4px;margin:4px 0">❌ 小额直接委托被驳回：可重新登记，或改走维修询价</div>`;
  }
  h+=`<div class="c2"><div><dt>编号</dt><dd><b>${esc(r.req_no)}</b></dd><dt>部门</dt><dd>${esc(r.dept)}</dd><dt>申请人</dt><dd>${esc(r.requester)}</dd><dt>预算科目</dt><dd>${esc(r.budget_code||'-')}</dd></div>
    <div><dt>用途</dt><dd>${esc(r.purpose)}</dt><dt>目标日</dt><dd>${r.target_date||'-'}</dd><dt>状态</dt><dd>${tag(r.status)}${(r.reject_count||0)>0?` <span style="font-size:9px;color:#c0392b;background:#fdeaea;border-radius:3px;padding:1px 5px">已驳回${r.reject_count}次</span>`:''}</dd></div></div>
    <h4 style="font-size:10px;margin:6px 0 3px">📋 物资明细</h4>
    <div style="overflow-x:auto"><table class="tb" style="font-size:10px;min-width:700px"><thead><tr><th>#</th><th>物品名称</th><th>规格型号</th><th>单位</th><th>库存</th><th>请购数量</th><th style="min-width:110px">品牌（指定）</th><th>类别/用途/备注</th></tr></thead><tbody>`;
  items.forEach((i,ix)=>{
    const isRej=window.__rejItems.includes(String(i.id));
    const _f=v=>(v===null||v===undefined||String(v).trim()==='')?'—':v;
    const _sub=[];
    if(i.category)_sub.push('类别:'+i.category);
    if(i.usage)_sub.push('用途:'+i.usage);
    if(i.remark)_sub.push('备注:'+i.remark);
    h+=`<tr style="${isRej?'background:#fdeaea;':''}">
      <td style="text-align:center;color:#999">${ix+1}</td>
      <td>${isRej?'❌ ':''}<b>${esc(i.item_name)}</b>${isRej?`<span style="color:#c0392b;font-size:8px;margin-left:4px;font-weight:700">已驳回</span>`:''}</td>
      <td>${esc(_f(i.spec))}</td><td>${esc(_f(i.unit))}</td>
      <td style="text-align:center;color:${(i.stock_qty||0)>0?'#16a34a':'#c0392b'};font-weight:600;white-space:nowrap">${(i.stock_qty||0)>0?i.stock_qty:'无货'}</td>
      <td style="text-align:center;font-weight:700">${i.quantity}</td>
      <td><b style="color:#b7791f">${esc(_f(i.brand_param))}</b></td>
      <td>${_sub.length?_sub.map(x=>esc(x)).join('<br>'):'—'}${i.attach?`<br><a href="/uploads/${esc(i.attach)}" target="_blank" style="color:#3370ff;font-size:9px" title="查看该物资附图">📎附图</a> <img src="/uploads/${esc(i.attach)}" onerror="this.style.display='none'" onclick="window.open('/uploads/${esc(i.attach)}','_blank')" style="max-width:80px;max-height:52px;vertical-align:middle;border:1px solid #dfe6f0;border-radius:3px;margin-top:2px;cursor:zoom-in">`:''}</td>
    </tr>`});
  h+=`</tbody></table></div>`;
  // V11.184: 审批进度统一由 approvalFlowBox 的 loadApprovalFlow 渲染(含同意/驳回+附件), 不再内联
  if(r.urgent)h='<div style="background:#fff5f5;border:1px solid #f5c6c6;color:#e74c3c;font-weight:700;font-size:10px;padding:4px 8px;border-radius:4px;margin-bottom:6px">🚨 加急审批</div>'+h;
  if(r.attachments){
    try{
      const atts=JSON.parse(r.attachments||'[]');
      if(atts.length)h+=`<h4 style="font-size:10px;margin:6px 0 3px">📎 附件</h4><div style="font-size:9px">${atts.map(a=>{
        const _n=String(a).split('/').pop().toLowerCase();
        const _img=_n.endsWith('.png')||_n.endsWith('.jpg')||_n.endsWith('.jpeg')||_n.endsWith('.gif')||_n.endsWith('.webp')||_n.endsWith('.bmp');
        return `<div style="margin:2px 0">${_img?`<img src="/uploads/${esc(a)}" onclick="window.open('/uploads/${esc(a)}','_blank')" style="max-width:130px;max-height:90px;vertical-align:middle;border:1px solid #dfe6f0;border-radius:4px;cursor:zoom-in" title="点击查看大图"> `:''}<a href="/uploads/${esc(a)}" target="_blank" style="color:#3370ff">${_img?'查看原图':'📄 '+esc(String(a).split('/').pop())}</a></div>`}).join('')}</div>`;
    }catch(e){}
  }
  const btns=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="lnk" style="color:#7c5cff" onclick="showDocOps('purchase_request',${r.id},'申请单 ${esc(r.req_no)}')">🕘 操作记录</button>
    <button class="btn btn-p btn-sm" onclick="window.open('/api/prequests/${r.id}/${r.req_type=='设备维修'?'repair-download':'download'}','_blank')">${r.req_type=='设备维修'?'🖨️ 打印维修（加工）申请单':'⬇️ 下载申请单'}</button>
    <button class="btn btn-o btn-sm" style="color:#7c5cff" onclick="showChain('purchase_request',${r.id})">🔗 链路</button>
    ${(ME.role=='系统管理员'||ME.name==r.requester)?`<button class="btn btn-o btn-sm" style="color:#e67e22;border-color:#e67e22" onclick="urgentRemind('purchase_request',${r.id})">⏰ 钉钉加急提醒</button>`:''}
    ${((r.status=='已驳回'||(r.status=='草稿'&&(r.reject_count||0)>0))&&(ME.role=='系统管理员'||ME.name==r.requester))?`<button class="btn btn-p btn-sm" style="background:#16a34a;border-color:#16a34a" onclick="resubmitDoc('purchase_request',${r.id},'申请单','${esc(r.req_no)}')">🔄 再次提交审批</button>`:''}`;
  if(my!==__dmSeq)return;  // V11.150: 已被更新的详情打开覆盖则丢弃
  showDetail(`申请单 ${r.req_no}`,h+'<div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>',btns);
  loadApprovalFlow('purchase_request',pid,'approvalFlowBox');
  loadRejectLogs('purchase_request',pid,'rejectLogsBox');
}

// ── 三方询价 (V11.0) ──
let IQ_SUPS=0;
async function loadInquiries(){
  const rows=await api('/inquiries');
  // V11.295(重做V11.289, 上次被另一台机器的merge覆盖): 询价按 物资/维修 分类查看
  const _fT=id('inqTypeFilter')?.value||'', _fS=id('inqStatusFilter')?.value||'';
  let list=rows;
  if(_fT) list=list.filter(x=>((x.req_type||'物资采购')===_fT));
  if(_fS) list=list.filter(x=>(x.status||'')===_fS);
  const _fE=id('ctEmgFilter')?.value||'';
  if(_fE==='1') list=list.filter(x=>x.is_emg); else if(_fE==='0') list=list.filter(x=>!x.is_emg);
  id('inquiriesTable').innerHTML=groupRnder(list, r=>r.created_at,
    ['询价单号','类型','申请单号','采购事由','供应商数','已报价','最低报价','状态','审批状态','操作'],
    r=>{
      const _tp=((r.req_type||'物资采购')==='设备维修')
        ? '<span style="color:#8a6d3b;background:#f8f0e3;padding:1px 6px;border-radius:3px;font-size:9px">🛠 维修</span>'
        : '<span style="color:#666;background:#f0f0f0;padding:1px 6px;border-radius:3px;font-size:9px">📦 物资</span>';
      let approvalHtml = '';
      if(r.approval_status=='审批中') approvalHtml='<span style="color:#e67e22;font-size:9px">⏳审批中</span>';
      else if(r.approval_status=='已通过'||r.approval_status=='已批准') approvalHtml='<span style="color:#27ae60;font-size:9px">✅已通过</span>';
      else if(r.approval_status=='已驳回') approvalHtml='<span style="color:#e74c3c;font-size:9px">❌已驳回</span>';
      return `<td><b>${esc(r.inq_no)}</b></td><td>${_tp}</td><td>${esc(r.req_no||('#'+r.req_id))}</td><td>${esc(r.purpose||'')}</td>
      <td>${r.sup_count||0}家</td><td style="color:${(r.quoted_count||0)>0?'#27ae60':'#999'}">${r.quoted_count||0}/${r.sup_count||0} 已报价</td>
      <td>${r.min_price?('¥'+(r.min_price||0).toFixed(0)):'<span style="color:#999">🔒待开标</span>'}</td><td>${tag(r.status)}</td><td>${approvalHtml}</td>
      <td style="white-space:nowrap"><button class="lnk" onclick="showInquiry(${r.id})">详情/比价</button>
      ${(['询价中','待比价','定标审批中'].includes(r.status)&&(['系统管理员','分管领导','总经理','采购员'].includes(ME.role)||r.created_by===ME.name))?`<button class="lnk" style="color:var(--o)" onclick="withdrawDoc('inquiry',${r.id},'询价单')">↩️撤回</button>`:''}</td>`;
    });
}
async function showInquiryForm(preselectReqId){
  // V11.254: preselectReqId — 从维修类申请详情点"发起维修询价"进入时自动选中该申请
  const el=await api('/inquiries/eligible');
  if(!el.length){alert('暂无可询价的申请：需要「已通过审批且尚未下单」的采购申请');return}
  const opts=el.map(x=>`<option value="${x.id}">${esc(x.req_no)}｜${esc(x.purpose||'')}（${x.item_count||0}项，参考¥${(x.item_total||0).toFixed(0)}）</option>`).join('');
  IQ_SUPS=0;
  // V11.24: 报价截止 — V11.205: 精确到分钟(统一开标, 截止前内部看不到报价)
  // V11.253: 询价统一24小时报价时限(需求定版: 超时视为自动放弃投标), 默认=当前+24h, 后端强制≤24h
  const defDl=(()=>{const d=new Date();d.setHours(d.getHours()+24);d.setSeconds(0,0);const p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`})();
  showDetail('🔍 发起三方询价',
    `<div style="font-size:11px;margin-bottom:8px">选择已通过审批的采购申请，添加 <b>2-3 家</b> 供应商，每家将生成专属免登录报价链接。</div>
    <div style="margin-bottom:8px"><select id="iqReq" style="width:100%;padding:6px;border:1px solid var(--b);border-radius:4px;font-size:11px">${opts}</select></div>
    <div style="margin-bottom:8px"><label style="font-size:10px;color:#666;display:block;margin-bottom:3px">⏰ 报价截止时间（统一开标，默认发起后 24 小时；截止前报价不公开，超时视为放弃投标）</label>
    <input type="datetime-local" step="1" id="iqDeadline" value="${defDl}" style="width:100%;padding:6px;border:1px solid var(--b);border-radius:4px;font-size:11px"></div>
    <div style="font-size:9px;color:#b08900;margin:-4px 0 8px">🔒 截止前所有内部账号看不到任何报价（防止泄露、串标），商家可正常提交/修改；有特殊原因可联系采购主管延长截止时间（留痕）</div>
    <div id="iqSups"></div>
    <button class="btn btn-o btn-sm" onclick="addIqSup()">+ 添加供应商</button>
    <span style="font-size:10px;color:#999;margin-left:6px" id="iqSupTip">已添加 0/至少2 家</span>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>
     <button class="btn btn-p" onclick="createInquiry()">🚀 发起询价</button>`);
  addIqSup();
  // V11.254: 预选指定申请(维修类快捷入口); 不在可询价列表时提示原因
  if(preselectReqId){
    setTimeout(()=>{
      const sel=id('iqReq'); if(!sel)return;
      const ok=[...sel.options].some(o=>o.value==String(preselectReqId));
      if(ok)sel.value=String(preselectReqId);
      else alert('该申请当前不可发起询价（需已审批通过且尚未下单/无进行中询价）');
    },60);
  }
}
// V11.254: 维修类小额直接委托(价格透明维修不走多家询价) — 选用长期合作厂家登记, 线下执行留痕
async function repairDirect(rid){
  let supOpts='';
  try{
    const arch=await api('/suppliers',{noCache:true}).catch(()=>[]);
    supOpts=arch&&arch.length?'<option value="">— 从供应商档案选择(可选) —</option>'+arch.map(s=>`<option value="${esc(s.name)}">${esc(s.name)}</option>`).join(''):'';
  }catch(e){}
  showDetail('🤝 小额直接委托（维修）',
    `<div style="font-size:10px;color:#666;margin-bottom:6px">适用于压高压胶管、打黄油、补胎补气等<b>价格透明</b>的小额维修：直接选用长期合作厂家，不做多家询价。<b style="color:#c0392b">提交后需分管领导审批确认，通过后生效</b>；线下执行、全程留痕。</div>
    <div class="fg"><label class="fl2">委托维修商 *</label><input class="fc" id="rdVendor" list="rdSups" placeholder="如: 鑫茂液压胶管门市"><datalist id="rdSups">${supOpts}</datalist></div>
    <div class="fg"><label class="fl2">委托金额(元) *</label><input class="fc" id="rdAmt" type="number" min="0" step="0.01" placeholder="如: 350"></div>
    <div class="fg"><label class="fl2">维修内容说明(选填)</label><input class="fc" id="rdNote" placeholder="如: 更换8分高压胶管3根"></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>
     <button class="btn btn-p" onclick="doRepairDirect(${rid})">✅ 确认登记委托</button>`);
}
async function doRepairDirect(rid){
  const vendor=(id('rdVendor')?.value||'').trim();
  const amount=parseFloat(id('rdAmt')?.value)||0;
  const note=(id('rdNote')?.value||'').trim();
  if(!vendor){alert('请填写委托维修商');return}
  if(!(amount>0)){alert('请填写委托金额（大于0）');return}
  const r=await api(`/prequests/${rid}/repair-direct`,{method:'POST',body:JSON.stringify({vendor,amount,note})});
  if(r.success){alert(r.message||'✅ 已登记');closeMod();showPRequest(rid);loadPRequests&&loadPRequests()}
  else alert(r.error||'登记失败');
}
// V11.254: 定损判定不具备维修条件 → 变更业务类型为物资采购(本单直接转寻价采购新设备)
async function convertPReq(rid){
  if(!confirm('确认按定损结论操作？\n本维修申请将变更为【物资采购】类型，直接走寻价比价采购新设备；维修设备/故障/定损痕迹保留可查，原维修询价（如有）自动作废。'))return;
  const note=prompt('转换说明（选填，例如定损结论：缸体开裂无法修复）','')||'';
  const r=await api(`/prequests/${rid}/convert-material`,{method:'POST',body:JSON.stringify({note})});
  if(r.success){alert(r.message||'✅ 已转物资采购');showPRequest(rid);loadPRequests&&loadPRequests()}
  else alert(r.error||'操作失败');
}
// V11.258: 补充厂家定损清单(已通过维修单专用; 只追加不改状态不进审批) — 行编辑+定损单附图
let __raiRow=0;
function appendRepairItems(rid){
  __raiRow=0; window.__raiAtts=[];
  const rowHtml=`<div style="display:flex;gap:4px;margin:3px 0;flex-wrap:wrap" id="raiRow0">
    <input placeholder="维修项目/备件名称 *" id="raiN0" style="flex:2;min-width:130px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <input placeholder="单位(项/套/个)" id="raiU0" value="项" style="width:52px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <input type="number" placeholder="数量*" id="raiQ0" value="1" min="0" step="any" style="width:56px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <input type="number" placeholder="估价(元)*" id="raiP0" min="0" step="0.01" style="width:86px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <button class="btn btn-o btn-sm" onclick="this.parentNode.remove()">✕</button></div>`;
  showDetail('📎 补充厂家定损清单',
    `<div style="font-size:10px;color:#8a4b0f;background:#fff8f0;border:1px solid #f0d9b5;padding:6px 8px;border-radius:4px;margin-bottom:6px">厂家拆解定损后，把<b>维修项目/备件及估价</b>录入本单（状态保持已通过，不进审批）。录完后即可发起维修询价，维修商按此清单逐项报价。</div>
    <div style="font-size:10px;color:#666;margin-bottom:4px">定损项目行（名称/单位/数量/估价）：</div>
    <div id="raiRows">${rowHtml}</div>
    <button class="btn btn-o btn-sm" onclick="raiAddRow()">+ 加一行</button>
    <div style="margin-top:8px"><label style="font-size:10px;color:#666;display:block;margin-bottom:3px">定损单照片/清单附图（选填）</label>
    <input type="file" id="raiFile" accept="image/*" onchange="raiUp()"><span id="raiAttList" style="font-size:9px;color:#16a34a"></span></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>
     <button class="btn btn-p" onclick="doAppendRepairItems(${rid})">✅ 确认补录</button>`);
}
function raiAddRow(){
  __raiRow++;
  const n=__raiRow;
  document.getElementById('raiRows').insertAdjacentHTML('beforeend',
    `<div style="display:flex;gap:4px;margin:3px 0;flex-wrap:wrap" id="raiRow${n}">
      <input placeholder="维修项目/备件名称 *" id="raiN${n}" style="flex:2;min-width:130px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
      <input placeholder="单位" id="raiU${n}" value="项" style="width:52px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
      <input type="number" placeholder="数量*" id="raiQ${n}" value="1" min="0" step="any" style="width:56px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
      <input type="number" placeholder="估价(元)*" id="raiP${n}" min="0" step="0.01" style="width:86px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
      <button class="btn btn-o btn-sm" onclick="this.parentNode.remove()">✕</button></div>`);
}
async function raiUp(){
  const f=document.getElementById('raiFile'); if(!f||!f.files||!f.files[0])return;
  const fd=new FormData(); fd.append('file',f.files[0]);
  const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  // V11.283: 后端返回字段为 file_path(原判断 r.path||r.url||r.filename 恒不命中 → 误报"上传失败"且附件丢失)
  const p=r.file_path||r.path||r.url||r.filename;
  if(p){ window.__raiAtts=(window.__raiAtts||[]).concat(p); document.getElementById('raiAttList').textContent='📎 已上传定损图 '+window.__raiAtts.length+' 张'; }
  else alert('图片上传失败：'+(r.error||'请重试'));
}
async function doAppendRepairItems(rid){
  const rows=[];
  for(let i=0;i<=__raiRow;i++){
    const el=document.getElementById('raiRow'+i); if(!el||!el.parentNode)continue;
    const n=(document.getElementById('raiN'+i)?.value||'').trim();
    const q=parseFloat(document.getElementById('raiQ'+i)?.value);
    const p=parseFloat(document.getElementById('raiP'+i)?.value);
    if(!n)continue;
    rows.push({item_name:n,unit:(document.getElementById('raiU'+i)?.value||'项').trim(),quantity:q||1,estimated_price:p||0});
  }
  if(!rows.length){alert('请至少填写一行定损项目（名称+数量+估价）');return}
  const r=await api(`/prequests/${rid}/repair-append-items`,{method:'POST',body:JSON.stringify({items:rows,attachments:window.__raiAtts||[]})});
  if(r.success){alert(r.message||'✅ 已补录');closeMod();showPRequest(rid);}
  else alert(r.error||'补录失败');
}
// V11.258: 维修完工登记(直接委托/维修订单通用, 不进库存) — 实际完工日期+维修结果
async function repairDoneUI(rid){
  let _sug='';
  try{ const _d=await api(`/prequests/${rid}`); const _r=(_d&&_d.request)||_d||{}; const _a=parseFloat(_r.repair_amount||0); if(_a>0)_sug=_a.toFixed(2); }catch(e){}
  const today=new Date(); const p=n=>String(n).padStart(2,'0');
  const tdy=`${today.getFullYear()}-${p(today.getMonth()+1)}-${p(today.getDate())}`;
  showDetail('✅ 登记维修完工',
    `<div style="font-size:10px;color:#2e7d32;background:#e8f5e9;border:1px solid #a5d6a7;padding:6px 8px;border-radius:4px;margin-bottom:6px">维修已完成，请登记<b>实际完工日期、实际结算金额与维修结果</b>（维修不走入库，登记后本单闭环；实际金额用于与预估/定损对账）。</div>
    <div class="fg"><label class="fl2">实际完工日期 *</label><input class="fc" id="rdDoneDate" type="date" value="${tdy}"></div>
    <div class="fg"><label class="fl2">实际结算金额(元) *</label><input class="fc" id="rdAmt" type="number" min="0" step="0.01" value="${_sug}" placeholder="按实际结算金额填写（已按委托金额预填，可修改）"></div>
    <div class="fg"><label class="fl2">维修结果 *</label><textarea class="fc" id="rdResult" rows="2" placeholder="如: 更换缸杆总成+密封组件，试机正常，已验收合格"></textarea></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>
     <button class="btn btn-p" onclick="doRepairDone(${rid})">✅ 确认完工</button>`);
}
async function doRepairDone(rid){
  const done_date=(id('rdDoneDate')?.value||'').trim();
  const result=(id('rdResult')?.value||'').trim();
  const amt=parseFloat(id('rdAmt')?.value)||0;
  if(!done_date){alert('请选择实际完工日期');return}
  if(!(amt>0)){alert('请填写实际结算金额（大于0）');return}
  if(!result){alert('请填写维修结果');return}
  const r=await api(`/prequests/${rid}/repair-done`,{method:'POST',body:JSON.stringify({done_date,result,actual_amount:amt})});
  if(r.success){alert(r.message||'✅ 已登记完工');closeMod();showPRequest(rid);loadPRequests&&loadPRequests();}
  else alert(r.error||'登记失败');
}
let IQ_ARCHIVE=null;  // V11.161: 系统供应商档案缓存(询价表单选档案自动带出)
async function addIqSup(){
  if(IQ_SUPS>=10){alert('最多添加 10 家供应商');return}
  const c=++IQ_SUPS;
  // V11.161: 首次加载供应商档案(供下拉选择, 自动带出名称/联系人/电话)
  if(!IQ_ARCHIVE){try{IQ_ARCHIVE=await api('/suppliers',{noCache:true})}catch(e){IQ_ARCHIVE=[]}}
  const archOpts=IQ_ARCHIVE&&IQ_ARCHIVE.length
    ? `<option value="">— 从供应商档案选择(可选) —</option>`+IQ_ARCHIVE.map(s=>`<option value="${esc(s.name)}" data-c="${esc(s.contact||'')}" data-p="${esc(s.phone||'')}">${esc(s.name)}${s.contact?('｜'+esc(s.contact)):''}${s.phone?('｜'+esc(s.phone)):''}</option>`).join('')
    : `<option value="">暂无档案供应商</option>`;
  id('iqSups').insertAdjacentHTML('beforeend',`<div style="display:flex;gap:4px;margin:3px 0;align-items:center;flex-wrap:wrap" id="iqsup${c}">
    <select id="iqarch${c}" style="flex:2;min-width:140px;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px" onchange="iqPickArch(${c})">${archOpts}</select>
    <input placeholder="供应商名称(必填)" id="iqn${c}" style="flex:2;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <input placeholder="联系人" id="iqc${c}" style="flex:1;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <input placeholder="对接手机号(必填,报价登录用)" id="iqp${c}" style="flex:1.2;padding:4px 6px;border:1px solid var(--b);border-radius:3px;font-size:10px">
    <span onclick="this.parentElement.remove()" style="cursor:pointer;color:var(--d);font-size:12px">✕</span></div>`);
  const tip=id('iqSupTip'); if(tip)tip.textContent=`已添加 ${IQ_SUPS}/至少2 家`;
}
// V11.161: 从档案选择 → 自动带出名称/联系人/电话(仍可手工修改)
function iqPickArch(c){
  const sel=id('iqarch'+c);if(!sel)return;
  const opt=sel.options[sel.selectedIndex];if(!opt||!opt.value)return;
  if(id('iqn'+c))id('iqn'+c).value=opt.value;
  if(id('iqc'+c))id('iqc'+c).value=opt.getAttribute('data-c')||'';
  if(id('iqp'+c))id('iqp'+c).value=opt.getAttribute('data-p')||'';
}
async function createInquiry(){
  const req_id=parseInt(id('iqReq').value||0);
  const suppliers=[];
  for(let i=1;i<=IQ_SUPS;i++){
    const n=id('iqn'+i)?.value?.trim();
    if(n){
      const p=id('iqp'+i)?.value?.trim()||'';
      if(!p){alert(`请填写「${n}」的对接手机号（必填，外部报价链接需手机号+访问密码验证，防止报价泄露）`);return}
      suppliers.push({name:n,contact:id('iqc'+i)?.value?.trim()||'',phone:p});
    }
  }
  if(!req_id){alert('请选择采购申请');return}
  if(suppliers.length<2||suppliers.length>3){alert('询价供应商需选择2-3家，方可发起询价');return}
  const r=await api('/inquiries',{method:'POST',body:JSON.stringify({req_id,suppliers,deadline:id('iqDeadline')?.value||''})});
  if(r.success){alert(`✅ 询价单 ${r.inq_no} 已发起，请将报价链接发给各供应商`);closeMod();loadInquiries()}
  else alert(r.error||'发起失败');
}
async function showInquiry(qid){
  // V11.150: 防连点 + 最新打开者优先
  if(__guardOpen('inq:'+qid))return;
  const my=++__dmSeq;
  // V11.140: 点击详情立即弹窗显示加载中(隧道慢时不干等, 用户马上看到反馈)
  showDetail('🔍 询价单 #'+qid,'<div class="loading">加载中...</div>');
  let d;
  try{d=await api(`/inquiries/${qid}`)}catch(e){if(my!==__dmSeq)return;id('dmBody').innerHTML='<div style="padding:20px;text-align:center;color:#c0392b;font-size:11px">⚠️ 加载失败(网络较慢)，请点击重试 <button class="btn btn-p btn-sm" onclick="showInquiry('+qid+')">重试</button></div>';return}
  window.__inqSup = d.suppliers||[];  // V11.180: 议价弹窗用(读厂家原始/调整数据)
  const r=d.request||{};
  let h=`<div class="c2"><div><dt>询价单号</dt><dd><b>${esc(d.inq_no)}</b></dd><dt>申请单号</dt><dd>${esc(r.req_no||('#'+d.req_id))}</dd><dt>部门</dt><dd>${esc(r.dept||'')}</dd><dt>状态</dt><dd>${tag(d.status)}${d.deadline?` <span style="font-size:9px;color:${d.locked?'#b08900':'#16a34a'}">⏰截止${esc(d.deadline)}${d.locked?' 🔒未开标':' 已开标'}</span>`:''}</dd></div>
    <div><dt>采购事由</dt><dd>${esc(d.purpose||'')}</dd><dt>发起人</dt><dd>${esc(d.created_by||'')}</dd><dt>发起时间</dt><dd>${esc(d.created_at||'')}</dd></div></div>`;
  if(d.items&&d.items.length){
    h+=`<h4 style="font-size:10px;margin:6px 0 3px">📋 采购明细（${d.items.length}项）</h4><div style="font-size:9px">${d.items.map(i=>`<div style="padding:2px 0;border-bottom:1px solid var(--b)">${esc(i.item_name)} ${esc(i.spec||'')} x${i.quantity}${esc(i.unit||'')}（参考¥${(i.total_price||0).toFixed(0)}）</div>`).join('')}</div>`;
  }
  // V11.205: 统一开标 — 截止前锁定期提示(内部不可看报价; 供应商正常报价); 主管级可延长
  const canExtend = ME && ['系统管理员','分管领导','总经理'].includes(ME.role) && d.status=='询价中';
  if(d.locked){
    h+=`<div style="margin:8px 0;padding:10px 12px;background:#fff3cd;border:1px solid #ffe08a;border-radius:6px;font-size:11px;color:#7d6608">🔒 <b>报价未开标，暂不可查看</b>：统一时间开标，报价截止 <b>${esc(d.deadline||'')}</b> 后自动公开，届时按价格从低到高统一展示各家报价。供应商在截止前仍可正常提交/修改报价。${canExtend?` <button class="btn btn-o btn-sm" style="margin-left:6px" onclick="showExtendDl(${d.id},'${esc(d.deadline||'')}')">⏰ 延长截止时间</button>`:''}</div>`;
  }else if(d.all_quoted){
    h+=`<div style="margin:8px 0;padding:8px 10px;background:#e8f5e9;border:1px solid #a5d6a7;border-radius:6px;font-size:11px;color:#2e7d32">🔓 <b>已开标</b>：报价已按价格从低到高统一公开，可正常比价/提交定标审批</div>`;
  }else if(d.deadline_passed){
    h+=`<div style="margin:8px 0;padding:8px 10px;background:#e8f5e9;border:1px solid #a5d6a7;border-radius:6px;font-size:11px;color:#2e7d32">🔓 已统一开标 — 报价按价格从低到高展示，可正常比价/定标/导出</div>`;
  }
  h+=`<h4 style="font-size:11px;margin:10px 0 5px;color:#2c3e50;font-weight:bold">🏢 供应商报价对比</h4>`
  + (d.suppliers&&d.suppliers.length&&d.suppliers.some(x=>x.access_locked)&&ME&&ME.can_config?`<button class="btn btn-w btn-sm" style="margin-left:8px" onclick="toggleInqAccess(${d.id},1)">🔓 解锁查看访问码</button> <span style="font-size:8.5px;color:#999">访问码保密中: 全部报价完成后自动公开; 解锁仅供必要时转发, 用完请恢复保密</span>`:'')  + (d.all_quoted&&d.suppliers&&d.suppliers.some(x=>x.access_code)&&ME&&ME.can_config?`<button class="btn btn-o btn-sm" style="margin-left:8px" onclick="toggleInqAccess(${d.id},0)">🔒 恢复访问码保密</button>`:'');
  if(!d.suppliers||!d.suppliers.length)h+='<div style="font-size:11px;color:#999;padding:10px">无供应商</div>';
  else{
    h+=`<div style="background:#f8f9fa;border-radius:8px;padding:12px;margin:8px 0">`;
    // V11.180: 采购可议价(仅采购岗位/管理员), 议价完成才允许提交审批
    const canAdjust = ME && (ME.role=='系统管理员'||ME.role=='采购员'||ME.role=='分管领导'||ME.role=='总经理');
    h+=`<table class="tb" style="font-size:11px"><thead><tr><th>供应商</th><th>联系人</th><th>报价（含税含运）</th><th>交付日期</th><th>质保</th><th>品牌</th><th>厂家备注</th><th>采购议价</th><th>操作</th></tr></thead><tbody>`;
    d.suppliers.forEach(s=>{
      // V11.180: 调整后报价(adj_*)优先, 原始报价(quote_*)留痕
      const isAdj = (parseFloat(s.adj_price)||0)>0 || (s.adj_details&&s.adj_details.trim());
      const effPrice = isAdj ? (parseFloat(s.adj_price)||0) : (parseFloat(s.quote_price)||0);
      const effDetails = isAdj && s.adj_details ? s.adj_details : (s.quote_details||'[]');
      // V11.162: 明细行的含税单价/含税总价(从有效明细取)
      let detailHtml='';
      try{
        const qd=JSON.parse(effDetails||'[]');
        if(qd&&qd.length){
          let detailRows='';
          qd.forEach((q,qi)=>{if(q&&q.unit_price>0){detailRows+=`<tr><td style="padding:2px 4px;border:1px solid #e8edf3;text-align:left">${esc(q.item_name||('物料'+(qi+1)))}${q.brand?` <span style="color:#b7791f;border:1px solid #f0dcae;background:#fff8e6;border-radius:3px;padding:0 3px;font-size:8px">${esc(q.brand)}</span>`:''}${q.remark?(' <span style="color:#999">('+esc(q.remark)+')</span>'):''}</td><td style="padding:2px 4px;border:1px solid #e8edf3;text-align:right;white-space:nowrap">¥${(q.unit_price||0).toFixed(2)}</td><td style="padding:2px 4px;border:1px solid #e8edf3;text-align:center;white-space:nowrap">${q.qty||1}</td><td style="padding:2px 4px;border:1px solid #e8edf3;text-align:right;white-space:nowrap"><b>¥${((q.unit_price||0)*(q.qty||1)).toFixed(2)}</b></td></tr>`}});
          detailHtml=`<table style="width:100%;border-collapse:collapse;font-size:9px;color:#444;margin-top:4px"><tr style="background:#f0f2f5;color:#666;font-weight:bold"><th style="padding:2px 4px;border:1px solid #e8edf3;text-align:left">物料</th><th style="padding:2px 4px;border:1px solid #e8edf3;text-align:right">含税单价</th><th style="padding:2px 4px;border:1px solid #e8edf3;text-align:center">数量</th><th style="padding:2px 4px;border:1px solid #e8edf3;text-align:right">总价（含税含运）</th></tr>${detailRows}</table>`;
        }
      }catch(e){}
      // 品牌分析
      let brandHtml = '';
      if(s.brand_analysis && (s.brand_analysis.优点 || s.brand_analysis.缺点)){
        brandHtml = `<div style="font-size:9px;color:#666;margin-top:3px;padding:4px 6px;background:${s.is_selected?'#e8f5e9':'#fff3e0'};border-radius:4px">`;
        if(s.brand_analysis.优点) brandHtml += `<div>✅ ${esc(s.brand_analysis.优点)}</div>`;
        if(s.brand_analysis.缺点) brandHtml += `<div>⚠️ ${esc(s.brand_analysis.缺点)}</div>`;
        brandHtml += `</div>`;
      }
      // V11.180: 采购议价备注显示(内部)
      const adjRemarkHtml = (s.adj_remark&&s.adj_remark.trim())?`<div style="font-size:9px;color:#7b241c;background:#fdecea;border-radius:4px;padding:3px 6px;margin-top:3px">💬 ${esc(s.adj_remark)}</div>`:'';
      // V11.180: 原始报价留痕显示(已议价时)
      const oriPriceHtml = isAdj?`<div style="font-size:9px;color:#999">厂家原始报价：<span style="text-decoration:line-through">¥${(parseFloat(s.quote_price)||0).toFixed(2)}</span></div>`:'';
      h+=`<tr style="${s.is_selected?'background:#e8f5e9;':''}">
        <td><b>${esc(s.supplier_name)}</b>${s.is_selected?' <span class="tag tg-g">✓已选中</span>':''}${isAdj?' <span class="tag" style="background:#fdecea;color:#c0392b">💰已议价</span>':''}</td>
        <td>${esc(s.contact||'')}${s.phone?'<br><span style="font-size:9px;color:#999">📱'+esc(s.phone)+'</span>':''}${s.access_code?'<br><span style="font-size:9px;color:#7c3aed">🔑访问码 '+esc(s.access_code)+'</span>':s.access_locked?'<br><span style="font-size:9px;color:#999" title="全部供应商报价完成前访问码保密，供应商可打开链接自助取码">🔒访问码保密</span>':''}</td>
        <td style="font-weight:700;color:${d.locked?'#666':(effPrice?'#e67e22':'#999')};font-size:13px">${d.locked?(s.quoted?'<span style="color:#16a34a">✅ 已报价</span> <span style="font-size:9px;color:#b08900">🔒金额开标后可见</span>':'<span style="color:#ccc">未报价</span>'):(effPrice?('¥'+(effPrice||0).toFixed(2)):'<span style="color:#ccc">未报价</span>')}${oriPriceHtml}${detailHtml}</td>
        <td>${s.quote_delivery?esc(s.quote_delivery):'<span style="color:#ccc">-</span>'}</td>
        <td>${s.quote_warranty?esc(s.quote_warranty):'<span style="color:#ccc">-</span>'}</td>
        <td>${esc(s.quote_brand||s.brand||'-')}${brandHtml}</td>
        <td style="max-width:120px;word-break:break-all">${esc(s.quote_remark||'')}</td>
        <td style="max-width:150px">${adjRemarkHtml}${canAdjust&&s.quote_price?`<button class="lnk" style="color:#7b241c" onclick="showAdjustModal(${d.id},${s.id},'${esc(s.supplier_name)}')">✏️ 议价</button>`:''}</td>
        <td style="white-space:nowrap">
          <button class="lnk" onclick="copyInqLink('${s.token}','${s.phone||''}','${s.access_code||''}')">${s.access_code?'📋链接+密码':'📋复制链接'}</button>
          ${(d.status=='询价中'&&effPrice&&!s.is_selected)?`<button class="lnk" style="color:#27ae60;margin-left:4px" onclick="selectInquirySupplier(${d.id},${s.id})">✅选中</button>`:''}
        </td>
      </tr>`;
    });
    h+=`</tbody></table></div>`;
  }
  // V11.93: 所有供应商报价后显示"提交审批"按钮 — V11.180: 议价完成后(已报价)即可提交, 由采购手动点
  const allQuoted = d.suppliers && d.suppliers.length > 0 && d.suppliers.every(s => (parseFloat(s.adj_price)||parseFloat(s.quote_price)) > 0);
  const submitBtn = (d.status=='询价中' && allQuoted) ? `<button class="btn btn-s" onclick="submitInquiryApproval(${d.id})" style="background:#27ae60">✅ 提交审批</button>` : '';
  // V11.270: 分项定标收窄为审批环节专属 — 采购员不再直接分项定标(入口去掉, 引导提交审批)
  // V11.271: 待定标(领导已在钉钉选"按各物资最低价择优采购")仍须由审批人完成定标 —
  //          恢复审批人的详情页入口(复用同一套分项定标界面), 否则采购员入口移除后该状态无路可走
  const _isApprover = ['系统管理员','分管领导','总经理'].includes(ME.role||'');
  const splitBtn = (d.status=='待定标' && _isApprover && allQuoted && d.suppliers.length>1)
    ? `<button class="btn btn-p" onclick="showSplitSelect(${d.id},'approver')">🔀 分项定标（审批）</button>` : '';
  // V11.155e: 各状态醒目指引(领导审批中/待定标/已生成订单 采购员都明确下一步)
  let lowestNote = '';
  if(d.status=='定标审批中') lowestNote = `<div style="margin:8px 0;padding:8px 10px;background:#fff8e1;border:1px solid #f5c518;border-radius:6px;font-size:11px;color:#8a6d3b">⏳ 已提交领导审批 — 分项定标由审批人在审批环节操作，审批通过后系统自动生成采购订单</div>`;
  else if(d.status=='待定标') lowestNote = `<div style="margin:8px 0;padding:8px 10px;background:#fff8e1;border:1px solid #f5c518;border-radius:6px;font-size:11px;color:#8a6d3b">⏳ 领导已同意按各物资最低价择优采购 — 分项定标由审批人完成（审批环节操作）${_isApprover?'：您可直接点右侧【🔀 分项定标（审批）】完成定标并生成采购订单':'，请等待审批人定标生成订单'}</div>`;
  else if(d.status=='已生成订单') lowestNote = `<div style="margin:8px 0;padding:8px 10px;background:#e8f5e9;border:1px solid #a5d6a7;border-radius:6px;font-size:11px;color:#2e7d32">✅ 已按领导审批结果生成采购订单，可在【采购订单】查看</div>`;
  else if(d.status=='询价中' && allQuoted && d.suppliers.length>1) lowestNote = `<div style="margin:8px 0;padding:8px 10px;background:#eef6ff;border:1px solid #bcd9f7;border-radius:6px;font-size:11px;color:#1a4f8b">ℹ️ 分项定标由审批人在审批环节操作 — 请点击【✅ 提交审批】，提交后由审批人为每项物资选择供应商并生成采购订单</div>`;
  let btns=`<button class="btn btn-o" onclick="closeMod()">关闭</button><button class="lnk" style="color:#7c5cff" onclick="showDocOps('inquiry',${d.id},'询价单 ${esc(d.inq_no)}')">🕘 操作记录</button>${d.locked?'':`<button class="btn btn-p" onclick="exportInquiry(${d.id})">📥 导出Excel</button>`}${splitBtn}${submitBtn}`;
  if(my!==__dmSeq)return;  // V11.150: 已被更新的详情打开覆盖则丢弃
  // V11.179: 询价审批详情也显示审批流程+驳回记录
  btns+=`<button class="btn btn-o btn-sm" style="color:#7c5cff" onclick="showChain('inquiry',${qid})">🔗 采购链路</button>`;
  showDetail(`询价单 ${d.inq_no}`,lowestNote+h+'<div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>',btns);
  loadApprovalFlow('inquiry_approval',d.id,'approvalFlowBox');
  loadRejectLogs('inquiry_approval',d.id,'rejectLogsBox');
}
// V11.205: 延长报价截止时间(仅采购主管级) — 记录操作日志
async function showExtendDl(iid,cur){
  showDetail('⏰ 延长报价截止时间',`<div style="font-size:10px;color:#666;margin-bottom:8px">仅采购主管及以上（分管领导/总经理/管理员）可操作，操作将记录日志。原截止：<b>${esc(cur||'')}</b></div>
    <div style="font-size:10px;color:#555;margin-bottom:3px">新截止时间（精确到分钟）</div>
    <input type="datetime-local" step="1" id="extDl" style="width:100%;padding:6px;border:1px solid #ccc;border-radius:4px;font-size:12px">`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doExtendDl(${iid})">💾 保存</button>`);
}
async function doExtendDl(iid){
  const v=(id('extDl').value||'').trim();
  if(!v){alert('请选择新的截止时间');return}
  const r=await api(`/inquiries/${iid}/extend`,{method:'POST',body:JSON.stringify({deadline:v})});
  if(r.success){alert(`✅ 已延长报价截止时间至 ${r.deadline}`);closeMod();showInquiry(iid)}else alert(r.error||'操作失败');
}
// V11.180: 采购议价弹窗 — 厂家原始报价只读留痕; 明细单价可改, 总价自动联动 (V11.198)
function showAdjustModal(iid, sid, sname){
  if(__guardOpen('adj:'+iid+':'+sid))return;
  const s = (window.__inqSup||[]).find(x=>x.id===sid) || {};
  const oriPrice = parseFloat(s.quote_price)||0;
  const isAdj = (parseFloat(s.adj_price)||0)>0 || (s.adj_details&&s.adj_details.trim());
  const curPrice = isAdj ? (parseFloat(s.adj_price)||0) : oriPrice;
  const curRemark = (s.adj_remark||'')||'';
  window._adjRows = [];
  // 明细行(厂家原始, 单价可编辑; 调整过则显示当前调整单价)
  let adjRows = [];
  try{
    const curDetail = (s.adj_details&&s.adj_details.trim()) ? JSON.parse(s.adj_details) : null;
    const qd = curDetail || JSON.parse(s.quote_details||'[]');
    if(qd&&qd.length) adjRows = qd.map(q=>({item_name:q.item_name||'', unit_price:parseFloat((curDetail?q.unit_price:(q.unit_price||0)))||0, qty:parseFloat(q.qty)||1}));
  }catch(e){}
  let oriDetailHtml='<div style="color:#999;font-size:9px">（未填行明细）</div>';
  if(adjRows.length){
    oriDetailHtml='<table style="width:100%;border-collapse:collapse;font-size:9px;color:#333;margin-top:3px"><tr style="background:#f0f2f5;font-weight:bold"><th style="padding:2px 4px;border:1px solid #e8edf3;text-align:left">物料</th><th style="padding:2px 4px;border:1px solid #e8edf3">厂家原始单价</th><th style="padding:2px 4px;border:1px solid #e8edf3">数量</th><th style="padding:2px 4px;border:1px solid #e8edf3">调整后单价*</th><th style="padding:2px 4px;border:1px solid #e8edf3">小计</th></tr>'+
      adjRows.map((q,qi)=>`<tr>
        <td style="padding:2px 4px;border:1px solid #e8edf3;text-align:left">${esc(q.item_name||('物料'+(qi+1)))}</td>
        <td style="padding:2px 4px;border:1px solid #e8edf3;text-align:right;color:#999">¥${(parseFloat((JSON.parse(s.quote_details||'[]')||[])[qi]?.unit_price)||q.unit_price||0).toFixed(2)}</td>
        <td style="padding:2px 4px;border:1px solid #e8edf3;text-align:center">${q.qty}</td>
        <td style="padding:2px 4px;border:1px solid #e8edf3"><input type="number" min="0" step="0.01" style="width:76px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;text-align:right" id="adjU${qi}" value="${q.unit_price||0}" oninput="adjCalc()"></td>
        <td style="padding:2px 4px;border:1px solid #e8edf3;text-align:right" id="adjSub${qi}">¥${(q.unit_price*q.qty||0).toFixed(2)}</td>
      </tr>`).join('')+'</table>';
    window._adjRows = adjRows;
  }
  showDetail(`✏️ 采购议价 — ${sname}`,`\n
    <div style="font-size:9px;color:#666;margin-bottom:6px;background:#f5f6f8;border-radius:6px;padding:6px 8px">\n
      📌 厂家原始报价（只读留痕，不可修改）：<b style="color:#c0392b">¥${oriPrice.toFixed(2)}</b>${s.quote_remark?`<br>厂家备注：${esc(s.quote_remark)}`:''}\n
    </div>\n
    ${adjRows.length?`<div style="margin-bottom:6px">${oriDetailHtml}<div style="font-size:8px;color:#999;margin-top:2px">↑ 修改"调整后单价"，下方总价自动重算（数量不变）</div></div>`:''}
    <div class="fr"><div class="fg"><label class="fl2">调整后含运总价 *</label><input class="fc" id="adjPrice" type="number" min="0" step="0.01" value="${curPrice||''}" oninput="adjSync()"></div></div>\n
    <div class="fg"><label class="fl2">采购方内部备注（议价说明/谈判情况，仅内部可见）</label><textarea class="fc" id="adjRemark" rows="3" style="width:100%;box-sizing:border-box" placeholder="如：电话沟通后供应商同意降价至xxx，含运费">${esc(curRemark)}</textarea></div>\n
    <div style="font-size:9px;color:#999;margin-top:4px">💡 保存后：审批、导出、钉钉审批均展示调整后报价（单价按你改的算）；厂家原始报价永久留痕可查。</div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>\n
     <button class="btn btn-p" onclick="saveAdjust(${iid},${sid})">💾 保存议价</button>`);
}
function adjCalc(){
  // 单价改动 → 逐行小计 + 总价联动(合计)
  let sum=0;
  (window._adjRows||[]).forEach((q,qi)=>{
    const u=parseFloat(id('adjU'+qi)?.value)||0;
    const sub=u*q.qty;
    const subEl=id('adjSub'+qi);if(subEl)subEl.textContent='¥'+sub.toFixed(2);
    sum+=sub;
  });
  const pEl=id('adjPrice');if(pEl)pEl.value=sum?sum.toFixed(2):'';
}
function adjSync(){
  // 手动改总价(如含运费尾差)时, 记录总价为准(单价行保持)
  return;
}
async function saveAdjust(iid, sid){
  const price=parseFloat(id('adjPrice').value||'0');
  const remark=id('adjRemark').value||'';
  if(!price||price<=0){alert('请填写有效的调整后总价');return}
  // 若明细单价有改动 → 组装 adj_details(新单价+数量) 一并提交
  let adjDetails=null;
  if((window._adjRows||[]).length){
    const changed=(window._adjRows||[]).some((q,qi)=>{
      const orig=parseFloat((JSON.parse((window.__inqSup||[]).find(x=>x.id===sid)?.quote_details||'[]')||[])[qi]?.unit_price)||q.unit_price;
      return Math.abs((parseFloat(id('adjU'+qi)?.value)||0)-orig)>0.001;
    });
    if(changed) adjDetails=(window._adjRows||[]).map((q,qi)=>({item_name:q.item_name,unit_price:parseFloat(id('adjU'+qi)?.value)||0,qty:q.qty}));
  }
  const body={supplier_id:sid,adj_price:price,adj_remark:remark};
  if(adjDetails)body.adj_details=adjDetails;
  const r=await api(`/inquiries/${iid}/adjust`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ '+r.message);closeMod();showInquiry(iid);loadInquiries()}
  else alert(r.error||'保存失败');
}
// V11.145: 分项定标弹窗 — 每个物资逐项选供应商, 支持一键智能选最低价
// V11.270: 收窄为审批环节专属 — mode='approver' 时底部带审批签名, 提交走审批定标接口(布局/字段与页面完全一致)
async function showSplitSelect(iid, mode){
  const _apv=(mode==='approver');
  // V11.150: 防连点 + 最新打开者优先
  if(__guardOpen('split:'+iid+':'+(mode||'buyer')))return;
  const my=++__dmSeq;
  showDetail(_apv?'🔀 分项定标（审批）':'🔀 分项定标', '<div class="loading">加载中...</div>', '<button class="btn btn-o" onclick="closeMod()">取消</button>');
  let d;
  try{d=await api(`/inquiries/${iid}`)}catch(e){if(my!==__dmSeq)return;id('dmBody').innerHTML='<div style="padding:20px;text-align:center;color:#c0392b;font-size:11px">⚠️ 加载失败，请重试</div>';return}
  if(!d.items||!d.items.length){id('dmBody').innerHTML='<div style="padding:20px;color:#999">无物资明细</div>';return}
  const quoted=d.suppliers.filter(s=>s.quote_price&&s.quote_price>0);
  if(!quoted.length){id('dmBody').innerHTML='<div style="padding:20px;color:#999">暂无报价</div>';return}
  // 解析每家逐项报价: quote_details 与 request_items 顺序对应
  const priceMap={};  // item_index -> {supplier_id: unit_price}
  quoted.forEach(s=>{
    let qd=[];
    try{qd=JSON.parse(s.quote_details||'[]')}catch(e){qd=[]}
    qd.forEach((q,idx)=>{priceMap[idx]=priceMap[idx]||{};priceMap[idx][s.id]=(q.unit_price||0)});
  });
  // 智能最优: 每项选单价最低的供应商
  const smartPick={};
  d.items.forEach((it,idx)=>{
    let best=null,bp=Infinity;
    quoted.forEach(s=>{
      const p=priceMap[idx]&&priceMap[idx][s.id];
      if(p&&p<bp){bp=p;best=s.id}
    });
    if(best)smartPick[idx]=best;
  });
  let rows='';
  d.items.forEach((it,idx)=>{
    const opts=quoted.map(s=>{
      const p=priceMap[idx]&&priceMap[idx][s.id];
      const isBest=p&&p===Math.min(...quoted.map(x=>(priceMap[idx]&&priceMap[idx][x.id])||Infinity));
      return `<label style="display:block;padding:2px 0;font-size:11px;cursor:pointer">
        <input type="radio" name="sp_${it.id}" value="${s.id}" ${smartPick[idx]===s.id?'checked':''}>
        ${esc(s.supplier_name)} — ¥${p?p.toFixed(2):'未报'} ${isBest?'<span style="color:#27ae60">★最低</span>':''}
      </label>`;
    }).join('');
    rows+=`<div style="border:1px solid var(--b);border-radius:6px;padding:8px;margin-bottom:6px;background:#fafcff">
      <div style="font-size:11px;font-weight:bold">${idx+1}. ${esc(it.item_name)} ${esc(it.spec||'')} x${it.quantity}${esc(it.unit||'个')}</div>
      ${opts}
    </div>`;
  });
  if(my!==__dmSeq)return;  // V11.150: 已被更新的详情打开覆盖则丢弃
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#666;margin-bottom:8px">为每个物资选择供应商（已按最低价默认勾选★，可手动改选）→ 系统自动按供应商拆成多个订单${_apv?'；确认后即完成审批并生成采购订单':''}</div>
    ${rows}
    ${_apv?`<div style="margin-top:8px;font-size:11px;font-weight:700">审批签名 <span style="color:var(--d)">*</span></div>
      <div style="position:relative;border:2px dashed #c9d4e8;border-radius:6px;background:#fafcff;touch-action:none">
        <canvas id="signPad" width="560" height="150" style="width:100%;height:150px;display:block;cursor:crosshair"></canvas>
        <div id="signHint" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#c3cfdf;font-size:12px;pointer-events:none">✍️ 请在此处签名</div>
      </div>
      <div style="margin-top:4px;font-size:10px;color:#999">审批人：<b style="color:var(--s)">${esc(ME.name||'')}</b> ｜ 签字即表示同意并确认以上分项定标结果（操作人/时间/选定供应商自动留痕）</div>`:''}`;
  id('dmFooter').innerHTML=`
    <button class="btn btn-o" onclick="closeMod()">取消</button>
    ${_apv?'<button class="btn btn-w btn-sm" onclick="clearSign()">🗑 清除重写</button>':''}
    <button class="btn btn-p" onclick="doSplitSelect(${iid},'${_apv?'approver':''}')">${_apv?'✅ 分项定标并通过审批':'✅ 确认分项定标'}</button>`;
  if(_apv){try{initSignPad()}catch(e){}}
}
async function doSplitSelect(iid, mode){
  const _apv=(mode==='approver');
  // V11.150: 防连点(连点会叠多个确认框/重复提交)
  if(__guardOpen('dsp:'+iid+':'+(mode||'buyer')))return;
  const radios=document.querySelectorAll('#dmBody input[type=radio]:checked');
  if(!radios.length){alert('请为每个物资选择供应商');return}
  const items=[...radios].map(r=>({item_id:parseInt(r.name.split('_')[1]),supplier_id:parseInt(r.value)}));
  // V11.155g: 提示按实际供应商数(不是物资项数) — 按所选供应商分组生成订单, 如9项物资选2家→2个订单
  const supCount=new Set(items.map(i=>i.supplier_id)).size;
  const body={items};
  if(_apv){
    // V11.270: 审批环节定标须签名(留痕)
    let sig='';
    try{const cv=id('signPad');if(cv&&SIGN_CTX){const dd=SIGN_CTX.getImageData(0,0,cv.width,cv.height).data;let ink=0;for(let i=3;i<dd.length;i+=4){if(dd[i]>0)ink++}if(ink>=50)sig=cv.toDataURL('image/png')}}catch(e){}
    if(!sig){alert('请先在签名区手写签名（审批留痕需要）');return}
    body.signature=sig;body.comment='同意（审批人分项定标）';
  }
  if(!confirm(_apv?`确认分项定标并通过审批？将按所选供应商生成 ${supCount} 个订单`:`确认分项定标？将按所选供应商生成 ${supCount} 个订单`))return;
  const r=await api(`/inquiries/${iid}/${_apv?'approve-split-select':'split-select'}`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){
    alert(`✅ ${r.message}\n${(r.orders||[]).map(o=>'  '+o.order_no+' → '+o.supplier+' ¥'+(o.total||0).toFixed(2)).join('\n')}`);
    closeMod();loadInquiries();loadOrders();try{loadApprovals&&loadApprovals()}catch(e){}
  }
  else alert(r.error||'分项定标失败');
}
async function submitInquiryApproval(iid){
  // V11.150: 防连点
  if(__guardOpen('sub:'+iid))return;
  if(!confirm('确认提交审批？提交后将发起定标审批流程。'))return;
  const r=await api(`/inquiries/${iid}/submit`,{method:'POST'});
  if(r.success){
    alert('✅ 已提交审批，等待领导定标');
    closeMod();
    loadInquiries();
  }else{
    alert(r.error||'提交失败');
  }
}
async function copyInqLink(token,phone,code){
  // V11.202c: 强制实时获取最新公网地址生成链接(隧道守护换址后 public_url.txt 即时更新,
  // 前端缓存 _dtCfg/_basePublicUrl 是登录/加载时的旧地址→复制出死链接, 这是商家打不开的反复根因)
  let base='';
  try{const c=await fetch('/api/public-url',{credentials:'include'}).then(r=>r.json());if(c&&c.url)base=c.url.replace(/\/+$/,'')}catch(e){}
  if(!base){
    try{const c=await api('/dingtalk/status');base=(c.public_url||'').replace(/\/+$/,'')}catch(e){}
  }
  // 兜底: 本页地址(可能非公网, 仅内网可用)
  if(!base&&window._basePublicUrl) base=window._basePublicUrl.replace(/\/+$/,'');
  if(!base) base=location.origin;
  const url=base+'/inq/'+token;
  // V11.236: 复制内容带验证信息(手机号+访问密码) — 权限绑供应商身份, 转发他人无密码也无法查看
  let text=url;
  // V11.236/V11.251: 有访问码时复制含验证信息; 访问码保密期(报价未全部完成)无码 → 引导供应商自助取码
  if(phone&&code) text=`【供应商报价链接】
${url}

🔐 打开链接后请完成身份验证：
手机号：${phone}
访问密码：${code}

（报价截止前仅可填写/修改贵司报价；截止开标后可查看全部比价。请勿将链接与密码转发他人）`;
  else if(phone) text=`【供应商报价链接】
${url}

🔐 打开链接后：
① 输入贵司登记手机号：${phone}
② 点「获取访问码」，页面将直接显示贵司专属访问码
③ 输入访问码进入报价（截止前仅可填写/修改贵司报价；截止后可查看比价）

访问码仅限本单登记手机号获取，请勿转发链接`;
  const okMsg='✅ 链接+验证信息已复制，可直接粘贴发送给供应商'+(base!==location.origin?'\n(公网链接, 商家可直接打开)':'');
  // 方式1: 新版剪贴板API(仅HTTPS/localhost可用)
  try{
    if(navigator.clipboard&&window.isSecureContext){
      await navigator.clipboard.writeText(text);
      alert(okMsg+'\n\n'+text);
      return;
    }
    throw new Error('no-clipboard-api');
  }catch(e){
    // 方式2: 旧版execCommand(HTTP局域网也可用, 兼容方案)
    try{
      const ta=document.createElement('textarea');
      ta.value=text;ta.style.position='fixed';ta.style.top='-999px';ta.style.opacity='0';
      document.body.appendChild(ta);
      ta.focus();ta.select();ta.setSelectionRange(0,text.length);
      const ok=document.execCommand('copy');
      ta.remove();
      if(ok){alert(okMsg+'\n\n'+text);return}
      throw new Error('exec-copy-failed');
    }catch(e2){
      prompt('请手动复制报价链接：',text);
    }
  }
}
async function exportInquiry(iid){
  // V11.150: 防连点(连点会重复导出/开多个下载)
  if(__guardOpen('exp:'+iid))return;
  const r=await fetch('/api/inquiries/'+iid+'/export',{credentials:'include'});
  if(!r.ok){const j=await r.json().catch(()=>({}));alert(j.error||'导出失败');return}
  const blob=await r.blob();
  const a=document.createElement('a');
  const fn=(r.headers.get('Content-Disposition')||'').match(/filename\*=UTF-8''([^;]+)/);
  a.href=URL.createObjectURL(blob);
  a.download=fn?decodeURIComponent(fn[1]):('询价单_'+iid+'.xlsx');
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  alert('✅ 询价单Excel已导出，请查看下载文件');
}
async function selectInquirySupplier(iid,sid){
  // V11.150: 防连点(连点会叠两个确认框)
  if(__guardOpen('sel:'+iid+':'+sid))return;
  // V11.144: 领导只负责选供应商(结算方式由采购员在生成合同时选择)
  if(!confirm('确定选中该供应商？订单生效后由采购员在【生成采购合同】时选择结算方式(现结/月结)'))return;
  const r=await api(`/inquiries/${iid}/select`,{method:'POST',body:JSON.stringify({supplier_id:sid,settle_type:'现结'})});
  if(r.success){
    const msg = `✅ ${r.order_no}（¥${(r.total_amount||0).toFixed(0)}）已生效，可去生成采购合同`;
    alert(msg);closeMod();loadInquiries();loadOrders();
  }
  else alert(r.error||'操作失败');
}

// Orders
// V11.272: 订单页筛选(类型/状态下拉) — 与采购申请页头部形态保持一致(用户要求)
async function loadOrders(){
  const o=await api('/orders');
  const tf=(id('ordTypeFilter')||{}).value||'', sf=(id('ordStatusFilter')||{}).value||'', ef=(id('ordEmgFilter')||{}).value||'';
  const rep=o.filter(x=>x.req_type=='设备维修'), mat=o.filter(x=>x.req_type!='设备维修');
  const tip=id('ordTip'); if(tip)tip.style.display=(tf==='设备维修')?'':'none';
  const nb=id('ordNewBtn'); if(nb)nb.style.display=(tf==='设备维修')?'none':'';
  let list=o;
  if(tf==='设备维修')list=rep; else if(tf==='物资采购')list=mat;
  if(sf)list=list.filter(x=>(x.status||'')===sf);
  if(ef==='1')list=list.filter(x=>x.is_emg); else if(ef==='0')list=list.filter(x=>!x.is_emg);
  id('ordersTable').innerHTML=groupRnder(list, r=>r.created_at,['单号','物资','供应商','模式','金额','状态','采购进度','驳回','操作'],
    r=>{
      // 采购进度：根据items状态计算; V11.258: 维修委托订单=完工登记进度
      const pg = r.req_type=='设备维修'
                ? (r.repair_done?'<span class="tag" style="background:#e8f5e9;color:#2e7d32">✅ 已完工</span>':'<span class="tag" style="background:#fff3e0;color:#b7791f">🟨 维修进行中</span>')
                : r.progress=='contact'?'<span class="tag" style="background:#fdecea;color:#c0392b">🟥 未联系厂家</span>'
                : r.progress=='shipped'?'<span class="tag" style="background:#fff8e1;color:#b7791f">🟨 已下单在途</span>'
                : r.progress=='arrived'?'<span class="tag" style="background:#e8f5e9;color:#2e7d32">🟩 已到货</span>'
                : '<span style="color:#bbb">—</span>';
      // V11.303 到货状态(分批入库强化): 全部到货 / 部分到货
      const rcvTag = (r.req_type!='设备维修'&&r.rcv_state)
        ? ` <span class="tag" style="background:${r.rcv_state=='全部到货'?'#e8f5e9':'#fff8e1'};color:${r.rcv_state=='全部到货'?'#2e7d32':'#8a6d3b'};border:1px solid #e0d3ad" title="按已验收入库量对比订单总量自动标记">${r.rcv_state=='全部到货'?'✅ 全部到货':'🟡 部分到货'}</span>` : '';
      return `<td><b>${r.is_emg?'⚡':''}${esc(r.order_no)}</b></td><td>${r.req_type=='设备维修'?'🔧 ':''}${esc(r.item_name)}</td><td>${esc(r.supplier)}</td>
      <td><span class="tag ${r.trade_mode=='先款后货'?'tg-o':'tg-b'}">${esc(r.trade_mode||'货到付款')}</span></td>
      <td>¥${(r.total_amount||0).toFixed(0)}</td><td>${tag(r.status)}</td><td>${pg}${rcvTag}</td>
      ${rejCell(r)}
      <td><button class="lnk" onclick="showOrder(${r.id})">详情</button> ${r.req_type=='设备维修'?'':`<button class="lnk" style="color:#0d9488" onclick="showOrderExec(${r.id})">📋执行明细</button> `}<button class="lnk" style="color:#b08900" onclick="editDoc('purchase_order',${r.id},'采购订单')">✏️修改</button>
      
      ${(r.status=='待审批'||r.status=='已通过'||r.status=='审批通过')?` <button class="lnk" style="color:var(--o)" onclick="withdrawDoc('purchase_order',${r.id},'采购订单')">↩️撤回</button>`:''}${(r.status=='待审批'||r.status=='已驳回'||r.status=='草稿')?` <button class="lnk" style="color:var(--d)" onclick="delDoc('purchase_order',${r.id},'采购订单')">🗑️删除</button>`:''}</td>`;
    });
}
// V11.258: 维修委托订单独立视图 — 完工登记闭环(维修件不进库存, 不走入库); 操作入口仍以申请详情为准
async function showRepairOrderView(ordid, d, my){
  const o=d.order;
  const _canOp = ['系统管理员','采购员'].includes(ME.role) || ME.name==o.owner;
  const _done=o.repair_done_date||'';
  let h=`<div style="background:#fff8f0;border:1px solid #f0d9b5;color:#8a4b0f;font-size:10px;padding:5px 8px;border-radius:4px;margin-bottom:6px">🔧 <b>维修委托订单</b> — 维修项目不是库存物资，<b>不走验收入库流程</b>。${_done?'本单已完成维修（见下方"完工登记"）。':'维修商完成维修后，点<b>本弹窗右下角「✅ 登记完工」</b>填写完工日期+实际结算金额即可闭环（也可点「📝 看维修申请」在原申请上操作）。'}</div>
  <div class="c2"><div><dt>单号</dt><dd><b>${esc(o.order_no)}</b></dd><dt>维修申请</dt><dd>${o.req_no?`<a class="lnk" onclick="showPRequest(${o.req_id})">${esc(o.req_no)} ↗</a>`:'#'+(o.req_id||'')}</dd><dt>供应商(维修商)</dt><dd>${esc(o.supplier)}</dd><dt>金额</dt><dd>¥${(o.total_amount||0).toFixed(0)}</dd></div>
  <div><dt>负责人</dt><dd>${esc(o.owner)}</dd><dt>状态</dt><dd>${tag(o.status)}</dd><dt>完工登记</dt><dd>${_done?`<span style="color:#2e7d32;font-weight:700">✅ ${esc(_done)}</span>`:'<span style="color:#b7791f">待完工</span>'}</dd><dt>交易模式</dt><dd>${esc(o.trade_mode||'货到付款')}</dd></div></div>`;
  if(_done)h+=`<div style="background:#e8f5e9;border:1px solid #a5d6a7;color:#2e7d32;border-radius:4px;padding:5px 8px;font-size:10px;margin-top:6px">✅ <b>维修已完成</b>：${esc(o.repair_result||'维修完成')}</div>`;
  // V11.291/V11.300: 维修合同门槛提示(≥2000元 且 外部维修商 → 建议签《修理修缮合同》; 厂内自修不签)
  const _rAmt=parseFloat(o.total_amount||0);
  const _venTxt=((o.supplier||'')+' '+(o.repair_vendor||''));
  const _inHouse=/车间|厂内|自修|内部|机电|机修|班组|本厂/.test(_venTxt);
  if(o.req_type=='设备维修' && !o.has_contract && _rAmt>=2000 && !_inHouse){
    h+=`<div style="background:#fff8e6;border:1px solid #f0d08a;color:#8a5a00;font-size:10px;padding:5px 8px;border-radius:4px;margin-top:6px">⚠️ 本笔维修金额 <b>¥${_rAmt.toFixed(2)}</b>（≥2000 元，外部维修商）：建议签订《修理修缮合同》（含项目清单及价款、安全责任、超支需书面确认，并附《维修明细单》）。点右下角「📄 生成维修合同」即可生成并送审批。</div>`;
  }
  if(d.items&&d.items.length){
    h+=`<h4 style="font-size:10px;margin:6px 0 3px">📋 维修项目明细（${d.items.length}项）</h4>
      <div style="overflow-x:auto"><table class="tb" style="font-size:10px;min-width:520px"><thead><tr><th>维修项目/备件</th><th>规格</th><th>单价</th><th>数量</th><th>金额</th></tr></thead>
      <tbody>${d.items.map(it=>`<tr><td>${esc(it.item_name)}</td><td>${esc(it.spec||'—')}</td><td>¥${(it.price||0).toFixed(2)}</td><td>${it.quantity}${esc(it.unit||'')}</td><td>¥${(it.total_amount||0).toFixed(2)}</td></tr>`).join('')}
      <tr style="font-weight:700;background:#f4f7fd"><td colspan="3">合计</td><td>${o.total_qty||o.quantity}</td><td>¥${(o.total_amount||0).toFixed(2)}</td></tr></tbody></table></div>`;
  }
  let foot=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="btn btn-o btn-sm" style="color:#7c5cff" onclick="showOrderExec(${ordid})">📋 执行明细</button>
    ${o.req_id?`<button class="btn btn-o btn-sm" onclick="showPRequest(${o.req_id})">📝 看维修申请</button>`:''}`;
  if(!_done && _canOp && o.req_id){
    foot+=` <button class="btn btn-p" onclick="repairDoneUI(${o.req_id})">✅ 登记完工</button>`;
  }
  if(o.req_type=='设备维修' && !o.has_contract){
    foot+=` <button class="btn btn-o btn-sm" style="color:#b45309;border-color:#e0b070" onclick="genContract(${ordid})">📄 生成维修合同</button>`;
  }
  if(_done){
    foot+=` <span style="font-size:10px;color:#2e7d32;background:#e8f5e9;border:1px solid #a5d6a7;border-radius:4px;padding:4px 8px">✅ 已于 ${esc(_done)} 登记完工${(o.repair_actual_amt||0)>0?('，实际结算 ¥'+(o.repair_actual_amt||0).toFixed(2)):''}</span>`;
  }
  if(my!==__dmSeq)return;
  id('dmBody').innerHTML=h; id('dmFooter').innerHTML=foot;
}
async function showOrder(ordid){
  // V11.150: 防连点 + 最新打开者优先
  if(__guardOpen('ord:'+ordid))return;
  const my=++__dmSeq;
  // V11.140: 点击详情立即弹窗加载中, 数据到了再填充
  showDetail('📋 订单 #'+ordid,'<div class="loading">加载中...</div>');
  let d;
  try{d=await api(`/orders/${ordid}`)}catch(e){if(my!==__dmSeq)return;id('dmBody').innerHTML='<div style="padding:20px;text-align:center;color:#c0392b;font-size:11px">⚠️ 加载失败(网络较慢)，请点击重试 <button class="btn btn-p btn-sm" onclick="showOrder('+ordid+')">重试</button></div>';return}
  const o=d.order;
  // V11.258: 维修委托订单 — 独立视图: 完工登记收尾(维修件不进库存), 不提供验收入库
  if(o.req_type=='设备维修'){ return showRepairOrderView(ordid, d, my); }
  let h=`<div class="c2"><div><dt>单号</dt><dd><b>${esc(o.order_no)}</b></dd><dt>物资</dt><dd>${esc(o.item_name)}</dd><dt>数量</dt><dd>${o.quantity}${esc(o.unit)}</dd><dt>金额</dt><dd>¥${(o.total_amount||0).toFixed(0)}</dd></div>
    <div><dt>供应商</dt><dd>${esc(o.supplier)}</dd><dt>负责人</dt><dd>${esc(o.owner)}</dd><dt>交易模式</dt><dd><span class="tag ${o.trade_mode=='先款后货'?'tg-o':'tg-b'}">${esc(o.trade_mode||'货到付款')}</span></dd><dt>状态</dt><dd>${tag(o.status)}</dd>
    ${(o.pay_term||o.settle_type)?`<dt>付款方式</dt><dd>${esc(o.pay_term||'—')} <span class="tag ${o.settle_type=='月结'?'tg-o':'tg-b'}" title="月结订单月底进【合同管理→月结汇总】">${esc(o.settle_type||'现结')}</span></dd>`:''}</div></div>`;
  if(o.contract_no){const cf=(await api('/contracts')).find(x=>x.contract_no===o.contract_no);h+=`<div style="margin-top:6px;font-size:9px;color:var(--s)">已关联合同: ${esc(o.contract_no)} ${cf&&cf.file_path?`<a href="/uploads/${esc(cf.file_path)}" target="_blank" style="color:var(--b2,#3370ff)">📄下载</a>`:''}</div>`}
  // V11.264: 关联申请(申请号为主线) — 独立行+一键看全链路, 不再拼接在编号里
  h+=`<div style="margin-top:6px;font-size:10px;color:#333;background:#f0f6ff;border:1px solid #d5e4fb;border-radius:4px;padding:4px 8px">📝 关联申请：<b>${esc(o.req_no||'-')}</b> <a class="lnk" style="color:#1a6bff;font-size:10px" onclick="showChain('purchase_order',${ordid})">🔗 查看完整链路 ↗</a></div>`;
  if(d.items&&d.items.some(it=>(it.remark||'').includes('分摊'))){
    h+=`<div style="margin:6px 0;padding:5px 8px;background:#fff8e1;border:1px solid #f0d9a0;border-radius:4px;font-size:9px;color:#8a6d3b">ℹ️ 本单商家按<b>整单总价</b>成交（未逐项报价），明细行单价为按金额比例<b>分摊参考价</b>；入库、财务核对请以实际到货与发票为准</div>`;
  }
  if(d.items&&d.items.length){
    h+=`<h4 style="font-size:10px;margin:6px 0 3px">📋 商品明细（${d.items.length}项，累计数量 ${o.total_qty||o.quantity}）</h4>
      <table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>单价</th><th>数量</th><th>税率</th><th>金额</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${d.items.map(it=>{
        const statusMap = {'未联系':'tg-r','已联系':'tg-b','已发货':'tg-o','已到货':'tg-g'};
        const statusBtns = it.status==='未联系' ? 
          `<button class="lnk" onclick="updateItemStatus(${it.id},'已联系')">联系厂家</button>` :
          it.status==='已联系' ?
          `<button class="lnk" onclick="updateItemStatus(${it.id},'已发货')">标记发货</button>` :
          it.status==='已发货' ?
          `<button class="lnk" onclick="updateItemStatus(${it.id},'已到货')">标记到货</button>` : '';
        return `<tr><td>${esc(it.item_name)}</td><td>${esc(it.spec||'')}</td><td>¥${(it.price||0).toFixed(2)}</td><td>${it.quantity}${esc(it.unit||'')}</td><td>${(it.tax_rate===null||it.tax_rate===undefined)?'—':(it.tax_rate+'%')}</td><td>¥${(it.total_amount||0).toFixed(2)}</td><td><span class="tag ${statusMap[it.status]||'tg-r'}">${esc(it.status||'未联系')}</span></td><td>${statusBtns}</td></tr>`;
      }).join('')}
      <tr style="font-weight:700;background:#f4f7fd"><td colspan="3">合计</td><td>${o.total_qty||o.quantity}</td><td></td><td>¥${(o.total_amount||0).toFixed(2)}</td><td colspan="2"></td></tr></tbody></table>`;
  }
  // V11.202 分批验收: 验收台账面板(订单总数量/已验收入库/待验收待定 + 暂估/正式分组台账 + 新增批次入口)
  if(d.rcv_stats){
    const st=d.rcv_stats;
    const isWarehouseB=['系统管理员','库管员','部门负责人','分管领导','总经理'].includes(ME.role);
    const doneAll=st.pending<=0.001;
    const openSt=['已通过','审批通过','已签合同','执行中','部分到货，待继续验收'].includes(o.status);
    const fmtN=n=>{const v=Number(n||0);return (v%1===0)?v.toString():v.toFixed(2)};
    const rowsOf=arr=>arr.length?`<table class="tb" style="font-size:9px"><thead><tr><th>批次</th><th>入库单号</th><th>本批数量</th><th>类型</th><th>验收人</th><th>时间</th><th>状态</th><th>操作</th></tr></thead><tbody>${arr.map(b=>{
      const typTxt=b.invoice_no?'<span class="tag" style="background:#e8f5e9;color:#2e7d32">已红冲</span>':(b.is_est?'<span class="tag" style="background:#fff3e0;color:#e65100">暂估</span>':'<span class="tag" style="background:#e8f5e9;color:#2e7d32">正式</span>');
      return `<tr><td>${esc(b.batch_no||'整批')}</td><td><b>${esc(b.receive_no)}</b></td><td>${fmtN(b._qty)}${esc(b.unit||'')}</td><td>${typTxt}</td><td style="font-size:8px;color:#666">${esc(b.inspector||'-')}</td><td style="font-size:8px;color:#666">${esc((b.completed_at||b.created_at||'').slice(0,19))}</td><td>${tag(b.status)}</td><td><button class="lnk" onclick="showRcvDetail(${b.id})">详情</button></td></tr>`}).join('')}</tbody></table>`:'<div style="font-size:9px;color:#999;padding:2px 0">暂无批次</div>';
    const estB=(st.batches||[]).filter(b=>b.is_est), fmB=(st.batches||[]).filter(b=>!b.is_est);
    h+=`<div style="margin-top:8px;border:1px solid #cfe0f5;border-radius:8px;padding:8px;background:#fbfdff">
      <div style="font-size:10px;font-weight:bold;color:#0a5ab8;margin-bottom:6px">📦 验收入库（分批）</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:9px;margin-bottom:6px">
        <span style="background:#eef2f8;padding:3px 10px;border-radius:12px">订单总数量 <b>${fmtN(st.order_total)}</b></span>
        <span style="background:#e8f5e9;padding:3px 10px;border-radius:12px;color:#2e7d32">已验收入库 <b>${fmtN(st.accepted)}</b></span>
        <span style="background:${doneAll?'#e8f5e9':'#fff3e0'};padding:3px 10px;border-radius:12px;color:${doneAll?'#2e7d32':'#e65100'}">待验收待定 <b>${fmtN(doneAll?0:st.pending)}</b></span>
        <span style="background:#fff8f0;padding:3px 10px;border-radius:12px;color:#b7791f">🟠暂估合计 <b>${fmtN(st.est_total)}</b> ｜ 🟢正式合计 <b>${fmtN(st.formal_total)}</b></span>
      </div>
      <div style="font-size:9px;font-weight:bold;color:#e65100;margin:5px 0 2px">🟠 暂估入库批次（${estB.length}）</div>${rowsOf(estB)}
      <div style="font-size:9px;font-weight:bold;color:#2e7d32;margin:5px 0 2px">🟢 正式入库批次（${fmB.length}）</div>${rowsOf(fmB)}
      ${(openSt&&!doneAll&&isWarehouseB)?`<div style="margin-top:6px"><button class="btn btn-p btn-sm" onclick="showRcvBatchForm(${ordid})">➕ 新增验收批次</button> <span style="font-size:8px;color:#888">当前待验收待定 ${fmtN(st.pending)} 件，可继续分批验收</span></div>`:(doneAll?'<div style="font-size:8px;color:#2e7d32;margin-top:4px">✅ 全部数量已验收完成，新增验收入口已关闭</div>':'')}
      ${(!o.is_sealed&&openSt&&!doneAll&&['系统管理员','库管员','部门负责人','分管领导','总经理','采购员'].includes(ME.role))?`<div style="margin-top:6px"><button class="btn btn-w btn-sm" onclick="sealOrder(${ordid})">🔒 封单(剩余不再供货)</button> <span style="font-size:8px;color:#888">封单=按实到 ${fmtN(st.accepted)}/${fmtN(st.order_total)} 闭环, 剩余不再验收(需填原因)</span></div>`:''}
      ${o.is_sealed?`<div style="margin-top:6px;background:#fffaf0;border:1px solid #e6d9b8;border-radius:6px;padding:6px 10px;font-size:10px;line-height:1.7">🔒 <b>已封单</b> ${esc(o.seal_at||'')} by ${esc(o.seal_by||'')}<br>原因: ${esc(o.seal_remark||'')}<br>按实际到货闭环(实到 <b>${fmtN(st.accepted)}/${fmtN(st.order_total)}</b>)，已封单不能再新增验收批次。${['系统管理员','分管领导','总经理'].includes(ME.role)?`<button class="lnk" style="color:#0d9488" onclick="unsealOrder(${ordid})">↩️ 取消封单</button>`:''}</div>`:''}
    </div>`;
  }
  let btns=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="lnk" style="color:#7c5cff" onclick="showDocOps('purchase_order',${ordid},'订单 ${esc(o.order_no)}')">🕘 操作记录</button>
    <button class="lnk" style="color:#0d9488" onclick="showOrderExec(${ordid})">📋 执行明细</button>
    <button class="btn btn-p btn-sm" onclick="downloadOrder(${ordid})">⬇️ 下载采购订单</button>
    <button class="btn btn-w btn-sm" onclick="printDoc('订单 ${esc(o.order_no)}','${esc(o.order_no)} | ${esc(o.item_name)} | ${esc(o.supplier)} | ¥${(o.total_amount||0).toFixed(0)} | ${esc(o.status)}')">🖨 打印</button>`;
  if(['待审批','审批通过','已签合同','已通过'].includes(o.status)&&!o.has_contract)
    btns+=`<button class="btn btn-p btn-sm" onclick="genContract(${ordid})">📄 生成采购合同</button>`;
  if(ME.can_config&&['待审批','审批通过'].includes(o.status))
    btns+=`<button class="btn btn-d btn-sm" onclick="voidDoc('/api/orders/${ordid}/void','订单')">作废</button>`;
  btns+=`<button class="btn btn-o btn-sm" style="color:#7c5cff" onclick="showChain('purchase_order',${ordid})">🔗 采购链路</button>`;
  btns+=`<button class="btn btn-o btn-sm" style="color:#e67e22;border-color:#e67e22" onclick="urgentRemind('purchase_order',${ordid})">⏰ 钉钉加急提醒</button>`;
  if((o.status=='已驳回'||(o.status=='草稿'&&(o.reject_count||0)>0))&&(ME.role=='系统管理员'||ME.name==o.requester))
    btns+=`<button class="btn btn-p btn-sm" style="background:#16a34a;border-color:#16a34a" onclick="resubmitDoc('purchase_order',${ordid},'订单','${esc(o.order_no)}')">🔄 再次提交审批</button>`;
  if(my!==__dmSeq)return;  // V11.150: 已被更新的详情打开覆盖则丢弃
  showDetail(`订单 ${o.order_no}`,h+'<div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>',btns);
  loadApprovalFlow('purchase_order',ordid,'approvalFlowBox');
  loadRejectLogs('purchase_order',ordid,'rejectLogsBox');
}
// V11.224 模块四: 订单执行明细表 — 全生命周期节点时间轴(创建/审批/合同/入库/发票/付款/留痕)
// V11.248 封单/取消封单
async function sealOrder(ordid){
  const reason=prompt('🔒 封单原因（如: 剩余物料供应商不再供货，按实际到货闭环）：');
  if(reason===null)return;
  if(!(reason||'').trim()){alert('必须填写封单原因');return}
  if(!confirm('确认封单？封单后该订单剩余数量不再验收，按实际到货数量闭环（不影响已入库/红冲/付款）。'))return;
  const r=await api(`/orders/${ordid}/seal`,{method:'POST',body:JSON.stringify({remark:reason.trim()})});
  if(r.success){alert(`✅ 已封单: ${r.order_no}\n剩余 ${r.pending_closed} 件不再验收, 按实到闭环。`);showOrder(ordid)}
  else alert('操作失败: '+(r.error||''));
}
async function unsealOrder(ordid){
  if(!confirm('确认取消封单？取消后可继续分批验收该订单剩余数量。'))return;
  const r=await api(`/orders/${ordid}/unseal`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已取消封单');showOrder(ordid)}
  else alert('操作失败: '+(r.error||''));
}
async function showOrderExec(oid){
  if(__guardOpen('oexec:'+oid))return;
  showDetail('📋 订单执行明细','<div class="loading">加载中...</div>','<button class="btn btn-o" onclick="closeMod()">关闭</button>');
  const d=await api(`/orders/${oid}/execution`).catch(e=>({error:(e.error||e.message)}));
  if(d.error||!d.nodes){id('dmBody').innerHTML=`<div style="color:#c0392b;padding:10px">❌ ${esc(d.error||'加载失败')}</div>`;return}
  const o=d.order;
  let h=`<div style="font-size:9.5px;color:#666;margin-bottom:6px">📋 订单 <b>${esc(o.order_no)}</b> 全生命周期执行明细（${d.node_count}个节点，按时间正序） — 覆盖创建/审批/合同/入库/发票/付款/操作留痕，可审计追溯。</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;font-size:9px">
      <span style="background:#eef2f8;padding:3px 8px;border-radius:10px">状态 <b>${esc(o.status)}</b></span>
      <span style="background:#eef2f8;padding:3px 8px;border-radius:10px">供应商 ${esc(o.supplier||'-')}</span>
      <span style="background:#eef2f8;padding:3px 8px;border-radius:10px">金额 ¥${(o.total_amount||0).toFixed(2)}</span>
      <span style="background:#eef2f8;padding:3px 8px;border-radius:10px">创建 ${esc((o.created_at||'').slice(0,19))}</span>
    </div>
    <div style="max-height:52vh;overflow:auto">`;
  const iconOf={};
  d.nodes.forEach((n,i)=>{
    const isLast=i===d.nodes.length-1;
    const dotColor = n.status=='已通过'||n.status=='已创建'||String(n.status).includes('通过')||n.status=='已入库'||n.status=='已付款'||String(n.status).includes('红冲')?'#16a34a':String(n.status).includes('驳回')||String(n.status).includes('撤回')||String(n.status).includes('作废')?'#dc2626':'#1f6feb';
    h+=`<div style="display:flex;gap:8px">
      <div style="display:flex;flex-direction:column;align-items:center;width:16px">
        <div style="width:11px;height:11px;border-radius:50%;background:${dotColor};flex-shrink:0;margin-top:3px"></div>
        ${!isLast?'<div style="width:2px;flex:1;background:#dbe6f5"></div>':''}
      </div>
      <div style="flex:1;padding-bottom:8px">
        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">
          <b style="font-size:9.5px;color:#16325c">${esc(n.node)}</b>
          <span style="font-size:8.5px;color:#888">${esc(String(n.time||'').slice(0,19))}</span>
        </div>
        <div style="font-size:8.5px;color:#888">执行人：${esc(n.actor||'-')} ｜ 状态：<span style="color:${dotColor}">${esc(n.status||'')}</span>${n.amt?` ｜ 金额 ¥${Number(n.amt).toFixed(2)}`:''}</div>
        ${n.note?`<div style="font-size:8.5px;color:#666;background:#f8fafc;border-radius:3px;padding:2px 6px;margin-top:2px;white-space:pre-wrap">${esc(n.note)}</div>`:''}
      </div>
    </div>`;
  });
  h+='</div>';
  id('dmTitle').textContent='📋 订单执行明细 '+o.order_no;
  id('dmBody').innerHTML=h;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="btn btn-o btn-sm" onclick="execExport(${oid})">⬇️ 导出Excel</button>`;
}
async function execExport(oid){
  const r=await fetch('/api/orders/'+oid+'/execution',{credentials:'include'});
  const d=await r.json();
  if(d.error){alert(d.error);return}
  // 前端生成CSV(节点行)
  const escC=v=>{const s=String(v==null?'':v);return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
  const lines=['序号,节点,时间,执行人,状态,说明,金额'];
  d.nodes.forEach(n=>lines.push([n.seq,n.node,n.time||'',n.actor||'',n.status||'',(n.note||'').replace(/\n/g,' '),n.amt].map(escC).join(',')));
  const blob=new Blob(['\ufeff'+lines.join('\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=`订单${d.order.order_no}_执行明细.csv`;
  document.body.appendChild(a);a.click();a.remove();
}
async function updateItemStatus(iid, newStatus){
  // V11.150: 防连点
  if(__guardOpen('uis:'+iid+':'+newStatus))return;
  if(!confirm('确认更新物品状态为'+newStatus+'?'))return;
  const r=await api(`/order_items/${iid}/status`,{method:'POST',body:JSON.stringify({status:newStatus})});
  if(r.success){alert('✅ 状态已更新');showOrder(lastOrderId)}else alert(r.error||'更新失败');
}
// V11.224 模块四: 订单执行明细总表(全部订单+节点摘要+筛选+下钻单订单明细)
async function showOrderExecList(){
  if(__guardOpen('oexec:list'))return;
  showDetail('📋 订单执行明细总表','<div class="loading">加载中...</div>','<button class="btn btn-o" onclick="closeMod()">关闭</button>');
  const statuses=['草稿','待审批','已驳回','审批通过','已通过','执行中','已签合同','已入库','全部已验收','已核销','已完成','已关闭','已作废','部分到货，待继续验收'];
  id('dmTitle').textContent='📋 订单执行明细总表';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:6px">全部采购订单的执行进度总览：每单展示审批/合同/入库/发票/付款各环节完成情况，点「📋明细」查看该订单全生命周期时间轴（含每节点时间/操作人/状态/金额）。金额敏感，无权限角色不可见。</div>
    <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-bottom:5px">
      <input class="fc" id="oelNo" style="width:130px" placeholder="订单号(模糊)">
      <input class="fc" id="oelSup" style="width:110px" placeholder="供应商(模糊)">
      <select class="fc" id="oelSt" style="width:130px"><option value="">全部状态</option>${statuses.map(s=>`<option>${s}</option>`).join('')}</select>
      <button class="btn btn-p btn-sm" onclick="oelLoad()">🔍 查询</button>
      <span id="oelCnt" style="font-size:9px;color:#888"></span>
    </div>
    <div id="oelBox" style="font-size:9px"><div class="loading">加载中...</div></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  oelLoad();
}
async function oelLoad(){
  const box=id('oelBox');if(!box)return;
  box.innerHTML='<div class="loading">查询中...</div>';
  const p=new URLSearchParams();
  const no=id('oelNo').value.trim();if(no)p.set('order_no',no);
  const sup=id('oelSup').value.trim();if(sup)p.set('supplier',sup);
  const st=id('oelSt').value;if(st)p.set('status',st);
  const d=await api('/orders/execution-list?'+p.toString(),{noCache:true}).catch(e=>({error:(e.error||e.message||'查询失败')}));
  if(d.error){box.innerHTML=`<div style="color:#c0392b;padding:6px">❌ ${esc(d.error)}</div>`;return}
  const rows=d.rows||[];
  id('oelCnt').textContent=`共 ${d.total} 单`;
  if(!rows.length){box.innerHTML='<div style="color:#999;padding:10px;text-align:center">暂无符合条件的订单</div>';return}
  const stTag=s=>{const m={'草稿':'#999','待审批':'#e67e22','已驳回':'#dc2626','审批通过':'#16a34a','已通过':'#16a34a','已入库':'#16a34a','全部已验收':'#16a34a','执行中':'#1f6feb','已签合同':'#1f6feb','已关闭':'#888','已完成':'#16a34a','已作废':'#bbb'};return `<span style="color:#fff;background:${m[s]||'#888'};padding:1px 6px;border-radius:3px;font-size:8px">${esc(s)}</span>`};
  let h='<table class="tb" style="font-size:9px"><thead><tr><th>订单号</th><th>物资</th><th>供应商</th><th>金额</th><th>状态</th><th>审批</th><th>合同</th><th>入库</th><th>发票</th><th>付款</th><th>创建时间</th><th>操作</th></tr></thead><tbody>';
  rows.forEach(o=>{
    const s=o._sum||{};
    const step=(cnt,ok)=>cnt?`<span style="color:${ok==cnt?'#16a34a':'#e67e22'}" title="${ok}/${cnt}完成">${ok}/${cnt}</span>`:'<span style="color:#ccc">—</span>';
    h+=`<tr>
      <td><b>${esc(o.order_no)}</b></td>
      <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.item_name)}</td>
      <td>${esc(o.supplier||'')}</td>
      <td>¥${(o.total_amount||0).toFixed(0)}</td>
      <td>${stTag(o.status)}</td>
      <td>${step(s.appr_cnt,s.appr_ok)}</td>
      <td>${s.ct_cnt?`<span style="color:#16a34a">${s.ct_cnt}份</span>`:'<span style="color:#ccc">—</span>'}</td>
      <td>${step(s.rcv_cnt,s.rcv_ok)}</td>
      <td>${s.inv_cnt?`<span style="color:#16a34a">${s.inv_cnt}张</span>`:'<span style="color:#ccc">—</span>'}</td>
      <td>${s.pay_cnt?`<span style="color:#16a34a">${s.pay_cnt}笔</span>`:'<span style="color:#ccc">—</span>'}</td>
      <td style="font-size:8px;color:#888">${esc((s.create_t||'').slice(0,19))}</td>
      <td><button class="lnk" style="color:#0d9488" onclick="showOrderExec(${o.id})">📋明细</button> <button class="lnk" onclick="showOrder(${o.id})">详情</button></td>
    </tr>`;
  });
  h+='</tbody></table>';
  box.innerHTML=h;
}

var lastOrderId=null;
const _orig_showOrder=showOrder;
window.showOrder=function(id){lastOrderId=id;return _orig_showOrder(id)};

async function downloadOrder(oid){
  const r=await fetch('/api/orders/'+oid+'/download',{credentials:'include'});
  if(!r.ok){const j=await r.json().catch(()=>({}));alert(j.error||'下载失败');return}
  const blob=await r.blob();
  const a=document.createElement('a');
  const fn=(r.headers.get('Content-Disposition')||'').match(/filename=([^;]+)/);
  a.href=URL.createObjectURL(blob);
  a.download=fn?decodeURIComponent(fn[1].replace(/"/g,'')):('订单_'+oid+'.xlsx');
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
// 需求44: 自动生成采购合同 — V11.144: 生成前由采购员选择结算方式(现结/月结)
// V11.203 模块一1.1: 选定结算方式后进入发票条款填写(每份合同独立发票回收节点, 可留空=模板默认, 也可稍后在合同详情补录)
// ── V11.225 发票回收「顺序节点」编辑器公共函数(生成合同弹窗/合同详情补录共用) ──
// 每节点一行: 节点条件(触发时点) / 约定开票金额(可空) / 约定开票时间(可空)
function invNodeRowHtml(i,v){
  v=v||{};
  return `<div class="invnd-row" style="display:flex;gap:6px;align-items:center;margin-bottom:5px">
    <span style="font-size:10px;color:#555;white-space:nowrap">第${i}节点</span>
    <input class="inTrg" style="flex:2.2;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px" placeholder="节点条件/触发时点，如：预付30%货款到账后7日内（收到发票后付款）" value="${esc(v.trigger_desc||'')}">
    <input class="inAmt" type="number" step="0.01" min="0" style="width:118px;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px" placeholder="约定开票金额(可空)" value="${v.amount!=null&&v.amount!==''?v.amount:''}">
    <input class="inDt" type="date" style="width:132px;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px" value="${esc(v.plan_date||'')}" title="约定开票(收回)时间 — 到点未收票自动提醒">
    <button type="button" style="border:none;background:none;color:#c0392b;cursor:pointer;font-size:13px" onclick="this.closest('.invnd-row').remove();renumInvNodes(this.closest('.invnd-box'))" title="删除该节点">✕</button></div>`;
}
function renumInvNodes(box){
  if(!box)return;
  [...box.querySelectorAll('.invnd-row')].forEach((r,i)=>{const s=r.querySelector('span');if(s)s.textContent='第'+(i+1)+'节点';});
}
function addInvNodeRow(boxId,v){
  const box=document.getElementById(boxId); if(!box)return;
  const row=document.createElement('div');
  row.innerHTML=invNodeRowHtml((box.querySelectorAll('.invnd-row').length||0)+1,v);
  box.appendChild(row.firstChild);
}
function collectInvNodes(boxId){
  const box=document.getElementById(boxId); if(!box)return [];
  return [...box.querySelectorAll('.invnd-row')].map(r=>{
    const trg=(r.querySelector('.inTrg').value||'').trim();
    const amt=r.querySelector('.inAmt').value;
    const dt=(r.querySelector('.inDt').value||'').trim();
    if(!trg&&!amt&&!dt)return null;
    return {trigger_desc:trg,amount:amt===''?null:parseFloat(amt),plan_date:dt};
  }).filter(Boolean);
}
async function genContract(oid){
  // V11.150: 防连点
  if(__guardOpen('gc:'+oid))return;
  showDetail('📄 生成采购合同','<div class="loading">加载合同模板...</div>');
  let tpls=[], _isRepair=false, _o0={};
  try{tpls=(await api('/contract-template-files',{noCache:true})).templates||[]}catch(e){}
  try{const _d0=await api(`/orders/${oid}`); _o0=_d0.order||{}; _isRepair=((_o0.req_type||'')==='设备维修');}catch(e){}  // V11.291: 维修订单走维修合同
  if(!tpls.length){id('dmBody').innerHTML='<div style="padding:20px;text-align:center;color:#c0392b;font-size:11px">⚠️ 未找到合同模板文件(contract_templates/目录)，请联系管理员放置模板docx</div>';return}
  // V11.233: 三套模板选择(现结/按月结算/预付款+验收后尾款) — 第八条付款结算随模板不同
  const meta={'买卖合同-现结':['⚡','现结：一单一结，验收后付全款','var(--s)','#f0faf5'],
              '买卖合同-按月结算':['📅','按月结算：对账后按约定周期付款','#e67e22','#fef9f0'],
              '买卖合同-预付款+验收后尾款':['💳','预付30%，验收合格后付尾款70%','#7c3aed','#f6f0fe'],
              '设备维修服务合同-现结':['🔧','维修服务合同：含质保期/验收标准/安全责任/超支需书面确认条款','#b45309','#fdf6ec'],
              '修理修缮合同':['🛠','修理修缮合同：项目清单及价款/维修时间/收款账户/附《维修明细单》全自动填充','#0f766e','#effcf9']};
  // V11.300: 维修订单(设备维修) 默认优先展示《修理修缮合同》(公司正式纸质模板)
  if(_isRepair){const _rt=tpls.filter(t=>t.indexOf('修理修缮')>=0);if(_rt.length)tpls=_rt.concat(tpls.filter(t=>t.indexOf('修理修缮')<0))}
  const cards=tpls.map(t=>{const m=meta[t]||['📄',t,'#33475c','#f4f6f8'];return `<div style="flex:1;min-width:170px;border:2px solid ${m[2]};border-radius:8px;padding:12px;text-align:center;cursor:pointer;background:${m[3]}" onclick="genContractInv(${oid},'${t}')">
      <div style="font-size:16px">${m[0]}</div><div style="font-size:12px;font-weight:bold;color:${m[2]};margin-top:2px">${t.replace('买卖合同-','')}</div>
      <div style="font-size:9px;color:#888;margin-top:4px">${m[1]}</div></div>`}).join('');
  id('dmTitle').textContent=_isRepair?'📄 生成维修合同':'📄 生成采购合同';
  id('dmBody').innerHTML=`<div style="font-size:11px;margin-bottom:8px">请选择本次合同的<b>结算模板</b>（第八条付款、结算条款随模板自动带入，其余条款一致）${_isRepair?'；<b style="color:#b45309">维修类请选「修理修缮合同」</b>（乙方/委托修理标的物/项目清单及价款/修理修缮时间/收款账户/附《维修明细单》全部自动填充）':''}：</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${cards}</div>
    <div style="font-size:9px;color:#999;margin-top:8px">甲方、乙方、合同编号、标的表格、金额及收款账号信息将自动填充；选择后下一步可填写发票回收节点条款（可留空）。</div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button>';
}
async function genContractInv(oid,tpl){
  showDetail('📄 生成采购合同 — 发票回收节点',`
    <div style="font-size:10px;color:#666;margin-bottom:6px">合同模板：<b>${tpl}</b>。</div>
    <div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap">
      <div style="font-size:10px"><label style="color:#555">🏢 公司</label> <select id="gcCompany" style="font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px"><option>加载中...</option></select></div>
      <div style="font-size:10px"><label style="color:#555">📁 合同类目</label> <select id="gcCategory" style="font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px"><option value="CLCG">材料采购(CLCG)</option><option value="SBCG">设备采购(SBCG)</option><option value="WXHT">维修合同(WXHT)</option><option value="GCJS">工程建设(GCJS)</option><option value="GCWZ">工程物资(GCWZ)</option><option value="JSFW">技术服务(JSFW)</option><option value="QTHT">其他合同(QTHT)</option><option value="XLXS">修理修缮(XLXS)</option></select></div>
      <div style="font-size:10px"><label style="color:#555">🧾 税率%</label> <input id="gcTaxRate" type="number" min="0" step="0.01" placeholder="自动" style="width:70px;font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px"> <span style="color:#999;font-size:9px">默认自动带出询价税率，可手改（0=不开票）</span></div>
    </div>
    <div style="font-size:10px;color:#666;margin-bottom:6px">不同合同的开票节点不一样（如：预付30%到账后开票 / 按付款进度开票 / 验收合格后开全额票），请按本合同实际约定<b>依顺序录入节点</b>；不填则按模板默认"验收合格后开具全额发票"。</div>
    <div class="invnd-box" id="gcInvNodes"></div>
    <button class="lnk" style="color:var(--s)" onclick="addInvNodeRow('gcInvNodes')">➕ 添加发票节点</button>
    <div style="margin-top:8px"><label style="font-size:10px;color:#555">📋 其它发票约定补充说明（选填，可留空）</label>
      <textarea id="gcInvClause" style="width:100%;height:44px;border:1px solid #ccc;border-radius:4px;padding:6px;font-size:11px" placeholder="如：发票类型为增值税专用发票、税点承担、随货附发票等其它约定"></textarea></div>
    <div style="font-size:9px;color:#999">填了"约定开票时间"的节点，系统将按节点自动提醒采购专员催收发票（系统内预警+钉钉提醒），收票后在合同详情【登记发票】时挂到对应节点。</div>`,
    `<button class="btn btn-o" onclick="genContract(${oid})">← 返回</button><button class="btn btn-p" onclick="doGenContract(${oid},'${tpl}')">📄 生成合同并提交审批</button>`);
  addInvNodeRow('gcInvNodes');
  addInvNodeRow('gcInvNodes');
  // V11.300: 模板→合同类目默认(修理修缮合同→XLXS 修理修缮 / 设备维修服务合同→WXHT 维修合同)
  try{const _catSel=id('gcCategory');
    if(_catSel){if(tpl.indexOf('修理修缮')>=0)_catSel.value='XLXS';else if(tpl.indexOf('设备维修服务')>=0)_catSel.value='WXHT';}}catch(e){}
  (async()=>{try{const m=await api('/contract-meta',{noCache:true});
    const csel=id('gcCompany');
    if(csel&&m&&m.companies&&m.companies.length){csel.innerHTML=m.companies.map(c=>`<option value="${esc(c.code)}">${esc(c.name)}(${esc(c.code)})</option>`).join('')}
  }catch(e){}})();
  // V11.268 需求3: 默认带出订单明细税率(询价链路已把税率带入订单)
  (async()=>{try{const od=await api('/orders/'+oid);const _it=(od.items||[])[0]||{};
    const _tax=(_it.tax_rate!==null&&_it.tax_rate!==undefined)?_it.tax_rate:((od.order&&od.order.tax_rate)||0);
    const ti=id('gcTaxRate');if(ti&&_tax)ti.value=_tax;
    else if(ti&&tpl.indexOf('修理修缮')>=0)ti.value=13;  // V11.300: 修理修配劳务增值税率13%(明细/订单未录税率时兜底)
  }catch(e){}})();
}
async function doGenContract(oid,tpl){
  // V11.150: 防连点
  if(__guardOpen('dgc:'+oid+':'+tpl))return;
  closeMod();
  if(!confirm(`按模板「${tpl}」生成采购合同并进入合同审批？`))return;
  const _ic=(id('gcInvClause')&&id('gcInvClause').value||'').trim();
  const _nodes=collectInvNodes('gcInvNodes');
  const _body={order_id:oid,template_name:tpl};
  const _gc=id('gcCompany');const _gcat=id('gcCategory');
  if(_gc&&_gc.value)_body.company=_gc.value;
  if(_gcat&&_gcat.value)_body.category=_gcat.value;
  // V11.268 需求3: 手改税率(留空=自动取明细首项/订单税率)
  const _trEl=id('gcTaxRate');
  if(_trEl&&_trEl.value!==''&&_trEl.value!==null)_body.tax_rate=parseFloat(_trEl.value);
  if(_nodes&&_nodes.length){_body.nodes=_nodes}
  if(_ic){_body.invoice_clause=_ic}
  const r=await api('/contracts/generate',{method:'POST',body:JSON.stringify(_body)});
  if(r.success){alert(`✅ 合同 ${r.contract_no} 已生成（${tpl}），可在 合同管理 查看并审批`);loadOrders();loadContracts()}
  else alert(r.error||'生成失败');
}
// 作废通用
async function voidDoc(url,label){
  // V11.150: 防连点
  if(__guardOpen('vd:'+url))return;
  if(!confirm(`确认作废该${label}？作废后不可恢复`))return;
  const r=await api(url,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已作废');closeMod();loadOrders();loadContracts();loadPayments()}
}
// V8.0: 全流程单据删除(物理删除+级联清理)
async function delDoc(bizType,id,label){
  // V11.150: 防连点
  if(__guardOpen('del:'+bizType+':'+id))return;
  if(!confirm(`确认删除该${label}？删除后不可恢复，关联的审批记录将一并清除`))return;
  const r=await api(`/docs/${bizType}/${id}/delete`,{method:'POST',body:JSON.stringify({confirm:1})});
  if(r.success){alert('✅ '+r.message);closeMod();refreshAfterDel(bizType)}
  else alert('❌ '+(r.error||'删除失败'));
}
// V8.0: 撤回审批(每个环节即使已审批也可撤回, 重新走流程)
async function withdrawDoc(bizType,id,label){
  // V11.150: 防连点
  if(__guardOpen('wd:'+bizType+':'+id))return;
  if(!confirm(`确认撤回该${label}？\n\n将按业务链回退到上游环节（审批流程终止、记录留痕），可修改后重新推进并再次发起钉钉审批。`))return;
  const r=await api(`/docs/${bizType}/${id}/withdraw`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);closeMod();refreshAfterDel(bizType)}
  else alert('❌ '+(r.error||'撤回失败'));
}
function refreshAfterDel(bizType){
  try{
    if(bizType=='purchase_request')loadPRequests();
    else if(bizType=='purchase_order')loadOrders();
    else if(bizType=='contract')loadContracts();
    else if(bizType=='receiving')loadReceivings();
    else if(bizType=='requisition')loadReqs();
    else if(bizType=='payment')loadPayments();
    else if(bizType=='inventory')loadInventory();
    else if(bizType=='inquiry')loadInquiries();
    loadDashboard();
  }catch(e){}
}
// 打印(需求44: 单据打印)
function printDoc(title,line){
  const w=window.open('','_blank','width=720,height=600');
  w.document.write(`<html><head><title>${title}</title><style>body{font-family:SimSun,sans-serif;padding:30px}h2{text-align:center}table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #000;padding:6px 8px;font-size:13px}.meta{line-height:2}</style></head><body>
    <h2>${title}</h2><div class="meta">${line.split('|').join('<br>')}</div>
    <table><tr><td style="border:none;text-align:center;padding:30px">（单据打印）</td></tr></table>
    <p style="text-align:right;margin-top:40px">打印时间: ${new Date().toLocaleString()}</p>
    <\/script>window.print()<\/script></body></html>`);
  w.document.close();
}
// 导出(需求44: 单据导出)
function exportXls(type){window.open('/api/export?type='+type,'_blank')}

// Approvals Center (需求44: 按流程类型分类分页展示, 类型彩色标签+数量徽标+发起时间)
let APPR_FILTER='';
const APPR_TM={purchase_request:['📝采购申请','#2f6fed'],purchase_order:['📋订单','#e8890c'],inquiry_approval:['🔍比价单','#8e44ad'],contract:['📄合同','#0aa574'],credit:['📑挂账','#b08900'],payment:['💰付款','#d64541'],receiving:['📦入库','#7b5bdb'],collect_accept:['👥集体验收','#16a34a'],repair_plan:['🔧维修','#e67e22'],requisition:['📤出库','#00a896'],return_request:['↩️退库','#e67e22'],
  // V11.327 应急紧急采购专项通道(独立审批链)
  emergency_temp:['⚡应急-临时审批','#e65100'],emergency_formal:['⚡应急-正式审批','#c62828'],emergency_finance:['⚡应急-财务复核','#0891b2'],emergency_extend:['⚡应急-延期审批','#7c3aed'],emergency_convert:['⚡应急-转正审批','#0f9d58']};
let APPR_CENTER='buy';  // V11.221: 审批中心双中心 buy=采购 / repair=维修
const APPR_CENTER_TABS={
  buy:[['','全部'],['purchase_request','📝采购申请'],['inquiry_approval','🔍比价单'],['contract','📄合同'],['receiving','📦入库'],['collect_accept','👥集体验收'],['requisition','📤出库'],['return_request','↩️退库'],['payment','💰付款'],['emergency_temp','⚡应急-临时审批'],['emergency_formal','⚡应急-正式审批'],['emergency_finance','⚡应急-财务复核'],['emergency_extend','⚡应急-延期审批'],['emergency_convert','⚡应急-转正审批'],['rejected','❌未通过']],
  repair:[['','全部'],['repair_req','🛠维修申请'],['repair_plan','🔧存量定损'],['rejected','❌未通过']]
};
const APPR_REPAIR_TYPES=['repair_plan'];  // 维修中心旧类型(存量定损单)
// V11.286: 审批中心列表该列在库里存的是"商品数量"而非金额的单据类型(入库/出库) — 表头与单元格按此区分
const APPR_QTY_TYPES=['receiving','requisition'];
// V11.269: 维修类判定 — 旧定损单 + 维修类采购申请(req_type=设备维修) 均归维修中心
const _isRepairRow=x=>APPR_REPAIR_TYPES.includes(x.biz_type)||['repair_change','repair_direct'].includes(x.biz_type)||(x.biz_type==='purchase_request'&&(x.req_type||'')==='设备维修');  // V11.285: 维修变更/委托确认同归维修中心
const _apprMatch=(x,t)=> t===''?true : (t==='repair_req' ? (x.biz_type==='purchase_request'&&(x.req_type||'')==='设备维修') : x.biz_type===t);
function apprCenter(c){
  APPR_CENTER=c; APPR_FILTER='';
  document.querySelectorAll('#apprCenterTabs button').forEach(b=>{b.classList.toggle('act',b.dataset.c===c)});
  renderApprTabs();
  loadApprovals();
}
function renderApprTabs(){
  const tabs=APPR_CENTER_TABS[APPR_CENTER]||APPR_CENTER_TABS.buy;
  id('apprTabs').innerHTML=tabs.map(x=>{
    const t=x[0], lab=x[1];
    const act=(APPR_FILTER||'')===t?'act':'';
    return `<button class="${act}" data-t="${t}" onclick="apprTab('${t}')"${t==='rejected'?' style="color:#ea4335"':''}>${lab}</button>`;
  }).join('');
}
function _apprCenterRows(a){  // V11.269: 按当前中心过滤待办 — 采购中心不含维修(含维修类采购申请), 维修中心只含维修(申请+存量定损)
  const a2=a.filter(x=>x.biz_type!=='purchase_order');
  return APPR_CENTER==='repair'?a2.filter(_isRepairRow):a2.filter(x=>!_isRepairRow(x));
}
function apprTab(t){
  APPR_FILTER=t;
  document.querySelectorAll('#apprTabs button').forEach(b=>{b.classList.toggle('act',b.dataset.t===t)});
  loadApprovals();
}
async function loadApprovals(){
  if(APPR_FILTER=='rejected'){
    const all=(await api('/approvals/rejected'));
    const _rows=APPR_CENTER==='repair'?all.filter(_isRepairRow):all.filter(x=>!_isRepairRow(x));  // V11.269: 驳回记录也按中心归口
    const rj=_apprCenterRows(_rows);
    if(!rj.length){id('approvalsTable').innerHTML='<div style="padding:24px;text-align:center;color:#999;font-size:10px">✅ 暂无驳回单据</div>';return}
    const groups={};rj.forEach(x=>{groups[x.biz_type]=(groups[x.biz_type]||[]).concat(x)});
    id('approvalsTable').innerHTML=Object.entries(groups).map(([bt,list])=>{
      const tm=APPR_TM[bt]||[bt,'#888'];
      return `<div style="margin-bottom:8px"><b style="font-size:10px">${tm[0]}（驳回 ${list.length} 单）</b>
        <table class="tb" style="margin-top:3px"><thead><tr><th>单据号</th><th>被驳回次数</th><th>最近驳回原因</th><th>最近时间</th></tr></thead>
        <tbody>${list.map(x=>`<tr><td><b>${esc(x.biz_no||('#'+x.biz_id))}</b></td><td><b style="color:var(--d)">${x.cnt}次</b></td><td style="max-width:260px">${esc(x.last_comment||'')}</td><td style="font-size:8px;color:#999">${esc((x.processed_at||'').slice(0,19))}</td></tr>`).join('')}</tbody></table></div>`;
    }).join('');
    return;
  }
  const a=_apprCenterRows(await api('/approvals/all-pending'));
  const _tabs=(APPR_CENTER_TABS[APPR_CENTER]||APPR_CENTER_TABS.buy);
  const cnt={};a.forEach(x=>{_tabs.forEach(([t])=>{if(t&&t!=='rejected'&&_apprMatch(x,t))cnt[t]=(cnt[t]||0)+1})});
  id('apprTabs').innerHTML=_tabs.map(x=>{
    const t=x[0], lab=x[1];
    if(t==='rejected')return `<button data-t="rejected" style="color:#ea4335" onclick="apprTab('rejected')">${lab}</button>`;
    const n=t===''?a.length:(cnt[t]||0);
    return `<button data-t="${t}" class="${(APPR_FILTER||'')===t?'act':''}" onclick="apprTab('${t}')">${lab} <span style="background:var(--d);color:#fff;border-radius:8px;padding:0 6px;font-size:8px">${n}</span></button>`;
  }).join('');
  const list=APPR_FILTER?a.filter(x=>_apprMatch(x,APPR_FILTER)):a;
  if(!list.length){id('approvalsTable').innerHTML='<div style="padding:24px;text-align:center;color:#999;font-size:10px">✅ 暂无待审批单据</div>';return}
  // V11.286: 入库/出库标签页该列=数量(与单元格实际内容一致); 全部页两类混排 → 金额/数量
  const _amtHead=APPR_QTY_TYPES.includes(APPR_FILTER)?'数量':(APPR_FILTER?'金额':'金额/数量');
  id('approvalsTable').innerHTML=rnder(list,['biz_type','biz_no','biz_name','biz_amount','role','approver','approver_id','created_at','id'],['类型','单据号','内容',_amtHead,'待审角色','审批人','发起时间','操作'],
    r=>{const tm=APPR_TM[r.biz_type]||[r.biz_type,'#888'];
    return `<td><span class="tag" style="background:${tm[1]}">${tm[0]}</span></td><td><b>${esc(r.biz_no||'')}</b></td><td style="max-width:200px">${esc(r.biz_name||'')}</td>
      <td>${r.biz_type=='purchase_request'?'<span style="color:#999">-</span>':(APPR_QTY_TYPES.includes(r.biz_type)?(r.biz_amount||0):'¥'+(r.biz_amount||0).toFixed(0))}</td><td>${esc(r.role)}</td>
      <td>${r.approver?`<b style="color:var(--s)">${esc(r.approver)}</b>`:'<span style="color:#999">按角色</span>'}</td><td style="font-size:8px;color:#999">${esc((r.created_at||'').slice(5,16))}</td>
      <td style="white-space:nowrap"><button class="btn btn-s btn-sm" onclick="doApprove('${r.biz_type}',${r.biz_id},'${r.role||''}')" ${canApprove(r)?'':'disabled style="opacity:.4" title="当前用户:'+ME.name+'('+ME.username+') ID:'+ME.id+', 审批人:'+r.approver+' ID:'+r.approver_id+'"'}>✓同意</button>
      <button class="btn btn-d btn-sm" onclick="doReject('${r.biz_type}',${r.biz_id})" ${canApprove(r)?'':'disabled style="opacity:.4"'}>✕驳回</button>
      <button class="lnk" onclick="viewBiz('${r.biz_type}',${r.biz_id})">详情</button>
      <button class="lnk" style="color:#e67e22" onclick="urgentRemind('${r.biz_type}',${r.biz_id})">⏰加急</button></td>`});
}
function viewBiz(t,oid){
  if(t=='purchase_request')showPRequest(oid);
  else if(t=='purchase_order')showOrder(oid);
  else if(t=='inquiry_approval')showInquiry(oid);
  else if(t=='contract')showContract(oid);
  else if(t=='receiving')showRcvDetail(oid);   // V11.172: 入库审批详情可点
  else if(t=='collect_accept')showRcvDetail(oid);  // V11.206: 集体验收审批详情=入库单详情(含验收标记)
  else if(t=='requisition')showRequisitionDetail(oid);  // V11.172: 出库审批详情可点
  else if(t=='return_request')showReturnDetail(oid);  // V11.193: 退库审批详情可点
  else if(t=='repair_plan')showRepairDetail(oid);  // V11.208: 维修采购审批详情
  else if(t=='credit'||t=='payment'){
    // V11.173: 挂账/付款详情弹窗(原为alert提示, 体验差)
    showFinDetail(t,oid);
  }
  // V11.329 应急紧急采购: 审批中心/待办 点「查看详情」原来无分支→弹窗空白(详情页打不开), 现直达应急单详情
  else if(String(t||'').indexOf('emergency')===0)emgDetail(oid);
}
async function showFinDetail(t,oid){
  // V11.173: 挂账/付款 审批详情 — 从列表接口取单据数据展示
  if(__guardOpen('fin:'+t+':'+oid))return;
  try{
    const url=t=='credit'?'/credits':'/payments';
    const list=await api(url,{noCache:true});
    const r=(list||[]).find(x=>x.id===oid);
    if(!r){alert('单据不存在');return}
    const f=t=='credit'?[
      ['挂账单号',r.credit_no],['供应商',r.supplier],['类别',r.category],
      ['金额','¥'+(r.amount||0).toFixed(2)],['发票号',r.invoice_no],['内容',r.item_name],
      ['状态',r.status],['创建时间',(r.created_at||'').slice(0,19)]
    ]:[
      ['付款单号',r.payment_no],['类型',r.payment_type],['事由',r.reason||r.purpose||''],
      ['金额','¥'+(r.amount||0).toFixed(2)],['收款人',r.payee],['收款账户',r.account],
      ['状态',r.status],['创建时间',(r.created_at||'').slice(0,19)]
    ];
    showDetail((t=='credit'?'挂账单 ':'付款单 ')+(r.credit_no||r.payment_no||('#'+oid)),
      '<div class="c2">'+f.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v||'')}</dd></div>`).join('')+'</div><div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>',
      '<button class="btn btn-o" onclick="closeMod()">关闭</button>');
    loadApprovalFlow(t,oid,'approvalFlowBox');
    loadRejectLogs(t,oid,'rejectLogsBox');
  }catch(e){alert('加载失败:'+(e.message||e))}
}
async function showRequisitionDetail(rid){
  // V11.172: 出库单详情(审批页"详情"按钮用) — 读取单据+明细, 弹窗展示
  if(__guardOpen('rqdt:'+rid))return;
  try{
    const d=await api(`/requisitions/${rid}`,{noCache:true});
    const r=d.requisition||d;
    if(!r){alert('出库单不存在');return}
    let itemsHtml='';
    if(d.items&&d.items.length){
      itemsHtml='<table class="tb" style="font-size:9px;margin-top:4px"><thead><tr><th>物资</th><th>规格</th><th>数量</th><th>单位</th></tr></thead><tbody>'+
        d.items.map(it=>`<tr><td>${esc(it.item_name)}</td><td>${esc(it.spec||'')}</td><td>${it.quantity}</td><td>${esc(it.unit||'')}</td></tr>`).join('')+'</tbody></table>';
    }
    showDetail(`出库单 ${r.req_no||('#'+rid)}`,`
      <div class="c2"><div><dt>单号</dt><dd><b>${esc(r.req_no||'')}</b></dd><dt>状态</dt><dd>${tag(r.status)}${(r.reject_count||0)>0?` <span style="font-size:9px;color:#c0392b;background:#fdeaea;border-radius:3px;padding:1px 5px">已驳回${r.reject_count}次</span>`:''}</dd><dt>领取人</dt><dd>${esc(r.receiver||r.requester||'')}</dd></div>
      <div><dt>部门</dt><dd>${esc(r.receive_dept||r.dept||'')}</dd><dt>物资</dt><dd>${esc(r.item_name||'')}</dd><dt>创建时间</dt><dd>${esc((r.created_at||'').slice(0,19))}</dd></div></div>
      ${itemsHtml}<div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>`, `<button class="btn btn-o" onclick="closeMod()">关闭</button>
      <button class="lnk" style="color:#7c5cff" onclick="showDocOps('requisition',${rid},'出库单 ${esc(r.req_no||'')}')">🕘 操作记录</button>
      ${((r.status=='已驳回'||(r.status=='草稿'&&(r.reject_count||0)>0))&&(ME.role=='系统管理员'||ME.name==r.requester))?`<button class="btn btn-p btn-sm" style="background:#16a34a;border-color:#16a34a" onclick="resubmitDoc('requisition',${rid},'出库单','${esc(r.req_no||'')}')">🔄 再次提交审批</button>`:''}`);
    loadApprovalFlow('requisition',rid,'approvalFlowBox');
    loadRejectLogs('requisition',rid,'rejectLogsBox');
  }catch(e){alert('加载失败:'+(e.message||e))}
}
// V11.175: 通用驳回历史展示 — 各模块详情弹窗调用; 历史多次驳回全部显示
async function loadRejectLogs(bt,bid,boxId){
  try{
    const logs=await api(`/approvals/${bt}/${bid}/reject-logs`,{noCache:true});
    const box=id(boxId);if(!box)return;
    if(!logs||!logs.length){box.innerHTML='';return}
    box.innerHTML='<div style="margin-top:8px;border-top:1px dashed #e5d0d0;padding-top:6px">'+
      '<div style="font-size:10px;font-weight:700;color:#c0392b;margin-bottom:4px">❌ 驳回记录（'+logs.length+'次）</div>'+
      logs.map((l,li)=>`<div style="font-size:9px;background:#fff5f5;border:1px solid #f5d0d0;border-radius:4px;padding:5px 8px;margin-bottom:4px">
        <b style="color:#c0392b">${esc(l.approver||'钉钉')}</b> <span style="color:#999">${esc((l.processed_at||'').slice(0,19))}</span>
        ${l.source=='dingtalk'?'<span style="color:#1f6feb;font-size:8px;border:1px solid #1f6feb;border-radius:3px;padding:0 3px">钉钉</span>':''}
        ${l.attachments&&l.attachments.length?`<span style="color:#7b241c;font-size:8px">📎${l.attachments.length}个附件</span>`:''}
        <button class="lnk" style="color:#1f6feb;font-size:9px;float:right" onclick="showRejectDetail(${li})">📋 查看详情</button>
        <div style="color:#a93226;margin-top:2px">理由：${esc(l.comment||'-')}</div></div>`).join('')+'</div>';
    // V11.181: 附件数据缓存供查看详情弹窗用
    window.__rejectLogs=logs;
  }catch(e){}
}
// V11.181: 驳回查看详情 — 完整信息(人/时间/理由/来源/环节) + 附件(可预览/下载) + 直达钉钉OA审批单
function showRejectDetail(li){
  const logs=(window.__rejectLogs||[]);
  const l=logs[li]; if(!l)return;
  window.__rejDetailIdx=li;  // 下载附件时定位实例号
  let attHtml='<div style="color:#999;font-size:9px">（无附件）</div>';
  if(l.attachments&&l.attachments.length){
    attHtml=l.attachments.map(a=>{
      const fn=esc(a.fileName||'附件');
      const isImg=/\.(png|jpe?g|gif|webp|bmp)$/i.test(a.fileName||'');
      const dlBtn=`<button class="btn btn-sm" style="margin-top:2px" onclick="dlRejAtt('${esc(String(a.fileId||''))}','${esc(String(a.spaceId||''))}','${fn}')">⬇️ 下载</button>`;
      return `<div style="font-size:9px;border:1px solid #e8e0e0;border-radius:4px;padding:4px 6px;margin:3px 0;background:#fff">
        ${isImg?'<div style="color:#666">🖼️ '+fn+'</div>':('<div style="color:#666">📄 '+fn+(a.fileSize?'（'+(a.fileSize/1024).toFixed(1)+'KB）':'')+'</div>')}
        ${dlBtn}</div>`;
    }).join('');
  }
  const oaBtn = l.instance_code?`<button class="btn btn-o btn-sm" onclick="window.open('https://n.dingtalk.com/dingtalk/web/process/${esc(l.instance_code)}','_blank')">🔗 钉钉OA查看原件</button>`:'';
  showDetail(`📋 驳回详情 #${li+1}`,`<div class="c2">
      <div><dt>驳回人</dt><dd><b>${esc(l.approver||'钉钉')}</b></dd><dt>驳回时间</dt><dd>${esc(l.processed_at||'-')}</dd><dt>来源</dt><dd>${l.source=='dingtalk'?'钉钉审批':'系统审批'}</dd></div>
      <div><dt>单据</dt><dd>${esc(l.biz_type||'')}#${esc(l.biz_id||'')}</dd><dt>审批单</dt><dd>${l.instance_code?esc(l.instance_code.slice(0,10)+'…'):'—'}</dd></div></div>
    <div style="margin-top:8px"><div style="font-size:10px;font-weight:700;color:#c0392b">驳回理由</div>
      <div style="font-size:11px;background:#fff5f5;border:1px solid #f5d0d0;border-radius:6px;padding:8px;margin-top:3px;white-space:pre-wrap">${esc(l.comment||'（未填写理由）')}</div></div>
    <div style="margin-top:8px"><div style="font-size:10px;font-weight:700;color:#7b241c">📎 附件（${(l.attachments||[]).length}）</div>${attHtml}</div>
    <div style="margin-top:6px;font-size:9px;color:#999">💡 附件文件保存在钉钉OA审批中，点「下载」同步到系统；如未开通下载权限，可点「钉钉OA查看原件」直接打开审批单查看附件。</div>`,
    `<button class="btn btn-o" onclick="closeMod()">关闭</button>${oaBtn}`);
}
async function dlRejAtt(fileId,spaceId,fname){
  // 从当前查看的驳回记录找instance_code
  const l=(window.__rejectLogs||[])[window.__rejDetailIdx||0];
  if(!l||!l.instance_code){alert('缺少审批实例信息');return}
  const r=await api('/dingtalk/attachment-download',{method:'POST',body:JSON.stringify({
    instance_id:l.instance_code,file_id:fileId,space_id:spaceId,file_name:fname})});
  if(r.success){alert('✅ 已下载: '+r.name);window.open(r.url,'_blank')}
  else if(r.oa_url){alert(r.error+'\\n\\n已为您打开钉钉OA审批单，可在其中查看附件');window.open(r.oa_url,'_blank')}
  else alert(r.error||'下载失败');
}
// V11.177/V11.184: 通用"审批流转日志"板块 — 渲染审批节点(通过/驳回/待审) + 每条操作的意见与附件(图片预览/下载)
// 数据源: approval_instances(节点状态) + approval_action_logs(操作记录含钉钉同步的附件)
async function loadApprovalFlow(bt,bid,boxId){
  try{
    const list=await api(`/approvals/${bt}/${bid}/list`,{noCache:true});
    const box=id(boxId);if(!box)return;
    if(!list||!list.length){box.innerHTML='';return}
    // V11.219: 审批进度 = 节点流程链(完整展示 库管员→分管领导…, 每节点: 角色/审批人/状态/时间/意见)
    // 已完成节点读意见留痕, 当前待审节点高亮, 未到节点置灰待审
    let h='<div style="margin-top:8px;border-top:1px solid var(--b);padding-top:6px">'+
      '<div style="font-size:10px;font-weight:700;color:#1f6feb;margin-bottom:4px">📋 审批进度</div>'+
      '<div style="display:flex;flex-direction:column;gap:0">';
    let firstPending=true;
    list.forEach(a=>{
      const isDone=a.status=='approved';
      const isRej=a.status=='rejected';
      const isWait=a.status=='pending';
      const isCurrent=isWait&&firstPending;  // 第一个待审=当前节点
      if(isWait)firstPending=false;
      const dot=isDone?'✅':isRej?'❌':isCurrent?'⏳':'⭕';
      const stTxt=isDone?'已通过':isRej?'已驳回':isCurrent?'⏳ 待当前审批':'待审批';
      // 节点行: 角色 → 审批人/时间/状态
      const who=a.approver&&a.approver!='钉钉'?esc(a.approver):'';
      h+=`<div style="display:flex;gap:8px;align-items:flex-start;padding:5px 6px;border-radius:5px;margin-bottom:2px;${isCurrent?'background:#fffbe6;border:1px solid #ffe08a;':isDone?'background:#f6fbf6;':'background:#fafafa;'}">
        <span style="font-size:13px;line-height:1.6">${dot}</span>
        <div style="flex:1;font-size:10px">
          <div><b>${esc(a.role||'审批')}</b> <span style="color:#666">(${stTxt})</span>${who?` <span style="color:var(--s)">${who}</span>`:''}</div>
          <div style="color:#999;font-size:9px;margin-top:1px">${isDone||isRej?('审批时间：'+(esc((a.processed_at||'').slice(0,19))||'-')):''}</div>
          ${a.comment?`<div style="color:${isRej?'#c0392b':'#555'};background:${isRej?'#fff5f5':'#f4f9f4'};border-radius:3px;padding:3px 7px;margin-top:2px;white-space:pre-wrap">${isRej?'驳回理由：':''}${esc(a.comment)}</div>`:''}
          ${a.signature?`<img src="${a.signature}" alt="签名" loading="lazy" style="height:26px;vertical-align:middle;border:1px solid #e3e9f2;border-radius:3px;background:#fff;margin-top:2px">`:''}
        </div>
      </div>`;
    });
    h+='</div></div>';
    box.innerHTML=h;
  }catch(e){}
}
// V11.224 模块一: 单据操作记录/修改留痕审计 — 展示 操作人/时间/动作/状态流转/差异明细 + 历史版本快照
// V11.264: 采购溯源链弹窗 — 任意单据显示完整业务链, 各环节可跳转(记住申请号即顺藤摸瓜)
async function showChain(bt,bid){
  showDetail('🔗 采购链路（记住申请号即可顺藤摸瓜）','<div class="loading">加载中...</div>');
  let d;
  try{d=await api(`/chain?biz_type=${encodeURIComponent(bt)}&biz_id=${bid}`)}
  catch(e){id('dmBody').innerHTML='<div style="padding:20px;color:#c0392b;font-size:11px">⚠️ 链路查询失败 <button class="btn btn-p btn-sm" onclick="showChain(\''+bt+'\','+bid+')">重试</button></div>';return}
  const ns=d.nodes||[];
  if(!ns.length){id('dmBody').innerHTML='<div style="padding:20px;color:#888;font-size:11px">该单据未关联采购申请链路（独立单）。</div>';return}
  const ICON={purchase_request:'📝',inquiry:'🔍',purchase_order:'📦',contract:'📄',receiving:'📥',payment:'💳'};
  const OPEN={purchase_request:'showPRequest',inquiry:'showInquiry',purchase_order:'showOrder',contract:'showContract',receiving:'showRcvDetail',
    emergency_temp:'emgDetail',emergency_formal:'emgDetail',emergency_finance:'emgDetail',emergency_extend:'emgDetail',emergency_convert:'emgDetail'};
  let rows=ns.map(n=>{
    const cur=(n.type==bt&&n.id==bid);
    const btn=OPEN[n.type]?`<button class="lnk" onclick="${OPEN[n.type]}(${n.id})">查看 ↗</button>`:'';
    return `<tr style="${cur?'background:#e8f0fe;':''}">
      <td style="white-space:nowrap">${ICON[n.type]||'•'} ${esc(n.title)}${cur?' <span class="tag" style="background:#3370ff;color:#fff">当前</span>':''}</td>
      <td><b>${esc(n.no)}</b></td>
      <td style="white-space:nowrap">${n.amount?('¥'+(+n.amount).toFixed(0)):'—'}</td>
      <td>${tag(n.status)}</td>
      <td style="font-size:8px;color:#888;max-width:180px">${esc(n.extra||'')}</td>
      <td style="white-space:nowrap">${btn}</td></tr>`;
  }).join('');
  id('dmBody').innerHTML=`<div style="font-size:10px;color:#666;margin-bottom:6px">一笔采购从申请到付款的完整单据链：每张单保留自己的编号（对账用），<b>申请单号是主线</b>，从任何一环都能看到前后环并跳转。</div>
    <div style="overflow-x:auto"><table class="tb" style="font-size:10px;min-width:600px"><thead><tr><th>环节</th><th>单号</th><th>金额</th><th>状态</th><th>说明</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
async function showDocOps(bt,bid,label){
  showDetail(`🕘 ${label} 操作记录`,'<div class="loading">加载中...</div>',
    '<button class="btn btn-o" onclick="closeMod()">关闭</button>');
  let logs=[],snaps=[];
  try{const d=await api(`/docs/${bt}/${bid}/edit-logs`,{noCache:true});logs=d.logs||[]}catch(e){}
  try{const d2=await api(`/docs/${bt}/${bid}/snapshots`,{noCache:true});snaps=d2.snapshots||[]}catch(e){}
  const actIcon={'修改':'✏️','重提':'🔄','提交':'📤','撤回':'↩️','删除':'🗑️','作废':'🚫','审批通过':'✅','驳回':'❌'};
  let h='<div style="font-size:9px;color:#666;margin-bottom:6px">📌 该单据全部操作留痕：操作人 / 时间 / 动作 / 状态流转 / 修改差异（V11.224 全流程可追溯）</div>';
  if(!logs.length&&!snaps.length){h+='<div style="color:#999;padding:10px;text-align:center;font-size:10px">暂无操作记录</div>'}
  if(logs.length){
    h+='<div style="font-size:10px;font-weight:700;color:#1f6feb;margin:4px 0">🕘 操作日志</div>';
    h+=logs.map(x=>{
      const ic=actIcon[x.action]||'•';
      const st=x.status_before&&x.status_after&&x.status_before!=x.status_after?`<span style="color:#888">${esc(x.status_before)} → <b>${esc(x.status_after)}</b></span>`:(x.status_after?`<span style="color:#888">状态：${esc(x.status_after)}</span>`:'');
      const diff=x.changes&&x.changes!='（无字段变化）'?`<div style="color:#8a6d3b;background:#fdf9ef;border-radius:3px;padding:3px 7px;margin-top:2px;white-space:pre-wrap;font-size:9px">🔧 ${esc(x.changes)}</div>`:'';
      const node=x.node?`<div style="color:#1f6feb;font-size:9px;margin-top:1px">${esc(x.node)}</div>`:'';
      return `<div style="border:1px solid #eef1f6;border-radius:5px;padding:5px 8px;margin-bottom:4px;background:#fcfdff">
        <div style="font-size:10px"><b>${ic} ${esc(x.action||'操作')}</b> <span style="color:var(--s)">${esc(x.operator||'')}</span> <span style="color:#aaa;font-size:9px">${esc((x.created_at||'').slice(0,19))}</span> ${st?`<span style="margin-left:4px">${st}</span>`:''}</div>${node}${diff}</div>`;
    }).join('');
  }
  if(snaps.length){
    h+='<div style="font-size:10px;font-weight:700;color:#b45309;margin:8px 0 4px">📦 历史版本快照（修改前原数据，可追溯）</div>';
    h+=snaps.map(s=>{
      let brief='';
      try{
        const sd=JSON.parse(s.snap_json||'{}');
        const sub=Object.keys(sd.__subs__||{}).length?`（含${Object.entries(sd.__subs__||{}).map(([k,v])=>k+':'+(v||[]).length+'行').join('，')}）`:'';
        const k=Object.keys(sd).filter(x=>!x.startsWith('__'));brief=Object.keys(sd).filter(x=>!x.startsWith('__')&&sd[x]&&!String(sd[x]).startsWith('[')&&!String(sd[x]).startsWith('{')&&String(sd[x]).length<40).map(x=>`${x}:${esc(String(sd[x]).slice(0,40))}`).slice(0,6).join('；')+sub;
      }catch(e){}
      return `<div style="border:1px solid #f3e3c9;border-radius:5px;padding:5px 8px;margin-bottom:4px;background:#fffdf7;font-size:9px">
        <div><b>📦 版本快照 #${s.id}</b> <span style="color:var(--s)">${esc(s.operator||'')}</span> <span style="color:#aaa">${esc((s.created_at||'').slice(0,19))}</span></div>
        <div style="color:#666;margin-top:1px">${esc(s.reason||'')}</div>
        ${brief?`<div style="color:#8a6d3b;margin-top:2px">${brief}</div>`:''}
        <div style="margin-top:2px"><button class="lnk" style="color:#b45309" onclick="viewSnapJson(${s.id})">👁 查看完整快照数据</button></div></div>`;
    }).join('');
  }
  id('dmBody').innerHTML=h;
}
async function viewSnapJson(sid){
  const r=await api('/snapshots/data/'+sid,{noCache:true});
  if(!r||!r.snap){alert('快照读取失败');return}
  let txt='';
  try{txt=JSON.stringify(JSON.parse(r.snap.snap_json||'{}'),null,1)}catch(e){txt=r.snap.snap_json||''}
  showDetail('📦 版本快照 #'+sid,'<pre style="font-size:9px;max-height:60vh;overflow:auto;white-space:pre-wrap;background:#f8f9fb;padding:8px;border-radius:5px">'+esc(txt)+'</pre>','<button class="btn btn-o" onclick="closeMod()">关闭</button>');
}
// V11.184: 审批附件渲染 — 图片缩略可点大图, 文件显示名称, 点击调下载(未开通权限→友好提示+OA链接)
function renderAttHtml(atts,instCode){
  if(!atts||!atts.length)return'';
  return '<div style="margin-top:3px">'+atts.map(a=>{
    const fn=esc(a.fileName||'附件');
    const isImg=/\.(png|jpe?g|gif|webp|bmp)$/i.test(a.fileName||'');
    const fid=esc(String(a.fileId||''));
    const spid=esc(String(a.spaceId||''));
    const ic=esc(String(instCode||''));
    if(isImg){
      return `<span style="display:inline-block;margin:2px 6px 2px 0;vertical-align:middle" title="${fn}">
        <img src="/static/img/att-placeholder.png"
          style="width:52px;height:52px;object-fit:cover;border:1px solid #e3e9f2;border-radius:6px;background:#f0f2f5;cursor:pointer"
          onclick="dlAttShow(this,'${fid}','${spid}','${fn.replace(/'/g,"\\'")}','${ic}')">
        <div style="font-size:8px;color:#666;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${fn}</div></span>`;
    }
    return `<span style="display:inline-block;margin:2px 6px 2px 0;font-size:9px;color:#1f6feb;border:1px solid #cfe0f7;border-radius:4px;padding:2px 6px;background:#f5f9ff;cursor:pointer" onclick="dlAttShow(this,'${fid}','${spid}','${fn.replace(/'/g,"\\'")}','${ic}')">📄 ${fn} ⬇</span>`;
  }).join('')+'</div>';
}
// V11.184: 附件点击处理 — 调下载接口; 成功后预览/打开; 失败提示"该审批附件获取失败,请前往钉钉审批单查看"
async function dlAttShow(el,fid,spid,fn,instCode){
  const r=await api('/dingtalk/attachment-download',{method:'POST',body:JSON.stringify({
    instance_id:instCode||'',file_id:fid,space_id:spid,file_name:fn})});
  if(r&&r.success){
    const isImg=/\.(png|jpe?g|gif|webp|bmp)$/i.test(fn||'');
    if(el&&el.tagName=='IMG'){el.src=r.url;el.onclick=()=>window.open(r.url,'_blank');el.style.cursor='pointer';return}
    if(isImg){window.open(r.url,'_blank')}else{alert('✅ 已获取附件，点击确定后在新窗口打开/下载');window.open(r.url,'_blank')}
  }else{
    // 友好提示: 附件获取失败 → 引导前往钉钉审批单(不崩溃)
    if(r&&r.oa_url){
      if(confirm('该审批附件获取失败，请前往钉钉审批单查看。\n\n是否现在打开钉钉审批单？')){window.open(r.oa_url,'_blank')}
    }else{
      alert('该审批附件获取失败，请前往钉钉审批单查看');
    }
  }
}
// V11.175c: 列表独立"驳回"列 — 含人/时间/理由(最新一条), 不再挤在状态列下
function rejCell(x){
  // V11.186: 驳回退回草稿后状态='草稿'且reject_count>0 → 仍显示驳回列(理由/人/时间)
  const isRej = x.status=='已驳回' || (x.status=='草稿' && (x.reject_count||0)>0 && (x.rejected_reason||''));
  if(!x||!isRej)return '<td style="color:#ddd">—</td>';
  const r=x.rejected_reason||'';
  // V11.179: 老数据无驳回人时显示"审批人"; 无理由显示占位
  const by=x.rejected_by?`<div style="color:#999;font-size:8px;margin-top:1px">${esc(x.rejected_by)} ${esc((x.rejected_at||'').slice(5,16))}</div>`:''; 
  return `<td style="max-width:160px;color:#c0392b;font-size:9px">${r?`<div style="font-weight:600">${esc(r)}</div>`:'<div style="color:#e07b7b">（无理由）</div>'}${by}${(x.reject_count||0)>1?`<div style="color:#e07b7b;font-size:8px">已驳回${x.reject_count}次</div>`:''}</td>`;
}
function canApprove(x){
  // V7.0: 仅当前节点指定审批人/系统管理员可审批
  if(ME.role=='系统管理员')return true;
  // V11.96: 支持approver_id匹配
  if(x.approver_id && ME.id && x.approver_id == ME.id)return true;
  // V11.136: 按用户名/姓名匹配审批人
  if(x.approver){
    if(ME.username==x.approver||ME.name==x.approver)return true;
  }
  // V11.136: 待审角色与当前用户角色一致 → 允许(领导按角色审批, 避免approver写ID导致按钮灰)
  if(x.role && ME.role==x.role)return true;
  return false;
}
async function urgentRemind(bt,bid){
  // V7.0: 手动加急提醒 — 向当前待审批负责人钉钉推送
  if(!confirm('确认向当前审批人发送钉钉加急提醒？(10分钟内限一次)'))return;
  const r=await api('/dingtalk/urgent-remind',{method:'POST',body:JSON.stringify({biz_type:bt,biz_id:bid})});
  if(r.success){alert('✅ '+r.message);loadDashboard();loadApprovals()}
  else alert(r.error||'发送失败');
}
async function doApprove(bt,bid,role){
  // V11.2: 电子签名 — 弹出手写签名板, 领导在线签字后同意
  // V11.217: 库管员节点(采购申请) — 先核对实物库存+填采购意见, 再签名同意
  // V11.268 需求4: 询价定标审批 — 可为每项物资分项定标(默认最低价), 一步生成订单+审批通过
  let _invHtml='';
  if(bt=='purchase_request' && role=='库管员'){
    _invHtml='<div style="font-size:11px;margin-bottom:8px">📦 <b>库管库存核对</b>（逐项核对现有库存，可判断是否可减少采购数量）<div id="rpInvCheck" style="font-size:10px;color:#666;margin-top:4px">加载库存中...</div></div>';
  }
  if(bt=='inquiry_approval'){
    _invHtml='<div style="font-size:11px;margin-bottom:8px">⚖️ <b>分项定标（审批环节）</b>：可为每项物资分别选择供应商，界面与询价单分项定标一致（默认已选最低价）。<div style="font-size:10px;color:#666;margin-top:4px">需分项定标 → 点下方「🔀 分项定标（审批）」；如按原流程整单通过 → 直接在签名区签字后点「✅ 同意并签字」。</div></div>';
  }
  const _splitBtn=(bt=='inquiry_approval')?`<button class="btn btn-p btn-sm" onclick="showSplitSelect(${bid},'approver')">🔀 分项定标（审批）</button>`:'';
  showDetail('✍️ 审批签字',`
    <div style="font-size:11px;margin-bottom:6px">请在下方签名区<span style="color:var(--d)">手写签名</span>（鼠标或手指书写），签字后点击「同意并签字」完成审批：</div>
    ${_invHtml}
    <div style="position:relative;border:2px dashed #c9d4e8;border-radius:6px;background:#fafcff;touch-action:none">
      <canvas id="signPad" width="560" height="200" style="width:100%;height:200px;display:block;cursor:crosshair"></canvas>
      <div id="signHint" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#c3cfdf;font-size:12px;pointer-events:none">✍️ 请在此处签名</div>
    </div>
    <div style="margin-top:6px;font-size:10px;color:#999">审批人：<b style="color:var(--s)">${esc(ME.name||'')}</b> ｜ 签字即表示同意该单据审批</div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>
     <button class="btn btn-w btn-sm" onclick="clearSign()">🗑 清除重写</button>
     ${_splitBtn}
     <button class="btn btn-p" onclick="submitSign('${bt}',${bid})">✅ 同意并签字</button>`);
  initSignPad();
  if(bt=='purchase_request' && role=='库管员'){
    loadKeeperStockCheck(bid);
  }
}
// V11.217: 库管员库存核对 — 拉申请物品+现库存, 每项可填建议采购数量/意见
async function loadKeeperStockCheck(rid){
  try{
    const d=await api(`/prequests/${rid}`);
    const items=(d&&d.items)||[];
    if(!items.length){const b=id('rpInvCheck');if(b)b.innerHTML='<span style="color:#999">该申请无物资明细</span>';return}
    const rows=[];
    for(const it of items){
      let st='<span style="color:#999">无库存记录</span>';
      try{const r=await api(`/inventory/stock-check?name=${encodeURIComponent(it.item_name||'')}`);
        if(r&&r.total_qty>0){st=`<b style="color:${r.total_qty>=(it.quantity||0)?'#27ae60':'#e67e22'}">现库存 ${r.total_qty}${esc(it.unit||'')}</b>${r.total_qty>=(it.quantity||0)?' <span style="color:#27ae60">(库存充足)</span>':' <span style="color:#e67e22">(库存不足)</span>'}`}
        else st='<span style="color:#e74c3c">⚠️ 无库存</span>';
      }catch(e){}
      rows.push(`<div style="display:flex;gap:6px;align-items:center;padding:3px 0;border-bottom:1px solid #f0f2f5">
        <span style="flex:2">${esc(it.item_name)}${it.spec?` <span style="color:#999;font-size:9px">${esc(it.spec)}</span>`:''}</span>
        <span style="flex:1">申请 ${it.quantity||0}${esc(it.unit||'')}</span>
        <span style="flex:2">${st}</span>
        <input id="kpr${it.id||''}${it.item_name}" placeholder="建议采购量(可空)" style="width:86px;font-size:10px;padding:3px 4px;border:1px solid #d0d7e2;border-radius:4px">
      </div>`);
    }
    rows.push(`<div style="margin-top:5px"><label style="font-size:10px;color:#555">📝 采购意见（库管员）：</label><textarea id="kpOpinion" style="width:100%;height:44px;font-size:11px;border:1px solid #d0d7e2;border-radius:4px;padding:4px" placeholder="如：X项库存充足建议核减，Y项建议按申请量采购…"></textarea></div>`);
    const b=id('rpInvCheck');if(b)b.innerHTML=rows.join('');
  }catch(e){const b=id('rpInvCheck');if(b)b.innerHTML='<span style="color:#e74c3c">库存加载失败，可忽略直接审批</span>'}
}
let SIGN_CTX=null,SIGN_DRAWING=false;
function initSignPad(){
  const cv=id('signPad');if(!cv)return;
  const ctx=cv.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,cv.width,cv.height);
  ctx.strokeStyle='#1a3a6b';ctx.lineWidth=2.2;ctx.lineCap='round';ctx.lineJoin='round';
  SIGN_CTX=ctx;SIGN_DRAWING=false;
  const pos=e=>{const r=cv.getBoundingClientRect();const t=e.touches&&e.touches[0]||e;return{x:(t.clientX-r.left)*(cv.width/r.width),y:(t.clientY-r.top)*(cv.height/r.height)}};
  cv.onmousedown=e=>{SIGN_DRAWING=true;const p=pos(e);ctx.beginPath();ctx.moveTo(p.x,p.y);id('signHint').style.display='none'};
  cv.onmousemove=e=>{if(!SIGN_DRAWING)return;const p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke()};
  cv.onmouseup=()=>SIGN_DRAWING=false;cv.onmouseleave=()=>SIGN_DRAWING=false;
  cv.ontouchstart=e=>{e.preventDefault();SIGN_DRAWING=true;const p=pos(e);ctx.beginPath();ctx.moveTo(p.x,p.y);id('signHint').style.display='none'};
  cv.ontouchmove=e=>{e.preventDefault();if(!SIGN_DRAWING)return;const p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke()};
  cv.ontouchend=()=>SIGN_DRAWING=false;
}
function clearSign(){
  const cv=id('signPad');if(!cv||!SIGN_CTX)return;
  SIGN_CTX.fillStyle='#fff';SIGN_CTX.fillRect(0,0,cv.width,cv.height);
  id('signHint').style.display='';
}
// ── V11.27 预录签名(领导签名版) ──
let SIG2_CTX=null,SIG2_DRAWING=false;
function initSigPad2(){
  const cv=id('sigPad2');if(!cv)return;
  const ctx=cv.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,cv.width,cv.height);
  ctx.strokeStyle='#1a3a6b';ctx.lineWidth=2.2;ctx.lineCap='round';ctx.lineJoin='round';
  SIG2_CTX=ctx;SIG2_DRAWING=false;
  const pos=e=>{const r=cv.getBoundingClientRect();const t=e.touches&&e.touches[0]||e;return{x:(t.clientX-r.left)*(cv.width/r.width),y:(t.clientY-r.top)*(cv.height/r.height)}};
  cv.onmousedown=e=>{SIG2_DRAWING=true;const p=pos(e);ctx.beginPath();ctx.moveTo(p.x,p.y);id('sigHint2').style.display='none'};
  cv.onmousemove=e=>{if(!SIG2_DRAWING)return;const p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke()};
  cv.onmouseup=()=>SIG2_DRAWING=false;cv.onmouseleave=()=>SIG2_DRAWING=false;
  cv.ontouchstart=e=>{e.preventDefault();SIG2_DRAWING=true;const p=pos(e);ctx.beginPath();ctx.moveTo(p.x,p.y);id('sigHint2').style.display='none'};
  cv.ontouchmove=e=>{e.preventDefault();if(!SIG2_DRAWING)return;const p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke()};
  cv.ontouchend=()=>SIG2_DRAWING=false;
}
function clearSigPad2(){
  const cv=id('sigPad2');if(!cv||!SIG2_CTX)return;
  SIG2_CTX.fillStyle='#fff';SIG2_CTX.fillRect(0,0,cv.width,cv.height);
  id('sigHint2').style.display='';
}
function loadSigInfo(){
  api('/signature/info').then(r=>{
    const box=id('sigInfo');if(!box)return;
    if(r&&r.has){
      box.innerHTML=`当前预录签名：<b style="color:var(--s)">${esc(r.name||'')}</b> <img src="${r.url}" style="height:30px;vertical-align:middle;border:1px solid #e3e9f2;border-radius:3px;background:#fff;margin-left:6px"> —— 审批通过的单据下载时将自动盖章`;
      id('sigMsg').textContent='';
    }else{
      box.innerHTML=`<span style="color:#999">尚未保存预录签名。请在下方手写签名后点击「保存签名」。</span>`;
    }
  }).catch(()=>{});
}
async function saveLeaderSig(){
  const cv=id('sigPad2');if(!cv||!SIG2_CTX){alert('请先在签名区书写');return}
  // 检查是否写了字
  const d=SIG2_CTX.getImageData(0,0,cv.width,cv.height).data;
  let has=0;
  for(let i=3;i<d.length;i+=4){if(d[i]>10){has++;if(has>300)break}}
  if(has<300){alert('请先在签名区手写签名');return}
  const dataUrl=cv.toDataURL('image/png');
  const r=await api('/signature/save',{method:'POST',body:JSON.stringify({dataUrl,name:ME?.name||''})});
  if(r.success){alert('✅ 预录签名已保存，审批通过的单据下载时将自动盖章');loadSigInfo()}
  else alert(r.error||'保存失败');
}
async function delLeaderSig(){
  if(!confirm('确认删除预录签名？删除后单据不再自动盖章'))return;
  const r=await api('/signature/delete',{method:'POST',body:'{}'});
  if(r.success){alert('已删除预录签名');loadSigInfo();clearSigPad2()}
  else alert(r.error||'删除失败');
}
async function submitSign(bt,bid){
  const cv=id('signPad');if(!cv||!SIGN_CTX)return;
  // 检查是否真的写了字(看非白像素)
  const d=SIGN_CTX.getImageData(0,0,cv.width,cv.height).data;
  let ink=0;for(let i=3;i<d.length;i+=4){if(d[i]>0)ink++}
  if(ink<50){alert('请先在签名区手写签名');return}
  const sig=cv.toDataURL('image/png');
  // V11.217: 库管员节点 — 收集库存核对意见/建议采购量并入审批意见(留痕给后续环节/提交人看)
  let _cmt='同意';
  const _op=id('kpOpinion');
  if(_op){
    const _sug=[];document.querySelectorAll('[id^=kpr]').forEach(inp=>{if(inp.value&&inp.value.trim())_sug.push((inp.id.slice(3)||'')+'→建议购'+inp.value.trim())});
    const _txt=_op.value.trim();
    if(_sug.length||_txt){_cmt='同意。'+( _txt?('库管意见：'+_txt+'。'):'')+(_sug.length?('建议采购量：'+_sug.join('；')+'。'):'')}
  }
  const r=await api(`/approvals/${bt}/${bid}/approve`,{method:'POST',body:JSON.stringify({action:'approved',comment:_cmt,signature:sig})});
  if(r.success){alert('✅ 已签字并同意');closeMod();loadApprovals();loadDashboard()}
  else alert(r.error||'审批失败');
}
// V11.185: 驳回弹窗 — 支持条目级驳回(勾选问题物资) + 整单驳回; 理由必填; 上传附件可选(存日志)
async function doReject(bt,bid){
  // 尝试拉单据明细供勾选(申请单/订单/入库/出库; 询价/合同无独立明细则整单)
  let items=[];
  try{
    if(bt=='purchase_request'){const d=await api(`/prequests/${bid}`);items=(d.items||[]).map((x,i)=>({id:x.id||('i'+i),name:(x.item_name||'')+(x.spec?' '+x.spec:''),qty:x.quantity,unit:x.unit||''}))}
    else if(bt=='purchase_order'){const d=await api(`/orders/${bid}`);items=(d.items||d.order_items||[]).map((x,i)=>({id:x.id||('i'+i),name:(x.item_name||'')+(x.spec?' '+x.spec:''),qty:x.quantity,unit:x.unit||''}))}
    else if(bt=='receiving'){const d=await api(`/receivings/${bid}`);items=(d.items||[]).map((x,i)=>({id:x.id||('i'+i),name:(x.item_name||'')+(x.spec?' '+x.spec:''),qty:x.quantity,unit:x.unit||''}))}
    else if(bt=='requisition'){const d=await api(`/requisitions/${bid}`);items=(d.items||[]).map((x,i)=>({id:x.id||('i'+i),name:(x.item_name||'')+(x.spec?' '+x.spec:''),qty:x.quantity,unit:x.unit||''}))}
  }catch(e){}
  const itemHtml=items.length?`<div style="margin:8px 0 4px;font-size:11px;font-weight:700">请勾选有问题的物资条目（不勾选=整单驳回）:</div>
    <div style="max-height:180px;overflow:auto;border:1px solid #e3e9f2;border-radius:6px;padding:6px;background:#fafbfc">
    ${items.map((it,i)=>`<label style="display:flex;align-items:center;gap:6px;padding:4px 2px;font-size:11px;cursor:pointer;border-bottom:1px dashed #eef1f5">
      <input type="checkbox" class="rejItemCk" value="${esc(String(it.id))}"> <span style="flex:1">${esc(it.name)}</span><span style="color:#999;font-size:10px">x${it.qty||''}${esc(it.unit||'')}</span></label>`).join('')}
    </div>`:'';
  showDetail('✕ 驳回审批',`
    <div style="font-size:11px;color:#666;margin-bottom:6px">单据被驳回后，提交人可在<b style="color:var(--d)">原单据上修改</b>并「再次提交审批」</div>
    ${itemHtml}
    <div style="margin-top:8px;font-size:11px;font-weight:700">驳回理由 <span style="color:var(--d)">*</span></div>
    <textarea id="rejReason" rows="3" style="width:100%;border:1px solid #d9e2ef;border-radius:6px;padding:6px;font-size:12px;box-sizing:border-box" placeholder="请填写驳回原因，将通知提交人并记录留痕"></textarea>
    <div style="margin-top:4px;font-size:10px;color:#999">驳回后将记录：驳回人/时间/理由/问题条目，提交人修改后可再次提交，多次驳回累计留痕</div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button>
     <button class="btn btn-d" onclick="submitReject('${bt}',${bid})">✕ 确认驳回</button>`);
}
async function submitReject(bt,bid){
  const c=id('rejReason').value.trim();
  if(!c){alert('请填写驳回理由');return}
  const cks=[...document.querySelectorAll('.rejItemCk:checked')].map(x=>x.value);
  const body={action:'rejected',comment:c};
  if(cks.length)body.rejected_items=cks;  // 勾选了条目 → 条目级驳回
  await api(`/approvals/${bt}/${bid}/approve`,{method:'POST',body:JSON.stringify(body)});
  alert('✅ 已驳回，提交人将收到通知并可在原单据修改后重新提交');
  closeMod(); loadApprovals();
}

// V11.185: 通用"再次提交审批" — 驳回单据在原单上重提(不新建); 修改后标记自动消失
async function resubmitDoc(bt,bid,label,no){
  const r=await api(`/approvals/${bt}/${bid}/resubmit`,{method:'POST',body:JSON.stringify({})});
  if(r.success){
    alert(`✅ ${label} ${no} 已重新提交审批（第${r.resubmit_count}次）\n\n驳回标记已清除，审批人将收到新的审批通知`);
    closeMod();
    // 刷新当前模块列表
    if(bt=='purchase_request')loadPRequests&&loadPRequests();
    else if(bt=='purchase_order')loadOrders&&loadOrders();
    else if(bt=='contract')loadContracts&&loadContracts();
    else if(bt=='receiving')loadReceivings&&loadReceivings();
    else if(bt=='requisition')loadRequisitions&&loadRequisitions();
    else if(bt=='inquiry_approval')loadInquiries&&loadInquiries();
    if(typeof loadApprovals==='function')loadApprovals();
    if(typeof loadDashboard==='function')loadDashboard();
  } else {
    alert(r.error||'重新提交失败');
  }
}
// V11.185: 带修改内容的重提(采购申请编辑后) — 由编辑保存按钮调用, items=新明细
async function resubmitDocWithItems(bt,bid,items){
  const r=await api(`/approvals/${bt}/${bid}/resubmit`,{method:'POST',body:JSON.stringify({items})});
  if(r.success){alert(`✅ 已修改并重新提交审批（第${r.resubmit_count}次），驳回标记已清除`);closeMod();loadPRequests&&loadPRequests();loadApprovals&&loadApprovals()}
  else alert(r.error||'重新提交失败');
}

// Contracts, Deliveries, Receivings, Credits, Payments, Inventory, Suppliers
// V11.68: 月结汇总 — 按厂家分组当月待月结订单, 一键生成月度合同
async function loadMonthlySummary(){
  const d=await api('/contracts/monthly-summary');
  if(!d.length){id('contractsTable').innerHTML='<div style="padding:10px;color:#999;font-size:11px">本月暂无待月结订单(月结订单生效后自动出现在这里)</div>';return}
  id('contractsTable').innerHTML=`<div style="font-size:10px;color:#666;margin-bottom:6px">📅 本月待月结订单 — 按厂家分组, 月底点"生成月度合同"汇总</div>`+
    d.map(g=>`<div style="display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--b);border-radius:5px;margin-bottom:4px;background:#fff">
      <span style="font-size:11px;font-weight:700">🏢 ${esc(g.supplier)}</span>
      <span style="font-size:10px;color:#666">${g.cnt}单${Number(g.emg_cnt||0)>0?` <span style="color:#e65100">(含⚡应急 ${g.emg_cnt} 单)</span>`:''}</span>
      <span style="font-size:11px;color:var(--p);font-weight:700">¥${(g.amt||0).toFixed(0)}</span>
      <span style="flex:1;font-size:9px;color:#aaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc((g.detail||'').slice(0,80))}</span>
      <button class="btn btn-p btn-sm" onclick="genMonthlyContract('${esc(g.supplier)}')">📄 生成月度合同</button>
    </div>`).join('');
}
async function genMonthlyContract(supplier){
  if(!confirm(`确认将「${supplier}」本月的所有待月结订单汇总生成一份月度合同？\n生成后这些订单标记为已月结。`))return;
  const r=await api('/contracts/monthly-generate',{method:'POST',body:JSON.stringify({supplier})});
  if(r.success){alert(`✅ 月度合同 ${r.contract_no} 已生成(汇总${r.count}单, ¥${(r.amount||0).toFixed(0)}), 已进入合同审批`);loadContracts()}
  else alert(r.error||'生成失败');
}
async function loadContracts(){
  const c=await api('/contracts');
  // V11.294: 合同管理按 物资/维修 分类查看(与采购申请、三方询价、采购订单口径一致)
  const _fT=id('ctTypeFilter')?.value||'', _fS=id('ctStatusFilter')?.value||'';
  let list=c;
  if(_fT) list=list.filter(x=>((x.req_type||'物资采购')===_fT));
  if(_fS) list=list.filter(x=>(x.status||'')===_fS);
  id('contractsTable').innerHTML=groupRnder(list, r=>r.created_at,['编号','类型','名称','供应商','模板','溯源号','金额','状态','驳回','操作'],r=>{
  const _tp=((r.req_type||'物资采购')==='设备维修')?'<span style="color:#8a6d3b;background:#f8f0e3;padding:1px 6px;border-radius:3px;font-size:9px">🛠 维修</span>':'<span style="color:#666;background:#f0f0f0;padding:1px 6px;border-radius:3px;font-size:9px">📦 物资</span>';
  return `<td><b>${r.is_emg?'⚡':''}${esc(r.contract_no)}</b></td><td>${_tp}</td><td>${esc(r.contract_name)}</td><td>${esc(r.supplier)}</td><td>${r.template_name?`<span class="tag" style="background:#eef2ff;color:#4338ca">${esc(r.template_name.replace('买卖合同-','').replace('设备维修服务合同-','维修-'))}</span>`:'<span style="color:#ccc">-</span>'}</td><td style="font-size:8px;color:#0d9488">${r.trace_no?`<a style="cursor:pointer" onclick="openTrace('${esc(r.trace_no)}')">${esc(r.trace_no)}</a>`:'<span style="color:#ccc">-</span>'}</td><td>¥${(r.amount||0).toFixed(0)}</td><td>${tag(r.status)}</td>${rejCell(r)}
  <td style="white-space:nowrap"><button class="lnk" onclick="showContract(${r.id})">查看</button>${r.file_path?` <button class="lnk" style="color:var(--s)" onclick="window.open('/uploads/${esc(r.file_path)}','_blank')">📄下载</button>`:''} <button class="lnk" style="color:#b08900" onclick="editDoc('contract',${r.id},'合同')">✏️修改</button> ${(r.status=='待审批'||r.status=='已通过'||r.status=='审批通过')?`<button class="lnk" style="color:var(--o)" onclick="withdrawDoc('contract',${r.id},'合同')">↩️撤回</button>`:''}${(r.status=='待审批'||r.status=='已驳回')?`<button class="lnk" style="color:var(--d)" onclick="delDoc('contract',${r.id},'合同')">🗑️删除</button>`:''}</td>`})}
async function showContract(id){
  // V11.150: 防连点 + 最新打开者优先
  if(__guardOpen('ct:'+id))return;
  const my=++__dmSeq;
  const c=(await api('/contracts')).find(x=>x.id===id);
  if(!c){if(my!==__dmSeq)return;alert('未找到该合同(可能已被删除), 请刷新后重试');return}
  let h=`<div class="c2"><div><dt>合同号</dt><dd><b>${esc(c.contract_no)}</b></dd><dt>名称</dt><dd>${esc(c.contract_name)}</dd><dt>供应商</dt><dd>${esc(c.supplier)}</dd><dt>金额</dt><dd>¥${(c.amount||0).toFixed(2)}（大写：${c.amount_upper||''}）${(c.freight||0)>0?`<br><span style="font-size:9px;color:#8a6d3b;background:#fdf6ec;border:1px solid #f0d9b5;border-radius:3px;padding:1px 5px">含运费 ¥${(c.freight||0).toFixed(2)}（货款 ¥${((c.amount||0)-(c.freight||0)).toFixed(2)} + 运费）</span>`:''}</dd></div>
    <div><dt>状态</dt><dd>${tag(c.status)}${(c.reject_count||0)>0?` <span style="font-size:9px;color:#c0392b;background:#fdeaea;border-radius:3px;padding:1px 5px">已驳回${c.reject_count}次</span>`:''}${c.template_name?`<span class="tag" style="background:#eef2ff;color:#4338ca;margin-left:4px">📄 ${esc(c.template_name.replace('买卖合同-',''))}</span>`:''}${c.trace_no?`<span class="tag" style="background:#ccfbf1;color:#0f766e;margin-left:4px;cursor:pointer" onclick="openTrace('${esc(c.trace_no)}')" title="点击查看全链路溯源">🔗 ${esc(c.trace_no)}</span>`:''}</dd><dt>签订日期</dt><dd>${esc(c.sign_date||'-')}</dd><dt>关联订单</dt><dd>#${c.order_id||'-'}</dd></div></div>`;
  if(c.file_path)h+=`<div style="margin-top:8px"><button class="btn btn-p btn-sm" onclick="window.open('/uploads/${esc(c.file_path)}','_blank')">📄 打开/下载合同文件</button> <button class="btn btn-w btn-sm" onclick="editContract(${id})">✏️ 编辑合同文本</button></div>`;
  h+=`<div style="margin-top:6px"><button class="btn btn-o btn-sm" style="color:#b08900;border-color:#b08900" onclick="editDoc('contract',${id},'合同')">✏️ 修改合同信息</button>
    <button class="lnk" style="color:#7c5cff" onclick="showDocOps('contract',${id},'合同 ${esc(c.contract_no)}')">🕘 操作记录</button>
    ${((c.status=='已驳回'||(c.status=='草稿'&&(c.reject_count||0)>0))&&ME.role=='系统管理员')?`<button class="btn btn-p btn-sm" style="background:#16a34a;border-color:#16a34a" onclick="resubmitDoc('contract',${id},'合同','${esc(c.contract_no)}')">🔄 再次提交审批</button>`:''}</div>`;
  if(my!==__dmSeq)return;  // V11.150: 已被更新的详情打开覆盖则丢弃
  // V11.228 Bug2③: 收款账户信息仅系统面板留存展示(快照), 禁止输出到合同文件
  const bk=c.bank||{};
  if(bk.account)h+=`<div style="margin-top:6px;background:#f8fafc;border:1px solid #dfe9f5;border-radius:6px;padding:5px 8px;font-size:9px;color:#666">🏦 收款账户（系统留存，不打印在合同文件）: 户名 <b style="color:#16325c">${esc(bk.name||'-')}</b> ｜ 账号 <b style="color:#16325c">${esc(bk.account)}</b> ｜ 开户行 ${esc(bk.bank||'-')}</div>`;
  // V11.203 模块一: 发票台账区块(条款/开票计划/催收状态/登记发票列表)
  h+=`<div id="invBox${c.id}" style="margin-top:10px;border-top:1px dashed #e8e8e8;padding-top:8px"><div style="font-size:10px;color:#999">🧾 发票台账加载中...</div></div>`;
  // V11.228: 合同附件(发票/扫描件等资料) — 系统内留存预览下载, 不嵌入合同正文
  h+=`<div id="ctAttBox${c.id}" style="margin-top:10px;border-top:1px dashed #e8e8e8;padding-top:8px"><div style="font-size:10px;color:#999">📎 合同附件加载中...</div></div>`;
  showDetail(`合同 ${c.contract_no}`,h+'<div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>',
    `<button class="btn btn-o" onclick="closeMod()">关闭</button><button class="btn btn-o btn-sm" style="color:#7c5cff" onclick="showChain('contract',${c.id})">🔗 采购链路</button><button class="lnk" style="color:#7c5cff" onclick="showDocOps('contract',${c.id},'合同 ${esc(c.contract_no)}')">🕘 操作记录</button>`);
  loadApprovalFlow('contract',id,'approvalFlowBox');
  loadRejectLogs('contract',id,'rejectLogsBox');
  loadInvBox(id);
  loadCtAtt(id);
}
// ── V11.228: 合同附件区(发票/扫描件上传, 预览下载, 删除) — 附件仅系统留存, 不进合同docx ──
async function loadCtAtt(cid){
  const box=id('ctAttBox'+cid); if(!box)return;
  let list=[];
  try{const all=await api('/contracts',{noCache:true}); const c=(all||[]).find(x=>x.id===cid); list=(c&&c.attachments)||[]}catch(e){}
  const canUp=['采购员','系统管理员','分管领导','总经理'].includes(((typeof ME!=='undefined'&&ME.role)||'')||'');
  const rows=list.map(a=>`<tr><td>${esc(a.file_name)}</td><td><span class="tag" style="background:#f0f7ff;color:#1f6feb">${esc(a.file_kind||'其他')}</span></td><td>${esc(a.uploaded_by||'-')}</td><td style="font-size:9px;color:#888">${esc((a.created_at||'').slice(0,16))}</td>
    <td style="white-space:nowrap"><button class="lnk" onclick="window.open('/uploads/${a.file_path}','_blank')">👁 预览</button>
    <a class="lnk" style="color:var(--s)" href="/uploads/${a.file_path}" download>⬇ 下载</a>
    ${canUp?`<button class="lnk" style="color:#c0392b" onclick="ctAttDel(${cid},${a.id})">删除</button>`:''}</td></tr>`).join('');
  let h=`<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b style="font-size:11px">📎 合同附件</b><span style="font-size:9px;color:#999">发票/扫描件等资料 · 仅系统内留存预览下载，不嵌入合同正文</span></div>`;
  if(canUp)h+=`<div style="margin:6px 0;display:flex;gap:4px;align-items:center;flex-wrap:wrap">
    <select id="ctKind${cid}" style="font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px"><option>发票</option><option>扫描件</option><option>其他</option></select>
    <label class="btn btn-w btn-sm" style="cursor:pointer;display:inline-block;margin:0">📤 上传附件<input type="file" id="ctFileInp${cid}" style="display:none" onchange="ctAttUp(${cid})"></label></div>`;
  h+=list.length?`<table style="width:100%;font-size:10px"><tr style="background:#f7f9fc"><th style="text-align:left">文件名</th><th>类型</th><th>上传人</th><th>时间</th><th></th></tr>${rows}</table>`:'<div style="font-size:10px;color:#999;margin-top:4px">暂无附件（可上传合同扫描件、发票等资料）</div>';
  box.innerHTML=h;
}
async function ctAttUp(cid){
  const inp=id('ctFileInp'+cid);
  if(!inp||!inp.files.length)return;
  const fd=new FormData();fd.append('file',inp.files[0]);
  const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  const fp=r.file_path||r.path;
  if(fp){
    const kind=id('ctKind'+cid).value;
    const rr=await api(`/contracts/${cid}/attachment`,{method:'POST',body:JSON.stringify({file_path:fp,file_name:inp.files[0].name,file_kind:kind})});
    if(rr.success){loadCtAtt(cid);loadContracts&&loadContracts();}else alert(rr.error||'登记失败');
  } else alert(r.error||'上传失败');
  inp.value='';
}
async function ctAttDel(cid,aid){
  if(!confirm('确认删除该合同附件？'))return;
  const r=await api(`/contracts/${cid}/attachment/${aid}`,{method:'DELETE'});
  if(r.success)loadCtAtt(cid);else alert(r.error||'删除失败');
}
// ── V11.203 模块一: 合同发票台账/节点提醒/催收登记(采购专员线下取票, 系统内登记留痕; 钉钉自动提醒见后端) ──
function canInvOps(){return ['采购员','系统管理员','分管领导','总经理'].includes(((typeof ME!=='undefined'&&ME.role)||'')||'')}
function invStTag(s){
  if(s=='已收到发票')return '<span style="font-size:9px;color:#fff;background:#16a34a;border-radius:3px;padding:1px 6px">✅ 已收到发票</span>';
  if(s=='已催收待回')return '<span style="font-size:9px;color:#fff;background:#e67e22;border-radius:3px;padding:1px 6px">📬 已催收待回</span>';
  return '<span style="font-size:9px;color:#888;background:#eee;border-radius:3px;padding:1px 6px">未催收</span>';
}
async function loadInvBox(cid){
  const box=id('invBox'+cid); if(!box)return;
  let c=null; try{c=await api(`/contracts/${cid}/invoices`)}catch(e){}
  if(!c){box.innerHTML='<div style="font-size:10px;color:#c0392b">🧾 发票台账加载失败</div>';return}
  const p=c.plan||{}; const st=c.stats||{}; const recv=st.received_amount||0;
  const pend=Math.max((c.contract_amount||0)-recv,0);
  // V11.225: 节点显示名映射(登记发票行"对应节点"列)
  const ndMap={}; (p.nodes||[]).forEach(n=>{ndMap[n.id]='第'+n.seq+'节点'+(n.trigger_desc?('·'+n.trigger_desc.slice(0,18)):'')});
  const rows=(c.list||[]).map(x=>`<tr><td><b>${esc(x.invoice_no)}</b></td><td>¥${(x.amount||0).toFixed(2)}</td><td>${esc(x.invoice_type||'-')}</td><td>${esc(x.received_date||'-')}</td><td>${x.node_id?esc(ndMap[x.node_id]||('#'+x.node_id)):'—'}</td><td>${esc(x.operator||'-')}</td><td>${esc(x.remark||'')}</td>${canInvOps()?`<td><button class="lnk" style="color:#c0392b" onclick="delInvRecord(${cid},${x.id})">删</button></td>`:''}</tr>`).join('');
  let h=`<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:6px">
    <b style="font-size:11px">🧾 发票台账</b>${invStTag(p.inv_collect_status)}
    <span style="font-size:10px;color:#666">合同额 <b>¥${(c.contract_amount||0).toFixed(2)}</b></span>
    <span style="font-size:10px;color:#16a34a">已收 ${st.received_count||0}张 ¥${recv.toFixed(2)}</span>
    <span style="font-size:10px;color:${pend>0.01?'#c0392b':'#888'}">待收 ¥${pend.toFixed(2)}</span>
    ${canInvOps()?`<button class="lnk" style="color:#b08900" onclick="showInvPlanModal(${cid})">📝 发票节点计划</button><button class="lnk" style="color:var(--s)" onclick="showInvRegModal(${cid})">📥 登记发票</button>`:''}
  </div>`;
  // V11.225: 发票回收顺序节点状态表(节点条件/约定金额/约定时间/该节点已收/状态)
  const nds=p.nodes||[];
  if(nds.length){
    h+=`<table style="width:100%;font-size:10px;margin-bottom:4px"><tr style="background:#f7f9fc"><th style="text-align:left">发票回收节点</th><th>约定金额</th><th>约定开票时间</th><th>该节点已收</th><th>状态</th></tr>`+
      nds.map(n=>{
        const rec=n.received_amount||0, pl=n.pending||0;
        let tag2;
        if((n.amount||0)>0&&pl<=0.01)tag2='<span style="font-size:9px;color:#fff;background:#16a34a;border-radius:3px;padding:1px 6px">✅ 已收齐</span>';
        else if(n.received_count>0&&!(n.amount||0))tag2='<span style="font-size:9px;color:#fff;background:#16a34a;border-radius:3px;padding:1px 6px">✅ 已收票</span>';
        else if(n.received_count>0)tag2=`<span style="font-size:9px;color:#fff;background:#e67e22;border-radius:3px;padding:1px 6px">部分收到 ¥${rec.toFixed(2)}</span>`;
        else tag2='<span style="font-size:9px;color:#888;background:#eee;border-radius:3px;padding:1px 6px">待收票</span>';
        if(n.due&&pl>0.01)tag2+=' <span style="font-size:9px;color:#fff;background:#c0392b;border-radius:3px;padding:1px 6px">⚠️已到约定时间未收</span>';
        return `<tr><td><b>第${n.seq}节点</b> ${esc(n.trigger_desc||'')}</td><td>${(n.amount||0)>0?'¥'+(n.amount||0).toFixed(2):'按协商'}</td><td>${esc(n.plan_date||'-')}</td><td style="color:#16a34a">${n.received_count||0}张 ¥${rec.toFixed(2)}</td><td>${tag2}</td></tr>`;
      }).join('')+'</table>';
    if(!rows&&!p.inv_collect_status)h+=`<div style="font-size:9px;color:#999;margin-bottom:4px">已设${nds.length}个发票回收节点，收到发票后点【登记发票】并挂到对应节点。</div>`;
  }
  if(p.invoice_clause)h+=`<div style="font-size:10px;background:#f8f6ef;border-radius:4px;padding:5px 8px;margin-bottom:4px"><b>发票补充约定：</b>${esc(p.invoice_clause)}</div>`;
  if(!nds.length&&(p.invoice_est_first||p.invoice_est_done))h+=`<div style="font-size:10px;color:#666;margin-bottom:4px">📅 (旧版)预计首次开票：${esc(p.invoice_est_first||'未填')} ｜ 预计全部开票完成：${esc(p.invoice_est_done||'未填')}，可点【发票节点计划】转为顺序节点</div>`;
  if(rows)h+=`<table style="width:100%;font-size:10px"><tr style="background:#f7f9fc"><th>发票号码</th><th>金额</th><th>类型</th><th>收票日期</th><th>对应节点</th><th>登记人</th><th>备注</th>${canInvOps()?'<th></th>':''}</tr>${rows}</table>`;
  if(!(c.list||[]).length&&!nds.length&&!p.invoice_clause&&!p.invoice_est_first&&!p.invoice_est_done&&!p.inv_collect_status)h+=`<div style="font-size:9px;color:#bbb">未设置发票节点计划、暂无发票登记（生成合同时可录入发票回收节点，或点右侧按钮补录）</div>`;
  box.innerHTML=h;
}
async function showInvPlanModal(cid){
  let p={invoice_clause:'',inv_collect_status:'',nodes:[]};
  try{const g=await api(`/contracts/${cid}/invoices`);if(g.plan)p=g.plan}catch(e){}
  const opts=['未催收','已催收待回','已收到发票'].map(s=>`<option value="${s}" ${(p.inv_collect_status||'')==s?'selected':''}>${s=='已收到发票'?'✅ 已收到发票（登记发票时自动置为此状态）':s=='已催收待回'?'📬 已催收待回':'未催收'}</option>`).join('');
  const oldTxt=(p.invoice_clause||p.invoice_est_first||p.invoice_est_done)&&!(p.nodes||[]).length
    ?`<div style="font-size:9px;color:#b08900;background:#fdf6e3;border-radius:4px;padding:4px 8px;margin-bottom:6px">该合同沿用旧版发票条款：${esc((p.invoice_clause||'')+' 首次:'+(p.invoice_est_first||'未填')+' 完成:'+(p.invoice_est_done||'未填'))}。可在下方按顺序节点补录后保存，将按节点催收。</div>`:'';
  showDetail('📝 发票计划/催收状态',`<div style="font-size:10px;color:#666;margin-bottom:6px">按本合同实际开票约定<b>依顺序录入节点</b>（如：预付30%到账后开票→验收合格后开尾票）；填了"约定开票时间"的节点，系统到点自动提醒采购专员催票（工作台预警+钉钉提醒），收票登记时挂对应节点。</div>
    ${oldTxt}
    <div class="invnd-box" id="ipNodes"></div>
    <button class="lnk" style="color:var(--s)" onclick="addInvNodeRow('ipNodes')">➕ 添加发票节点</button>
    <div style="margin:8px 0 4px"><label style="font-size:10px;color:#555">📋 其它发票约定补充说明</label>
      <textarea id="ipClause" style="width:100%;height:40px;border:1px solid #ccc;border-radius:4px;padding:6px;font-size:11px">${esc(p.invoice_clause||'')}</textarea></div>
    <div style="margin-bottom:4px"><label style="font-size:10px;color:#555">催收状态</label><select id="ipStatus" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px">${opts}</select></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveInvPlan(${cid})">💾 保存</button>`);
  const nds=(p.nodes||[]).length?p.nodes:[{trigger_desc:'',amount:null,plan_date:''}];
  nds.forEach(v=>addInvNodeRow('ipNodes',v));
}
async function saveInvPlan(cid){
  if(__guardOpen('sip:'+cid))return;
  const rows=document.querySelectorAll('#ipNodes .invnd-row');
  // 保留全部节点行但内容为空 → 不动节点; 删光所有行 → 显式清空节点
  const nodes=rows.length?collectInvNodes('ipNodes'):null;
  const body={invoice_clause:(id('ipClause').value||'').trim(),inv_collect_status:(id('ipStatus').value||'')};
  if(nodes&&nodes.length)body.nodes=nodes;
  else if(!rows.length)body.nodes=[];
  if(!confirm('保存本合同发票回收节点与催收状态？'))return;
  const r=await api(`/contracts/${cid}/invoice-plan`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ 已保存');closeMod();loadInvBox(cid);loadContracts()}else alert(r.error||'保存失败');
}
async function showInvRegModal(cid){
  const _n=new Date();const _p2=n=>String(n).padStart(2,'0');
  const td=`${_n.getFullYear()}-${_p2(_n.getMonth()+1)}-${_p2(_n.getDate())}T${_p2(_n.getHours())}:${_p2(_n.getMinutes())}`;
  // V11.225: 拉取本合同发票节点计划做下拉
  let ndOpts='<option value="">不指定（老记录/整合同汇总）</option>';
  try{
    const g=await api(`/contracts/${cid}/invoices`);
    (g.plan&&g.plan.nodes||[]).forEach(n=>{ndOpts+=`<option value="${n.id}">第${n.seq}节点：${esc((n.trigger_desc||'').slice(0,24))}${(n.amount||0)>0?'（¥'+(n.amount||0).toFixed(0)+'）':''}</option>`});
  }catch(e){}
  showDetail('📥 登记收到发票',`<div style="font-size:10px;color:#666;margin-bottom:6px">供应商开票后线下交付，采购专员登记后系统自动更新发票台账（已收金额/待收金额/节点状态/超期预警自动重算）。</div>
    <div style="display:flex;gap:8px;margin-bottom:8px">
      <div style="flex:1"><label style="font-size:10px;color:#555">发票号码 *</label><input id="riNo" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px" placeholder="如 04512658"></div>
      <div style="flex:1"><label style="font-size:10px;color:#555">开票金额 *</label><input type="number" step="0.01" min="0.01" id="riAmount" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px" placeholder="0.00"></div>
    </div>
    <div style="margin-bottom:8px"><label style="font-size:10px;color:#555">对应发票回收节点（该票属于哪个开票节点就选哪个，便于节点核对）</label>
      <select id="riNode" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px">${ndOpts}</select></div>
    <div style="display:flex;gap:8px;margin-bottom:8px">
      <div style="flex:1"><label style="font-size:10px;color:#555">发票类型</label><select id="riType" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px"><option value="专票">增值税专用发票（可抵税）</option><option value="普票">增值税普通发票</option><option value="其他">其他</option></select></div>
      <div style="flex:1"><label style="font-size:10px;color:#555">收票日期(精确到时分)</label><input type="datetime-local" step="1" id="riDate" value="${td}" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px"></div>
    </div>
    <div><label style="font-size:10px;color:#555">备注</label><input id="riRemark" style="width:100%;border:1px solid #ccc;border-radius:4px;padding:4px;font-size:11px" placeholder="选填"></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doRegInvoice(${cid})">💾 登记</button>`);
}
async function doRegInvoice(cid){
  if(__guardOpen('regi:'+cid))return;
  const no=(id('riNo').value||'').trim();
  const amt=parseFloat(id('riAmount').value);
  if(!no){alert('请填写发票号码');return}
  if(!(amt>0)){alert('请填写正确的开票金额');return}
  if(!confirm(`确认登记发票 ${no} ¥${amt.toFixed(2)}？`))return;
  const nodeSel=id('riNode');const nodeId=nodeSel&&nodeSel.value?parseInt(nodeSel.value):null;
  const body={invoice_no:no,amount:amt,invoice_type:id('riType').value,received_date:(id('riDate').value||'').replace('T',' '),remark:(id('riRemark').value||'').trim()};
  if(nodeId)body.node_id=nodeId;
  const r=await api(`/contracts/${cid}/invoices`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ 发票已登记，台账已更新');closeMod();loadInvBox(cid);loadContracts()}else alert(r.error||'登记失败');
}
async function delInvRecord(cid,iid){
  if(!confirm('确认删除该发票登记记录？删除后合同收回状态将退回“已催收待回”'))return;
  const r=await api(`/contracts/${cid}/invoices/${iid}/delete`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已删除');loadInvBox(cid);loadContracts()}else alert(r.error||'删除失败');
}
// 合同在线编辑: 修改文本/补充条款 → 保存自动重建Word归档
async function editContract(oid){
  const c=(await api('/contracts')).find(x=>x.id===oid);
  let text=c.content||'';
  if(!text){
    try{const g=await api(`/contracts/${oid}/content`);text=g.content||''}catch(e){}
    if(!text){alert('无法读取合同文本, 请先下载文件查看');return}
  }
  id('dmTitle').textContent='✏️ 编辑合同 '+(c.contract_no||'');
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:4px">直接修改合同文本、补充特殊约定条款，保存后自动重建Word合同文件并归档（明细表格保留）</div>
    <textarea id="contractEditBox" style="width:100%;height:340px;border:1px solid var(--b);border-radius:4px;padding:8px;font-size:10px;line-height:1.7;font-family:SimSun,serif" spellcheck="false">${esc(text)}</textarea>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveContractEdit(${oid})">💾 保存并归档</button>`;
}
async function saveContractEdit(oid){
  const content=id('contractEditBox').value;
  if(!content.trim()){alert('合同内容不能为空');return}
  if(!confirm('保存后将重建合同Word文件，确认提交？'))return;
  const r=await api(`/contracts/${oid}/content`,{method:'POST',body:JSON.stringify({content})});
  if(r.success){alert('✅ 已保存并归档，可在 合同管理→下载 查看最新文件');closeMod();loadContracts()}else alert(r.error||'保存失败');
}
async function loadDeliveries(){const d=await api('/deliveries');const _dtb=id('deliveriesTable');if(!_dtb)return;_dtb.innerHTML=rnder(d,['delivery_no','item_name','supplier','quantity','sign_status','id'],['单号','物资','供应商','数量','签收','操作'],r=>`<td><b>${esc(r.delivery_no)}</b></td><td>${esc(r.item_name)}</td><td>${esc(r.supplier)}</td><td>${r.quantity}${esc(r.unit)}</td><td>${tag(r.sign_status)}</td><td>${r.sign_status=='待签收'?`<button class="lnk" style="color:var(--s)" onclick="signDel(${r.id})">签收</button>`:''}</td>`)}
async function signDel(id){const n=prompt('签收人:','库房');if(!n)return;await api(`/deliveries/${id}/sign`,{method:'POST',body:JSON.stringify({receiver:n})});loadDeliveries();loadOrders()}
async function showRcvDetail(id){
  // V11.150: 防连点 + 最新打开者优先
  if(__guardOpen('rcv:'+id))return;
  const my=++__dmSeq;
  // V8.1: 入库单详情 — 完整商品明细(与采购订单一致) + 验收信息 + 审批状态
  const r=(await api('/receivings')).find(x=>x.id===id);
  if(!r){if(my!==__dmSeq)return;alert('入库单不存在');return}
  const items=r.items||[];
  // V11.325 需求模块一: 拉取该原始订单下的全部批次入库记录(详情页展示 + 可导出)
  let _batches=null;
  if(r.order_id){try{_batches=await api('/receivings/'+r.id+'/batches',{noCache:true});}catch(e){}}
  let h=`<div class="c2"><div><dt>入库单号</dt><dd><b>${esc(r.receive_no)}</b></dd><dt>状态</dt><dd>${tag(r.status)}</dd><dt>仓库</dt><dd>${esc(r.warehouse||'主库房')}</dd><dt>验收人</dt><dd>${esc(r.inspector||'-')}</dd></div>
    <div><dt>订单号</dt><dd>${esc(r.order_no||'-')}</dd><dt>供应商</dt><dd>${esc(r.supplier||'-')}</dd><dt>交易模式</dt><dd>${esc(r.trade_mode||'-')}</dd><dt>创建时间</dt><dd>${esc((r.created_at||'').slice(0,19))}</dd>${r.dept?`<dt>归属部门</dt><dd><span class="tag" style="background:#eef7ee;color:#2e7d32">${esc(r.dept)}</span></dd>`:''}</div></div>`;
  if(items.length){
    const _amt=(r.amount!==undefined&&r.amount!==null)?Number(r.amount):items.reduce((s,it)=>s+(it.price||0)*(it.quantity||0),0);
    h+=`<h4 style="font-size:10px;margin:8px 0 3px">📦 商品明细（本次实际入库 · ${items.length}项，合计 ${r.total_qty||r.quantity}${esc(r.unit||'')}）</h4>
      <table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>单价</th><th>本次入库数量</th><th>税率</th><th>金额</th></tr></thead>
      <tbody>${items.map((it,i)=>`<tr><td>${esc(it.item_name||'')}</td><td>${esc(it.spec||'')}</td><td>¥${(it.price||0).toFixed(2)}</td><td>${it.quantity||0}${esc(it.unit||'')}</td><td>${(it.tax_rate===null||it.tax_rate===undefined)?'—':(it.tax_rate+'%')}</td><td>¥${((it.price||0)*(it.quantity||0)).toFixed(2)}</td></tr>`).join('')}
      <tr style="font-weight:700;background:#f4f7fd"><td colspan="3">本次入库合计</td><td>${r.total_qty||r.quantity}</td><td></td><td>¥${_amt.toFixed(2)}</td></tr></tbody></table>`;
    // V11.325 需求模块一: 订单总量 / 已入库 / 剩余待入库 三数字醒目卡片(一眼看清核心数据)
    if(r.order_id&&r.order_pending_qty!==undefined&&r.order_pending_qty!==null){
      const _tot=Number(r.order_total_qty||0), _acc=Number(r.order_accepted_qty||0), _pend=Number(r.order_pending_qty||0);
      const _done=_pend<=0.0001;
      const _card=(lbl,val,fg,bg)=>`<div style="flex:1;min-width:96px;background:${bg};border:1px solid ${fg}22;border-radius:8px;padding:7px 10px">
          <div style="font-size:9px;color:#666">${lbl}</div>
          <div style="font-size:17px;font-weight:800;color:${fg};line-height:1.25">${val}<span style="font-size:9px;font-weight:400;color:#888">${esc(r.unit||'')}</span></div></div>`;
      h+=`<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
        ${_card('订单总数量',_tot,'#1a6bff','#eef4ff')}
        ${_card('已入库数量',_acc,'#0f9d58','#eefaf1')}
        ${_card('待入库剩余数量',_pend,_pend>0.0001?'#e65100':'#2e7d32',_pend>0.0001?'#fff6e9':'#eefaf1')}
      </div>`;
      h+=`<div style="margin-top:6px;font-size:10px;padding:5px 8px;border-radius:4px;background:${_pend>0.0001?'#fff8e1':'#e8f5e9'};border:1px solid ${_pend>0.0001?'#f0d9a0':'#b7dfb9'};color:${_pend>0.0001?'#8a6d3b':'#2e7d32'}">
        ${r.order_sealed?'🔒 该订单已封单，剩余不再验收（按实到闭环）':(_pend>0.0001?(_acc>0.001?`🔶 单据状态：<b>部分入库</b>（已入 ${_acc} / 总 ${_tot}，剩余 ${_pend}${esc(r.unit||'')}）— 请在本页底部点【➕ 新增批次入库申请】继续分批入库`:`📦 单据状态：<b>尚未入库</b>（总量 ${_tot}，待入库 ${_pend}${esc(r.unit||'')}）— 提交审批通过后即变为【部分入库】`)  :`✅ 单据状态：<b>全部入库完成</b>（已全部入库，本单不再显示新增批次申请）`)}</div>`;
      if(_batches&&(_batches.rows||[]).length){
        const _rows=_batches.rows;
        h+=`<h4 style="font-size:10px;margin:8px 0 3px">🧾 批次入库记录 — 原始订单 ${esc(_batches.order_no||'—')}（共 ${_rows.length} 批，已入库 ${_batches.batch_done} 批）</h4>
          <table class="tb" style="font-size:9px"><thead><tr><th>批次</th><th>入库单号</th><th>类型</th><th>本批数量</th><th>目标仓库/库区/库位</th><th>状态</th><th>入库时间</th></tr></thead>
          <tbody>${_rows.map(b=>`<tr><td>${esc(b.batch_no||'整批')}</td><td><button class="lnk" onclick="showRcvDetail(${b.id})">${esc(b.receive_no)}</button></td><td>${esc(b.doc_type_txt||'')}</td><td>${b._qty}${esc(b.unit||'')}</td><td style="font-size:8px">${esc(b.warehouse||'—')}${b.zone?' / '+esc(b.zone):''}${b.location?' / '+esc(b.location):''}</td><td>${tag(b.status)}</td><td style="font-size:8px;color:#666">${esc((b.completed_at||b.created_at||'').slice(0,19))}</td></tr>`).join('')}</tbody></table>
          <div style="font-size:8px;color:#999;margin-top:3px">所有批次全程关联原始订单号 ${esc(_batches.order_no||'')}，可追溯；点底部【📥 导出批次记录】可导出 Excel</div>`;
      }
    }
  }
  if(r.remark)h+=`<div style="font-size:9px;color:#666;margin-top:6px">备注: ${esc(r.remark)}</div>`;
  // V11.26: 验收照片/视频展示(责任留证)
  if(r.attachments){
    try{
      const atts=JSON.parse(r.attachments||'[]');
      if(atts.length){
        h+=`<h4 style="font-size:10px;margin:8px 0 3px">📷 验收留证（${atts.length}项）</h4><div style="display:flex;flex-wrap:wrap;gap:6px">`;
        atts.forEach(a=>{
          const isImg=/\.(png|jpe?g|gif)$/i.test(a||'');
          h+=isImg
            ?`<a href="/uploads/${esc(a)}" target="_blank" style="display:block;width:90px;height:90px;border:1px solid var(--b);border-radius:6px;overflow:hidden"><img src="/uploads/${esc(a)}" loading="lazy" style="width:100%;height:100%;object-fit:cover" alt="验收照片"></a>`
            :`<a href="/uploads/${esc(a)}" target="_blank" style="display:flex;align-items:center;justify-content:center;width:90px;height:90px;border:1px solid var(--b);border-radius:6px;background:#f8f9fb;color:#555;font-size:10px">🎬 视频</a>`;
        });
        h+=`</div><div style="font-size:8px;color:#999;margin-top:3px">点击照片/视频可放大查看</div>`;
      }
    }catch(e){}
  }
  const btns=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="lnk" style="color:#7c5cff" onclick="showDocOps('receiving',${r.id},'入库单 ${esc(r.receive_no)}')">🕘 操作记录</button>
    ${(r.order_id&&Number(r.order_pending_qty||0)>0.0001&&!r.order_sealed&&['库管员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role))?`<button class="btn btn-p btn-sm" onclick="showRcvBatchForm(${r.order_id})">➕ 新增批次入库申请</button>`:''}
    ${r.order_id?`<button class="btn btn-o btn-sm" onclick="window.open('/api/export?type=rcv_batches&rid=${r.id}','_blank')">📥 导出批次记录</button>`:''}
    ${r.status=='待入库'?`<button class="btn btn-p btn-sm" onclick="completeRcv(${r.id},${r.total_qty||r.quantity},${r.order_id||0})">📤 提交审批</button>`:''}
    <button class="btn btn-o btn-sm" style="color:#b08900;border-color:#b08900" onclick="editDoc('receiving',${r.id},'入库单')" ${r.data_source=='历史导入'?'disabled title="历史导入数据只读" style="display:none"':''}>✏️ 修改</button>
    ${((r.status=='已驳回'||(r.status=='草稿'&&(r.reject_count||0)>0))&&(ME.role=='系统管理员'||ME.name==r.inspector))?`<button class="btn btn-p btn-sm" style="background:#16a34a;border-color:#16a34a" onclick="resubmitDoc('receiving',${r.id},'入库单','${esc(r.receive_no)}')">🔄 再次提交审批</button>`:''}`;
  if(my!==__dmSeq)return;  // V11.150: 已被更新的详情打开覆盖则丢弃
  showDetail(`入库单 ${r.receive_no}`,h+'<div id="approvalFlowBox"></div><div id="rejectLogsBox"></div>',btns+`<button class="btn btn-o btn-sm" style="color:#7c5cff" onclick="showChain('receiving',${r.id})">🔗 采购链路</button>`);
  loadApprovalFlow('receiving',id,'approvalFlowBox');
  loadRejectLogs('receiving',id,'rejectLogsBox');
}
async function loadReceivings(){
  // V11.158: 强制noCache — 入库验收高频操作页, 每次拉最新(提交审批/确认到货/作废后立即反映)
  // V11.29: 部门/类别筛选
  const fDept=id('rcvFDept')?.value||'', fCat=id('rcvFCat')?.value||'', fType=id('rcvFType')?.value||'', fWh=id('rcvFWh')?.value||'';
  const fFlow=id('rcvFFlow')?.value||'', fHist=(id('rcvFHist')&&id('rcvFHist').checked)?'1':'';
  const qs=new URLSearchParams();if(fDept)qs.set('dept',fDept);if(fCat)qs.set('cat',fCat);if(fType)qs.set('type',fType);if(fWh)qs.set('wh',fWh);
  if(fFlow)qs.set('rcv_state',fFlow); if(fHist)qs.set('hist','1');   // V11.325 部分入库筛选 + 历史归档数据开关
  const r=await api('/receivings'+(qs.toString()?'?'+qs:''),{noCache:true});

  fillWhSelect('rcvFWh');   // V11.323 库房清单同源
  // 填充筛选下拉(部门/类别选项)
  try{
    if(id('rcvFDept')){
      const depts=await api('/departments').catch(()=>[]);
      const cur=id('rcvFDept').value;
      id('rcvFDept').innerHTML='<option value="">全部部门</option>'+depts.map(d=>`<option>${esc(d.name)}</option>`).join('');
      id('rcvFDept').value=cur;
    }
    if(id('rcvFCat')){
      const cats=await api('/categories').catch(()=>[]);
      const cur=id('rcvFCat').value;
      id('rcvFCat').innerHTML='<option value="">全部类别</option>'+cats.map(c=>`<option>${esc(c.name)}</option>`).join('');
      id('rcvFCat').value=cur;
    }
  }catch(e){}
  // V11.54: 未红冲暂估单提醒(发票没回的暂估入库单)
  const estPending=(r||[]).filter(x=>x.is_est&&!x.invoice_no);
  const estHint=estPending.length?`<div style="margin:4px 0 6px;padding:5px 8px;background:#fff3e0;border-left:3px solid #e65100;font-size:10px;color:#e65100">
    📋 <b>${estPending.length}</b> 张暂估入库单发票未回, 收到发票后点单号旁"🧾发票核对"红冲转正式</div>`:'';
  // V11.301 手工应急入库(仅库管员/管理员) + 手工入库对账(库房/采购/财务/领导)
  try{
    const _mrb=id('mrsBtn'); if(_mrb)_mrb.style.display=(ME.role=='库管员'||ME.role=='系统管理员')?'':'none';
    const _mrcb=id('mrsReconBtn'); if(_mrcb)_mrcb.style.display=(['库管员','采购员','财务','分管领导','总经理','部门负责人','系统管理员'].includes(ME.role))?'':'none';
    const _srb=id('srBtn'); if(_srb)_srb.style.display=(['库管员','采购员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role))?'':'none';  // V11.319 供应商退货入口
  }catch(e){}
  id('receivingsTable').innerHTML=estHint+groupRnder(r, x=>x.received_at||x.created_at,['单号','部门','物资','数量','交易模式','状态','驳回','操作'],
    x=>{
      // V11.37: 合同自动生成的待入库单 = 到货提醒(需先确认到货)
      const isAuto=(x.remark||'').includes('合同生效后自动')||(x.remark||'').includes('自动进入库');
      const stTag = x.status=='待入库'&&isAuto?'<span class="tag" style="background:#e3f2fd;color:#1565c0">📦 到货提醒</span>'
                  : x.status=='入库中'?'<span class="tag" style="background:#fff8e1;color:#f57f17">🚚 入库中</span>'
                  : tag(x.status);
      // V11.54/V11.153: 暂估/红冲/正式标签(有发票号=已红冲优先; 无发票号且is_est=暂估; 都无=正式)
      const estTag = x.conv_from_id||x.is_conv?'<span class="tag" style="background:#e8f5e9;color:#2e7d32" title="发票核对红冲自动生成的正式入库单,不重复计库存">红冲转正式</span>'
                   : x.invoice_no?'<span class="tag" style="background:#e8f5e9;color:#2e7d32">已红冲</span>'
                   : x.is_est?'<span class="tag" style="background:#fff3e0;color:#e65100">暂估</span>'
                   // V11.262: 订单自动生成的中间单(待入库/入库中, 未提交验收) — 明确标注未入账, 避免误认正式/暂估
                   : (x.status=='待入库'||x.status=='入库中')
                     ? '<span class="tag" style="background:#f5f5f5;color:#8a8a8a;border:1px dashed #ccc" title="订单自动生成, 尚未入账。库管员确认到货并提交验收入库后, 按暂估入账并显示🟠暂估">待验收·未入账</span>'
                     : '';
      // V11.152: 恢复旧版完整展示(加粗单号/部门绿标签/物资名+N项标签/加急/数量带单位) + 保留到货提醒/暂估红冲
      const deptTag = x.dept?`<span class="tag" style="background:#eef7ee;color:#2e7d32">${esc(x.dept)}</span>`:'<span style="color:#bbb">—</span>';
      const cntTag = x.item_count?` <span class="tag" style="background:#e8f0fe;color:#1a6bff">${x.item_count}项</span>`:'';
      const urgTag = x.urgent?' <span style="color:#e74c3c;font-weight:700">加急</span>':'';
      const qtyTxt = `${x.total_qty||x.quantity}${esc(x.unit||'')}`;
      // V11.269: 该订单剩余待入库量(可继续分批入库; 订单原始订购量仅后台留存, 不在前端展示)
      // V11.303 分批入库强化: 订单总量 / 已入库 / 剩余待入库 三数实时展示
      const _totN=Number(x.order_total_qty||0), _accN=Number(x.order_accepted_qty||0), _pendN=Number(x.order_pending_qty||0);
      const pendTag = (x.order_id&&x.status!=='已作废')
        ? ` <span class="tag" style="background:${_pendN>0.0001?'#fff8e1':'#e8f5e9'};color:${_pendN>0.0001?'#8a6d3b':'#2e7d32'};border:1px solid #f0d9a0" title="订单总量 ${_totN} · 已验收入库 ${_accN} · 剩余待入库 ${_pendN}（可继续分批：入库验收详情页→➕新增批次入库申请）">订单 ${_totN} · 已入 ${_accN} · 剩余 ${_pendN}</span>`
        : '';
      // V11.325 需求模块一: 单据状态【部分入库】/【全部入库完成】(醒目展示, 只要累计＜总量就是部分入库)
      const flowTag = x.rcv_state_label=='部分入库'
        ? ` <span class="tag" style="background:#fff8e1;color:#b45309;border:1px solid #f0d9a0;font-weight:700" title="该订单已入库 ${_accN} / 总量 ${_totN}，还有 ${_pendN} 未入库 → 详情页可点【➕ 新增批次入库申请】继续分批入库">🔶 部分入库</span>`
        : x.rcv_state_label=='全部入库完成'
          ? ` <span class="tag" style="background:#e8f5e9;color:#2e7d32;border:1px solid #b7dfb9;font-weight:700" title="订单全部数量已入库完毕，不再显示「新增批次入库申请」">✅ 全部入库完成</span>` : '';
      // V11.325 需求模块三: 历史导入数据标记(只读)
      const histTag = (x.data_source=='历史导入')?` <span class="tag" style="background:#f1f3f4;color:#5f6368;border:1px dashed #c9ced4" title="老库房导入的历史存量数据：默认不显示、只读，不能修改/提交审批">📦 历史导入数据</span>`:'';
      // V11.201 岗位分界: 库房操作(确认到货/提交审批/作废/修改/删除/撤回)仅 库管员/部门负责人/领导/管理员;
      // 采购员/财务在入库页仅 查看详情/发票核对(暂估红冲)/下载
      // V11.325 需求模块三: 历史导入数据只读(不给出库房写操作按钮)
      const _isHist=(x.data_source=='历史导入');
      const isWarehouse=! _isHist && ['系统管理员','库管员','部门负责人','分管领导','总经理'].includes(ME.role);
      const isOwner=(ME.role=='系统管理员'||(x.inspector&&ME.name==x.inspector));
      const ops=`${MATIMG_BTN(x)}<button class="lnk" onclick="showRcvDetail(${x.id})">查看详情</button>${x.is_est&&!x.invoice_no?` <button class="lnk" style="color:var(--o);font-weight:600" onclick="showInvMatch(${x.id},'${esc(x.receive_no)}')">🧾 发票核对</button>`:''}`;
      // V11.301 手工应急入库标记 + 补关联入口(未补关联前该供应商付款被拦截)
      const manTag = x.is_manual?` <span class="tag" style="background:#fff3e0;color:#c62828;border:1px solid #ffd7b5" title="货先到、单后到的手工应急入库：需补关联采购订单/合同">🧰临时手工入库</span>${x.link_status=='已补关联'?' <span class="tag" style="background:#e8f5e9;color:#2e7d32">已补关联</span>':' <span class="tag" style="background:#ffebee;color:#c62828">待补关联</span>'}`:'';
      const linkBtn=(x.is_manual&&x.link_status!='已补关联')?` <button class="lnk" style="color:var(--p);font-weight:600" onclick="showLinkOrder(${x.id},'${esc(x.manual_supplier||'')}')">🔗 补关联订单</button>`:'';
      const ops2= isWarehouse&&x.status=='待入库'&&isAuto?`<button class="lnk" style="color:var(--s);font-weight:600" onclick="confirmArrived(${x.id})">✅ 确认到货</button>`
                : isWarehouse&&x.status=='待入库'?`<button class="lnk" style="color:var(--s);font-weight:600" onclick="completeRcv(${x.id},${x.total_qty||x.quantity},${x.order_id||0})">📤 提交审批</button>`
                : isWarehouse&&x.status=='入库中'?`<button class="lnk" style="color:var(--s);font-weight:600" onclick="completeRcv(${x.id},${x.total_qty||x.quantity},${x.order_id||0})">📤 提交审批</button>`
                : isWarehouse&&x.status=='草稿'&&(x.reject_count||0)>0?`<button class="lnk" style="color:var(--s);font-weight:600" onclick="resubmitDoc('receiving',${x.id},'入库单','${esc(x.receive_no)}')">🔄 再次提交审批</button>`
                : x.status=='待审批'?'<span style="color:#b08900;font-size:8px">审批中</span>':'';
      // V11.202: 分批验收单显示批次标签(第N批)
      const batchTag = x.batch_no?` <span class="tag" style="background:#e8f0fe;color:#1a6bff">${esc(x.batch_no)}</span>`:'';
      // V11.206: 集体验收标记(需集体验收/待验收/已通过)
      const collectTag = (x.collect_accept&&x.collect_status=='待集体验收')?' <span class="tag" style="background:#fef3c7;color:#b45309">👥待集体验收</span>'
                       : (x.collect_accept&&x.collect_status=='已集体验收')?' <span class="tag" style="background:#dcfce7;color:#16a34a">👥已集体验收</span>'
                       : x.collect_accept?' <span class="tag" style="background:#fef3c7;color:#b45309">👥集体验收</span>':'';
      return `<td><b>${esc(x.receive_no)}</b>${batchTag}</td><td>${deptTag}</td><td>${esc(x.item_name)}${cntTag}${urgTag}</td><td>${qtyTxt}${pendTag}</td>
    <td><span class="tag ${x.trade_mode=='先款后货'?'tg-o':'tg-b'}">${esc(x.trade_mode||'货到付款')}</span></td><td>${stTag}${flowTag}${estTag}${collectTag}${manTag}${histTag}</td>
    ${rejCell(x)}
    <td>${ops}${linkBtn}${ops2}
      ${isWarehouse?`<button class="lnk" style="color:#b08900" onclick="editDoc('receiving',${x.id},'入库单')">✏️修改</button>`:''} <button class="lnk" onclick="window.open('/api/receivings/${x.id}/download','_blank')">⬇️ 下载</button> ${isWarehouse&&x.status=='已入库'?`<button class="lnk" style="color:var(--d)" onclick="voidRcv(${x.id})">作废</button>`:''} ${isWarehouse&&(x.status=='待审批'||x.status=='已通过'||x.status=='审批通过')?`<button class="lnk" style="color:var(--o)" onclick="withdrawDoc('receiving',${x.id},'入库单')">↩️撤回</button>`:''}${isWarehouse&&(x.status=='待审批'||x.status=='待入库'||x.status=='已驳回')?`<button class="lnk" style="color:var(--d)" onclick="delDoc('receiving',${x.id},'入库单')">🗑️删除</button>`:''}</td>`;
    })}
// V11.54/245: 发票核对红冲弹窗(采购对暂估入库单核对 — 会议纪要落地: 自动带出申请明细, 仅录发票号+金额(尾差可调), 专/普票类型前期已约定不再选择)
async function showInvMatch(rid, rno){
  id('dmTitle').textContent='🧾 发票核对（红冲暂估）';
  window._invAtts=[];
  id('dmBody').innerHTML=`<div style="font-size:11px;color:#999">正在自动带出该暂估入库的申请明细...</div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button>`;
  id('detailModal').classList.add('show');
  let ctx=null;
  try{ ctx=await api(`/receivings/${rid}/invoice-context`); }catch(e){ ctx=null; }
  if(!ctx||ctx.error){ id('dmBody').innerHTML=`<div style="color:#c62828;font-size:12px">加载明细失败: ${esc(ctx?.error||'')}</div>`; return }
  const items=ctx.items||[];
  const _estSum=items.reduce((s,x)=>s+parseFloat(x.amount||0),0);
  const itHtml=items.length?`<table style="width:100%;font-size:10px;border-collapse:collapse"><tr style="background:#f7f9fc"><th style="border:1px solid #eee;padding:3px;width:24px">✓</th><th style="border:1px solid #eee;padding:3px;text-align:left">物料</th><th style="border:1px solid #eee;padding:3px">规格</th><th style="border:1px solid #eee;padding:3px">实收数量</th><th style="border:1px solid #eee;padding:3px;text-align:right">暂估金额</th><th style="border:1px solid #eee;padding:3px;text-align:right">发票金额(元)</th></tr>`+
    items.map((x,ix)=>`<tr><td style="border:1px solid #eee;padding:3px;text-align:center"><input type="checkbox" id="imc${ix}" checked onchange="invRecalc()"></td><td style="border:1px solid #eee;padding:3px">${esc(x.item_name)}</td><td style="border:1px solid #eee;padding:3px">${esc(x.spec)}</td><td style="border:1px solid #eee;padding:3px;text-align:center">${x.qty}${esc(x.unit)}</td><td style="border:1px solid #eee;padding:3px;text-align:right">¥${(x.amount||0).toFixed(2)}</td><td style="border:1px solid #eee;padding:3px"><input type="number" id="ima${ix}" value="${x.amount||''}" min="0" step="0.01" style="width:88px;padding:1px 3px;border:1px solid #d0d7e2;border-radius:3px;text-align:right" oninput="invRecalc()"></td><input type="hidden" id="imq${ix}" value="${x.qty}"></tr>`).join('')+'</table>'
    :'<div style="color:#999;font-size:10px">(未取到明细行, 请直接填写发票号与金额)</div>';
  const typTxt=ctx.invoice_type==='增值税普通发票'?'普票(不可抵税)':'专票(可抵税)';
  id('dmBody').innerHTML=`
    <div style="font-size:11px;line-height:1.8">
      <p style="color:#e65100;background:#fff3e0;padding:6px 8px;border-radius:4px;margin-bottom:8px">
        📋 暂估入库（货到票未到）收到发票后在此核对：供应商<b>整单开一张发票</b>，本批物资默认全部勾选覆盖（发票数量=实收数量，无需填写）；发票金额按票面填写（可微调尾差），确认红冲即转正式入库。</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
        <div class="fg" style="flex:1;min-width:140px"><label class="fl2">入库单号</label><input class="fc" value="${esc(rno)}" readonly></div>
        <div class="fg" style="flex:1;min-width:150px"><label class="fl2">申请单号(溯源)</label><input class="fc" value="${esc(ctx.req_no||'-')}" readonly></div>
      </div>
      <div style="font-size:10px;color:#555;margin-bottom:6px">订单: ${esc(ctx.order_no||'-')} ｜ 供应商: ${esc(ctx.supplier||'-')}<br>事由: ${esc(ctx.purpose||'-')}</div>
      <div style="margin-bottom:6px"><div style="font-size:10px;color:#555;margin-bottom:3px">📋 物资明细（勾选=本发票覆盖；暂估合计 ¥${_estSum.toFixed(2)}）</div>${itHtml}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
        <div class="fg" style="flex:1;min-width:150px"><label class="fl2">发票号 *</label><input class="fc" id="invMatchNo" placeholder="如: 04435021"></div>
        <div class="fg" style="flex:1;min-width:150px"><label class="fl2">本次核销合计(元)</label><input class="fc" id="invMatchSum" readonly style="background:#eef7ee;color:#16a34a;font-weight:700" value="0.00"></div>
      </div>
      <div class="fg"><label class="fl2">发票类型（前期已约定,自动带出）</label><input class="fc" value="${esc(typTxt)}" readonly style="background:#f5f7fa"></div>
      <div style="margin-top:6px;border:1px dashed #d0b490;border-radius:6px;padding:8px">
        <div style="font-size:10px;color:#555;margin-bottom:4px">📷 发票影像（选填·拍照或PDF上传留证，红冲后可在正式入库单详情查看）</div>
        <input type="file" accept="image/*,.pdf" multiple style="font-size:10px;width:100%" onchange="invUpAtt(this)">
        <div id="invAttList" style="margin-top:4px;font-size:9px;color:#666"></div>
      </div>
      <p style="font-size:9px;color:#999">💡 合计自动=勾选行发票金额之和（与暂估额 ¥${_estSum.toFixed(2)} 比对，差额红冲后留痕展示）；未勾选行不转入正式单。</p>
    </div>`;
  if(items.length)invRecalc();
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doInvMatch(${rid})">✅ 确认红冲</button>`;
}
// V11.251: 发票影像上传(拍照/PDF留证)
async function invUpAtt(inp){
  const fs=inp.files||[];
  if(!fs.length)return;
  window._invAtts=window._invAtts||[];
  for(const f of fs){
    const fd=new FormData();fd.append('file',f);
    try{
      const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
      if(up&&up.file_path){
        window._invAtts.push(up.file_path);
        const isImg=/\.(png|jpe?g|gif)$/i.test(up.file_path);
        id('invAttList').insertAdjacentHTML('beforeend',`<div style="display:inline-flex;align-items:center;gap:4px;margin:2px 6px 2px 0;background:#fff8f0;border:1px solid #ead9c0;border-radius:4px;padding:2px 6px">${isImg?'🖼️':'📄'} ${esc(up.file_path.split('/').pop().slice(-24))} <span style="cursor:pointer;color:var(--d)" onclick="this.parentElement.remove();window._invAtts.splice(window._invAtts.indexOf('${up.file_path}'),1)">✕</span></div>`);
      }else alert(up.error||'上传失败');
    }catch(e){alert('上传失败:'+e.message)}
  }
  inp.value='';
}
// V11.250: 发票核对勾选合计联动
function invRecalc(){
  const sumEl=id('invMatchSum');if(!sumEl)return;
  let s=0;
  document.querySelectorAll('[id^="imc"]').forEach((bx,ix)=>{
    if(bx.checked)s+=(parseFloat(id('ima'+ix)?.value)||0);
  });
  sumEl.value=s.toFixed(2);
}
async function doInvMatch(rid){
  const no=id('invMatchNo').value.trim();
  if(!no){alert('请填写发票号');return}
  const rows=[];let bad=false;
  const boxs=document.querySelectorAll('[id^="imc"]');
  if(!boxs.length){ // 无明细行时退回整单核销
    const amt=parseFloat(id('invMatchSum')?.value)||parseFloat(id('invMatchAmt')?.value)||0;
    if(amt<=0){alert('请填写发票金额');return}
    const r=await api(`/receivings/${rid}/invoice-match`,{method:'POST',body:JSON.stringify({invoice_no:no,amount:amt,attachments:window._invAtts||[]})});
    if(r.success){alert(`✅ 红冲完成: ${r.receive_no} 已转正式入库\n自动生成正式入库单: ${r.formal_receive_no||''}\n发票类型: ${r.invoice_type}\n暂估额 ¥${(r.est_amount||0).toFixed(2)} → 发票额 ¥${(r.invoice_amount||0).toFixed(2)}\n差价: ${((r.diff||0)>0?'+':'')+(r.diff||0).toFixed(2)} 元\n(原暂估单保留标记已红冲, 新正式单不重复计库存)`);closeMod();loadReceivings();if(r.formal_id)showRcvDetail(r.formal_id)}
    else alert('操作失败: '+(r.error||''));
    return;
  }
  boxs.forEach((bx,ix)=>{
    if(!bx.checked)return;
    const q=parseFloat(id('imq'+ix)?.value)||0;
    const a=parseFloat(id('ima'+ix)?.value)||0;
    if(!(q>0)||!(a>0))bad=true;
    rows.push({qty:q,amount:a});
  });
  if(!rows.length){alert('请至少勾选一行本发票对应的物资');return}
  if(bad){alert('勾选行需填写有效的发票金额（须大于0）');return}
  if(rows.length<boxs.length&&!confirm('有物资行未勾选：未勾选行将不转入正式入库单（若该部分物资另开发票，可后续另行处理）。确认对勾选行红冲？'))return;
  const amt=rows.reduce((s,r)=>s+r.amount,0);
  const r=await api(`/receivings/${rid}/invoice-match`,{method:'POST',body:JSON.stringify({invoice_no:no,rows,attachments:window._invAtts||[]})});
  if(r.success){
    const d=((r.diff||0)>0?'+':'')+(r.diff||0).toFixed(2);
    alert(`✅ 红冲完成: ${r.receive_no}（核销${rows.length}行 合计¥${amt.toFixed(2)}）\n自动生成正式入库单: ${r.formal_receive_no||''}\n发票类型: ${r.invoice_type}\n暂估额 ¥${(r.est_amount||0).toFixed(2)} → 发票额 ¥${(r.invoice_amount||0).toFixed(2)}\n差价: ${d} 元\n(原暂估单保留标记已红冲, 新正式单不重复计库存)`);
    closeMod();loadReceivings();
    if(r.formal_id)showRcvDetail(r.formal_id);
  }
  else alert('操作失败: '+(r.error||''));
}
async function showRcvForm(){
  // V5.0: 新建手动入库单(商品/数量/含税单价) → 提交走审批
  // V11.26: 支持验收照片/视频上传(责任留证)
  // V11.29: 入库必选部门(按部门分类, 采购/库房按部门查询)
  // V11.152d: 入库类型(暂估/正式)选择卡片
  // V11.159: 立即弹窗(不等部门接口, 避免慢网络下表单迟迟不显示), 部门下拉异步补全
  window._rcvAtts=[];
  id('dmTitle').textContent='➕ 新建入库单';
  // V11.325 需求模块二: 目标仓库必填 + 库区/库位可选(三级库房主数据, 停用节点不展示)
  let _wf={warehouses:[]};
  try{_wf=await api('/warehouse/options',{noCache:true});}catch(e){}
  window._rcvFormWh=_wf||{warehouses:[]};
  const _wfl=(window._rcvFormWh.warehouses||[]);
  const _deptOpts=window._depts&&window._depts.length?window._depts.map(d=>`<option>${esc(d.name)}</option>`).join(''):'<option>财务部</option><option>生产部</option><option>采购与供应链部</option><option>质量管理部</option><option>综合管理部</option><option>维修车间</option>';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:4px">入库三步：①选部门 ②选目标库房 ③选物资和数量提交审批（类别自动带出）</div>
    <div style="margin-bottom:8px"><label style="font-size:10px;color:#555;display:block;margin-bottom:3px">🏷️ 归属部门 <span style="color:#e74c3c;font-weight:700">*</span>（这批货是给哪个部门的）</label>
    <select id="rcvDept" style="width:100%;padding:6px;border:1px solid var(--b);border-radius:4px;font-size:11px"><option value="">— 请选择部门 —</option>${_deptOpts}</select></div>
    <div style="margin-bottom:8px;background:#f4f8ff;border:1px solid #d6e4ff;border-radius:6px;padding:6px 8px;display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end">
      <label style="font-size:10px;color:#333">🎯 目标仓库 <span style="color:#e74c3c;font-weight:700">*</span>（必选）<br>
        <select id="rcvWh" style="font-size:10px;padding:4px 6px;border:1px solid var(--b);border-radius:4px;min-width:130px" onchange="rcvFormWhChange()">${_wfl.map(w=>`<option>${esc(w.name)}</option>`).join('')||'<option value="">— 无可选仓库 —</option>'}</select></label>
      <label style="font-size:10px;color:#333">库区<br>
        <select id="rcvZone" style="font-size:10px;padding:4px 6px;border:1px solid var(--b);border-radius:4px;min-width:120px" onchange="rcvFormZoneChange()"></select></label>
      <label style="font-size:10px;color:#333">库位（可选）<br>
        <select id="rcvLoc" style="font-size:10px;padding:4px 6px;border:1px solid var(--b);border-radius:4px;min-width:150px"><option value="">— 不指定货位 —</option></select></label>
      <span style="font-size:9px;color:#888;line-height:1.5">不选库区默认入「待验区」<br>审批通过后计入该仓库/库区/库位</span>
    </div>
    <div style="margin-bottom:8px;background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px">🟠 入库统一按<b>暂估</b>提交：货到发票未到先入账；发票回来后由采购员在入库列表点【🧾发票核对】红冲，自动生成正式入库单。</div>
    <div id="rcvItemList"></div>
    <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="addRcvItem()">+ 添加商品</button>
    <div style="margin-top:8px;border:1px dashed var(--b);border-radius:6px;padding:8px">
      <div style="font-size:10px;color:#555;margin-bottom:4px">📷 验收照片/视频（责任留证：拍外观/铭牌/包装，大件可录开箱视频）</div>
      <input type="file" accept="image/*,video/*,.mp4,.mov" multiple style="font-size:10px;width:100%" onchange="rcvUpAtt(this)">
      <div id="rcvAttList" style="margin-top:4px;font-size:9px;color:#666"></div>
    </div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createRcv()">提交入库审批</button>';
  addRcvItem();
  rcvFormWhChange();   // V11.325 目标仓库→库区→库位 联动初始化
  // 部门下拉异步补全(不影响表单即时显示)
  if(!window._depts||!window._depts.length){
    try{
      const deps=await api('/departments');
      if(deps&&deps.length){
        window._depts=deps;
        const sel=id('rcvDept');
        if(sel){
          const cur=sel.value;
          sel.innerHTML='<option value="">— 请选择部门 —</option>'+deps.map(d=>`<option>${esc(d.name)}</option>`).join('');
          if(cur)sel.value=cur;
        }
      }
    }catch(e){}
  }
}
// V11.249: 入库统一暂估(票后发票核对红冲转正式), 暂估/正式选择已移除
window._rcvIdx=[];
function addRcvItem(){
  const i=window._rcvIdx.length;window._rcvIdx.push(i);
  const box=id('rcvItemList');
  const row=document.createElement('div');
  row.id='rcvRow'+i;
  row.style.cssText='display:flex;gap:4px;margin-bottom:4px;align-items:center';
  row.innerHTML=`
    <input class="fc" style="flex:2;min-width:0" placeholder="物资名称 *" id="rcN${i}" list="invNames" onchange="rcvAutoCat(${i})">
    <input class="fc" style="flex:1.2;min-width:0" placeholder="规格" id="rcS${i}">
    <input class="fc" style="flex:0.8;min-width:0" type="number" placeholder="数量 *" id="rcQ${i}" value="1" oninput="window.calcManualAmt&&window.calcManualAmt()">
    <input class="fc" style="flex:1;min-width:0" type="number" placeholder="含税单价" id="rcP${i}" oninput="window.calcManualAmt&&window.calcManualAmt()">
    <span id="rcCat${i}" style="font-size:8px;color:#1a6bff;background:#e8f0fe;border-radius:3px;padding:1px 4px;display:none"></span>
    <button class="btn btn-o btn-sm" style="flex:0.4;min-width:0;padding:2px 4px" onclick="this.parentElement.remove()">✕</button>`;
  box.appendChild(row);
  if(!id('invNames')){const dl=document.createElement('datalist');dl.id='invNames';document.body.appendChild(dl)}
  api('/inventory').then(inv=>{window._invCat=inv;id('invNames').innerHTML=inv.map(x=>`<option value="${esc(x.item_name)}">`).join('')});
}
// V11.29: 选物资自动带出类别标签(新手友好: 类别不用手动填)
function rcvAutoCat(i){
  const n=id('rcN'+i)?.value||'';
  const catEl=id('rcCat'+i);if(!catEl)return;
  if(!n){catEl.style.display='none';return}
  const inv=(window._invCat||[]).find(x=>x.item_name===n);
  let cat='';
  if(inv&&inv.cat_name)cat=inv.cat_name;
  if(cat){catEl.textContent='📂 '+cat;catEl.style.display='inline'}else{catEl.style.display='none'}
}
async function rcvUpAtt(inp){
  const fs=inp.files||[];
  if(!fs.length)return;
  for(const f of fs){
    const fd=new FormData();fd.append('file',f);
    try{
      const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
      if(up&&up.file_path){window._rcvAtts.push(up.file_path);
        const isImg=/\.(png|jpe?g|gif)$/i.test(up.file_path);
        id('rcvAttList').insertAdjacentHTML('beforeend',`<div style="display:inline-flex;align-items:center;gap:4px;margin:2px 6px 2px 0;background:#f0f4ff;border:1px solid #d0d9f0;border-radius:4px;padding:2px 6px">${isImg?'🖼️':'🎬'} ${esc(up.file_path.split('_').pop().slice(-20))} <span style="cursor:pointer;color:var(--d)" onclick="this.parentElement.remove();window._rcvAtts.splice(window._rcvAtts.indexOf('${up.file_path}'),1)">✕</span></div>`);
      }else alert(up.error||'上传失败');
    }catch(e){alert('上传失败:'+e.message)}
  }
  inp.value='';
}
async function createRcv(){
  const items=window._rcvIdx.map(i=>{
    const n=id('rcN'+i);
    if(!n||!n.value.trim())return null;
    return {item_name:n.value.trim(),spec:id('rcS'+i)?.value||'',unit:'个',
      quantity:parseFloat(id('rcQ'+i)?.value)||0,price:parseFloat(id('rcP'+i)?.value)||0,tax_rate:13};
  }).filter(Boolean);
  if(!items.length){alert('请至少填写一个商品');return}
  // V11.29: 部门必选
  const dept=(id('rcvDept')?.value||'').trim();
  if(!dept){alert('请选择归属部门（这批货是给哪个部门的）');return}
  // V11.325 需求模块二: 目标仓库必填(不选不能提交)
  const _wh=((id('rcvWh')||{}).value||'').trim();
  if(!_wh){alert('请选择本次入库的「目标仓库」（必填，不选不能提交）');return}
  const _zn=((id('rcvZone')||{}).value||'').trim()||'待验区';
  const _loc=((id('rcvLoc')||{}).value||'').trim();
  // V11.249: 入库统一暂估(票后发票核对红冲转正式), 不再选暂估/正式
  const r=await api('/receivings',{method:'POST',body:JSON.stringify({items,attachments:window._rcvAtts||[],dept,is_est:1,warehouse:_wh,zone:_zn,location:_loc})});
  if(r.success){alert(`✅ ${r.receive_no} 已创建（待入库）\n目标库房：${_wh} / ${_zn}${_loc?(' / '+_loc):''}\n请在列表点【📤 提交审批】填写验收数量后送审；审批通过自动增加库存（🟠暂估），发票回来后做【发票核对】红冲转正式`);closeMod();loadReceivings();loadDashboard()}
  else alert(r.error||'提交失败');
}
// V11.325 新建入库单: 库房/库区/库位三级联动
function rcvFormWhChange(){
  const o=window._rcvFormWh||{warehouses:[]};
  const w=(o.warehouses||[]).find(x=>x.name===((id('rcvWh')||{}).value||''))||{zones:[]};
  const zs=w.zones||[];
  const zsel=id('rcvZone');
  if(zsel)zsel.innerHTML=zs.length?zs.map(z=>`<option value="${esc(z.name)}">${esc(z.name)}${z.color_tag=='pending'?'（待验）':z.color_tag=='bad'?'（不合格）':''}</option>`).join(''):'<option value="待验区">待验区</option>';
  rcvFormZoneChange();
}
function rcvFormZoneChange(){
  const o=window._rcvFormWh||{warehouses:[]};
  const w=(o.warehouses||[]).find(x=>x.name===((id('rcvWh')||{}).value||''))||{zones:[]};
  const z=(w.zones||[]).find(x=>x.name===((id('rcvZone')||{}).value||''));
  const ls=(z&&z.locations)||[];
  const lsel=id('rcvLoc');
  if(lsel)lsel.innerHTML='<option value="">— 不指定货位 —</option>'+ls.map(l=>`<option value="${esc(l.name)}">${esc(l.name)}</option>`).join('');
}
// ============ V11.301 库房手工应急入库(货先到、单后到) ============
async function showManualRcvForm(){
  window._rcvAtts=[];
  let meta={limit:2000,warehouses:['主库房'],can:false};
  try{ meta=await api('/receivings/manual-meta'); }catch(e){}
  window._mrsLimit=Number(meta.limit||2000);
  const _deptOpts=(window._depts&&window._depts.length)?window._depts.map(d=>`<option>${esc(d.name)}</option>`).join(''):'<option>综合办</option><option>生产部</option><option>机电部</option>';
  const _whOpts=(meta.warehouses||['主库房']).map(w=>`<option>${esc(w)}</option>`).join('');
  id('dmTitle').textContent='🧰 库房手工应急入库（无采购订单）';
  id('dmBody').innerHTML=`
    <div style="background:#fff8e1;border:1px solid #f0d9a0;color:#8a6d3b;border-radius:6px;padding:6px 10px;font-size:10px;margin-bottom:8px">
      用于<b>货先到、单后到</b>：加急件先到 / 五金耗材月结合同后置 / 中间商送货单滞后 / 大件设备现场直装后补单。<br>
      管控：必须上传<b>送货单 + 货物照片</b>；单据标记「临时手工入库·待补关联」；后期必须补关联采购订单/合同；<b>未补关联禁止付款</b>；全部操作留痕可审计。
    </div>
    <div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap">
      <div style="flex:1;min-width:150px"><div style="font-size:10px;color:#555;margin-bottom:2px">🚚 供应商 *</div><input class="fc" id="mrsSup" style="width:100%" placeholder="送货单位名称"></div>
      <div style="flex:1;min-width:130px"><div style="font-size:10px;color:#555;margin-bottom:2px">🏷️ 归属部门 *</div><select id="mrsDept" style="width:100%;padding:5px;border:1px solid var(--b);border-radius:4px;font-size:11px"><option value="">— 请选择 —</option>${_deptOpts}</select></div>
      <div style="flex:0.8;min-width:110px"><div style="font-size:10px;color:#555;margin-bottom:2px">🏬 库房</div><select id="mrsWh" style="width:100%;padding:5px;border:1px solid var(--b);border-radius:4px;font-size:11px">${_whOpts}</select></div>
    </div>
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:6px;font-size:10px;color:#555;background:#f7f7f7;border:1px dashed var(--b);border-radius:6px;padding:5px 8px">
      <label style="display:flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" id="mrsZero" onchange="mrsZeroToggle()"> 🧰 <b>0 价入库</b>（废旧物资/旧件：单价强制0、不计成本，自动入废旧物资库）</label>
      <label style="display:flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" id="mrsQtyEst"> 🔢 估算数量（无法精确清点，如旧电缆、螺丝估堆）</label>
      <span style="margin-left:6px">货位:</span><input class="fc" id="mrsLoc" style="width:170px" placeholder="如 主库房/A架-2层-3位" title="货位: 库房→货架→层/位, 便于按货位查找与盘点">
    </div>
    <div style="margin-bottom:6px"><div style="font-size:10px;color:#555;margin-bottom:2px">📝 手工入库事由 *（为什么没有采购订单）</div>
      <input class="fc" id="mrsReason" style="width:100%" placeholder="例：加急件上午报、下午到，采购订单未下；五金耗材月结、合同后置"></div>
    <div id="rcvItemList"></div>
    <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="addRcvItem();calcManualAmt()">+ 添加商品</button>
    <div id="mrsAmt" style="margin-top:6px;font-size:10px;color:#555"></div>
    <div style="margin-top:8px;border:1px dashed var(--b);border-radius:6px;padding:8px">
      <div style="font-size:10px;color:#555;margin-bottom:4px">📎 送货单 + 货物照片 *（至少 2 个附件，强制上传）</div>
      <input type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.mp4,.mov" style="font-size:10px;width:100%" onchange="rcvUpAtt(this)">
      <div id="rcvAttList" style="margin-top:4px;font-size:9px;color:#666"></div>
    </div>
    <div id="mrsOver" style="margin-top:6px"></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createManualRcv()">提交（临时手工入库）</button>';
  addRcvItem(); calcManualAmt();
}
function mrsZeroToggle(){
  // V11.304 0 价入库: 库房锁定废旧物资库、单价强制0并置灰
  const z=!!(id('mrsZero')&&id('mrsZero').checked), wh=id('mrsWh');
  if(wh){
    if(z){
      if(![...wh.options].some(o=>o.value=='废旧物资库'))wh.add(new Option('废旧物资库','废旧物资库'));
      wh.value='废旧物资库'; wh.disabled=true;
    }else wh.disabled=false;
  }
  (window._rcvIdx||[]).forEach(i=>{const p=id('rcP'+i); if(p){ if(z)p.value=0; p.readOnly=!!z; p.style.background=z?'#f0f0f0':''; }});
  calcManualAmt();
}
function calcManualAmt(){
  let t=0;
  (window._rcvIdx||[]).forEach(i=>{ const q=parseFloat(id('rcQ'+i)?.value)||0, pr=parseFloat(id('rcP'+i)?.value)||0; t+=q*pr; });
  const _z=!!(id('mrsZero')&&id('mrsZero').checked);
  const lim=Number(window._mrsLimit||2000), over=(! _z)&&t>lim;
  if(id('mrsAmt')) id('mrsAmt').innerHTML=_z
    ? '<b>0 价入库</b>：仅登记数量，不计入库存成本（不受金额上限约束，自动入废旧物资库）'
    : `货款合计 <b>¥${t.toFixed(2)}</b>（金额上限 ¥${lim.toFixed(2)}${over?'，<span style="color:#c62828">已超限，需领导确认</span>':''}）`;
  if(id('mrsOver')) id('mrsOver').innerHTML=over?`<div style="font-size:10px;color:#c62828;background:#ffebee;border:1px solid #ffcdd2;border-radius:6px;padding:6px 10px">⚠️ 超过金额上限 ¥${lim.toFixed(2)}，需填写确认领导姓名（全程留痕）：<input class="fc" id="mrsOkBy" style="width:55%;margin-left:6px" placeholder="例：邢果"></div>`:'';
}
async function createManualRcv(){
  const sup=(id('mrsSup')?.value||'').trim();
  const dept=(id('mrsDept')?.value||'').trim();
  const reason=(id('mrsReason')?.value||'').trim();
  if(!sup){alert('请填写供应商名称');return}
  if(!dept){alert('请选择归属部门');return}
  if(!reason){alert('请填写手工入库事由');return}
  const items=(window._rcvIdx||[]).map(i=>{const n=id('rcN'+i); if(!n||!n.value.trim())return null;
    return {item_name:n.value.trim(),spec:id('rcS'+i)?.value||'',unit:'个',quantity:parseFloat(id('rcQ'+i)?.value)||0,price:parseFloat(id('rcP'+i)?.value)||0,tax_rate:13};}).filter(Boolean);
  if(!items.length){alert('请至少填写一个商品');return}
  if((window._rcvAtts||[]).length<2){alert('手工应急入库必须上传送货单 + 货物照片（至少 2 个附件）');return}
  const zero=!!(id('mrsZero')&&id('mrsZero').checked), qest=!!(id('mrsQtyEst')&&id('mrsQtyEst').checked);
  if(zero){ items.forEach(x=>{x.price=0;x.tax_rate=0}); }
  const body={manual:true,manual_supplier:sup,manual_reason:reason,items,attachments:window._rcvAtts||[],dept,warehouse:id('mrsWh')?.value||'主库房',is_est:1,zero_price:zero,qty_est:qest,location:(id('mrsLoc')?.value||'').trim()};
  const ok=id('mrsOkBy'); if(ok&&ok.value.trim())body.leader_confirm_name=ok.value.trim();
  const r=await api('/receivings',{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ '+r.message);closeMod();loadReceivings();loadDashboard()}
  else alert(r.error||'提交失败');
}
async function showLinkOrder(rid,sup){
  let orders=[]; try{ orders=await api('/orders'); }catch(e){}
  const list=(orders||[]).filter(o=>!['已作废','已取消'].includes(o.status));
  if(!list.length){alert('系统内没有可关联的采购订单');return}
  const opts=list.map(o=>`<option value="${o.id}">${esc(o.order_no)} | ${esc(o.supplier||'')} | ${esc(o.item_name||'')} | ¥${o.total_amount||0}</option>`).join('');
  id('dmTitle').textContent='🔗 补关联采购订单（手工应急入库）';
  id('dmBody').innerHTML=`<div style="font-size:11px;color:#555;margin-bottom:6px">该单为<b>临时手工入库</b>（供应商：${esc(sup||'—')}）。选择对应采购订单补全溯源链，补全后该供应商付款拦截解除。</div>
    <select id="lnkOrder" style="width:100%;padding:6px;border:1px solid var(--b);border-radius:4px;font-size:11px">${opts}</select>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doLinkOrder('+rid+')">确认补关联</button>';
  id('detailModal').classList.add('show');
}
async function doLinkOrder(rid){
  const oid=id('lnkOrder')?.value;
  if(!oid){alert('请选择采购订单');return}
  const r=await api(`/receivings/${rid}/link-order`,{method:'POST',body:JSON.stringify({order_id:parseInt(oid,10)})});
  if(r.success){alert('✅ '+r.message);closeMod();loadReceivings()} else alert(r.error||'补关联失败');
}
// ============ V11.306 库存统计报表(需求模块六.1) ============
async function showStockReport(kind){
  window._srKind=kind;
  const isInout=kind=='inout', isScrap=kind=='scrap';
  const q='period='+((id('srPeriod')||{}).value||'month')+'&group='+((id('srGroup')||{}).value||'dept')+'&from='+((id('srFrom')||{}).value||'')+'&to='+((id('srTo')||{}).value||'')+'&wh='+encodeURIComponent((id('srWh')||{}).value||'');

  fillWhSelect('srWh');
  const path = isInout?'/reports/inout-stat?'+q : (isScrap?'/reports/scrap-stat':'/reports/issue-stat?'+q);
  const r=await api(path);
  if(!r||r.error){alert((r&&r.error)||'加载失败');return}
  const rows=r.rows||[];
  let head='', body='';
  if(isInout){ head='<th>期间</th><th>入库数量</th><th>入库金额</th><th>出库数量</th><th>出库金额</th><th>净变动</th>';
    body=rows.map(x=>`<tr><td><b>${esc(x.period)}</b></td><td>${x.in_qty}</td><td>¥${(x.in_amt||0).toFixed(2)}</td><td>${x.out_qty}</td><td>¥${(x.out_amt||0).toFixed(2)}</td><td>${x.net_qty}</td></tr>`).join(''); }
  else if(isScrap){ head='<th>物资</th><th>规格</th><th>库房</th><th>累计入库</th><th>累计出库</th><th>当前结存</th>';
    body=rows.map(x=>`<tr><td>${esc(x.item_name)}</td><td>${esc(x.spec||'')}</td><td>${esc(x.warehouse||'')}</td><td>${x.in_qty}${esc(x.unit||'')}</td><td>${x.out_qty}${esc(x.unit||'')}</td><td><b>${x.stock}</b>${esc(x.unit||'')}</td></tr>`).join(''); }
  else { const g=((id('srGroup')||{}).value||'dept');
    head='<th>'+(g=='receiver'?'领用人':'部门')+'</th><th>物资</th><th>规格</th><th>数量</th><th>笔数</th><th>最近领用</th>';
    body=rows.map(x=>`<tr><td><b>${esc(x.recv||x.dept||'')}</b></td><td>${esc(x.item_name)}</td><td>${esc(x.spec||'')}</td><td>${x.qty}${esc(x.unit||'')}</td><td>${x.cnt}</td><td style="font-size:9px">${esc((x.last_at||'').slice(0,16))}</td></tr>`).join(''); }
  const titleMap={inout:'📊 出入库统计报表',issue:'👤 领用统计报表',scrap:'🧰 废旧物资报表'};
  id('dmTitle').textContent=titleMap[kind];
  const exUrl='/api/reports/stat-export?kind='+kind+'&'+q;   // V11.323 q 已含 wh(库房)
  id('dmBody').innerHTML=`
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:10px;margin-bottom:6px">
      ${isInout?`<span>统计周期:</span><select id="srPeriod" onchange="showStockReport('${kind}')" style="font-size:10px;padding:2px 4px"><option value="month"${((id('srPeriod')||{}).value||'month')=='month'?' selected':''}>按月度</option><option value="quarter">按季度</option><option value="year">按年度</option></select>`:''}
      ${!isInout&&!isScrap?`<span>分组:</span><select id="srGroup" onchange="showStockReport('${kind}')" style="font-size:10px;padding:2px 4px"><option value="dept">按部门</option><option value="receiver"${((id('srGroup')||{}).value||'')=='receiver'?' selected':''}>按领用人</option></select>`:''}
      ${isScrap?'' : `<span>起:</span><input type="date" id="srFrom" onchange="showStockReport('${kind}')" style="font-size:10px;padding:2px" value="${(id('srFrom')||{}).value||''}"><span>止:</span><input type="date" id="srTo" onchange="showStockReport('${kind}')" style="font-size:10px;padding:2px" value="${(id('srTo')||{}).value||''}`}
      <button class="btn btn-o btn-sm" onclick="showStockReport('${kind}')">🔄 刷新</button>
      <button class="btn btn-p btn-sm" onclick="window.open('${exUrl}','_blank')">⬇️ 导出 Excel</button>
      <span style="color:#999">${esc(r.note||'')}</span>
    </div>
    <div style="max-height:340px;overflow:auto"><table style="width:100%;font-size:10px;border-collapse:collapse" border="1">
      <tr style="background:#f5f5f5">${head}</tr>${body||'<tr><td colspan="6" style="color:#999">暂无数据</td></tr>'}</table></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
}
async function showManualRecon(){
  // V11.306 对账增强: 超期天数 + 供应商/部门筛选
  const _qd=(id('rcDays')?.value||'7'), _qs=(id('rcSup')?.value||''), _qdp=(id('rcDept')?.value||'');
  const r=await api('/receivings/manual-recon?days='+encodeURIComponent(_qd)+'&supplier='+encodeURIComponent(_qs)+'&dept='+encodeURIComponent(_qdp));
  if(!r||r.error){alert((r&&r.error)||'加载失败');return}
  const rowsA=(r.in_no_order||[]).map(x=>`<tr><td><b>${esc(x.receive_no)}</b></td><td>${esc(x.manual_supplier||'')}</td><td>${esc(x.item_name||'')} ${x.quantity||0}${esc(x.unit||'')}</td><td>${esc(x.dept||'')}</td><td>${esc(x.manual_reason||'')}</td><td>${esc(x.manual_ok_by||'—')}</td><td>${(x.received_at||x.created_at||'').slice(0,16)}</td><td>${x.overdue?'<b style="color:#c62828">'+x.over_days+'天</b>':(x.over_days||0)+'天'}</td><td>${x.status=='已入库'?`<button class="lnk" style="color:var(--p);font-weight:600" onclick="closeMod();showLinkOrder(${x.id},'${esc(x.manual_supplier||'')}')">🔗 补关联</button>`:'<span style="color:#999">待入库</span>'}</td></tr>`).join('');
  const rowsB=(r.order_no_recv||[]).map(x=>`<tr><td><b>${esc(x.order_no)}</b></td><td>${esc(x.supplier||'')}</td><td>${esc(x.item_name||'')} ${x.quantity||0}</td><td>${esc(x.status||'')}</td><td>${(x.created_at||'').slice(0,10)}</td><td>${x.overdue?'<b style="color:#c62828">'+x.over_days+'天</b>':(x.over_days||0)+'天'}</td><td><button class="lnk" onclick="closeMod();showOrder(${x.id})">查看订单</button></td></tr>`).join('');
  const _d=((id('rcDays')||{}).value||'7'), _sup=((id('rcSup')||{}).value||''), _dept=((id('rcDept')||{}).value||'');
  id('dmTitle').textContent='📋 采购—库存对账（手工入库 / 待入库订单）';
  id('dmBody').innerHTML=`
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:10px;margin-bottom:6px">
      <span>超期阈值(天):</span><input class="fc" id="rcDays" style="width:50px" value="${esc(_qd)}">
      <span>供应商:</span><input class="fc" id="rcSup" style="width:110px" value="${esc(_qs)}" placeholder="可留空">
      <span>部门:</span><input class="fc" id="rcDept" style="width:80px" value="${esc(_qdp)}" placeholder="可留空">
      <button class="btn btn-o btn-sm" onclick="showManualRecon()">🔄 查询</button>
      <span style="color:#c62828">超期 <b>${r.overdue_count||0}</b> 单</span>
    </div>
    <div style="font-size:10px;color:#666;margin-bottom:6px">采购与库房定期核对两类差异：①库房已入库但无采购订单/合同（临时手工入库待补关联）②有采购订单但库房无入库。单号/订单可点开查看。</div>
    <div style="font-weight:700;font-size:11px;color:#c62828;margin:6px 0 4px">① 库房已入库·无采购订单/合同：${(r.in_no_order||[]).length} 单</div>
    <div style="max-height:220px;overflow:auto"><table style="width:100%;font-size:10px;border-collapse:collapse" border="1"><tr style="background:#f5f5f5"><th>入库单</th><th>供应商</th><th>物资/数量</th><th>部门</th><th>事由</th><th>超限确认</th><th>时间</th><th>超期</th><th>操作</th></tr>${rowsA||'<tr><td colspan="8" style="color:#999">无（全部已补关联）</td></tr>'}</table></div>
    <div style="font-weight:700;font-size:11px;color:#b08900;margin:10px 0 4px">② 有采购订单·库房无入库：${(r.order_no_recv||[]).length} 单</div>
    <div style="max-height:200px;overflow:auto"><table style="width:100%;font-size:10px;border-collapse:collapse" border="1"><tr style="background:#f5f5f5"><th>订单号</th><th>供应商</th><th>物资/数量</th><th>订单状态</th><th>下单日期</th><th>超期</th><th>操作</th></tr>${rowsB||'<tr><td colspan="5" style="color:#999">无</td></tr>'}</table></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
}
async function voidRcv(id){
  if(!confirm('确认作废该入库单？已入库单据作废将回滚库存'))return;
  const r=await api(`/receivings/${id}/void`,{method:'POST',body:'{}'});
  if(r.success){alert(r.message);loadReceivings();loadDashboard()}else alert(r.error||'作废失败');
}
async function confirmArrived(rid){
  // V11.37: 到货提醒单确认到货 → 状态待入库→入库中, 然后走验收
  // V11.206: 到货时询问是否需要集体验收(大型设备/关键物资/维修返回件 → 专项验收审批后才入库)
  window._rcvSubmitting=0;
  id('dmTitle').textContent='✅ 确认到货 · 是否集体验收';
  id('dmBody').innerHTML=`
    <div style="font-size:11px;line-height:1.8">
      <p style="color:#666;margin-bottom:8px">货已到库房？确认后即可进入验收。此批物资是否需要<b>集体验收</b>？</p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px;margin-bottom:8px">
        <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer">
          <input type="radio" name="rcvCollect" value="0" checked style="margin-top:2px">
          <div><b>常规验收</b><div style="font-size:9px;color:#999">计划提报人/采购/库房确认后直接入库（普通物资）</div></div>
        </label>
        <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;margin-top:8px">
          <input type="radio" name="rcvCollect" value="1">
          <div><b>👥 集体验收</b><div style="font-size:9px;color:#999">大型设备/关键物资/维修返回件 → 推送相关领导（可在系统设置改审批人）专项验收签字，完成后才入库</div></div>
        </label>
      </div>
      <p style="font-size:9px;color:#e65100;background:#fff3e0;padding:6px 8px;border-radius:4px">⚠️ 维修返回物件请重点做<b>性能验收</b>（不能只看外观），建议选择集体验收。</p>
    </div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button>
    <button class="btn btn-p" onclick="doConfirmArrived(${rid})">✅ 确认到货</button>`;
  id('detailModal').classList.add('show');
}
async function doConfirmArrived(rid){
  if(window._rcvSubmitting)return;window._rcvSubmitting=1;
  const collect=document.querySelector('input[name="rcvCollect"]:checked')?.value==='1'?1:0;
  const r=await api(`/receivings/${rid}/arrived`,{method:'POST',body:JSON.stringify({collect_accept:collect})});
  if(r.success){
    if(collect)alert('✅ 已确认到货并标记集体验收，已推送审批，通过后可提交入库验收');
    else alert('✅ 已确认到货，可提交验收入库');
    closeMod();loadReceivings();
  }else alert(r.error||'操作失败');
  window._rcvSubmitting=0;
}
async function completeRcv(rid,defQty,orderId){
  // V8.1: 批量验收 — 明细按行确认验收数量(支持同名不同规格), 逐行提交
  // 注意: 参数名不能用 id (会遮蔽全局 id() 函数导致弹窗打不开 — 历史bug)
  let od=null, rcvItems=null;
  if(orderId){try{const d=await api(`/orders/${orderId}`);od=d}catch(e){}}
  if(!od||!od.items||od.items.length<=1){
    // 从入库单接口取明细(兜底: 订单接口失败/无明细时)
    try{const rs=(await api('/receivings')).find(x=>x.id===rid);rcvItems=rs&&rs.items?rs.items:null}catch(e){}
    if(!rcvItems||rcvItems.length<=1){
      // V11.198b: 手动选择入库类型(暂估/正式) + 验收数量 — 不预设默认
      window._rcvSubmitting=0;
      id('dmTitle').textContent='📦 提交验收入库';
      id('dmBody').innerHTML=`
        <div style="background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px;margin-bottom:8px">🟠 入库统一按<b>暂估</b>提交：货到发票未到先入账；发票回来后由采购员在入库列表点【🧾发票核对】红冲，自动生成正式入库单。</div>
        <div class="fg"><label class="fl2">验收合格数量 *</label><input class="fc" id="rcvQty0" type="number" min="1" step="1" value="${defQty||''}" placeholder="实际验收数量"></div>`;
      id('detailModal').classList.add('show');
      id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="submitSingleRcv(${rid})">✅ 确认提交审批</button>`;
      return;
    }
  }
  const items = od&&od.items&&od.items.length>1 ? od.items : rcvItems;
  id('dmTitle').textContent='📦 批量验收入库';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:4px">订单 ${od?esc(od.order.order_no):''} 共 ${items.length} 项商品，逐项确认验收数量（默认全部合格），确认后提交审批，审批通过自动转入库存</div>
    <div style="margin-bottom:6px;background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:5px 10px;font-size:9.5px">🟠 本单统一按<b>暂估</b>提交：货到票未到先入账；发票回来后由采购员做【🧾发票核对】红冲，自动生成正式入库单。</div>
    <table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>订单数量</th><th>验收数量</th></tr></thead>
    <tbody>${items.map((it,i)=>`<tr><td>${esc(it.item_name)}</td><td>${esc(it.spec||'')}</td><td>${it.quantity}${esc(it.unit||'')}</td><td><input type="number" style="width:70px;padding:2px 4px;border:1px solid var(--b);border-radius:3px" id="rcvQ${i}" value="${it.quantity}"></td></tr>`).join('')}</tbody></table>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="submitBatchRcv(${rid},${items.length})">✅ 确认提交审批</button>`;
}
async function submitSingleRcv(rid){
  const q=parseFloat(id('rcvQty0')?.value||'0');
  if(!q||q<=0){alert('请填写验收合格数量');return}
  // V11.249: 入库统一暂估
  const r=await api(`/receivings/${rid}/complete`,{method:'POST',body:JSON.stringify({qualified_qty:q,is_est:1})});
  if(r.success)alert('✅ 已提交验收入库审批（🟠暂估），发票回来后请做【发票核对】红冲转正式；审批通过后自动增加库存');else alert(r.error||'入库失败');
  loadReceivings();loadOrders();loadInventory();
}
async function submitBatchRcv(rid,n){
  const items=[];
  for(let i=0;i<n;i++){
    const inp=id('rcvQ'+i);if(!inp)continue;
    items.push({quantity:parseFloat(inp.value)||0});
  }
  if(!items.length||items.every(x=>!x.quantity)){alert('请至少填写一项验收数量');return}
  // V11.249: 入库统一暂估
  const r=await api(`/receivings/${rid}/complete`,{method:'POST',body:JSON.stringify({items,is_est:1})});
  if(r.success){alert(`✅ ${r.message||'批量入库完成'}（🟠暂估），发票回来后请做【发票核对】红冲转正式`);closeMod();loadReceivings();loadDashboard()}
  else alert(r.error||'入库失败');
}
// V11.202 分批验收: 订单新增验收批次弹窗(每行填本批数量 + 独立选暂估/正式)
async function showRcvBatchForm(oid){
  if(__guardOpen('rcvb:'+oid))return;
  id('dmTitle').textContent='📦 新增验收批次';
  id('dmBody').innerHTML='<div class="loading">加载中...</div>';
  id('detailModal').classList.add('show');
  let d;
  try{d=await api(`/orders/${oid}`)}catch(e){id('dmBody').innerHTML='<div style="padding:20px;text-align:center;color:#c0392b">⚠️ 加载失败，请重试 <button class="btn btn-p btn-sm" onclick="showRcvBatchForm('+oid+')">重试</button></div>';return}
  const st=d.rcv_stats;
  if(!st||st.pending<=0.001){alert('该订单已全部验收完成，无需新增批次');closeMod();return}
  const pl=st.per_line&&st.per_line.length?st.per_line:[{item_name:d.order.item_name,spec:'',unit:d.order.unit||'个',order_qty:st.order_total,accepted:st.accepted,remaining:st.pending}];
  const canBatch=pl.some(x=>x.remaining>0.001);
  if(!canBatch){alert('无待验收余量，不能新增批次');closeMod();return}
  id('dmTitle').textContent=`📦 新增验收批次 · ${esc(d.order.order_no)}`;
  // V11.325 需求模块二: 本次入库「目标仓库」必填 + 库区/库位可选(取自三级库房主数据, 停用节点不展示)
  let _whOpts={warehouses:[],default_zone:'待验区'};
  try{_whOpts=await api('/warehouse/options',{noCache:true});}catch(e){}
  window._rcvBatchWh=_whOpts||{warehouses:[]};
  const _whList=(window._rcvBatchWh.warehouses||[]);
  id('dmBody').innerHTML=`
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;align-items:flex-end;background:#f4f8ff;border:1px solid #d6e4ff;border-radius:6px;padding:6px 8px">
      <label style="font-size:10px;color:#333">🎯 目标仓库 <span style="color:#e74c3c;font-weight:700">*</span>（必选）<br>
        <select id="bqWh" style="font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px;min-width:130px" onchange="rcvBatchWhChange()">${_whList.map(w=>`<option>${esc(w.name)}</option>`).join('')||'<option value="">— 无可选仓库 —</option>'}</select></label>
      <label style="font-size:10px;color:#333">库区<br>
        <select id="bqZone" style="font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px;min-width:120px" onchange="rcvBatchZoneChange()"></select></label>
      <label style="font-size:10px;color:#333">库位（可选）<br>
        <select id="bqLoc" style="font-size:10px;padding:3px 6px;border:1px solid var(--b);border-radius:4px;min-width:150px"><option value="">— 不指定货位 —</option></select></label>
      <span style="font-size:9px;color:#888;line-height:1.5">每一批次可单独指定库房；库区不选默认入「待验区」<br>审批通过后，本批数量计入该仓库/库区/库位</span>
    </div>
    <div style="font-size:9px;color:#666;margin-bottom:6px">订单订 <b>${st.order_total}</b> 件，已验收入库 <b>${st.accepted}</b> 件，本批可验 <b>${st.pending}</b> 件。逐行填写本批到货验收数量（本批统一按暂估提交）。每批独立走审批，审批通过后才增加库存；未验完的数量继续挂在待验收待定。</div>
    <div style="margin-bottom:8px;background:#e8f4ff;border:1px solid #b8d8f5;color:#1a4b8f;border-radius:6px;padding:6px 10px;font-size:10px">💡 <b>注意：本批数量已默认填成"剩余待验收的全部数量"</b>。如果这次只到了一部分，请<b>手工改成实际到货数量</b>（提交前系统会再让你确认一次）。</div>
    <div style="margin-bottom:8px;background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px">🟠 入库统一按<b>暂估</b>提交：货到发票未到先入账；发票回来后由采购员在入库列表点【🧾发票核对】红冲，自动生成正式入库单。</div>
    <table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>订单数量</th><th>已验收</th><th>待验收待定</th><th>本批验收数量</th></tr></thead>
    <tbody>${pl.map((x,i)=>`<tr><td>${esc(x.item_name)}</td><td>${esc(x.spec||'')}</td><td>${x.order_qty}</td><td>${x.accepted}</td><td><b style="color:${x.remaining>0?'#e65100':'#2e7d32'}">${x.remaining}</b></td><td><input type="number" style="width:76px;padding:2px 4px;border:1px solid var(--b);border-radius:3px" id="bq${i}" value="${x.remaining>0?x.remaining:''}" min="0" step="any" ${x.remaining<=0?'disabled':''}></td></tr>`).join('')}</tbody></table>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="submitRcvBatch(${oid},${pl.length})">✅ 提交本批审批</button>`;
  rcvBatchWhChange();   // V11.325 目标仓库→库区→库位 三级联动初始化
}
// V11.325 库房/库区/库位三级联动(入库表单通用)
function rcvBatchWhChange(){
  const o=window._rcvBatchWh||{warehouses:[]};
  const w=(o.warehouses||[]).find(x=>x.name===((id('bqWh')||{}).value||''))||{zones:[]};
  const zs=w.zones||[];
  const zsel=id('bqZone');
  if(zsel)zsel.innerHTML=zs.length?zs.map(z=>`<option value="${esc(z.name)}">${esc(z.name)}${z.color_tag=='pending'?'（待验）':z.color_tag=='bad'?'（不合格）':''}</option>`).join(''):'<option value="待验区">待验区</option>';
  rcvBatchZoneChange();
}
function rcvBatchZoneChange(){
  const o=window._rcvBatchWh||{warehouses:[]};
  const w=(o.warehouses||[]).find(x=>x.name===((id('bqWh')||{}).value||''))||{zones:[]};
  const z=(w.zones||[]).find(x=>x.name===((id('bqZone')||{}).value||''));
  const ls=(z&&z.locations)||[];
  const lsel=id('bqLoc');
  if(lsel)lsel.innerHTML='<option value="">— 不指定货位 —</option>'+ls.map(l=>`<option value="${esc(l.name)}">${esc(l.name)}</option>`).join('');
}
async function submitRcvBatch(oid,n){
  const items=[];
  for(let i=0;i<n;i++){
    const inp=id('bq'+i);if(!inp)continue;
    const q=parseFloat(inp.value)||0;
    items.push({quantity:q});
  }
  if(!items.some(x=>x.quantity>0)){alert('请至少填写一行本批验收数量');return}
  // V11.325 需求模块二: 目标仓库必填校验(不选不能提交)
  const _bwh=((id('bqWh')||{}).value||'').trim();
  if(!_bwh){alert('请先选择本次入库的「目标仓库」（必填，不选不能提交）');return}
  const _bzn=((id('bqZone')||{}).value||'').trim()||'待验区';
  const _bloc=((id('bqLoc')||{}).value||'').trim();
  // V11.325 需求模块一: 提交前二次确认(含"超出剩余待入库量"拦截提示)
  try{
    const _d2=await api(`/orders/${oid}`);
    const _pl=(_d2.rcv_stats&&_d2.rcv_stats.per_line)||[];
    let _txt='', _sum=0, _over=[];
    items.forEach((x,i)=>{
      _sum+=x.quantity;
      const _nm=(_pl[i]&&_pl[i].item_name)||('第'+(i+1)+'行');
      const _rm=(_pl[i]&&_pl[i].remaining)||0;
      if(x.quantity>_rm+1e-9)_over.push(_nm+'：本次 '+x.quantity+' > 剩余待入库 '+_rm);
      _txt+='  · '+_nm+'：本批 '+x.quantity+(x.quantity===_rm?'（=剩余全部）':'（剩余 '+_rm+'）')+'\n';
    });
    if(_over.length){alert('⛔ 本次入库数量超出剩余待入库数量，已被拦截：\n\n'+_over.join('\n')+'\n\n请修正本次到货数量后再提交。');return}
    if(_pl.length&&_pl.reduce((s,x)=>s+Number(x.remaining||0),0)+1e-9<_sum){alert('⛔ 本批合计 '+_sum+' 件，超出该订单剩余待入库合计，已被拦截。请修正后再提交。');return}
    if(!confirm('请确认本批验收数量：\n'+_txt+'\n合计 '+_sum+' 件，入库库房：'+_bwh+' / '+_bzn+(_bloc?(' / '+_bloc):'')+'\n提交后本批独立走审批。\n\n如只到货一部分，请点"取消"回去修改。')) return;
  }catch(e){ if(!confirm('确认提交本批验收？')) return; }
  // V11.249: 入库统一暂估
  const r=await api(`/orders/${oid}/receiving-batch`,{method:'POST',body:JSON.stringify({items,is_est:1,warehouse:_bwh,zone:_bzn,location:_bloc})});
  if(r.success){alert('✅ '+r.message+'（🟠暂估）\n入库库房：'+_bwh+' / '+_bzn+(_bloc?(' / '+_bloc):''));closeMod();loadOrders();loadReceivings();loadDashboard()}
  else alert('⛔ '+(r.error||'提交失败'));
}
async function loadCredits(){const c=await api('/credits');const _ctb=id('creditsTable');if(!_ctb)return;_ctb.innerHTML=groupRnder(c, r=>r.created_at,['编号','内容','金额','状态','驳回'],r=>`<td><b>${esc(r.credit_no)}</b></td><td>${esc(r.item_name)}</td><td>¥${(r.amount||0).toFixed(0)}</td><td>${tag(r.status)}</td>${rejCell(r)}`)}
async function loadPayments(){const p=await api('/payments');id('paymentsTable').innerHTML=groupRnder(p, r=>r.created_at,['编号','类型','金额','状态','驳回','操作'],r=>`<td><b>${esc(r.payment_no)}</b></td><td>${esc(r.payment_type)}</td><td>¥${(r.amount||0).toFixed(0)}</td><td>${tag(r.status)}</td>${rejCell(r)}<td>${r.status=='已通过'?`<button class="lnk" style="color:var(--s)" onclick="doPay(${r.id})">付款</button>`:''} ${(r.status=='待审批'||r.status=='已驳回'||r.status=='草稿')?`<button class="lnk" style="color:var(--d)" onclick="delDoc('payment',${r.id},'付款单')">🗑️删除</button>`:''}</td>`)}
async function doPay(id){if(!confirm('确认付款?'))return;await api(`/payments/${id}/pay`,{method:'POST',body:JSON.stringify({})});loadPayments()}
let invSortKey='id',invSortDir=1;
function invFilterCat(){
  const cat=id('invCatFilter').value;
  loadInventory(cat);
}
function invSort(k){
  if(invSortKey==k)invSortDir=-invSortDir;else{invSortKey=k;invSortDir=1}
  loadInventory(id('invCatFilter').value);
}
function exportInventory(){
  const cat=id('invCatFilter').value;
  window.open('/api/export?type=inventory'+(cat?'&cat='+encodeURIComponent(cat):''),'_blank');
}
// ============ V11.312 老库存 Excel 批量导入(需求模块四.3) ============
function showInvImport(){
  id('dmTitle').textContent='⬆️ 老库存 Excel 批量导入（期初建账）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#555;margin-bottom:8px">用于系统上线前把线下老库存一次导入。流程：<b>下载模板 → 按列填好 → 上传</b>。
      导入成功后系统自动生成一张<b>期初建账入库单</b>（可在入库验收页查到）并计入库存；<b>错误行会逐行提示原因，不影响其他行的导入</b>。</div>
    <div style="margin-bottom:6px"><button class="btn btn-o btn-sm" onclick="window.open('/api/inventory/import-template','_blank')">📄 下载导入模板</button></div>
    <input type="file" id="invImpFile" accept=".xlsx,.xls,.xml" style="font-size:10px">
    <div style="font-size:9px;color:#999;margin-top:6px">模板列序与现有台账《库存明细》完全一致：品名*、规格、批号、供应商、进价、单位、数量*、库存量、进价金额、售价、金额、最低限价、品牌、分类、条码、入库日期、仓库、货位。老表可直接另存/粘贴后上传；「品名、数量」必填，进价留空但填了「进价金额」时系统按 金额÷数量 折算；品牌/分类/条码写进备注留痕；示例行(含"示例")自动跳过；废旧/旧件按 0 价录入。<b>支持直接上传系统导出的 XML 版 .xls</b>（如现有《库存明细》台账，无需另存）；Excel 2003 二进制 .xls 请先另存为 .xlsx。</div>
    <div id="invImpResult" style="margin-top:8px;font-size:10px"></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button><button class="btn btn-p" onclick="doInvImport(this)">开始导入</button>';
  id('detailModal').classList.add('show');
}
async function doInvImport(btn){
  const f=id('invImpFile')?.files?.[0];
  if(!f){alert('请先选择要导入的 Excel 文件(.xlsx/.xls)');return}
  if(btn){btn.disabled=true;btn.textContent='导入中...'}
  const fd=new FormData(); fd.append('file',f);
  try{
    const resp=await fetch('/api/inventory/import',{method:'POST',body:fd});
    const r=await resp.json();
    let h='';
    if(r.success){
      h='<div style="color:#2e7d32;font-weight:700">✅ '+(r.message||'')+'</div>';
      if((r.fail||[]).length)h+='<div style="color:#c62828;margin-top:4px">失败行：'+r.fail.map(x=>'第'+x.row+'行 '+esc(x.reason)).join('；')+'</div>';
      loadInventory(id('invCatFilter')?.value||'');
    }else{
      h='<div style="color:#c62828;font-weight:700">❌ '+esc(r.error||'导入失败')+'</div>';
      if((r.fail||[]).length)h+='<div style="color:#c62828;margin-top:4px">'+r.fail.map(x=>'第'+x.row+'行 '+esc(x.reason)).join('；')+'</div>';
    }
    if(id('invImpResult'))id('invImpResult').innerHTML=h;
  }catch(e){ alert('❌ 上传失败: '+e); }
  if(btn){btn.disabled=false;btn.textContent='开始导入'}
}
// ============ V11.314 库房调拨 + 多库房总览(需求模块四.5) ============
async function showTransfer(){
  const inv=await api('/inventory');
  const locs=await api('/inventory/locations').catch(()=>({warehouses:[]}));
  const whs=(locs||{}).warehouses||[];
  const names=[...new Set((inv||[]).map(x=>x.item_name).filter(Boolean))];
  window._trInv=inv||[];
  id('dmTitle').textContent='🔁 库房调拨（库房之间转移库存）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#555;margin-bottom:6px">把物资从一个库房调到另一个库房：调出库房按批次（先进先出或指定批次）扣减，调入库房按原单价、批次、货位登记，两个库房各留一条流水，可追溯。</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10px">
      <label>物资名称*<input class="fc" id="trName" list="trNameList" style="width:100%"><datalist id="trNameList">${names.map(n=>`<option value="${esc(n)}">`).join('')}</datalist></label>
      <label>规格型号<input class="fc" id="trSpec" style="width:100%"></label>
      <label>数量*<input class="fc" id="trQty" type="number" min="1" style="width:100%"></label>
      <label>单位<input class="fc" id="trUnit" style="width:100%" value="个"></label>
      <label>调出库房*<select class="fc" id="trFrom" style="width:100%">${whs.map(w=>`<option>${esc(w)}</option>`).join('')}</select></label>
      <label>调入库房*<select class="fc" id="trTo" style="width:100%">${whs.map(w=>`<option>${esc(w)}</option>`).join('')}</select></label>
      <label>调入货位<input class="fc" id="trLoc" style="width:100%" placeholder="如 生活库/B架-1层"></label>
      <label>调拨原因<input class="fc" id="trReason" style="width:100%" placeholder="如 生产领用转生活库"></label>
    </div>
    <div id="trSrc" style="font-size:9px;color:#666;margin-top:6px"></div>`;
  const _chk=()=>{ const n=(id('trName')||{}).value||'', sp=(id('trSpec')||{}).value||'', f=(id('trFrom')||{}).value||'';
    const s=(window._trInv||[]).filter(x=>x.item_name===n&&(!sp||(x.spec||'')===sp)&&(x.warehouse||'')===f).reduce((a,b)=>a+Number(b.quantity||0),0);
    if(id('trSrc'))id('trSrc').innerHTML=n?`调出库房「${esc(f)}」结存：<b>${s}</b>`:''; };
  ['trName','trSpec','trFrom'].forEach(x=>{const el=id(x); if(el)el.addEventListener('input',_chk); if(el)el.addEventListener('change',_chk);});
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doTransfer()">确认调拨</button>';
  id('detailModal').classList.add('show');
}
async function doTransfer(){
  const body={item_name:(id('trName')||{}).value||'',spec:(id('trSpec')||{}).value||'',quantity:(id('trQty')||{}).value||0,
    unit:(id('trUnit')||{}).value||'个',from_wh:(id('trFrom')||{}).value||'',to_wh:(id('trTo')||{}).value||'',
    to_location:(id('trLoc')||{}).value||'',reason:(id('trReason')||{}).value||''};
  const r=await api('/transfers',{method:'POST',body:JSON.stringify(body)});
  if(r&&r.success){ alert('✅ '+r.message); closeMod(); loadInventory(id('invCatFilter')?.value||''); }
  else alert('❌ '+((r&&r.error)||'调拨失败'));
}
async function showWhOverview(){
  const r=await api('/warehouse/overview');
  if(!r||r.error){alert((r&&r.error)||'加载失败');return}
  const rows=(r.rows||[]).map(x=>`<tr><td><b>${esc(x.wh)}</b></td><td>${x.items}</td><td>${Number(x.qty).toFixed(2)}</td><td>¥${Number(x.amt).toFixed(2)}</td><td>${x.free_items||0}</td></tr>`).join('');
  id('dmTitle').textContent='🏢 库房总览（按库房隔离核算）';
  id('dmBody').innerHTML=`<div style="font-size:9px;color:#999;margin-bottom:6px">${esc(r.note||'')}</div>
    <table style="width:100%;font-size:10px;border-collapse:collapse" border="1">
      <tr style="background:#f5f5f5"><th>库房</th><th>库存条目</th><th>数量合计</th><th>金额合计</th><th>0价条目</th></tr>${rows||'<tr><td colspan="5">暂无数据</td></tr>'}</table>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
}
async function loadInventory(cat){
  // V11.311: 支持 分类 + 库房 + 货位 三维筛选(货位/批次/库房列展示, 需求模块四.1/四.2)
  // V11.325: 增加 库区 + 数据来源(系统新增/历史导入) 筛选
  const wh=(id('invWhFilter')?.value||''), loc=(id('invLocFilter')?.value||'').trim();
  const zone=(id('invZoneFilter')?.value||''), src=(id('invSrcFilter')?.value||'');
  const qs=[]; if(cat)qs.push('cat='+encodeURIComponent(cat)); if(wh)qs.push('wh='+encodeURIComponent(wh)); if(loc)qs.push('loc='+encodeURIComponent(loc));
  if(zone)qs.push('zone='+encodeURIComponent(zone)); if(src)qs.push('src='+src);
  const i=await api('/inventory'+(qs.length?'?'+qs.join('&'):''));
  if(id('invWhFilter')&&!id('invWhFilter').dataset.init){
    id('invWhFilter').dataset.init='1';
    id('invWhFilter').innerHTML='<option value="">全部库房</option>'+((await api('/inventory/locations').catch(()=>({warehouses:[]}))).warehouses||[]).map(w=>`<option>${esc(w)}</option>`).join('');
  }
  // V11.325 库区下拉(取自三级库房主数据, 全库房共用库区名)
  if(id('invZoneFilter')&&!id('invZoneFilter').dataset.init){
    id('invZoneFilter').dataset.init='1';
    try{
      const _tree=await api('/warehouse/tree');
      const _zs=[...new Set((_tree.tree||[]).flatMap(w=>(w.children||[]).map(z=>z.name)))];
      id('invZoneFilter').innerHTML='<option value="">全部库区</option>'+_zs.map(z=>`<option>${esc(z)}</option>`).join('');
    }catch(e){}
  }
  // 分类下拉初始化
  const cats=await api('/categories').catch(()=>[]);
  if(!id('invCatFilter').dataset.init){
    id('invCatFilter').dataset.init='1';
    id('invCatFilter').innerHTML='<option value="">全部分类</option>'+cats.map(c=>`<option value="${c.code}">${esc(c.name)}</option>`).join('');
  }
  const arr=[...i].sort((a,b)=>(a[invSortKey]??0)>(b[invSortKey]??0)?invSortDir:-invSortDir);
  window._invRows=arr;
  // V11.320 物资图片: 列表缩略图映射(每物资取首图)
  let _imgMap={}; try{ _imgMap=(await api('/material-images/map').catch(()=>({}))).map||{}; }catch(e){}
  const showP=canSeePrice();
  const canEditInv=['系统管理员','分管领导','总经理'].includes(ME.role)||ME.can_config;  // V11.201: 库存修改仅管理员/领导, 采购员只读
  let h='<table><tr><th onclick="invSort(\'id\')" style="cursor:pointer">序号</th><th>供应商</th><th onclick="invSort(\'item_name\')" style="cursor:pointer">物料名称</th><th>规格型号</th><th>图片</th><th>单位</th><th>库房</th><th>库区</th><th>货位</th><th>批次</th><th onclick="invSort(\'quantity\')" style="cursor:pointer" title="当前库存量(入库增加/出库扣减)">剩余库存量</th>';
  if(showP)h+='<th onclick="invSort(\'price\')" style="cursor:pointer">不含税单价</th><th>税率</th><th>含税单价</th><th onclick="invSort(\'total_taxed\')" style="cursor:pointer">合计</th>';
  h+='<th>备注</th><th>预警</th><th>溯源</th></tr>';
  arr.forEach((r,idx)=>{
    const low=(r.quantity||0)<=r.safe_stock&&r.safe_stock>0, over=r.max_stock>0&&r.quantity>=r.max_stock;
    h+=`<tr><td>${idx+1}</td><td>${esc(r.supplier||'')}</td><td><b>${esc(r.item_name)}</b>${(r.data_source=='历史导入')?' <span class="tag" style="background:#f1f3f4;color:#5f6368;border:1px dashed #c9ced4" title="老库房导入的历史存量数据（只读）：可用上方「数据来源」筛选单独查看">📦 历史导入</span>':''}</td><td>${esc(r.spec||'')}</td><td>${(_imgMap[(r.item_name||"")+"|"+(r.spec||"")])?`<img src="/uploads/${encodeURIComponent(_imgMap[(r.item_name||"")+"|"+(r.spec||"")])}" style="width:36px;height:36px;object-fit:cover;border-radius:4px;border:1px solid #dfe6f0;cursor:pointer" onclick="showMatImgByIdx(${idx})" title="点击查看/上传物资图片">`:'<span style="color:#bbb;font-size:9px">无图</span>'}</td><td>${esc(r.unit||'')}</td>
      <td style="font-size:9px">${esc(r.warehouse||'')}</td>
      <td style="font-size:9px">${r.zone?esc(r.zone):'<span style="color:#bbb">未分区</span>'}</td>
      <td style="font-size:9px">${r.location?esc(r.location):'<span style="color:#bbb">未编货位</span>'}</td>
      <td style="font-size:9px">${r.batch_no?esc(r.batch_no):'<span style="color:#bbb">—</span>'}</td>
      <td style="font-weight:600;color:${low?'var(--d)':'inherit'}">${r.quantity||0}</td>`;
    if(showP)h+=`<td>¥${(r.price||0).toFixed(2)}</td><td>${r.tax_rate||13}%</td><td>¥${(r.price_taxed||0).toFixed(2)}</td><td>¥${(r.total_taxed||0).toFixed(2)}</td>`;
    h+=`<td>${esc(r.remark||'')}</td>
      <td>${low?'<span class="tag" style="background:#e74c3c;color:#fff">'+((r.quantity||0)<=0?'缺货':'预警')+'</span>':over?'<span class="tag" style="background:#f39c12;color:#fff">超储</span>':'<span class="tag" style="background:#27ae60;color:#fff">正常</span>'}</td>
      <td>${low?`<button class="lnk" style="color:var(--p);font-weight:600" onclick="replenishInv(${r.id})">🛒 补货</button>`:''} ${(canEditInv&&r.data_source!='历史导入')?`<button class="lnk" style="color:#b08900" onclick="editDoc('inventory',${r.id},'库存物资')">✏️修改</button>`:''} <button class="lnk" style="color:var(--s)" onclick="traceInv(${r.id})">🔍 溯源</button> <button class="lnk" style="color:#8e44ad" onclick="showMatImgByIdx(${idx})">📷 图片</button></td></tr>`;
  });
  id('inventoryTable').innerHTML=h||'<div style="padding:8px;color:#999">暂无库存数据</div>';

  renderWhCards();   // V11.323 库房卡片(显眼, 点击即筛选)
}
// V11.206b 库存对账勾稽弹窗(模块四4.3) — 库存账面 vs 流水勾稽, 差额标红
async function showRecon(){
  if(__guardOpen('recon'))return;
  const r=await api('/inventory/recon').catch(()=>({error:'无权限或请求失败'}));
  if(r.error){alert(r.error);return}
  const s=r.summary||{};
  const okAll=(s.diff_items||0)===0&&(s.orphan_count||0)===0;
  id('dmTitle').textContent='📊 库存对账勾稽';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;line-height:1.7">
      <div style="background:${okAll?'#f0fdf4':'#fef2f2'};border:1px solid ${okAll?'#bbf7d0':'#fecaca'};border-radius:8px;padding:10px;margin-bottom:8px">
        <b style="font-size:12px">${okAll?'✅ 账实一致':'⚠️ 存在差异'}</b>
        <div style="margin-top:4px">库存账面合计: <b>${s.cur_total}</b> ｜ 流水合计: <b>${s.flow_total}</b>
         ｜ 物资数: ${s.item_count} ｜ 差异项: <b style="color:${(s.diff_items||0)>0?'#dc2626':'#16a34a'}">${s.diff_items||0}</b>
         ｜ 孤儿流水: ${s.orphan_count||0}</div>
        <div style="font-size:9px;color:#666;margin-top:4px">勾稽公式: 当前库存 = 分批入库暂估 + 分批入库正式 + 入库 − 出库 − 退库归还供应商 + 领用退回 + 报溢 − 报损（按物资+规格分开统计）</div>
      </div>
      ${(s.diff_items||0)>0||(s.orphan_count||0)>0?`<p style="color:#b45309;background:#fef3c7;padding:6px 8px;border-radius:4px;font-size:9px">差异通常是历史数据未走流水/手工改库存所致，不影响当前业务；新单据全部走流水可对账。</p>`:''}
      <table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>单位</th><th>库存账面</th><th>流水合计</th><th>差异</th><th>仓库</th></tr></thead><tbody>
      ${(r.items||[]).map(x=>`<tr style="${x.ok?'':'background:#fef2f2'}"><td><b>${esc(x.item_name)}</b></td><td>${esc(x.spec||'—')}</td><td>${esc(x.unit)}</td><td>${x.cur_qty}</td><td>${x.flow_qty}</td>
        <td style="color:${x.ok?'#16a34a':'#dc2626'};font-weight:600">${x.ok?'✓':'✗ '+x.diff}</td><td>${esc(x.warehouse)}</td></tr>`).join('')}
      </tbody></table>
      ${(r.orphans||[]).length?`<div style="margin-top:6px"><b style="color:#b45309">⚠️ 有流水无库存记录的物资（${s.orphan_count}项, 显示前20）:</b><div style="font-size:9px;color:#666">${r.orphans.map(o=>`${esc(o.item_name)}(${esc(o.spec||'—')}) 流水${o.flow_qty}`).join('、')}</div></div>`:''}
    </div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
}
async function traceInv(iid){
  // V5.0: 库存溯源 — 查看影响该商品库存的全部出入库单据
  const t=await api(`/inventory/${iid}/trace`);
  if(t.error){alert(t.error);return}
  const inv=t.inventory||{};
  id('dmTitle').textContent=`🔍 库存溯源 · ${inv.item_name||''}`;
  const flows=t.flows||[];
  let body=`<div style="font-size:9px;color:#666;margin-bottom:4px">现库存：<b style="color:var(--s)">${inv.quantity||0}</b> ${inv.unit||'个'} ｜ 当前供应商：${esc(inv.supplier||'-')} ｜ 共 ${flows.length} 条变动记录</div>`;
  if(!flows.length)body+='<div style="color:#999;font-size:10px">暂无出入库流水记录（历史单据未计入）</div>';
  else{
    body+='<table class="tb" style="font-size:9px"><thead><tr><th>时间</th><th>类型</th><th>单据号</th><th>数量</th><th>变动后库存</th><th>经办人</th><th>跳转</th></tr></thead><tbody>'+
      flows.map(f=>{
        const jmp=f.doc_type=='receiving'?`<button class="lnk" onclick="sw('receivings')">入库单</button>`:f.doc_type=='requisition'?`<button class="lnk" onclick="sw('requisitions')">出库单</button>`:'';
        const col=f.flow_type.includes('出库')?'#e74c3c':'#27ae60';
        return `<tr><td style="font-size:8px">${esc((f.created_at||'').slice(0,19))}</td><td><span style="color:${col};font-weight:600">${esc(f.flow_type)}</span></td><td><b>${esc(f.doc_no||'')}</b></td><td>${f.qty}</td><td>${f.balance_after}</td><td style="font-size:8px">${esc(f.operator||'')}</td><td>${jmp}</td></tr>`;
      }).join('')+'</tbody></table>';
  }
  id('dmBody').innerHTML=body;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
}
async function loadSuppliers(){const s=await api('/suppliers');id('supplierGrid').innerHTML=s.map(x=>`<div style="border:1px solid var(--b);border-radius:6px;padding:6px;background:var(--c);display:flex;flex-direction:column;gap:2px">
  <div style="font-size:11px;font-weight:600">${esc(x.name)}</div>
  <div style="font-size:8px;color:#999">联系人:${esc(x.contact||'')} ${esc(x.phone||'')}</div>
  <div style="font-size:8px;color:var(--w)">${'★'.repeat(Math.floor(x.rating||0))+'☆'.repeat(5-Math.floor(x.rating||0))}</div>
  <div style="font-size:8px;color:#999;line-height:1.5">类别:${esc(x.category||'-')}<br>开户行:${esc(x.bank||'-')}<br>账号:${esc(x.account||'-')}</div>
  <button class="lnk" style="text-align:left" onclick="showSupDetail(${x.id})">查看/编辑</button>
</div>`).join('')}
async function showSupDetail(sid){
  const s=(await api('/suppliers')).find(x=>x.id===sid);
  id('dmTitle').textContent='🏢 供应商档案';
  id('dmBody').innerHTML=`
    <div class="fr"><div class="fg"><label class="fl2">名称</label><input class="fc" id="sfName" value="${esc(s.name)}"></div>
    <div class="fg"><label class="fl2">联系人</label><input class="fc" id="sfContact" value="${esc(s.contact||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">电话</label><input class="fc" id="sfPhone" value="${esc(s.phone||'')}"></div>
    <div class="fg"><label class="fl2">类别</label><input class="fc" id="sfCategory" value="${esc(s.category||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">开户行</label><input class="fc" id="sfBank" value="${esc(s.bank||'')}"></div>
    <div class="fg"><label class="fl2">银行账号</label><input class="fc" id="sfAccount" value="${esc(s.account||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">银行行号</label><input class="fc" id="sfBankNo" value="${esc(s.bank_no||'')}" placeholder="联行号/大额行号（合同收款账户用）"></div>
    <div class="fg"><label class="fl2">税号</label><input class="fc" id="sfTax" value="${esc(s.tax_id||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">评级</label><input class="fc" id="sfRating" type="number" step="0.1" value="${s.rating||4}"></div></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=ME.can_config?
    `<button class="btn btn-o" onclick="closeMod()">关闭</button><button class="btn btn-p" onclick="doSupSave(${sid})">保存</button>`
    :`<button class="btn btn-o" onclick="closeMod()">关闭</button>`;
}
function showSupForm(){
  id('dmTitle').textContent='➕ 新增供应商';
  id('dmBody').innerHTML=`
    <div class="fr"><div class="fg"><label class="fl2">名称 *</label><input class="fc" id="sfName"></div>
    <div class="fg"><label class="fl2">联系人</label><input class="fc" id="sfContact"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">电话</label><input class="fc" id="sfPhone"></div>
    <div class="fg"><label class="fl2">类别</label><input class="fc" id="sfCategory" placeholder="如: 设备配件"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">开户行</label><input class="fc" id="sfBank"></div>
    <div class="fg"><label class="fl2">银行账号</label><input class="fc" id="sfAccount"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">银行行号</label><input class="fc" id="sfBankNo" placeholder="联行号/大额行号（合同收款账户用）"></div>
    <div class="fg"><label class="fl2">税号</label><input class="fc" id="sfTax"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">评级</label><input class="fc" id="sfRating" type="number" step="0.1" value="4"></div></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doSupSave(0)">保存</button>`;
}
async function doSupSave(oid){
  const d={name:id('sfName').value,contact:id('sfContact').value,phone:id('sfPhone').value,category:id('sfCategory').value,
    bank:id('sfBank').value,account:id('sfAccount').value,bank_no:(id('sfBankNo')?id('sfBankNo').value:''),tax_id:id('sfTax').value,rating:parseFloat(id('sfRating').value)||4};
  if(!d.name){alert('请填写供应商名称');return}
  const r=await api(oid?'/suppliers/'+oid:'/suppliers',{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert(oid?'✅ 已保存':'✅ 已新增');closeMod();loadSuppliers()}else alert(r.error||'失败');
}
async function loadReports(){loadCheckpoints();loadRepairDiff&&loadRepairDiff();loadReports2();loadEstView();loadInvReport&&loadInvReport();
  try{
    const r=await api('/reports');
    const t=r.todo||{};
    id('reportKpi').innerHTML=Object.entries(t).map(([k,v])=>`<div class="kc"><div class="kl">${k}</div><div class="kv ${v>0?'cw':''}">${v}</div></div>`).join('')||'暂无';
    // 月度趋势
    const months=r.monthly||[];
    const mx=Math.max(...months.map(m=>Number(m.s)||0),1);
    id('reportChart').innerHTML=months.map(m=>`<div class="chart-bar" title="${m.m}: ¥${(Number(m.s)||0).toFixed(0)}" style="height:${Math.max(4,Math.round((Number(m.s)||0)/mx*100))}%;font-size:8px">${String(m.m).slice(5)}月</div>`).join('')||'<div style="color:#999;font-size:10px;padding:10px">暂无数据</div>';
    // 供应商TOP
    id('reportSups').innerHTML=rnder((r.suppliers||[]).slice(0,10),['supplier','cnt','s'],['供应商','单数','金额'],
      x=>`<td><b>${esc(x.supplier)}</b></td><td>${x.cnt}</td><td>¥${(x.s||0).toFixed(0)}</td>`);
    // 品类占比
    const cats=r.categories||[];
    const ct=Object.fromEntries(cats.map(c=>[c.category,Number(c.s)||0]));
    const cTotal=Object.values(ct).reduce((a,b)=>a+b,0)||1;
    const cols=['var(--p)','var(--s)','var(--w)','var(--d)','#8e44ad'];
    id('reportCats').innerHTML=Object.entries(ct).map(([k,v],i)=>`<div style="margin-bottom:6px"><div style="display:flex;justify-content:space-between;font-size:9px;margin-bottom:2px"><span>${esc(k)}</span><span>${Math.round(v/cTotal*100)}%</span></div><div style="height:8px;background:var(--bg);border-radius:4px;overflow:hidden"><div style="width:${Math.max(2,Math.round(v/cTotal*100))}%;height:100%;background:${cols[i%5]};border-radius:4px"></div></div></div>`).join('')||'暂无';
  }catch(e){}
}
// 库存盘点
async function startCount(){
  // V11.313 需求模块四.4 盘点优化: 全盘/按品类/库房/货位抽盘 + 估算盘点
  const cats=await api('/categories').catch(()=>[]);
  const locs=await api('/inventory/locations').catch(()=>({warehouses:[]}));
  id('dmTitle').textContent='📋 开始盘点（可全盘 / 抽盘 / 估算盘点）';
  id('dmBody').innerHTML='<div style="font-size:10px;color:#555;margin-bottom:6px">范围留空=全盘；只填部分条件=按条件抽盘（账面数自动带出，逐项填实盘数）。废旧/旧件等无法精确清点的物资勾选"估算盘点"，实盘数按估算值登记并在盘点单备注留痕。</div>'
    +'<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:10px;margin-bottom:6px">'
    +'<span>品类:</span><select class="fc" id="cntCat" style="width:130px"><option value="">全部品类</option>'+((cats||[]).map(c=>`<option value="${esc(c.code)}">${esc(c.name)}</option>`).join(''))+'</select>'
    +'<span>库房:</span><select class="fc" id="cntWh" style="width:120px"><option value="">全部库房</option>'+(((locs||{}).warehouses||[]).map(w=>`<option>${esc(w)}</option>`).join(''))+'</select>'
    +'<span>货位:</span><input class="fc" id="cntLoc" style="width:140px" placeholder="如 A架（模糊匹配）">'
    +'<label style="display:flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" id="cntEst"> 🔢 估算盘点</label></div>';
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doStartCount()">开始盘点</button>';
  id('detailModal').classList.add('show');
}
async function doStartCount(){
  const body={cat:(id('cntCat')||{}).value||'',wh:(id('cntWh')||{}).value||'',loc:((id('cntLoc')||{}).value||'').trim(),est:!!(id('cntEst')||{}).checked};
  const r=await api('/counts',{method:'POST',body:JSON.stringify(body)});
  if(r&&r.error){alert('❌ '+r.error);return}
  if(!r||!r.success){alert('❌ 生成盘点单失败');return}
  closeMod();
  const d=await api('/counts/'+r.id);
  if(!d||!d.items||!d.items.length){alert('⚠️ '+r.count_no+' 已生成，但该范围内没有库存条目（条件可能过窄）');loadCounts&&loadCounts();return}
  const _est=body.est;
  let rows=d.items.map(it=>`<div style="display:flex;gap:4px;align-items:center;padding:3px 0;border-bottom:1px solid var(--b)">
    <span style="flex:2"><b>${esc(it.item_name)}</b> ${it.spec?'('+esc(it.spec)+')':''}</span>
    <span style="width:70px;color:#999">账面:${it.book_qty}</span>
    <input type="number" class="fc" id="cqa${it.id}" value="${it.book_qty}" style="width:90px"></div>`).join('');
  showDetail('盘点单 '+r.count_no+'（'+d.items.length+'项'+(_est?'·估算盘点':'')+'）',
    '<div style="font-size:9px;color:#999;margin-bottom:6px">'+(_est?'估算盘点：实盘数按估算值填写，':'逐项填入实盘数量，')+'确认后差异自动生成报溢/报损单走审批。</div>'+rows);
}
async function finishCount(cid,n){
  // 收集所有盘点输入
  const items=[];
  document.querySelectorAll('input[id^="cqa"]').forEach(el=>{
    const idn=el.id.replace('cqa','');
    items.push({id:parseInt(idn),actual_qty:parseFloat(el.value)||0});
  });
  const r=await api(`/counts/${cid}/finish`,{method:'POST',body:JSON.stringify({items})});
  if(r.success){alert(`✅ 盘点完成，差异 ${r.diff_items} 项`);closeMod();loadInventory()}
  else alert(r.error||'失败');
}
let reqSel={};
function reqTab(z){
  document.querySelectorAll('#reqTabs button').forEach(b=>b.classList.toggle('act',b.dataset.z===z));
  id('reqInvPanel').style.display=z=='inv'?'':'none';
  id('reqListPanel').style.display=z=='list'?'':'none';
  if(z=='inv')loadReqInv();
  else loadRequisitions();
}
async function loadReqInv(){
  // V11.309 分批次出库界面: 同品名+规格的多个批次聚合为一行, 可选「自动(先进先出)」或指定批次(模块二.3/四.2)
  const inv=await api('/inventory');
  const grp={};
  inv.forEach(r=>{ const k=r.item_name+'||'+(r.spec||'');
    const g=grp[k]||(grp[k]={name:r.item_name,spec:r.spec||'',unit:r.unit||'',qty:0,rows:[]});
    g.qty+=Number(r.quantity||0); g.rows.push({id:r.id,batch_no:r.batch_no||'',price:r.price||0,wh:r.warehouse||'',qty:Number(r.quantity||0)}); });
  window._reqInvIdx=grp;   // 供出库时按所选批次校验结存
  let h='<table><tr><th style="width:24px"></th><th>物料名称</th><th>规格</th><th>单位</th><th>剩余库存</th><th>出库批次</th><th>出库数量</th><th>操作</th></tr>';
  Object.keys(grp).forEach(key=>{
    const g=grp[key], sel=reqSel[key]||'';
    const multi=g.rows.filter(x=>x.qty>0).length>1;
    const opts=(['<option value="">自动（先进先出）</option>'].concat(g.rows.map(x=>`<option value="${esc(x.batch_no)}"${(reqBatch[key]||'')===x.batch_no?' selected':''}>${x.batch_no?esc(x.batch_no):'无批次'}｜单价¥${x.price}｜结存${x.qty}${x.wh?'｜'+esc(x.wh):''}</option>`))).join('');
    h+=`<tr><td><input type="checkbox" onchange="reqSelToggle('${esc(key)}',this.checked)" ${sel!==undefined&&sel!==''||reqSel[key]!==undefined?'checked':''}></td>
      <td><b>${esc(g.name)}</b>${multi?' <span class="tag" style="background:#e8f5e9;color:#2e7d32">多批次'+g.rows.filter(x=>x.qty>0).length+'</span>':''}</td>
      <td>${esc(g.spec)}</td><td>${esc(g.unit)}</td>
      <td style="font-weight:600;color:${g.qty<=0?'var(--d)':'inherit'}">${g.qty}</td>
      <td><select class="fc" style="width:190px" onchange="reqSelBatch('${esc(key)}',this.value)">${opts}</select></td>
      <td><input class="fc" style="width:70px" type="number" min="1" max="${g.qty}" value="${sel||''}" placeholder="数量" oninput="reqSelQty('${esc(key)}',this.value)" onchange="reqSelQty('${esc(key)}',this.value)"></td>
      <td><button class="btn btn-o btn-sm" onclick="quickReq('${esc(g.name)}','${esc(g.spec)}',${g.qty})">⚡ 直接出库</button></td></tr>`;
  });
  id('reqInvTable').innerHTML=h||'<div style="padding:8px;color:#999">暂无库存数据</div>';
  reqSelBar();
}
let reqBatch={};
function reqSelBatch(key,v){ reqBatch[key]=v||''; reqSelBar(); }
function reqSelToggle(key,chk){
  if(chk){ if(reqSel[key]===undefined)reqSel[key]=''; }
  else { delete reqSel[key]; delete reqBatch[key]; }
  reqSelBar(); reqSelCnt();
}
function reqSelToggle(key,chk){
  // V11.173: 勾选时不再清空已填数量 — 原逻辑 if(chk)reqSel[key]='' 会把先填的数量抹掉,
  // 导致点直接出库时取到空值又弹窗问数量(用户反馈数量问题复现)
  if(chk){ if(reqSel[key]===undefined)reqSel[key]=''; }
  else delete reqSel[key];
  reqSelBar(); reqSelCnt();
}
function reqSelQty(key,v){
  if(reqSel[key]!==undefined||v){reqSel[key]=v;reqSelBar();reqSelCnt()}
}
function reqSelCnt(){
  const n=Object.keys(reqSel).length;
  const el=id('reqSelCnt');if(el)el.textContent=n;
}
function reqSelBar(){
  const keys=Object.keys(reqSel);
  id('reqSelBar').style.display=keys.length?'block':'none';
  id('reqSelBar').innerHTML='已选: '+keys.map(k=>{const p=k.split('||');return `<b>${esc(p[0])}${p[1]?'('+esc(p[1])+')':''}</b>`}).join('、')+'（在对应行填出库数量）';
  reqSelCnt();
}
function reqWhOf(key){
  // V11.335: 出库行目标库房 — 选了具体批次取该批次所在库房; 自动(FIFO)时若该物资库存只在一个库房则落定该库房,
  // 多库房留空由后端走自动先进先出(且不含「临时待分配库」, 应急物资须先分配到正式库房)
  const rows=(window._reqInvIdx||{})[key]||[];
  const b=reqBatch[key]||'';
  if(b){ const hit=rows.find(x=>String(x.batch_no||'')===String(b)); return (hit&&hit.wh)||''; }
  const ws=[...new Set(rows.filter(x=>Number(x.qty||0)>0).map(x=>x.wh||'').filter(Boolean))];
  return ws.length===1?ws[0]:'';
}
function quickReq(name,spec,stock){
  // 单品直接出库 (V9.1: 带规格)
  // V11.171: 优先用该行"出库数量"输入框已填的值, 不再重复弹窗询问(用户反馈步骤繁琐);
  // 只有行内没填时才弹窗询问
  const key=name+'||'+(spec||'');
  const rowQty=(reqSel[key]||'').trim();
  let q=rowQty?parseFloat(rowQty):NaN;
  if(!q||q<=0){
    const qty=prompt(`出库数量（当前库存 ${stock}）:`,'1');
    if(!qty)return;
    q=parseFloat(qty);
  }
  if(!q||q<=0){alert('数量无效');return}
  if(q>stock){alert(`库存不足: 当前 ${stock}`);return}
  submitReq([{item_name:name,spec:spec||'',quantity:q,purpose:'',warehouse:reqWhOf(key)}]);
}
async function batchReqSubmit(){
  // 勾选的商品批量出库(数量取自各行输入) — V9.1: 名称+规格独立
  const items=[];
  for(const key in reqSel){
    const p=key.split('||');
    const name=p[0], spec=p[1]||'';
    const q=parseFloat(reqSel[key]);
    if(!q||q<=0){alert(`「${name}${spec?'('+spec+')':''}」请填写有效出库数量`);return}
    if(reqBatch[key]&&q>0){const _mx=( (window._reqInvIdx||{})[key]||[] ).filter(x=>x.batch_no===reqBatch[key]).reduce((a,b)=>a+Number(b.qty||0),0);
      if(_mx&&q>_mx){alert(`「${name}${spec?'('+spec+')':''}」所选批次「${reqBatch[key]}」结存 ${_mx}，不足 ${q}`);return}}
    items.push({item_name:name,spec:spec,quantity:q,purpose:'',batch_no:reqBatch[key]||'',warehouse:reqWhOf(key)});
  }
  if(!items.length){alert('请先勾选要出库的商品');return}
  submitReq(items);
}
async function submitReq(items){
  // V11.305 出库颗粒度(需求模块二.1): 每行明细必填「领用人 + 用途」, 同一张单支持多个领用人分行
  window._reqItems=items;
  let users=[];
  try{ const us=await api('/users'); users=(us||[]).map(u=>u.name||u.username).filter(Boolean); }catch(e){}
  if(!users.length) users=[(ME&&ME.name)||''];
  const _opts=users.map(n=>`<option value="${esc(n)}">`).join('');
  const _rows=items.map((x,i)=>('<tr><td>'+(i+1)+'</td><td>'+esc(x.item_name)+(x.spec?' ('+esc(x.spec)+')':'')+(x.batch_no?' <span style="color:#2e7d32">['+esc(x.batch_no)+']</span>':' <span style="color:#999">[自动先进先出]</span>')+'</td><td>'+x.quantity+esc(x.unit||'')+'</td>'+
    '<td>'+(x.warehouse?esc(x.warehouse):'<span style="color:#999">自动(不含临时待分配库)</span>')+'</td>'+
    '<td><input class="fc" id="riR'+i+'" list="reqUserList2" style="width:100%" value="'+esc((ME&&ME.name)||'')+'"></td>'+
    '<td><input class="fc" id="riP'+i+'" list="reqPurpList2" style="width:100%" placeholder="检修/日常消耗/…"></td></tr>')).join('');
  id('dmTitle').textContent='📤 出库明细：领用人 / 用途（必填）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#666;margin-bottom:6px">逐行写清<b>谁领用、用途是什么</b>。同一部门多人领用可在不同行填不同领用人：系统按行记录、可追溯、可按领用人统计。</div>
    <div style="margin-bottom:6px;display:flex;gap:6px;align-items:center;font-size:10px;flex-wrap:wrap">
      <span>领取部门:</span><input class="fc" id="reqDept2" style="width:130px" placeholder="如 机电部">
      <span>默认领用人:</span><input class="fc" id="reqDefRecv" list="reqUserList2" style="width:110px" placeholder="可留空">
      <span>默认用途:</span><input class="fc" id="reqDefPurp" list="reqPurpList2" style="width:120px" placeholder="可留空">
      <button class="btn btn-o btn-sm" onclick="applyReqDefaults()">↧ 应用到所有行</button>
      <datalist id="reqUserList2">${_opts}</datalist>
      <datalist id="reqPurpList2"><option value="检修"><option value="日常消耗"><option value="工程安装"><option value="生产用料"><option value="其他"></datalist>
    </div>
    <div style="overflow-x:auto"><table style="width:100%;font-size:10px;border-collapse:collapse" border="1">
      <tr style="background:#f5f5f5"><th style="width:30px">#</th><th>物资</th><th style="width:64px">数量</th><th style="width:120px">出库库房</th><th style="width:120px">领用人 *</th><th style="width:140px">用途 *</th></tr>
      ${_rows}
    </table></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doSubmitReq()">提交出库审批</button>';
  id('detailModal').classList.add('show');
}
function applyReqDefaults(){
  const rv=(id('reqDefRecv')?.value||'').trim(), pv=(id('reqDefPurp')?.value||'').trim();
  (window._reqItems||[]).forEach((x,i)=>{ if(rv&&id('riR'+i))id('riR'+i).value=rv; if(pv&&id('riP'+i))id('riP'+i).value=pv; });
}
async function doSubmitReq(){
  const items=window._reqItems||[];
  for(let i=0;i<items.length;i++){
    const rv=(id('riR'+i)?.value||'').trim(), pv=(id('riP'+i)?.value||'').trim();
    if(!rv){alert('第 '+(i+1)+' 行请填写「领用人」');return}
    if(!pv){alert('第 '+(i+1)+' 行请填写「用途」');return}
    items[i].receiver=rv; items[i].purpose=pv;
  }
  const body={items:items,receive_dept:(id('reqDept2')?.value||'').trim(),
              receiver:(items[0]||{}).receiver||'', purpose:(items[0]||{}).purpose||''};
  const r=await api('/requisitions',{method:'POST',body:JSON.stringify(body)});
  if(r.success){ alert('✅ '+r.req_no+' 已提交出库审批（领用人/用途已按行记录），审批通过后自动扣减库存'); closeMod(); reqSel={}; if(typeof reqSelBar==='function')reqSelBar(); loadReqInv(); loadDashboard(); }
  else alert('❌ '+(r.error||'提交失败'));
}

// ============ V11.308 出库批量打印/批量提交(需求模块二.2) ============
function reqChkIds(){ return [...document.querySelectorAll('#reqListBox .reqChk')].filter(x=>x.checked).map(x=>x.value); }
function reqChkAll(el){ document.querySelectorAll('#reqListBox .reqChk').forEach(x=>x.checked=el.checked); reqChkCnt(); }
function reqChkCnt(){ const n=reqChkIds().length; const e=id('reqChkCnt'); if(e)e.textContent=n; return n; }
document.addEventListener('change',e=>{ if(e.target&&e.target.classList&&e.target.classList.contains('reqChk'))reqChkCnt(); });
function batchPrintReq(){
  const ids=reqChkIds();
  if(!ids.length){alert('请先勾选要打印的出库单');return}
  window.open('/api/requisitions/batch-print?ids='+ids.join(','),'_blank');
}
async function batchSubmitReq(){
  const ids=reqChkIds();
  if(!ids.length){alert('请先勾选要提交的出库单');return}
  if(!confirm('将选中的 '+ids.length+' 张出库单批量提交审批？已提交/已出库的单会自动跳过。'))return;
  const r=await api('/requisitions/batch-submit',{method:'POST',body:JSON.stringify({ids})});
  if(r&&r.success){ alert('✅ '+r.message); loadRequisitions(); }
  else alert('❌ '+((r&&r.error)||'批量提交失败'));
}
async function loadRequisitions(){
  const _fr=(id('reqRecvF')||{}).value||'', _fw=(id('rqFWh')||{}).value||'';
  const _qs=new URLSearchParams(); if(_fr)_qs.set('receiver',_fr); if(_fw)_qs.set('wh',_fw);
  const r=await api('/requisitions'+(_qs.toString()?'?'+_qs:''));

  fillWhSelect('rqFWh');
  // V11.305 领用人按行展示(同单多人), 用途列展示; 顶部可按领用人筛选
  try{ const rf=id('reqRecvF'); if(rf){ const cur=rf.value; const names=[...new Set(((r||[]).flatMap(x=>(x.receivers&&x.receivers.length)?x.receivers:[x.receiver])).filter(Boolean))]; rf.innerHTML='<option value="">全部</option>'+names.map(n=>`<option>${esc(n)}</option>`).join(''); rf.value=cur; } }catch(e){}
  id('reqListBox').innerHTML=groupRnder(r, x=>x.created_at,['<input type="checkbox" title="全选" onchange="reqChkAll(this)">','单号','库房','领用人','用途','领取部门','商品数','数量','状态','驳回','操作'],
    x=>{ const _items=(x.items||[]);
      const _recvTxt=x.recv_txt||x.receiver||x.requester||'';
      const _purpTxt=[...new Set(_items.map(i=>i.purpose).filter(Boolean))].join('、');
      return `<td><input type="checkbox" class="reqChk" value="${x.id}"></td><td><b>${esc(x.req_no)}</b></td><td style="font-size:9px">${esc(x.warehouse||'—')}</td><td>${esc(_recvTxt)}</td><td style="font-size:9px;color:#555">${esc(_purpTxt||'—')}</td><td>${esc(x.receive_dept||x.dept||'')}</td><td>${x.item_count||1}项</td><td>${x.total_qty||x.quantity}</td><td>${tag(x.status)}</td>
    ${rejCell(x)}
    <td><button class="lnk" style="color:#b08900" onclick="editDoc('requisition',${x.id},'出库单')">✏️修改</button> <button class="lnk" onclick="window.open('/api/requisitions/${x.id}/download','_blank')">⬇️下载</button> ${x.status=='已出库'||x.status=='待审批'?`<button class="lnk" style="color:var(--d)" onclick="voidReq(${x.id})">作废</button>`:''} ${(x.status=='待审批'||x.status=='已通过'||x.status=='审批通过')?`<button class="lnk" style="color:var(--o)" onclick="withdrawDoc('requisition',${x.id},'出库单')">↩️撤回</button>`:''}${(x.status=='待审批'||x.status=='已驳回')?`<button class="lnk" style="color:var(--d)" onclick="delDoc('requisition',${x.id},'出库单')">🗑️删除</button>`:''}</td>`;});
}
// ================= V11.208 维修采购 =================
// V11.210: 采购申请页分栏切换(物资采购/设备维修) — 维修tab独立表单, 互不干扰
let _preqTab='mat';
function preqTab(p){
  // V11.256: 独立维修模块已删除, 采购申请页即全部申请(物资/维修同列表); 旧 rep 跳转参数失效
  _preqTab='mat';
  loadPRequests();
}
async function loadRepairs(){
  // V11.221: 维修列表已统一渲染到独立页 repairsTable2, 此函数兼容旧调用
  return loadRepairs2();
}
async function loadRepairs2(){
  // prepairs 兼容页(入口: 菜单🔧维修采购), 共用同一列表渲染到容器2
  const list=(await api('/repairs').catch(()=>[]));
  const f=id('repairStatusF2')?.value||'';
  // V11.224 分步骤视图: 步骤筛选(多状态组)优先, 与状态下拉互斥
  const _stSel=_rpStep!=='all'?(rpSteps().find(s=>s.k===_rpStep)||{}).st||null:null;
  const arr=_stSel?list.filter(x=>_stSel.includes(x.status)):(f?list.filter(x=>x.status===f):list);
  const tb=id('repairsTable2');if(!tb)return;
  const tmp=id('repairsTable');
  if(tmp){tmp.innerHTML='';}
  // V11.224 分步骤视图: 每个流程步骤(对应一组状态)渲染为可点击按钮+各步单据数
  rpStepsRender(list);
  tb.innerHTML=groupRnder(arr,x=>x.created_at,['维修单号','设备/故障','类型','维修费','环节','状态','驳回','操作'],
    x=>{const canOps=['系统管理员','分管领导','总经理'].includes(ME.role)||x.requester===ME.name||x.requester_id===ME.id;
    const _rt=x.repair_type?`<span class="tag" style="background:#fef3e2;color:#b45309">${esc(x.repair_type)}</span>`:'<span class="tag" style="background:#eee;color:#666">待定损</span>';
    // V11.227: 行按钮显示条件与后端允许状态对齐(消除"点了报错"的死按钮): 修改=草稿/定损驳回; 删除=可作废状态集; 撤回=审批前
    const _canEdit=canOps&&['草稿','定损驳回'].includes(x.status);
    const _canVoid=canOps&&['草稿','定损驳回','已归档','验收通过','待发票登记','已选服务商'].includes(x.status);
    return `<td><b>${esc(x.plan_no)}</b>${x.urgency=='紧急'?` <span class="tag" style="background:#fee2e2;color:#dc2626">⚡紧急</span>`:''}</td>
    <td><b>${esc(x.device_name||'')}</b><div style="font-size:8px;color:#888;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.fault_desc||'')}</div></td>
    <td>${_rt}</td><td>¥${(x.quote_total||0).toFixed(0)}</td><td>${rpStageBadge(x.status)}</td><td>${tag(x.status)}</td>${rejCell(x)}
    <td style="white-space:nowrap"><button class="lnk" onclick="showRepairDetail(${x.id})">详情</button>
    <button class="lnk" style="color:var(--s)" onclick="window.open('/api/repairs/${x.id}/download','_blank')">⬇️下载</button>
    ${_canEdit?` <button class="lnk" style="color:#b08900" onclick="editRepairDraft(${x.id})">✏️修改</button>`:''}
    ${canOps&&x.status=='草稿'?` <button class="lnk" style="color:var(--s);font-weight:600" onclick="submitRepair(${x.id})">📤 提交报修</button>`:''}
    ${canOps&&x.status=='定损驳回'?` <button class="lnk" style="color:var(--s);font-weight:600" onclick="submitRepair(${x.id})">📤 重新提交</button>`:''}
    ${canOps&&(x.status=='待定损'||x.status=='定损完成待审批'||x.status=='审批驳回')?` <button class="lnk" style="color:var(--o)" onclick="withdrawRepair(${x.id})">↩️撤回</button>`:''}
    ${_canVoid&&x.status!='已作废'?` <button class="lnk" style="color:var(--d)" onclick="voidRepair(${x.id})">🗑️删除</button>`:''}</td>`});
}
// V11.224: 维修流程分步骤条 — 把15个状态归组为8个流程环节(与流程图示一致), 点击筛选, 每步显示单据数
// V11.227: 新增 running「设备维修(执行中)」环节组(对标用户四环节: 报修待提→待技术定损→设备维修→已归档/作废)
let _rpStep='all';
function rpSteps(){
  return [
    {k:'all', t:'📋 全部'},
    {k:'todo', t:'报修处理', st:['草稿','定损驳回','待定损','审批驳回']},  // V11.230 菜单合并组(报修提交+技术定损)
    {k:'draft', t:'① 报修待提', st:['草稿','定损驳回']},
    {k:'damage', t:'② 待技术定损', st:['待定损','审批驳回']},
    {k:'appr', t:'③ 定损审批中', st:['定损完成待审批','审批通过']},
    {k:'quote', t:'④ 比价选商', st:['待比价','已选服务商']},
    {k:'fix', t:'⑤ 维修执行中', st:['委外维修中','变更待四方确认','验收不通过返修']},
    {k:'accept', t:'⑥ 待回厂验收', st:['待回厂验收','验收通过']},
    {k:'invoice', t:'⑦ 待发票归档', st:['待发票登记']},
    {k:'running', t:'🛠 设备维修(执行中)', st:['定损完成待审批','审批通过','待比价','已选服务商','委外维修中','变更待四方确认','待回厂验收','验收通过','验收不通过返修','待发票登记']},
    {k:'done', t:'⑧ 已归档/作废', st:['已归档','已作废']}
  ];
}
// 环节归并(行徽标/详情用): 系统15状态 → 用户四环节
function rpStageOf(st){
  const m={
    '草稿':'报修待提','定损驳回':'报修待提',
    '待定损':'待技术定损','审批驳回':'待技术定损',
    '定损完成待审批':'设备维修','审批通过':'设备维修','待比价':'设备维修','已选服务商':'设备维修',
    '委外维修中':'设备维修','变更待四方确认':'设备维修','待回厂验收':'设备维修','验收通过':'设备维修',
    '验收不通过返修':'设备维修','待发票登记':'设备维修',
    '已归档':'已归档/作废','已作废':'已归档/作废'
  };
  return m[st]||'报修待提';
}
const RP_STAGE_COLOR={'报修待提':'#64748b','待技术定损':'#f59e0b','设备维修':'#1f6feb','已归档/作废':'#16a34a'};
function rpStageBadge(st){
  const n=rpStageOf(st),c=RP_STAGE_COLOR[n]||'#64748b';
  return `<span class="tag" style="background:${c}18;color:${c};border:1px solid ${c}44">${esc(n)}</span>`;
}
// V11.227: 详情页「流转环节轨迹+下一步」— 单据自动流转到哪一环节一目了然, 每状态给下一步操作指引
function rpFlowGuide(st){
  const stages=['报修待提','待技术定损','设备维修','已归档/作废'];
  const cur=rpStageOf(st);
  const ci=stages.indexOf(cur);
  const nexts={
    '草稿':'✏️ 可修改草稿，点下方「📤 提交报修」后自动流转到待技术定损',
    '定损驳回':'❌ 定损被驳回（原因见定损意见），修改后点「📤 重新提交」重新进入待技术定损',
    '待定损':'⏳ 已自动流转：等待定损人做技术定损（通知已推送）',
    '定损完成待审批':'✅ 已自动进入【审批中心→维修审批中心】审批',
    '审批驳回':'↩️ 审批驳回：单据回到待技术定损，需重新定损或撤回修改',
    '审批通过':'✅ 审批通过，自动进入设备维修：录服务商报价→比价选商',
    '待比价':'🔧 设备维修中：录多家服务商报价后比价选商',
    '已选服务商':'🔧 已选服务商：生成委托单(WY)→发料委外',
    '委外维修中':'🔧 维修执行中：完工后自动流转到待回厂验收',
    '变更待四方确认':'🔧 维修变更待四方确认，确认后继续维修',
    '待回厂验收':'📦 服务商已完工回厂：做回厂联合性能验收',
    '验收不通过返修':'🔧 验收不通过：服务商返修后再验收',
    '验收通过':'✅ 验收通过：选择归还部门/回收入库（登记发票后自动归档）',
    '待发票登记':'🧾 登记维修发票后单据自动归档闭环',
    '已归档':'🏁 已闭环归档，可下载单据留存',
    '已作废':'🏁 单据已作废'
  };
  const seq=stages.map((s,i)=>{const c=i<ci?'#16a34a':(i===ci?RP_STAGE_COLOR[s]:'#cbd5e1');
    return `<span style="font-size:8.5px;font-weight:${i===ci?800:600};color:${c}">${i<ci?'✓ ':''}${esc(s)}</span>`;}).join('<span style="color:#cbd5e1"> → </span>');
  return `<div style="background:#f8fafc;border:1px solid #dfe9f5;border-radius:6px;padding:5px 8px;margin:4px 0">
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${seq}<span style="margin-left:auto">${rpStageBadge(st)}</span></div>
    <div style="font-size:8.5px;color:#16325c;margin-top:3px">💡 下一步：${nexts[st]||'在下方操作按钮中推进流程'}</div></div>`;
}
function rpStepsRender(list){
  // 步骤条 UI 已移除(V11.226e); 本函数仅保留空实现兼容旧调用(无页面元素)
}
function rpStepGo(k){
  _rpStep=k;
  const f=id('repairStatusF2');if(f)f.value='';  // 步骤筛选与状态下拉互斥: 点步骤时清空状态下拉
  loadRepairs2();
}
function rpStepClear(){_rpStep='all';}

// V11.224b: 菜单分步骤入口 — 设步骤→进入维修管理页→列表按该环节过滤(步骤条已移除, 保留列表过滤能力)
function rpMenuStep(k){
  if(!rpSteps().some(s=>s.k===k))k='all';
  _rpStep=k;
  sw('repairs');
  // 页面加载后确保步骤条与列表都已按该步骤呈现(sw→loadRepairs2内部已调rpStepsRender)
  const sb=id('rpStepsBar');
  if(sb&&sb.querySelectorAll('button').length){
    sb.querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.getAttribute('data-k')===k));
  }
  // 高亮当前菜单项(侧边栏)
  document.querySelectorAll('.si').forEach(a=>{
    const m=a.getAttribute('onclick')||'';
    a.classList.toggle('act',m.includes("rpMenuStep('"+k+"')"));
  });
  // 展开设备维修分组
  const grp=document.querySelectorAll('.si-grp');
  grp.forEach((g,gi)=>{if((g.textContent||'').includes('设备维修')){const body=id('grp'+gi);if(body&&body.style.display==='none')toggleGrp(g,gi)}});
  try{window.scrollTo(0,0)}catch(e){}
}
// V11.224c: 侧边栏维修待办红点 — 报修待提(草稿+定损驳回)/待技术定损 数量, 无待办隐藏
// V11.218: 列表✏️修改入口(全状态显示, 后端校验可编辑状态) — 与物资采购申请同构: 按钮恒在, 非法状态给友好提示
async function editRepairDraft(rid){
  try{
    const d=await api(`/repairs/${rid}/detail`);
    const st=(d&&d.plan&&d.plan.status)||'';
    if(st!=='草稿'&&st!=='定损驳回'){
      alert(`当前状态(${st})不可直接修改：\n- 草稿：可直接修改\n- 定损驳回：修改后重新提交\n- 待定损/审批中：请先「撤回」退回草稿再修改`);return
    }
    showRepairForm(rid);
  }catch(e){alert('加载失败，请重试')}
}
async function showRepairForm(rid){
  // V11.214: 支持编辑模式 — rid存在时从详情接口回填(草稿/被驳回单据'修改'入口)
  const _editing = rid>0;
  if(__guardOpen('repair:'+(rid||'new')))return;
  window._rpAtts=[];window._rpEditId=rid||0;
  const _depP=api('/departments').catch(()=>[]);  // V11.222: 申请部门改下拉, 数据源同物资采购(/departments)
  let _pre={},dd=null;
  if(_editing){
    try{dd=await api(`/repairs/${rid}/detail`);_pre=dd.plan||{};window._rpAtts=_pre.attachments?JSON.parse(_pre.attachments):[]}catch(e){}
  }
  const depts=await _depP;
  id('dmTitle').textContent=_editing?('✏️ 编辑维修计划 '+(_pre.plan_no||'')):'🔧 新建维修计划';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:6px">设备故障报修：提交后由定损角色（机电/机修/生产负责人，系统设置配置）技术判定。带 * 为必填。</div>
    <div class="fr"><div class="fg"><label class="fl2">申请部门 *</label>${dselHtml('rpDept',depts,_pre.dept||ME.dept_name,'请选择','')}</div>
    <div class="fg"><label class="fl2">紧急等级 *</label><select class="fc" id="rpUrg"><option ${_pre.urgency=='紧急'?'':'selected'}>普通</option><option ${_pre.urgency=='紧急'?'selected':''}>紧急</option></select></div></div>
    <div class="fr"><div class="fg"><label class="fl2">维修物件分类 *</label><select class="fc" id="rpItemClass"><option value="小件" ${_pre.item_class!='大件'?'selected':''}>小件(高压胶管/阀件等)</option><option value="大件" ${_pre.item_class=='大件'?'selected':''}>大件(大型电机/减速机等)</option></select></div>
    <div class="fg"><label class="fl2">故障设备名称 *</label><input class="fc" id="rpDev" value="${esc(_pre.device_name||'')}" placeholder="如: 3号传送带电机"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">设备编号 *</label><input class="fc" id="rpDevNo" value="${esc(_pre.device_no||'')}" placeholder="如: SB-003"></div>
    <div class="fg"><label class="fl2">初步故障判断 *</label><select class="fc" id="rpInitJudge"><option ${_pre.init_judge=='零部件更换维修'?'':'selected'}>设备整机维修</option><option ${_pre.init_judge=='零部件更换维修'?'selected':''}>零部件更换维修</option></select></div></div>
    <div class="fg"><label class="fl2">故障现象描述 *</label><textarea class="fc" id="rpFault" rows="2" placeholder="如: 异响/无法启动/发热">${esc(_pre.fault_desc||'')}</textarea></div>
    <div class="fr"><div class="fg"><label class="fl2">故障发生时间 *</label><input class="fc" id="rpFaultTime" type="datetime-local" step="1" value="${esc((_pre.fault_time||'').replace(' ','T'))}"></div>
    <div class="fg"><label class="fl2">预估维修费用(元)</label><input class="fc" id="rpEst" type="number" min="0" value="${_pre.est_cost||0}"></div>
    <div class="fg"><label class="fl2">申请人建议定损</label><select class="fc" id="rpSuggest"><option value="">（可跳过，定损时复核确定）</option><option ${_pre.repair_suggest=='建议内部自修'?'selected':''}>建议内部自修</option><option ${_pre.repair_suggest=='建议委外派修'?'selected':''}>建议委外派修</option><option ${_pre.repair_suggest=='建议直接更换新设备'?'selected':''}>建议直接更换新设备</option></select></div></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="rpRem" value="${esc(_pre.remark||'')}"></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px"><label class="fl2">故障部件名称 * <span style="font-size:8px;color:#dc2626">(必填, 如: 线圈/壳体/高压胶管/油封/阀门管件)</span></label><div id="rpItems"></div>
      <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="rpAddItem()">+ 添加故障部件</button></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:6px">
      <label class="fl2">📷 故障部件损坏照片 * <span style="font-size:8px;color:#dc2626">(必传)</span></label><div id="rpAttPhotoBox"></div><input type="file" id="rpAttInp" accept="image/*" style="font-size:10px" onchange="rpUpload('photo')">
      <div style="margin-top:6px"><label class="fl2">✍️ 手写故障说明(扫描件/照片, 写明故障点) * <span style="font-size:8px;color:#dc2626">(必传)</span></label><div id="rpAttNoteBox"></div><input type="file" id="rpNoteInp" accept="image/*" style="font-size:10px" onchange="rpUpload('note')"></div>
      <div id="rpAttBox" style="margin-top:4px"></div>
    </div>`;
  // 编辑模式: 回填已有部件+附件(V11.221: 附件支持对象{p,kind}与旧字符串兼容)
  if(_editing){
    (dd&&dd.items||[]).forEach(it=>{const c=++RP_IT_CNT;id('rpItems').insertAdjacentHTML('beforeend',`<div id="rpi${c}" style="display:flex;gap:4px;margin-top:3px"><input class="fc" id="rpiN${c}" value="${esc(it.part_name)}" style="width:45%"><input class="fc" id="rpiF${c}" value="${esc(it.fault_note||'')}"><button class="btn btn-o btn-sm" onclick="document.getElementById('rpi${c}').remove()">✕</button></div>`) });
    window._rpAtts=(window._rpAtts||[]).map(a=>typeof a==='string'?{p:a,kind:'photo'}:a);
    rpAttRender();
  }
  if(!_pre.fault_time) rpAddItem();
  // 默认故障时间=现在(新建时), 提报人自动
  if(!_pre.fault_time){
    const _n=new Date();const _p=n=>String(n).padStart(2,'0');
    id('rpFaultTime').value=`${_n.getFullYear()}-${_p(_n.getMonth()+1)}-${_p(_n.getDate())}T${_p(_n.getHours())}:${_p(_n.getMinutes())}`;
  }
  id('dmFooter').innerHTML=_editing
    ? '<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveRepair()">💾 保存修改</button>'
    : '<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-w" onclick="saveRepair(true)">💾 存草稿</button><button class="btn btn-p" onclick="saveRepair()">提交报修</button>';
  id('detailModal').classList.add('show');
}
let RP_IT_CNT=0;
function rpAddItem(){
  const c=++RP_IT_CNT;
  id('rpItems').insertAdjacentHTML('beforeend',`<div id="rpi${c}" style="display:flex;gap:4px;margin-top:3px"><input class="fc" id="rpiN${c}" placeholder="故障部件名称(如: 轴承/线圈/高压胶管)" style="width:45%"><input class="fc" id="rpiF${c}" placeholder="损坏说明" style="flex:1"><button class="btn btn-o btn-sm" onclick="document.getElementById('rpi${c}').remove()">✕</button></div>`);
}
// V11.221: 故障附件分两类必传(①损坏照片 ②手写故障说明) — kind: photo/note
async function rpUpload(kind){
  const inp=kind=='note'?id('rpNoteInp'):id('rpAttInp');
  if(!inp||!inp.files.length)return;
  const fd=new FormData();fd.append('file',inp.files[0]);
  const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  const _p=r.file_path||r.path;
  if(_p){
    window._rpAtts=window._rpAtts||[];
    window._rpAtts.push({p:_p,kind:kind||'photo'});
    rpAttRender();
  } else alert(r.error||'上传失败');
  inp.value='';
}
function rpAttRender(){
  const box=id('rpAttBox');if(!box)return;
  const A=(window._rpAtts||[]);
  const icon=a=>a.kind=='note'?'✍️':'📷';
  box.innerHTML='<div style="font-size:9px;color:#666;margin-bottom:2px">已传 '+A.length+' 个（'+A.filter(a=>a.kind=='note').length+' 手写说明 / '+A.filter(a=>a.kind!=='note').length+' 损坏照片）</div>'+
    A.map((a,i)=>`<span style="font-size:9px;background:#eef;padding:2px 6px;border-radius:3px;margin-right:4px">${icon(a)} ${esc((a.p||'').split('/').pop())} <a style="color:#dc2626;cursor:pointer" onclick="window._rpAtts.splice(${i},1);rpAttRender()">✕</a></span>`).join('');
}
async function saveRepair(asDraft){
  const items=[];
  document.querySelectorAll('[id^="rpiN"]').forEach(n=>{if(n.value.trim())items.push({part_name:n.value.trim(),fault_note:document.getElementById(n.id.replace('N','F'))?.value||''})});
  const body={device_name:id('rpDev').value.trim(),device_no:id('rpDevNo').value.trim(),fault_desc:id('rpFault').value.trim(),fault_time:id('rpFaultTime').value,urgency:id('rpUrg').value,init_judge:id('rpInitJudge').value,est_cost:parseFloat(id('rpEst').value)||0,dept:id('rpDept').value.trim(),items,attachments:(window._rpAtts||[]).map(a=>typeof a==='string'?{p:a,kind:'photo'}:a),remark:id('rpRem').value.trim(),item_class:id('rpItemClass')?.value||'小件',repair_suggest:id('rpSuggest')?.value||''};
  if(!asDraft){
    if(!body.dept){alert('请选择申请部门');return}
    if(!body.device_name){alert('请填写故障设备名称');return}
    if(!body.device_no){alert('请填写设备编号');return}
    if(!body.fault_desc){alert('请填写故障现象描述');return}
    if(!body.fault_time){alert('请选择故障发生时间');return}
    if(!items.length){alert('请填写故障部件名称（如线圈/壳体/高压胶管/油封/阀门管件），至少一项');return}
    const _n=(window._rpAtts||[]).filter(a=>a.kind=='note').length, _p=(window._rpAtts||[]).filter(a=>a.kind!=='note').length;
    if(_p<1||_n<1){alert('必传附件两类：①故障部件损坏照片 ②手写故障说明(写明故障点)，各至少1张，缺一不可提交');return}
  }else if(!body.device_name){alert('草稿至少填设备名称');return}
  // V11.214: 编辑模式 — 更新已有单据(草稿/定损驳回), 保存后停在当前状态由用户选择提交
  if(window._rpEditId){
    const r=await api(`/repairs/${window._rpEditId}`,{method:'PUT',body:JSON.stringify(body)});
    if(r.success){
      const _st=await api(`/repairs/${window._rpEditId}/detail`).then(d=>d.plan.status).catch(()=> '');
      if(_st=='定损驳回'&&confirm('保存成功！该单曾被驳回，是否立即重新提交定损？')){
        const s=await api(`/repairs/${window._rpEditId}/submit`,{method:'POST',body:'{}'});
        alert(s.success?'✅ 已重新提交，通知定损人员':'提交失败：'+(s.error||''));
      } else if(_st=='草稿') {
        alert('✅ 已保存修改');
      } else alert('✅ 已保存修改');
      closeMod();loadRepairs();loadRepairs2&&loadRepairs2()
    } else alert(r.error||'保存失败');
    return;
  }
  const r=await api('/repairs',{method:'POST',body:JSON.stringify(body)});
  if(r.success){
    if(asDraft){alert('✅ 已存草稿，可继续编辑后提交');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}
    else{
      // V11.214: 一步到位 — 新建即提交(自动流转待定损+通知), 不再需要二次点列表的提交报修
      const s=await api(`/repairs/${r.id}/submit`,{method:'POST',body:'{}'});
      if(s.success){alert('✅ 报修已提交，已通知定损人员处理');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}
      else{alert('单据已创建，提交流转失败：'+(s.error||''));closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}
    }
  }
  else alert(r.error||'保存失败');
}
async function submitRepair(rid){
  if(!confirm('提交报修？提交后流转至定损确认环节'))return;
  const r=await api(`/repairs/${rid}/submit`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 报修已提交，待定损');loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function voidRepair(rid){
  // V11.232: 作废原因必填(各审批/流程节点可作废, 留痕归档)
  const reason=(window.prompt('🗑 填写作废原因（必填）：\n作废后单据标记归档，不再流转')||'').trim();
  if(!reason)return;
  if(!confirm(`确认作废该维修计划？\n作废原因：${reason}`))return;
  const r=await api(`/repairs/${rid}/void`,{method:'POST',body:JSON.stringify({reason})});
  if(r.success){alert('✅ 已作废归档');loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
// V11.232 说明书: 小额(<1000)线下执行·完工资料回传 — 上传完工照片/票据 → 待发票登记归档
function rpOfflineDone(rid){
  window._rpOffFiles=[];window._rpOffRid=rid;
  showDetail('🔨 小额维修·线下完工回传',
    `<div style="font-size:10px;color:#666;line-height:1.7">金额小于 1000 元的小额维修允许线下执行（系统留存单据、不强制线上比价/委托流程）。<br>维修完成后请由提报部门上传：<b>①维修完成照片 ②票据凭证</b>，资料回传后单据进入发票登记归档。</div>
    <div style="margin-top:8px"><label class="fl2">📷 完工照片/票据凭证 *</label><div id="rpOffBox" style="margin:4px 0"></div><input type="file" id="rpOffInp" multiple accept="image/*" style="font-size:10px" onchange="rpOffUp()"></div>
    <div style="margin-top:6px"><label class="fl2">完工说明</label><input class="fc" id="rpOffNote" placeholder="如: 线下维修完成，费用已付，附收据"></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpOfflineDo()">📤 确认完工·回传归档</button>`);
  id('detailModal').classList.add('show');
}
async function rpOffUp(){
  const inp=id('rpOffInp');
  for(const f of [...(inp.files||[])]){
    const fd=new FormData();fd.append('file',f);
    const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
    const _p=r.file_path||r.path;
    if(_p)window._rpOffFiles.push({p:_p,kind:'photo'});
  }
  inp.value='';
  id('rpOffBox').innerHTML=window._rpOffFiles.map(a=>`<span style="font-size:9px;background:#eef;padding:2px 6px;border-radius:3px;margin-right:4px">📷 ${esc((a.p||'').split('/').pop())}</span>`).join('');
}
async function rpOfflineDo(){
  if(!(window._rpOffFiles||[]).length){alert('请先上传完工照片/票据凭证(至少1张)');return}
  const r=await api(`/repairs/${window._rpOffRid}/offline-done`,{method:'POST',body:JSON.stringify({files:window._rpOffFiles,note:id('rpOffNote')?.value||''})});
  if(r.success){alert('✅ 小额线下完工已回传归档，请登记维修发票完成闭环');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
// V11.232 说明书: 原厂维修快捷调取 — 关联历史采购订单自动带出原厂联系方式
async function rpOrigFactory(rid){
  const rows=await api(`/repairs/${rid}/orig-factory`).catch(()=>[]);
  if(!rows||!rows.length){alert('未找到该设备的历史采购订单(原厂信息)。如为新增设备请走服务商比价流程。');return}
  const body=`<div style="font-size:10px;color:#666;margin-bottom:6px">🏭 以下为该设备历史采购订单对应的原厂/供应商，可直接对接原厂维保或复制联系方式用于报价。</div>
    <table class="tb" style="font-size:9.5px"><tr><th>原厂/供应商</th><th>联系人</th><th>电话</th><th>关联订单</th><th>下单日期</th></tr>
    ${rows.map(r=>`<tr><td><b>${esc(r.supplier)}</b></td><td>${esc(r.contact||'-')}</td><td>${esc(r.phone||'-')}</td><td>${esc(r.order_no||'-')}</td><td>${esc(r.order_date||'-')}</td></tr>`).join('')}</table>
    <div style="font-size:9px;color:#999;margin-top:6px">💡 提示：委外定损后请优先联系原厂报价（原厂配件保障/质保延续）；大件设备仍需≥2家比价留痕。</div>`;
  showDetail(`🏭 原厂维修调取（维修单#${rid}）`,body,'<button class="btn btn-p" onclick="closeMod()">知道了</button>');
}
async function withdrawRepair(rid){
  // V11.214: 撤回已提交报修 → 回草稿可修改(对齐采购申请撤回)
  if(!confirm('确认撤回该报修？撤回后单据回到草稿，可修改后重新提交。'))return;
  const r=await api(`/repairs/${rid}/withdraw`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已撤回，单据回到草稿');loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function showRepairDetail(rid){
  if(__guardOpen('repair:'+rid))return;
  const d=await api(`/repairs/${rid}/detail`);
  if(d.error){alert(d.error);return}
  const p=d.plan||{};
  const canLead=['系统管理员','分管领导','总经理'].includes(ME.role);
  const canBuyer=ME.role==='采购员'||canLead;
  const canOp=p.requester===ME.name||p.requester_id===ME.id||canLead;
  const fmt=v=>v==null||v===''?'—':esc(String(v));
  let h=`<div style="font-size:10.5px;line-height:1.8">
    <div style="font-size:9px;color:#666">${esc(p.plan_no)}${p.entrust_no?` · 委托单 <b>${esc(p.entrust_no)}</b>`:''} · 状态 <b>${esc(p.status)}</b> · 提报 ${esc(p.requester||'')}(${esc(p.dept||'')})</div>
    <div style="display:flex;gap:4px;margin:3px 0">${p.urgency==='紧急'?`<span class="tag" style="background:#fee2e2;color:#dc2626">⚡${esc(p.urgency)}</span>`:''}${p.repair_type?`<span class="tag" style="background:#fef3e2;color:#b45309">${esc(p.repair_type)}</span>`:''}${p.repair_suggest?`<span class="tag" style="background:#f3e8ff;color:#7c3aed" title="提报人建议(定损复核参考)">💡 建议:${esc(p.repair_suggest)}</span>`:''}${(p.est_cost||0)<1000&&p.status!=='草稿'?`<span class="tag" style="background:#fffbeb;color:#b45309">小额&lt;1000 可线下</span>`:''}${p.outer_status?`<span class="tag" style="background:#ede9fe;color:#7c3aed">${esc(p.outer_status)}</span>`:''}${p.accept_result?`<span class="tag" style="background:${p.accept_result=='通过'?'#dcfce7;color:#16a34a':'#fee2e2;color:#dc2626'}">验收${esc(p.accept_result)}</span>`:''}</div>
    ${p.status=='已作废'&&p.void_reason?`<div style="font-size:9px;color:#c0392b;background:#fdeaea;border-radius:4px;padding:3px 8px;margin:2px 0">🗑 作废原因：${esc(p.void_reason)}</div>`:''}
    ${rpFlowGuide(p.status)}
    <p><b>设备:</b> ${fmt(p.device_name)}${p.device_no?`（编号 ${fmt(p.device_no)}）`:''} ｜ <b>故障时间:</b> ${fmt((p.fault_time||'').replace('T',' '))} ｜ <b>初判:</b> ${fmt(p.init_judge)}</p>
    <p><b>故障现象:</b> ${fmt(p.fault_desc)}</p>
    <p style="font-size:10px"><b>定损意见:</b> ${fmt(p.damage_opinion)}${p.damage_time?`（${fmt((p.damage_time||'').slice(0,19))}）`:''}${p.damage_reason_cat?`<br><b>损坏原因:</b> <span style="color:#b45309">${esc(p.damage_reason_cat)}</span>${p.damage_reason_sub?` → ${esc(p.damage_reason_sub)}`:''}${p.damage_reason_note?`（${esc(p.damage_reason_note)}）`:''}</span>`:''}</p>`;
  if((d.items||[]).length)h+=`<p style="font-size:10px"><b>定损清单:</b> ${d.items.map(i=>`${esc(i.part_name)}${i.fault_note?'('+esc(i.fault_note)+')':''}`).join('、')}</p>`;
  if(p.internal_note)h+=`<p style="font-size:10px;color:#16a34a"><b>自修处理记录:</b> ${fmt(p.internal_note)}</p>`;
  if(p.convert_req_no)h+=`<p style="font-size:10px;color:#2f6fed"><b>已转物资采购申请:</b> ${esc(p.convert_req_no)}</p>`;
  const _vsel=p.vendor_selected?(()=>{try{const a=JSON.parse(p.vendor_selected);return Array.isArray(a)?a:[p.vendor_selected]}catch(e){return [p.vendor_selected]}})():[];
  if(p.vendor_selected)h+=`<p style="font-size:10px"><b>选定服务商:</b> ${esc(_vsel.join('、'))}${_vsel.length>1?'<span style="color:#888;font-size:9px">（首家为主维修厂家）</span>':''} ｜ <b>维修费合计:</b> <b style="color:#dc2626">¥${(p.quote_total||0).toFixed(0)}</b> ｜ <b>预估:</b> ¥${(p.est_cost||0).toFixed(0)}</p>`;
  if(p.start_time||p.expect_finish||p.actual_finish)h+=`<p style="font-size:10px"><b>维修进度:</b> 开工 ${fmt((p.start_time||'').slice(0,19))} ｜ 预计完工 ${fmt(p.expect_finish||p.finish_date)} ｜ 实际完工 ${fmt((p.actual_finish||'').slice(0,19))}</p>`;
  if((d.quotes||[]).length){h+=`<div style="font-size:10px"><b>服务商报价:</b><table class="tb" style="font-size:8.5px;margin-top:2px"><thead><tr><th>服务商</th><th>维修项目</th><th>金额</th><th>工期</th></tr></thead><tbody>${d.quotes.map(q=>`<tr><td><b>${esc(q.company)}</b>${_vsel.includes(q.company)?' ✅选定':''}</td><td>${esc(q.item_name||'维修')}</td><td>¥${(q.price||0).toFixed(0)}</td><td>${esc(q.duration||'')}</td></tr>`).join('')}</tbody></table></div>`}
  if((d.changes||[]).length)h+=`<div style="margin-top:4px"><b style="font-size:10px;color:#b45309">⚠️ 维修变更单（永久留痕 ${p.change_count||0}次）:</b>${d.changes.map(c=>`<div style="font-size:9px;background:#fffaf5;border:1px solid #fde3c0;border-radius:4px;padding:3px 5px;margin-top:2px">
    <b>${esc(c.add_item)}</b> 新增费用 ¥${(c.add_price||0).toFixed(0)} ${c.add_part?`· 配件:${esc(c.add_part)}`:''}${c.add_labor?`· 工时:¥${(c.add_labor||0).toFixed(0)}`:''} · 状态: <b>${esc(c.status)}</b>${c.created_by?' · 发起:'+esc(c.created_by):''}
    <div style="color:#666">四方确认: 提报人[${c.confirm1_by?esc(c.confirm1_by):'待确认'}] 采购专员[${c.confirm2_by?esc(c.confirm2_by):'待确认'}] 机电厂长[${c.confirm3_by?esc(c.confirm3_by):'待确认'}] 机修主任[${c.confirm4_by?esc(c.confirm4_by):'待确认'}]${c.status=='待确认'&&canLead?` <button class="lnk" style="color:#16a34a" onclick="rpChangeVote(${rid},${c.id},'confirm')">✓同意</button> <button class="lnk" style="color:#dc2626" onclick="rpChangeVote(${rid},${c.id},'reject')">✗驳回</button>`:''}</div></div>`).join('')}</div>`;
  if(p.accept_opinion)h+=`<p style="font-size:10px"><b>验收意见:</b> ${fmt(p.accept_opinion)}${p.accept_time?`（${fmt((p.accept_time||'').slice(0,19))}）`:''}</p>`;
  // V11.221: 大小件/验收场景/三方签字 展示
  if(p.item_class)h+=`<p style="font-size:10px"><b>物件分类:</b> ${p.item_class=='大件'?'<span class="tag" style="background:#e0e7ff;color:#4338ca">🏭 大件(三方验收)</span>':'<span class="tag" style="background:#eef2ff;color:#6366f1">🔩 小件</span>'}</p>`;
  if(p.accept_scene)h+=`<p style="font-size:10px"><b>验收场景:</b> ${fmt(p.accept_scene)}</p>`;
  if(p.accept_signs){try{const _sg=JSON.parse(p.accept_signs||'[]');if(_sg.length)h+=`<div style="font-size:9px;background:#f0f7ff;border:1px solid #d6e8ff;border-radius:4px;padding:4px 6px;margin-top:2px"><b style="color:#1e40af">🖊 三方线上签字:</b> ${_sg.map(s=>`<span style="margin-right:6px">${esc(s.role)}: <b>${esc(s.name)}</b>${s.opinion?'('+esc(s.opinion).slice(0,30)+')':''}</span>`).join('')}</div>`}catch(e){}}
  if(p.prev_gap_days>0)h+=`<p style="font-size:10px;color:#6d28d9"><b>⏱ 设备使用周期:</b> 距上次维修完成 <b>${p.prev_gap_days} 天</b>（服务商质量评估数据）</p>`;
  if(p.offline_papers){try{const _op=JSON.parse(p.offline_papers||'[]');if(_op.length)h+=`<div style="font-size:9px;background:#fff7ed;border:1px solid #fed7aa;border-radius:4px;padding:4px 6px;margin-top:2px"><b style="color:#c2410c">📎 线下签字纸质件归档(${_op.length}):</b> ${_op.map(o=>`<span style="margin-right:6px">${esc(o.by||'')} ${fmt((o.time||'').slice(5,16))} ${esc(o.opinion||'')}</span>`).join('')}</div>`}catch(e){}}
  if(p.handle_type)h+=`<p style="font-size:10px;color:#16a34a"><b>验收后处理:</b> ${fmt(p.handle_type)}</p>`;
  if(p.invoice_no)h+=`<p style="font-size:10px"><b>发票:</b> ${fmt(p.invoice_no)} ¥${(p.invoice_amount||0).toFixed(2)}</p>`;
  h+=`</div>`;
  id('dmTitle').textContent='🔧 设备维修单 '+esc(p.plan_no);
  id('dmBody').innerHTML=h;
  let foot=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="lnk" style="color:#7c5cff" onclick="showDocOps('repair_plan',${rid},'维修单 ${esc(p.plan_no)}')">🕘 操作记录</button>`;
  // 阶段操作按钮(按状态机)
  const acts=[];
  if(p.status=='草稿'&&canOp)acts.push(['📤 提交报修(待定损)','submitRepair('+rid+')']);
  if(p.status=='定损驳回'&&canOp)acts.push(['🔄 修改后重新提交','submitRepair('+rid+')']);
  if(p.status=='待定损'&&canBuyer)acts.push(['🔍 技术定损(三选一)','rpDamageOpen('+rid+')']);
  // V11.232修复: 定损审批通过前不做任何后续操作 — 移除了'定损完成待审批'下的录报价/原厂调取/线下归档入口
  // V11.216: 定损分级审批通过后(状态=审批通过) 必须可录报价 — 修复此状态无任何按钮的断链
  if(p.status=='审批通过'&&canBuyer)acts.push(['💰 录入服务商报价','rpQuoteOpen('+rid+')']);
  if(p.status=='待比价'&&canBuyer)acts.push(['💰 补录服务商报价','rpQuoteOpen('+rid+')']);
  if(p.status=='定损完成待审批'&&canBuyer)acts.push(['↩️ 撤回','withdrawRepair('+rid+')']);
  // V11.232 说明书: 小额线下通道(金额<阈值默认1000, 审批通过后免线上比价全流程) / 原厂维修快捷调取
  const _smTh=1000;
  const _isSmall=(p.est_cost||0)<_smTh;
  if(['审批通过','待比价','已选服务商'].includes(p.status)&&canBuyer&&_isSmall)acts.push(['🔨 小额线下执行·完工回传','rpOfflineDone('+rid+')']);
  if(['审批通过','待比价'].includes(p.status)&&canBuyer)acts.push(['🏭 原厂维修调取','rpOrigFactory('+rid+')']);
  // V11.221 2.0缺口①: 加急单线下审批兜底 — 上传纸质签字件归档(仅加急单显示; 草稿/待定损/定损完成待审批/审批驳回可传)
  if(p.urgency=='紧急'&&['草稿','待定损','定损完成待审批','审批驳回'].includes(p.status)&&(canLead||canBuyer||canOp))acts.push(['📎 线下签字件归档','rpOfflinePaper('+rid+')']);
  if(p.status=='待比价'&&canBuyer)acts.push(['✅ 比价选定服务商','rpSelectVendor('+rid+')']);
  if(p.status=='已选服务商'&&canBuyer)acts.push(['📄 生成维修委托单','rpEntrust('+rid+')'],['🚚 发料委外维修','rpSendOut('+rid+')']);
  if(p.status=='委外维修中')acts.push(['🔧 新增维修变更单','rpChangeOpen()'],['🕐 更新进度','rpProgress('+rid+')'],['🏁 维修完工报验','rpDone('+rid+')']);
  if(p.status=='变更待四方确认')acts.push(['🔧 查看变更并确认','showRepairDetail('+rid+')']);
  if(p.status=='验收不通过返修')acts.push(['🏁 返修完工再报验','rpDone('+rid+')']);
  if(p.status=='待回厂验收'&&canBuyer)acts.push(['✅ 联合性能验收','rpAccept('+rid+')']);
  if(p.status=='验收通过'&&canBuyer)acts.push(['📦 处理(归还/回收入库)','rpHandle('+rid+')']);
  if(p.status=='待发票登记'&&canBuyer)acts.push(['🧾 登记维修发票','rpInvoice('+rid+')']);
  foot=`<button class="btn btn-o" onclick="closeMod()">关闭</button>`+`<button class="btn btn-o btn-sm" onclick="window.open('/api/repairs/${rid}/download','_blank')">⬇️ 下载维修单</button>`+acts.map(a=>`<button class="btn btn-p btn-sm" onclick="${a[1]}${/^(rpDamageOpen|rpQuoteOpen|rpSelectVendor|rpAccept|rpHandle|rpInvoice|showRepairDetail|rpOfflinePaper)\(/.test(a[1])?'':';closeMod()'}">${a[0]}</button>`).join('');
  id('dmFooter').innerHTML=foot;
  id('detailModal').classList.add('show');
  window._rpChangeId=rid;
}
// ===== V11.210 阶段动作: 定损三选一 / 服务商报价 / 选商 / 委托 / 发料 / 进度 / 完工 / 验收 / 处理 / 发票 =====
async function rpDamageOpen(rid){
  // V11.232: 复核参考 — 载入提报人建议定损与提报人
  try{
    const _pg=await api(`/repairs/${rid}/detail`).catch(()=>null);
    window._RP_SUG=(_pg&&_pg.plan&&_pg.plan.repair_suggest)||'';
    window._RP_SUG_BY=(_pg&&_pg.plan&&_pg.plan.requester)||'';
  }catch(e){window._RP_SUG='';}
  // V11.224 模块六: 定损弹窗加「设备损坏原因」标准化级联(一级+二级, 其他原因可手填)
  const DCATS={
    '设计制造缺陷':['设备设计不合理','原材料/零部件质量缺陷','制造装配错误','出厂自带故障'],
    '操作使用不当':['操作人员误操作','违规操作','缺乏操作经验','日常使用不规范','超负荷使用'],
    '维护保养缺失':['未按规定定期保养','润滑不良','保养不到位','备件更换不及时'],
    '自然老化磨损':['零部件正常磨损','设备老化','疲劳损伤','锈蚀腐蚀'],
    '电气/动力故障':['电压异常','短路/断路','供电中断','电机故障','线路老化损坏'],
    '机械/物理损坏':['碰撞/冲击损坏','断裂','变形','松动','密封失效','泄漏'],
    '自然灾害/不可抗力':['火灾','水灾','地震','雷击','极端天气损坏'],
    '其他原因':['其他(请手动补充说明)']
  };
  window._RP_DCATS=DCATS;
  const catOpts=Object.keys(DCATS).map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  const subSel=c=>`<select class="fc" id="rpDSub" onchange="rpSubNote()" style="flex:1.4"><option value="">-- 请选择二级明细 --</option>${(DCATS[c]||[]).map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>`;
  id('dmTitle').textContent='🔍 技术定损（三选一）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;line-height:1.7">技术判定后三选一：内部自修 / 外部厂家委外维修 / 建议直接更换新设备（可一键转物资采购申请）。支持驳回报修。</div>
    ${window._RP_SUG?`<div style="border:1px solid #e9d5ff;background:#faf5ff;border-radius:6px;padding:5px 8px;margin-top:4px;font-size:9.5px;color:#6b21a8">💡 提报人建议定损：<b>${esc(window._RP_SUG)}</b>（提报人 ${esc(window._RP_SUG_BY||'')}）— 复核后正式确定下方结果</div>`:''}
    <div style="border:1px solid #fde3c0;background:#fffdf7;border-radius:6px;padding:6px;margin-top:4px">
      <label style="font-size:10px;font-weight:600;color:#b45309">🔧 设备损坏原因 *（必选，标准化分类）</label>
      <div style="display:flex;gap:4px;margin-top:3px;flex-wrap:wrap">
        <select class="fc" id="rpDCat" style="flex:1" onchange="rpSubLoad()"><option value="">-- 请选择一级分类 --</option>${catOpts}</select>
        <span id="rpSubWrap" style="display:flex;flex:1.4;gap:4px">${subSel('')}</span>
      </div>
      <div class="fg" style="margin-top:3px"><label class="fl2">补充说明(选填)</label><input class="fc" id="rpDNote" placeholder="损坏原因补充说明（其他原因必填具体说明）"></div>
    </div>
    <div style="border:1px solid var(--b);border-radius:6px;padding:6px;margin-top:4px">
      <label style="font-size:10px;font-weight:600">1️⃣ 内部自修</label>
      <div class="fg"><label class="fl2">自修处理记录 *</label><textarea class="fc" id="rpDInt" rows="2" placeholder="如: 更换轴承, 车间自行修复"></textarea></div>
      <button class="btn btn-p btn-sm" onclick="rpDamageDo(${rid},'internal')">✅ 确认内部自修闭环</button>
    </div>
    <div style="border:1px solid var(--b);border-radius:6px;padding:6px;margin-top:4px">
      <label style="font-size:10px;font-weight:600">2️⃣ 外部厂家委外维修</label>
      <div class="fg"><label class="fl2">预估维修总金额 *</label><input class="fc" id="rpDEst" type="number" min="0" placeholder="按金额走分级审批"></div>
      <div style="border-top:1px dashed #ddd;margin:4px 0"><label class="fl2">定损清单(故障部位/需维修更换部件)</label><div id="rpDItems"></div><button class="btn btn-o btn-sm" onclick="rpDAdd()">+ 添加定损项</button></div>
      <button class="btn btn-w btn-sm" onclick="rpDamageDo(${rid},'external')">📤 确认委外维修(转审批)</button>
    </div>
    <div style="border:1px solid var(--b);border-radius:6px;padding:6px;margin-top:4px">
      <label style="font-size:10px;font-weight:600">3️⃣ 建议直接更换新设备</label>
      <div style="font-size:9px;color:#888">一键携带设备信息转生成物资采购申请，本维修单归档。</div>
      <button class="btn btn-o btn-sm" style="margin-top:3px" onclick="rpDamageDo(${rid},'replace')">🔄 转物资采购申请</button>
    </div>
    <div style="border:1px solid #fee2e2;border-radius:6px;padding:6px;margin-top:4px">
      <label style="font-size:10px;font-weight:600;color:#dc2626">↩️ 驳回报修</label>
      <div class="fg"><label class="fl2">驳回原因 *</label><input class="fc" id="rpDRej"></div>
      <button class="btn btn-sm" style="background:#fee2e2;color:#dc2626" onclick="rpDamageDo(${rid},'reject')">↩️ 退回提报人修改</button>
    </div>`;
  rpDAdd();
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button>';
}
function rpSubLoad(){
  const cat=id('rpDCat').value;
  const subs=window._RP_DCATS[cat]||[];
  id('rpSubWrap').innerHTML=`<select class="fc" id="rpDSub" onchange="rpSubNote()" style="flex:1.4"><option value="">-- 请选择二级明细 --</option>${subs.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>`;
  rpSubNote();
}
function rpSubNote(){
  // 选"其他原因-其他(请手动补充说明)"时聚焦备注框提示
  const cat=id('rpDCat')?.value,sub=id('rpDSub')?.value;
  const note=id('rpDNote');
  if(note&&cat=='其他原因'){note.placeholder='⚠️ 其他原因必填：请补充具体损坏原因说明';note.style.borderColor='#e67e22'}
  else if(note){note.placeholder='损坏原因补充说明（选填）';note.style.borderColor=''}
}
function rpDamageReasonVal(){
  // 收集损坏原因 → {cat,sub,note}
  const cat=id('rpDCat')?.value||'',sub=id('rpDSub')?.value||'',note=(id('rpDNote')?.value||'').trim();
  if(cat=='其他原因'&&!note){alert('「其他原因」请补充填写具体损坏原因说明');return null}
  return {cat,sub:sub=='(其他(请手动补充说明))'?'':sub,note};
}
// V11.224 模块六: 损坏原因维度统计(设备故障频次/维修成本, 设备管理数据支撑)
async function showDamageStats(){
  if(__guardOpen('dmgstat'))return;
  showDetail('📈 设备损坏原因统计','<div class="loading">加载中...</div>','<button class="btn btn-o" onclick="closeMod()">关闭</button>');
  const d=await api('/repairs/damage-stats').catch(e=>({error:(e.error||e.message)}));
  if(d.error){id('dmBody').innerHTML=`<div style="color:#c0392b;padding:8px">❌ ${esc(d.error)}</div>`;return}
  const cats=d.by_cat||[];
  let h='<div style="font-size:9px;color:#666;margin-bottom:6px">按定损单「设备损坏原因」统计设备故障频次与维修成本，为设备管理/维保计划提供数据支撑（数据源：已完成定损的维修单）。</div>';
  if(!cats.length){h+='<div style="color:#999;padding:12px;text-align:center">暂无定损原因数据 — 维修单完成技术定损并选择损坏原因后自动纳入统计</div>';id('dmBody').innerHTML=h;return}
  const totalF=cats.reduce((s,x)=>s+x.freq,0),totalC=cats.reduce((s,x)=>s+(x.cost_total||0),0);
  h+=`<div style="display:flex;gap:6px;margin-bottom:6px;font-size:9px"><span style="background:#eef2f8;padding:3px 10px;border-radius:10px">故障总数 <b>${totalF}</b></span><span style="background:#eef2f8;padding:3px 10px;border-radius:10px">维修成本合计 <b>¥${totalC.toFixed(0)}</b></span></div>`;
  h+='<table class="tb" style="font-size:9px"><thead><tr><th>一级分类</th><th>故障次数</th><th>占比</th><th>维修成本</th><th>二级明细(次数/成本)</th></tr></thead><tbody>';
  cats.forEach(x=>{
    const pct=(totalF?(x.freq/totalF*100):0).toFixed(1);
    const subs=(x.subs||[]).map(s=>`<span style="display:inline-block;background:#f6f8fb;border-radius:3px;padding:1px 5px;margin:1px">${esc(s.sub)} ${s.freq}次${s.cost?`/¥${Number(s.cost).toFixed(0)}`:''}</span>`).join('');
    h+=`<tr><td><b>${esc(x.cat)}</b></td><td style="color:#dc2626;font-weight:700">${x.freq}</td><td>${pct}%</td><td>¥${Number(x.cost_total||0).toFixed(0)}</td><td>${subs||'<span style="color:#ccc">—</span>'}</td></tr>`;
  });
  h+='</tbody></table>';
  id('dmBody').innerHTML=h;
}
let RP_D_CNT=0;
function rpDAdd(){
  const c=++RP_D_CNT;
  id('rpDItems').insertAdjacentHTML('beforeend',`<div id="rpdi${c}" style="display:flex;gap:4px;margin-top:3px"><input class="fc" id="rpdN${c}" placeholder="部件/部位(如: 电机轴承)" style="flex:1"><input class="fc" id="rpdF${c}" placeholder="损坏说明" style="flex:1"><button class="btn btn-o btn-sm" onclick="document.getElementById('rpdi${c}').remove()">✕</button></div>`);
}
async function rpDamageDo(rid,act){
  const body={action:act,opinion:'',items:[]};
  // V11.224 模块六: 三分支定损前必选损坏原因(标准化)
  if(act!=='reject'){
    const rv=rpDamageReasonVal();
    if(!rv)return;
    body.damage_reason_cat=rv.cat;body.damage_reason_sub=rv.sub;body.damage_reason_note=rv.note;
  }
  if(act=='internal'){
    body.internal_note=id('rpDInt').value.trim();
    if(!body.internal_note){alert('请填写自修处理记录');return}
  }else if(act=='external'){
    body.est_cost=parseFloat(id('rpDEst').value)||0;
    document.querySelectorAll('[id^="rpdN"]').forEach(n=>{if(n.value.trim())body.items.push({part_name:n.value.trim(),fault_note:document.getElementById(n.id.replace('N','F'))?.value||''})});
    if(!body.items.length){alert('请添加定损清单(至少1项需维修部件)');return}
    if(!body.est_cost){alert('请填预估维修总金额');return}
  }else if(act=='reject'){
    body.reason=id('rpDRej').value.trim();
    if(!body.reason){alert('请填写驳回原因');return}
  }
  const r=await api(`/repairs/${rid}/damage`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert(act=='internal'?'✅ 内部自修，单据归档':act=='external'?'✅ 委外维修，已转金额分级审批':act=='replace'?'✅ 已转物资采购申请，维修单归档':'↩️ 已驳回报修');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}
  else alert(r.error||'操作失败');
}
// 服务商报价录入弹窗(节点4)
async function rpQuoteOpen(rid){
  id('dmTitle').textContent='💰 录入维修服务商报价';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;line-height:1.7">调取供应商档案选择服务商，录入报价明细（维修项目/配件费/工时费/合计/工期/质保）。可录多家比价。</div>
    <div class="fr"><div class="fg"><label class="fl2">维修服务商 *</label><select class="fc" id="rpQCo"><option value="">请选择(供应商档案)</option></select></div>
    <div class="fg"><label class="fl2">质保期限</label><input class="fc" id="rpQW" placeholder="如: 6个月"></div></div>
    <div class="fg"><label class="fl2">预计完工日期</label><input class="fc" id="rpQF" type="date"></div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px"><label class="fl2">报价明细</label><div id="rpQItems"></div><button class="btn btn-o btn-sm" style="margin-top:4px" onclick="rpQAdd()">+ 添加维修项目</button></div>
    <div style="font-size:10px;margin-top:4px">合计: <b id="rpQTotal" style="color:#dc2626">¥0</b></div>`;
  api('/suppliers').then(ss=>{id('rpQCo').innerHTML='<option value="">请选择</option>'+ss.map(s=>`<option>${esc(s.name)}</option>`).join('')});
  rpQAdd();
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpQuoteSave('+rid+')">💾 保存该服务商报价</button>';
}
let RP_Q_CNT=0;
function rpQAdd(){
  const c=++RP_Q_CNT;
  id('rpQItems').insertAdjacentHTML('beforeend',`<div id="rpqi${c}" style="display:flex;gap:3px;margin-top:3px;align-items:center">
    <input class="fc" id="rpqN${c}" placeholder="维修项目" style="flex:1">
    <input class="fc" id="rpqP${c}" type="number" placeholder="配件费" style="width:70px" oninput="rpQCalc()">
    <input class="fc" id="rpqL${c}" type="number" placeholder="工时费" style="width:70px" oninput="rpQCalc()">
    <input class="fc" id="rpqD${c}" placeholder="工期" style="width:70px">
    <button class="btn btn-o btn-sm" onclick="document.getElementById('rpqi${c}').remove();rpQCalc()">✕</button></div>`);
}
function rpQCalc(){
  let t=0;
  document.querySelectorAll('[id^="rpqP"]').forEach(n=>{t+=parseFloat(n.value)||0});
  document.querySelectorAll('[id^="rpqL"]').forEach(n=>{t+=parseFloat(n.value)||0});
  const el=id('rpQTotal');if(el)el.textContent='¥'+t.toFixed(0);
  return t;
}
async function rpQuoteSave(rid){
  const company=id('rpQCo').value;
  if(!company){alert('请选择维修服务商');return}
  const quotes=[];
  document.querySelectorAll('[id^="rpqN"]').forEach(n=>{
    const m=n.id.match(/rpqN(\d+)/);if(!m)return;
    const c2=m[1];
    const part=parseFloat(id('rpqP'+c2).value)||0, labor=parseFloat(id('rpqL'+c2).value)||0;
    if(n.value.trim()||part||labor)quotes.push({item_name:n.value.trim()||'维修',part_cost:part,labor_cost:labor,price:part+labor,duration:id('rpqD'+c2).value||''});
  });
  if(!quotes.length){alert('请添加至少1条报价明细');return}
  const r=await api(`/repairs/${rid}/quote`,{method:'POST',body:JSON.stringify({company,quotes,warranty:id('rpQW').value,finish_date:id('rpQF').value})});
  if(r.success){alert('✅ 报价已保存，可继续录入其他服务商或比价选商');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}
  else alert(r.error||'失败');
}
// 比价选定服务商(V11.228: 支持多家入围/备选, 候选=报价服务商+系统供应商)
async function rpSelectVendor(rid){
  const d=await api(`/repairs/${rid}/detail`);
  const qs=d.quotes||[];
  const sups=await api('/suppliers',{noCache:true}).catch(()=>[]);
  const seen={},cands=[];
  (qs||[]).forEach(q=>{if(q.company&&!seen[q.company]){seen[q.company]=1;cands.push({name:q.company,src:'报价'})}});
  (sups||[]).forEach(s=>{if(s.name&&!seen[s.name]){seen[s.name]=1;cands.push({name:s.name,src:'供应商库'})}});
  if(!cands.length){alert('暂无候选服务商, 先录入报价或在供应商管理添加');return}
  id('dmTitle').textContent='✅ 比价选定服务商(可多选)' ;
  id('dmBody').innerHTML=`<div style="font-size:10px;line-height:1.7">候选=本单报价服务商+系统供应商库，可<b>勾选多家</b>入围/备选（勾选顺序第一家为主维修厂家）；各家报价金额自动合计：</div>
    <table class="tb" style="font-size:9px"><thead><tr><th></th><th>服务商</th><th>来源</th><th>本单报价</th><th>工期</th></tr></thead><tbody>
    ${cands.map(c=>{const q=(qs||[]).filter(x=>x.company===c.name);const amt=q.reduce((s,x)=>s+(x.price||0),0);const dur=q.map(x=>x.duration||'').filter(Boolean).join('/')||'-';return `<tr><td><input type="checkbox" name="rpV" value="${esc(c.name)}"></td><td><b>${esc(c.name)}</b></td><td style="font-size:8.5px;color:#888">${c.src==='报价'?'📋 已报价':'🏢 供应商库'}</td><td>${amt>0?'¥'+amt.toFixed(0):'<span style="color:#bbb">未报价</span>'}</td><td style="font-size:8.5px">${esc(dur)}</td></tr>`}).join('')}
    </tbody></table>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpSelectDo('+rid+')">✅ 选定服务商</button>';
}
async function rpSelectDo(rid){
  const sels=[...document.querySelectorAll('input[name="rpV"]:checked')].map(x=>x.value);
  if(!sels.length){alert('请至少选择一家服务商');return}
  const r=await api(`/repairs/${rid}/select-vendor`,{method:'POST',body:JSON.stringify({companies:sels})});
  if(r.success){alert('✅ 已选定'+(r.companies||sels).length+'家: '+(r.companies||sels).join('、'));closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpEntrust(rid){
  const r=await api(`/repairs/${rid}/entrust`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 维修委托单已生成: '+r.entrust_no);loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpSendOut(rid){
  if(!confirm('确认设备发往委外维修？发料后设备标记"委外维修中"，与厂内库存区分。'))return;
  const r=await api(`/repairs/${rid}/send-out`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已发料，设备委外维修中');loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpProgress(rid){
  id('dmTitle').textContent='🕐 更新维修进度';
  id('dmBody').innerHTML=`<div class="fr"><div class="fg"><label class="fl2">预计完工日期</label><input class="fc" id="rpExF" type="date"></div>
    <div class="fg"><label class="fl2">开工时间</label><input class="fc" id="rpST" type="datetime-local" step="1"></div></div>
    <div class="fg"><label class="fl2">进度备注</label><input class="fc" id="rpPR"></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpProgressDo('+rid+')">💾 保存进度</button>';
}
async function rpProgressDo(rid){
  const r=await api(`/repairs/${rid}/progress`,{method:'POST',body:JSON.stringify({expect_finish:id('rpExF').value,start_time:id('rpST').value,remark:id('rpPR').value})});
  if(r.success){alert('✅ 进度已更新');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpDone(rid){
  if(!confirm('厂家确认维修完成？完成后发起回厂联合性能验收'))return;
  const r=await api(`/repairs/${rid}/done`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已报完工，待回厂联合验收');loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
// 维修变更单弹窗(节点5, 四方确认, 永久留痕)
async function rpChangeOpen(){
  const rid=window._rpChangeId;
  id('dmTitle').textContent='🔧 维修变更单（四方确认）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;line-height:1.7;color:#b45309;background:#fef3c7;padding:6px;border-radius:4px">⚠️ 维修中发现<b>新增损坏部件</b>必须走维修变更单（不允许直接改原单据）。变更记录永久留痕不可删除；须<b>报修提报人/采购专员/机电厂长/机修车间主任四方确认</b>通过后新增费用才计入总维修费。</div>
    <div class="fg" style="margin-top:4px"><label class="fl2">新增维修项目 *</label><input class="fc" id="rpChItem" placeholder="如: 轴套也损坏需更换"></div>
    <div class="fr"><div class="fg"><label class="fl2">新增配件费(元)</label><input class="fc" id="rpChPart" type="number" min="0" value="0" oninput="rpChCalc()"></div>
    <div class="fg"><label class="fl2">新增工时费(元)</label><input class="fc" id="rpChLabor" type="number" min="0" value="0" oninput="rpChCalc()"></div></div>
    <div class="fg"><label class="fl2">新增总费用 <b id="rpChTotal" style="color:#dc2626">¥0</b></label><input class="fc" id="rpChPrice" type="hidden"></div>
    <div class="fg"><label class="fl2">变更原因 *</label><input class="fc" id="rpChReason" placeholder="如: 拆解后发现轴承座也开裂"></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpChangeSave('+rid+')">📤 提交变更(待四方确认)</button>';
}
function rpChCalc(){
  const t=(parseFloat(id('rpChPart').value)||0)+(parseFloat(id('rpChLabor').value)||0);
  id('rpChTotal').textContent='¥'+t;
  id('rpChPrice').value=t;
}
async function rpChangeSave(rid){
  const item=id('rpChItem').value.trim();
  if(!item){alert('请填写新增维修项目');return}
  if(!id('rpChReason').value.trim()){alert('请填写变更原因');return}
  const r=await api(`/repairs/${rid}/change`,{method:'POST',body:JSON.stringify({add_item:item,add_price:id('rpChPrice').value||0,add_part:id('rpChPart').value||0,add_labor:id('rpChLabor').value||0,change_reason:id('rpChReason').value.trim()})});
  if(r.success){alert('✅ 变更单已提交，推送四方确认');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpChangeVote(rid,cid,act){
  const r=await api(`/repairs/${rid}/change-confirm`,{method:'POST',body:JSON.stringify({action:act,change_id:cid})});
  if(r.success){
    if(act=='reject')alert('✗ 已驳回该变更（费用不生效，永久留痕）');
    else if(r.all_done)alert('✅ 四方确认完成，新增费用已计入维修总价');
    else alert('✅ 已确认（当前同意 '+[r.confirm1_by,r.confirm2_by,r.confirm3_by,r.confirm4_by].filter(Boolean).length+'/4 方）');
    closeMod();loadRepairs();loadRepairs2&&loadRepairs2()
  }else alert(r.error||'失败');
}
async function rpAccept(rid){
  // V11.221: 验收分大小件 — 小件单方(部门负责人)/大件三方(机电部+申请部门领导+采购专员) + 验收场景
  const _d=await api(`/repairs/${rid}/detail`).catch(()=>({}));
  const _ic=(_d.plan&&_d.plan.item_class)||'小件';
  window._rpAccIc=_ic;
  id('dmTitle').textContent='✅ '+( _ic=='大件'?'大件三方签字验收':'小件线上验收')+'（服务类验收）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;line-height:1.7;color:#b45309;background:#fef3c7;padding:6px;border-radius:4px">⚠️ 性能验收：验证设备<b>功能恢复</b>（试运行/负载测试），不能只填外观合格。${_ic=='大件'?'<br>📌 本单为<b>大件</b>（大型电机/减速机等），需 机电部+申请部门领导+采购专员 三方线上签字确认。':''}</div>
    <div class="fr"><div class="fg"><label class="fl2">维修物件分类 *</label><select class="fc" id="rpAccIc"><option ${_ic=='小件'?'selected':''}>小件</option><option ${_ic=='大件'?'selected':''}>大件</option></select></div>
    <div class="fg"><label class="fl2">验收场景 *</label><select class="fc" id="rpAccSc"><option>回厂安装后验收</option><option>服务商出厂验收</option></select></div></div>
    <div class="fg"><label class="fl2">验收结果 *</label><select class="fc" id="rpAR"><option value="">请选择</option><option value="pass">✅ 验收通过</option><option value="fail">↩️ 验收不通过（退回服务商返修）</option></select></div>
    <div class="fg"><label class="fl2">性能验收意见 *</label><textarea class="fc" id="rpAO" rows="2" placeholder="如: 试运行2小时无异常, 负载达额定90%"></textarea></div>
    <div id="rpAccSigns" style="display:none;border:1px solid #dbeafe;background:#f5f9ff;border-radius:6px;padding:6px;margin-top:4px">
      <div style="font-size:10px;font-weight:700;color:#1e40af">🖊 大件三方线上签字（每方填姓名+验收意见）</div>
      <div style="display:flex;gap:8px;margin-top:4px" id="rpAccSignRow"></div>
    </div>
    <div style="margin-top:4px"><label class="fl2">测试报告/验收说明/运行照片</label><div id="rpAccBox"></div><input type="file" id="rpAccInp" multiple accept="image/*" style="font-size:10px" onchange="rpAccUp()"></div>`;
  window._rpAccFiles=[];
  // 大小件切换: 大件显示三方签字区
  id('rpAccIc').onchange=function(){_rpAccSignsToggle()};
  _rpAccSignsToggle();
  function _rpAccSignsToggle(){
    const isBig=id('rpAccIc').value=='大件';
    id('rpAccSigns').style.display=isBig?'':'none';
    if(isBig&&!document.querySelector('#rpAccSignRow .acc-sign')){
      ['机电部','申请部门领导','采购专员'].forEach(role=>{
        id('rpAccSignRow').insertAdjacentHTML('beforeend',`<div class="acc-sign" style="flex:1;border:1px solid #bfdbfe;border-radius:4px;padding:4px">
          <div style="font-size:9px;color:#1e40af;font-weight:600">${role}</div>
          <input class="fc" id="rpSigName_${role}" placeholder="姓名" style="font-size:10px;margin-top:3px">
          <textarea class="fc" id="rpSigOp_${role}" rows="2" placeholder="验收意见" style="font-size:10px;margin-top:3px"></textarea></div>`);
      });
    }
  }
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpAcceptDo('+rid+')">📤 提交验收</button>';
}
async function rpAccUp(){
  const inp=id('rpAccInp');if(!inp||!inp.files.length)return;
  const fd=new FormData();fd.append('file',inp.files[0]);
  const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  // V11.217: 同维修附件bug — 后端返回file_path, 读r.path字段不存在
  const _p=r.file_path||r.path;
  if(_p){window._rpAccFiles=window._rpAccFiles||[];window._rpAccFiles.push(_p);id('rpAccBox').innerHTML=window._rpAccFiles.map(p=>`<span style="font-size:9px;background:#eef;padding:2px 6px;border-radius:3px;margin-right:4px">📎 ${esc(p.split('/').pop())}</span>`).join('')}
  else alert(r.error||'上传失败');
  inp.value='';
}
async function rpAcceptDo(rid){
  const result=id('rpAR').value, opinion=id('rpAO').value.trim();
  const ic=id('rpAccIc').value, scene=id('rpAccSc').value;
  if(!result){alert('请选择验收结果');return}
  if(result=='pass'&&!opinion){alert('验收通过必须填写性能验收意见（功能恢复验证），不能只填外观合格');return}
  let signs=[];
  if(ic=='大件'&&result=='pass'){
    ['机电部','申请部门领导','采购专员'].forEach(role=>{
      const nm=id('rpSigName_'+role)?.value.trim(), op=id('rpSigOp_'+role)?.value.trim();
      signs.push({role,name:nm||'',opinion:op||''});
    });
    const bad=signs.filter(s=>!s.name||!s.opinion);
    if(bad.length){alert('大件验收通过需三方线上签字齐全：'+(bad.map(s=>s.role).join('、'))+' 未填全（姓名+意见）');return}
  }
  const r=await api(`/repairs/${rid}/accept`,{method:'POST',body:JSON.stringify({result,opinion,files:window._rpAccFiles||[],item_class:ic,scene,signs})});
  if(r.success){alert(result=='pass'?'✅ 验收通过('+ic+'/'+scene+')':'↩️ 已退回服务商返修');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpHandle(rid){
  id('dmTitle').textContent='📦 验收后实物处理';
  id('dmBody').innerHTML=`<div style="font-size:10px;line-height:1.7">验收通过后选择处理方式（委外维修状态解除，库存数据同步更新）：</div>
    <div style="display:flex;gap:6px;margin-top:6px"><button class="btn btn-p btn-sm" style="flex:1" onclick="rpHandleDo(${rid},'return_dept')">🏭 直接归还使用部门</button>
    <button class="btn btn-w btn-sm" style="flex:1" onclick="rpHandleDo(${rid},'warehouse')">📦 办理回收入库</button></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button>';
}
async function rpHandleDo(rid,ht){
  const r=await api(`/repairs/${rid}/handle`,{method:'POST',body:JSON.stringify({handle_type:ht})});
  if(r.success){alert(ht=='return_dept'?'✅ 已归还使用部门':'✅ 已办理回收入库');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}
async function rpInvoice(rid){
  const d=await api(`/repairs/${rid}/detail`);
  id('dmTitle').textContent='🧾 登记维修发票';
  id('dmBody').innerHTML=`<div style="font-size:10px">维修费用归集：单号 ${esc(d.plan?.plan_no||'')}，维修费合计 ¥${(d.plan?.quote_total||0).toFixed(0)}（归集对应部门/设备），登记发票后进入付款流程。</div>
    <div class="fg" style="margin-top:6px"><label class="fl2">发票号码 *</label><input class="fc" id="rpInvNo"></div>
    <div class="fg"><label class="fl2">发票金额(元)</label><input class="fc" id="rpInvAmt" type="number" min="0" value="${d.plan?.quote_total||0}"></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpInvoiceDo('+rid+')">💾 登记发票并归档</button>';
}
async function rpInvoiceDo(rid){
  const inv=id('rpInvNo').value.trim();
  if(!inv){alert('请填写发票号码');return}
  const r=await api(`/repairs/${rid}/invoice`,{method:'POST',body:JSON.stringify({invoice_no:inv,invoice_amount:parseFloat(id('rpInvAmt').value)||0})});
  if(r.success){alert('✅ 发票已登记，维修单归档');closeMod();loadRepairs();loadRepairs2&&loadRepairs2()}else alert(r.error||'失败');
}

// V11.221 2.0缺口①: 加急线下审批兜底 — 上传线下签字纸质件归档; 审批节点可勾选"线下审批通过"(仅加急)
async function rpOfflinePaper(rid){
  const d=await api(`/repairs/${rid}/detail`).catch(()=>({}));
  const p=d.plan||{};
  id('dmTitle').textContent='📎 线下签字纸质件归档';
  const canFlow=(p.status=='定损完成待审批')&&(p.urgency=='紧急');
  id('dmBody').innerHTML=`
    <div style="font-size:10px;line-height:1.7">线下签字纸质件（照片/扫描件）上传归档，全程留痕可追溯。${p.urgency=='紧急'?'<b style="color:#dc2626">本单为加急</b>，可在审批节点勾选线下审批通过；':''}普通单据仍须走线上审批流。</div>
    <div class="fg" style="margin-top:6px"><label class="fl2">签字件照片/扫描件 *</label><div id="rpOffBox"></div><input type="file" id="rpOffInp" multiple accept="image/*" style="font-size:10px" onchange="rpOffUp()"></div>
    <div class="fg"><label class="fl2">线下签字说明</label><textarea class="fc" id="rpOffOp" rows="2" placeholder="如: 部门主管/机电厂长/生产厂长线下签字同意，原件已扫描归档"></textarea></div>
    ${canFlow?'<label style="display:flex;gap:6px;align-items:center;font-size:10px;margin-top:4px"><input type="checkbox" id="rpOffApprove"> 加急线下审批完成（视同审批通过，直接流转报价环节）</label>':''}`;
  window._rpOffFiles=[];
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="rpOfflineDo('+rid+')">💾 上传归档</button>';
}
async function rpOffUp(){
  const inp=id('rpOffInp');if(!inp||!inp.files.length)return;
  for(const f of inp.files){
    const fd=new FormData();fd.append('file',f);
    const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
    const _p=r.file_path||r.path;
    if(_p){window._rpOffFiles=window._rpOffFiles||[];window._rpOffFiles.push(_p)}
    else{alert(r.error||'上传失败');return}
  }
  id('rpOffBox').innerHTML=(window._rpOffFiles||[]).map(p=>`<span style="font-size:9px;background:#eef;padding:2px 6px;border-radius:3px;margin-right:4px">📎 ${esc(p.split('/').pop())}</span>`).join('');
  inp.value='';
}
async function rpOfflineDo(rid){
  const files=window._rpOffFiles||[];
  if(!files.length){alert('请先上传线下签字纸质件');return}
  const opinion=id('rpOffOp')?.value.trim()||'';
  const approve=!!(id('rpOffApprove')&&id('rpOffApprove').checked);
  const r=await api(`/repairs/${rid}/offline-paper`,{method:'POST',body:JSON.stringify({files,opinion,approve})});
  if(r.success){
    alert(r.flowed?'✅ 线下签字件已归档，加急单已线下审批通过(流转报价环节)':'✅ 线下签字件已归档留痕');
    closeMod();loadRepairs();loadRepairs2&&loadRepairs2();
  } else alert(r.error||'归档失败');
}

// ============ V11.319 供应商退货(需求文档模块三.2: 当月作废 / 跨月红字入库) ============
async function openSupplierReturns(){
  let list=[]; try{ list=await api('/supplier-returns',{noCache:true}); }catch(e){}
  window._srList=list||[];
  const rows=(list||[]).map(x=>{
    const _m=String(x.mode||'');
    const stc=x.status=='已完成'?'#e8f5e9':x.status=='审批通过'?'#e3f2fd':x.status=='待审批'?'#fff8e1':x.status=='已作废'?'#f5f5f5':'#fdecea';
    let ops=`<button class="lnk" onclick="srDetail(${x.id})">查看</button>`;
    if(['草稿','已驳回'].includes(x.status))ops+=` <button class="lnk" style="color:#1565c0;font-weight:600" onclick="srSubmit(${x.id})">📤 提交审批</button>`;
    if(x.status=='审批通过')ops+=` <button class="lnk" style="color:var(--o);font-weight:600" onclick="srFlush(${x.id})">⚡ 执行冲减</button>`;
    if(['草稿','待审批','已驳回'].includes(x.status))ops+=` <button class="lnk" style="color:#c0392b" onclick="srVoid(${x.id})">作废</button>`;
    return `<tr><td>${esc(x.return_no)}</td><td>${esc(x.supplier||'-')}</td><td>${esc(x.receiving_no||'-')}</td>
      <td><span class="tag" style="background:${_m.indexOf('当月')>=0?'#e8f5e9':'#e3f2fd'};color:${_m.indexOf('当月')>=0?'#2e7d32':'#1565c0'}">${esc(_m)}</span>${x.part_used?' <span class="tag" style="background:#fff3e0;color:#c62828">已部分领用</span>':''}</td>
      <td>${x.item_count||0} 项</td><td>¥${x.total_amount||0}</td>
      <td><span class="tag" style="background:${stc}">${esc(x.status)}</span>${x.red_no?`<div style="font-size:9px;color:#999">红字单 ${esc(x.red_no)}</div>`:''}</td>
      <td>${esc(x.reason||'')}</td><td>${ops}</td></tr>`;
  }).join('');
  id('dmTitle').textContent='↩️ 供应商退货（当月作废 / 跨月红字冲减）';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#666;margin-bottom:6px">质量不合格 / 供应商多发 / 买错 → 退回供应商。<b>当月未结账</b>：作废原入库单并回退库存；<b>跨月</b>：生成红字入库单，冲减库存数量与成本，并同步采购端订单。已部分领用的物资：审批通过后先冲销领用出库记录，再冲销入库。审批通过后库存自动冲减。</div>
    <div style="display:flex;gap:6px;margin-bottom:6px">
      <button class="btn btn-p btn-sm" onclick="srNewForm()">➕ 新建退货单</button>
      <button class="btn btn-o btn-sm" onclick="openSupplierReturns()">🔄 刷新</button></div>
    <div style="max-height:48vh;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:10px">
      <tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">退货单号</th><th style="border:1px solid #dfe6f0;padding:3px">供应商</th><th style="border:1px solid #dfe6f0;padding:3px">原入库单</th><th style="border:1px solid #dfe6f0;padding:3px">处理方式</th><th style="border:1px solid #dfe6f0;padding:3px">项数</th><th style="border:1px solid #dfe6f0;padding:3px">金额</th><th style="border:1px solid #dfe6f0;padding:3px">状态</th><th style="border:1px solid #dfe6f0;padding:3px">事由</th><th style="border:1px solid #dfe6f0;padding:3px">操作</th></tr>
      ${rows||'<tr><td colspan="9" style="text-align:center;color:#999;padding:8px">暂无供应商退货单</td></tr>'}</table></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
}
async function srNewForm(){
  let list=[]; try{ list=await api('/supplier-returns/receivable',{noCache:true}); }catch(e){}
  window._srRcv=list||[];
  if(!(list||[]).length){alert('系统内暂无可退货的入库单（已入库/待入库）');return}
  const opts=list.map(x=>`<option value="${x.id}">${esc(x.receive_no)} | ${esc(x.supplier||'未关联订单')} | ${esc(x.month||'')} | ${esc(x.status)} | ${esc(x.mode||'')}</option>`).join('');
  id('dmTitle').textContent='↩️ 新建供应商退货单';
  id('dmBody').innerHTML=`
    <div style="font-size:11px;color:#555;margin-bottom:6px">选择要退货的入库单 → 填写本次退货数量 → 填事由。系统按入库月份自动判定处理方式（当月=作废原入库单 / 跨月=红字入库单冲减）。</div>
    <div class="fg"><label class="fl2">对应入库单</label><div style="flex:3"><select id="srRcv" style="width:100%;padding:5px" onchange="srPickRcv()">${opts}</select></div></div>
    <div id="srBox" style="margin-top:6px"></div>
    <div class="fg" style="margin-top:6px"><label class="fl2">退货事由 *</label><div style="flex:3"><input id="srReason" placeholder="如：质量不合格 / 规格不符 / 供应商多发" style="width:100%"></div></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="openSupplierReturns()">取消</button><button class="btn btn-p" onclick="srCreate()">保存退货单（草稿）</button>';
  id('detailModal').classList.add('show');
  srPickRcv();
}
function srPickRcv(){
  const _id=parseInt((id('srRcv')&&id('srRcv').value)||'0');
  const r=(window._srRcv||[]).find(x=>x.id==_id);
  if(!r){if(id('srBox'))id('srBox').innerHTML='';return}
  const _m=String(r.mode||'');
  const rows=(r.items||[]).map((it,i)=>`<tr>
    <td style="border:1px solid #dfe6f0;padding:3px">${esc(it.item_name)}</td>
    <td style="border:1px solid #dfe6f0;padding:3px">${esc(it.spec||'')}</td>
    <td style="border:1px solid #dfe6f0;padding:3px">${it.quantity||0}${esc(it.unit||'')}</td>
    <td style="border:1px solid #dfe6f0;padding:3px">${it.stock_qty||0}</td>
    <td style="border:1px solid #dfe6f0;padding:3px">${it.used_qty||0}</td>
    <td style="border:1px solid #dfe6f0;padding:3px">¥${it.price||0}</td>
    <td style="border:1px solid #dfe6f0;padding:3px"><input id="srQ_${i}" type="number" step="0.01" value="0" style="width:70px"></td></tr>`).join('');
  id('srBox').innerHTML=`
    <div style="background:${_m.indexOf('当月')>=0?'#e8f5e9':'#e3f2fd'};border-radius:6px;padding:6px 10px;font-size:10px;color:#333;margin-bottom:5px">
      📅 入库月份 <b>${esc(r.month||'')}</b> → 处理方式：<b>${esc(_m)}</b>（${_m.indexOf('当月')>=0?'作废原入库单并回退库存':'生成红字入库单，冲减库存数量与成本'}）${r.supplier?`　　供应商：<b>${esc(r.supplier)}</b>`:''}${r.order_no?`　订单：${esc(r.order_no)}`:''}</div>
    <table style="width:100%;border-collapse:collapse;font-size:10px">
      <tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">物资</th><th style="border:1px solid #dfe6f0;padding:3px">规格</th><th style="border:1px solid #dfe6f0;padding:3px">入库数</th><th style="border:1px solid #dfe6f0;padding:3px">当前结存</th><th style="border:1px solid #dfe6f0;padding:3px">已领用</th><th style="border:1px solid #dfe6f0;padding:3px">单价</th><th style="border:1px solid #dfe6f0;padding:3px">本次退货数</th></tr>${rows}</table>`;
}
async function srCreate(){
  const _id=parseInt((id('srRcv')&&id('srRcv').value)||'0'); const r=(window._srRcv||[]).find(x=>x.id==_id);
  if(!r){alert('请选择入库单');return}
  const reason=((id('srReason')&&id('srReason').value)||'').trim(); if(!reason){alert('请填写退货事由');return}
  const items=[]; (r.items||[]).forEach((it,i)=>{const q=parseFloat((id('srQ_'+i)&&id('srQ_'+i).value)||'0')||0; if(q>0)items.push({item_name:it.item_name,spec:it.spec||'',unit:it.unit||'个',qty:q,price:it.price||0})});
  if(!items.length){alert('请填写本次退货数量');return}
  const res=await api('/supplier-returns',{method:'POST',body:JSON.stringify({receiving_id:_id,reason,warehouse:r.warehouse,items})});
  if(res.success){alert('✅ '+res.message);openSupplierReturns();loadReceivings&&loadReceivings();loadInventory&&loadInventory()}
  else alert('❌ '+(res.error||'保存失败'));
}
async function srSubmit(x){ if(!confirm('确认提交该供应商退货单审批？'))return;
  const r=await api(`/supplier-returns/${x}/submit`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);openSupplierReturns()}else alert('❌ '+(r.error||'提交失败')) }
async function srFlush(x){ if(!confirm('确认执行退货冲减？将按处理方式作废原入库单或生成红字入库单，并扣减库存'))return;
  const r=await api(`/supplier-returns/${x}/flush`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);openSupplierReturns();loadInventory&&loadInventory();loadReceivings&&loadReceivings()}else alert('❌ '+(r.error||'执行失败')) }
async function srVoid(x){ if(!confirm('确认作废该退货单？不影响库存'))return;
  const r=await api(`/supplier-returns/${x}/void`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);openSupplierReturns()}else alert('❌ '+(r.error||'作废失败')) }
async function srDetail(x){
  let d={}; try{ d=await api('/supplier-returns/'+x,{noCache:true}); }catch(e){}
  const rows=(d.items||[]).map(it=>`<tr><td style="border:1px solid #dfe6f0;padding:3px">${esc(it.item_name)}</td><td style="border:1px solid #dfe6f0;padding:3px">${esc(it.spec||'')}</td><td style="border:1px solid #dfe6f0;padding:3px">${it.qty}${esc(it.unit||'')}</td><td style="border:1px solid #dfe6f0;padding:3px">¥${it.price}</td><td style="border:1px solid #dfe6f0;padding:3px">¥${it.amount}</td><td style="border:1px solid #dfe6f0;padding:3px">${it.restore_out?'✅ '+esc(it.restore_note||'已冲销出库'):'—'}</td></tr>`).join('');
  const fl=(d.flows||[]).map(f=>`<tr><td style="border:1px solid #dfe6f0;padding:3px">${esc(f.created_at||'')}</td><td style="border:1px solid #dfe6f0;padding:3px">${esc(f.flow_type)}</td><td style="border:1px solid #dfe6f0;padding:3px">${esc(f.item_name)}</td><td style="border:1px solid #dfe6f0;padding:3px">${f.qty}</td><td style="border:1px solid #dfe6f0;padding:3px">${esc(f.remark||'')}</td></tr>`).join('');
  id('dmTitle').textContent='↩️ 供应商退货单 '+(d.return_no||'');
  id('dmBody').innerHTML=`
    <div class="fg"><label class="fl2">供应商</label><div style="flex:3;padding:4px 0">${esc(d.supplier||'-')}　订单：${esc(d.order_no||'-')}　原入库单：${esc(d.receiving_no||'-')}</div></div>
    <div class="fg"><label class="fl2">处理方式</label><div style="flex:3;padding:4px 0"><b>${esc(d.mode||'')}</b>${d.red_no?`　红字入库单：<b>${esc(d.red_no)}</b>`:''}</div></div>
    <div class="fg"><label class="fl2">状态</label><div style="flex:3;padding:4px 0">${esc(d.status||'')}${d.flush_note?`　<span style="color:#2e7d32">${esc(d.flush_note)}</span>`:''}</div></div>
    <div class="fg"><label class="fl2">事由</label><div style="flex:3;padding:4px 0">${esc(d.reason||'')}${d.used_note?`　<span style="color:#c62828">（${esc(d.used_note)}）</span>`:''}</div></div>
    <table style="width:100%;border-collapse:collapse;font-size:10px;margin-top:4px"><tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">物资</th><th style="border:1px solid #dfe6f0;padding:3px">规格</th><th style="border:1px solid #dfe6f0;padding:3px">退货数</th><th style="border:1px solid #dfe6f0;padding:3px">单价</th><th style="border:1px solid #dfe6f0;padding:3px">金额</th><th style="border:1px solid #dfe6f0;padding:3px">先冲销出库</th></tr>${rows}</table>
    ${fl?`<div style="margin-top:8px"><b>📈 退货冲减流水</b><table style="width:100%;border-collapse:collapse;font-size:10px;margin-top:3px"><tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">时间</th><th style="border:1px solid #dfe6f0;padding:3px">类型</th><th style="border:1px solid #dfe6f0;padding:3px">物资</th><th style="border:1px solid #dfe6f0;padding:3px">变动</th><th style="border:1px solid #dfe6f0;padding:3px">说明</th></tr>${fl}</table></div>`:''}`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="openSupplierReturns()">返回列表</button>';
  id('detailModal').classList.add('show');
}

// ============ V11.320 物资图片(需求文档模块六.3: 物资档案图片, 入库/库存查询展示核对) ============
function showMatImgByIdx(idx){
  const r=(window._invRows||[])[idx]; if(!r){alert('未找到该物资行');return}
  showMatImg(r.item_name,r.spec||'');
}
async function showMatImg(name,spec){
  window._miName=name; window._miSpec=spec||'';
  let list=[]; try{ list=await api('/material-images?item_name='+encodeURIComponent(name)+'&spec='+encodeURIComponent(spec||''),{noCache:true}); }catch(e){}
  const g=(list||[]).map(x=>`<div style="border:1px solid #dfe6f0;border-radius:6px;padding:4px;text-align:center">
      <img src="/uploads/${encodeURIComponent(x.file_path)}" style="width:100%;height:92px;object-fit:cover;border-radius:4px;cursor:pointer" onclick="window.open('/uploads/'+encodeURIComponent('${x.file_path}'))">
      <div style="font-size:9px;color:#999">${esc((x.uploader||'')+' '+(x.created_at||'').slice(0,10))}</div>
      <button class="lnk" style="color:#c0392b" onclick="matImgDel(${x.id})">删除</button></div>`).join('');
  id('dmTitle').textContent='📷 物资图片 — '+name;
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#666;margin-bottom:6px">物资档案图片用于入库验收与库存核对：列表显示缩略图，点图看大图。规格：<b>${esc(spec||'—')}</b></div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:8px;background:#f7faff;border:1px dashed var(--b);border-radius:6px;padding:6px">
      <input type="file" id="miFile" accept="image/*" style="font-size:10px">
      <button class="btn btn-p btn-sm" onclick="matImgUpload()">⬆️ 上传并绑定该物资</button></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px">${g||'<div style="color:#999;font-size:11px">该物资暂无图片</div>'}</div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
}
async function matImgUpload(){
  const f=id('miFile'); if(!f||!f.files||!f.files[0]){alert('请先选择图片文件');return}
  const fd=new FormData(); fd.append('file',f.files[0]);
  const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  if(!up.file_path){alert('❌ 图片上传失败：'+(up.error||'请重试'));return}
  const r=await api('/material-images',{method:'POST',body:JSON.stringify({item_name:window._miName,spec:window._miSpec,file_path:up.file_path,doc_type:'档案'})});
  if(r.success){alert('✅ '+r.message);showMatImg(window._miName,window._miSpec);loadInventory&&loadInventory()}
  else alert('❌ '+(r.error||'绑定失败'));
}
async function matImgDel(i){
  if(!confirm('确认删除该物资图片？'))return;
  const r=await api('/material-images/'+i+'/delete',{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);showMatImg(window._miName,window._miSpec);loadInventory&&loadInventory()}
  else alert('❌ '+(r.error||'删除失败'));
}
// 入库单据行的物资图片入口(V11.320): 传物资名/规格(HTML属性转义)
function MATIMG_BTN(x){const n=esc(String(x.item_name||'')).replace(/'/g,'&#39;'),p=esc(String(x.spec||'')).replace(/'/g,'&#39;');
  return ` <button class="lnk" style="color:#8e44ad" onclick="showMatImg('${n}','${p}')">📷 图片</button>`;}

// ============ V11.324 需求模块五.1: 采购-库存对账差异表 ============
async function showPsRecon(){
  if(typeof __guardOpen==='function' && __guardOpen('psrecon')) return;
  const fFrom=(id('psrFrom')||{}).value||'', fTo=(id('psrTo')||{}).value||'', fSup=(id('psrSup')||{}).value||'',
        fDept=(id('psrDept')||{}).value||'', fType=(id('psrType')||{}).value||'', fDays=(id('psrDays')||{}).value||'7';
  const qs=new URLSearchParams(); if(fFrom)qs.set('from',fFrom); if(fTo)qs.set('to',fTo);
  if(fSup)qs.set('supplier',fSup); if(fDept)qs.set('dept',fDept); if(fType)qs.set('type',fType); qs.set('days',fDays);
  let d={}; try{ d=await api('/recon/purchase-stock?'+qs.toString(),{noCache:true}); }catch(e){}
  if(d.error){alert(d.error);return}
  window._psrData=d;
  const s=d.summary||{};
  const a=(d.overdue_in||[]).map(x=>`<tr>
      <td><button class="lnk" style="color:var(--p);font-weight:600" onclick="openTrace('${esc(x.order_no)}')">${esc(x.order_no)}</button></td>
      <td>${esc(x.supplier||'')}</td><td>${esc(x.dept||'')}</td><td>${esc(x.contract_no||'—')}</td>
      <td>${esc(String(x.target_date||'').slice(0,10))}</td><td style="color:#c62828;font-weight:600">${x.overdue_days}</td>
      <td>${x.order_qty||0} / ${x.in_qty||0} / <b style="color:#c62828">${x.lack_qty||0}</b></td>
      <td>${esc(x.status||'')}</td></tr>`).join('');
  const b=(d.not_linked||[]).map(x=>`<tr>
      <td><button class="lnk" style="color:var(--p);font-weight:600" onclick="closeMod();showRcvDetail(${x.id})">${esc(x.receive_no)}</button></td>
      <td>${esc(x.item_name||'')}</td><td>${esc(x.spec||'')}</td><td>${esc(x.warehouse||'')}</td>
      <td>${x.quantity||0}${esc(x.unit||'')}</td><td>${esc(x.manual_supplier||'—')}</td>
      <td style="color:#c62828">${esc(x.link_status||'待补关联')}</td><td>${x.pending_days}</td>
      <td>${esc(String(x.received_at||'').slice(0,10))}</td></tr>`).join('');
  id('dmTitle').textContent='📋 采购-库存对账差异表';
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#666;margin-bottom:6px">自动列出两类差异单据：<b>①有订单/合同却超期没入库</b>、<b>②货已入库却长期没补订单/合同</b>。点单号可直达该单据的全链路溯源。</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:10px;margin-bottom:6px">
      <input class="fc" id="psrFrom" type="date" value="${esc(fFrom)}" style="width:120px">
      <span>至</span><input class="fc" id="psrTo" type="date" value="${esc(fTo)}" style="width:120px">
      <input class="fc" id="psrSup" placeholder="供应商" value="${esc(fSup)}" style="width:110px">
      <select class="fc" id="psrDept" style="width:110px"><option value="">全部部门</option></select>
      <select class="fc" id="psrType" style="width:130px"><option value="">全部差异</option><option value="overdue">①超期未入库</option><option value="not_linked">②长期未补单</option></select>
      <input class="fc" id="psrDays" placeholder="补单期限(天)" value="${esc(fDays)}" style="width:96px">
      <button class="btn btn-p btn-sm" onclick="showPsRecon()">🔄 查询</button>
    </div>
    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:8px;font-size:11px;margin-bottom:8px">
      差异合计 <b>${s.total||0}</b> 单 ｜ ①超期未入库 <b style="color:#c62828">${s.overdue_cnt||0}</b> 单（缺口 <b>${s.lack_qty||0}</b> 件） ｜ ②长期未补单 <b style="color:#c62828">${s.not_linked_cnt||0}</b> 单（涉及 <b>${s.link_qty||0}</b> 件）
      <div style="color:#888;font-size:9px;margin-top:3px">${esc(d.note||'')}（补单期限 ${d.days||7} 天，统计日 ${esc(d.today||'')}）</div></div>
    <div style="font-weight:700;font-size:11px;margin-bottom:3px">① 有采购订单/合同 · 超期未入库</div>
    <div style="max-height:30vh;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:10px">
      <tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">订单号</th><th style="border:1px solid #dfe6f0;padding:3px">供应商</th><th style="border:1px solid #dfe6f0;padding:3px">部门</th><th style="border:1px solid #dfe6f0;padding:3px">合同号</th><th style="border:1px solid #dfe6f0;padding:3px">目标日期</th><th style="border:1px solid #dfe6f0;padding:3px">超期(天)</th><th style="border:1px solid #dfe6f0;padding:3px">订量/已入/缺口</th><th style="border:1px solid #dfe6f0;padding:3px">状态</th></tr>
      ${a||'<tr><td colspan="8" style="text-align:center;color:#2e7d32;padding:6px">✅ 无超期未入库单据</td></tr>'}</table></div>
    <div style="font-weight:700;font-size:11px;margin:8px 0 3px">② 已入库 · 长期未补采购订单/合同</div>
    <div style="max-height:30vh;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:10px">
      <tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">入库单号</th><th style="border:1px solid #dfe6f0;padding:3px">物资</th><th style="border:1px solid #dfe6f0;padding:3px">规格</th><th style="border:1px solid #dfe6f0;padding:3px">库房</th><th style="border:1px solid #dfe6f0;padding:3px">数量</th><th style="border:1px solid #dfe6f0;padding:3px">供应商</th><th style="border:1px solid #dfe6f0;padding:3px">补关联状态</th><th style="border:1px solid #dfe6f0;padding:3px">已过(天)</th><th style="border:1px solid #dfe6f0;padding:3px">入库日期</th></tr>
      ${b||'<tr><td colspan="9" style="text-align:center;color:#2e7d32;padding:6px">✅ 无未补单入库</td></tr>'}</table></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
  try{
    const dp=id('psrDept');
    if(dp && !dp.dataset.init){ dp.dataset.init='1';
      const ds=await api('/departments').catch(()=>[]);
      dp.innerHTML='<option value="">全部部门</option>'+(ds||[]).map(x=>`<option>${esc(x.name||x)}</option>`).join('');
      dp.value=fDept;
    }
  }catch(e){}
}

// ============ V11.323 库房一体化(库房清单同源 + 库存板块显眼 + 全环节按库房筛选) ============
async function fillWhSelect(selId, keep){
  const s=id(selId); if(!s)return;
  try{
    const cur = (keep===undefined) ? (s.value||'') : keep;
    const d = await api('/warehouses',{noCache:true});
    const list=(d&&d.list)||[];
    s.innerHTML='<option value="">全部库房</option>'+list.map(w=>`<option>${esc(w)}</option>`).join('');
    if([...s.options].some(o=>o.value===cur)) s.value=cur; else s.value='';
  }catch(e){}
}
// ============ V11.325 需求模块一: 库房管理页(仓库-库区-库位 树形卡片式布局) ============
function _whKpi(lbl,val,fg,bg){
  return `<div style="min-width:120px;flex:0 0 auto;background:${bg};border:1px solid ${fg}22;border-radius:8px;padding:6px 10px">
    <div style="font-size:9px;color:#666">${lbl}</div>
    <div style="font-size:16px;font-weight:800;color:${fg};line-height:1.3">${val}</div></div>`;
}
function _whColor(tag,colors){
  const c=(colors||{})[tag]||(colors||{}).normal||{fg:'#16a34a',bg:'#dcfce7',label:'正常'};
  return c;
}
async function loadWhTree(){
  const box=id('whTreeCards'); if(!box)return;
  const q=(id('whTreeSearch')||{}).value||'';
  box.innerHTML='<div class="loading">加载中...</div>';
  let d=null;
  try{ d=await api('/warehouse/tree'+(q?('?q='+encodeURIComponent(q)):''),{noCache:true}); }catch(e){}
  if(!d||!d.tree){ box.innerHTML='<div style="padding:10px;color:#c0392b;font-size:11px">加载失败，请点【🔄 刷新】重试</div>'; return; }
  window._whTree=d;
  const canEdit=['库管员','系统管理员'].includes(ME.role);
  const colors=d.colors||{};
  const tot=d.total||{};
  const btn=id('whAddBtn'); if(btn)btn.style.display=canEdit?'':'none';
  if(!d.tree.length){ box.innerHTML='<div style="padding:10px;color:#999;font-size:11px">没有匹配的仓库</div>'; return; }
  let h='<div style="width:100%;display:flex;gap:6px;flex-wrap:wrap;margin-bottom:2px">'
    + _whKpi('仓库数量',d.tree.length,'#1a6bff','#eef4ff')
    + _whKpi('库存条目',tot.items||0,'#0f9d58','#eefaf1')
    + _whKpi('库存数量',(tot.qty||0),'#e65100','#fff6e9')
    + _whKpi('库存金额 ¥',(tot.amt||0),'#7c3aed','#f5f0ff')
    + `</div>`;
  d.tree.forEach(w=>{
    const wc=_whColor(w.color_tag,colors);
    const stOn=(w.status||'启用')=='启用';
    const zones=w.children||[];
    const locCnt=zones.reduce((s,z)=>s+((z.children||[]).length),0);
    h+=`<div class="card" style="width:336px;border-top:3px solid ${stOn?wc.fg:'#9aa3ad'}">
      <div style="padding:8px 10px">
        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
          <b style="font-size:12.5px">🏢 ${esc(w.name)}</b>
          <span class="tag" style="background:${stOn?wc.bg:'#f1f3f4'};color:${stOn?wc.fg:'#6b7280'}">${stOn?(w.color_tag=='pending'?'待验区仓':wc.label||'正常'):'已停用'}</span>
          ${w.code?`<span style="font-size:8.5px;color:#999">${esc(w.code)}</span>`:''}
        </div>
        <div style="font-size:9.5px;color:#555;margin-top:4px">
          📦 ${w.stats.items}条目 / ${w.stats.qty}件${Number(w.stats.amt)>0?(' / ¥'+w.stats.amt):''}
          ${w.stats.free_items?` · <span style="color:#8a6d3b">0价 ${w.stats.free_items}条</span>`:''}
          ${w.stats.hist_items?` · <span style="color:#5f6368">历史导入 ${w.stats.hist_items}条</span>`:''}
        </div>
        <div style="font-size:8.5px;color:#999;margin-top:1px">库区 ${zones.length} 个 · 库位 ${locCnt} 个${w.no_zone_items?` · <span style="color:#e65100">${w.no_zone_items} 条未分区(老数据)</span>`:''}</div>
        <div style="margin-top:6px">${zones.map(z=>{
          const zc=_whColor(z.color_tag,colors);
          const zst=(z.status||'启用')=='启用';
          return `<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-top:3px;padding:3px 5px;background:#fafbfc;border:1px solid #eef1f5;border-radius:5px">
            <span class="tag" style="background:${zst?zc.bg:'#f1f3f4'};color:${zst?zc.fg:'#6b7280'};cursor:pointer" onclick="whNodeStock(${z.id},'${esc(z.name)}')" title="点击查看该库区下的库存明细">${esc(z.name)} · ${z.stats.items}条</span>
            ${(z.children||[]).map(l=>`<span style="font-size:8.5px;color:#555;border:1px dashed #cfd6e0;border-radius:10px;padding:1px 7px;cursor:pointer;background:#fff" onclick="whNodeStock(${l.id},'${esc(l.name)}')" title="点击查看该库位库存">${esc(l.name)}${l.stats.items?(' · '+l.stats.items+'条'):''}</span>`).join('')||'<span style="font-size:8.5px;color:#bbb">无库位</span>'}
            ${canEdit?`<button class="lnk" style="font-size:8.5px;margin-left:auto" onclick="whNewNode(${z.id})" title="在该库区下新增库位">+库位</button>`:''}
          </div>`;
        }).join('')||'<div style="font-size:9px;color:#bbb;margin-top:4px">暂无库区</div>'}</div>
        <div style="display:flex;gap:4px;margin-top:7px;flex-wrap:wrap;align-items:center">
          <button class="lnk" style="font-size:9.5px;color:var(--p)" onclick="whNodeStock(${w.id},'${esc(w.name)}')">📦 查看库存</button>
          ${canEdit?`<button class="lnk" style="font-size:9.5px" onclick="whNewNode(${w.id})">➕ 库区</button>
          <button class="lnk" style="font-size:9.5px;color:#b08900" onclick="whNewNode(0,${w.id})">✏️ 编辑</button>
          <button class="lnk" style="font-size:9.5px;color:${stOn?'#c0392b':'#16a34a'}" onclick="whNodeAction(${w.id},'toggle')">${stOn?'⏸ 停用':'▶ 启用'}</button>
          <button class="lnk" style="font-size:9.5px" onclick="whNodeAction(${w.id},'move','up')" title="上移">↑</button>
          <button class="lnk" style="font-size:9.5px" onclick="whNodeAction(${w.id},'move','top')" title="置顶">⤒</button>`:''}
        </div>
      </div></div>`;
  });
  box.innerHTML=h;
}
function _whFind(nid){
  const d=window._whTree||{tree:[]};
  for(const w of (d.tree||[])){
    if(w.id==nid)return w;
    for(const z of (w.children||[])){
      if(z.id==nid)return z;
      for(const l of (z.children||[]))if(l.id==nid)return l;
    }
  }
  return null;
}
async function whNodeStock(nid,name){
  id('dmTitle').textContent='📦 库房库存明细 · '+name;
  id('dmBody').innerHTML='<div class="loading">加载中...</div>';
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
  let d=null; try{ d=await api('/warehouse/node/'+nid+'/stock',{noCache:true}); }catch(e){}
  if(!d||!d.rows){ id('dmBody').innerHTML='<div style="padding:10px;color:#c0392b">加载失败</div>'; return; }
  const showP=canSeePrice();
  const qty=d.rows.reduce((s,x)=>s+Number(x.quantity||0),0);
  const amt=d.rows.reduce((s,x)=>s+Number(x.amount||0),0);
  let h=`<div style="font-size:10px;color:#555;margin-bottom:6px">${esc((d.node||{}).name||name)} · 共 <b>${d.rows.length}</b> 条 / <b>${qty}</b> 件${showP&&amt?(' / ¥'+amt.toFixed(2)):''}（最多显示300条）</div>`;
  h+='<table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>库区</th><th>库位</th><th>数量</th><th>批次</th><th>来源</th></tr></thead><tbody>';
  h+=d.rows.map(r=>`<tr><td>${esc(r.item_name)}</td><td>${esc(r.spec||'')}</td><td>${esc(r.zone||'—')}</td><td>${esc(r.location||'—')}</td>
      <td style="font-weight:600">${r.quantity||0}${esc(r.unit||'')}</td><td style="font-size:8px">${esc(r.batch_no||'—')}</td>
      <td>${r.data_source=='历史导入'?'<span class="tag" style="background:#f1f3f4;color:#5f6368">历史导入</span>':'系统新增'}</td></tr>`).join('');
  h+='</tbody></table>';
  id('dmBody').innerHTML=h;
}
function whNewNode(parentId,nid){
  parentId=parentId||0;
  let nd=null, lvlTxt='一级仓库', upTxt='—（顶级）';
  if(nid){ nd=_whFind(nid); if(!nd){alert('节点不存在，请刷新');return;} }
  if(parentId&&!nid){ nd=null; const p=_whFind(parentId); if(p){ upTxt=p.name+'（'+(p.level==1?'仓库→新增库区':'库区→新增库位')+'）'; lvlTxt=(p.level==1?'二级库区':'三级库位'); } }
  if(nid){ lvlTxt=(nd.level==1?'一级仓库':nd.level==2?'二级库区':'三级库位'); upTxt=nd.level==1?'—（顶级）':(_whFind(nd.parent_id)||{}).name||'—'; }
  id('dmTitle').textContent=(nid?'✏️ 编辑':'➕ 新增')+lvlTxt+(nid?(' · '+nd.name):'');
  const cur=nd||{};
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#666;margin-bottom:6px">层级：${lvlTxt} · 上级：${esc(upTxt)}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10px">
      <label>名称 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="whNName" style="width:100%" value="${esc(cur.name||'')}" placeholder="${lvlTxt=='一级仓库'?'如 太原总仓/河曲分仓':(lvlTxt=='二级库区'?'如 待验区/合格区/A货架区':'如 A区-01货架-02层')}"></label>
      <label>编码<input class="fc" id="whNCode" style="width:100%" value="${esc(cur.code||'')}" placeholder="如 WH01 / WH01-Z1"></label>
      <label>状态<select class="fc" id="whNStatus" style="width:100%"><option value="启用"${((cur.status||'启用')=='启用')?' selected':''}>启用</option><option value="停用"${((cur.status||'')=='停用')?' selected':''}>停用（不出现在业务下拉）</option></select></label>
      <label>状态色<select class="fc" id="whNColor" style="width:100%">
        <option value="normal"${((cur.color_tag||'normal')=='normal')?' selected':''}>绿·正常</option>
        <option value="pending"${((cur.color_tag||'')=='pending')?' selected':''}>蓝·待验</option>
        <option value="bad"${((cur.color_tag||'')=='bad')?' selected':''}>红·不合格</option></select></label>
    </div>
    <label style="font-size:10px;display:block;margin-top:6px">备注<input class="fc" id="whNRemark" style="width:100%" value="${esc(cur.remark||'')}" placeholder="如 存放现场备件"></label>
    <div style="font-size:9px;color:#999;margin-top:6px">提示：一级仓库改名会同步更新库存/入库单上的库房名称（避免库存挂在已不存在的库房下）。</div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="whSaveNode(${cur.id||0},${parentId})">保存</button>`;
  id('detailModal').classList.add('show');
}
async function whSaveNode(nid,parentId){
  const body={id:nid||0,parent_id:nid?((_whFind(nid)||{}).parent_id||0):(parentId||0),
    name:(id('whNName')||{}).value||'',code:(id('whNCode')||{}).value||'',
    status:(id('whNStatus')||{}).value||'启用',color_tag:(id('whNColor')||{}).value||'normal',
    remark:(id('whNRemark')||{}).value||''};
  if(!body.name.trim()){alert('请填写名称');return}
  const r=await api('/warehouse/node',{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ '+r.message);closeMod();loadWhTree();}else alert('⛔ '+(r.error||'保存失败'));
}
async function whNodeAction(nid,act,dir){
  if(act=='toggle'){
    const r=await api('/warehouse/node/'+nid+'/toggle',{method:'POST',body:JSON.stringify({})});
    if(r.success){alert('✅ '+r.message);loadWhTree();}else alert('⛔ '+(r.error||'操作失败'));
    return;
  }
  if(act=='move'){
    const r=await api('/warehouse/node/'+nid+'/move',{method:'POST',body:JSON.stringify({dir:dir||'up'})});
    if(r.success)loadWhTree();else alert('⛔ '+(r.error||'排序失败'));
    return;
  }
  if(act=='delete'){
    if(!confirm('确认删除该节点？\n（有下级或已挂库存的节点不能删除，请改用「停用」）'))return;
    const r=await api('/warehouse/node/'+nid,{method:'DELETE'});
    if(r.success){alert('✅ '+r.message);loadWhTree();}else alert('⛔ '+(r.error||'删除失败'));
  }
}
// ============ V11.327 需求: 应急紧急采购专项通道(先临时审批采购入库领用, 资料后补转正, 超时锁单) ============
const EMG_STAGES=['发起应急申请','临时审批','采购接单','临时入库','资料补齐倒计时','正式分级审批','财务复核','转正闭环'];
function emgStageIdx(st){
  if(!st)return 0;
  if(st=='待临时审批')return 1; if(st=='已驳回')return 1;
  if(st=='采购接单')return 2; if(st=='待临时入库')return 3;
  if(st=='待补资料'||st=='延期审批中')return 4;
  if(st=='正式审批中')return 5; if(st=='财务复核')return 6;
  if(st=='待转正'||st=='已闭环'||st=='转正审批中')return 7; if(st=='已锁定')return 4;
  return 0;
}
function emgTag(st){
  const m={'待临时审批':'#b45309:#fef3c7','采购接单':'#2563eb:#dbeafe','待临时入库':'#2563eb:#dbeafe',
    '待补资料':'#e65100:#fff3e0','延期审批中':'#7c3aed:#f3e8ff','正式审批中':'#b45309:#fef3c7',
    '财务复核':'#0891b2:#ecfeff','待转正':'#0f9d58:#e8f5e9','已锁定':'#c62828:#fee2e2',
    '已闭环':'#2e7d32:#e8f5e9','已驳回':'#6b7280:#f1f3f4','已作废':'#9aa3ad:#f7f8fa'};
  const c=(m[st]||'#5f6368:#f1f3f4').split(':');
  return `<span class="tag" style="background:${c[1]};color:${c[0]};font-weight:600">${esc(st||'')}</span>`;
}
async function loadEmergency(){
  const box=id('emgTable'); if(!box)return;
  const qs=new URLSearchParams();
  const _f=(k,el)=>{const v=(id(el)||{}).value||''; if(v)qs.set(k,v)};
  _f('status','emgFStatus'); _f('project','emgFProject'); _f('extend','emgFExtend'); _f('abnormal','emgFAbn');
  _f('from','emgFFrom'); _f('to','emgFTo');
  box.innerHTML='<div class="loading">加载中...</div>';
  let d=null; try{ d=await api('/emergency'+(qs.toString()?('?'+qs):''),{noCache:true}); }catch(e){}
  if(!d||!d.rows){ box.innerHTML='<div style="padding:10px;color:#c0392b;font-size:11px">加载失败，请点【🔄 刷新】重试</div>'; return; }
  window._emgData=d; window._emgRows=d.rows||[];
  const L=d.limits||{}; const k=d.kpi||{};
  if(id('emgDaysHint'))id('emgDaysHint').textContent=L.days||3;
  if(id('emgNewBtn'))id('emgNewBtn').style.display=(ME.role=='财务')?'none':'';
  const ck=(lbl,v,fg,bg)=>`<div style="min-width:118px;background:${bg};border:1px solid ${fg}22;border-radius:8px;padding:6px 10px">
      <div style="font-size:9px;color:#666">${lbl}</div><div style="font-size:16px;font-weight:800;color:${fg};line-height:1.3">${v}</div></div>`;
  if(id('emgKpi'))id('emgKpi').innerHTML=
      ck('本月应急单数',k.month_cnt||0,'#1a6bff','#eef4ff')+ck('处理中(未闭环) ',k.wait_lock||0,'#e65100','#fff6e9')
      +ck('已锁单',k.locked||0,'#c62828','#fee2e2')+ck('已转正闭环',k.converted||0,'#0f9d58','#eefaf1')
      +ck('累计应急单',k.total||0,'#7c3aed','#f5f0ff')+ck('累计金额 ¥',k.amount||0,'#0891b2','#ecfeff')
      +`<div style="align-self:center;font-size:9px;color:#999;margin-left:4px">阈值：≤¥${L.a} 部门负责人临时审批；¥${L.a}~¥${L.b} 增加事业部领导；＞¥${L.b} 禁用应急走常规；资料 ${L.days} 个工作日；月度同一项目 ≥${L.n} 次预警</div>`;
  const pjSel=id('emgFProject');
  if(pjSel){const cur=pjSel.value; pjSel.innerHTML='<option value="">全部项目/工地</option>'+(d.projects||[]).map(p=>`<option>${esc(p)}</option>`).join(''); pjSel.value=cur;}
  const rows=d.rows||[];
  if(!rows.length){ box.innerHTML='<div style="padding:12px;color:#999;font-size:11px">暂无应急采购单据（点右上【➕ 发起应急采购】开始）</div>'; return; }
  const canBuy=['采购员','库管员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role), canRecv=['库管员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role);
  let h='<table><tr><th>应急单号</th><th>项目/工地</th><th>物资</th><th>数量</th><th>金额</th><th>临时审批</th><th>临时入库</th><th>资料截止</th><th>状态</th><th>标记</th><th>操作</th></tr>';
  rows.forEach(r=>{
    const dl=r.deadline?`${esc(r.deadline)}<div style="font-size:8px;color:${r.days_left<0?'#c62828':(r.days_left<=1?'#e65100':'#666')}">${r.days_left<0?('已超期 '+Math.abs(r.days_left)+' 个工作日'):('剩 '+r.days_left+' 个工作日')}</div>`:'—';
    const marks=[];
    if(r.status=='已锁定')marks.push('<span class="tag" style="background:#fee2e2;color:#c62828">🔒 已锁单</span>');
    if(r.overdue&&r.status!='已锁定')marks.push('<span class="tag" style="background:#fff3e0;color:#e65100">⏰ 超期</span>');
    if(Number(r.extend_count||0)>0)marks.push('<span class="tag" style="background:#f3e8ff;color:#7c3aed">已延期</span>');
    if(Number(r.abnormal||0)>0)marks.push('<span class="tag" style="background:#fee2e2;color:#c62828">异常</span>');
    else if(Number(r.reject_count||0)>0)marks.push('<span class="tag" style="background:#fff8e1;color:#b45309">驳回'+r.reject_count+'次</span>');
    if(r.price_warn)marks.push('<span class="tag" style="background:#fff3e0;color:#e65100">价格超基准'+r.price_dev_pct+'%</span>');
    if(r.status=='已闭环')marks.push('<span class="tag" style="background:#e8f5e9;color:#2e7d32">已转正</span>');
    let ops=`<button class="lnk" onclick="emgDetail(${r.id})">详情</button>`;
    if(['待询价','采购接单'].includes(r.status)&&canBuy)ops+=` <button class="lnk" style="color:var(--p);font-weight:600" onclick="emgInquiryForm(${r.id})">📝 应急询价</button>`;
    if(r.status=='待定标'&&canBuy)ops+=` <button class="lnk" style="color:var(--s);font-weight:700" onclick="emgAward(${r.id})">✅ 提交定标</button>`;
    if(['待发货'].includes(r.status)&&canBuy)ops+=` <button class="lnk" style="color:var(--p);font-weight:600" onclick="emgShipForm(${r.id})">🚚 标记发货</button>`;
    if(r.status=='待验收'&&canRecv)ops+=` <button class="lnk" style="color:var(--s);font-weight:700" onclick="sw('receivings');setTimeout(()=>emgRcvTabGo('emg'),350)">📥 去验收</button>`;
    if(r.alloc_state&&r.alloc_state!=='已分配'&&canRecv)ops+=` <button class="lnk" style="color:#7c3aed;font-weight:600" onclick="sw('emgalloc')">📦 临时库存分配</button>`;
    if(r.status=='采购接单'&&canBuy)ops+=` <button class="lnk" style="color:var(--p);font-weight:600" onclick="emgSupplierForm(${r.id})">📞 接单</button>`;
    if(r.status=='待临时入库'&&canRecv)ops+=` <button class="lnk" style="color:var(--s);font-weight:600" onclick="emgTempStockForm(${r.id})">📥 临时入库</button>`;
    if(['待补资料','延期审批中'].includes(r.status)&&canBuy)ops+=` <button class="lnk" style="color:var(--p);font-weight:600" onclick="emgFormalForm(${r.id})">📎 补资料提正式审批</button>`;
    if(['待补资料','延期审批中','已锁定'].includes(r.status)&&!(Number(r.extend_count||0)>0)&&ME.role!='财务')ops+=` <button class="lnk" style="color:#7c3aed" onclick="emgExtendForm(${r.id})">⏳ 申请延期</button>`;
    if(r.status=='待转正'&&canBuy)ops+=` <button class="lnk" style="color:var(--s);font-weight:600" onclick="emgConvert(${r.id})">✅ 转正闭环</button>`;
    if(r.temp_receive_id)ops+=` <button class="lnk" onclick="showRcvDetail(${r.temp_receive_id})">临时入库单</button>`;
    h+=`<tr><td><b>${esc(r.emg_no||'')}</b></td><td>${esc(r.project||'—')}</td>
      <td>${esc(r.item_name||'')} <span style="color:#999;font-size:8px">${esc(r.spec||'')}</span></td>
      <td>${r.quantity}${esc(r.unit||'')}</td><td>¥${(r.actual_amount||r.est_amount||0)}</td>
      <td style="font-size:9px">${esc(r.temp_approved_by||'待审批')}<div style="font-size:8px;color:#999">${esc((r.temp_approved_at||'').slice(0,16))}</div></td>
      <td style="font-size:9px">${esc(r.temp_receive_no||'—')}<div style="font-size:8px;color:#999">${esc((r.temp_received_at||'').slice(0,16))}</div></td>
      <td style="font-size:9px">${dl}</td><td>${emgTag(r.status)}<div style="font-size:8px;color:#999">${esc(r.label||'')}</div></td>
      <td style="font-size:8px">${marks.join(' ')||'正常'}</td><td>${ops}</td></tr>`;
  });
  box.innerHTML=h+'</table>';
}
// ---- 附件上传(应急采购通用: 上传到 /api/upload, 收集到 window._emgBuckets[key]) ----
window._emgBuckets={};
async function emgUp(inp,key){
  const fs=inp.files||[]; if(!fs.length)return;
  window._emgBuckets[key]=window._emgBuckets[key]||[];
  for(const f of fs){
    const fd=new FormData(); fd.append('file',f);
    try{
      const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
      if(up&&up.file_path){ window._emgBuckets[key].push(up.file_path); }
      else alert('上传失败：'+(up&&up.error||'未知错误'));
    }catch(e){ alert('上传失败:'+e.message) }
  }
  inp.value='';
  const box=id('emgAttList_'+key);
  if(box){ const arr=window._emgBuckets[key]||[];
    box.innerHTML=arr.map((p,i)=>`<span style="display:inline-flex;gap:4px;align-items:center;background:#f0f4ff;border:1px solid #d0d9f0;border-radius:4px;padding:1px 6px;margin:2px 4px 0 0">
      ${/\\.(png|jpe?g|gif)$/i.test(p)?'🖼️':'📄'} ${esc(p.split('_').pop().slice(-22))}
      <span style="cursor:pointer;color:var(--d)" onclick="emgUpDel('${key}',${i})">✕</span></span>`).join('')
      +`<div style="font-size:9px;color:#999;margin-top:2px">已上传 ${arr.length} 个附件</div>`; }
}
function emgUpDel(key,i){ (window._emgBuckets[key]||[]).splice(i,1); const box=id('emgAttList_'+key); if(box){const arr=window._emgBuckets[key]||[];
  box.innerHTML=arr.map((p,j)=>`<span style="display:inline-flex;gap:4px;align-items:center;background:#f0f4ff;border:1px solid #d0d9f0;border-radius:4px;padding:1px 6px;margin:2px 4px 0 0">${esc(p.split('_').pop().slice(-22))}<span style="cursor:pointer;color:var(--d)" onclick="emgUpDel('${key}',${j})">✕</span></span>`).join('');} }
// ---- 发起应急申请 ----
async function emgNew(){
  let meta={limit_a:5000,limit_b:20000,promise_days:3,projects:[],depts:[],warehouses:[]};
  try{ meta=await api('/emergency/meta',{noCache:true}); }catch(e){}
  window._emgMeta=meta; window._emgBuckets={};
  const _pj=(meta.projects||[]).map(p=>esc(p.project||p.name||'')).filter(Boolean);
  const _dp=(meta.depts||[]);
  id('dmTitle').textContent='⚡ 发起应急紧急采购';
  id('dmBody').innerHTML=`
    <div style="background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px;margin-bottom:8px">
      ⚠️ <b>仅限</b>工地抢险、存在停工风险的急用物资；<b>大额主材不适用</b>；<b>禁止拆分订单</b>规避金额管控（系统自动校验：同项目同物资7天内合计超 ¥${meta.limit_b} 直接拦截）。<br>
      金额分档：≤¥${meta.limit_a} 仅需求部门负责人临时审批；¥${meta.limit_a}~¥${meta.limit_b} 增加事业部领导；＞¥${meta.limit_b} 禁用应急通道。
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10px">
      <label>收货工地/项目 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgProject" list="emgPjList" style="width:100%" placeholder="如 河曲工地/xx项目">
        <datalist id="emgPjList">${_pj.map(p=>`<option value="${p}">`).join('')}</datalist></label>
      <label>归属部门<select class="fc" id="emgDept" style="width:100%"><option value="">— 我的部门 —</option>${_dp.map(d=>`<option>${esc(d)}</option>`).join('')}</select></label>
      <label>物资名称 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgName" style="width:100%"></label>
      <label>规格型号<input class="fc" id="emgSpec" style="width:100%"></label>
      <label>数量 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgQty" type="number" min="0.01" step="any" style="width:100%"></label>
      <label>单位<input class="fc" id="emgUnit" style="width:100%" value="个"></label>
      <label>预估金额(元) <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgAmt" type="number" min="1" step="0.01" style="width:100%" oninput="emgAmtHint()"></label>
      <label>要求到货时间 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgArrive" style="width:100%" placeholder="如 今天下午16:00前"></label>
    </div>
    <label style="font-size:10px;display:block;margin-top:6px">紧急事由 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgReason" style="width:100%" placeholder="如 3号皮带机停机待料，影响出煤"></label>
    <div id="emgAmtTip" style="font-size:10px;margin-top:6px"></div>
    <div style="margin-top:8px;border:1px dashed var(--b);border-radius:6px;padding:8px">
      <div style="font-size:10px;color:#555;margin-bottom:4px">📷 简易应急申请 / 现场照片（附件）</div>
      <input type="file" multiple style="font-size:10px;width:100%" onchange="emgUp(this,'init')">
      <div id="emgAttList_init" style="margin-top:4px;font-size:9px;color:#666"></div>
    </div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="emgSubmit()">提交应急申请（走临时审批）</button>`;
  id('detailModal').classList.add('show');
}
function emgAmtHint(){
  const v=parseFloat((id('emgAmt')||{}).value||'0')||0, m=window._emgMeta||{limit_a:5000,limit_b:20000};
  const el=id('emgAmtTip'); if(!el)return;
  if(v<=0){el.innerHTML='';return}
  if(v>m.limit_b){el.innerHTML=`<span style="color:#c62828;font-weight:700">⛔ 超过应急上限 ¥${m.limit_b}：禁用应急通道，请走常规采购流程</span>`}
  else if(v>m.limit_a){el.innerHTML=`<span style="color:#b45309">🔶 属大额档：临时审批需 <b>需求部门负责人 + 事业部领导</b> 两级</span>`}
  else{el.innerHTML='<span style="color:#2e7d32">✅ 普通档：临时审批仅需求部门负责人一级</span>'}
}
async function emgSubmit(){
  const b={project:(id('emgProject')||{}).value||'',dept:(id('emgDept')||{}).value||'',item_name:(id('emgName')||{}).value||'',
    spec:(id('emgSpec')||{}).value||'',quantity:parseFloat((id('emgQty')||{}).value||'0')||0,
    unit:(id('emgUnit')||{}).value||'个',est_amount:parseFloat((id('emgAmt')||{}).value||'0')||0,
    need_arrive:(id('emgArrive')||{}).value||'',reason:(id('emgReason')||{}).value||'',
    attachments:(window._emgBuckets['init']||[])};
  const m=window._emgMeta||{limit_b:20000};
  if(b.est_amount>m.limit_b){alert('⛔ 预估金额超过应急上限 ¥'+m.limit_b+'，请走常规采购流程');return}
  const r=await api('/emergency',{method:'POST',body:JSON.stringify(b)});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'提交失败'));
}
// ---- 采购接单 ----
async function emgSupplierForm(eid){
  const r=(window._emgRows||[]).find(x=>x.id==eid)||{};
  window._emgBuckets={};
  await emgSupArchive();
  id('dmTitle').textContent='📞 采购接单 · '+(r.emg_no||'');
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#555;margin-bottom:6px">项目：<b>${esc(r.project||'')}</b>｜物资：<b>${esc(r.item_name||'')}</b> ${esc(r.spec||'')}｜数量：${r.quantity}${esc(r.unit||'')}｜要求到货：${esc(r.need_arrive||'—')}｜预估 ¥${r.est_amount||0}</div>
    <input type="hidden" id="emgSupOk" value="1">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10px">
      <label>供应商 <span style="color:#e74c3c;font-weight:700">*</span><select class="fc" id="emgSupSel" style="width:100%" onchange="emgPickSup('emgSupplier')">${emgSupOpts('')}</select><input class="fc" id="emgSupplier" style="width:100%;margin-top:3px" placeholder="选上方档案自动填入，也可手工输入"></label>
      <label>供应商报价(元) <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgQuote" type="number" min="1" step="0.01" style="width:100%"></label>
    </div>
    <label style="display:flex;gap:6px;align-items:center;font-size:10px;margin-top:8px;background:#f7f8fa;border:1px solid var(--b);border-radius:5px;padding:6px">
      <input type="checkbox" id="emgNoComp" onchange="id('emgNoCompBox').style.display=this.checked?'':'none'"> 无法多比价（勾选后必须填写理由）
    </label>
    <div id="emgNoCompBox" style="display:none;margin-top:4px"><input class="fc" id="emgNoCompReason" style="width:100%" placeholder="如：抢险物资仅此一家现货，无法当天取得多家报价"></div>
    <div style="margin-top:8px;border:1px dashed var(--b);border-radius:6px;padding:8px">
      <div style="font-size:10px;color:#555;margin-bottom:4px">📄 比价资料（多比价时至少上传1份）</div>
      <input type="file" multiple style="font-size:10px;width:100%" onchange="emgUp(this,'quote')">
      <div id="emgAttList_quote" style="margin-top:4px;font-size:9px;color:#666"></div>
    </div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button>
    <button class="btn btn-o" style="color:#c0392b" onclick="emgSupplierReject(${eid})">无法满足到货时间(退回)</button>
    <button class="btn btn-p" onclick="emgSupplierSave(${eid})">确认供货 → 待临时入库</button>`;
  id('detailModal').classList.add('show');
}
async function emgSupplierReject(eid){
  const rp=prompt('请填写无法满足到货时间的原因（退回需求方）：','');
  if(rp===null)return;
  const r=await api('/emergency/'+eid+'/supplier',{method:'POST',body:JSON.stringify({supplier_ok:false,remark:rp||''})});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'操作失败'));
}
async function emgSupplierSave(eid){
  const _s=((id('emgSupplier')||{}).value||'').trim();
  if(!_s){alert('请先在上方下拉选择系统供应商，或手工填写供应商名称');return}
  const b={supplier:_s,quote_amt:parseFloat((id('emgQuote')||{}).value||'0')||0,
    no_compare:!!(id('emgNoComp')||{}).checked,no_compare_reason:(id('emgNoCompReason')||{}).value||'',
    quote_files:(window._emgBuckets['quote']||[])};
  const r=await api('/emergency/'+eid+'/supplier',{method:'POST',body:JSON.stringify(b)});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'接单失败'));
}
// ---- 临时入库 ----
async function emgTempStockForm(eid){
  const r=(window._emgRows||[]).find(x=>x.id==eid)||{};
  window._emgBuckets={};
  let whs=[]; try{ whs=((await api('/warehouse/options',{noCache:true})).warehouses||[]); }catch(e){}
  const _w=(r.project||'');
  id('dmTitle').textContent='📥 临时入库 · '+(r.emg_no||'');
  id('dmBody').innerHTML=`
    <div style="background:#e8f4ff;border:1px solid #b8d8f5;color:#1a4b8f;border-radius:6px;padding:6px 10px;font-size:10px;margin-bottom:6px">
      临时入库后<b>立即入账、可正常领料</b>；单据标记【应急采购 - 待转正】，<b>未转正前禁止付款</b>。入库即开始 ${(window._emgData&&window._emgData.limits||{}).days||3} 个工作日资料补齐倒计时。
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10px">
      <label>实收数量 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgRecvQty" type="number" step="any" style="width:100%" value="${r.quantity||''}"></label>
      <label>验收状态<select class="fc" id="emgRecvQual" style="width:100%"><option value="合格">合格</option><option value="不合格">不合格</option></select></label>
      <label>入库仓库 <span style="color:#e74c3c;font-weight:700">*</span><select class="fc" id="emgRecvWh" style="width:100%">${(whs||[]).map(w=>`<option>${esc(w.name)}</option>`).join('')||'<option>主库房</option>'}</select></label>
      <label>库区<select class="fc" id="emgRecvZone" style="width:100%"><option>待验区</option></select></label>
      <label>库位（可选）<input class="fc" id="emgRecvLoc" style="width:100%" placeholder="如 A区-01货架-02层"></label>
    </div>
    <div style="margin-top:8px;border:1px dashed var(--b);border-radius:6px;padding:8px">
      <div style="font-size:10px;color:#555;margin-bottom:4px">📷 送货单 + 验收照片（<b>至少2个附件</b>，责任留证）</div>
      <input type="file" multiple style="font-size:10px;width:100%" onchange="emgUp(this,'recv')">
      <div id="emgAttList_recv" style="margin-top:4px;font-size:9px;color:#666"></div>
    </div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="emgTempStockSave(${eid})">确认临时入库（立即入账）</button>`;
  id('detailModal').classList.add('show');
}
async function emgTempStockSave(eid){
  const b={qty:parseFloat((id('emgRecvQty')||{}).value||'0')||0,qualified:(id('emgRecvQual')||{}).value||'合格',
    warehouse:(id('emgRecvWh')||{}).value||'',zone:(id('emgRecvZone')||{}).value||'',location:(id('emgRecvLoc')||{}).value||'',
    attachments:(window._emgBuckets['recv']||[])};
  const r=await api('/emergency/'+eid+'/temp-stock',{method:'POST',body:JSON.stringify(b)});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();loadReceivings();loadInventory();}else alert('⛔ '+(r.error||'临时入库失败'));
}
// ---- 补提正式资料 ----
async function emgFormalForm(eid){
  const r=(window._emgRows||[]).find(x=>x.id==eid)||{};
  window._emgBuckets={};
  const keys=(window._emgData&&window._emgData.doc_keys)||[['formal_request','正式采购申请'],['compare_record','比价记录'],
    ['contract_or_order','采购合同/订单协议'],['invoice','发票'],['temp_approve_shot','临时审批截图'],['situation_note','应急情况说明']];
  const _ks=Array.isArray(keys)?keys.map(k=>Array.isArray(k)?{key:k[0],label:k[1]}:k):[];
  const _list=_ks.length?_ks:[{key:'formal_request',label:'正式采购申请'},{key:'compare_record',label:'比价记录'},{key:'contract_or_order',label:'采购合同/订单协议'},{key:'invoice',label:'发票'},{key:'temp_approve_shot',label:'临时审批截图'},{key:'situation_note',label:'应急情况说明'}];
  id('dmTitle').textContent='📎 补提正式资料 · '+(r.emg_no||'');
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#555;margin-bottom:6px">资料补齐截止 <b>${esc(r.deadline||'—')}</b>（${r.days_left<0?'已超期 '+Math.abs(r.days_left)+' 个工作日':'剩 '+r.days_left+' 个工作日'}）｜6 类资料必须全部上传后才能提交正式审批</div>
    ${r.price_warn?`<div style="background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px;margin-bottom:6px">⚠️ 本单价格高于基准价 ${r.price_dev_pct}%（基准 ¥${r.price_ref}）：<b>必须填写价格说明</b>，否则无法提交</div>`:''}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10px">
      <label>关联正式订单号（可后填）<input class="fc" id="emgLinkOrder" style="width:100%" value="${esc(r.linked_order_no||'')}"></label>
      <label>关联合同号（可后填）<input class="fc" id="emgLinkContract" style="width:100%" value="${esc(r.linked_contract_no||'')}"></label>
    </div>
    <label style="font-size:10px;display:block;margin-top:6px">价格说明${r.price_warn?' <span style="color:#e74c3c;font-weight:700">*</span>':''}<input class="fc" id="emgPriceNote" style="width:100%" value="${esc(r.price_note||'')}" placeholder="如 抢险加急，供应商加急运费/现货溢价"></label>
    ${_list.map(k=>`<div style="margin-top:8px;border:1px dashed var(--b);border-radius:6px;padding:6px 8px">
      <div style="font-size:10px;color:#555;margin-bottom:3px">${esc(k.label)} <span style="color:#e74c3c">*</span></div>
      <input type="file" multiple style="font-size:10px;width:100%" onchange="emgUp(this,'${k.key}')">
      <div id="emgAttList_${k.key}" style="margin-top:3px;font-size:9px;color:#666"></div></div>`).join('')}`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="emgFormalSave(${eid})">提交正式分级审批</button>`;
  id('detailModal').classList.add('show');
}
async function emgFormalSave(eid){
  const keys=(window._emgData&&window._emgData.doc_keys)||[];
  const _keys=(Array.isArray(keys)&&keys.length)?keys.map(k=>Array.isArray(k)?k[0]:(k.key||k)):['formal_request','compare_record','contract_or_order','invoice','temp_approve_shot','situation_note'];
  const docs={}; _keys.forEach(k=>{ docs[k]=window._emgBuckets[k]||[] });
  const b={docs:docs,price_note:(id('emgPriceNote')||{}).value||'',linked_order_no:(id('emgLinkOrder')||{}).value||'',
    linked_contract_no:(id('emgLinkContract')||{}).value||''};
  const r=await api('/emergency/'+eid+'/formal-docs',{method:'POST',body:JSON.stringify(b)});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'提交失败'));
}
// ---- 延期申请 ----
function emgExtendForm(eid){
  const r=(window._emgRows||[]).find(x=>x.id==eid)||{};
  id('dmTitle').textContent='⏳ 申请延期 · '+(r.emg_no||'');
  id('dmBody').innerHTML=`
    <div style="font-size:10px;color:#555;margin-bottom:6px">当前资料补齐截止 <b>${esc(r.deadline||'—')}</b>${r.status=='已锁定'?'（单据已锁单：延期通过后自动解锁）':''}。
    延期需事业部领导审批，<b>每单仅允许延期 1 次</b>。</div>
    <label style="font-size:10px">延期说明 <span style="color:#e74c3c;font-weight:700">*</span><input class="fc" id="emgExtReason" style="width:100%" placeholder="如 供应商发票下周才能开具"></label>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="emgExtendSave(${eid})">提交延期审批</button>`;
  id('detailModal').classList.add('show');
}
async function emgExtendSave(eid){
  const r=await api('/emergency/'+eid+'/extend',{method:'POST',body:JSON.stringify({reason:(id('emgExtReason')||{}).value||''})});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'提交失败'));
}
async function emgConvert(eid){
  if(!confirm('确认转正闭环？\n临时入库单将转为正式入库单，单据解锁并纳入正常付款排期。'))return;
  const r=await api('/emergency/'+eid+'/convert',{method:'POST',body:JSON.stringify({})});
  if(r.success){alert('✅ '+r.message);loadEmergency();loadReceivings();}else alert('⛔ '+(r.error||'转正失败'));
}
async function emgRebind(eid){
  // V11.329: 卡单急救 — 按当前配置重新解析待审节点审批人(历史单据提交时该角色无在职账号 → 审批人空白)
  const types=['emergency_temp','emergency_formal','emergency_finance','emergency_extend','emergency_convert'];
  let msgs=[];
  for(const t of types){
    try{ const r=await api('/approvals/'+t+'/'+eid+'/rebind',{method:'POST',body:JSON.stringify({})});
      if(r.success&&(r.fixed||[]).length)msgs.push(r.message);
    }catch(e){}
  }
  alert(msgs.length?('✅ '+msgs.join('\n')):'该单据待审节点审批人已正常，无需修复');
  emgDetail(eid);
}
function emgOpenOrder(oid){ closeMod(); try{ showOrder(oid); }catch(e){ alert('打开订单失败：'+e.message) } }
// ---- 详情(阶段条 + 时间轴留痕) ----
async function emgDetail(eid){
  id('dmTitle').textContent='⚡ 应急采购详情';
  id('dmBody').innerHTML='<div class="loading">加载中...</div>';
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
  let d=null; try{ d=await api('/emergency/'+eid,{noCache:true}); }catch(e){}
  if(!d||!d.emg_no){ id('dmBody').innerHTML='<div style="padding:10px;color:#c0392b">加载失败</div>'; return; }
  const idx=emgStageIdx(d.status);
  const steps=EMG_STAGES.map((s,i)=>`<span style="padding:2px 8px;border-radius:12px;font-size:9px;margin:0 3px 3px 0;display:inline-block;
    background:${i<=idx?'#e8f0fe':'#f1f3f4'};color:${i<=idx?'#1a6bff':'#9aa3ad'};${i==idx?'font-weight:800;border:1px solid #1a6bff':''}">${i+1}.${s}</span>`).join('');
  let h=`<div style="background:#fafbfc;border:1px solid #eef1f5;border-radius:6px;padding:6px 8px;margin-bottom:8px">${steps}</div>`;
  h+=`<div class="c2"><div>
      <dt>应急单号</dt><dd><b>${esc(d.emg_no)}</b> ${emgTag(d.status)}</dd>
      <dt>项目/工地</dt><dd>${esc(d.project||'—')}</dd>
      <dt>物资</dt><dd>${esc(d.item_name)} ${esc(d.spec||'')}</dd>
      <dt>数量/金额</dt><dd>${d.quantity}${esc(d.unit||'')} · 预估¥${d.est_amount} · 实付¥${d.actual_amount||d.est_amount}</dd>
      <dt>要求到货</dt><dd>${esc(d.need_arrive||'—')}</dd>
    </div><div>
      <dt>临时审批</dt><dd>${esc(d.temp_approved_by||'待审批')} ${esc((d.temp_approved_at||'').slice(0,16))}</dd>
      <dt>供应商/报价</dt><dd>${esc(d.supplier||'—')} ${d.quote_amt?('¥'+d.quote_amt):''}${d.no_compare_reason?`<div style="font-size:8px;color:#b45309">${esc(d.no_compare_reason)}</div>`:''}</dd>
      <dt>临时入库单</dt><dd>${d.temp_receive_no?`<button class="lnk" onclick="closeMod();showRcvDetail(${d.temp_receive_id})">${esc(d.temp_receive_no)}</button> ${esc((d.temp_received_at||'').slice(0,16))}`:'—'}</dd>
      <dt>资料补齐截止</dt><dd>${esc(d.deadline||'—')} ${d.deadline?`<span style="color:${d.days_left<0?'#c62828':'#e65100'}">(${d.days_left<0?'超期 '+Math.abs(d.days_left)+' 个工作日':'剩 '+d.days_left+' 个工作日'})</span>`:''}</dd>
      <dt>延期</dt><dd>${Number(d.extend_count||0)>0?('已延期'+d.extend_count+'次：'+esc(d.extend_reason||'')):'未延期'}</dd>
      <dt>价格偏差</dt><dd>${d.price_ref?`基准¥${d.price_ref} · 偏差${d.price_dev_pct}%`:'—'}${d.price_note?`<div style="font-size:8px;color:#666">价格说明：${esc(d.price_note)}</div>`:''}</dd>
      <dt>应急单家询价</dt><dd>${d.inq_supplier?`${esc(d.inq_supplier)} · 含税¥${d.inq_amount||0} · 不含税¥${d.inq_amount_ex||0} · 税额¥${d.inq_tax||0} · 税率${d.inq_tax_rate||0}%${d.inq_delivery_days?(' · 交货'+esc(d.inq_delivery_days)+'天'):''}${d.inq_pay_method?(' · 付款方式:'+esc(d.inq_pay_method)+(d.inq_settle_type=='月结'?' <span class="tag tg-o" title="月底进【合同管理→月结汇总】按厂家汇总">月结</span>':' <span class="tag tg-b">现结</span>')):''}<div style="font-size:8px;color:#666">${esc((d.inq_by||'')+' '+String(d.inq_at||'').slice(0,16))}</div>`:'未询价（审批通过后采购员录入1家报价）'}</dd>
      <dt>应急订单/收货/分配</dt><dd>${d.order_no?`<button class="lnk" onclick="emgOpenOrder(${d.order_id})">${esc(d.order_no)}</button>`:'—'}${d.recv_done_qty?` · 已验收 ${d.recv_done_qty}/${d.quantity}`:''}${d.alloc_state?` · 分配进度 <b>${esc(d.alloc_state)}</b>`:''}</dd>
    </div></div>`;
  if(d.status=='已锁定')h+=`<div style="margin-top:6px;background:#fee2e2;border:1px solid #f5c2c2;color:#c62828;border-radius:6px;padding:6px 10px;font-size:10px">🔒 已锁单：${esc(d.lock_reason||'超期未补齐资料')}（不影响已入库库存，但禁止新增领料/转正/付款；可申请延期1次解锁）</div>`;
  if(d.price_warn&&d.status!='已闭环')h+=`<div style="margin-top:6px;background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px">⚠️ 价格异常提醒：本单单价高于基准价 ${d.price_dev_pct}%（基准 ¥${d.price_ref}/单位，报价 ¥${d.quote_amt||''}），正式审批必须填写价格说明${d.price_note?'（已填）':'（<b>未填，提交时会被拦截</b>）'}</div>`;
  if(d.linked_order_no||d.linked_contract_no||d.temp_receive_no)h+=`<div style="margin-top:6px;font-size:9.5px;color:#555">关联单据：`
    +(d.temp_receive_no?`临时入库单 <button class="lnk" onclick="closeMod();showRcvDetail(${d.temp_receive_id})">${esc(d.temp_receive_no)}</button>　`:'')
    +(d.linked_order_no?(d.linked_order_id?`正式采购单 <button class="lnk" onclick="emgOpenOrder(${d.linked_order_id})">${esc(d.linked_order_no)}</button>　`:`正式采购单 ${esc(d.linked_order_no)}（未匹配到订单，请核对单号）　`):'')
    +(d.linked_contract_no?`合同号 ${esc(d.linked_contract_no)}`:'' )+`</div>`;
  if(d.reason)h+=`<div style="font-size:9.5px;color:#555;margin-top:6px">紧急事由：${esc(d.reason)}</div>`;
  const _att=(a)=>{try{return JSON.parse(a||'[]')}catch(e){return[]}};
  const _init=_att(d.attachments); if(_init.length)h+=`<div style="font-size:9px;color:#666;margin-top:4px">申请附件：${_init.map(p=>`<a href="/uploads/${esc(p)}" target="_blank">${esc(p.split('_').pop().slice(-18))}</a>`).join(' / ')}</div>`;
  const _qf=_att(d.quote_files); if(_qf.length)h+=`<div style="font-size:9px;color:#666;margin-top:2px">比价资料：${_qf.map(p=>`<a href="/uploads/${esc(p)}" target="_blank">${esc(p.split('_').pop().slice(-18))}</a>`).join(' / ')}</div>`;
  const _docs=d.docs||{}, _labels={formal_request:'正式采购申请',compare_record:'比价记录',contract_or_order:'采购合同/订单协议',invoice:'发票',temp_approve_shot:'临时审批截图',situation_note:'应急情况说明'};
  const _dk=Object.keys(_docs).filter(k=>(_docs[k]||[]).length);
  if(_dk.length)h+=`<div style="font-size:9px;color:#666;margin-top:6px">正式资料：${_dk.map(k=>`${_labels[k]||k}(${(_docs[k]||[]).length})`).join('、')}</div>`;
  h+=`<h4 style="font-size:10px;margin:8px 0 3px">🕘 全流程留痕（${(d.logs||[]).length} 条）</h4><table class="tb" style="font-size:9px"><thead><tr><th>时间</th><th>环节</th><th>操作人</th><th>说明</th></tr></thead><tbody>`
    +(d.logs||[]).map(x=>`<tr><td style="font-size:8px;color:#666">${esc((x.created_at||'').slice(0,19))}</td><td>${esc(x.action||'')}</td><td>${esc(x.operator||'')}</td><td>${esc(x.detail||'')}</td></tr>`).join('')+'</tbody></table>';
  id('dmBody').innerHTML=h;
  const _canBuy=['采购员','库管员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role), _canRecv=['库管员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role);
  let fb='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  if(['待询价','采购接单'].includes(d.status)&&_canBuy)fb+=`<button class="btn btn-p btn-sm" onclick="emgInquiryForm(${d.id})">📝 应急询价</button>`;
  if(d.status=='待定标'&&_canBuy)fb+=`<button class="btn btn-p btn-sm" onclick="emgAward(${d.id})">✅ 提交定标</button>`;
  if(d.status=='待发货'&&_canBuy)fb+=`<button class="btn btn-p btn-sm" onclick="emgShipForm(${d.id})">🚚 标记发货</button>`;
  if(d.status=='待验收'&&_canRecv)fb+=`<button class="btn btn-p btn-sm" onclick="sw('receivings');closeMod();setTimeout(()=>emgRcvTabGo('emg'),350)">📥 去应急入库验收</button>`;
  if(d.alloc_state&&d.alloc_state!=='已分配'&&_canRecv)fb+=`<button class="btn btn-o btn-sm" onclick="sw('emgalloc');closeMod()">📦 临时库存分配</button>`;
  if(d.status=='采购接单'&&_canBuy)fb+=`<button class="btn btn-p btn-sm" onclick="emgSupplierForm(${d.id})">📞 接单</button>`;
  if(d.status=='待临时入库'&&_canRecv)fb+=`<button class="btn btn-p btn-sm" onclick="emgTempStockForm(${d.id})">📥 临时入库</button>`;
  if(['待补资料','延期审批中'].includes(d.status)&&_canBuy)fb+=`<button class="btn btn-p btn-sm" onclick="emgFormalForm(${d.id})">📎 补资料提正式审批</button>`;
  if(['待补资料','延期审批中','已锁定'].includes(d.status)&&!(Number(d.extend_count||0)>0))fb+=`<button class="btn btn-o btn-sm" style="color:#7c3aed" onclick="emgExtendForm(${d.id})">⏳ 申请延期</button>`;
  if(d.status=='待转正'&&_canBuy)fb+=`<button class="btn btn-p btn-sm" onclick="emgConvert(${d.id})">✅ 转正闭环</button>`;
  if(d.temp_receive_id)fb+=`<button class="btn btn-o btn-sm" onclick="closeMod();showRcvDetail(${d.temp_receive_id})">临时入库单</button>`;
  // V11.329 卡单急救: 管理员/领导可一键补绑待审节点审批人(历史单据审批人空白时用)
  if(['系统管理员','分管领导','总经理'].includes(ME.role)&&!['已闭环','已作废','已驳回'].includes(d.status))
    fb+=`<button class="btn btn-o btn-sm" style="color:#b08900;border-color:#d9a05b" onclick="emgRebind(${d.id})" title="提交时该审批角色没有在职账号会导致审批人空白、无人可办；点此按当前配置重新指派">🔧 补绑审批人</button>`;
  id('dmFooter').innerHTML=fb;
}
// ---- 独立台账 ----
async function emgLedger(){
  id('dmTitle').textContent='📒 应急采购独立台账';
  id('dmBody').innerHTML='<div class="loading">加载中...</div>';
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="btn btn-p btn-sm" onclick="window.open('/api/emergency/export?from='+((id('emgFFrom')||{}).value||'')+'&to='+((id('emgFTo')||{}).value||''),'_blank')">⬇️ 导出Excel</button>`;
  id('detailModal').classList.add('show');
  let d=null; try{ d=await api('/emergency/ledger'+(id('emgFFrom')&&id('emgFFrom').value?('?from='+id('emgFFrom').value+(id('emgFTo')&&id('emgFTo').value?('&to='+id('emgFTo').value):'')):''),{noCache:true}); }catch(e){}
  if(!d||!d.rows){ id('dmBody').innerHTML='<div style="padding:10px;color:#c0392b">加载失败或无权限</div>'; return; }
  const t=d.total||{};
  let h=`<div style="font-size:10px;color:#555;margin-bottom:6px">共 <b>${t.n||0}</b> 单 · 合计 <b>¥${t.amt||0}</b> · 已转正 ${t.converted||0} · 已锁单 ${t.locked||0} · 延期 ${t.extended||0} · 异常 ${t.abnormal||0}<br><span style="font-size:9px;color:#999">${esc(d.note||'')}</span></div>`;
  h+='<table class="tb" style="font-size:9px"><thead><tr><th>应急单号</th><th>项目</th><th>物资</th><th>金额</th><th>临时审批人</th><th>入库时间</th><th>资料截止</th><th>转正状态</th><th>延期</th><th>异常标记</th></tr></thead><tbody>'
    +(d.rows||[]).map(r=>`<tr><td><button class="lnk" onclick="emgDetail(${r.id})">${esc(r.emg_no)}</button></td><td>${esc(r.project||'')}</td>
      <td>${esc(r.item_name)} ${esc(r.spec||'')}</td><td>¥${r.actual_amount||r.est_amount||0}</td><td>${esc(r.temp_approved_by||'—')}</td>
      <td style="font-size:8px">${esc((r.temp_received_at||'').slice(0,16))||'—'}</td><td style="font-size:8px">${esc(r.deadline||'—')}</td>
      <td>${emgTag(r.status)}</td><td>${esc(r.extend_txt||'')}</td><td>${esc(r.abnormal_txt||'')}</td></tr>`).join('')+'</tbody></table>';
  id('dmBody').innerHTML=h;
}
// ---- 月度报表 ----
async function emgReport(){
  const m=(id('emgMonth')&&id('emgMonth').value)||new Date().toISOString().slice(0,7);
  id('dmTitle').textContent='📊 月度应急采购统计报表（内审复盘）';
  id('dmBody').innerHTML=`<div style="margin-bottom:6px;font-size:10px">统计月份：<input type="month" id="emgRepMonth" value="${m}" style="font-size:10px;padding:2px 4px" onchange="emgReport()"></div><div id="emgRepBox"><div class="loading">加载中...</div></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
  let d=null; try{ d=await api('/emergency/report?month='+encodeURIComponent((id('emgRepMonth')||{}).value||m),{noCache:true}); }catch(e){}
  if(!d||d.count===undefined){ id('emgRepBox').innerHTML='<div style="color:#c0392b;font-size:10px">加载失败或无权限</div>'; return; }
  const ck=(l,v,fg,bg)=>`<div style="min-width:104px;background:${bg};border:1px solid ${fg}22;border-radius:8px;padding:6px 10px">
      <div style="font-size:9px;color:#666">${l}</div><div style="font-size:16px;font-weight:800;color:${fg}">${v}</div></div>`;
  let h=`<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">`
    +ck('应急单据数',d.count,'#1a6bff','#eef4ff')+ck('总金额 ¥',d.amount,'#0891b2','#ecfeff')
    +ck('已转正',d.converted,'#0f9d58','#eefaf1')+ck('已锁单',d.locked,'#c62828','#fee2e2')
    +ck('延期单',d.extended,'#7c3aed','#f3e8ff')+ck('异常单',d.abnormal,'#e65100','#fff6e9')+`</div>`;
  if((d.freq_warn||[]).length)h+=`<div style="background:#fff3e0;border:1px solid #f5cba7;color:#a05a12;border-radius:6px;padding:6px 10px;font-size:10px;margin-bottom:6px">
    🚨 <b>频次预警</b>（同一项目月度应急采购 ≥ ${d.freq_limit} 次）：${(d.freq_warn||[]).map(x=>`${esc(x.project)}（${x.n}次）`).join('、')} — 系统已推送事业部，请核查是否常态化使用应急通道。</div>`;
  if((d.by_project||[]).length){
    h+='<h4 style="font-size:10px;margin:6px 0 3px">按项目分布</h4><table class="tb" style="font-size:9px"><thead><tr><th>项目/工地</th><th>单据数</th><th>金额</th><th>已锁单</th><th>延期</th></tr></thead><tbody>'
      +d.by_project.map(x=>`<tr><td>${esc(x.project)}</td><td>${x.n}</td><td>¥${x.amt}</td><td style="color:${x.locked?'#c62828':'inherit'}">${x.locked}</td><td>${x.extended}</td></tr>`).join('')+'</tbody></table>';
  }
  h+=`<h4 style="font-size:10px;margin:8px 0 3px">超时/锁定单据清单（${(d.overdue_rows||[]).length} 条）</h4>`;
  h+=(d.overdue_rows||[]).length
    ? '<table class="tb" style="font-size:9px"><thead><tr><th>应急单号</th><th>项目</th><th>物资</th><th>资料截止</th><th>剩余/超期</th><th>状态</th></tr></thead><tbody>'
      +d.overdue_rows.map(r=>`<tr><td><button class="lnk" onclick="emgDetail(${r.id})">${esc(r.emg_no)}</button></td><td>${esc(r.project||'')}</td>
        <td>${esc(r.item_name)}</td><td>${esc(r.deadline||'')}</td>
        <td style="color:#c62828">${r.days_left<0?('超期 '+Math.abs(r.days_left)+' 个工作日'):('剩 '+r.days_left+' 个工作日')}</td><td>${emgTag(r.status)}</td></tr>`).join('')+'</tbody></table>'
    : '<div style="font-size:10px;color:#2e7d32">✅ 本月无超时/锁定单据</div>';
  h+=`<div style="font-size:9px;color:#999;margin-top:6px">${esc(d.note||'')}</div>`;
  id('emgRepBox').innerHTML=h;
}
async function renderWhCards(){
  const box=id('invWhCards'); if(!box)return;
  let d={rows:[],total:{}};
  try{ d=await api('/warehouse/overview',{noCache:true}); }catch(e){}
  const cur=(id('invWhFilter')||{}).value||'';
  const cd=x=>{
    const on=cur===x.wh;
    return `<div onclick="pickWh('${esc(String(x.wh)).replace(/'/g,'&#39;')}')" title="点击只看该库房库存(入库/出库/退库/盘点/调拨/报表同口径)" style="cursor:pointer;min-width:148px;padding:6px 10px;border-radius:8px;border:${on?'2px solid var(--p)':'1px solid var(--b)'};background:${on?'#e8f0fe':'#fff'}">
      <div style="font-weight:700;font-size:12px;color:#14508c">🏢 ${esc(x.wh)}${on?' ✅':''}</div>
      <div style="font-size:10px;color:#333;margin-top:2px">条目 <b>${x.items||0}</b> ｜ 数量 <b>${x.qty||0}</b></div>
      <div style="font-size:10px;color:#666">金额 ¥${(x.amt||0).toFixed(2)}${x.free_items?` ｜ <span style="color:#c62828">0价${x.free_items}</span>`:''}</div></div>`;
  };
  const t=d.total||{};
  box.innerHTML=`<div onclick="pickWh('')" style="cursor:pointer;min-width:148px;padding:6px 10px;border-radius:8px;border:${cur?'1px solid var(--b)':'2px solid var(--p)'};background:${cur?'#fff':'#e8f0fe'}">
      <div style="font-weight:700;font-size:12px;color:#14508c">📦 全部库房${cur?'':' ✅'}</div>
      <div style="font-size:10px;color:#333;margin-top:2px">条目 <b>${t.items||0}</b> ｜ 数量 <b>${t.qty||0}</b></div>
      <div style="font-size:10px;color:#666">金额 ¥${(t.amt||0).toFixed(2)}</div></div>`
    + (d.rows||[]).map(cd).join('')
    + `<div style="align-self:center;font-size:9px;color:#999;margin-left:4px">点库房卡片＝只看该库房；入库 / 出库 / 退库 / 盘点 / 调拨 / 报表 全部按同一库房口径</div>`;
}
function pickWh(w){
  const s=id('invWhFilter'); if(!s){return}
  const v=String(w||'');
  if(![...s.options].some(o=>o.value===v||o.text===v)){ const o=document.createElement('option'); o.value=v; o.text=v; s.add(o); }
  s.value=v; loadInventory();
}

// ================= V11.193 退库管理 =================
let RET_SRC_CACHE=[];
async function loadReturns(){
  try{
    const r=await api('/returns'+(id('retFWh')&&id('retFWh').value?('?wh='+encodeURIComponent(id('retFWh').value)):''),{noCache:true});

    fillWhSelect('retFWh');
    const st=id('retStatusF')?.value||'', kw=(id('retSearchF')?.value||'').trim();
    let list=r;
    if(st)list=list.filter(x=>x.status===st);
    if(kw)list=list.filter(x=>(x.return_no||'').includes(kw)||(x.source_req_no||'').includes(kw));
    id('returnsTable').innerHTML=groupRnder(list, x=>x.created_at,
      ['退库单号','源出库单','部门/领用人','退库原因','金额','状态','驳回','操作'],
      x=>`<td><b>${esc(x.return_no)}</b></td><td>${esc(x.source_req_no)}</td>
        <td>${esc(x.dept||'')}/${esc(x.receiver||'')}</td><td style="font-size:9px">${esc(x.reason||'')}${x.reason_note?`<br><span style="color:#888">${esc(x.reason_note)}</span>`:''}</td>
        <td>¥${(x.total_amount||0).toFixed(2)}</td><td>${tag(x.status)}${x.reject_count>0?` <span style="font-size:8px;color:#e74c3c">驳回${x.reject_count}次</span>`:''}</td>
        ${rejCell(x)}
        <td style="white-space:nowrap">
          <button class="lnk" onclick="showReturnDetail(${x.id})">详情</button>
          ${x.status=='草稿'&&!(x.reject_count>0)?`<button class="lnk" style="color:var(--s);font-weight:600" onclick="submitReturn(${x.id})">📤 提交审批</button> <button class="lnk" style="color:#b08900" onclick="editReturn(${x.id})">✏️修改</button>`:''}
          ${((x.status=='草稿'&&(x.reject_count||0)>0)||x.status=='已驳回')?`<button class="lnk" style="color:#16a34a;font-weight:600" onclick="submitReturn(${x.id})">🔄 再次提交审批</button>`:''}
          ${x.status=='审批通过'?`<button class="lnk" style="color:#16a34a;font-weight:700" onclick="confirmReturnWarehouse(${x.id})">✅ 确认退库入库</button>`:''}
          ${(x.status=='待审批'||x.status=='审批通过')?`<button class="lnk" style="color:var(--o)" onclick="withdrawDoc('return_request',${x.id},'退库单')">↩️撤回</button>`:''}
          ${(x.status=='待审批'||x.status=='草稿'||x.status=='已驳回')?`<button class="lnk" style="color:var(--d)" onclick="voidReturn(${x.id})">作废</button>`:''}
        </td>`);
  }catch(e){id('returnsTable').innerHTML='<div style="padding:16px;color:#e74c3c;font-size:10px">加载失败: '+esc(e.message)+'</div>'}
}
// 新建退库单弹窗: 先选源出库单(已出库未退完) → 自动带出物料行(可退数量)
async function showReturnForm(){
  if(__guardOpen('retform'))return;
  let srcs=[];
  try{srcs=await api('/returns/source-requisitions',{noCache:true})}catch(e){}
  RET_SRC_CACHE=srcs;
  const opts=srcs.length?srcs.map(s=>`<option value="${s.id}">${esc(s.req_no)}｜${esc(s.dept||'')} ${esc(s.receiver||'')}｜${s.quantity}${esc(s.unit||'个')}(可退${((s.quantity||0)-(s.returned_qty||0)).toFixed(1).replace(/\.0$/,'')})</option>`).join(''):'';
  showDetail('↩️ 新建退库单',
    `<div style="font-size:11px;line-height:1.8">
      <p style="background:#fff8e1;border:1px solid #f0d675;padding:6px 8px;border-radius:4px;font-size:10px">📋 退库=把<b>已领用但没用完/错领</b>的物资退回仓库（不是退给供应商）。必须关联原「领用出库单」，审批通过后仓库清点确认才加库存。</p>
      ${srcs.length==0?'<p style="color:#e74c3c;background:#fdecea;padding:6px 8px;border-radius:4px">⚠️ 当前没有可退库的源单：需存在<b>已出库</b>且<b>未全部退完</b>的领用出库单。</p>':''}
      <div class="fg"><label class="fl2">源出库单(领用单) *</label><select class="fc" id="retSrc" onchange="retLoadSrcItems()"><option value="">-- 请选择已出库的领用单 --</option>${opts}</select></div>
      <div class="fg"><label class="fl2">退库原因 *</label><select class="fc" id="retReason" onchange="retReasonTip()"><option value="领用剩余">领用剩余</option><option value="物料未使用">物料未使用</option><option value="错领物料">错领物料</option><option value="质量问题">质量问题</option><option value="其他">其他</option></select></div>
      <div class="fg" id="retReasonNoteBox" style="display:none"><label class="fl2">原因说明</label><input class="fc" id="retReasonNote" placeholder="请说明退库原因"></div>
      <div class="fg"><label class="fl2">归还仓库</label><input class="fc" value="主库房" id="retWarehouse" readonly></div>
      <div style="margin-top:6px;font-weight:600;color:#16325c">📦 退库物资明细 <span style="font-weight:normal;color:#999;font-size:9px">(可退数量=领用数-已退数, 本次退库数量须≤可退数量)</span></div>
      <div id="retItems" style="margin-top:4px"></div>
      <div style="font-size:9px;color:#999;margin-top:2px">合计金额：<b id="retTotalAmt" style="color:#16325c">¥0.00</b></div>
    </div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveReturn(false)">💾 存草稿</button><button class="btn btn-p" style="background:#16a34a;border-color:#16a34a" onclick="saveReturn(true)">📤 保存并提交审批</button>`);
}
function retReasonTip(){id('retReasonNoteBox').style.display=(id('retReason')?.value=='其他')?'flex':'none'}
async function retLoadSrcItems(){
  const sid=parseInt(id('retSrc')?.value||'0');
  const box=id('retItems');box.innerHTML='';
  if(!sid)return;
  const src=RET_SRC_CACHE.find(s=>s.id===sid);
  if(!src)return;
  // 预填部门/领用人/仓库
  const rows=(src.items||[]).filter(it=>it.returnable_qty>0);
  if(!rows.length){box.innerHTML='<div style="color:#e74c3c;font-size:10px">⚠️ 该出库单所有物资均已退完</div>';return}
  rows.forEach((it,i)=>{
    const can=parseFloat(it.returnable_qty||0);
    const price=parseFloat(it.price||src.price||0)||0;
    box.insertAdjacentHTML('beforeend',`<div style="border:1px solid #e3e9f2;border-radius:4px;padding:4px 6px;margin:3px 0;font-size:10px;background:#fafcff">
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <b style="flex:1.4;min-width:110px">${esc(it.item_name)} ${it.spec?`<span style="color:#888">(${esc(it.spec)})</span>`:''}</b>
        <span style="color:#888">领用<b>${it.quantity}</b>${esc(it.unit||'个')}</span>
        <span style="color:#c0392b">已退<b>${parseFloat(it.returned_qty||0).toFixed(1).replace(/\.0$/,'')}</b></span>
        <span style="color:#16a34a">可退<b>${can.toFixed(1).replace(/\.0$/,'')}</b></span>
        <span style="color:#888">单价¥${price}</span>
      </div>
      <div style="display:flex;gap:6px;align-items:center;margin-top:3px">
        <span style="color:#16325c">本次退库数量*</span>
        <input type="number" min="0" step="any" style="width:80px;font-size:10px;padding:2px 4px" id="retq${i}" data-max="${can}" oninput="retCalc(${i})">
        <span style="color:#888">${esc(it.unit||'个')}</span>
        <span style="margin-left:auto;color:#16325c">退库金额 <b id="reta${i}">¥0.00</b></span>
      </div>
      <input type="hidden" id="retsrcit${i}" value="${it.id}">
      <input type="hidden" id="retname${i}" value="${esc(it.item_name)}">
      <input type="hidden" id="retspec${i}" value="${esc(it.spec||'')}">
      <input type="hidden" id="retunit${i}" value="${esc(it.unit||'个')}">
      <input type="hidden" id="retissued${i}" value="${it.quantity}">
      <input type="hidden" id="retreturned${i}" value="${it.returned_qty||0}">
      <input type="hidden" id="retprice${i}" value="${price}">
    </div>`);
  });
  window._retItemCnt=rows.length;
}
function retCalc(i){
  const q=parseFloat(id('retq'+i)?.value)||0, max=parseFloat(id('retq'+i)?.dataset?.max||'0');
  if(q>max){id('retq'+i).value=max;id('retq'+i).style.borderColor='#e74c3c';setTimeout(()=>{if(id('retq'+i))id('retq'+i).style.borderColor=''},1500);}
  const p=parseFloat(id('retprice'+i)?.value)||0;
  if(id('reta'+i))id('reta'+i).textContent='¥'+(q*p).toFixed(2);
  // 合计
  let t=0;
  if(window._retItemCnt){for(let k=0;k<window._retItemCnt;k++){const qq=parseFloat(id('retq'+k)?.value)||0,pp=parseFloat(id('retprice'+k)?.value)||0;t+=qq*pp}}
  const el=id('retTotalAmt');if(el)el.textContent='¥'+t.toFixed(2);
}
async function saveReturn(submit){
  const srcId=parseInt(id('retSrc')?.value||'0');
  if(!srcId){alert('请选择源出库单');return}
  const reason=id('retReason')?.value||'';
  const reasonNote=(reason=='其他')?(id('retReasonNote')?.value||'').trim():'';
  const items=[];
  for(let i=0;i<(window._retItemCnt||0);i++){
    const q=parseFloat(id('retq'+i)?.value)||0;
    if(q<=0)continue;
    const max=parseFloat(id('retq'+i)?.dataset?.max||'0');
    if(q>max){alert('第'+(i+1)+'行退库数量超过可退数量('+max+')');return}
    items.push({source_item_id:parseInt(id('retsrcit'+i).value),item_name:id('retname'+i).value,spec:id('retspec'+i).value,unit:id('retunit'+i).value,issued_qty:parseFloat(id('retissued'+i).value),returned_qty:parseFloat(id('retreturned'+i).value),return_qty:q,price:parseFloat(id('retprice'+i).value)});
  }
  if(!items.length){alert('请至少填写一项退库物资及数量');return}
  const r=await api('/returns',{method:'POST',body:JSON.stringify({source_req_id:srcId,reason,reason_note:reasonNote,items})});
  if(r.success){
    if(submit){const r2=await api(`/returns/${r.id}/submit`,{method:'POST',body:'{}'});alert(r2.success?('✅ '+r2.message):('❌ '+(r2.error||'提交失败')))}
    else toast('✅ '+r.message);
    closeMod();loadReturns();
  } else alert('❌ '+(r.error||'保存失败'));
}
async function editReturn(rid){
  // V11.193: 修改退库单(草稿/驳回回草稿) — 弹窗同新建布局, 预填当前值
  if(__guardOpen('rete:'+rid))return;
  const d=await api(`/returns/${rid}`,{noCache:true});
  RET_SRC_CACHE=[{id:d.source_req_id,req_no:d.source_req_no,dept:d.dept,receiver:d.receiver,quantity:0,returned_qty:0,items:(d.items||[]).map(it=>({id:it.source_item_id,item_name:it.item_name,spec:it.spec,unit:it.unit,quantity:it.issued_qty,returned_qty:0,returnable_qty:it.issued_qty,price:it.price}))}];
  const rows=(d.items||[]).filter(it=>it.return_qty>0);
  window._retItemCnt=rows.length;
  showDetail(`✏️ 修改退库单 ${d.return_no}`,
    `<div style="font-size:11px;line-height:1.8">
      <p style="background:#fff8e1;border:1px solid #f0d675;padding:6px 8px;border-radius:4px;font-size:10px">📋 源出库单 ${esc(d.source_req_no)}（${esc(d.dept||'')}/${esc(d.receiver||'')}领用）。修改后保存仍为草稿，确认无误后点提交审批。${d.reject_count>0?'<b style="color:#c0392b">（已驳回'+d.reject_count+'次，请按驳回意见修改）</b>':''}</p>
      <div class="fg"><label class="fl2">退库原因 *</label><select class="fc" id="retReason" onchange="retReasonTip()"><option value="领用剩余"${d.reason=='领用剩余'?' selected':''}>领用剩余</option><option value="物料未使用"${d.reason=='物料未使用'?' selected':''}>物料未使用</option><option value="错领物料"${d.reason=='错领物料'?' selected':''}>错领物料</option><option value="质量问题"${d.reason=='质量问题'?' selected':''}>质量问题</option><option value="其他"${d.reason=='其他'?' selected':''}>其他</option></select></div>
      <div class="fg" id="retReasonNoteBox" style="display:${d.reason=='其他'?'flex':'none'}"><label class="fl2">原因说明</label><input class="fc" id="retReasonNote" value="${esc(d.reason_note||'')}"></div>
      <div style="margin-top:6px;font-weight:600;color:#16325c">📦 退库物资明细</div>
      <div id="retItems" style="margin-top:4px"></div>
      <div style="font-size:9px;color:#999;margin-top:2px">合计金额：<b id="retTotalAmt" style="color:#16325c">¥${(d.total_amount||0).toFixed(2)}</b></div>
    </div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveReturnEdit(${rid},false)">💾 存草稿</button><button class="btn btn-p" style="background:#16a34a;border-color:#16a34a" onclick="saveReturnEdit(${rid},true)">📤 保存并提交审批</button>`);
  // 渲染行
  const box=id('retItems');
  rows.forEach((it,i)=>{
    const price=parseFloat(it.price||0)||0;
    box.insertAdjacentHTML('beforeend',`<div style="border:1px solid #e3e9f2;border-radius:4px;padding:4px 6px;margin:3px 0;font-size:10px;background:#fafcff">
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <b style="flex:1.4;min-width:110px">${esc(it.item_name)} ${it.spec?`<span style="color:#888">(${esc(it.spec)})</span>`:''}</b>
        <span style="color:#888">领用<b>${it.issued_qty}</b>${esc(it.unit||'个')}</span>
        <span style="color:#888">单价¥${price}</span>
      </div>
      <div style="display:flex;gap:6px;align-items:center;margin-top:3px">
        <span style="color:#16325c">本次退库数量*</span>
        <input type="number" min="0" step="any" style="width:80px;font-size:10px;padding:2px 4px" id="retq${i}" value="${it.return_qty}" data-max="${parseFloat(it.issued_qty||0)}" oninput="retCalc(${i})">
        <span style="color:#888">${esc(it.unit||'个')}</span>
        <span style="margin-left:auto;color:#16325c">退库金额 <b id="reta${i}">¥${(parseFloat(it.return_qty||0)*price).toFixed(2)}</b></span>
      </div>
      <input type="hidden" id="retsrcit${i}" value="${it.source_item_id}">
      <input type="hidden" id="retname${i}" value="${esc(it.item_name)}">
      <input type="hidden" id="retspec${i}" value="${esc(it.spec||'')}">
      <input type="hidden" id="retunit${i}" value="${esc(it.unit||'个')}">
      <input type="hidden" id="retissued${i}" value="${it.issued_qty}">
      <input type="hidden" id="retreturned${i}" value="0">
      <input type="hidden" id="retprice${i}" value="${price}">
    </div>`);
  });
}
async function saveReturnEdit(rid,submit){
  const reason=id('retReason')?.value||'';
  const reasonNote=(reason=='其他')?(id('retReasonNote')?.value||'').trim():'';
  const items=[];
  for(let i=0;i<(window._retItemCnt||0);i++){
    const q=parseFloat(id('retq'+i)?.value)||0;
    if(q<=0)continue;
    const max=parseFloat(id('retq'+i)?.dataset?.max||'0');
    if(q>max){alert('第'+(i+1)+'行退库数量超过可退数量('+max+')');return}
    items.push({source_item_id:parseInt(id('retsrcit'+i).value),item_name:id('retname'+i).value,spec:id('retspec'+i).value,unit:id('retunit'+i).value,issued_qty:parseFloat(id('retissued'+i).value),returned_qty:0,return_qty:q,price:parseFloat(id('retprice'+i).value)});
  }
  if(!items.length){alert('请至少填写一项退库物资及数量');return}
  const r=await api(`/returns/${rid}/update`,{method:'POST',body:JSON.stringify({reason,reason_note:reasonNote,items})});
  if(r.success){
    if(submit){const r2=await api(`/returns/${rid}/submit`,{method:'POST',body:'{}'});alert(r2.success?('✅ '+r2.message):('❌ '+(r2.error||'提交失败')))}
    else toast('✅ '+r.message);
    closeMod();loadReturns();
  } else alert('❌ '+(r.error||'保存失败'));
}
async function showReturnDetail(rid){
  if(__guardOpen('retd:'+rid))return;
  const d=await api(`/returns/${rid}`,{noCache:true});
  const r=d;
  const itemsHtml=(r.items||[]).map((it,i)=>{
    let rej=false;
    try{
      const ri=(r.rejected_items||'')=='__all__'?['*']:(JSON.parse(r.rejected_items||'[]')||[]).map(String);
      rej=(r.rejected_reason||r.reject_count>0)&&(ri.includes('*')||ri.includes(String(it.id))||ri.includes(String(it.source_item_id)));
    }catch(e){rej=!!r.rejected_reason}
    return `<tr style="${rej?'background:#fdeaea':''}">
    <td>${i+1}</td><td><b>${esc(it.item_name)}</b>${it.spec?`<br><span style="color:#888;font-size:9px">${esc(it.spec)}</span>`:''}${rej?' <span style="color:#c0392b;font-size:9px;font-weight:700">❌ 已驳回</span>':''}</td>
    <td>${esc(it.unit||'个')}</td><td>${it.issued_qty}</td><td style="color:#c0392b">${parseFloat(it.returned_qty||0).toFixed(1).replace(/\.0$/,'')}</td>
    <td style="color:#16a34a">${(it.issued_qty-it.returned_qty).toFixed(1).replace(/\.0$/,'')}</td>
    <td><b>${it.return_qty}</b></td><td>¥${(it.price||0).toFixed(2)}</td><td><b>¥${(it.amount||0).toFixed(2)}</b></td></tr>`}).join('');
  const flowsHtml=(r.flows||[]).map(f=>`<tr><td>${esc(f.created_at)}</td><td>${esc(f.operator)}</td><td>${esc(f.item_name)} ${f.spec||''}</td><td>+${f.qty}</td><td>余额${f.balance_after}</td></tr>`).join('');
  const btns=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="lnk" style="color:#7c5cff" onclick="showDocOps('return_request',${r.id},'退库单 ${esc(r.return_no)}')">🕘 操作记录</button>
    ${r.status=='草稿'?`<button class="btn btn-p" onclick="submitReturn(${r.id})">📤 提交审批</button> <button class="btn btn-w" style="color:#16325c;border-color:#d9a514" onclick="doReturnVoid(${r.id})">作废</button>`:''}
    ${r.status=='已驳回'?`<button class="btn btn-p" style="background:#16a34a;border-color:#16a34a" onclick="submitReturn(${r.id})">🔄 再次提交审批</button> <button class="btn btn-w" onclick="doReturnVoid(${r.id})">作废</button>`:''}
    ${r.status=='审批通过'?`<button class="btn btn-p" style="background:#16a34a;border-color:#16a34a" onclick="confirmReturnWarehouse(${r.id})">✅ 确认退库入库</button>`:''}`;
  showDetail(`↩️ 退库单 ${r.return_no}`,`
    <div style="font-size:11px;line-height:1.9">
      <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:10px;margin-bottom:6px">
        <span class="tag" style="background:${r.status=='退库已完成'?'#e8f5e9':r.status=='审批通过'?'#e3f2fd':r.status=='已驳回'?'#fdecea':'#fff8e1'};color:${r.status=='退库已完成'?'#2e7d32':r.status=='审批通过'?'#1565c0':r.status=='已驳回'?'#c0392b':'#8a6d00'}">${r.status}</span>
        <span style="color:#888">申请: ${esc(r.requester||'')} ${(r.created_at||'').slice(0,19)}</span>
      </div>
      <div class="fg"><label class="fl2">源出库单</label><div style="flex:3;padding:4px 0">${esc(r.source_req_no||'')}（${esc((r.source||{}).dept||r.dept||'')}/${esc((r.source||{}).receiver||r.receiver||'')}领用）</div></div>
      <div class="fg"><label class="fl2">退库原因</label><div style="flex:3;padding:4px 0">${esc(r.reason||'')}${r.reason_note?`：${esc(r.reason_note)}`:''}</div></div>
      <div class="fg"><label class="fl2">归还仓库</label><div style="flex:3;padding:4px 0">${esc(r.warehouse||'主库房')}</div></div>
      <div class="fg"><label class="fl2">合计金额</label><div style="flex:3;padding:4px 0"><b>¥${(r.total_amount||0).toFixed(2)}</b> ${r.reject_count>0?`<span style="color:#e74c3c;font-size:9px">（累计驳回${r.reject_count}次）</span>`:''}</div></div>
      ${r.warehouse_confirm_by?`<div class="fg"><label class="fl2">仓库确认</label><div style="flex:3;padding:4px 0;color:#2e7d32">✅ ${esc(r.warehouse_confirm_by)} ${(r.warehouse_confirm_at||'').slice(0,19)}</div></div>`:''}
      <table style="width:100%;border-collapse:collapse;font-size:10px;margin-top:4px">
        <tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">#</th><th style="border:1px solid #dfe6f0;padding:3px">物资</th><th style="border:1px solid #dfe6f0;padding:3px">单位</th><th style="border:1px solid #dfe6f0;padding:3px">领用数</th><th style="border:1px solid #dfe6f0;padding:3px">已退</th><th style="border:1px solid #dfe6f0;padding:3px">可退</th><th style="border:1px solid #dfe6f0;padding:3px">本次退</th><th style="border:1px solid #dfe6f0;padding:3px">单价</th><th style="border:1px solid #dfe6f0;padding:3px">金额</th></tr>
        ${itemsHtml||'<tr><td colspan="9" style="text-align:center;color:#999">无明细</td></tr>'}
      </table>
      ${flowsHtml?`<div style="margin-top:8px"><b>📈 库存变动记录</b><table style="width:100%;border-collapse:collapse;font-size:10px;margin-top:3px"><tr style="background:#f0f4fa"><th style="border:1px solid #dfe6f0;padding:3px">时间</th><th style="border:1px solid #dfe6f0;padding:3px">操作人</th><th style="border:1px solid #dfe6f0;padding:3px">物资</th><th style="border:1px solid #dfe6f0;padding:3px">变动</th><th style="border:1px solid #dfe6f0;padding:3px">结余</th></tr>${flowsHtml}</table></div>`:''}
      <div id="retApprFlow"></div>
    </div>`,btns);
  // 审批流转日志(同意/驳回/附件)
  if(typeof loadApprovalFlow==='function')loadApprovalFlow('return_request',rid,'retApprFlow');
}
async function submitReturn(rid){
  if(!confirm('确认提交该退库单审批？将推送到钉钉审批。'))return;
  const r=await api(`/returns/${rid}/submit`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);closeMod();loadReturns()}
  else alert('❌ '+(r.error||'提交失败'));
}
async function confirmReturnWarehouse(rid){
  // V11.318 退库去向+换货: 完好可复用→原库房原价; 废旧损坏→废旧物资库 0 价(不计成本); 可勾选换货同时换入新物资
  id('dmTitle').textContent='📦 仓库清点确认入库';
  id('dmBody').innerHTML=`
    <div style="font-size:11px;color:#555;margin-bottom:8px">确认仓库已收到退回实物并清点入库？执行后库存增加、源出库单累计已退数量同步更新，单据不可再修改。</div>
    <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;background:#f7f7f7;border:1px dashed var(--b);border-radius:6px;padding:8px">
      <input type="checkbox" id="retScrap" style="margin-top:2px">
      <div><b>🧰 废旧/损坏物资 → 入「废旧物资库」按 0 价登记</b>
      <div style="font-size:9px;color:#999">适用旧轮胎、旧电缆等无价值物资：只记数量、不计入库存成本，与正常库存隔离。不勾选则按原单价退回原库房。</div></div>
    </label>
    <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;background:#f2f8ff;border:1px dashed var(--b);border-radius:6px;padding:8px;margin-top:8px">
      <input type="checkbox" id="retExch" style="margin-top:2px" onchange="retExchToggle()">
      <div><b>🔁 换货（同价 / 差价）→ 同时换入新物资</b>
      <div style="font-size:9px;color:#999">供应商换货时勾选：上方退回的旧货按所选去向入库，下方填写换来的新物资。单价填 0 = 同价换货；填新价 = 差价换货（系统自动算 新货金额−退库金额 的差价并留痕）。</div></div>
    </label>
    <div id="retExchBox" style="display:none;margin-top:6px;background:#fafcff;border:1px solid #dfe6f0;border-radius:6px;padding:8px">
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <input id="retExName" placeholder="换入物资名称 *" style="flex:2;min-width:120px">
        <input id="retExSpec" placeholder="规格" style="flex:1;min-width:80px">
        <input id="retExQty" type="number" step="0.01" placeholder="数量 *" style="width:84px">
        <input id="retExUnit" placeholder="单位" style="width:64px" value="个">
        <input id="retExPrice" type="number" step="0.01" placeholder="单价（0=同价）" style="width:120px">
        <input id="retExWh" placeholder="库房（默认原库房）" style="flex:1;min-width:100px">
      </div>
      <div style="font-size:9px;color:#999;margin-top:4px">新物资按新单价登记入指定库房，并在退库单说明栏追加「换货: 物资 x数量 单价¥ 差价¥」留痕，全程可追溯。</div>
    </div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doConfirmReturn('+rid+')">确认入库</button>';
  id('detailModal').classList.add('show');
}
function retExchToggle(){
  const _on=!!(id('retExch')&&id('retExch').checked);
  if(id('retExchBox'))id('retExchBox').style.display=_on?'block':'none';
}
async function doConfirmReturn(rid){
  const scrap=!!(id('retScrap')&&id('retScrap').checked);
  const body={to_scrap:scrap};
  // V11.318 需求模块三.3 换货: 勾选后随单提交 exchange(名称/规格/数量/单位/单价/库房), 单价0=同价换货
  if(id('retExch')&&id('retExch').checked){
    const _nm=(id('retExName')?id('retExName').value:'').trim();
    const _qt=parseFloat((id('retExQty')?id('retExQty').value:'')||'0')||0;
    if(!_nm){alert('❌ 请填写换入物资名称');return}
    if(!(_qt>0)){alert('❌ 换入数量必须大于 0');return}
    body.exchange={item_name:_nm,spec:(id('retExSpec')?id('retExSpec').value:'').trim(),quantity:_qt,
                  unit:(id('retExUnit')&&id('retExUnit').value)||'个',
                  unit_price:parseFloat((id('retExPrice')?id('retExPrice').value:'')||'0')||0,
                  warehouse:(id('retExWh')?id('retExWh').value:'').trim()};
  }
  const r=await api(`/returns/${rid}/confirm-warehouse`,{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ '+r.message);closeMod();loadReturns();loadInventory&&loadInventory()}
  else alert('❌ '+(r.error||'操作失败'));
}
async function doReturnVoid(rid){
  if(!confirm('确认作废该退库单？作废不影响库存，记录留痕。'))return;
  const r=await api(`/returns/${rid}/void`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ '+r.message);closeMod();loadReturns()}
  else alert('❌ '+(r.error||'作废失败'));
}
async function voidReturn(rid){doReturnVoid(rid)}
async function voidReq(id){
  if(!confirm('确认作废该出库单？已出库单据作废将回滚库存'))return;
  const r=await api(`/requisitions/${id}/void`,{method:'POST',body:'{}'});
  if(r.success){alert(r.message);loadRequisitions();loadDashboard()}else alert(r.error||'作废失败');
}
async function loadExpenses(){
  const r=await api('/expenses');
  id('expListBox').innerHTML=rnder(r,['expense_no','expense_date','category','amount','reason','supplier','invoice_no'],['单号','日期','类别','金额','事由','供应商','发票号'],
    x=>`<td><b>${esc(x.expense_no)}</b></td><td>${esc(x.expense_date||'')}</td><td>${esc(x.category||'')}</td><td><b>¥${(x.amount||0).toFixed(2)}</b></td><td>${esc(x.reason||'')}</td><td>${esc(x.supplier||'')}</td><td>${esc(x.invoice_no||'')}</td>`);
}
function showExpenseForm(){
  const t=new Date();
  id('dmTitle').textContent='💸 新增费用登记';
  id('dmBody').innerHTML=`
    <div class="fr"><div class="fg"><label class="fl2">日期(精确到时分)</label><input class="fc" id="exDate" type="datetime-local" step="1" value="${(()=>{const n=new Date();const p=x=>String(x).padStart(2,'0');return n.getFullYear()+'-'+p(n.getMonth()+1)+'-'+p(n.getDate())+'T'+p(n.getHours())+':'+p(n.getMinutes())})()}"></div>
    <div class="fg"><label class="fl2">类别</label><select class="fc" id="exCat"><option>运输费</option><option>差旅费</option><option>办公费</option><option>维修费</option><option>其他</option></select></div></div>
    <div class="fr"><div class="fg"><label class="fl2">金额 *</label><input class="fc" id="exAmt" type="number"></div>
    <div class="fg"><label class="fl2">供应商</label><input class="fc" id="exSup"></div></div>
    <div class="fg"><label class="fl2">事由 *</label><input class="fc" id="exReason"></div>
    <div class="fr"><div class="fg"><label class="fl2">发票号</label><input class="fc" id="exInv"></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="exRem"></div></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createExpense()">保存</button>';
}
async function createExpense(){
  const amt=parseFloat(id('exAmt').value)||0,reason=id('exReason').value;
  if(amt<=0||!reason){alert('请填写金额和事由');return}
  const r=await api('/expenses',{method:'POST',body:JSON.stringify({expense_date:(id('exDate').value||'').replace('T',' '),category:id('exCat').value,amount:amt,reason,supplier:id('exSup').value,invoice_no:id('exInv').value,remark:id('exRem').value})});
  if(r.success){alert('✅ '+r.expense_no+' 已登记');closeMod();loadExpenses()}
  else alert(r.error||'登记失败');
}
async function createCount(){
  const remark=id('countRemark').value;
  const r=await api('/counts',{method:'POST',body:JSON.stringify({remark})});
  if(r.success){alert('✅ 盘点已创建('+r.count_no+')');loadCounts()}
  else alert(r.error||'创建失败');
}
async function showAlertLog(){
  const r=await api('/alerts/log');
  id('dmTitle').textContent='📜 历史预警日志（'+r.length+'条）';
  id('dmBody').innerHTML=`<div style="max-height:400px;overflow:auto;font-size:9px">${r.map(a=>`<div style="padding:3px 0;border-bottom:1px solid var(--b);display:flex;gap:6px;align-items:center">
    <span>${a.status=='processed'?'✅':'⏳'}${a.level=='red'?'🔴':a.level=='orange'?'🟡':'🟢'}</span>
    <span style="width:56px;white-space:nowrap;font-weight:600">${esc(a.alert_type)}</span>
    <span style="flex:1">${esc(a.title)}${a.processed_by?'（'+esc(a.processed_by)+'处理）':''}</span>
    <span style="color:#999;white-space:nowrap">${esc((a.processed_at||a.created_at||'').slice(0,19))}</span></div>`).join('')||'暂无记录'}</div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
}
// ============ V11.267 预警中心(9.10需求: 分级/降噪/闭环处置/责任人) ============
function _alBadge(lv){return lv=='red'?{t:'🔴高风险',c:'#e74c3c',bg:'#fdecea'}:lv=='orange'?{t:'🟡一般提醒',c:'#e67e22',bg:'#fff6e8'}:{t:'⚫信息提示',c:'#7f8c8d',bg:'#f4f6f8'}}
async function loadAlertSummary(){
  try{
    const s=await api('/alerts/summary');
    const box=id('alertSumCards');
    if(box){
      box.innerHTML=(s.cards||[]).map(c=>{
        var lvTxt=(c.red?('🔴'+c.red+' '):'')+(c.yellow?('🟡'+c.yellow+' '):'')+((!c.red&&!c.yellow)?'✅无':'');
        return '<div class="kc '+(c.red>0?'kc-r':'')+'" style="cursor:pointer" onclick="sw(\'alerts\')">'
          +'<div class="kl">'+esc(c.name)+'</div><div class="kv">'+c.total+'</div>'
          +'<div style="font-size:9px;color:#999">'+lvTxt+'</div></div>';
      }).join('')
      +'<div class="kc" style="background:#f5f8fc"><div class="kl">今日自动闭环</div><div class="kv">'+(s.closed_today||0)+'</div></div>';
    }
    const tl=id('alertTopList');
    if(tl){
      tl.innerHTML=(s.top&&s.top.length)?s.top.map(a=>{const b=_alBadge(a.level);return `
        <div style="padding:4px 0;border-bottom:1px dashed #eef;font-size:10px">
          <span style="color:${b.c};font-weight:700">${b.t}</span>
          <b style="margin:0 4px">${esc(a.title)}</b>
          <span style="color:#666">${esc((a.content||'').slice(0,60))}</span>
          <div style="color:#1a6fbf;font-size:9px;margin-top:2px">${esc(a.suggest||'')} ${a.owner?('· 责任人:'+esc(a.owner)):''}
          <span style="color:#1a6fbf;cursor:pointer;margin-left:6px" onclick="sw('alerts')">去处置 →</span></div>
        </div>`}).join(''):'<div style="color:#27ae60;font-size:11px;padding:6px">✅ 当前无🔴高风险预警</div>';
    }
  }catch(e){const tl=id('alertTopList'); if(tl)tl.innerHTML='<div style="color:#999;font-size:10px">预警加载失败</div>'}
}
async function loadAlertCenter(){
  const q=new URLSearchParams({level:id('alLv').value,type:id('alBiz').value,status:id('alSt').value,days:id('alDays').value}).toString();
  const box=id('alList'); box.innerHTML='<div class="loading">加载中...</div>';
  try{
    const rows=await api('/alerts?'+q);
    id('alCount').textContent='共 '+rows.length+' 条';
    if(!rows.length){box.innerHTML='<div style="color:#27ae60;font-size:11px;padding:10px">✅ 无符合条件的预警</div>';return}
    box.innerHTML=rows.map(a=>{const b=_alBadge(a.level);const st=a.status=='closed'?'<span style="color:#27ae60">✅已闭环</span>':(a.status=='processing'?'<span style="color:#e67e22">⏳处理中</span>':'<span style="color:#c0392b">未处理</span>');
      return `<div style="border:1px solid #e8eef6;border-left:4px solid ${b.c};border-radius:6px;padding:8px;margin-bottom:6px;background:${b.bg}">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:11px">
          <span style="color:${b.c};font-weight:700">${b.t}</span>
          <span style="background:#fff;border:1px solid #dde;border-radius:4px;padding:0 5px;font-size:9px;color:#456">${esc(a.biz_label||'')} · ${esc(a.alert_type)}</span>
          <b>${esc(a.title)}</b>${st}
          <span style="margin-left:auto;font-size:9px;color:#999">${esc((a.created_at||'').slice(0,16))}${a.owner?(' · 责任人:'+esc(a.owner)):''}</span>
        </div>
        <div style="font-size:10px;color:#555;margin-top:4px">${esc(a.content||'')}</div>
        <div style="font-size:10px;color:#1a6fbf;margin-top:2px">${esc(a.suggest||'')}</div>
        ${a.remark?`<div style="font-size:9px;color:#888;margin-top:2px">处置备注: ${esc(a.remark)}${a.closed_by?(' ('+esc(a.closed_by)+')'):''}</div>`:''}
        <div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap">
          ${(a.biz_type&&a.biz_id)?`<button class="btn btn-o btn-sm" onclick="jumpAlert('${a.biz_type}',${a.biz_id})">🔍 查看单据</button>`:''}
          ${a.status!='closed'?`<button class="btn btn-w btn-sm" onclick="alertAct(${a.id},'processing')">⏳ 标记处理中</button>
          <button class="btn btn-p btn-sm" onclick="alertAct(${a.id},'close')">✅ 闭环</button>`:''}
        </div></div>`}).join('');
  }catch(e){box.innerHTML='<div style="color:#c62828;font-size:11px">加载失败</div>'}
}
async function alertAct(aid,action){
  let remark='';
  if(action=='close'){remark=prompt('闭环处置备注(将记入操作日志):','已跟进处理完毕');if(remark===null)return;if(!remark.trim()){alert('请填写处置备注');return}}
  const r=await api('/alerts/'+aid+'/process',{method:'POST',body:JSON.stringify({action,remark})});
  if(r&&r.success){alert('✅ '+(r.message||'操作成功'));loadAlertCenter();loadAlertSummary()}
  else alert((r&&r.error)||'操作失败');
}
async function alertCfgCard(){
  const c=await api('/alerts/config');
  const F=[['warn_enabled','预警总开关(1开/0关)'],['warn_push_enabled','高风险钉钉推送开关(1开/0关)'],['warn_approve_hours','审批超时阈值(小时)'],['warn_pending_days','审批通过未转采购(天)'],['warn_est_days','暂估挂账算长期(天)'],['warn_arrive_days','交期提前提醒(天)'],['warn_contract_days','合同到期提前(天)'],['warn_pay_days','应付款到期提前(天)'],['warn_idle_days','呆滞库存(天)'],['warn_cooldown_hours','钉钉推送冷却窗口(小时)'],['warn_types_off','关闭的预警类型(逗号分隔)']];
  id('alertCfgBox').innerHTML='<table class="tb" style="font-size:10px">'+F.map(([k,lb])=>`<tr><td style="width:210px">${lb}</td><td><input class="fc" id="wcfg_${k}" value="${esc(c[k]||'')}" style="width:180px;padding:2px 6px"></td></tr>`).join('')+'</table><div style="font-size:9px;color:#999;margin-top:4px">修改后点保存立即生效；黄/灰预警不推钉钉，仅高风险按责任人推送并受冷却窗口限制。</div>';
}
async function saveAlertCfg(){
  const keys=['warn_enabled','warn_push_enabled','warn_approve_hours','warn_pending_days','warn_est_days','warn_arrive_days','warn_contract_days','warn_pay_days','warn_idle_days','warn_cooldown_hours','warn_types_off'];
  const d={};keys.forEach(k=>{const el=id('wcfg_'+k);if(el)d[k]=el.value.trim()});
  const r=await api('/alerts/config',{method:'POST',body:JSON.stringify(d)});
  if(r&&r.success){alert('✅ 预警参数已保存, 即时生效');loadAlertSummary()}
  else alert((r&&r.error)||'保存失败(仅系统管理员可改)');
}
async function bindDing(uid,name){
  const userid=prompt('输入「'+name+'」的钉钉账号(userid/手机号):');
  if(!userid)return;
  const r=await api('/dingtalk/bind',{method:'POST',body:JSON.stringify({user_id:uid,userid})});
  alert(r.success?'✅ 已绑定 '+userid:'绑定失败: '+(r.error||''));
  if(r.success){loadSecUsers();}
}
async function unbindDing(uid,name){
  if(!confirm('确认解除「'+name+'」的钉钉绑定?'))return;
  const r=await api('/dingtalk/unbind',{method:'POST',body:JSON.stringify({user_id:uid})});
  alert(r.success?'✅ 已解绑':'解绑失败: '+(r.error||''));
  if(r.success){loadSecUsers();}
}
async function loadCounts(){
  const r=await api('/counts');
  id('countListCard').style.display='block';
  id('countListBox').innerHTML=rnder(r,['count_no','status','remark','created_at'],['单号','状态','说明','创建时间'],
    x=>`<td><b>${esc(x.count_no)}</b></td><td>${tag(x.status)}</td><td>${esc(x.remark||'')}</td><td>${esc(x.created_at)}</td>`);
}

// ── V11.34 报溢/报损(库存账实相符) ──
async function loadAdjustments(){
  try{
    const r=await api('/adjustments');
    id('adjListBox').innerHTML=rnder(r,['adj_no','adj_type','item_name','adj_qty','unit','status','reason','created_by','created_at','id'],
      ['单号','类型','物资','数量','单位','状态','原因','经办人','时间','操作'],
      x=>`<td><b>${esc(x.adj_no)}</b></td><td>${x.adj_type=='报溢'?'<span class="tag" style="background:#e8f5e9;color:#2e7d32">🟢 报溢</span>':'<span class="tag" style="background:#fff3e0;color:#e65100">🟠 报损</span>'}</td><td>${esc(x.item_name)}${x.spec?`<span style="color:#999">(${esc(x.spec)})</span>`:''}</td><td style="font-weight:600">${x.adj_qty}</td><td>${esc(x.unit||'个')}</td><td>${tag(x.status)}</td><td style="font-size:8px">${esc((x.reason||'').slice(0,20))}</td><td style="font-size:8px">${esc(x.created_by||'')}</td><td style="font-size:8px;color:#999">${esc((x.created_at||'').slice(0,19))}</td>
      <td>${x.status=='待审批'?`<button class="lnk" style="color:var(--s)" onclick="adjApprove(${x.id},'approved')">✅通过</button> <button class="lnk" style="color:var(--d)" onclick="adjApprove(${x.id},'rejected')">❌驳回</button>`:'—'}</td>`);
  }catch(e){id('adjListBox').innerHTML='<div style="color:#e74c3c">加载失败</div>'}
}
function showAdjForm(){
  // 手动报溢/报损: 选择物资+类型+数量+原因
  api('/inventory').then(inv=>{
    const opts=inv.map(x=>`<option value="${x.id}">${esc(x.item_name)}${x.spec?`(${esc(x.spec)})`:''} 当前${x.quantity}${esc(x.unit||'个')}</option>`).join('');
    id('dmTitle').textContent='⚠️ 手动报溢/报损';
    id('dmBody').innerHTML=`
      <div style="font-size:9px;color:#666;margin-bottom:6px">库存比实际<u>多</u>了用「报溢」，比实际<u>少/坏了</u>用「报损」。提交后走审批，审批通过才调库存。</div>
      <div class="fr"><div class="fg" style="flex:2"><label class="fl2">物资 *</label><select class="fc" id="adjInv">${opts}</select></div>
      <div class="fg"><label class="fl2">类型 *</label><select class="fc" id="adjType"><option value="报溢">🟢 报溢(多了)</option><option value="报损">🟠 报损(少了/坏)</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">数量 *</label><input class="fc" id="adjQty" type="number" min="0.01" step="0.01" placeholder="差异数量"></div></div>
      <div class="fg"><label class="fl2">原因 *</label><input class="fc" id="adjReason" placeholder="如: 供应商多发/受潮报废/盘点差异"></div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createAdj()">提交审批</button>';
  }).catch(()=>alert('库存加载失败'));
}
async function createAdj(){
  const inventory_id=parseInt(id('adjInv')?.value||0);
  const adj_type=id('adjType')?.value||'';
  const adj_qty=parseFloat(id('adjQty')?.value)||0;
  const reason=(id('adjReason')?.value||'').trim();
  if(!inventory_id){alert('请选择物资');return}
  if(adj_qty<=0){alert('请填写有效数量');return}
  if(!reason){alert('请填写原因');return}
  const r=await api('/adjustments',{method:'POST',body:JSON.stringify({inventory_id,adj_type,adj_qty,reason})});
  if(r.success){alert(`✅ ${r.adj_no} 已提交审批，审批通过后自动调库存`);closeMod();loadAdjustments()}
  else alert(r.error||'提交失败');
}
async function adjApprove(id,action){
  if(action=='approved'&&!confirm('确认通过？库存将按单据数量调整'))return;
  const r=await api(`/adjustments/${id}/approve`,{method:'POST',body:JSON.stringify({action})});
  if(r.success){alert(action=='approved'?'✅ 已通过，库存已调整':'已驳回');loadAdjustments();loadInventory()}
  else alert(r.error||'操作失败');
}

// Feishu 飞书对接
async function loadFeishu(){await loadFsConfig();loadFsUsers();loadFsStatus();loadFsInstances()}
async function loadFsConfig(){
  try{
    const c=await api('/feishu/config');
    id('fAppId').value=c.feishu_app_id||'';id('fAppSecret').value=c.feishu_app_secret||'';
    id('fVToken').value=c.feishu_verification_token||'';id('fEKey').value=c.feishu_encrypt_key||'';
    id('fReportChat').value=c.feishu_report_chat||'';
    id('fApproveHours').value=c.feishu_approve_hours||'24';id('fOrderDays').value=c.feishu_order_days||'3';
    id('fEnabled').checked=c.feishu_enabled=='1';
    const codes=c.feishu_approval_codes||{};
    id('fsConfigMsg').textContent='审批定义: '+(Object.keys(codes).length?Object.keys(codes).length+' 个已配置':'未配置')+' · 回调地址: '+location.origin+'/api/feishu/callback'+(location.hostname=='127.0.0.1'?' (本机地址, 需内网穿透或部署到公网服务器)':'');
  }catch(e){}
}
async function saveFsConfig(){
  const d={feishu_app_id:id('fAppId').value,feishu_app_secret:id('fAppSecret').value,feishu_verification_token:id('fVToken').value,
    feishu_encrypt_key:id('fEKey').value,feishu_report_chat:id('fReportChat').value,
    feishu_approve_hours:id('fApproveHours').value,feishu_order_days:id('fOrderDays').value,feishu_enabled:id('fEnabled').checked};
  const r=await api('/feishu/config',{method:'POST',body:JSON.stringify(d)});
  id('fsConfigMsg').textContent=r.success?'✅ 已保存':'保存失败';
  loadFsStatus();
}
async function testFs(){
  id('fsConfigMsg').textContent='⏳ 测试中...';
  const r=await api('/feishu/test',{method:'POST',body:JSON.stringify({})});
  id('fsConfigMsg').textContent=r.success?('✅ 连接成功 token='+r.token):('❌ '+r.error);
  loadFsStatus();
}
async function initDefs(){
  if(!confirm('将调用飞书API创建5个审批定义(已存在则沿用)，确认?'))return;
  id('fsConfigMsg').textContent='⏳ 创建中...';
  const r=await api('/feishu/init-definitions',{method:'POST',body:'{}'});
  id('fsConfigMsg').textContent=r.success?('✅ '+JSON.stringify(r.results)):r.error;
  loadFsStatus();loadFsConfig();
}
async function loadFsUsers(){
  const u=await api('/users');
  id('fsUsersBox').innerHTML=u.map(x=>`<div style="display:flex;gap:4px;align-items:center;padding:3px 0;border-bottom:1px solid var(--b)">
    <span style="width:100px">${esc(x.name)} <small style="color:#999">${esc(x.role)}</small></span>
    <input class="fc" id="fsou${x.id}" placeholder="ou_xxxx 飞书open_id" value="${esc(x.feishu_open_id||'')}" style="flex:1">
    <input class="fc" id="fsmob${x.id}" placeholder="手机号自动查询" style="flex:1">
    <button class="btn btn-o btn-sm" onclick="lookupOpenId(${x.id})">查询</button>
    <button class="btn btn-s btn-sm" onclick="bindOpenId(${x.id})">保存</button></div>`).join('');
}
async function lookupOpenId(uid){
  const m=id('fsmob'+uid).value;if(!m){alert('先填手机号');return}
  const r=await api('/feishu/lookup',{method:'POST',body:JSON.stringify({mobile:m})});
  if(r.success){id('fsou'+uid).value=r.open_id;id('fsConfigMsg').textContent='✅ 查到: '+(r.name||'')+' '+r.open_id}
  else id('fsConfigMsg').textContent='❌ '+r.error;
}
async function bindOpenId(uid){
  const r=await api('/feishu/bind',{method:'POST',body:JSON.stringify({user_id:uid,open_id:id('fsou'+uid).value})});
  id('fsConfigMsg').textContent=r.success?'✅ 已绑定':'失败';
}
async function loadFsStatus(){
  try{
    const s=await api('/feishu/status');
    let pu='';
    try{const p=await api('/public-url');pu=p.url||''}catch(e){}
    const defs=s.definitions||{};
    id('fsStatusBox').innerHTML=`<div style="font-size:9px;line-height:1.9">
      启用状态: ${s.enabled?'<b style="color:var(--s)">已启用</b>':'<b style="color:var(--d)">未启用</b>'} &nbsp;|&nbsp; 配置完整: ${s.config_ok?'✅':'❌'} &nbsp;|&nbsp; token已获取: ${s.token_ok?'✅':'—'}<br>
      已绑定飞书用户: <b>${s.bound_users}</b> 人 &nbsp;|&nbsp; 已发起飞书审批: <b>${s.instances}</b> 条 &nbsp;|&nbsp; 待回调同步: <b>${s.pending_sync}</b> 条<br>
      审批定义: ${Object.keys(defs).length?Object.entries(defs).map(([k,v])=>`${k}:${v}`).join(' · '):'未创建(可一键创建, 或手动在飞书审批后台创建后填入代码)'}<br>
      当前公网地址: ${pu?`<a href="${pu}" target="_blank" style="color:var(--p)">${pu}</a>`:'未获取(查看 data\\public_url.txt)'}
    </div>`;
  }catch(e){}
}
async function loadFsInstances(){
  try{
    const l=await api('/feishu/instances');
    id('fsInstances').innerHTML=l.length?('最近记录: '+l.slice(0,8).map(x=>`${x.biz_type}#${x.biz_id} ${x.status}${x.error?'(报错)':''}`).join(' · ')):'暂无审批发起记录';
  }catch(e){}
}
async function remindNow(){const r=await api('/feishu/remind-now',{method:'POST',body:'{}'});alert(r.success?'✅ 预警扫描已执行(按规则推送)':'失败')}
async function syncInsts(){const r=await api('/feishu/sync-instances',{method:'POST',body:'{}'});alert(r.success?`✅ 补发完成: ${r.pushed}/${r.total} 条`:'失败')}

// DingTalk 钉钉对接
// V11.202: 模板码输入框覆盖全部审批类型(含退库return_request — 修复退库审批推不到钉钉的配置入口)
const DT_BIZ_DEFS={'purchase_request':'采购申请','inquiry_approval':'比价单','purchase_order':'采购订单','contract':'合同','receiving':'入库','requisition':'出库','return_request':'退库','credit':'挂账','payment':'付款','repair_plan':'维修审批','collect_accept':'集体验收','repair_change':'维修变更确认','repair_direct':'直接委托确认'};  // V11.216: 补维修审批/集体验收模板码入口
async function loadDingTalk(){await loadDtConfig();loadDtUsers();loadDtStatus();loadDtInstances()}
async function loadDtConfig(){
  try{
    const c=await api('/dingtalk/config');
    id('dAppKey').value=c.dingtalk_app_key||'';id('dAppSecret').value=c.dingtalk_app_secret||'';
    id('dAgentId').value=c.dingtalk_agent_id||'';id('dCorpId').value=c.dingtalk_corp_id||'';
    id('dApproveHours').value=c.dingtalk_approve_hours||'8';id('dOrderDays').value=c.dingtalk_order_days||'3';
    id('dEnabled').checked=c.dingtalk_enabled=='1';
    const codes=c.dingtalk_approval_codes||{};
    id('dtCodes').innerHTML=Object.entries(DT_BIZ_DEFS).map(([k,v])=>`<div style="display:flex;gap:4px;align-items:center"><span style="width:70px;font-size:9px">${v}</span><input class="fc" id="dcode${k}" placeholder="proc-xxxx" value="${esc(codes[k]||'')}" style="flex:1"></div>`).join('');
    id('dtConfigMsg').textContent='回调地址: '+location.origin+'/api/dingtalk/callback'+(location.hostname=='127.0.0.1'?' (本机地址, 需内网穿透或公网服务器)':'')+' · 公网地址: '+(c.public_url||'未获取');
  }catch(e){}
}
async function saveDtConfig(){
  const codes={};
  Object.keys(DT_BIZ_DEFS).forEach(k=>{const v=id('dcode'+k).value.trim();if(v)codes[k]=v});
  const d={dingtalk_app_key:id('dAppKey').value,dingtalk_app_secret:id('dAppSecret').value,dingtalk_agent_id:id('dAgentId').value,
    dingtalk_corp_id:id('dCorpId').value,dingtalk_approve_hours:id('dApproveHours').value,dingtalk_order_days:id('dOrderDays').value,
    dingtalk_enabled:id('dEnabled').checked,dingtalk_approval_codes:codes};
  const r=await api('/dingtalk/config',{method:'POST',body:JSON.stringify(d)});
  id('dtConfigMsg').textContent=r.success?'✅ 已保存':'保存失败';
  loadDtStatus();
}
async function testDt(){
  id('dtConfigMsg').textContent='⏳ 测试中...';
  const r=await api('/dingtalk/test',{method:'POST',body:JSON.stringify({})});
  id('dtConfigMsg').textContent=r.success?('✅ 连接成功 token='+r.token):('❌ '+r.error);
  loadDtStatus();
}
async function registerDtCb(){
  id('dtConfigMsg').textContent='⏳ 注册中...';
  const r=await api('/dingtalk/register-callback',{method:'POST',body:'{}'});
  id('dtConfigMsg').textContent=r.success?('✅ 注册成功 callbackId='+r.callbackId+' 地址='+r.url):('❌ '+r.error+(r.url?' 地址='+r.url:''));
}
async function loadDtUsers(){
  const u=await api('/users');
  id('dtUsersBox').innerHTML=u.map(x=>`<div style="display:flex;gap:4px;align-items:center;padding:3px 0;border-bottom:1px solid var(--b)">
    <span style="width:100px">${esc(x.name)} <small style="color:#999">${esc(x.role)}</small></span>
    <input class="fc" id="dtu${x.id}" placeholder="钉钉 userid" value="${esc(x.dingtalk_userid||'')}" style="flex:1">
    <input class="fc" id="dtmob${x.id}" placeholder="手机号自动查询" style="flex:1">
    <button class="btn btn-o btn-sm" onclick="dtLookup(${x.id})">查询</button>
    <button class="btn btn-s btn-sm" onclick="dtBind(${x.id})">保存</button></div>`).join('');
}
async function dtLookup(uid){
  const m=id('dtmob'+uid).value;if(!m){alert('先填手机号');return}
  const r=await api('/dingtalk/lookup',{method:'POST',body:JSON.stringify({mobile:m})});
  if(r.success){id('dtu'+uid).value=r.userid;id('dtConfigMsg').textContent='✅ 查到: '+(r.name||'')+' '+r.userid}
  else id('dtConfigMsg').textContent='❌ '+r.error;
}
async function dtBind(uid){
  const r=await api('/dingtalk/bind',{method:'POST',body:JSON.stringify({user_id:uid,userid:id('dtu'+uid).value})});
  id('dtConfigMsg').textContent=r.success?'✅ 已绑定':'失败';
}
async function loadDtStatus(){
  try{
    const s=await api('/dingtalk/status');
    const codes=s.codes||{};
    id('dtStatusBox').innerHTML=`<div style="font-size:9px;line-height:1.9">
      启用状态: ${s.enabled?'<b style="color:var(--s)">已启用</b>':'<b style="color:var(--d)">未启用</b>'} &nbsp;|&nbsp; 配置完整: ${s.config_ok?'✅':'❌'} &nbsp;|&nbsp; token已获取: ${s.token_ok?'✅':'—'} &nbsp;|&nbsp; AgentId: ${s.agent_ok?'✅':'❌ 未填'}<br>
      已绑定钉钉用户: <b>${s.bound_users}</b> 人 &nbsp;|&nbsp; 已发起钉钉审批: <b>${s.instances}</b> 条 &nbsp;|&nbsp; 待回调同步: <b>${s.pending_sync}</b> 条<br>
      审批模板: ${Object.keys(codes).length?Object.entries(codes).map(([k,v])=>`${k}:${v}`).join(' · '):'未配置(钉钉OA审批后台创建后填入process_code)'}<br>
      当前公网地址: ${s.public_url?`<a href="${s.public_url}" target="_blank" style="color:var(--p)">${s.public_url}</a>`:'未获取(查看 data\\public_url.txt)'}
    </div>`;
  }catch(e){}
}
async function loadDtInstances(){
  try{
    const l=await api('/dingtalk/instances');
    id('dtInstances').innerHTML=l.length?('最近记录: '+l.slice(0,8).map(x=>`${x.biz_type}#${x.biz_id} ${x.status}${x.error?'(报错)':''}`).join(' · ')):'暂无审批发起记录';
  }catch(e){}
}
async function dtRemindNow(){const r=await api('/dingtalk/remind-now',{method:'POST',body:'{}'});alert(r.success?'✅ 预警扫描已执行(按规则推送)':'失败')}
async function dtSyncInsts(){const r=await api('/dingtalk/sync-instances',{method:'POST',body:'{}'});alert(r.success?`✅ 补发完成: ${r.pushed}/${r.total} 条`:'失败')}

// V11.45b: 申请单号随部门变化(前缀按部门, 序号当天总序)
async function reqNoByDept(){
  try{
    const dept=id('fReqDept')?.value||'';
    const n=await api('/prequests/next_no'+(dept?'?dept='+encodeURIComponent(dept):''));
    if(id('fReqNo'))id('fReqNo').value=n.req_no;
  }catch(e){}
}

// ── V11.293b: 各业务模块页「🔄 刷新」按钮 — 样式同三方询价原按钮(btn-w btn-sm), 统一挂在页面标题左侧;
//    点击=重新拉取当前列表, 沿用页面筛选条件(各 loader 自身从筛选控件读值, 故筛选不丢) ──
const PAGE_REFRESH={
  pprequests:()=>loadPRequests(), pinquiries:()=>loadInquiries(), porders:()=>loadOrders(),
  papprovals:()=>loadApprovals(), pcontracts:()=>loadContracts(), preceivings:()=>loadReceivings(),
  ppayments:()=>loadPayments(),
  prequisitions:()=>reqTab(((document.querySelector('#reqTabs button.act')||{}).dataset||{}).z||'inv'),
  preturns:()=>loadReturns(), pcounts:()=>{loadCounts();loadAdjustments()}, pexpenses:()=>loadExpenses(),
  pinventory:()=>loadInventory(id('invCatFilter')?id('invCatFilter').value:''),
  psuppliers:()=>loadSuppliers(), psettlements:()=>loadSettlements(), pinvoices:()=>loadInvoicePage(),
  pledger:()=>loadLedger(), psmall:()=>loadSmallLedger(), palerts:()=>loadAlertCenter(),
  pwarehouses:()=>loadWhTree(), pemergency:()=>loadEmergency(),
  pemgalloc:()=>loadEmgAlloc()
};
function pageRefresh(pid){
  const f=PAGE_REFRESH[pid];
  if(!f){alert('本页无列表可刷新');return}
  try{const r=f();if(r&&typeof r.catch==='function')r.catch(()=>{})}
  catch(e){alert('刷新失败: '+((e&&e.message)||e))}
}
function injectRefreshBtns(){
  document.querySelectorAll('.page').forEach(pg=>{
    if(!PAGE_REFRESH[pg.id]||pg.querySelector('.pgRefresh'))return;
    const h=pg.querySelector('h2');if(!h)return;
    const b=document.createElement('button');
    b.type='button';b.className='btn btn-w btn-sm pgRefresh';b.textContent='🔄 刷新';
    b.onclick=function(){pageRefresh(pg.id)};
    h.insertBefore(b,h.firstChild);  // 标题左侧(不是最右侧)
  });
}
document.addEventListener('DOMContentLoaded',injectRefreshBtns);
try{injectRefreshBtns()}catch(e){}

// ── V11.293: 申请部门下拉(可滚动) — 原生 select 的弹层无法限高/加滚动条, 部门变多后翻不动;
//    改为"只读输入框 + 可滚动面板": 最多约 8 行, 超出可滚轮/上下滑动浏览。值仍存在同 id 输入框里, 不影响原有取值/提交 ──
function dselHtml(selId, opts, cur, ph, after){
  const v0=cur||'', ph0=ph||'请选择';
  const list=(opts||[]).map(o=>typeof o==='string'?o:(o.name||'')).filter(x=>x).map(v=>`<div class="o${v===v0?' on':''}" onclick="dselPick('${selId}',this,'${after||''}')">${esc(v)}</div>`).join('');
  return `<div class="dsel" id="${selId}_w"><input class="fc dselIn" id="${selId}" readonly value="${esc(v0)}" placeholder="${esc(ph0)}" onclick="dselToggle('${selId}')"><div class="dselP" id="${selId}_p"><div class="o mut" onclick="dselPick('${selId}',this,'${after||''}')">${esc(ph0)}</div>${list}</div></div>`;
}
function dselToggle(selId){
  const p=id(selId+'_p');if(!p)return;
  const wasOpen=p.classList.contains('show');dselCloseAll();
  if(wasOpen)return;
  p.classList.add('show');
  try{  // 面板向下超出弹窗可视区则向上展开(弹窗 .mc 是 max-height:85vh + overflow, 否则会被裁掉)
    const w=id(selId+'_w'),box=w&&w.closest('.mc');
    if(box){const wr=w.getBoundingClientRect(),br=box.getBoundingClientRect();if(wr.bottom+p.offsetHeight>br.bottom-4)p.classList.add('up')}
  }catch(e){}
}
function dselPick(selId,el,after){
  const inp=id(selId), isMut=el.classList.contains('mut');
  if(inp)inp.value=isMut?'':(el.textContent||'').trim();
  const p=id(selId+'_p');
  if(p)p.querySelectorAll('.o').forEach(x=>x.classList.toggle('on',x===el));
  dselCloseAll();
  if(after&&typeof window[after]==='function')window[after]();
}
function dselSet(selId,v){  // 程序化设值(草稿回填/编辑回显)时同步高亮
  const inp=id(selId);if(inp)inp.value=v||'';
  const p=id(selId+'_p');
  if(p)p.querySelectorAll('.o').forEach(x=>x.classList.toggle('on',!x.classList.contains('mut')&&(x.textContent||'').trim()===(v||'')));
}
function dselCloseAll(){document.querySelectorAll('.dselP.show').forEach(x=>x.classList.remove('show','up'))}
document.addEventListener('click',e=>{if(!(e.target.closest&&e.target.closest('.dsel')))dselCloseAll()},true);

// Forms
async function showForm(type){
  window.__prDraftOn=false; // V11.237: 仅"新建采购申请"分支内开启本地草稿
  const sups=await api('/suppliers');const cats=await api('/categories');const depts=await api('/departments');
  const supOpts=sups.map(s=>`<option>${esc(s.name)}</option>`).join('');const d=new Date();d.setDate(d.getDate()+14);
  if(type=='prequest'){
    id('dmTitle').textContent='📝 采购申请';
    id('dmBody').innerHTML=`
      <div class="fr"><div class="fg"><label class="fl2">申请单号</label><input class="fc" id="fReqNo" readonly style="background:#f5f5f5"></div>
      <div class="fg"><label class="fl2">申请日期</label><input class="fc" id="fReqApplyDate" readonly style="background:#f5f5f5"></div></div>
      <div class="fr"><div class="fg"><label class="fl2">业务类型 *</label><select class="fc" id="fReqType" onchange="reqTypeChanged(true)"><option value="物资采购">📦 物资采购（买物资/设备）</option><option value="设备维修">🔧 设备维修（修设备/小额维修）</option><option value="应急紧急采购">⚡ 应急紧急采购（工地抢险急用·先入库后补资料）</option></select></div>
      <div class="fg"><label class="fl2" id="fReqTypeTip" style="color:#b76e00;font-size:9px;align-self:center">📦 买物资: 填物资名称/规格/数量</label></div></div>
      <div id="repairFields" style="display:none;border:1px solid #f0d9b5;background:#fffaf2;border-radius:6px;padding:6px;margin-bottom:6px">
        <div style="font-size:9px;color:#8a6d3b;margin-bottom:4px">🔧 维修信息（维修业务并入采购申请办理；压高压胶管/打黄油/补胎补气等小额透明维修也在此发起）</div>
        <div class="fr"><div class="fg"><label class="fl2">故障设备名称 *</label><input class="fc" id="fReqDev" maxlength="100" placeholder="如: 3号装载机变速箱"></div>
        <div class="fg"><label class="fl2">使用地点</label><input class="fc" id="fReqLoc" maxlength="100" placeholder="如: 生产车间 / 1号线"></div>
        <div class="fg"><label class="fl2">故障描述 / 维修内容 *</label><input class="fc" id="fReqFault" maxlength="300" placeholder="如: 异响漏油, 需厂家拆解定损"></div></div>
        <div style="font-size:8px;color:#999;margin-top:3px">设备送厂家拆解定损后，维修项目清单可补录到下方明细表（物品=维修项目/备件）或整单附图上传定损单。</div>
      </div>
      <div class="fr"><div class="fg"><label class="fl2">申请部门</label>${dselHtml('fReqDept',depts,'','请选择（选填）','reqNoByDept')}</div>
      <div class="fg"><label class="fl2">预算科目</label><select class="fc" id="fReqBud"><option value="">无</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">用途说明 *</label><input class="fc" id="fReqPurp"></div>
      <div class="fg"><label class="fl2" id="fReqDateLbl">目标到货日 *</label><input class="fc" id="fReqDate" type="date"></div></div>
      <div class="fg"><label class="fl2">备注</label><input class="fc" id="fReqRem"></div>
      <div class="fr"><div class="fg" style="display:flex;align-items:center;gap:6px;padding-top:6px"><input type="checkbox" id="fReqUrgent" style="width:14px;height:14px"> <label style="color:#e74c3c;font-weight:600">加急审批</label></div>
      <div class="fg"><label class="fl2">附件上传</label><input class="fc" id="fReqFiles" type="file" multiple onchange="uploadReqAtt(this)"></div></div>
      <div id="reqAttList" style="font-size:9px;color:#666;margin-top:2px"></div>
      <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px">
        <label class="fl2" id="reqDetailTitle">采购物资明细</label>
        <div style="font-size:9px;color:#8a6d3b;background:#fff8e6;border-radius:4px;padding:3px 6px;margin:2px 0" id="reqDetailTip">✏️ <b>品牌由采购员指定</b>（如 联想/格力，或填"不限"）——发起询价后商家按指定品牌报价；<b>指定质保期(如24个月)同为必填</b>，外网报价不得低于；填品名自动带出库存；用途见上方"用途说明"。表格较宽可左右滑动。</div>
        <div style="overflow-x:auto"><table class="tb" style="font-size:10px;min-width:930px;margin-top:3px"><thead id="reqThHead"></thead><tbody id="reqItemList"></tbody></table></div>
          <div id="reqAddBtns" style="margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button class="btn btn-o btn-sm" onclick="addReqItem()">+ 添加一行</button><button class="btn btn-o btn-sm reqmatonly" onclick="reqPasteFromExcel()">📋 从Excel粘贴</button><span class="reqmatonly" style="color:#999;font-size:9px">粘贴识别 品牌/名称/规格/数量 等列</span></div>
      </div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button>
      <button class="btn btn-w" onclick="createPRequest(true)">💾 存草稿</button>
      <button class="btn btn-p" onclick="createPRequest()">提交申请</button>`;
    // V11.265fix: 新建打开重置行计数器与表体(防上次表单残留计数→行号从4/5开始)
    reqItemCount=0;id('reqItemList').innerHTML='';
    addReqItem();addReqItem();
    // 申请单号(前缀随部门, 序号当天总序) + 当日日期 自动带出
    reqNoByDept();
    const _td=new Date();id('fReqApplyDate').value=_td.getFullYear()+'年'+( _td.getMonth()+1)+'月'+_td.getDate()+'日';
    // V11.237: 新建采购申请 开启本地草稿 — 输入自动保存, 误关/误滑后再打开自动恢复
    window.__prDraftOn=true;
    prTryRestore();
    reqTypeChanged();
    // Load budgets
    api('/budgets').then(bs=>{
      id('fReqBud').innerHTML='<option value="">无</option>'+bs.map(b=>`<option value="${b.code}">${esc(b.name)} (¥${(b.annual_budget||0).toFixed(0)})</option>`).join('');
      // V11.237: 预算科目异步加载后回填草稿值
      try{const _rd=JSON.parse(localStorage.getItem('prDraft')||'null');if(_rd&&_rd.d&&_rd.d.budget_code)id('fReqBud').value=_rd.d.budget_code}catch(e){}
    });
  } else if(type=='order'){
    window._ordReqId=null;
    id('dmTitle').textContent='📋 新建采购订单';
    id('dmBody').innerHTML=`
      <div class="fr"><div class="fg"><label class="fl2">供应商 *</label><select class="fc" id="fSup">${supOpts}</select></div>
      <div class="fg"><label class="fl2">交易模式 *</label><select class="fc" id="fTradeMode" onchange="tradeModeTip()"><option>货到付款</option><option>先款后货</option><option>月结</option><option>预付定金</option><option>自定义...</option></select>
      <input class="fc" id="fTradeModeCustom" placeholder="输入自定义交易模式" style="display:none;margin-top:3px"></div></div>
      <div class="fg"><label class="fl2" id="fTradeModeTip" style="color:#b76e00;font-size:8px">货到付款: 下单后自动进入入库板块</label></div>
      <div class="fr"><div class="fg"><label class="fl2">需求部门</label><select class="fc" id="fDept"><option>生产部</option><option>维修车间</option><option>后勤部</option><option>综合办</option></select></div>
      <div class="fg"><label class="fl2">品类</label><select class="fc" id="fCat"><option>备品备件</option><option>设备</option><option>建材</option><option>维修耗材</option><option>办公用品</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">目标日</label><input class="fc" id="fDate" type="date" value="${d.toISOString().split('T')[0]}"></div>
      <div class="fg" style="display:flex;align-items:center;gap:6px;padding-top:6px"><input type="checkbox" id="fOrdUrgent" style="width:14px;height:14px"> <label style="color:#e74c3c;font-weight:600">加急审批</label></div></div>
      <div class="fg"><label class="fl2">备注</label><input class="fc" id="fRem"></div>
      <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:4px">
        <label class="fl2">商品明细（同批商品为一个订单）</label>
        <button class="btn btn-o btn-sm" style="margin:2px 0 4px" onclick="importReqToOrder()">📥 从申请单导入</button>
        <div style="display:flex;gap:4px;margin:4px 0 2px;font-size:9px;font-weight:600;color:#666">
          <span style="flex:2.2">物资名称</span><span style="flex:1.4">规格</span><span style="flex:1">单价</span><span style="flex:0.8">数量</span><span style="flex:0.6">税率%</span><span style="flex:1.2">金额(可改)</span><span style="flex:0.4"></span>
        </div>
        <div id="ordItemList" style="margin-top:2px"></div>
        <div style="display:flex;gap:4px;margin-top:4px;font-size:10px;font-weight:600;border-top:1px dashed var(--b);padding-top:4px;color:#1a6bff">
          <span style="flex:4.6">累计</span><span style="flex:0.8" id="ordTotalQty">0</span><span style="flex:0.6"></span><span style="flex:1.2" id="ordTotalAmt">¥0.00</span><span style="flex:0.4"></span>
        </div>
        <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="addOrdItem()">+ 添加商品</button>
      </div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createOrder()">提交</button>`;
    // 导入明细填充钩子(从申请单导入后, 表单重新打开时填充)
    if(window._importItems&&window._importItems.length){
      const its=window._importItems;window._importItems=null;
      its.forEach(it=>{
        const ii=window._ordIdx.length;window._ordIdx.push(ii);
        const box=id('ordItemList');
        const row=document.createElement('div');
        row.id='ordRow'+ii;
        row.style.cssText='display:flex;gap:4px;margin-bottom:4px;align-items:center';
        row.innerHTML=`
          <input class="fc" style="flex:2.2;min-width:0" placeholder="物资名称 *" id="oiN${ii}" value="${esc(it.item_name)}" oninput="ordRowCalc(${ii})">
          <input class="fc" style="flex:1.4;min-width:0" placeholder="规格" id="oiS${ii}" value="${esc(it.spec||'')}">
          <input class="fc" style="flex:1;min-width:0" type="number" placeholder="单价" id="oiP${ii}" value="${it.estimated_price||''}" oninput="ordRowCalc(${ii})">
          <input class="fc" style="flex:0.8;min-width:0" type="number" placeholder="数量" id="oiQ${ii}" value="${it.quantity}" oninput="ordRowCalc(${ii})">
          <input class="fc" style="flex:0.6;min-width:0" type="number" placeholder="税率%" id="oiT${ii}" value="13" oninput="ordRowCalc(${ii})">
          <input class="fc" type="number" style="flex:1.2;min-width:0;text-align:right;font-size:10px;padding:4px;background:#f8f9fb" id="oiA${ii}" value="0" oninput="ordRowCalc(${ii},true)" title="金额(含税,可改,自动反推单价)">
          <button class="btn btn-o btn-sm" style="flex:0.4;min-width:0;padding:2px 4px" onclick="delOrdItem(${ii})">✕</button>`;
        box.appendChild(row);
        ordRowCalc(ii);
      });
      id('dmTitle').textContent='📋 新建采购订单（已导入申请单明细）';
      window._ordReqId=window._importReqId||null;window._importReqId=null;
    }
  } else if(type=='contract'){
    id('dmTitle').textContent='📄 新建合同';
    id('dmBody').innerHTML=`
      <div class="fr"><div class="fg"><label class="fl2">合同名称 *</label><input class="fc" id="fConName"></div>
      <div class="fg"><label class="fl2">供应商 *</label><select class="fc" id="fConSup">${supOpts}</select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">金额</label><input class="fc" id="fConAmt" type="number"></div>
      <div class="fg"><label class="fl2">签订日</label><input class="fc" id="fConDate" type="date" value="${d.toISOString().split('T')[0]}"></div></div>
      <div class="fr"><div class="fg"><label class="fl2">合同到期日</label><input class="fc" id="fConEnd" type="date"></div>
      <div class="fg" style="display:flex;align-items:center;gap:6px;padding-top:6px"><input type="checkbox" id="fConUrgent" style="width:14px;height:14px"> <label style="color:#e74c3c;font-weight:600">加急审批</label></div></div>
      <div class="fg"><label class="fl2">内容</label><textarea class="fc" id="fConContent" rows="2"></textarea></div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createContract()">创建</button>`;
  } else if(type=='delivery'){
    id('dmTitle').textContent='🚚 送货单';
    api('/contracts').then(cs=>{id('fDelContract').innerHTML=cs.filter(x=>x.status=='执行中').map(x=>`<option value="${x.id}">${esc(x.contract_no)} · ${esc(x.supplier)}</option>`).join('')||'<option value="">暂无执行中合同</option>'});
    id('dmBody').innerHTML=`
      <div class="fr"><div class="fg"><label class="fl2">关联合同 *</label><select class="fc" id="fDelContract"></select></div>
      <div class="fg"><label class="fl2">供应商</label><select class="fc" id="fDelSup">${supOpts}</select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">物资</label><input class="fc" id="fDelItem"></div>
      <div class="fr"><div class="fg"><label class="fl2">数量</label><input class="fc" id="fDelQty" type="number" value="1"></div>
      <div class="fg"><label class="fl2">单位</label><select class="fc" id="fDelUnit"><option>个</option><option>箱</option><option>桶</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">司机</label><input class="fc" id="fDelDrv"></div>
      <div class="fg"><label class="fl2">车牌</label><input class="fc" id="fDelVeh"></div></div>
      <div class="fg"><label class="fl2">送货时间(精确到时分)</label><input class="fc" id="fDelDate" type="datetime-local" step="1" value="${(()=>{const n=new Date();const p=x=>String(x).padStart(2,'0');return n.getFullYear()+'-'+p(n.getMonth()+1)+'-'+p(n.getDate())+'T'+p(n.getHours())+':'+p(n.getMinutes())})()}"></div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createDelivery()">提交</button>`;
  } else if(type=='credit'){
    id('dmTitle').textContent='📑 挂账';
    id('dmBody').innerHTML=`
      <div class="fr"><div class="fg"><label class="fl2">供应商</label><select class="fc" id="fCreSup">${supOpts}</select></div>
      <div class="fg"><label class="fl2">类别</label><select class="fc" id="fCreCat"><option>备品备件</option><option>建材</option><option>维修</option><option>吊装运输</option><option>报销</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">金额</label><input class="fc" id="fCreAmt" type="number"></div>
      <div class="fg"><label class="fl2">发票号</label><input class="fc" id="fCreInv"></div></div>
      <div class="fg"><label class="fl2">物资内容</label><input class="fc" id="fCreItem"></div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createCredit()">提交</button>`;
  } else if(type=='payment'){
    id('dmTitle').textContent='💰 付款申请';
    api('/contracts').then(cs=>{const el=id('fPayContract');if(el)el.innerHTML='<option value="">请选择执行中合同</option>'+cs.filter(x=>x.status=='执行中').map(x=>`<option value="${x.id}">${esc(x.contract_no)} · ${esc(x.supplier)}</option>`).join('')});
    api('/orders').then(os=>{const el=id('fPayOrder');if(el)el.innerHTML='<option value="">请选择已入库订单</option>'+os.filter(x=>['已入库','已核销','已完成','全部已验收'].includes(x.status)).map(x=>`<option value="${x.id}">${esc(x.order_no)} · ${esc(x.item_name)} · ¥${(x.total_amount||0).toFixed(0)}</option>`).join('')});
    id('dmBody').innerHTML=`
      <div style="font-size:9px;color:#e74c3c;margin-bottom:4px">* 为必填项</div>
      <div class="fr"><div class="fg"><label class="fl2">付款事由 *</label><input class="fc" id="fPayReason" placeholder="如: 结算5月办公用品采购款"></div>
      <div class="fg"><label class="fl2">付款金额 *</label><input class="fc" id="fPayAmt" type="number" min="0"></div></div>
      <div class="fr"><div class="fg"><label class="fl2">期望付款日期(精确到时分) *</label><input class="fc" id="fPayDate" type="datetime-local" step="1"></div>
      <div class="fg"><label class="fl2">发票类型 *</label><select class="fc" id="fPayInvType"><option value="专票">专票</option><option value="普票">普票</option><option value="无票">无票</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">合同签订 *</label><select class="fc" id="fPayHasContract" onchange="payContractToggle()"><option value="是">是</option><option value="否">否</option></select></div>
      <div class="fg"><label class="fl2">合同附件</label><input class="fc" id="fPayConFile" type="file" onchange="uploadPayAtt(this,'con')"></div></div>
      <div id="payConAtt" style="font-size:9px;color:#666"></div>
      <div class="fr"><div class="fg"><label class="fl2">收款人全称 *</label><input class="fc" id="fPayPayee" placeholder="供应商/收款单位全称"></div>
      <div class="fg"><label class="fl2">收款账户 *</label><input class="fc" id="fPayAcc"></div></div>
      <div class="fr"><div class="fg"><label class="fl2">交易模式</label><select class="fc" id="fPayMode" onchange="payModeTip()"><option>货到付款</option><option>先款后货</option></select></div>
      <div class="fg"><label class="fl2" id="fPayModeTip" style="color:#b76e00;font-size:8px">货到付款: 需订单已完成验收入库</label></div></div>
      <div class="fr"><div class="fg"><label class="fl2">关联订单(货到付款)</label><select class="fc" id="fPayOrder"><option value="">请选择已入库订单</option></select></div>
      <div class="fg"><label class="fl2">关联合同(先款后货)</label><select class="fc" id="fPayContract"><option value="">请选择执行中合同</option></select></div></div>
      <div class="fr"><div class="fg"><label class="fl2">供应商</label><select class="fc" id="fPaySup">${supOpts}</select></div>
      <div class="fg" style="display:flex;align-items:center;gap:6px;padding-top:6px"><input type="checkbox" id="fPayUrgent" style="width:14px;height:14px"> <label style="color:#e74c3c;font-weight:600">加急付款</label></div></div>
      <div class="fg"><label class="fl2">票据/凭证拍照上传(可多张)</label><input class="fc" id="fPayVouchers" type="file" multiple onchange="uploadPayAtt(this,'vouch')"></div>
      <div id="payVouchList" style="font-size:9px;color:#666"></div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="createPayment()">提交</button>`;
  }
}
let reqItemCount=0;
const REQ_CATS=['固定资产','行政办公','酒店日耗','工程采购','基础材料','备品备件','维修耗材'];
// V11.248: 一行式明细(用途整单已填故去掉行级; 取消▾展开, 全部字段直接一行; 列=物品/规格/单位/库存/数量/品牌/类别/备注/到货附图)
function addReqItem(it){
  const c=++reqItemCount;
  const _it=it||{};
  const _cat=(_it.category||'').toString();
  const cats=REQ_CATS.includes(_cat)?REQ_CATS:REQ_CATS.concat([_cat]); // 历史旧值不在预设列表也保留回显
  const _q=_it.quantity!=null?_it.quantity:1;
  // V11.265: 维修模式行(无库存/品牌/质保/类别; 预估金额列可见) vs 物资模式行(原10列)
  if(REQ_MODE=='rep'){
    id('reqItemList').insertAdjacentHTML('beforeend',
      `<tr id="ritem${c}">
        <td class="rn" style="text-align:center;color:#999">${c}</td>
        <td><input maxlength="100" placeholder="维修项目/备件名称 *" id="rin${c}" value="${esc(_it.item_name||'')}" style="width:100%;min-width:120px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px"></td>
        <td><input maxlength="100" placeholder="规格/说明(如: 原厂件/含工时)" id="ris${c}" value="${esc(_it.spec||'')}" style="width:100%;min-width:70px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px"></td>
        <td><input placeholder="项" id="riu${c}" value="${esc(_it.unit||'项')}" style="width:44px;padding:2px;border:1px solid var(--b);border-radius:3px;font-size:10px"></td>
        <td><input type="number" min="1" step="any" id="riq${c}" value="${_q}" style="width:54px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px" title="数量(必填, 大于0)"></td>
        <td><input type="number" min="0" step="0.01" id="rip${c}" value="${_it.estimated_price!=null&&_it.estimated_price?_it.estimated_price:''}" placeholder="0.00" style="width:84px;padding:2px 4px;border:1px solid #c9a86a;border-radius:3px;font-size:10px;background:#fffdf5" title="该维修项目/备件预估金额(元)"></td>
        <td style="white-space:nowrap"><input maxlength="200" placeholder="备注(如备件质保说明)" id="rir${c}" value="${esc(_it.remark||'')}" style="width:100%;min-width:90px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px"><span onclick="delReqItem(this)" style="cursor:pointer;color:var(--d);font-size:12px;margin-left:4px" title="删除本行">✕</span></td>
      </tr>`);
    return;
  }
  id('reqItemList').insertAdjacentHTML('beforeend',
    `<tr id="ritem${c}">
      <td class="rn" style="text-align:center;color:#999">${c}</td>
      <td><input maxlength="100" placeholder="物资名称 *" id="rin${c}" value="${esc(_it.item_name||'')}" style="width:100%;min-width:96px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px" onchange="checkStock(this,${c})"></td>
      <td><input maxlength="100" placeholder="规格型号" id="ris${c}" value="${esc(_it.spec||'')}" style="width:100%;min-width:60px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px"></td>
      <td><input placeholder="单位" id="riu${c}" value="${esc(_it.unit||'个')}" style="width:32px;padding:2px;border:1px solid var(--b);border-radius:3px;font-size:10px"></td>
      <td style="text-align:center"><span id="rstk${c}" style="font-size:9px;color:#999;white-space:nowrap">—</span></td>
      <td><input type="number" min="1" step="any" id="riq${c}" value="${_q}" style="width:52px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px" title="请购数量(必填, 须大于0)"></td>
      <td><input maxlength="50" placeholder="指定品牌，如 联想 / 不限（必填）" id="rib${c}" value="${esc(_it.brand_param||'')}" style="width:100%;min-width:104px;padding:2px 4px;border:1px solid #c9a86a;border-radius:3px;font-size:10px;background:#fffdf5" title="品牌由采购员指定并锁死标准，发起询价后商家按此品牌报价（必填）"><br><select id="riw${c}" style="width:100%;min-width:104px;margin-top:2px;padding:2px 4px;border:1px solid #c9a86a;border-radius:3px;font-size:10px;background:#fffdf5" title="质保期(必填)：只能从列表选择，外网报价不得低于"><option value="">质保期(必填)</option>${['1个月','3个月','5个月','12个月','2年','3年'].map(o=>`<option ${String(_it.warranty_param||'')===o?'selected':''}>${o}</option>`).join('')}</select></td>
      <td><select id="ric${c}" style="width:82px;padding:2px;border:1px solid var(--b);border-radius:3px;font-size:10px"><option value="">采购类别</option>${cats.map(x=>`<option ${x==_cat?'selected':''}>${esc(x)}</option>`).join('')}</select></td>
      <td><input maxlength="200" placeholder="备注(选填)" id="rir${c}" value="${esc(_it.remark||'')}" style="width:100%;min-width:66px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:10px"></td>
      <td style="white-space:nowrap">
        <input type="hidden" id="rip${c}" value="${_it.estimated_price!=null?_it.estimated_price:0}">
        <input type="date" id="ria${c}" value="${esc(_it.arrival_date||'')}" title="需到货日期(选填)" style="width:94px;padding:1px 2px;border:1px solid var(--b);border-radius:3px;font-size:9px">
        <label style="font-size:11px;color:#666;cursor:pointer" title="该行附图(打印时显示在备注栏)">📎<input type="file" id="ria_${c}" style="display:none" onchange="uploadRowAtt(this,${c})"></label>
        <span id="riatt${c}" style="font-size:8px;color:#2e7d32">${_it.attach?('✅'):''}</span>
        <span onclick="delReqItem(this)" style="cursor:pointer;color:var(--d);font-size:12px;margin-left:4px" title="删除本行">✕</span>
      </td>
    </tr>`);
  if(_it.attach){const _sp=id('riatt'+c);_sp.textContent='✅ '+String(_it.attach).split('/').pop();_sp.dataset.attach=_it.attach;_sp.title=_it.attach}
}
function delReqItem(btn){const tr=btn.closest('tr');if(tr)tr.remove();renumberReqRows()}
function renumberReqRows(){const tb=id('reqItemList');if(!tb)return;tb.querySelectorAll('tr[id^="ritem"]').forEach((tr,i)=>{const t=tr.querySelector('td.rn');if(t)t.textContent=i+1})}
// V11.38/49b/245: 填物资名称后自动查实时库存 → 填入"库存"列(只读, 非悬浮)
async function checkStock(inp,c){
  const name=(inp.value||'').trim();
  const el=id('rstk'+c);
  if(!name){if(el){el.textContent='—';el.style.color='#999'}return}
  try{
    const r=await api('/inventory/stock-check?name='+encodeURIComponent(name));
    if(!el)return;
    if(r.found){
      const m=r.matches[0]||{};const u=m.unit||'';
      if((r.total_qty||0)>0){el.textContent=`${r.total_qty}${u}`;el.style.color='#16a34a';el.title=m.supplier?('最近供应商:'+m.supplier):''}
      else{el.textContent='无货';el.style.color='#c0392b'}
    }else{el.textContent='新物资';el.style.color='#b7791f'}
  }catch(e){if(el){el.textContent='—';el.style.color='#999'}}
}
// V11.245: 从Excel粘贴批量成行(弹窗textarea — http非安全上下文无剪贴板API, 用粘贴框最稳)
const REQ_HDR_MAP={'采购类别':'category','类别':'category','物品名称':'name','物资名称':'name','品名':'name','名称':'name','厂家/品牌/技术参数':'brand','厂家/品牌':'brand','厂家':'brand','品牌':'brand','技术参数':'brand','规格型号':'spec','规格':'spec','型号':'spec','单位':'unit','请购数量':'qty','数量':'qty','用途':'usage','备注':'remark','库存':'stock'};
function reqPasteFromExcel(){
  showDetail('📋 从Excel粘贴批量录入',
    `<div style="font-size:11px;color:#666;margin-bottom:6px">① 在Excel/下载的申请单里选中明细区域复制 ② 回到本框按 <b>Ctrl+V(Mac:⌘V)</b> 粘贴，自动识别列并生成多行 ③ 点"确认生成"。<br><span style="color:#999;font-size:10px">识别列：采购类别/物品名称/厂家品牌技术参数/规格型号/单位/数量(请购数量)/用途/备注；序号、库存列自动跳过。</span></div>
    <textarea id="reqPasteBox" rows="6" style="width:100%;box-sizing:border-box;font-size:11px;border:1px solid var(--b);border-radius:4px;padding:4px" placeholder="在此粘贴(支持整块Excel区域)..."></textarea>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="reqPasteApply()">✅ 确认生成</button>`);
  const ta=id('reqPasteBox');if(ta)setTimeout(()=>ta.focus(),150);
}
function reqPasteApply(){
  const ta=id('reqPasteBox');if(!ta)return;
  const txt=(ta.value||'').replace(/\r/g,'');
  const lines=txt.split('\n').map(l=>l.replace(/\s+$/,'')).filter(l=>l.trim()!=='');
  if(!lines.length){alert('未粘贴到内容');return}
  let hdrIdx=null;
  const first=lines[0].split('\t').map(x=>x.trim());
  const hits=first.filter(x=>Object.keys(REQ_HDR_MAP).some(k=>x.includes(k)&&k.length>=2));
  if(hits.length>=2&&hits.length>=first.length*0.4){hdrIdx={};first.forEach((h,i)=>{for(const k in REQ_HDR_MAP){if(h.includes(k)&&!hdrIdx[REQ_HDR_MAP[k]]){hdrIdx[REQ_HDR_MAP[k]]=i;break}}});lines.shift()}
  let added=0;
  lines.forEach(line=>{
    const cells=line.split('\t').map(x=>x.trim());
    if(!cells.some(x=>x!==''))return;
    const o={};
    if(hdrIdx){
      for(const f in hdrIdx){const v=cells[hdrIdx[f]];if(v!==undefined&&v!=='')o[f]=v}
    }else if(cells.length===1){
      o.name=cells[0];
    }else{
      let off=(cells.length>=5&&/^\d+$/.test(cells[0]))?1:0; // 带序号列则偏移
      o.category=cells[0+off]||'';o.name=cells[1+off]||'';
      o.brand=cells[2+off]||'';o.spec=cells[3+off]||'';
      o.unit=cells[4+off]||'';
      const q1=cells[5+off],q2=cells[8+off];
      o.qty=(q1&&q1!=='-'&&q1!=='')?q1:((q2&&q2!=='-'&&q2!=='')?q2:'');
      o.usage=cells[6+off]||'';o.remark=cells[9+off]||'';
    }
    if(!o.name||o.name==='-')return;
    addReqItem({item_name:o.name,category:o.category||'',brand_param:o.brand||'',spec:o.spec||'',unit:o.unit||'个',quantity:parseFloat(o.qty)||1,usage:o.usage||'',remark:o.remark||''});
    added++;
  });
  if(added){closeMod();renumberReqRows();toast('✅ 已生成 '+added+' 行，请核对品名/数量/单位后提交')}
  else alert('未识别到有效行：请确认粘贴内容包含"物品名称"列');
}

// Submit functions
let reqAtts=[];
async function uploadReqAtt(inp){
  const files=[...inp.files];
  for(const f of files){
    const fd=new FormData();fd.append('file',f);
    try{const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
      if(up.file_path){reqAtts.push(up.file_path);id('reqAttList').innerHTML=reqAtts.map(a=>'📎 '+a.split('/').pop()).join(' ')}else alert('上传失败: '+(up.error||''));}
    catch(e){alert('上传失败: '+e.message)}
  }
  inp.value='';
}
// V11.46: 行级附图上传(打印时显示在该行备注栏)
async function uploadRowAtt(inp,c){
  const f=inp.files[0];
  if(!f)return;
  const fd=new FormData();fd.append('file',f);
  try{
    const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
    if(up.file_path){
      id('riatt'+c).textContent='✅ 已附图';
      id('riatt'+c).dataset.attach=up.file_path;
    }else alert('上传失败: '+(up.error||''));
  }catch(e){alert('上传失败: '+e.message)}
  inp.value='';
}

// ── V11.237: 采购申请新建表单 本地草稿自动保存(防误关/误滑后重新填写) ──
let __prT=null;
function prCollect(){
  if(!id('reqItemList'))return null; // 非申请表单(详情/其他单据)不采集
  try{
    const d={};
    d.dept=id('fReqDept')?.value||'';d.budget_code=id('fReqBud')?.value||'';
    d.purpose=id('fReqPurp')?.value||'';d.target_date=id('fReqDate')?.value||'';
    d.remark=id('fReqRem')?.value||'';d.urgent=id('fReqUrgent')?.checked?1:0;
    const items=[];
    id('reqItemList').querySelectorAll('[id^="ritem"]').forEach(r=>{
      const idx=r.id.replace('ritem','');const n=id('rin'+idx)?.value;
      if(n)items.push({item_name:n,category:id('ric'+idx)?.value||'',brand_param:id('rib'+idx)?.value||'',warranty_param:id('riw'+idx)?.value||'',spec:id('ris'+idx)?.value||'',quantity:parseFloat(id('riq'+idx)?.value)||1,unit:id('riu'+idx)?.value||'个',arrival_date:id('ria'+idx)?.value||'',estimated_price:parseFloat(id('rip'+idx)?.value)||0,usage:id('ruse'+idx)?.value||'',remark:id('rir'+idx)?.value||'',attach:id('riatt'+idx)?.dataset?.attach||''});
    });
    d.items=items;d.reqAtts=(typeof reqAtts!=='undefined'&&reqAtts)?reqAtts.slice():[];
    d.req_type=id('fReqType')?.value||'物资采购';
    d.repair_device=id('fReqDev')?.value||'';d.repair_fault=id('fReqFault')?.value||'';d.repair_location=id('fReqLoc')?.value||'';
    return d;
  }catch(e){return null}
}
function prSaveDraftNow(){
  if(!window.__prDraftOn)return;
  const d=prCollect();if(!d)return;
  const has=Object.values(d).some(v=>Array.isArray(v)?v.length>0:(v!==''&&v!==0&&v!=null));
  try{if(has)localStorage.setItem('prDraft',JSON.stringify({ts:Date.now(),d}));else localStorage.removeItem('prDraft')}catch(e){}
}
function __prSchedule(){clearTimeout(__prT);__prT=setTimeout(prSaveDraftNow,600)}
function prTryRestore(){
  if(!window.__prDraftOn)return;
  let raw=null;try{raw=localStorage.getItem('prDraft')}catch(e){}
  if(!raw)return;
  let o=null;try{o=JSON.parse(raw)}catch(e){}
  if(!o||!o.d)return;
  const d=o.d;
  if(d.dept&&id('fReqDept'))dselSet('fReqDept',d.dept);
  if(id('fReqPurp'))id('fReqPurp').value=d.purpose||'';
  if(id('fReqDate'))id('fReqDate').value=d.target_date||'';
  if(id('fReqRem'))id('fReqRem').value=d.remark||'';
  if(d.urgent&&id('fReqUrgent'))id('fReqUrgent').checked=true;
  // V11.265fix: 先按草稿业务类型切好表头模式, 再回显明细行(否则按上次残留模式渲染→行列错位)
  if(d.req_type&&id('fReqType'))id('fReqType').value=d.req_type;
  REQ_MODE=(d.req_type=='设备维修')?'rep':'mat';
  reqModeTable();
  if(d.items&&d.items.length){id('reqItemList').innerHTML='';d.items.forEach(it=>addReqItem(it))}
  if(d.reqAtts&&d.reqAtts.length){try{reqAtts=d.reqAtts.slice();id('reqAttList').innerHTML=reqAtts.map(a=>'📎 '+a.split('/').pop()).join(' ')}catch(e){}}
  // V11.252: 草稿恢复业务类型/维修字段
  if(d.req_type&&id('fReqType'))id('fReqType').value=d.req_type;
  if(d.repair_device&&id('fReqDev'))id('fReqDev').value=d.repair_device;
  if(d.repair_fault&&id('fReqFault'))id('fReqFault').value=d.repair_fault;
  if(d.repair_location&&id('fReqLoc'))id('fReqLoc').value=d.repair_location;
  reqTypeChanged();
  toast('📝 已恢复上次未提交的草稿(提交或存草稿成功后自动清除)');
}
window.__prDraftOn=false;
id('dmBody').addEventListener('input',()=>{if(window.__prDraftOn)__prSchedule()});
id('dmBody').addEventListener('change',()=>{if(window.__prDraftOn)__prSchedule()});
id('dmBody').addEventListener('click',()=>{if(window.__prDraftOn)__prSchedule()});

// V11.61/V11.252: 申请业务类型联动(物资采购/设备维修) — 提示条/维修信息区/明细区文案/标题
let REQ_MODE='mat';  // V11.265: 明细表模式 mat=物资采购列 / rep=设备维修列
function reqTypeTip(){
  const t=id('fReqType')?.value||'物资采购';
  const tip=id('fReqTypeTip');
  if(!tip)return;
  tip.textContent = t=='设备维修'
    ? '🔧 维修类：故障设备+故障描述必填；审批直达分管领导；小额透明维修(压高压胶管/打黄油/补胎补气)不走多家询价'
    : '📦 买物资: 填物资名称/规格/数量, 自动查库存';
  // 标题也提示 — V11.187: 编辑模式(标题已是"修改采购申请")不改标题
  const _title=id('dmTitle').textContent||'';
  if(_title.includes('修改'))return;
  id('dmTitle').textContent = t=='设备维修' ? '📝 新建申请(设备维修)' : '📝 新建申请(物资采购)';
}
function reqTypeChanged(fromUser){
  const t=id('fReqType')?.value||'物资采购';
  // V11.327: 选「⚡应急紧急采购」→ 弹窗合规提示(需求: 选择本流程须弹窗提示), 确认后转到应急专项表单
  if(t=='应急紧急采购'){
    id('fReqType').value='物资采购';
    if(fromUser){
      const go=confirm('⚡ 应急紧急采购 专项通道提示\n\n'+
        '1. 仅限：工地抢险、存在停工风险的急用物资；\n'+
        '2. 不适用：大额主材及可正常排期的常规需求；\n'+
        '3. 禁止：拆分成多单规避金额管控（系统自动校验并拦截）；\n'+
        '4. 超上限金额（默认¥20000）系统直接禁用本通道；\n'+
        '5. 流程：先临时审批→采购→临时入库即可领用，合同发票等资料后置补全（3个工作日），超时自动锁单，逾期只能延期1次。\n\n'+
        '确认符合上述条件并继续填写？（确定=打开应急采购申请）');
      if(go){ closeMod(); emgNew(); }
    }
    return;
  }
  REQ_MODE=(t=='设备维修')?'rep':'mat';
  const rf=id('repairFields');if(rf)rf.style.display=(t=='设备维修')?'block':'none';
  // V11.252/255: 目标日期字段随类型切换(物资=到货日, 维修=完工时间)
  const _dl=id('fReqDateLbl');
  if(_dl)_dl.textContent = (t=='设备维修') ? '要求完工时间 *' : '目标到货日 *';
  const _tl=id('reqDetailTitle');
  if(_tl)_tl.textContent = t=='设备维修' ? '维修项目 / 备件明细（可先空：厂家定损后在详情页📎补录；如需直接填请按维修列填写）' : '采购物资明细';
  const _tip=id('reqDetailTip');
  if(_tip)_tip.innerHTML = t=='设备维修'
    ? '✏️ 维修类：明细行填维修项目/备件清单（厂家拆解定损后才知道换什么、多少钱，所以<b>可先空提交</b>，领导批的是"设备坏了、要不要修"）；审批通过后送厂定损，回来在详情页点【📎 补充定损清单】补录项目+估价+定损单照片。维修行无需填品牌/质保。'
    : '✏️ <b>品牌由采购员指定</b>（如 联想/格力，或填"不限"）——发起询价后商家按指定品牌报价；<b>指定质保期(如24个月)同为必填</b>，外网报价不得低于；填品名自动带出库存；用途见上方"用途说明"。表格较宽可左右滑动。';
  reqModeTable(fromUser);   // V11.265: 明细表列结构随类型切换(物资10列 <-> 维修7列)
  reqTypeTip();
}
// V11.265: 明细表类型化 — 物资模式=采购字段(库存/品牌/质保/类别); 维修模式=维修字段(项目/规格说明/预估金额)
function reqModeTable(fromUser){
  const tb=id('reqItemList');
  const isRep=(REQ_MODE=='rep');
  // 用户手动切换且已有行 → 提示清空(两模式列结构不同不可互转)
  if(fromUser && tb && tb.querySelectorAll('tr[id^="ritem"]').length){
    if(!confirm('业务类型切换后，已填的明细行会清空（物资与维修的表格列不同）。确认切换？')){
      const sel=id('fReqType');
      if(sel)sel.value=(isRep)?'物资采购':'设备维修';
      REQ_MODE=(isRep)?'mat':'rep';
      reqModeTable();
      return;
    }
    tb.innerHTML='';
  }
  const head=id('reqThHead');
  if(head){
    head.innerHTML = isRep
      ? '<tr><th style="width:22px">#</th><th style="min-width:150px">维修项目/备件名称 *</th><th style="min-width:80px">规格/说明</th><th style="width:52px">单位</th><th style="width:62px">数量 *</th><th style="width:96px">预估金额(元)</th><th style="min-width:110px">备注/质保</th></tr>'
      : '<tr><th style="width:22px">#</th><th style="min-width:100px">物品名称 *</th><th style="min-width:62px">规格型号</th><th style="width:38px">单位</th><th style="width:56px">库存</th><th style="width:64px">请购数量 *</th><th style="min-width:106px">品牌（指定）</th><th style="width:84px">采购类别</th><th style="min-width:72px">备注</th><th style="min-width:128px">到货日/附图</th></tr>';
  }
  // V11.268b: 维修模式仅隐藏"粘贴导入"(物资专用), 保留"+ 添加一行"; 维修模式空表自动放一行便于直接填
  document.querySelectorAll('.reqmatonly').forEach(e=>{e.style.display=isRep?'none':''});
  if(isRep && tb && !tb.querySelectorAll('tr[id^="ritem"]').length){ addReqItem(); }
}
// V11.255: 到货/完工时间管控(需求文档(四)) — 必填; 不早于今天; ≤明天且非加急 → 现货提示确认
// 返回: null=通过 / 'err:...'=直接拦截 / 'ask:...'=需confirm确认
function reqDateCheck(asDraft){
  if(asDraft)return null;
  const t=id('fReqType')?.value||'物资采购';
  const lbl = (t=='设备维修') ? '要求完工时间' : '目标到货日';
  const v=(id('fReqDate')?.value||'').trim();
  if(!v)return 'err:请填写'+lbl+'（须如实填写，审批环节会核验时间合理性）';
  const d=new Date(v+'T00:00:00'); if(isNaN(d))return null;
  const today=new Date(); today.setHours(0,0,0,0);
  if(d<today)return 'err:'+lbl+'不能早于今天';
  const tom=new Date(today); tom.setDate(tom.getDate()+1);
  const urgent=id('fReqUrgent')?.checked?1:0;
  if(d<=tom && !urgent)return 'ask:【现货提示】'+lbl+'≤24小时（'+v+'）。仅限市场现货类物资（螺丝/普通胶管等）才可这么快到；特殊型号设备生产周期长，请如实填写合理时间。确认仍按此时间提交？';
  return null;
}
async function createPRequest(asDraft){
  // V11.186: 支持存草稿 — asDraft=true 时保存为草稿(不进入审批, 可稍后编辑提交)
  const btn=id('dmFooter')?.querySelector('button:last-child');
  if(btn){btn.disabled=true;btn.textContent='保存中...'}
  try{
    const items=[];
    let _badQty=null;
    const divs=id('reqItemList').querySelectorAll('[id^="ritem"]');
    divs.forEach(d=>{
      const idx=d.id.replace('ritem','');
      const n=id('rin'+idx)?.value;
      if(n){
        const _u=id('riu'+idx)?.value||'个';
        const _q=parseFloat(id('riq'+idx)?.value)||0;
        const _p=parseFloat(id('rip'+idx)?.value)||0;
        const _at=id('riatt'+idx)?.dataset?.attach||'';
        // V11.245: 请购数量必填且>0
        if(!(_q>0)){if(!_badQty)_badQty='「'+n+'」请购数量必须大于0';return}
        items.push({item_name:n,spec:id('ris'+idx)?.value||'',quantity:_q,unit:_u,estimated_price:_p,category:id('ric'+idx)?.value||'',brand_param:id('rib'+idx)?.value||'',warranty_param:id('riw'+idx)?.value||'',arrival_date:id('ria'+idx)?.value||'',usage:id('ruse'+idx)?.value||'',remark:id('rir'+idx)?.value||'',attach:_at});
      }
    });
    if(_badQty){if(btn){btn.disabled=false;btn.textContent=asDraft?'💾 存草稿':'提交申请'}alert(_badQty);return}
    const _rtNew=(id('fReqType')?.value||'物资采购');
    if(!items.length&&_rtNew!='设备维修'){alert('请添加至少一行物资');return}
    // V11.252: 维修类空明细时须填故障设备+描述(草稿可暂存)
    if(!asDraft&&_rtNew=='设备维修'){
      const _dev=(id('fReqDev')?.value||'').trim(),_flt=(id('fReqFault')?.value||'').trim();
      if(!_dev||!_flt){alert('维修类申请请填写故障设备名称与故障描述（维修项目可在厂家定损后补充）');if(btn){btn.disabled=false;btn.textContent='提交申请'}return}
    }
    // V11.199: 提交审批前必填校验(采购事由/部门) — 空事由会导致钉钉必填控件820001发起失败
    const _purp=(id('fReqPurp')?.value||'').trim();
    const _dept=(id('fReqDept')?.value||'').trim();
    if(!asDraft){
      if(!_purp){alert('请填写采购事由（这批物资买来做什么）');if(btn){btn.disabled=false;btn.textContent='提交申请'}return}
      if(!_dept){alert('请选择申请部门');if(btn){btn.disabled=false;btn.textContent='提交申请'}return}
    }
    // V11.255: 到货/完工时间管控
    if(!asDraft){
      const _dc=reqDateCheck(false);
      if(_dc){
        if(_dc.startsWith('err:')){alert(_dc.slice(4));if(btn){btn.disabled=false;btn.textContent='提交申请'}return}
        if(_dc.startsWith('ask:')&&!confirm(_dc.slice(4))){if(btn){btn.disabled=false;btn.textContent='提交申请'}return}
      }
    }
    const d={dept:id('fReqDept').value,budget_code:id('fReqBud').value,purpose:id('fReqPurp').value,target_date:id('fReqDate').value,remark:id('fReqRem').value,items,urgent:id('fReqUrgent')?.checked?1:0,attachments:reqAtts,apply_date:(id('fReqApplyDate')?.value||'').replace(/年/g,'-').replace(/月/g,'-').replace(/日/g,''),req_type:_rtNew,repair_device:id('fReqDev')?.value||'',repair_fault:id('fReqFault')?.value||'',repair_location:id('fReqLoc')?.value||'',draft:asDraft||false};
    const r=await api('/prequests',{method:'POST',body:JSON.stringify(d)});
    if(r.success){window.__prDraftOn=false;try{localStorage.removeItem('prDraft')}catch(e){}toast(asDraft?'✅ 已存草稿(可稍后在列表继续编辑提交)':('✅ 已提交'+(r.req_no?(' '+r.req_no):'')));closeMod();reqAtts=[];loadPRequests();loadDashboard()}
    else if(r.error){alert('保存失败: '+r.error)}
  }catch(e){alert('保存失败,请重试')}
  finally{if(btn){btn.disabled=false;btn.textContent=asDraft?'💾 存草稿':'提交申请'}}
}
function tradeModeTip(){
  const t=id('fTradeMode').value;
  const custom=id('fTradeModeCustom');
  if(custom)custom.style.display=(t=='自定义...')?'block':'none';
  id('fTradeModeTip').textContent=t=='货到付款'?'货到付款: 下单后自动进入入库板块, 确认验收入库后付款':t=='先款后货'?'先款后货: 合同生效后自动进入入库板块, 预付款后入库核销':t=='自定义...'?'自定义模式: 请输入交易方式(如 月结30天/承兑汇票/分期付款等)':'自定义模式: 请输入交易方式';
}
function edModeTip(){
  const t=id('edMode').value;
  const custom=id('edModeCustom');
  if(custom)custom.style.display=(t=='自定义...')?'block':'none';
  // V11.336 结算方式联动: 交易模式选"月结"(或自定义含月结)→结算方式自动置为月结(决定是否进月结汇总); 可再手工改
  const st=id('edSettle');
  if(st){
    const v=(t=='自定义...')?((custom&&custom.value)||''):t;
    if(v.includes('月结'))st.value='月结';
    else if(['货到付款','先款后货','预付定金'].includes(v))st.value='现结';
  }
}
function getTradeMode(){
  const t=id('fTradeMode').value;
  if(t=='自定义...'){
    const v=(id('fTradeModeCustom')?.value||'').trim();
    if(!v){alert('请输入自定义交易模式');return null}
    return v;
  }
  return t;
}
window._ordIdx=[];
function importReqToOrder(){
  // 需求5: 新建采购订单时, 从已通过未下单的采购申请导入商品明细
  api('/prequests').then(async list=>{
    const pend=(list||[]).filter(x=>x.status=='已通过');
    if(!pend.length){alert('没有已通过且未下单的采购申请可导入');return}
    id('dmTitle').textContent='📥 选择申请单导入';
    id('dmBody').innerHTML='<div style="font-size:9px;color:#666;margin-bottom:4px">以下申请已审批通过、尚未下单，点击导入商品明细（单价留空，请按实际成交价填写）</div>'+
      pend.map(r=>`<div style="border:1px solid var(--b);border-radius:6px;padding:6px;margin-bottom:4px;cursor:pointer;background:var(--c)" onclick="applyReqImport(${r.id})">
        <b>${esc(r.req_no)}</b> ${esc(r.purpose||'')} <span style="color:#999;font-size:8px">${esc(r.dept||'')} · ${(r.created_at||r.apply_date||'').slice(0,19)}</span></div>`).join('')||'<div style="color:#999">暂无</div>';
    id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">取消</button>';
  }).catch(()=>alert('加载申请单失败'));
}
async function applyReqImport(rid){
  // 需求5修复: 导入申请单明细 → 关弹窗 → 重新打开订单表单(表单渲染后自动填充)
  const d=await api(`/prequests/${rid}`);
  const items=(d.items||[]).filter(x=>x.item_name);
  if(!items.length){alert('该申请单无商品明细');return}
  window._importItems=items;   // 暂存, showForm('order') 渲染后自动填充
  window._importReqId=rid;    // 记录来源申请(防重复下单)
  closeMod();
  showForm('order');
}

function addOrdItem(){
  const i=window._ordIdx.length;window._ordIdx.push(i);
  const box=id('ordItemList');
  const row=document.createElement('div');
  row.id='ordRow'+i;
  row.style.cssText='display:flex;gap:4px;margin-bottom:4px;align-items:center';
  row.innerHTML=`
    <input class="fc" style="flex:2.2;min-width:0" placeholder="物资名称 *" id="oiN${i}" oninput="ordRowCalc(${i})">
    <input class="fc" style="flex:1.4;min-width:0" placeholder="规格" id="oiS${i}">
    <input class="fc" style="flex:1;min-width:0" type="number" placeholder="单价" id="oiP${i}" oninput="ordRowCalc(${i})">
    <input class="fc" style="flex:0.8;min-width:0" type="number" placeholder="数量" id="oiQ${i}" value="1" oninput="ordRowCalc(${i})">
    <input class="fc" style="flex:0.6;min-width:0" type="number" placeholder="税率%" id="oiT${i}" value="13" oninput="ordRowCalc(${i})">
    <input class="fc" type="number" style="flex:1.2;min-width:0;text-align:right;font-size:10px;padding:4px;background:#f8f9fb" id="oiA${i}" value="0" oninput="ordRowCalc(${i},true)" title="金额(含税,可改,自动反推单价)">
    <button class="btn btn-o btn-sm" style="flex:0.4;min-width:0;padding:2px 4px" onclick="delOrdItem(${i})">✕</button>`;
  box.appendChild(row);
  ordRowCalc(i);
}
function ordRowCalc(i, fromAmt){
  // 方案A(2026-09-07): 单价=商家含税含运报价; 金额=单价×数量=含税总价, 税率不再参与放大(仅合同倒拆展示用)
  const q=parseFloat(id('oiQ'+i)?.value)||0;
  const a=id('oiA'+i);
  if(fromAmt&&a){
    const amt=parseFloat(a.value)||0;
    if(q>0){const np=amt/q;const pEl=id('oiP'+i);if(pEl)pEl.value=np>0?np.toFixed(2):'';}
  }
  const p2=parseFloat(id('oiP'+i)?.value)||0;
  if(a){
    if(a.tagName=='INPUT')a.value=(p2*q).toFixed(2);
    else a.textContent='¥'+(p2*q).toFixed(2);
  }
  ordTotals();
}
function ordTotals(){
  let q=0,amt=0;
  window._ordIdx.forEach(i=>{
    const n=id('oiN'+i);if(!n||!n.value.trim())return;
    const p=parseFloat(id('oiP'+i)?.value)||0,qq=parseFloat(id('oiQ'+i)?.value)||0;
    q+=qq;amt+=p*qq;
  });
  const tq=id('ordTotalQty'),ta=id('ordTotalAmt');
  if(tq)tq.textContent=q;
  if(ta)ta.textContent='¥'+amt.toFixed(2);
}
function delOrdItem(i){
  const row=id('ordRow'+i);if(row)row.remove();
  window._ordIdx=window._ordIdx.filter(x=>x!==i);
  ordTotals();
}
async function createOrder(){
  const items=window._ordIdx.map(i=>{
    const n=id('oiN'+i),q=id('oiQ'+i),p=id('oiP'+i);
    if(!n||!n.value.trim())return null;
    return {item_name:n.value.trim(),spec:id('oiS'+i)?.value||'',unit:id('oiU'+i)?.value||'个',
      quantity:parseFloat(q?.value)||1,price:parseFloat(p?.value)||0,tax_rate:(id('oiT'+i)?.value==='')?null:parseFloat(id('oiT'+i)?.value)};
  }).filter(Boolean);
  if(!items.length){alert('请至少填写一个商品（物资名称）');return}
  if(!id('fSup').value){alert('请选择供应商');return}
  const tm=getTradeMode();if(tm===null)return;
  const d={items,supplier:id('fSup').value,requester:id('fDept').value,category:id('fCat').value,target_date:id('fDate').value,trade_mode:tm,remark:id('fRem').value,urgent:id('fOrdUrgent')?.checked?1:0,req_id:window._ordReqId||null};
  const r=await api('/orders',{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert(`✅ 订单 ${r.order_no} 已提交（${r.item_count||1}项商品，累计¥${(r.total_amount||0).toFixed(0)}）`);closeMod();loadOrders();loadDashboard()}
}
function payModeTip(){
  const m=id('fPayMode').value;
  id('fPayModeTip').textContent=m=='货到付款'?'货到付款: 需已完成入库/对账/开票/挂账(系统自动校验)':'先款后货: 需关联执行中合同并上传发票(系统自动校验)';
}
async function createContract(){
  const d={contract_name:id('fConName').value,supplier:id('fConSup').value,amount:parseFloat(id('fConAmt').value)||0,sign_date:id('fConDate').value,end_date:id('fConEnd').value,content:id('fConContent').value,urgent:id('fConUrgent')?.checked?1:0};
  if(!d.contract_name){alert('填合同名称');return}
  const r=await api('/contracts',{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert(`✅ ${r.contract_no}`);closeMod();loadContracts()}
  else alert(r.error||'失败');
}
async function createDelivery(){
  const d={contract_id:id('fDelContract').value,supplier:id('fDelSup').value,item_name:id('fDelItem').value,quantity:parseFloat(id('fDelQty').value)||1,unit:id('fDelUnit').value,driver_name:id('fDelDrv').value,vehicle_no:id('fDelVeh').value,delivery_date:(id('fDelDate').value||'').replace('T',' ')};
  if(!d.item_name){alert('填物资');return}
  if(!d.contract_id){alert('送货单必须关联合同(需求硬性规则)');return}
  const r=await api('/deliveries',{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert(`✅ ${r.delivery_no}`);closeMod();loadDeliveries()}
  else alert(r.error||'失败');
}
async function createCredit(){
  const d={category:id('fCreCat').value,supplier:id('fCreSup').value,item_name:id('fCreItem').value,amount:parseFloat(id('fCreAmt').value)||0,invoice_no:id('fCreInv').value};
  if(!d.amount){alert('填金额');return}
  const r=await api('/credits',{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert(`✅ ${r.credit_no}`);closeMod();loadCredits()}
}
let payConAtts=[],payVouchAtts=[];
function payContractToggle(){
  id('payConAtt').innerHTML=id('fPayHasContract').value=='是'?'<span style="color:#e74c3c">请上传合同附件(必填)</span>':'';
}
async function uploadPayAtt(inp,kind){
  const files=[...inp.files];
  for(const f of files){
    const fd=new FormData();fd.append('file',f);
    try{const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
      if(up.file_path){
        if(kind=='con'){payConAtts.push(up.file_path);id('payConAtt').style.color='#27ae60';id('payConAtt').textContent='✅ 已上传合同附件: '+payConAtts.map(a=>a.split('/').pop()).join(', ')}
        else{payVouchAtts.push(up.file_path);id('payVouchList').innerHTML=payVouchAtts.map(a=>'📎 '+a.split('/').pop()).join(' ')}
      }else alert('上传失败: '+(up.error||''));}
    catch(e){alert('上传失败: '+e.message)}
  }
  inp.value='';
}
function payModeTip(){
  const t=id('fPayMode').value;
  id('fPayModeTip').textContent=t=='货到付款'?'货到付款: 需订单已完成验收入库':'先款后货: 需合同已生效(执行中)';
}
async function createPayment(){
  const reason=id('fPayReason').value.trim(),amt=parseFloat(id('fPayAmt').value)||0;
  const date=(id('fPayDate').value||'').replace('T',' '),payee=id('fPayPayee').value.trim(),acc=id('fPayAcc').value.trim();
  if(!reason){alert('请填写付款事由(必填)');return}
  if(!amt||amt<=0){alert('请填写正确的付款金额(必填)');return}
  if(!date){alert('请选择期望付款日期(必填)');return}
  if(!payee){alert('请填写收款人全称(必填)');return}
  if(!acc){alert('请填写收款账户(必填)');return}
  const hasCon=id('fPayHasContract').value;
  if(hasCon=='是'&&!payConAtts.length){alert('已选择签订合同, 请上传合同附件(必填)');return}
  const d={trade_mode:id('fPayMode').value,supplier:id('fPaySup').value,
    order_id:id('fPayOrder')&&id('fPayOrder').value?Number(id('fPayOrder').value):null,
    contract_id:id('fPayContract')&&id('fPayContract').value?Number(id('fPayContract').value):null,
    payment_reason:reason,amount:amt,expect_pay_date:date,invoice_type:id('fPayInvType').value,
    has_contract:hasCon,contract_attachment:payConAtts[0]||'',payee_name:payee,payee_account:acc,
    attachments:payVouchAtts,urgent:id('fPayUrgent')?.checked?1:0};
  const r=await api('/payments',{method:'POST',body:JSON.stringify(d)});
  if(r.success){alert(`✅ ${r.payment_no} 已提交`);closeMod();payConAtts=[];payVouchAtts=[];loadPayments();loadDashboard()}
  else alert(r.error||'失败');
}

// Init: check if logged in

// ============ V4.4 需求文档功能: 加购下单/对账/开票/台账 ============
async function showAddCart(){
  const prs=await api('/prequests');
  const ready=prs.filter(x=>x.status=='已通过');
  if(!ready.length){alert('当前没有已通过待下单的采购申请');return}
  id('dmTitle').textContent='🛒 加购下单（汇总已通过申请）';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:6px">勾选要下单的申请 → 选择交易模式 → 确认后批量生成采购订单（每行物资一张订单）；可增补物资行</div>
    <div class="fl"><label class="fl2" style="display:flex;align-items:center;gap:4px"><input type="checkbox" id="acAll" checked> 全选</label>
      <select class="fc" id="acMode" style="width:130px"><option>货到付款</option><option>先款后货</option></select></div>
    <div id="acList">${ready.map(x=>`<div style="display:flex;gap:4px;align-items:center;padding:3px 0;border-bottom:1px solid var(--b)">
      <input type="checkbox" class="acChk" value="${x.id}" checked>
      <span style="flex:2"><b>${esc(x.req_no)}</b> ${esc(x.purpose||'')}</span>
      <span style="color:#999">¥${(x.total_estimated||0).toFixed(0)}</span></div>`).join('')}</div>
    <div style="border:1px solid var(--b);border-radius:4px;padding:6px;margin-top:6px"><label class="fl2">增补物资（可选）</label><div id="acExtra"></div>
      <button class="btn btn-o btn-sm" style="margin-top:4px" onclick="addACExtra()">+ 增补一行</button></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doAddCart()">确认下单</button>`;
  id('acAll').onchange=e=>{document.querySelectorAll('.acChk').forEach(c=>c.checked=e.target.checked)};
}
let acCount=0;
function addACExtra(){
  const c=++acCount;
  id('acExtra').insertAdjacentHTML('beforeend',`<div style="display:flex;gap:4px;margin:2px 0;align-items:center" id="ace${c}">
    <input placeholder="增补物资名称" id="aen${c}" style="flex:2;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:9px">
    <input type="number" placeholder="数量" id="aeq${c}" value="1" style="width:50px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:9px">
    <input type="number" placeholder="单价" id="aep${c}" style="width:60px;padding:2px 4px;border:1px solid var(--b);border-radius:3px;font-size:9px">
    <span onclick="this.parentElement.remove()" style="cursor:pointer;color:var(--d);font-size:12px">✕</span></div>`);
}
async function doAddCart(){
  const req_ids=[...document.querySelectorAll('.acChk:checked')].map(c=>parseInt(c.value));
  if(!req_ids.length){alert('请勾选至少一个申请');return}
  const extras=[];
  document.querySelectorAll('[id^="ace"]').forEach(d=>{
    const i=d.id.replace('ace','');
    const n=id('aen'+i)?.value;
    if(n)extras.push({req_id:req_ids[0],item_name:n,quantity:parseFloat(id('aeq'+i)?.value)||1,unit:'个',price:parseFloat(id('aep'+i)?.value)||0});
  });
  const r=await api('/orders/from-requests',{method:'POST',body:JSON.stringify({req_ids,trade_mode:id('acMode').value,extras})});
  if(r.success){alert(`✅ 加购完成，生成 ${r.orders.length} 张订单`);closeMod();loadOrders();loadPRequests();loadDashboard()}
  else alert(r.error||'失败');
}
async function loadSettlements(){
  const s=await api('/settlements');
  id('settlementTable').innerHTML=rnder(s,['settlement_no','period','supplier','order_ids','total_amount','status','id'],['对账单号','月份','供应商','订单数','金额','状态','操作'],
    x=>`<td><b>${esc(x.settlement_no)}</b></td><td>${esc(x.period)}</td><td>${esc(x.supplier||'全部')}</td>
      <td>${(x.order_ids||'').split(',').filter(Boolean).length}单</td><td>¥${(x.total_amount||0).toFixed(0)}</td>
      <td>${tag(x.status)}</td>
      <td style="white-space:nowrap">${x.status=='待确认'?`<button class="btn btn-s btn-sm" onclick="confirmSettlement(${x.id})">确认对账</button>`:''}<button class="btn btn-o btn-sm" onclick="showSettlementDetail(${x.id})">📋 详情</button></td>`);
  try{
    const sups=await api('/suppliers');
    id('fSettleSup').innerHTML='<option value="">全部供应商</option>'+sups.map(x=>`<option>${esc(x.name)}</option>`).join('');
  }catch(e){}
}
async function createSettlement(){
  const period=id('fSettlePeriod').value;
  if(!period){alert('请选择对账月份');return}
  const r=await api('/settlements',{method:'POST',body:JSON.stringify({period,supplier:id('fSettleSup').value})});
  if(r.success){alert(`✅ 对账单 ${r.settlement_no} 生成：${r.orders}单 ¥${r.total.toFixed(0)}`);loadSettlements()}
  else alert(r.error||'失败');
}
async function showSettlementDetail(sid){
  const d=await api(`/settlements/${sid}`);
  const s=d.settlement||{};
  let h=`<div class="c2"><div><dt>对账单号</dt><dd><b>${esc(s.settlement_no)}</b></dd><dt>月份</dt><dd>${esc(s.period||'')}</dd><dt>供应商</dt><dd>${esc(s.supplier||'全部')}</dd></div>
    <div><dt>订单数</dt><dd>${d.orders.length}单</dd><dt>合计金额</dt><dd><b>¥${(s.total_amount||0).toFixed(2)}</b></dd><dt>状态</dt><dd>${tag(s.status)}</dd></div></div>`;
  (d.orders||[]).forEach(o=>{
    h+=`<h4 style="font-size:10px;margin:8px 0 3px">📋 订单 ${esc(o.order_no)}（${esc(o.supplier||'')}）${o.contract_no?` <span style="color:var(--s)">合同 ${esc(o.contract_no)}</span>`:''}</h4>
      <table class="tb" style="font-size:9px"><thead><tr><th>物资名称</th><th>规格</th><th>数量</th><th>单价</th><th>税率</th><th>金额</th></tr></thead>
      <tbody>${(o.items||[]).map(it=>`<tr><td>${esc(it.item_name)}</td><td>${esc(it.spec||'')}</td><td>${it.quantity}${esc(it.unit||'')}</td><td>¥${(it.price||0).toFixed(2)}</td><td>${(it.tax_rate||0)>0?it.tax_rate+'%':'—'}</td><td>¥${(it.total_amount||0).toFixed(2)}</td></tr>`).join('')||'<tr><td colspan="6" style="color:#999">无明细</td></tr>'}
      <tr style="font-weight:700;background:#f4f7fd"><td colspan="5">订单合计</td><td>¥${(o.total_amount||0).toFixed(2)}</td></tr></tbody></table>`;
  });
  id('dmTitle').textContent='📋 对账单详情';
  id('dmBody').innerHTML=h;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
}
async function confirmSettlement(id){
  if(!confirm('确认该对账单无误？确认后作为付款依据'))return;
  const r=await api(`/settlements/${id}/confirm`,{method:'POST',body:'{}'});
  if(r.success){alert('✅ 已确认');loadSettlements()}
}
async function loadInvoicePage(){
  const [inv,orders]=await Promise.all([api('/invoices'),api('/orders')]);
  id('invoiceTable').innerHTML=rnder(inv,['invoice_no','supplier','order_ids','total_amount','status'],['发票号','供应商','关联单数','金额','状态'],
    x=>`<td><b>${esc(x.invoice_no)}</b></td><td>${esc(x.supplier)}</td><td>${(x.order_ids||'').split(',').filter(Boolean).length}单</td><td>¥${(x.total_amount||0).toFixed(0)}</td><td>${tag(x.status)}</td>`);
  const can=orders.filter(o=>o.trade_mode=='货到付款'&&['已入库','已挂账','全部已验收'].includes(o.status));
  id('invoiceMergeBox').innerHTML=can.length?
    `<div style="padding:4px 0">勾选订单合并开票:</div><div id="invMergeList" style="max-height:180px;overflow-y:auto">${can.map(o=>`<div style="display:flex;gap:4px;align-items:center;padding:2px 0;border-bottom:1px solid var(--b)">
      <input type="checkbox" class="invChk" value="${o.id}"><span style="flex:1">${esc(o.order_no)} ${esc(o.item_name)}</span><span>${esc(o.supplier)}</span><span style="color:#999">¥${(o.total_amount||0).toFixed(0)}</span></div>`).join('')}</div>
      <div class="fl" style="margin-top:4px"><input class="fc" id="fInvNo" placeholder="发票号码 *" style="width:140px">
      <input class="fc" id="fInvDate" type="datetime-local" step="1" style="width:180px">
      <select class="fc" id="fInvType" style="width:130px"><option>增值税专用发票</option><option>增值税普通发票</option><option>电子发票</option></select></div>`
    :'<div style="color:#999;padding:4px">暂无已入库待开票的货到付款订单</div>';
}
async function mergeInvoice(){
  const order_ids=[...document.querySelectorAll('.invChk:checked')].map(c=>parseInt(c.value));
  if(!order_ids.length){alert('请勾选要合并开票的订单');return}
  const no=id('fInvNo').value;
  if(!no){alert('请填写发票号码');return}
  const r=await api('/invoices/merge',{method:'POST',body:JSON.stringify({order_ids,invoice_no:no,invoice_date:(id('fInvDate').value||'').replace('T',' '),invoice_type:id('fInvType').value})});
  if(r.success){alert(`✅ 发票 ${r.invoice_no} 生成（合并${r.orders}单）`);loadInvoicePage()}
  else alert(r.error||'失败');
}
async function loadLedger(){
  const q=new URLSearchParams({supplier:id('fLedgerSup').value,contract:id('fLedgerContract').value,start:id('fLedgerStart').value,end:id('fLedgerEnd').value});
  const l=await api('/ledger?'+q.toString());
  id('ledgerTable').innerHTML=rnder(l,['date','type','no','supplier','contract','item','amount','status'],['日期','类型','单号','供应商','合同','内容','金额','状态'],
    x=>`<td>${esc((x.date||'').slice(0,19))}</td><td><span class="tag tg-b">${esc(x.type)}</span></td><td><b>${esc(x.no)}</b></td>
      <td>${esc(x.supplier||'-')}</td><td style="font-size:8px">${esc(x.contract||'-')}</td><td>${esc(x.item||'')}</td>
      <td>${x.amount!=null?`¥${Number(x.amount).toFixed(0)}`:''}</td><td>${tag(x.status)}</td>`);
}
// ================= V11.224 模块五: 小额采购/维修台账 =================
let _SL_ATTS=[];
async function loadSmallLedger(){
  const box=id('smallLedgerTable');if(!box)return;
  const d=await api('/small-ledger',{noCache:true}).catch(e=>({error:(e.error||e.message),rows:[],threshold:1000}));
  if(d.error){box.innerHTML=`<div style="color:#c0392b;padding:8px">❌ ${esc(d.error)}</div>`;return}
  const rows=d.rows||[];
  if(id('smallTh'))id('smallTh').textContent=d.threshold||1000;
  if(id('smallTh2'))id('smallTh2').textContent=d.threshold||1000;
  if(!rows.length){box.innerHTML='<div style="color:#999;padding:10px;text-align:center">暂无补录记录 — 点「➕ 补录一笔」登记线下零星采购/维修</div>';return}
  const canAudit=['财务','系统管理员','分管领导','总经理'].includes(ME.role);
  const stTag=s=>({'待审核':'<span style="color:#fff;background:#e67e22;padding:1px 6px;border-radius:3px;font-size:8px">待审核</span>','审核通过':'<span style="color:#fff;background:#16a34a;padding:1px 6px;border-radius:3px;font-size:8px">✅审核通过</span>','标记异常':'<span style="color:#fff;background:#dc2626;padding:1px 6px;border-radius:3px;font-size:8px">⚠️标记异常</span>'}[s]||esc(s));
  box.innerHTML='<table class="tb" style="font-size:9px"><thead><tr><th>台账编号</th><th>类型</th><th>部门</th><th>内容</th><th>金额</th><th>发生日期</th><th>供应商/收款方</th><th>支付</th><th>凭证</th><th>状态</th><th>补录人/时间</th><th>审核信息</th><th>操作</th></tr></thead><tbody>'+
  rows.map(x=>{
    const certs=[];try{certs=JSON.parse(x.certificates||'[]')}catch(e){}
    const certHtml=certs.length?certs.map(c=>{const n=String(c).split('/').pop();return `<a href="/uploads/${esc(c)}" target="_blank" style="color:#1f6feb;margin-right:4px" title="${esc(n)}">📄</a>`}).join(''):'<span style="color:#ccc">无</span>';
    return `<tr>
      <td><b>${esc(x.ledger_no)}</b></td>
      <td><span class="tag ${x.kind=='维修'?'tg-o':'tg-b'}">${esc(x.kind)}</span></td>
      <td>${esc(x.dept||'')}</td>
      <td style="max-width:180px">${esc(x.content||x.item_name||'')}</td>
      <td><b>¥${Number(x.amount||0).toFixed(2)}</b></td>
      <td>${esc(x.happened_date||'')}</td>
      <td>${esc(x.supplier||x.payee_name||'')}</td>
      <td>${esc(x.pay_method||'')}</td>
      <td>${certHtml}</td>
      <td>${stTag(x.status)}</td>
      <td>${esc(x.requester||'')}<br><span style="color:#aaa;font-size:8px">${esc((x.created_at||'').slice(0,19))}</span></td>
      <td style="font-size:8px">${x.audit_by?`<span style="color:#555">${esc(x.audit_by)} ${esc((x.audit_at||'').slice(5,16))}</span>${x.audit_remark?`<br>${esc(x.audit_remark)}`:''}`:'—'}</td>
      <td style="white-space:nowrap">
        ${(x.status=='待审核'&&canAudit)?`<button class="lnk" style="color:#16a34a" onclick="smallAudit(${x.id},'pass')">✓通过</button> <button class="lnk" style="color:#dc2626" onclick="smallAudit(${x.id},'abnormal')">⚠异常</button>`:''}
        ${((x.status=='待审核'&&(x.requester_id==ME.id))||ME.role=='系统管理员')?`<button class="lnk" style="color:var(--d)" onclick="smallDel(${x.id})">删</button>`:''}
      </td>
    </tr>`;
  }).join('')+'</tbody></table>';
}
function smallAdd(){
  window._SL_ATTS=[];
  showDetail('➕ 小额采购/维修补录（线下操作后登记）',`
    <div style="font-size:9px;color:#666;margin-bottom:6px">适用范围：单笔 <b>&lt; ¥1000</b> 的零星采购/维修（已在线下完成）。<b>≥1000元必须走系统全流程</b>（系统会拦截）。线下操作完成后 <b>3个工作日内</b>必须补录并上传合规凭证，保证业务可追溯、可审计。</div>
    <div class="fr"><div class="fg"><label class="fl2">业务类型 *</label><select class="fc" id="slKind"><option value="采购">采购</option><option value="维修">维修</option></select></div>
    <div class="fg"><label class="fl2">金额(含税) *</label><input class="fc" id="slAmt" type="number" step="0.01" placeholder="必须小于1000" oninput="slAmtChk()"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">线下发生日期 *</label><input class="fc" id="slDate" type="date" value="${new Date().toISOString().slice(0,10)}"></div>
    <div class="fg"><label class="fl2">部门</label><input class="fc" id="slDept" value="${esc(ME.dept_name||'')}"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">采购/维修内容 *</label><input class="fc" id="slContent" placeholder="买了什么/修了什么，简要描述"></div>
    <div class="fg"><label class="fl2">物资名称(选填)</label><input class="fc" id="slItem" placeholder="如: 螺丝/轴承"></div></div>
    <div class="fr"><div class="fg"><label class="fl2">供应商/收款方</label><input class="fc" id="slSup" placeholder="个体户/商店名/收款人"></div>
    <div class="fg"><label class="fl2">支付方式</label><select class="fc" id="slPay"><option value="现金">现金</option><option value="微信">微信</option><option value="支付宝">支付宝</option><option value="银行转账">银行转账</option><option value="其他">其他</option></select></div></div>
    <div class="fg"><label class="fl2">合规凭证 *（收据/付款记录/验收单/维修明细 拍照上传）</label>
      <input class="fc" id="slFiles" type="file" multiple accept="image/*,.pdf" onchange="slUp(this)"></div>
    <div id="slAttList" style="font-size:9px;color:#666"></div>
    <div class="fg"><label class="fl2">备注</label><input class="fc" id="slRem" placeholder="补充说明(选填)"></div>
    <div id="slWarn" style="font-size:9px;color:#e67e22;margin-top:2px"></div>`,
    '<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="smallSave()">💾 提交补录</button>');
}
function slAmtChk(){
  const v=parseFloat(id('slAmt').value)||0;
  id('slWarn').textContent=v>=1000?'⚠️ 金额≥1000元必须走系统全流程，不可线下补录！':(v>0?'✅ 符合小额补录范围':'');
}
async function slUp(inp){
  for(const f of inp.files){
    const fd=new FormData();fd.append('file',f);
    const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
    const p=r.file_path||r.path;
    if(p){window._SL_ATTS.push(p);
      const wr=document.createElement('div');wr.style.display='flex';wr.style.alignItems='center';wr.style.gap='6px';
      wr.innerHTML=`<a href="/uploads/${esc(p)}" target="_blank" style="color:#3370ff">📄 ${esc(String(p).split('/').pop())}</a><span onclick="this.parentElement.remove();window._SL_ATTS.splice(window._SL_ATTS.indexOf('${esc(p)}'),1)" style="cursor:pointer;color:var(--d)">✕</span>`;
      id('slAttList').appendChild(wr);
    }
  }
  inp.value='';
}
async function smallSave(){
  const amt=parseFloat(id('slAmt').value)||0;
  if(!(id('slContent').value.trim())){alert('请填写采购/维修内容');return}
  if(amt<=0||amt>=1000){alert('金额须大于0且小于1000元（≥1000走系统全流程）');return}
  if(!window._SL_ATTS.length){alert('请至少上传1份合规凭证（收据/付款记录/验收单/维修明细）');return}
  const body={kind:id('slKind').value,amount:amt,happened_date:id('slDate').value,dept:id('slDept').value,
    content:id('slContent').value.trim(),item_name:id('slItem').value.trim(),supplier:id('slSup').value.trim(),
    pay_method:id('slPay').value,remark:id('slRem').value.trim(),certificates:window._SL_ATTS};
  const r=await api('/small-ledger',{method:'POST',body:JSON.stringify(body)});
  if(r.success){alert('✅ '+r.message);closeMod();loadSmallLedger()}
  else alert('❌ '+(r.error||'补录失败'));
}
async function smallAudit(id,act){
  const why=act=='abnormal'?(prompt('请填写异常原因（不合规凭证说明，留痕供审计）：')||'').trim():'';
  if(act=='abnormal'&&!why){alert('标记异常需填写原因');return}
  const r=await api(`/small-ledger/${id}/audit`,{method:'POST',body:JSON.stringify({action:act,remark:why})});
  if(r.success){alert('✅ '+r.message);loadSmallLedger()}
  else alert('❌ '+(r.error||'操作失败'));
}
async function smallDel(id){
  if(!confirm('确认删除该补录记录？'))return;
  const r=await api('/small-ledger/'+id,{method:'DELETE'});
  if(r.success){alert('已删除');loadSmallLedger()}
  else alert('❌ '+(r.error||'删除失败'));
}
async function fillSupSelects(){
  try{
    const sups=await api('/suppliers');
    const opts=sups.map(x=>`<option>${esc(x.name)}</option>`).join('');
    if(id('fLedgerSup'))id('fLedgerSup').innerHTML='<option value="">全部供应商</option>'+opts;
  }catch(e){}
}

(async function(){
  // V11.146: 地址失效自动恢复 — 旧隧道地址失效时, 自动从后端获取最新地址并跳转
  // (免费隧道地址会轮换, 旧链接打不开时用户不用手动找新链接)
  async function tryCurrent(){
    try{
      const r=await fetch('/api/public-url',{credentials:'include'});
      if(r.ok){
        const j=await r.json();
        if(j&&j.url&&j.url!==location.origin){
          const now=new URL(j.url);
          if(now.hostname!==location.hostname){
            // 当前地址已失效 → 跳转最新地址(保留登录态: 后端同一会话)
            location.href=j.url;
            return true;
          }
        }
      }
    }catch(e){}
    return false;
  }
  // V11.139: /me 失败自动重试(服务重启/隧道瞬断时避免误登出) — 5次重试, 间隔2-5秒
  // 免费隧道断线通常10-30秒恢复, 重试窗口拉长, 期间不跳登录页
  let r=null;
  for(let i=0;i<5;i++){
    try{r=await api('/me');break}catch(e){
      if(i<4)await new Promise(res=>setTimeout(res,2000+i*800));
    }
  }
  if(r){ME=r;showApp();initApp()}
  else{
    // V11.146: /me 全失败 → 先尝试自动跳转最新地址(可能是旧地址失效), 跳转成功则不再显示登录页
    if(await tryCurrent())return;
    try{r=await api('/me');if(r){ME=r;showApp();initApp();return}}catch(e){}
    showLogin();
  }
})();

// ============ V5 需求44: 全局搜索/系统设置/报表扩充/审批模块 ============
const GS_MENUS=[['工作台','dashboard'],['采购申请','prequests'],['采购订单','orders'],['审批中心','approvals'],['合同','contracts'],['入库','receivings'],['库存','inventory'],['出库','requisitions'],['付款','payments'],['供应商','suppliers'],['对账','settlements'],['开票','invoices'],['台账','ledger'],['报表','reports'],['飞书','feishu'],['系统设置','system']];
let gsTimer=null;
function globalSearch(q){
  clearTimeout(gsTimer);
  gsTimer=setTimeout(()=>{
    const box=id('gsBox');
    if(!q.trim()){box.innerHTML='<div style="padding:8px;color:#999">输入关键词搜索菜单/单据/档案</div>';return}
    const menus=GS_MENUS.filter(m=>m[0].includes(q)).slice(0,5);
    fetch('/api/search?q='+encodeURIComponent(q),{credentials:'include'}).then(r=>r.json()).then(d=>{
      let h='';
      if(menus.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">菜单</div>'+menus.map(m=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer" onclick="sw('${m[1]}');window.id('globalSearch').value=''">${esc(m[0])}</div>`).join('');
      if(d.orders&&d.orders.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">采购订单</div>'+d.orders.map(o=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('orders');window.id('globalSearch').value=''"><span>${esc(o.order_no)} ${esc(o.item_name)} ${esc(o.supplier)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('order',${o.id},'订单 ${esc(o.order_no)}')">🔍溯源</span></div>`).join('');
      if(d.requests&&d.requests.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">采购申请</div>'+d.requests.map(r=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('prequests');window.id('globalSearch').value=''"><span>${esc(r.req_no)} ${esc(r.purpose)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('request',${r.id},'申请 ${esc(r.req_no)}')">🔍溯源</span></div>`).join('');
      if(d.contracts&&d.contracts.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">合同</div>'+d.contracts.map(c=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('contracts');window.id('globalSearch').value=''"><span>${esc(c.contract_no)} ${esc(c.contract_name)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('contract',${c.id},'合同 ${esc(c.contract_no)}')">🔍溯源</span></div>`).join('');
      if(d.deliveries&&d.deliveries.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">送货单</div>'+d.deliveries.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer" onclick="sw('orders');window.id('globalSearch').value=''">${esc(x.delivery_no)} ${esc(x.item_name)} ${esc(x.supplier)}</div>`).join('');
      if(d.receivings&&d.receivings.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">入库单</div>'+d.receivings.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('receivings');window.id('globalSearch').value=''"><span>${esc(x.receive_no)} ${esc(x.item_name)} ${esc(x.supplier||'')}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('receiving',${x.id},'入库 ${esc(x.receive_no)}')">🔍溯源</span></div>`).join('');
      if(d.credits&&d.credits.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">挂账</div>'+d.credits.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('payments');window.id('globalSearch').value=''"><span>${esc(x.credit_no)} ${esc(x.supplier)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('credit',${x.id},'挂账 ${esc(x.credit_no)}')">🔍溯源</span></div>`).join('');
      if(d.payments&&d.payments.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">付款</div>'+d.payments.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('payments');window.id('globalSearch').value=''"><span>${esc(x.payment_no)} ${esc(x.supplier)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('payment',${x.id},'付款 ${esc(x.payment_no)}')">🔍溯源</span></div>`).join('');
      if(d.inventory&&d.inventory.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">库存</div>'+d.inventory.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('inventory');window.id('globalSearch').value=''"><span>${esc(x.item_name)} ${esc(x.warehouse)} ${esc(x.quantity)}${esc(x.unit||'')}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('inventory',${x.id},'库存 ${esc(x.item_name)}')">🔍溯源</span></div>`).join('');
      if(d.invoices&&d.invoices.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">发票</div>'+d.invoices.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('invoices');window.id('globalSearch').value=''"><span>${esc(x.invoice_no)} ${esc(x.supplier)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('invoice',${x.id},'发票 ${esc(x.invoice_no)}')">🔍溯源</span></div>`).join('');
      if(d.settlements&&d.settlements.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">对账</div>'+d.settlements.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer;display:flex;justify-content:space-between;gap:6px" onclick="sw('settlements');window.id('globalSearch').value=''"><span>${esc(x.settlement_no||x.settle_no)} ${esc(x.supplier)}</span><span style="color:#f5821f;font-size:9px" onclick="event.stopPropagation();showTrace('settlement',${x.id},'对账 ${esc(x.settlement_no||x.settle_no)}')">🔍溯源</span></div>`).join('');
      if(d.approvals&&d.approvals.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">审批</div>'+d.approvals.map(x=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer" onclick="sw('approvals');window.id('globalSearch').value=''">${esc(x.biz_type)}#${esc(x.biz_id)} ${esc(x.role)} ${esc(x.status)}</div>`).join('');
      if(d.suppliers&&d.suppliers.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">供应商</div>'+d.suppliers.map(s=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer" onclick="sw('suppliers');window.id('globalSearch').value=''">${esc(s.name)} ${esc(s.contact||'')}</div>`).join('');
      if(d.items&&d.items.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">物资档案</div>'+d.items.map(i=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer">${esc(i.name)} ${esc(i.spec||'')}</div>`).join('');
      if(d.users&&d.users.length)h+='<div style="padding:4px 8px;color:#999;font-weight:600">用户</div>'+d.users.map(u=>`<div class="gsItem" style="padding:4px 8px;cursor:pointer">${esc(u.name||u.username)} ${esc(u.role||'')}</div>`).join('');
      box.innerHTML=h||'<div style="padding:8px;color:#999">未找到相关结果</div>';
    }).catch(()=>{});
  },250);
}
async function showTrace(bt,bid,label){
  // V11.209 补充二: 全链路溯源档案弹窗 — 聚合基础信息/时间轴/审批/上下游/库存流水/附件
  if(__guardOpen('trace:'+bt+':'+bid))return;
  id('dmTitle').textContent='🔍 溯源档案 · '+(label||bt+'#'+bid);
  id('dmBody').innerHTML='<div class="loading">聚合全链路数据...</div>';
  id('dmFooter').innerHTML='';
  id('detailModal').classList.add('show');
  let d;
  try{d=await api(`/trace?t=${bt}&id=${bid}`)}catch(e){id('dmBody').innerHTML='<div style="color:#e74c3c">加载失败</div>';return}
  const s=d.self?.data||{};
  const fmt=v=>v==null||v===''?'—':esc(String(v));
  // 单号/物资/供应商 提取
  const _no=d.self?.no||s.order_no||s.req_no||s.contract_no||s.receive_no||s.req_no||s.plan_no||'';
  const _it=s.item_name||s.device_name||s.contract_name||s.purpose||'';
  const _sup=s.supplier||s.warehouse||'';
  const _timeline=(d.timeline||[]).sort((a,b)=>(a.t||'').localeCompare(b.t||''));
  const ap=d.approvals||[], fl=d.flows||[], logs=d.logs||[];
  const up=d.upstream||{}, dn=d.downstream||{};
  const _sec=t=>`<div style="font-size:10px;font-weight:700;color:#1a3a6b;margin:8px 0 3px;border-bottom:1px solid #e3ebf7;padding-bottom:2px">${t}</div>`;
  const _tbl=(heads,rows)=>rows&&rows.length?`<table class="tb" style="font-size:8.5px"><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`:'<div style="color:#aaa;font-size:8.5px">无</div>';
  let h=`<div style="font-size:9.5px;line-height:1.65;max-height:60vh;overflow:auto;padding-right:4px">`;
  // 1. 基础信息
  h+=_sec('① 基础信息');
  h+=`<div style="background:#f7fafd;border:1px solid #e3ebf7;border-radius:6px;padding:6px 8px">
    <div><b>${fmt(_it||_no||'—')}</b> ${_no?`<span class="tag" style="background:#1a3a6b;color:#fff">${fmt(_no)}</span>`:''}</div>
    <div style="color:#666;font-size:8.5px;margin-top:3px">${fmt(s.status||s.warehouse||'')} ｜ ${fmt(s.supplier||s.dept||'')} ｜ 创建: ${fmt(s.created_at||s.received_at||s.invoice_date||'')}${s.amount!==undefined?` ｜ 金额: ¥${fmt(s.amount)}`:''}${s.total_amount!==undefined?` ｜ 金额: ¥${fmt(s.total_amount)}`:''}</div></div>`;
  // 2. 时间轴
  h+=_sec('② 完整时间轴');
  h+=_timeline.length?_timeline.map(t=>`<div style="display:flex;gap:6px;font-size:8.5px;margin-bottom:2px"><span style="color:#888;min-width:110px">${fmt(t.t)}</span><span>${fmt(t.event)}</span></div>`).join(''):'<div style="color:#aaa;font-size:8.5px">无流转记录</div>';
  // 3. 审批记录
  h+=_sec('③ 审批记录');
  h+=_tbl(['级别','角色','审批人','状态','意见'],ap.map(a=>`<tr><td>${a.level_no||''}</td><td>${fmt(a.role)}</td><td>${fmt(a.approver||a.role)}</td><td>${a.status=='approved'?'<span style="color:#16a34a">✔ 通过</span>':a.status=='rejected'?'<span style="color:#dc2626">✘ 驳回</span>':fmt(a.status)}</td><td style="max-width:160px">${fmt(a.last_comment||a.comment||'')}</td></tr>`));
  // 4. 上下游
  h+=_sec('④ 上下游关联单据');
  if((up.requests||[]).length)h+=`<div style="font-size:8.5px;color:#2f6fed;margin-top:2px">▲ 上游-采购申请</div>`+_tbl(['单号','用途','状态'],up.requests.map(r=>`<tr><td>${fmt(r.req_no)}</td><td>${fmt(r.purpose)}</td><td>${fmt(r.status)}</td></tr>`));
  if((up.inquiries||[]).length)h+=`<div style="font-size:8.5px;color:#2f6fed">▲ 上游-三方询价</div>`+_tbl(['询价单','物料','状态'],up.inquiries.map(r=>`<tr><td>${fmt(r.inq_no)}</td><td>${fmt(r.item_name)}</td><td>${fmt(r.status)}</td></tr>`));
  if((up.contracts||[]).length)h+=`<div style="font-size:8.5px;color:#2f6fed">▲ 上游-合同</div>`+_tbl(['合同号','名称','金额','状态'],up.contracts.map(r=>`<tr><td>${fmt(r.contract_no)}</td><td>${fmt(r.contract_name)}</td><td>¥${fmt(r.amount)}</td><td>${fmt(r.status)}</td></tr>`));
  if((up.orders||[]).length)h+=`<div style="font-size:8.5px;color:#2f6fed">▲ 上游-采购订单</div>`+_tbl(['订单号','物料','供应商','金额','状态'],up.orders.map(r=>`<tr><td>${fmt(r.order_no)}</td><td>${fmt(r.item_name)}</td><td>${fmt(r.supplier)}</td><td>¥${fmt(r.total_amount)}</td><td>${fmt(r.status)}</td></tr>`));
  if((dn.receivings||[]).length)h+=`<div style="font-size:8.5px;color:#b45309">▼ 下游-入库单</div>`+_tbl(['入库单号','物料','数量','状态','时间'],dn.receivings.map(r=>`<tr><td>${fmt(r.receive_no)}</td><td>${fmt(r.item_name)}</td><td>${fmt(r.qualified_qty)}</td><td>${fmt(r.status)}</td><td>${fmt(r.received_at)}</td></tr>`));
  if((dn.requisitions||[]).length)h+=`<div style="font-size:8.5px;color:#b45309">▼ 下游-出库单</div>`+_tbl(['出库单号','物料','数量','部门','状态'],dn.requisitions.map(r=>`<tr><td>${fmt(r.req_no)}</td><td>${fmt(r.item_name)}</td><td>${fmt(r.quantity)}</td><td>${fmt(r.dept)}</td><td>${fmt(r.status)}</td></tr>`));
  if((dn.returns||[]).length)h+=`<div style="font-size:8.5px;color:#b45309">▼ 下游-退库单</div>`+_tbl(['退库单号','物料','数量','状态'],dn.returns.map(r=>`<tr><td>${fmt(r.return_no)}</td><td>${fmt(r.item_name)}</td><td>${fmt(r.quantity)}</td><td>${fmt(r.status)}</td></tr>`));
  if((dn.payments||[]).length)h+=`<div style="font-size:8.5px;color:#b45309">▼ 下游-付款</div>`+_tbl(['付款单','供应商','金额','状态'],dn.payments.map(r=>`<tr><td>${fmt(r.payment_no)}</td><td>${fmt(r.supplier)}</td><td>¥${fmt(r.amount)}</td><td>${fmt(r.status)}</td></tr>`));
  if((dn.invoices||[]).length)h+=`<div style="font-size:8.5px;color:#b45309">▼ 下游-发票</div>`+_tbl(['发票号','供应商','金额','状态','日期'],dn.invoices.map(r=>`<tr><td>${fmt(r.invoice_no)}</td><td>${fmt(r.supplier)}</td><td>¥${fmt(r.amount)}</td><td>${fmt(r.status)}</td><td>${fmt(r.invoice_date)}</td></tr>`));
  if((dn.repairs||[]).length)h+=`<div style="font-size:8.5px;color:#b45309">▼ 下游-维修采购</div>`+_tbl(['计划号','设备','状态'],dn.repairs.map(r=>`<tr><td>${fmt(r.plan_no)}</td><td>${fmt(r.device_name)}</td><td>${fmt(r.status)}</td></tr>`));
  if(!(up.requests||[]).length&&!(up.inquiries||[]).length&&!(up.contracts||[]).length&&!(up.orders||[]).length&&!(dn.receivings||[]).length&&!(dn.requisitions||[]).length&&!(dn.returns||[]).length&&!(dn.payments||[]).length&&!(dn.invoices||[]).length&&!(dn.repairs||[]).length)h+='<div style="color:#aaa;font-size:8.5px">无关联单据</div>';
  // 5. 库存流水
  h+=_sec('⑤ 库存变动流水');
  h+=_tbl(['类型','单号','数量','结存','操作人','时间'],fl.map(f=>`<tr><td>${fmt(f.flow_type)}</td><td>${fmt(f.doc_no)}</td><td style="color:${(f.qty||0)>=0?'#16a34a':'#dc2626'}">${f.qty>0?'+':''}${fmt(f.qty)}</td><td>${fmt(f.balance_after)}</td><td>${fmt(f.operator)}</td><td>${fmt(f.created_at)}</td></tr>`));
  // 6. 附件
  if((d.attachments||[]).length){h+=_sec('⑥ 附件');h+=(d.attachments||[]).map(a=>`<a href="${a}" target="_blank" style="font-size:8.5px;color:#2f6fed;margin-right:6px">📎 附件</a>`).join('')}
  h+='</div>';
  id('dmBody').innerHTML=h;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">关闭</button>
    <button class="btn btn-p btn-sm" onclick="traceExport('${bt}',${bid})">⬇️ 导出溯源档案</button>`;
}
function traceExport(bt,bid){
  // 导出溯源档案: 打印友好格式(浏览器打印→PDF)
  const box=id('dmBody');
  const w=window.open('','_blank');
  if(!w){alert('请允许弹窗以导出');return}
  const src=box.innerHTML;
  w.document.write(`<html><head><title>溯源档案</title><style>body{font-family:system-ui;font-size:12px;padding:20px;line-height:1.6}table{border-collapse:collapse;width:100%;margin:4px 0}td,th{border:1px solid #ccc;padding:3px 6px;font-size:11px}th{background:#f0f4fa}.tag{background:#1a3a6b;color:#fff;padding:1px 6px;border-radius:3px;font-size:10px}</style></head><body>${src}</body></html>`);
  w.document.close();
  w.focus(); w.print();
}
// V11.209 补充二: 溯源检索弹窗(报表中心/系统中心入口共用; 输入关键词→结果列表→点🔍开溯源档案)
async function showTraceSearch(){
  if(__guardOpen('trace:search'))return;
  id('dmTitle').textContent='🔍 全链路溯源检索';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:6px">模糊检索 物料名称/规格/供应商/单号/发票号/部门/提报人，命中后点「🔍溯源」查看该对象完整全链路档案（时间轴+审批+上下游+库存流水），可导出 Excel/PDF。</div>
    <div style="display:flex;gap:4px"><input class="fc" id="traceKw" placeholder="输入关键词，如: 彩钢板 / CG-2026 / 恒健 / 轴承" style="flex:1" onkeydown="if(event.key==='Enter')doTraceSearch()">
    <button class="btn btn-p btn-sm" onclick="doTraceSearch()">🔍 检索</button></div>
    <div id="traceRes" style="margin-top:8px;font-size:9.5px"></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
  setTimeout(()=>{const i=id('traceKw');i&&i.focus()},200);
}
async function doTraceSearch(){
  const q=id('traceKw').value.trim();
  const box=id('traceRes');
  if(!q){box.innerHTML='<div style="color:#999">请输入关键词</div>';return}
  box.innerHTML='<div class="loading">检索中...</div>';
  const d=await api('/search?q='+encodeURIComponent(q)).catch(()=>({}));
  const rows=(bt,list,label,noFn)=>list.map(x=>{const no=noFn(x);return `<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 6px;border-bottom:1px solid #f0f4fa">
    <span>${label} <b>${esc(no)}</b> ${esc(x.item_name||x.purpose||x.contract_name||x.supplier||x.warehouse||x.name||x.role||'')}</span>
    <button class="lnk" style="color:#f5821f" onclick="showTrace('${bt}',${x.id},'${label} ${esc(no).replace(/'/g,'')}')">🔍溯源</button></div>`}).join('');
  let h='';
  if((d.orders||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📋 采购订单</div>`+rows('order',d.orders,'',o=>o.order_no);
  if((d.requests||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📝 采购申请</div>`+rows('request',d.requests,'',r=>r.req_no);
  if((d.contracts||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📄 合同</div>`+rows('contract',d.contracts,'',c=>c.contract_no);
  if((d.deliveries||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">🚚 送货单</div>`+rows('receiving',d.deliveries,'',x=>x.delivery_no);
  if((d.receivings||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📦 入库单</div>`+rows('receiving',d.receivings,'',x=>x.receive_no);
  if((d.credits||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📑 挂账</div>`+rows('credit',d.credits,'',x=>x.credit_no);
  if((d.payments||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">💰 付款</div>`+rows('payment',d.payments,'',x=>x.payment_no);
  if((d.inventory||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📦 库存</div>`+rows('inventory',d.inventory,'',x=>x.item_name);
  if((d.invoices||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">🧾 发票</div>`+rows('invoice',d.invoices,'',x=>x.invoice_no);
  if((d.settlements||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">📊 对账</div>`+rows('settlement',d.settlements,'',x=>x.settlement_no||x.settle_no);
  if((d.suppliers||[]).length)h+=`<div style="font-weight:600;color:#1a3a6b;margin-top:4px">🏢 供应商</div>`+rows('inventory',d.suppliers,'',x=>x.name);
  if(!h)h='<div style="color:#999;padding:8px">未找到相关单据，换个关键词试试（支持单号片段/物料名/供应商名）</div>';
  box.innerHTML=`<div style="color:#666;font-size:8.5px;margin-bottom:4px">命中: ${q}</div>`+h;
}
async function loadSystem(){
  try{
    const s=await api('/settings');
    id('fCompName').value=s.company_name||'';id('fCompAddr').value=s.company_address||'';
    id('fCompContact').value=s.company_contact||'';id('fCompPhone').value=s.company_phone||'';
    if(id('secVersion'))id('secVersion').value=s.version||'';
    if(id('secDb'))id('secDb').value=(s.db_status=='ok')?'✅ 正常':'⚠️ 异常';
    if(id('secBackup'))id('secBackup').value=s.last_backup?('✅ '+s.last_backup):'尚未备份';
    if(id('writeLockChk'))id('writeLockChk').checked=(s.write_lock!='0');
    // V11.159: 平台对接与技术信息卡片
    if(id('techVersion'))id('techVersion').value=s.version||'';
    if(id('techDb'))id('techDb').value=(s.db_status=='ok')?'✅ 正常':'⚠️ 异常';
    if(id('techBackup'))id('techBackup').value=s.last_backup?('✅ '+s.last_backup):'尚未备份';
    if(id('techPubUrl')){try{const pu=await api('/public-url',{noCache:true});id('techPubUrl').value=(pu&&pu.url)?pu.url:'(未获取到公网地址, 检查隧道)'}catch(e){id('techPubUrl').value='(未获取到公网地址)'}}
  }catch(e){}
  loadTpls();loadSysLogs();loadSecUsers();loadConfigUsers();loadApprConfigCheck();loadApprovalFlowEdit();loadEmgFlowCfg();
  // V11.224 模块三: 税率参数配置
  loadTaxCfg();
  // V11.196: 公告管理(管理员/获授权用户可见)
  loadNoticeMgmt();
  // V11.27: 预录签名板初始化+状态加载
  setTimeout(()=>{initSigPad2();loadSigInfo()},200);
}
// ================= V11.196 公告管理 =================
async function loadNoticeMgmt(){
  const card=id('noticeMgrCard');
  if(!card)return;
  // 权限: 后端/manage 403 拦截; 前端仅 管理员/获授权 显示卡片
  const pubNow=await api('/settings').then(s=>s.notice_publishers||'').catch(()=>'');
  const allowed=(ME.role=='系统管理员')||(pubNow.split(',').map(x=>x.trim()).includes(ME.name));
  card.style.display=allowed?'':'none';
  if(!allowed)return;
  loadNoticeList();
  loadNoticePubUsers(pubNow);
  loadNoticeLogs();
}
async function loadNoticeList(){
  const box=id('noticeListBox');if(!box)return;
  try{
    const rows=await api('/notices/manage',{noCache:true});
    window._NT_MGMT=rows||[];
    if(!rows.length){box.innerHTML='<div style="color:#999">暂无公告 — 点击右上角「➕ 新建公告」发布第一条</div>';return}
    box.innerHTML='<table class="tb" style="font-size:9px"><thead><tr><th>ID</th><th>标题</th><th>状态</th><th>范围</th><th>置顶</th><th>生效</th><th>失效</th><th>发布人/时间</th><th>操作</th></tr></thead><tbody>'+rows.map(n=>{
      const scopeTxt=n.scope=='all'?'全员':(n.scope||'').startsWith('roles:')?('角色:'+n.scope.split(':')[1]):(n.scope||'').startsWith('users:')?('指定:'+n.scope.split(':')[1]):n.scope;
      const stColor=n.status=='已发布'?'#2e7d32':n.status=='草稿'?'#b7791f':'#999';
      return `<tr>
        <td>${n.id}</td>
        <td style="max-width:180px"><b>${esc(n.title)}</b></td>
        <td><span style="color:${stColor};font-weight:600">${n.status}</span></td>
        <td>${esc(scopeTxt)}</td>
        <td>${n.pinned?'<span style="color:#ff5b4d">📌</span>':''}</td>
        <td>${esc((n.effective_at||'立即').slice(0,19))}</td>
        <td>${esc(n.expire_at?(n.expire_at).slice(0,19):'永久')}</td>
        <td>${esc(n.publisher||'')}<br><span style="color:#aaa;font-size:7px">${esc((n.publish_at||n.created_at||'').slice(0,19))}</span></td>
        <td style="white-space:nowrap">
          <button class="lnk" onclick="showNoticeForm(${n.id})">✏️编辑</button>
          ${n.status=='已发布'?`<button class="lnk" style="color:#e67e22" onclick="noticeAct(${n.id},'revoke')">撤销</button>`:''}
          ${n.status!='已发布'?`<button class="lnk" style="color:#16a34a" onclick="showNoticeForm(${n.id},true)">发布</button>`:''}
          <button class="lnk" style="color:#b7791f" onclick="noticeAct(${n.id},'pin')">${n.pinned?'取消置顶':'置顶'}</button>
          <button class="lnk" style="color:var(--d)" onclick="noticeAct(${n.id},'delete')">删除</button>
        </td></tr>`}).join('')+'</tbody></table>';
  }catch(e){box.innerHTML='<div style="color:#e74c3c">'+(e.error||e.message||'加载失败')+'</div>'}
}
async function loadNoticePubUsers(cur){
  const sel=id('ntPubUsers');if(!sel)return;
  try{
    const us=await api('/users');
    const curList=(cur||'').split(',').map(x=>x.trim()).filter(Boolean);
    sel.innerHTML=us.filter(u=>u.is_active==1&&u.role!='系统管理员').map(u=>`<option value="${esc(u.name)}" ${curList.includes(u.name)?'selected':''}>${esc(u.name)}(${esc(u.role)})</option>`).join('')||'<option value="">无可授权用户</option>';
  }catch(e){}
}
async function saveNoticePublishers(){
  const sel=id('ntPubUsers');
  const names=[...sel.selectedOptions].map(o=>o.value);
  const r=await api('/settings/notice-publishers',{method:'POST',body:JSON.stringify({publishers:names.join(',')})});
  if(r.success){toast('✅ 公告发布授权已保存');loadNoticeMgmt()}
  else alert(r.error||'保存失败');
}
function showNoticeForm(id,doPublish){
  if(__guardOpen('nf'+id))return;
  const n=id?_NT_MGMT.find(x=>x.id===id):null;
  window._ntEditId=id||0;window._ntDoPub=!!doPublish;
  // 富文本编辑器: 内容区 + 图片上传按钮(插入 /uploads/ 图片标签)
  showDetail((doPublish&&n)?`🚀 发布公告确认`:'📢 '+((n?'修改':'新建')+'公告'),
    `<div style="font-size:11px;line-height:1.8">
      ${doPublish&&n?`<p style="background:#fff8e1;border:1px solid #f0d675;padding:6px 8px;border-radius:4px;font-size:10px">确认发布「<b>${esc(n.title)}</b>」？发布后立即在工作台对所有可见员工展示。</p>`:''}
      <div class="fg"><label class="fl2">标题 *</label><input class="fc" id="ntTitle" value="${esc(n?.title||'')}" placeholder="公告标题"></div>
      <div class="fg"><label class="fl2">发布范围 *</label><select class="fc" id="ntScope" onchange="ntScopeTip()">
        <option value="all" ${n?.scope=='all'||!n?'selected':''}>全员可见</option>
        <option value="roles:分管领导,系统管理员" ${n?.scope=='roles:分管领导,系统管理员'?'selected':''}>仅领导层(分管领导/管理员)</option>
        <option value="roles:采购员,财务" ${n?.scope=='roles:采购员,财务'?'selected':''}>仅采购员+财务</option>
        <option value="users:" ${(n?.scope||'').startsWith('users:')?'selected':''}>指定员工(下方填名字,逗号分隔)</option>
      </select></div>
      <div class="fg" id="ntScopeUsersBox" style="display:${(n?.scope||'').startsWith('users:')?'flex':'none'}"><label class="fl2">指定员工</label><input class="fc" id="ntScopeUsers" value="${esc((n?.scope||'').startsWith('users:')?n.scope.split(':')[1]:'')}" placeholder="如: 温丽,穆娇,邢果"></div>
      <div class="fr">
        <div class="fg"><label class="fl2">生效时间</label><input class="fc" type="datetime-local" step="1" id="ntEff" value="${ntToLocal(n?.effective_at)}"></div>
        <div class="fg"><label class="fl2">失效时间(空=永久)</label><input class="fc" type="datetime-local" step="1" id="ntExp" value="${ntToLocal(n?.expire_at)}"></div>
      </div>
      <div class="fg"><label class="fl2" style="align-self:flex-start">公告内容</label>
        <div style="flex:3"><textarea id="ntContent" rows="6" style="width:100%;font-size:11px;padding:6px;border:1px solid var(--b);border-radius:4px;line-height:1.6" placeholder="公告正文（支持换行；图片请点下方按钮插入）">${esc(n?.content||'')}</textarea>
        <div style="display:flex;gap:6px;align-items:center;margin-top:4px;font-size:9px;color:#666">
          <label style="cursor:pointer;background:#f0f4fa;padding:3px 8px;border-radius:4px">🖼️ 插入图片<input type="file" accept="image/*" multiple style="display:none" onchange="ntUpImg(this)"></label>
          <span id="ntImgHint"></span>
          <span style="margin-left:auto"><label style="display:flex;align-items:center;gap:4px;cursor:pointer"><input type="checkbox" id="ntPinned" ${n?.pinned?'checked':''}> 📌 置顶展示</label></span>
        </div></div>
      </div>
    </div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="ntSave(false)">💾 存草稿</button><button class="btn btn-p" style="background:#16a34a;border-color:#16a34a" onclick="ntSave(true)">${doPublish?'🚀 确认发布':'🚀 保存并发布'}</button>`);
}
function ntToLocal(s){
  if(!s)return '';
  let t=String(s).replace(' ','T');
  if(t.length<=10)t+='T00:00';
  return t.slice(0,19);
}
function ntScopeTip(){
  const box=id('ntScopeUsersBox');if(box)box.style.display=(id('ntScope').value.startsWith('users:'))?'flex':'none';
}
async function ntUpImg(inp){
  const files=[...inp.files];if(!files.length)return;
  const ta=id('ntContent');
  for(const f of files){
    const fd=new FormData();fd.append('file',f);
    try{
      const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
      if(up.file_path){
        ta.value+=(ta.value?'\n':'')+`[图:${up.file_path}]`;
        id('ntImgHint').textContent='✅ 已插入图片';
      }else alert('上传失败: '+(up.error||''));
    }catch(e){alert('上传失败: '+e.message)}
  }
  inp.value='';
}
async function ntSave(publish){
  const title=(id('ntTitle')?.value||'').trim();
  if(!title){alert('请填写公告标题');return}
  let scope=id('ntScope').value;
  if(scope.startsWith('users:')){
    const us=(id('ntScopeUsers')?.value||'').trim();
    if(!us){alert('请填写指定员工姓名(逗号分隔)');return}
    scope='users:'+us;
  }
  const raw=id('ntContent')?.value||'';
  // 把 [图:文件名] 占位符转成 <img> 标签(图片展示); 其余纯文本转段落
  const content=raw.replace(/\[图:([^\]]+)\]/g,(m,f)=>`<img src="/uploads/${esc(f)}" style="max-width:100%;max-height:320px;border-radius:4px;margin:4px 0;display:block" onerror="this.outerHTML='<span style=color:#c0392b>⚠️ 图片缺失:${esc(f)}</span>'">`).split('\n').map(p=>p.trim()?`<p>${esc(p)}</p>`:'').join('');
  const eff=(id('ntEff')?.value||'').replace('T',' ');
  const exp=(id('ntExp')?.value||'').replace('T',' ');
  const body={id:window._ntEditId||0,title,scope,pinned:id('ntPinned')?.checked?1:0,content,effective_at:eff,expire_at:exp,publish:publish||window._ntDoPub};
  const r=await api('/notices/manage',{method:'POST',body:JSON.stringify(body)});
  if(r.success){toast('✅ '+r.message);closeMod();loadNoticeList();loadNoticeLogs();loadNotices&&loadNotices()}
  else alert(r.error||'保存失败');
}
async function noticeAct(id,act){
  const cf=act=='delete'?confirm('确认删除该公告？操作不可恢复。'):act=='revoke'?confirm('确认撤销该公告？撤销后员工将看不到。'):true;
  if(!cf)return;
  const r=await api(`/notices/manage/${id}/${act}`,{method:'POST',body:'{}'});
  if(r.success){toast('✅ '+r.message);loadNoticeList();loadNoticeLogs();loadNotices&&loadNotices()}
  else alert(r.error||'操作失败');
}
async function loadNoticeLogs(){
  const box=id('noticeLogsBox');if(!box)return;
  try{
    const rows=await api('/notices/logs',{noCache:true});
    box.innerHTML=rows.length?rows.map(l=>`<div>${esc(l.created_at)} ｜ <b>${esc(l.operator)}</b> ${esc(l.action)}《${esc(l.title)}》 ${l.detail?('｜ '+esc(l.detail)):''}</div>`).join('')||'<div style="color:#999">暂无操作记录</div>':'<div style="color:#999">暂无操作记录</div>';
  }catch(e){box.innerHTML=''}
}
async function fixPartialOrders(){
  // V11.230: 一键修正"已入库但还有未验收余量"的订单(部分入库卡死修复)
  const box=id('fixOrderBox');if(!box)return;
  box.innerHTML='<div class="loading">检查中...</div>';
  try{
    const r=await api('/admin/fix-partial-orders',{method:'POST',body:'{}'});
    if(r&&r.success){
      if(r.count>0){
        box.innerHTML=`<div style="color:#16a34a">✅ 已修正 ${r.count} 个订单为"部分到货，待继续验收"，可继续分批入库：</div>
          <table class="tb" style="font-size:9px;margin-top:4px"><thead><tr><th>订单号</th><th>订单数量</th><th>已入库</th><th>待入库剩余</th></tr></thead><tbody>
          ${(r.fixed||[]).map(f=>`<tr><td><b>${esc(f.order_no)}</b></td><td>${f.order_total}</td><td>${f.accepted}</td><td style="color:#e65100"><b>${f.pending}</b></td></tr>`).join('')}
          </tbody></table>`;
      }else{
        box.innerHTML='<div style="color:#16a34a">✅ 检查完成：没有需要修正的订单（所有"已入库"订单均已全部到货）</div>';
      }
      loadOrders&&loadOrders();
    }else box.innerHTML='<div style="color:#c0392b">⚠️ '+(r&&r.error?esc(r.error):'操作失败')+'</div>';
  }catch(e){box.innerHTML='<div style="color:#c0392b">⚠️ 操作异常</div>'}
}
async function loadApprConfigCheck(){
  // V5.0: 审批人配置检查 — 每级角色审批人是否有效/绑定通讯录
  try{
    const d=await api('/approval-config/check');
    const roles=d.roles||[];const flows=d.flows||[];
    // 角色汇总卡
    let h='<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">'+
      roles.map(r=>{
        const ok=r.active>0&&r.dingtalk_bound>0;
        return `<div style="border:1px solid ${ok?'#27ae60':'#e74c3c'};border-radius:6px;padding:4px 8px;background:${ok?'#f0fff4':'#fff5f5'}">
          <b>${esc(r.role)}</b><br><span style="font-size:8px;color:#666">有效${r.active}/${r.total}人 · 钉钉绑定${r.dingtalk_bound} · 飞书绑定${r.feishu_bound}</span>
          ${ok?'':'<div style="color:#e74c3c;font-size:8px;font-weight:600">⚠ 未就绪</div>'}</div>`;
      }).join('')+'</div>';
    // 审批链明细(按单据类型分组)
    const byBiz={};
    flows.forEach(f=>{(byBiz[f.biz_type]=byBiz[f.biz_type]||[]).push(f)});
    const BIZ_N={purchase_request:'采购申请',inquiry_approval:'三方询价',purchase_order:'采购订单',contract:'合同',credit:'挂账',payment:'付款',receiving:'入库',requisition:'出库',return_request:'退库',collect_accept:'集体验收',repair_plan:'维修采购'};
    h+='<table class="tb" style="font-size:8px"><thead><tr><th>单据类型</th><th>金额区间</th><th>审批角色</th><th>配置审批人</th><th>钉钉绑定</th><th>飞书绑定</th><th>状态</th></tr></thead><tbody>';
    Object.keys(byBiz).forEach(bt=>{
      byBiz[bt].forEach(f=>{
        const okDt=f.config_ok_dt,okFs=f.config_ok_fs;
        const st=okDt&&okFs?'<span style="color:#27ae60">✅ 就绪</span>':okDt?'<span style="color:#b08900">⚠ 飞书未就绪</span>':okFs?'<span style="color:#b08900">⚠ 钉钉未就绪</span>':'<span style="color:#e74c3c">❌ 未就绪</span>';
        h+=`<tr><td><b>${BIZ_N[bt]||bt}</b>${f.level_no>1?` L${f.level_no}`:''}</td>
          <td>¥${f.min_amount}~${f.max_amount>=9999999?'∞':('¥'+f.max_amount)}</td>
          <td>${esc(f.role)}</td><td>${f.approver?`<b style="color:var(--s)">${esc(f.approver)}</b>`:'<span style="color:#888">按角色自动</span>'}</td>
          <td>${f.dingtalk_bound.length?'<span style="color:#27ae60">'+esc(f.dingtalk_bound.join('、'))+'</span>':'<span style="color:#e74c3c">未绑定</span>'}</td>
          <td>${f.feishu_bound.length?'<span style="color:#27ae60">'+esc(f.feishu_bound.join('、'))+'</span>':'<span style="color:#e74c3c">未绑定</span>'}</td>
          <td>${st}</td></tr>`;
      });
    });
    h+='</tbody></table>';
    id('apprCfgBox').innerHTML=h;
  }catch(e){id('apprCfgBox').innerHTML='<div style="color:#e74c3c">检查失败: '+esc(e.message||e)+'</div>'}
}
let AF_CACHE={}, AF_USERS=[];
async function loadApprovalFlowEdit(){
  // 审批流设置: 加载当前单据类型的审批链到编辑表格
  if(!AF_CACHE.length)AF_CACHE=await api('/approval-flow');
  if(!AF_USERS.length){
    const us=await api('/users');
    AF_USERS=us.filter(u=>u.is_active==1).map(u=>({username:u.username,name:u.name||u.username,role:u.role}));
  }
  const bt=id('afBizType').value;
  const lvls=AF_CACHE.filter(x=>x.biz_type===bt).sort((a,b)=>a.level_no-b.level_no);
  const box=id('afLevelsBox');
  if(!lvls.length){box.innerHTML='<div style="color:#999">该类型暂无审批配置</div>';return}
  box.innerHTML=lvls.map(l=>afRowHtml(l)).join('');
}
function afUserOptions(selName){
  // 审批人下拉: 全部有效用户, 按角色分组
  const groups={};
  AF_USERS.forEach(u=>{(groups[u.role]=groups[u.role]||[]).push(u)});
  let h='<option value="">按角色自动</option>';
  Object.keys(groups).forEach(g=>{
    h+=`<optgroup label="${esc(g)}">`+groups[g].map(u=>{
      const v=u.username;
      const t=(u.name===u.username?u.name:(u.name+'('+u.username+')'));
      return `<option value="${esc(v)}" ${v===selName?'selected':''}>${esc(t)}</option>`;
    }).join('')+'</optgroup>';
  });
  return h;
}
function afRowHtml(l){
  // V11.207: 角色列表扩展(库管员/采购员等) — 库管审核节点配'库管员'角色, 审批人可指定到人
  const roles=['部门负责人','库管员','采购员','财务','分管领导','总经理'];
  return `<div class="af-row" style="display:flex;gap:6px;align-items:center;margin-bottom:4px;flex-wrap:wrap">
    <input class="fc" style="width:80px" type="number" placeholder="金额≥" value="${l.min_amount}" onchange="afCheckRows()">
    <span style="color:#888">元 ~</span>
    <input class="fc" style="width:90px" type="number" placeholder="金额<" value="${l.max_amount>=9999999?'':l.max_amount}" onchange="afCheckRows()">
    <span style="color:#888">元 角色</span>
    <select class="fc" style="width:100px" onchange="afRoleChanged(this)">${roles.map(r=>`<option ${r===l.role?'selected':''}>${r}</option>`).join('')}</select>
    <select class="fc" style="width:140px">${afUserOptions(l.approver||'')}</select>
    <button class="btn btn-o btn-sm" onclick="this.closest('.af-row').remove()">✕</button>
    <span style="color:#bbb;font-size:8px">第${l.level_no}级</span>
  </div>`;
}
function afRoleChanged(sel){
  // 角色切换时: 若当前审批人为空且该角色只有1个有效用户, 自动选中
  const row=sel.closest('.af-row');
  const userSel=row.querySelectorAll('select')[1];
  if(userSel.value)return;
  const role=sel.value;
  const cand=AF_USERS.filter(u=>u.role===role);
  if(cand.length===1)userSel.value=cand[0].username;
}
// ================= V11.329 应急采购审批流配置（独立配置页） =================
let EMG_FLOW=null;
async function loadEmgFlowCfg(){
  const box=id('emgFlowBox'); if(!box)return;
  box.innerHTML='<div class="loading">加载中...</div>';
  let d=null; try{ d=await api('/emergency/flow-config',{noCache:true}); }catch(e){}
  if(!d||!d.chains){ box.innerHTML='<div style="color:#e74c3c;font-size:9px">加载失败：需要系统管理员/领导权限</div>'; return; }
  EMG_FLOW=d;
  const L=d.limits||{}, cv=d.convert||{};
  const num=(i,v,w)=>`<input class="fc" id="${i}" type="number" value="${v}" style="width:${w}px">`;
  let h=`<div style="background:#f7f8fa;border:1px solid var(--b);border-radius:6px;padding:6px 8px;margin-bottom:6px">
      <b>金额阈值与参数</b>　金额档A ${num('emgLmtA',L.emg_limit_a,80)} 元（≤A 临时审批只需1级；A~B 增加事业部领导）
      　应急上限B ${num('emgLmtB',L.emg_limit_b,90)} 元（＞B 禁用应急通道）
      　月度频次N ${num('emgLmtN',L.emg_month_freq,55)} 次（同项目月度预警线）
      　价格异常 ${num('emgLmtP',L.emg_price_dev,55)} %（超基准强制填说明）
      　补资料时限 ${num('emgLmtD',L.emg_promise_days,55)} 个工作日（超时锁单）
    </div>
    <div style="background:#fff8e1;border:1px solid #f0d9a0;border-radius:6px;padding:6px 8px;margin-bottom:6px">
      <label style="font-size:9.5px"><input type="checkbox" id="emgCvNeed" ${cv.need=='1'?'checked':''}> <b>启用「转正审批」节点</b>（财务复核通过 → 转正审批 → 采购专员转正闭环；不启用则财务复核通过后直接待转正）</label><br>
      <span style="font-size:9.5px">转正审批角色 <select class="fc" id="emgCvRole" style="width:110px">${(d.roles||[]).map(r=>`<option ${r==cv.role?'selected':''}>${r}</option>`).join('')}</select>
      　审批人 <select class="fc" id="emgCvApprover" style="width:190px">${emgUserOpts(cv.approver)}</select></span>
    </div>`;
  (d.chain_labels||[]).forEach(cl=>{
    const ch=(d.chains||{})[cl.biz_type]||{levels:[]};
    h+=`<div style="margin-top:8px;border-top:1px dashed var(--b);padding-top:5px">
      <div style="font-size:10px;font-weight:700;color:#334">${esc(cl.label)}</div>
      <div id="emgLv_${cl.biz_type}">${(ch.levels||[]).map(l=>emgFlowRow(l)).join('')||'<div style="color:#999;font-size:9px">未配置（该节点不启用）</div>'}</div>
      <button class="btn btn-o btn-sm" style="margin-top:3px" onclick="emgFlowAdd('${cl.biz_type}')">+ 添加该节点审批级</button></div>`;
  });
  box.innerHTML=h;
}
function emgUserOpts(sel){
  let h='<option value="">按角色自动找在职用户</option>';
  ((EMG_FLOW&&EMG_FLOW.users)||[]).forEach(u=>{h+=`<option value="${esc(u.username)}" ${u.username==sel?'selected':''}>${esc(u.name)}（${esc(u.username)}·${esc(u.role)}）</option>`});
  return h;
}
function emgFlowRow(l){
  const roles=((EMG_FLOW&&EMG_FLOW.roles)||['部门负责人','库管员','采购员','财务','分管领导','总经理']);
  return `<div class="emg-af" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:3px">
    <span style="font-size:9px;color:#888">金额</span><input class="fc" style="width:80px" type="number" data-k="min" value="${l.min_amount||0}">
    <span style="font-size:9px;color:#888">~</span><input class="fc" style="width:90px" type="number" data-k="max" value="${(l.max_amount>=9999999?'':l.max_amount)}">
    <span style="font-size:9px;color:#888">元 角色</span>
    <select class="fc" style="width:105px" data-k="role">${roles.map(r=>`<option ${r==l.role?'selected':''}>${r}</option>`).join('')}</select>
    <select class="fc" style="width:190px" data-k="approver">${emgUserOpts(l.approver||'')}</select>
    <input class="fc" style="width:150px" data-k="label" value="${esc(l.label||'')}" placeholder="节点名称">
    <button class="btn btn-o btn-sm" onclick="this.closest('.emg-af').remove()">✕</button>
    <span style="color:#bbb;font-size:8px">第${l.level_no}级</span></div>`;
}
function emgFlowAdd(bt){
  const box=id('emgLv_'+bt); if(!box)return;
  const lv=box.querySelectorAll('.emg-af').length+1;
  if(box.querySelector('div[style*="999"]')||box.innerText.indexOf('未配置')>=0)box.innerHTML='';
  box.insertAdjacentHTML('beforeend',emgFlowRow({level_no:lv,min_amount:0,max_amount:'',role:'部门负责人',approver:'',label:'第'+lv+'级'}));
}
async function emgSaveFlow(){
  if(!EMG_FLOW)return;
  const chains={};
  ((EMG_FLOW.chain_labels)||[]).forEach(cl=>{
    const rows=[...(id('emgLv_'+cl.biz_type)||document.createElement('div')).querySelectorAll('.emg-af')];
    chains[cl.biz_type]={levels:rows.map((r,i)=>{
      const g=k=>{const e=r.querySelector('[data-k="'+k+'"]');return e?e.value:''};
      return {level_no:i+1,min_amount:parseFloat(g('min')||'0')||0,max_amount:parseFloat(g('max')||'')||(g('max')===''?999999999:parseFloat(g('max'))),
              role:g('role')||'部门负责人',approver:g('approver'),label:g('label')||('第'+(i+1)+'级')};
    })};
  });
  const body={limits:{emg_limit_a:parseFloat((id('emgLmtA')||{}).value||'5000'),emg_limit_b:parseFloat((id('emgLmtB')||{}).value||'20000'),
                      emg_month_freq:parseInt((id('emgLmtN')||{}).value||'3',10),emg_price_dev:parseFloat((id('emgLmtP')||{}).value||'20'),
                      emg_promise_days:parseInt((id('emgLmtD')||{}).value||'3',10)},
              chains:chains,
              convert:{need:((id('emgCvNeed')||{}).checked?'1':'0'),role:(id('emgCvRole')||{}).value||'分管领导',approver:(id('emgCvApprover')||{}).value||''}};
  const m=id('emgFlowMsg'); if(m)m.textContent='保存中...';
  const r=await api('/emergency/flow-config',{method:'POST',body:JSON.stringify(body)});
  if(r.success){ if(m)m.textContent='✅ '+r.message; loadEmgFlowCfg(); }else{ if(m)m.textContent='⛔ '+(r.error||'保存失败') }
}
// ================= V11.224 模块三: 税率参数配置 =================
let _TAX_CFG=[];
async function loadTaxCfg(){
  const box=id('taxCfgWrap');if(!box)return;
  try{
    const d=await api('/tax-config',{noCache:true});
    _TAX_CFG=d.rows||[];
  }catch(e){_TAX_CFG=[]}
  if(!_TAX_CFG.length){box.innerHTML='<div style="color:#999">暂无税率配置（系统兜底13%默认生效）— 点「➕ 添加一条」配置供应商/品类/单据类型税率</div>';return}
  const scopeTxt={'supplier':'🏢 按供应商','category':'📦 按品类','doc_type':'📋 按单据类型','system':'⚙️ 系统兜底'};
  box.innerHTML='<table class="tb" style="font-size:9px"><thead><tr><th>优先级</th><th>范围</th><th>匹配对象</th><th>税率%</th><th>纳税人身份</th><th>备注</th><th>状态</th><th>操作</th></tr></thead><tbody>'+
  _TAX_CFG.map((r,i)=>`<tr>
    <td style="color:#1f6feb;font-weight:700">${i+1}</td>
    <td>${scopeTxt[r.scope]||r.scope}</td>
    <td>${r.scope=='supplier'?'🏢':r.scope=='category'?'📦':r.scope=='doc_type'?'📋':'—'} ${esc(r.ref_key||'(默认)')}</td>
    <td><input class="fc" style="width:56px;text-align:center" type="number" step="0.1" value="${r.tax_rate}" data-tax-id="${r.id}" data-tax-col="tax_rate"></td>
    <td><select class="fc" style="width:100px" data-tax-id="${r.id}" data-tax-col="taxpayer_type"><option ${r.taxpayer_type=='一般纳税人'?'selected':''}>一般纳税人</option><option ${r.taxpayer_type=='小规模纳税人'?'selected':''}>小规模纳税人</option></select></td>
    <td><input class="fc" style="width:120px" value="${esc(r.remark||'')}" data-tax-id="${r.id}" data-tax-col="remark"></td>
    <td>${r.is_active?'<span style="color:#16a34a">启用</span>':'<span style="color:#999">停用</span>'}</td>
    <td>${r.scope!='system'?`<button class="lnk" style="color:var(--d)" onclick="taxCfgDel(${r.id})">删除</button>`:'<span style="color:#ccc">—</span>'}</td>
  </tr>`).join('')+'</tbody></table>';
  box.innerHTML+='<div style="font-size:8px;color:#999;margin-top:3px">直接修改单元格数值后点「💾 保存」生效；系统兜底不可删除。</div>';
}
function taxCfgAdd(){
  const box=id('taxCfgWrap');if(!box)return;
  const row=`<tr style="background:#fffbe6">
    <td style="color:#1f6feb;font-weight:700">新</td>
    <td><select class="fc" style="width:110px" id="taxNewScope"><option value="supplier">🏢 按供应商</option><option value="category">📦 按品类</option><option value="doc_type">📋 按单据类型</option></select></td>
    <td><input class="fc" id="taxNewKey" style="width:140px" placeholder="供应商/品类名/单据类型"></td>
    <td><input class="fc" id="taxNewRate" style="width:56px;text-align:center" type="number" step="0.1" value="13"></td>
    <td><select class="fc" style="width:100px" id="taxNewType"><option>一般纳税人</option><option>小规模纳税人</option></select></td>
    <td><input class="fc" id="taxNewRemark" style="width:120px" placeholder="备注(选填)"></td>
    <td>新增</td>
    <td><button class="lnk" style="color:var(--d)" onclick="this.closest('tr').remove()">✕取消</button></td>
  </tr>`;
  // 若有tbody则append到末行前, 简单起见插到表格后
  if(box.querySelector('tbody'))box.querySelector('tbody').insertAdjacentHTML('beforeend',row);
  else box.insertAdjacentHTML('beforeend','<table class="tb" style="font-size:9px;margin-top:4px"><tbody>'+row+'</tbody></table>');
}
async function taxCfgSave(){
  // 收集所有修改
  const tasks=[];
  document.querySelectorAll('[data-tax-id]').forEach(el=>{
    const id=el.getAttribute('data-tax-id'),col=el.getAttribute('data-tax-col');
    const row=_TAX_CFG.find(r=>String(r.id)===id);if(!row)return;
    let v=el.value;
    if(col=='tax_rate')v=parseFloat(v)||0;
    if(String(row[col])!==String(v))tasks.push({id,col,v});
  });
  const newKey=id('taxNewKey'),newRate=id('taxNewRate');
  if(newKey&&newKey.value.trim()){
    tasks.push({create:{scope:id('taxNewScope').value,ref_key:newKey.value.trim(),tax_rate:parseFloat(newRate.value)||13,taxpayer_type:id('taxNewType').value,remark:(id('taxNewRemark').value||'').trim()}});
  }
  if(!tasks.length){alert('没有需要保存的改动');return}
  for(const t of tasks){
    if(t.create){
      await api('/tax-config',{method:'POST',body:JSON.stringify(t.create)});
    }else{
      const row=_TAX_CFG.find(r=>String(r.id)===String(t.id));
      if(!row)continue;
      const body={scope:row.scope,ref_key:row.ref_key,tax_rate:row.tax_rate,taxpayer_type:row.taxpayer_type,remark:row.remark,is_active:row.is_active};
      body[t.col]=t.v;
      await api('/tax-config',{method:'POST',body:JSON.stringify(body)});
    }
  }
  alert('✅ 税率参数已保存');loadTaxCfg();
}
async function taxCfgDel(id){
  if(!confirm('确认删除该税率配置？'))return;
  await api('/tax-config/'+id,{method:'DELETE'});
  loadTaxCfg();
}
async function taxPrev(){
  const sup=id('taxPrevSup').value.trim(),cat=id('taxPrevCat').value.trim(),dt=id('taxPrevDoc').value;
  const d=await api('/tax-config/auto',{method:'POST',body:JSON.stringify({supplier:sup,category:cat,doc_type:dt,amount:1000})});
  if(d.error){id('taxPrevRes').textContent='❌ '+d.error;return}
  id('taxPrevRes').innerHTML=`命中：<b>${esc(d.matched_why||'')}</b> → 税率 <b style="color:#e65100">${d.tax_rate}%</b>（1000元不含税 → 税额 ¥${d.tax_amount}，价税合计 ¥${d.total_inc_tax}）`;
}
// ================= V11.224 模块三: 审批流图示; V11.226c: 升级为「树状分支流程图」 =================
// 物资采购/设备维修 的流程图示范入口(📊 XX流程图示): 点击弹出树状分支流程图
// 每个节点=业务环节, 标注责任(部门/角色)+规则; 点击节点关闭弹窗并跳转对应页面查看历史单据
const FLOW_TREES={
  purchase:{
    head:[
      {t:'① 需求部门提交采购申请',d:'需求部门 / 提报人',r:'填写物资/数量/用途/预算归属；草稿可改、驳回可重提',j:"sw('prequests')"},
      {t:'② 部门负责人审核',d:'部门负责人（可指定具体审批人）',r:'申请审批第 1 级；通过后进入金额判定',j:"apprCenter('buy');sw('approvals')"},
    ],
    judge:{ic:'💰',t:'③ 金额判定',d:'按单笔金额分流',r:'<1000 元走小额通道；≥1000 元走完整采购流程（参照增值税小额政策，系统固定阈值 1000 元）'},
    cols:[
      {lab:'小额通道 · <1000元',color:'#b45309',nodes:[
        {t:'简化审批',d:'部门负责人 → 采购员',r:'豁免询价与多级审批，直批采购',j:"apprCenter('buy');sw('approvals')"},
        {t:'采购执行 / 线下操作',d:'采购员',r:'可先采购，3 个工作日内补录上传合规凭证',j:"sw('small')"},
        {t:'生成小额采购/维修台账',d:'采购员',r:'收据/付款记录/验收单留痕，财务可核可审',j:"sw('small')"},
      ]},
      {lab:'常规流程 · ≥1000元',color:'#1f6feb',nodes:[
        {t:'④ 采购选型 / 三方询价',d:'采购员',r:'发起询价→供应商报价→截止开标→比价选中',j:"sw('inquiries')"},
        {t:'⑤ 采购订单审批',d:'部门负责人→财务→分管领导/总经理',r:'按系统审批流档位分级；通过后自动生成待入库',j:"sw('orders')"},
        {t:'⑥ 供应商接单 / 发货',d:'供应商',r:'订单标注发货状态、到货跟进',j:"sw('orders')"},
        {t:'⑦ 到货验收（可分批/暂估）',d:'采购员 / 需求人',r:'收货清点→分批验收（暂估/正式）',j:"sw('receivings')"},
        {t:'⑧ 入库办理',d:'库管员',r:'审批通过自动加库存 + 流水留痕',j:"sw('receivings')"},
        {t:'⑨ 发票校验 / 暂估红冲',d:'采购员',r:'收到发票→核对（专票可抵税）；暂估转正式',j:"sw('receivings')"},
        {t:'⑩ 财务付款',d:'财务',r:'付款申请→审批→付款',j:"sw('payments')"},
        {t:'⑪ 订单关闭归档',d:'系统自动',r:'验收+发票+付款全部完成自动关闭',j:"sw('orders')"},
      ]},
    ],
    tail:null
  },
  emg:{
    head:[
      {t:'① 提报应急采购',d:'需求部门 / 提报人',r:'写清项目/工地、物资、数量、急需原因（工地抢险、停工待料等）；申请页点「⚡ 应急紧急采购」',j:"sw('prequests');emgNew()"},
      {t:'② 分管领导临时审批',d:'分管领导',r:'这一步批的是「允许先收货」——不等合同、不等完整采购流程，这是应急的核心',j:"sw('prequests')"},
    ],
    judge:{ic:'⚡',t:'③ 应急通道（与常规采购的区别）',d:'采购员 / 库管员',r:'单家询价即可、可免比价；到货后先临时入库、先领用，正式合同与发票随后补齐；未补齐前付款环节会被拦'},
    cols:[
      {lab:'A · 采购执行',color:'#e65100',nodes:[
        {t:'采购员接单',d:'采购员',r:'确认接单，进入执行',j:"sw('prequests')"},
        {t:'供应商确认（单家询价）',d:'采购员 / 供应商',r:'记录供应商、含税单价与金额；免多方比价，留痕说明原因',j:"sw('prequests')"},
        {t:'供应商发货 → 到货',d:'供应商',r:'到货时间与到货数量记录在应急单上',j:"sw('prequests')"},
      ]},
      {lab:'B · 临时入库与验收',color:'#1f6feb',nodes:[
        {t:'生成「⚡应急采购-临时入库」入库单',d:'系统自动',r:'单据只出现在【⚡应急入库验收】Tab，不会混进常规入库列表',j:"sw('receivings');emgRcvTabGo('emg')"},
        {t:'库管验收',d:'库管员',r:'核对品名/规格/数量（按实际收到数量入账）+ 上传送货单 + 验收照片；支持分批验收',j:"sw('receivings');emgRcvTabGo('emg')"},
        {t:'物资进入「临时待分配库」',d:'系统',r:'虚拟过渡库，先不并入正式库存口径',j:"sw('emgalloc')"},
      ]},
      {lab:'C · 分配与转正',color:'#0f9d58',nodes:[
        {t:'库管自主分配到正式库房',d:'库管员',r:'按实际用途分到 生产库/生活库/工程材料库/气体库/废旧物资库；分配错误可撤回，全程留痕',j:"sw('emgalloc')"},
        {t:'补齐正式单据',d:'采购员',r:'补合同/发票等正式资料（系统记录补单进度与延期次数）',j:"sw('prequests')"},
        {t:'转正',d:'采购员 / 分管领导',r:'点转正后单据变为正式入库：应急标记取消、自动回到常规列表，与常规业务完全一致',j:"sw('prequests')"},
      ]},
    ],
    tail:[
      {t:'④ 应急台账与报表',d:'系统 / 财务',r:'应急采购台账、报表与导出；未按时补单会被超期跟踪',j:"sw('ledger')"},
      {t:'⑤ 风险控制点',d:'系统',r:'未补齐采购关联的手工/应急入库单，付款环节直接拦截；异常可作废并记录原因',j:"sw('reports')"},
    ]
  },
  stock:{
    head:[
      {t:'① 入库',d:'库管员',r:'三类：常规入库（关联采购订单，自动生成待验收单）／手工应急入库（货先到单后到，凭送货单+照片先入）／现场核验入库（大件直装现场拍照）',j:"sw('receivings')"},
      {t:'② 验收',d:'库管员',r:'按实际收到数量验收、可分批（单据状态：待入库→部分入库→全部入库完成）；提交后只走一次审批，通过即增加库存',j:"sw('receivings')"},
    ],
    judge:{ic:'📦',t:'③ 两条入库线的区别',d:'库管员 / 采购员',r:'常规入库必须关联采购订单；手工应急入库无需订单但必须上传送货单与照片、标记临时手工入库、后期补关联，未补关联禁止付款'},
    cols:[
      {lab:'A · 入库与落位',color:'#1f6feb',nodes:[
        {t:'库存增加（带库房+库区+库位+批次+单价）',d:'系统',r:'同型号不同订单/批次分开记录，可一直溯源到采购订单',j:"sw('inventory')"},
        {t:'暂估（货到票未到）',d:'系统',r:'先按暂估入库，不影响领用',j:"sw('receivings')"},
        {t:'发票红冲 → 转正式',d:'采购员 / 财务',r:'发票回来后由采购做暂估红冲、生成正式入库；库房不接触发票',j:"sw('invoices')"},
        {t:'临时待分配库 → 分配到正式库房',d:'库管员',r:'应急采购到货验收后先入「临时待分配库」（过渡库），库管再按用途分配到 生产库/生活库/工程材料/气体/再用库/废旧物资库；分配错误可撤回重分，全程留痕',j:"sw('emgalloc')"},
      ]},
      {lab:'B · 出库与退回',color:'#e67e22',nodes:[
        {t:'领用出库',d:'库管员',r:'逐行必填【领用人】【用途】（同部门多人分行）；可按批次出库、可攒单归集、可批量提交与批量打印',j:"sw('requisitions')"},
        {t:'退库（旧件）',d:'库管员',r:'旧件按 0 价进废旧物资库、不计成本；数量可估算（估堆盘点）',j:"sw('returns')"},
        {t:'换货 / 供应商退货',d:'库管员 / 采购员',r:'换货支持同价与差价；供应商退货当月作废、跨月红字冲减',j:"sw('returns')"},
      ]},
      {lab:'C · 库内管理',color:'#7c5cff',nodes:[
        {t:'库房档案（三级）',d:'系统管理员',r:'仓库—库区—库位三级；实体库：生产库、生活库、工程材料库、气体库，另有废旧物资库',j:"sw('warehouses')"},
        {t:'库房调拨',d:'库管员',r:'库房间转移，支持先进先出或指定批次',j:"sw('inventory')"},
        {t:'盘点',d:'库管员',r:'全盘 / 按品类库房货位抽盘 / 估算盘点（螺丝等散料不强制精确）；差异走调账',j:"sw('counts')"},
        {t:'库存查询',d:'所有人（按权限）',r:'同一物料看总库存，点开看不同价格与批次明细；可按库房/货位/来源/批次筛选与检索',j:"sw('inventory')"},
      ]},
    ],
    tail:[
      {t:'④ 报表与对账',d:'库管员 / 财务',r:'出入库统计、收发存、废旧物资报表、采购-库存对账（自动列出"有订单未入库""入库未补单"两类差异）',j:"sw('reports')"},
      {t:'⑤ 期初与历史数据',d:'库管员 / 系统管理员',r:'老库存可 Excel 批量导入（模板对齐现场《库存明细》）；历史数据默认隐藏、只读、不可提交审批',j:"sw('inventory')"},
    ]
  },
  repair:{
    head:[
      {t:'① 提交维修申请',d:'使用部门 / 提报人',r:'采购申请页 → 新建采购申请 选「设备维修」；设备名称+故障描述必填，维修项目/备件可先空、定损后再补录',j:"sw('prequests')"},
      {t:'② 分管领导审批',d:'分管领导：穆娇（1档全档）',r:'审批通过后送厂拆解定损',j:"apprCenter('repair');sw('approvals')"},
    ],
    judge:{ic:'🔍',t:'③ 送厂拆解定损 → 补录定损清单',d:'采购员 / 维修厂家',r:'详情点「📎 补充定损清单」录入维修项目/备件+估价（可传定损单照片）；系统自动比对原审批预估：定损合计超出 ≥200 元 且该单未走过询价 → 自动送【维修变更审批·穆娇】确认（走询价的单免，由定标审批把关最终价）'},
    cols:[
      {lab:'A · 维修询价（多方比价；走询价的单免变更审批）',color:'#1f6feb',nodes:[
        {t:'发起维修询价（3-4家）',d:'采购员',r:'24 小时统一开标，商家看不到彼此报价',j:"sw('inquiries')"},
        {t:'商家报价 / 到点开标比价',d:'商家',r:'含税单价+交期(天)+质保(月)；到点统一公开、比价选优',j:"sw('inquiries')"},
        {t:'定标 + 定标审批',d:'采购员定标 → 分管领导审批',r:'领导确认最终价（此环节即金额把关）',j:"apprCenter('repair');sw('approvals')"},
        {t:'生成维修委托订单',d:'系统',r:'维修订单不下发入库（维修件不进库存）',j:"sw('orders')"},
        {t:'金额 ≥2000 元（外部维修商）→ 生成《修理修缮合同》',d:'采购员',r:'维修订单详情点「📄 生成维修合同」→ 选「修理修缮合同」；乙方/委托修理标的物/项目清单及价款/修理修缮时间/收款账户/附《维修明细单》由维修订单数据自动填充（厂内自修不签）',j:"sw('orders')"},
        {t:'合同审批 → 打印盖章',d:'分管领导：穆娇',r:'维修合同按维修口径由分管领导审批；通过后打印盖章交维修商执行',j:"apprCenter('repair');sw('approvals')"},
      ]},
      {lab:'B · 小额直接委托（价格透明小修；≤2000 无需签合同）',color:'#e67e22',nodes:[
        {t:'登记委托（维修商 + 金额）',d:'采购员',r:'压高压胶管 / 打黄油 / 补胎补气等不走询价的透明维修',j:"sw('prequests')"},
        {t:'直接委托审批',d:'分管领导：穆娇',r:'提交后需领导审批确认，通过后才生效（待审批期间不能登记完工）',j:"apprCenter('repair');sw('approvals')"},
        {t:'线下维修执行',d:'维修商',r:'按登记内容维修；维修件不进库存',j:"sw('prequests')"},
      ]},
      {lab:'C · 定损不可修 → 转物资采购',color:'#7c5cff',nodes:[
        {t:'一键转物资采购申请',d:'采购员',r:'保留维修痕迹，转为物资采购走寻价比价',j:"sw('prequests')"},
        {t:'按物资采购流程继续',d:'采购员',r:'选型→询价→订单→到货→入库→发票→付款（见物资采购流程图）',j:"sw('prequests')"},
      ]},
    ],
    tail:[
      {t:'④ 维修完工登记（必填实际结算金额）',d:'采购员',r:'点「✅ 登记完工」→ 完工日期 + 实际结算金额（必填，用于与预估/定损对账）+ 维修结果；登记后本单闭环（不进库存）',j:"sw('prequests')"},
      {t:'⑤ 维修记录与金额对账',d:'系统 / 财务',r:'「🔧维修记录」台账（申请号/设备/阶段/预估/定损/实际/维修商）+ 报表中心「维修金额差异」（超支行标红、可导出）',j:"showRepairLedger()"},
    ]
  },
  glossary:{
    head:[
      {t:'📖 本页怎么用',d:'所有人',r:'把系统里最容易被叫混的说法一次定死：有分歧时以本页为准；发现不一致，找系统管理员改本页，而不是各自沿用旧叫法。',j:""},
      {t:'① 入库只有四条线',d:'库管员 / 采购员',r:'常规入库＝必须挂采购订单；手工应急入库＝无订单但必传送货单+照片、标"临时手工入库"、事后补关联（未补关联禁止付款）；现场核验入库＝大件直装、现场拍照后补单；应急采购临时入库＝应急单验收后先进临时待分配库，再分配转正。',j:"sw('receivings')"},
    ],
    judge:{ic:'⚖️',t:'② 一句话分清"临时待分配库"',d:'库管员',r:'它是应急采购的过渡库，不是实体库：货先落地在此，再由库管按用途分配到生产库／生活库／工程材料库／气体库／再用库／废旧物资库；分配错误可撤回重分，全程留痕。',j:"sw('emgalloc')"},
    cols:[
      {lab:'A · 单据与状态',color:'#1f6feb',nodes:[
        {t:'应急采购单 ≠ 应急入库单',d:'采购员 / 库管员',r:'前者记"买什么、多少钱"（询价→定标→订单），后者记"实际收到多少"。两张单、两套状态：采购单看临时审批→接单→询价→定标→发货；入库单看待入库→部分入库→全部入库→分配→转正。',j:"sw('emg')"},
        {t:'状态值统一读法',d:'系统',r:'个别表用英文状态（pending／processing／closed），一律读作"待处理／处理中／已关闭"；业务单据一律中文状态，不用英文。',j:""},
        {t:'暂估 / 红冲 / 正式入库',d:'采购员 / 财务',r:'暂估＝货到票未到先入账（不影响领用）；红冲＝发票到后冲回暂估；正式入库＝凭票入账。库房只碰货、不碰票，票的事在采购与财务。',j:"sw('invoices')"},
      ]},
      {lab:'B · 金额与口径',color:'#e67e22',nodes:[
        {t:'录单金额＝含税含运总价',d:'所有录单',r:'系统永不加税放大；税率仅用于价内倒拆展示（默认 13%，无票填 0）。报价页录含税单价，运费单列，合同金额含运费。',j:""},
        {t:'三个字段别混',d:'采购员 / 财务',r:'交易模式＝业务口径（常规／应急）；结算方式＝现结 or 月结（"月结"是月底汇总的唯一准入字段）；账期＝仅用于显示的文本（如"月结30天"）。',j:"sw('settle')"},
        {t:'三套金额门槛',d:'所有人',r:'采购：1000 元分流；维修：2000 元签合同、定损超预估 200 元需变更审批；应急：5000／20000 两档、每月 3 次、价格偏差≤20%、承诺补单 3 天、到货 2 天、分配 3 天；手工应急入库限 2000 元。',j:""},
      ]},
      {lab:'C · 流程与责任',color:'#7c5cff',nodes:[
        {t:'谁批：以"实际审批人"为准',d:'所有人',r:'以「系统设置 → 审批流配置」中的实际审批人为准，角色名只作参考（历史上存在角色名与实际审批人不一致的情况，正在收敛）。',j:"sw('settings')"},
        {t:'一票归一',d:'系统',r:'同一环节只走一次审批；已办过的再点会被拦，防止重复验收、重复入库、重复付款。',j:""},
        {t:'测试／演示单据不用管',d:'所有人',r:'品名为"3333／222"等占位、或带【演示】标记的单据不是真实业务，看到不必处理、也不要照着学流程；由系统管理员统一处置。',j:""},
      ]},
    ],
    tail:[
      {t:'③ 系统版本与更新',d:'系统',r:'页面上显示的构建号即当前代码版本；系统更新后页面底部会自动提示"立即刷新"，看到就点一下（异地电脑没刷新是"看不到新功能"最常见的原因）。',j:"verCheckNow(true)"},
      {t:'④ 本页维护规则',d:'系统管理员',r:'新业务定叫法时，先加到本页再开发；本页与四张流程图、流程说明书三者同步更新，不允许各写一套。',j:""},
    ]
  }
};

// V11.339 新手导航卡：首次进工作台显示，点"收起"后不再打扰（本机记忆）
window.hideGuide=function(){
  var el=document.getElementById('newbieGuide');
  if(el)el.style.display='none';
  try{localStorage.setItem('zc_guide_off','1')}catch(e){}
};
(function(){
  function show(){
    var el=document.getElementById('newbieGuide');
    if(!el)return;
    var off=''; try{off=localStorage.getItem('zc_guide_off')||''}catch(e){}
    if(!off)el.style.display='';
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){setTimeout(show,1200)});
  else setTimeout(show,1200);
})();


// V11.340 页面减负：报表中心/系统设置筛选条件默认收起，点标题旁【🔎 筛选条件】一键展开（状态本机记忆）
window.advToggle=function(pid,btn){
  var pg=document.getElementById(pid); if(!pg)return;
  var open=pg.classList.toggle('adv-open');
  try{localStorage.setItem('zc_adv_'+pid,open?'1':'0')}catch(e){}
  if(btn)btn.textContent=open?'🔎 收起筛选条件':'🔎 筛选条件（已收起，点击展开）';
};
(function(){
  function init(pid){
    var pg=document.getElementById(pid); if(!pg)return;
    pg.querySelectorAll('.cb > div').forEach(function(d){
      if(d.dataset.advf)return;
      if(d.querySelector('select,input') && d.querySelector('button')){d.classList.add('advf');d.dataset.advf='1';}
    });
    var h2=pg.querySelector('h2'); if(!h2)return;
    var b=h2.querySelector('.advBtn');
    if(!b){
      b=document.createElement('button');
      b.className='btn btn-o btn-sm advBtn';
      b.style.cssText='float:right;margin-top:-2px';
      b.onclick=function(){window.advToggle(pid,b)};
      b.textContent='🔎 筛选条件（已收起，点击展开）';
      h2.appendChild(b);
    }
    var saved='0'; try{saved=localStorage.getItem('zc_adv_'+pid)||'0'}catch(e){}
    if(saved==='1'){pg.classList.add('adv-open');b.textContent='🔎 收起筛选条件';}
  }
  function boot(){['preports','psystem'].forEach(init)}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){setTimeout(boot,1500)});
  else setTimeout(boot,1500);
})();

// 树节点卡(圆点+卡+下引线); inModal=true 时点击先关弹窗再跳转
function _ftNode(n,small,inModal){
  const sz=small?9:10;
  const go=(inModal?'closeMod();':'')+n.j;
  return `<div style="display:flex;gap:6px;cursor:pointer" onclick="${go}" title="点击前往对应页面查看「${esc(n.t)}」环节单据">
    <div style="display:flex;flex-direction:column;align-items:center;width:13px"><div style="width:11px;height:11px;border-radius:50%;background:${small?'#8fb3dd':'#1f6feb'};margin-top:5px;flex:none"></div><div style="width:2px;flex:1;background:#c9d9f0;min-height:6px"></div></div>
    <div style="flex:1;background:#f7fafd;border:1px solid #dfe9f5;border-radius:6px;padding:${small?'3px 6px':'5px 8px'};margin-bottom:1px;min-width:0">
      <div style="font-size:${sz}px;font-weight:700;color:#16325c;display:flex;justify-content:space-between;gap:6px;align-items:center">${esc(n.t)}<span style="font-size:8px;color:#1f6feb;flex:none">📍</span></div>
      <div style="font-size:8px;color:#888;margin-top:1px">责任：<span style="color:#b7791f">${esc(n.d)}</span></div>
      <div style="font-size:8px;color:#777;margin-top:1px;line-height:1.45">${esc(n.r||'')}</div>
    </div></div>`;
}
function _ftJudge(jd){
  return `<div style="background:#fff8ef;border:1px solid #f5c778;border-left:4px solid #f59e0b;border-radius:6px;padding:6px 10px;margin:2px 0">
    <div style="font-size:10px;font-weight:800;color:#92400e">${jd.ic} ${esc(jd.t)}</div>
    <div style="font-size:8.5px;color:#92400e;margin-top:2px">责任：${esc(jd.d)} ｜ 规则：${esc(jd.r)}</div></div>`;
}
function _ftFork(){
  return `<div style="display:flex;flex-direction:column;align-items:center"><div style="width:2px;height:10px;background:#c9d9f0"></div><div style="width:92%;height:2px;background:#c9d9f0;margin:0 0 6px 0"></div></div>`;
}
function ftTreeHtml(kind,inModal){
  const T=FLOW_TREES[kind]; if(!T)return'';
  let h='<div style="font-size:9px;color:#999;margin-bottom:6px">💡 节点=实际业务环节，点击节点跳转对应页面查看该环节历史单据；具体审批档位以 系统设置→审批流 为准。</div>';
  (T.head||[]).forEach(n=>{h+=_ftNode(n,false,inModal)});
  if(T.judge)h+=_ftJudge(T.judge);
  if(T.cols){
    h+=_ftFork();
    h+='<div style="display:flex;gap:10px;flex-wrap:wrap">'+T.cols.map(col=>{
      return `<div style="flex:1;min-width:200px;max-width:${col.nodes&&col.nodes.length>=5?'460px':'none'}">
        <div style="display:flex;align-items:center;gap:5px;margin:2px 0 0 4px"><span style="width:9px;height:9px;border-radius:50%;background:${col.color};display:inline-block"></span><b style="font-size:9.5px;color:#16325c">${esc(col.lab)}</b></div>
        <div style="border-left:2px solid #c9d9f0;margin:2px 0 0 6px;padding-left:6px">${col.nodes.map(n=>_ftNode(n,true,inModal)).join('')}</div>
      </div>`;
    }).join('')+'</div>';
    if(T.tail&&T.tail.length){
      h+='<div style="display:flex;justify-content:center;margin:4px 0 0 -6px"><div style="width:2px;height:10px;background:#c9d9f0"></div></div>';
      h+=T.tail.map(n=>_ftNode(n,false,inModal)).join('');
    }
  }
  return h;
}
// 流程图示范入口(页面 📊 采购/维修流程图示 按钮): 弹出树状分支流程图
function showFlowChart(kind){
  const titles={purchase:'📊 物资采购流程图示范（树状分支）',repair:'📊 设备维修流程图示范（树状分支）',stock:'📦 库房业务流程图（入库·出库·库内管理）',emg:'⚡ 应急采购流程图（先收货→临时入库→分配→转正）'};
  const box=id('flowTreeModalBox');
  showDetail(titles[kind]||'流程图示','<div id="flowTreeModalBox"><div class="loading">流程图中...</div></div>',
    '<button class="btn btn-o" onclick="closeMod()">关闭</button>');
  const b2=id('flowTreeModalBox'); if(b2)b2.innerHTML=ftTreeHtml(kind,true)||'<div style="color:#999;font-size:11px">暂无流程图配置</div>';
}

function afAddLevel(){
  const box=id('afLevelsBox');
  if(!box.children.length){box.innerHTML=afRowHtml({min_amount:0,max_amount:9999999,role:'部门负责人',approver:'',level_no:1});return}
  const last=box.children[box.children.length-1];
  const mx=parseFloat(last.querySelectorAll('input')[1].value)||9999999;
  box.insertAdjacentHTML('beforeend',afRowHtml({min_amount:mx<9999999?mx:0,max_amount:9999999,role:'财务',approver:'',level_no:box.children.length+1}));
  afCheckRows();
}
function afCheckRows(){
  // 金额输入提示: 高亮重叠/倒挂
  const rows=document.querySelectorAll('#afLevelsBox .af-row');
  rows.forEach((r,i)=>{
    const ins=r.querySelectorAll('input');
    const a=parseFloat(ins[0].value),b=parseFloat(ins[1].value);
    const bad=(i>0&&a<parseFloat(rows[i-1].querySelectorAll('input')[0].value))||(a>b);
    r.style.border=bad?'1px solid #e74c3c':'';
  });
}
async function afSave(){
  const bt=id('afBizType').value;
  const levels=[...document.querySelectorAll('#afLevelsBox .af-row')].map(r=>{
    const ins=r.querySelectorAll('input');
    const sels=r.querySelectorAll('select');
    return {
      min_amount:parseFloat(ins[0].value)||0,
      max_amount:parseFloat(ins[1].value)||9999999,
      role:sels[0].value,
      approver:sels[1].value||'',
    };
  });
  if(!levels.length){alert('请至少配置一级审批');return}
  const r=await api('/approval-flow',{method:'POST',body:JSON.stringify({biz_type:bt,levels})});
  if(r.success){
    id('afMsg').textContent='✅ '+r.message;
    AF_CACHE=await api('/approval-flow');   // 刷新缓存
    loadApprConfigCheck();                   // 刷新就绪检查
    setTimeout(()=>id('afMsg').textContent='',3000);
  }else alert(r.error||'保存失败');
}
async function saveWriteLock(){
  const r=await api('/settings',{method:'POST',body:JSON.stringify({write_lock:id('writeLockChk').checked?'1':'0'})});
  if(!r.success)alert(r.error||'保存失败');
}
function showPwdModal(){
  id('dmTitle').textContent='🔑 修改登录密码';
  id('dmBody').innerHTML=`
    <div class="fg"><label class="fl2">当前密码</label><input class="fc" id="pOld" type="password"></div>
    <div class="fg"><label class="fl2">新密码（至少6位）</label><input class="fc" id="pNew" type="password"></div>
    <div class="fg"><label class="fl2">确认新密码</label><input class="fc" id="pNew2" type="password"></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doChangePwd()">确认修改</button>`;
}
async function doChangePwd(){
  const a=id('pOld').value,b=id('pNew').value,c=id('pNew2').value;
  if(b.length<6){alert('新密码至少6位');return}
  if(b!==c){alert('两次输入的新密码不一致');return}
  const r=await api('/change-password',{method:'POST',body:JSON.stringify({old_password:a,new_password:b})});
  alert(r.success?r.message:(r.error||'修改失败'));
  if(r.success)closeMod();
}
async function loadConfigUsers(){
  try{
    const d=await api('/config-users');
    const list=(d.authorized||[]);
    id('cfgAuthBox').innerHTML=`
      <div style="margin-bottom:4px">当前授权：
        ${list.length?list.map(u=>`<span class="tag" style="background:#e8f0fe;color:#1a6bff;margin:2px 4px 2px 0;display:inline-block">${esc(u)}${d.can_edit?` <a style="cursor:pointer;color:#ea4335;font-weight:700" onclick="removeCfgUser('${esc(u)}')">✕</a>`:''}</span>`).join(''):'<span style="color:#999">无（仅系统管理员）</span>'}
      </div>
      ${d.can_edit?`<div class="fr" style="margin-top:4px"><div class="fg" style="flex:2"><select class="fc" id="cfgUserSel">${d.users.filter(u=>u.is_active&&!list.includes(u.username)).map(u=>`<option value="${esc(u.username)}">${esc(u.username)}（${esc(u.name)}）</option>`).join('')||'<option value="">（没有可添加的用户）</option>'}</select></div><div class="fg" style="flex:0.6"><button class="btn btn-p btn-sm" onclick="addCfgUser()">+ 添加授权</button></div></div>`:''}`;
  }catch(e){}
}
async function addCfgUser(){
  const sel=id('cfgUserSel');if(!sel||!sel.value){alert('请选择要授权的用户');return}
  const d=await api('/config-users');
  const r=await api('/config-users',{method:'POST',body:JSON.stringify({usernames:d.authorized.concat(sel.value)})});
  alert(r.success?('✅ 已授权 '+sel.value):(r.error||'授权失败'));
  if(r.success)loadConfigUsers();
}
async function removeCfgUser(u){
  if(!confirm('确认移除 '+u+' 的配置管理权限？'))return;
  const d=await api('/config-users');
  const r=await api('/config-users',{method:'POST',body:JSON.stringify({usernames:d.authorized.filter(x=>x!==u)})});
  alert(r.success?('✅ 已移除 '+u):(r.error||'移除失败'));
  if(r.success)loadConfigUsers();
}
async function loadSecUsers(){
  try{
    const us=await api('/users');
    id('secUsers').innerHTML=`<b style="font-size:10px">账号列表</b>
      <table class="tb" style="margin-top:4px"><thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>部门</th><th>钉钉绑定</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${us.map(u=>`<tr>
        <td>${esc(u.username)}</td><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${esc(u.dept_name||'')}</td>
        <td>${u.dingtalk_userid?`<span style="color:var(--s)">✅ ${esc(u.dingtalk_userid)}</span>`:'<span style="color:#999">未绑定</span>'}</td>
        <td>${u.is_active?'✅':'❌'}</td>
        <td style="white-space:nowrap">${ME.can_config?`<button class="btn btn-p btn-sm" onclick="editUser(${u.id})">✏️编辑</button>
        <button class="btn btn-w btn-sm" onclick="resetPwd(${u.id},'${esc(u.name)}')">重置密码</button>
        <button class="btn btn-o btn-sm" onclick="bindDing(${u.id},'${esc(u.name)}')">绑钉钉</button>
        ${u.dingtalk_userid?`<button class="btn btn-o btn-sm" style="color:var(--d)" onclick="unbindDing(${u.id},'${esc(u.name)}')">解绑</button>`:''}
        <button class="btn btn-d btn-sm" onclick="delUser(${u.id},'${esc(u.name)}','${esc(u.role)}')">🗑删除</button>`:''}</td>
      </tr>`).join('')}</tbody></table>
      <button class="btn btn-p btn-sm" style="margin-top:6px" onclick="addUserForm()">+ 新增用户</button>`;
  }catch(e){}
}
function showUserModal(){
  id('detailModal').classList.add('show');
  id('dmTitle').textContent='👥 用户管理';
  id('dmBody').innerHTML='<div id="secUsers2">加载中...</div>';
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  api('/users').then(us=>{
    id('secUsers2').innerHTML=`<table class="tb"><thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>部门</th><th>钉钉绑定</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${us.map(u=>`<tr>
        <td>${esc(u.username)}</td><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${esc(u.dept_name||'')}</td>
        <td>${u.dingtalk_userid?`<span style="color:var(--s)">✅ ${esc(u.dingtalk_userid)}</span>`:'<span style="color:#999">未绑定</span>'}</td>
        <td>${u.is_active?'✅':'❌'}</td>
        <td style="white-space:nowrap">${ME.can_config?`<button class="btn btn-p btn-sm" onclick="editUser(${u.id})">✏️编辑</button>
        <button class="btn btn-w btn-sm" onclick="resetPwd(${u.id},'${esc(u.name)}')">重置密码</button>
        <button class="btn btn-o btn-sm" onclick="bindDing(${u.id},'${esc(u.name)}')">绑钉钉</button>
        ${u.dingtalk_userid?`<button class="btn btn-o btn-sm" style="color:var(--d)" onclick="unbindDing(${u.id},'${esc(u.name)}')">解绑</button>`:''}
        <button class="btn btn-d btn-sm" onclick="delUser(${u.id},'${esc(u.name)}','${esc(u.role)}')">🗑删除</button>`:''}</td>
      </tr>`).join('')}</tbody></table>
      <button class="btn btn-p btn-sm" style="margin-top:6px" onclick="addUserForm()">+ 新增用户</button>`;
  }).catch(()=>{id('secUsers2').innerHTML='加载失败'});
}
async function resetPwd(uid,name){
  const pw=prompt('为「'+name+'」设置新密码（至少6位）：');
  if(!pw)return;
  if(pw.length<6){alert('密码至少6位');return}
  const r=await api(`/users/${uid}/reset-password`,{method:'POST',body:JSON.stringify({new_password:pw})});
  alert(r.success?r.message:(r.error||'失败'));
}
// V11.166: 删除用户 — 确认后调DELETE接口, 成功后刷新两处列表
async function delUser(uid,name,role){
  if(role==='系统管理员'){alert('系统管理员账号不能删除（可改为停用）');return}
  if(!confirm('确定删除用户「'+name+'」吗？\n删除后该账号将无法登录，历史单据不受影响（单据只记录姓名）。'))return;
  if(!confirm('再次确认：删除「'+name+'」？此操作不可恢复。'))return;
  const r=await api(`/users/${uid}`,{method:'DELETE'});
  if(r.success){
    alert('✅ '+r.message);
    // 刷新两个列表(哪个存在刷哪个)
    if(id('secUsers'))loadSecUsers();
    if(id('secUsers2'))showUserModal();
  }else{
    alert(r.error||'删除失败');
  }
}
// V11.157: 编辑用户 — 修改 账号/姓名/角色/部门/电话/职务/钉钉绑定/状态
let __editUserOrig=null;  // V11.157e: 编辑时的原始数据快照(保存时对比, 零网络等待)
async function editUser(uid){
  // V11.157c: 绕过GET缓存拉最新用户+部门数据
  const [us,deps]=await Promise.all([api('/users',{noCache:true}),api('/departments',{noCache:true})]);
  const u=us.find(x=>x.id===uid);
  if(!u){alert('用户不存在');return}
  __editUserOrig=u;  // 存原始快照
  id('dmTitle').textContent='✏️ 编辑用户 - '+u.username;
  id('dmBody').innerHTML=`
    <div class="fg"><label class="fl2">账号</label><input class="fc" id="euUname" value="${esc(u.username||'')}"></div>
    <div class="fg"><label class="fl2">姓名</label><input class="fc" id="euName" value="${esc(u.name||'')}"></div>
    <div class="fg"><label class="fl2">角色</label><select class="fc" id="euRole">
      ${['员工','采购员','库管员','部门负责人','财务','分管领导','总经理','系统管理员'].map(r=>`<option ${u.role===r?'selected':''}>${r}</option>`).join('')}
    </select></div>
    <div class="fg"><label class="fl2">部门</label><select class="fc" id="euDept"><option value="">未分配</option>${deps.map(d=>`<option value="${d.id}" ${String(u.dept_id||'')===String(d.id)?'selected':''}>${esc(d.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl2">钉钉绑定</label><input class="fc" id="euDing" value="${esc(u.dingtalk_userid||'')}" placeholder="钉钉通讯录成员ID(留空=未绑定)"></div>
    <div class="fg"><label class="fl2">电话</label><input class="fc" id="euPhone" value="${esc(u.phone||'')}"></div>
    <div class="fg"><label class="fl2">职务</label><input class="fc" id="euTitle" value="${esc(u.title||'')}"></div>
    <div class="fg"><label class="fl2">状态</label><select class="fc" id="euActive"><option value="1" ${u.is_active?'selected':''}>✅ 启用</option><option value="0" ${!u.is_active?'selected':''}>❌ 停用</option></select></div>`;
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="saveUser(${uid})">💾 保存</button>`;
  id('detailModal').classList.add('show');
}
async function saveUser(uid){
  // V11.157e: 用打开弹窗时的原始快照对比(零网络等待), 只提交修改字段, 保存用fetch直连
  const d={
    username:id('euUname')?.value.trim()||'',
    name:id('euName')?.value.trim()||'',
    role:id('euRole')?.value||'员工',
    dept_id:id('euDept')?.value||'',
    dingtalk_userid:id('euDing')?.value.trim()||'',
    phone:id('euPhone')?.value.trim()||'',
    title:id('euTitle')?.value.trim()||'',
    is_active:(id('euActive')?.value||'1')==='1'
  };
  if(!d.username){alert('账号不能为空');return}
  if(!d.name){alert('姓名不能为空');return}
  const orig=__editUserOrig||{};
  const patch={};
  if((orig.username||'')!==d.username)patch.username=d.username;
  if((orig.name||'')!==d.name)patch.name=d.name;
  if((orig.role||'')!==d.role)patch.role=d.role;
  if(String(orig.dept_id||'')!==String(d.dept_id))patch.dept_id=d.dept_id;
  if((orig.dingtalk_userid||'')!==d.dingtalk_userid)patch.dingtalk_userid=d.dingtalk_userid;
  if((orig.phone||'')!==d.phone)patch.phone=d.phone;
  if((orig.title||'')!==d.title)patch.title=d.title;
  if((orig.is_active?1:0)!==(d.is_active?1:0))patch.is_active=d.is_active;
  if(!Object.keys(patch).length){toast('ℹ️ 没有需要保存的修改');return}
  try{
    const resp=await fetch(API+`/users/${uid}`,{
      method:'PUT',headers:{'Content-Type':'application/json'},
      credentials:'include',body:JSON.stringify(patch)
    });
    const r=await resp.json().catch(()=>({error:'响应解析失败('+resp.status+')'}));
    if(resp.ok&&r.success){
      toast('✅ 用户信息已更新');
      __cacheClear();
      closeMod();
      showUserModal();
    }else{
      alert(r.error||('保存失败('+resp.status+')'));
    }
  }catch(e){
    alert('保存失败:'+(e.message||e));
  }
}
function addUserForm(){
  api('/departments').then(deps=>{
    id('dmTitle').textContent='👥 新增用户';
    id('dmBody').innerHTML=`
      <div class="fg"><label class="fl2">用户名</label><input class="fc" id="uName" placeholder="登录账号"></div>
      <div class="fg"><label class="fl2">姓名</label><input class="fc" id="uReal"></div>
      <div class="fg"><label class="fl2">角色</label><select class="fc" id="uRole"><option>员工</option><option>采购员</option><option>库管员</option><option>部门负责人</option><option>财务</option><option>分管领导</option><option>总经理</option><option>系统管理员</option></select></div>
      <div class="fg"><label class="fl2">部门</label><select class="fc" id="uDept"><option value="">未分配</option>${deps.map(d=>`<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl2">电话</label><input class="fc" id="uPhone"></div>
      <div class="fg"><label class="fl2">初始密码（至少6位）</label><input class="fc" id="uPwd" type="password" placeholder="默认123456"></div>`;
    id('detailModal').classList.add('show');
    id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doAddUser()">创建</button>`;
  });
}
async function doAddUser(){
  const r=await api('/users',{method:'POST',body:JSON.stringify({
    username:id('uName').value,name:id('uReal').value,role:id('uRole').value,
    dept_id:id('uDept').value?Number(id('uDept').value):null,phone:id('uPhone').value,
    password:id('uPwd').value||'123456'})});
  alert(r.success?r.message:(r.error||'创建失败'));
  if(r.success){closeMod();loadSecUsers();loadSystem();}
}
async function saveCompany(){
  const d={company_name:id('fCompName').value,company_address:id('fCompAddr').value,company_contact:id('fCompContact').value,company_phone:id('fCompPhone').value};
  const r=await api('/settings',{method:'POST',body:JSON.stringify(d)});
  alert(r.success?'✅ 已保存':'仅系统管理员可操作');
}
// V11.233: 替换文件模板 — 选改好的docx覆盖 contract_templates/ 同名文件(不动服务器即可更新模板条款)
function tplFileReplace(name){
  showDetail('📤 替换合同模板：'+name,`
    <div style="font-size:10px;color:#666;line-height:1.7">1. 下载当前模板或复制一份，用 Word 修改条款后保存；<br>2. 上传修改后的 .docx 将<b>覆盖</b>该模板，立即生效（后续生成的合同用新内容）。</div>
    <div style="font-size:9px;color:#b08900;background:#fef9f0;border:1px solid #f0e0b8;border-radius:4px;padding:6px;margin-top:4px">⚠️ 请保留模板中的 {甲方名称} {乙方名称} {合同编号} {签订日期} 及收款相关占位符，否则新合同对应位置将不填充。</div>
    <div class="fg" style="margin-top:6px"><label class="fl2">新模板文件(.docx)</label><input class="fc" id="tplRepFile" type="file" accept=".docx"></div>`,
    `<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doTplFileReplace('${name}')">覆盖更新</button>`);
}
async function doTplFileReplace(name){
  const f=id('tplRepFile').files[0];
  if(!f){alert('请选择要上传的 .docx 文件');return}
  if(!confirm('将用所选文件覆盖模板「'+name+'」，确定？'))return;
  const fd=new FormData();fd.append('file',f);fd.append('template',name);
  const up=await fetch('/api/contract-template-file',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
  if(up.success){alert('✅ '+up.message);closeMod();loadTpls()}else alert(up.error||'替换失败');
}
async function loadTpls(){
  // V11.233: 合同模板管理 = ①文件模板(contract_templates/目录docx, 替换即更新, 生成合同时下拉选用) ②上传模板(旧机制)
  let files=[];
  try{files=(await api('/contract-file-list',{noCache:true})).templates||[]}catch(e){}
  const t=await api('/contract-templates');
  const fileRows=files.map(f=>`<tr><td><b>${esc(f.name)}</b></td><td><span class="tag" style="background:#eef2ff;color:#4338ca">📁 文件模板</span></td>
      <td style="font-size:8.5px;color:#888">${esc(f.file||'')}</td><td style="font-size:8.5px;color:#999">生成合同时下拉选用</td>
      <td><button class="btn btn-w btn-sm" onclick="tplFileReplace('${esc(f.name)}')" title="上传修改后的docx覆盖此模板(占位符规则不变)">📤 替换</button></td></tr>`).join('');
  const upRows=rnder(t,['name','version','status','is_default','id'],['模板名称','版本','状态','默认','操作'],
    x=>`<td><b>${esc(x.name)}</b></td><td>${esc(x.version)}</td><td>${tag(x.status=='启用'?'执行中':'已关闭')}</td>
      <td>${x.is_default?'⭐默认':''}</td>
      <td><button class="btn btn-o btn-sm" onclick="tplToggle(${x.id},'${x.status=='启用'?'停用':'启用'}' )">${x.status=='启用'?'停用':'启用'}</button>
      ${!x.is_default?`<button class="btn btn-w btn-sm" onclick="tplDefault(${x.id})">设默认</button>`:''}
      <button class="btn btn-d btn-sm" onclick="tplDelete(${x.id})">删除</button></td>`);
  id('tplList').innerHTML=
    `<div style="font-size:9px;color:#666;margin-bottom:4px">📁 <b>文件模板</b>（现结/按月结算/预付款+验收后尾款）——存放在服务器 contract_templates/ 目录，直接替换同名 docx 文件即更新模板，无需上传；「生成采购合同」时下拉选用。</div>
     <table class="tb" style="font-size:9px;margin-bottom:8px"><thead><tr><th>模板名称</th><th>类型</th><th>文件</th><th>用途</th><th></th></tr></thead><tbody>${fileRows||'<tr><td colspan=5 style="color:#999">未发现文件模板(contract_templates/ 目录为空)</td></tr>'}</tbody></table>
     <div style="font-size:9px;color:#666;margin-bottom:4px">📤 <b>上传模板</b>（旧机制，供兼容使用）</div>
     ${upRows}`;
}
async function tplToggle(id,st){const r=await api(`/contract-templates/${id}`,{method:'POST',body:JSON.stringify({status:st=='启用'?'启用':'停用'})});if(r.success)loadTpls()}
async function tplDefault(id){const r=await api(`/contract-templates/${id}`,{method:'POST',body:JSON.stringify({is_default:true})});if(r.success)loadTpls()}
async function tplDelete(id){
  if(!confirm('删除该模板？'))return;
  const r=await api(`/contract-templates/${id}`,{method:'DELETE'});
  if(r.success)loadTpls();else alert(r.error||'失败');
}
function uploadTpl(){
  id('dmTitle').textContent='📄 上传合同模板';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;line-height:1.7">选择Word(.docx)模板文件，模板中用 {甲方名称} {乙方名称} {合同编号} {订单编号} {明细清单} {结算方式} {合计金额} 等占位符，下单后自动填充</div>
    <div class="fg" style="margin-top:6px"><label class="fl2">模板名称</label><input class="fc" id="tplName" placeholder="如: 标准采购合同V2"></div>
    <div class="fg"><label class="fl2">版本</label><input class="fc" id="tplVer" placeholder="V2"></div>
    <div class="fg"><label class="fl2">模板文件(.docx)</label><input class="fc" id="tplFile" type="file" accept=".docx"></div>`;
  id('detailModal').classList.add('show');
  id('dmFooter').innerHTML=`<button class="btn btn-o" onclick="closeMod()">取消</button><button class="btn btn-p" onclick="doUploadTpl()">上传</button>`;
}
async function doUploadTpl(){
  const f=id('tplFile').files[0];
  if(!f){alert('请选择模板文件');return}
  const fd=new FormData();fd.append('file',f);
  const up=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(r=>r.json());
  if(!up.file_path){alert('上传失败');return}
  const r=await api('/contract-templates',{method:'POST',body:JSON.stringify({name:id('tplName').value||f.name,version:id('tplVer').value||'V1',file_path:up.file_path})});
  if(r.success){alert('✅ 模板已上传');closeMod();loadTpls()}else alert(r.error||'失败');
}
async function loadSysLogs(){
  const l=await api('/logs');
  id('sysLogBox').innerHTML=rnder(l.slice(0,30),['created_at','operator','action','detail'],['时间','操作人','动作','详情'],
    x=>`<td style="font-size:8px">${esc(x.created_at)}</td><td>${esc(x.operator)}</td><td>${esc(x.action)}</td><td style="font-size:8px">${esc(x.detail||'')}</td>`);
}
function reportTab(t){
  document.querySelectorAll('#reportTabs button').forEach(b=>b.classList.remove('act'));
  document.querySelectorAll('#reportTabs button').forEach(b=>{if((t=='buy'&&b.textContent.includes('采购'))||(t=='stock'&&b.textContent.includes('库存'))||(t=='traffic'&&b.textContent.includes('往来')))b.classList.add('act')});
  id('reportBuy').style.display=t=='buy'?'':'none';
  id('reportStock').style.display=t=='stock'?'':'none';
  id('reportTraffic').style.display=t=='traffic'?'':'none';
}
async function loadApprTodo(){
  try{
    const a=(await api('/approvals/all-pending')).filter(x=>x.biz_type!=='purchase_order');  // V11.202: 订单审批栏目已删除
    const groups={purchase_request:'采购申请',purchase_order:'采购订单',contract:'合同',credit:'挂账',payment:'付款'};
    const cnt={};
    a.forEach(x=>{cnt[x.biz_type]=(cnt[x.biz_type]||0)+1});
    const _atb=id('apprTodoBox');if(!_atb)return; // V11.272: 容器缺失时直接返回, 避免 TypeError 中断渲染
    _atb.innerHTML=Object.entries(cnt).map(([k,v])=>`<div style="display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid var(--b);font-size:9px">
      <span class="tag tg-o">${esc(groups[k]||k)}</span><b>${v}</b> 条待审批
      <button class="btn btn-o btn-sm" style="margin-left:auto" onclick="sw('approvals')">去处理</button></div>`).join('')||'<div style="color:#999;padding:4px;font-size:9px">✅ 暂无待审批</div>';
  }catch(e){}
}
// V11.56: 月底三表 — 系统内展示 + 自动核对(不直接下载)
let __estData=null;
// ── V11.203 模块一1.3: 发票台账报表(合同/供应商维度+年/月/周/日分组+超期预警+导出) ──
function _invRepQs(){
  const p=new URLSearchParams();
  p.set('dim',id('invRepDim').value);
  const g=id('invRepGroup').value; if(g)p.set('group',g);
  const f=id('invRepFrom').value,t=id('invRepTo').value,s=id('invRepSup').value,st=id('invRepStatus').value;
  if(f)p.set('from',f); if(t)p.set('to',t); if(s)p.set('supplier',s); if(st)p.set('status',st);
  return p.toString();
}
async function loadInvReport(){
  const wrap=id('invRepWrap'); if(!wrap)return;
  wrap.innerHTML='<div class="loading">加载中...</div>';
  try{
    const qs=_invRepQs();
    const d=await api('/reports/invoice-stats'+(qs?'?'+qs:''));
    if(d.error){wrap.innerHTML='<div style="color:var(--d);font-size:11px">'+esc(d.error)+'</div>';return}
    const s=d.summary||{};
    id('invRepSum').innerHTML=`<div style="display:flex;flex-wrap:wrap;gap:14px;font-size:11px;margin-bottom:6px">
      <span>📄 合同数 <b>${s.contracts||0}</b></span><span>💰 合同总额 <b>¥${(s.amount||0).toFixed(2)}</b></span>
      <span style="color:#16a34a">✅ 已收发票金额 <b>¥${(s.inv_amount||0).toFixed(2)}</b></span>
      <span style="color:${(s.pending||0)>0.01?'var(--o)':'#888'}">⏳ 待收(欠票) <b>¥${(s.pending||0).toFixed(2)}</b></span>
      <span style="color:${(s.overdue_cnt||0)>0?'var(--d)':'#888'}">🚨 超期未收合同 <b>${s.overdue_cnt||0}</b>${(s.overdue_cnt||0)>0?' 请采购专员及时催收':''}</span></div>`;
    const groups=d.groups;
    let h='';
    if(groups){
      h='<table class="tb" style="font-size:10px"><tr style="background:#f0f4ff"><th>期间</th><th>合同数</th><th>合同金额</th><th>已收金额</th><th>待收金额</th></tr>'+
        groups.map(g=>`<tr><td><b>${esc(g.period)}</b></td><td>${g.contracts}</td><td>¥${(g.amount||0).toFixed(2)}</td><td style="color:#16a34a">¥${(g.inv_amount||0).toFixed(2)}</td><td style="color:${g.pending>0.01?'var(--o)':'#888'}">¥${(g.pending||0).toFixed(2)}</td></tr>`).join('')+'</table>';
    }else if(d.dim=='contract'){
      h='<table class="tb" style="font-size:10px"><tr style="background:#f0f4ff"><th>合同编号</th><th>供应商</th><th>金额</th><th>状态</th><th>预计首次开票</th><th>预计开票完成</th><th>已收发票</th><th>待收金额</th><th>预警</th></tr>'+
        (d.rows||[]).map(x=>`<tr${x.overdue?' style="background:#fdeaea"':''}><td><b>${esc(x.contract_no)}</b></td><td>${esc(x.supplier||'-')}</td><td>¥${(x.amount||0).toFixed(2)}</td><td>${tag(x.status)}</td><td>${esc(x.invoice_est_first||'-')}</td><td>${esc(x.invoice_est_done||'-')}</td><td style="color:#16a34a">${x.inv_count||0}张 ¥${(x.inv_amount||0).toFixed(2)}</td><td style="color:${x.pending>0.01?'var(--o)':'#888'}">¥${(x.pending||0).toFixed(2)}</td><td>${x.overdue?'<span style="color:#fff;background:var(--d);border-radius:3px;padding:0 5px;font-size:9px">⚠️超期</span>':''}</td></tr>`).join('')+'</table>';
    }else{
      h='<table class="tb" style="font-size:10px"><tr style="background:#f0f4ff"><th>供应商</th><th>合同数</th><th>合同总额</th><th>已收张数</th><th>已收金额</th><th>待收(欠票)</th><th>超期合同</th><th></th></tr>'+
        (d.rows||[]).map(x=>{const _enc=encodeURIComponent(x.supplier||'').replace(/'/g,'%27');
          return `<tr><td><b>${esc(x.supplier)}</b></td><td>${x.contracts}</td><td>¥${(x.amount||0).toFixed(2)}</td><td>${x.inv_count||0}</td><td style="color:#16a34a">¥${(x.inv_amount||0).toFixed(2)}</td><td style="color:${x.pending>0.01?'var(--o)':'#888'}">¥${(x.pending||0).toFixed(2)}</td><td style="color:${(x.overdue_cnt||0)>0?'var(--d)':''}">${x.overdue_cnt||0}</td><td><button class="lnk" style="color:var(--s)" onclick="showInvNodeCheck(decodeURIComponent('${_enc}'))" title="核对该供应商各合同/节点的欠票明细">📋 核对</button></td></tr>`;}).join('')+'</table>'+
        '<div style="font-size:9px;color:#999;margin-top:2px">点【核对】查看该供应商每份合同的发票回收节点完成情况，欠票一目了然，可直接催办。</div>';
    }
    const empty=!(d.rows&&d.rows.length)&&!groups;
    wrap.innerHTML=empty?'<div style="color:#999;font-size:10px;padding:4px 0">（无符合条件的合同记录）</div>':h;
  }catch(e){wrap.innerHTML='<div style="color:var(--d);font-size:11px">加载失败, 请稍后重试</div>'}
}
function invRepExport(){const qs=_invRepQs();window.open('/api/reports/invoice-stats/export'+(qs?'?'+qs:''),'_blank')}

// ── V11.225: 发票节点催办核对弹窗(供应商→各合同→节点级欠票明细) ──
async function showInvNodeCheck(sup){
  showDetail('📋 发票节点核对',`<div class="loading">加载 ${esc(sup)} 的发票台账...</div>`,`<button class="btn btn-o" onclick="closeMod()">关闭</button>`);
  let d=null;
  try{d=await api('/reports/invoice-node-ledger?supplier='+encodeURIComponent(sup))}catch(e){}
  const box=document.querySelector('#dmBody'); if(!box)return;
  if(!d||!d.list){box.innerHTML='<div style="color:var(--d);font-size:11px">加载失败, 请稍后重试</div>';return}
  const L=d.list;
  const totAmt=L.reduce((s,x)=>s+(x.amount||0),0), totRecv=L.reduce((s,x)=>s+(x.received_amount||0),0), totPend=Math.max(totAmt-totRecv,0);
  let h=`<div style="display:flex;flex-wrap:wrap;gap:12px;font-size:11px;margin-bottom:8px">
    <span>📄 合同 <b>${L.length}</b> 份</span><span>💰 合同总额 <b>¥${totAmt.toFixed(2)}</b></span>
    <span style="color:#16a34a">✅ 已收发票 <b>¥${totRecv.toFixed(2)}</b></span>
    <span style="color:${totPend>0.01?'var(--o)':'#888'}">⏳ 未开票欠款 <b>¥${totPend.toFixed(2)}</b></span>
    <span style="font-size:9px;color:#999">供应商 ${esc(sup)}</span></div>`;
  h+=L.map(x=>{
    const pend=x.pending||0;
    const stTxt=pend>0.01?(x.status=='执行中'?'<span style="color:#fff;background:#e67e22;border-radius:3px;padding:0 5px;font-size:9px">⏳欠票</span>':'<span style="color:#fff;background:#888;border-radius:3px;padding:0 5px;font-size:9px">已完结但欠票</span>'):'<span style="color:#fff;background:#16a34a;border-radius:3px;padding:0 5px;font-size:9px">✅无欠票</span>';
    let nrow='';
    if(x.has_nodes){
      nrow='<table style="width:100%;font-size:10px;margin-top:3px"><tr style="background:#f0f4ff"><th>节点</th><th style="text-align:left">条件/触发时点</th><th>约定金额</th><th>约定时间</th><th>该节点已收</th><th>状态</th></tr>'+
        x.nodes.map(n=>{
          const st2=n.done?'<span style="color:#fff;background:#16a34a;border-radius:3px;padding:0 5px;font-size:9px">✅收齐</span>':(n.overdue?'<span style="color:#fff;background:var(--d);border-radius:3px;padding:0 5px;font-size:9px">🔴超期未收</span>':'<span style="color:#fff;background:#e67e22;border-radius:3px;padding:0 5px;font-size:9px">待收</span>');
          return `<tr><td>第${n.seq}节点</td><td style="text-align:left">${esc(n.trigger_desc||'-')}</td><td>${(n.amount||0)>0?'¥'+(n.amount||0).toFixed(2):'按协商'}</td><td>${esc(n.plan_date||'-')}</td><td style="color:#16a34a">${n.received_count||0}张 ¥${(n.received_amount||0).toFixed(2)}</td><td>${st2}</td></tr>`;
        }).join('')+'</table>';
    }else{
      nrow='<div style="font-size:9px;color:#999;padding:3px 0">未设发票节点计划（老合同），按整合同核对：共收到 ¥'+(x.received_amount||0).toFixed(2)+' 元</div>';
    }
    return `<div style="border:1px solid #e5e7eb;border-radius:8px;padding:8px;margin-bottom:8px">
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:11px">
        <b>${esc(x.contract_no)}</b>${stTxt}
        <span style="color:#666">${esc(x.contract_name||'')}</span>
        <span>合同额 ¥${(x.amount||0).toFixed(2)}</span>
        <span style="color:#16a34a">已收 ¥${(x.received_amount||0).toFixed(2)}</span>
        <span style="color:${pend>0.01?'var(--o)':'#888'}">欠票 ¥${pend.toFixed(2)}</span>
        <button class="lnk" style="color:var(--s)" onclick="closeMod();showContract(${x.contract_id})">📄 查看合同/登记发票</button>
      </div>${nrow}</div>`;
  }).join('');
  box.innerHTML=h;
}

async function loadEstView(){
  try{
    const d=await api('/reports/est-view');
    __estData=d;
    // 核对结果
    id('estChecks').innerHTML=(d.checks||[]).map(c=>{
      const col=c.level=='ok'?'#2e7d32':c.level=='warn'?'#e65100':c.level=='danger'?'#c0392b':'#1f6feb';
      return `<div style="padding:2px 0;color:${col}">${esc(c.msg)}</div>`;
    }).join('');
    // 各tab计数
    id('estTabBtn_est').textContent=`📦 暂估（发票未回）${d.est.length}`;
    id('estTabBtn_hc').textContent=`🔴 红字冲销${d.hc.length}`;
    id('estTabBtn_br').textContent=`⚪ 白入（正式）${d.br.length}`;
    estTab('est');
  }catch(e){id('estChecks').innerHTML='<span style="color:var(--d)">加载失败</span>'}
}
function estTab(kind){
  const d=__estData;if(!d)return;
  ['est','hc','br'].forEach(k=>{
    id('estTabBtn_'+k).classList.toggle('act',k==kind);
  });
  const list=d[kind]||[];
  if(!list.length){id('estTableWrap').innerHTML='<div style="color:#999;font-size:10px;padding:4px 0">（无数据）</div>';return}
  id('estTableWrap').innerHTML=`<table class="tb" style="font-size:10px"><tr style="background:#f0f4ff"><th>入库单号</th><th>物资</th><th>规格</th><th>数量</th><th>金额(元)</th><th>发票号</th><th>日期</th></tr>`+
    list.map(x=>`<tr><td><b>${esc(x.receive_no)}</b></td><td>${esc(x.item_name)}</td><td>${esc(x.spec)}</td><td>${x.quantity}${esc(x.unit)}</td><td>¥${(x.amount||0).toFixed(0)}</td><td>${x.invoice_no?esc(x.invoice_no):'<span style="color:#c0392b">未回</span>'}</td><td>${esc(x.date)}</td></tr>`).join('')+
    `</table>`;
}
// V11.263: 三表导出 — 用fetch下载(不再window.open, 规避弹窗拦截导致'点不开')
async function estExport(kind){
  const nm={est:'暂估表',hc:'红冲表',br:'白入表'}[kind]||kind;
  const btn=event&&event.target?event.target:null;
  const old=btn?btn.textContent:''; if(btn){btn.disabled=true;btn.textContent='生成中...'}
  try{
    const r=await fetch('/api/reports/est-export?kind='+kind,{credentials:'include'});
    if(!r.ok){const j=await r.json().catch(()=>null);alert('导出失败: '+((j&&j.error)||r.status));return}
    const b=await r.blob();
    const a=document.createElement('a');
    a.href=URL.createObjectURL(b);
    a.download='月底三表_'+nm+'_'+new Date().toISOString().slice(0,10)+'.xlsx';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  }catch(e){alert('导出失败: '+e.message)}
  finally{if(btn){btn.disabled=false;btn.textContent=old}}
}
// V11.251: 溯源号点击 → 跳到报表中心并查询全链路
async function openTrace(t){
  try{sw('reports')}catch(e){}
  setTimeout(()=>{const q=id('traceQ');if(q){q.value=t;traceQuery();window.scrollTo(0,document.body.scrollHeight)}},350);
}
// V11.251(9.9任务4): 管理员手动解锁/恢复访问码保密(报价未全部完成时兜底查看/转发供应商访问码)
async function toggleInqAccess(iid, unlock){
  const r=await api(`/inquiry/${iid}/access-unlock`,{method:'POST',body:JSON.stringify({unlock:!!unlock})});
  if(r&&r.success){alert(unlock?'✅ 已解锁: 各供应商访问码现在可见, 可复制转发':'🔒 已恢复保密');showInquiry(iid)}
  else alert((r&&r.error)||'操作失败');
}
// V11.254(需求): 公司简码维护 — 加载公司列表可编辑保存
async function companyCodesCard(){
  const box=id('companyCodesBox');if(!box)return;
  box.innerHTML='<div class="loading">加载中...</div>';
  try{
    const m=await api('/contract-meta',{noCache:true});
    const cur={};
    try{const d=await api('/admin/dept-prefix');}catch(e){}
    box.innerHTML=`<table class="tb" style="font-size:9px"><thead><tr><th>公司名称</th><th>简码(≤4位)</th></tr></thead><tbody>
      ${(m.companies||[]).map(x=>`<tr><td>${esc(x.name)}</td><td><input value="${esc(x.code)}" style="width:70px;padding:3px 6px;border:1px solid #ccc;border-radius:4px;text-align:center" data-company="${esc(x.name)}" maxlength="4"></td></tr>`).join('')}
      <tr><td><input id="ncName" placeholder="新增公司名称" style="width:90%;padding:3px 6px;border:1px solid #ccc;border-radius:4px"></td><td><input id="ncCode" placeholder="简码" style="width:70px;padding:3px 6px;border:1px solid #ccc;border-radius:4px" maxlength="4"></td></tr>
      </tbody></table>
      <div style="color:#888;margin-top:4px">默认公司=列表第一家。修改保存后，新生成的合同编号按新简码。历史合同编号不变。</div>`;
  }catch(e){box.innerHTML='<div style="color:#c0392b">加载失败</div>'}
}
async function saveCompanyCodes(){
  const box=id('companyCodesBox');if(!box)return;
  const mp={};
  box.querySelectorAll('input[data-company]').forEach(inp=>{const v=(inp.value||'').trim().toUpperCase();if(v)mp[inp.dataset.company]=v});
  const nn=id('ncName'),nc=id('ncCode');
  if(nn&&nc&&(nn.value||'').trim()&&(nc.value||'').trim().toUpperCase())mp[nn.value.trim()]=(nc.value||'').trim().toUpperCase();
  if(!Object.keys(mp).length){alert('无修改');return}
  if(!confirm('保存公司简码？'))return;
  const r=await api('/admin/company-codes',{method:'POST',body:JSON.stringify({map:mp})});
  if(r&&r.success){alert('✅ 已保存');companyCodesCard()}else alert((r&&r.error)||'保存失败');
}
// V11.280: 溯源穿透查询 — 输入任意单据编号, 回溯到来源采购申请为溯源根查看整条链路
async function traceQuery(){
  const box=id('traceBox');if(!box)return;
  const t=(id('traceQ').value||'').trim();
  if(!t){alert('请输入单据编号');return}
  box.innerHTML='<div class="loading">查询全链路中...</div>';
  try{
    const d=await api('/trace/'+encodeURIComponent(t));
    if(!d||d.error){box.innerHTML='<div style="color:#c0392b">⚠️ '+(d&&d.error?esc(d.error):'查询失败')+'</div>';return}
    const _ords=(d.orders&&d.orders.length)?d.orders:(d.order?[d.order]:[]);
    let h=`<div style="font-size:10px;background:#f0f7ff;border:1px solid #d6e8ff;border-radius:6px;padding:6px 8px;margin-bottom:6px">🔗 输入编号 <b>${esc(d.trace_no)}</b>${d.matched_type?`（识别为 ${esc(d.matched_type)}）`:''} — 溯源根 <b>采购申请 ${esc(d.root_req_no||'-')}</b>${d.root_order_no?` · 根订单 ${esc(d.root_order_no)}`:''}<br>全链路：${_ords.length?'采购订单':''}${d.inquiries.length?'/询价':''}${d.contracts.length?'/合同':''}${d.receivings.length?'/入库':''}${d.flows.length?'/库存流水':''}${d.requisitions.length?'/出库领用':''}</div>`;
    const sec=(title,rows,cols,fmt)=>rows&&rows.length?`<div style="margin-top:6px"><b style="font-size:10px">${title}（${rows.length}）</b>
      <div style="overflow-x:auto"><table class="tb" style="font-size:8.5px;margin-top:2px;min-width:100%"><tr>${cols.map(c=>`<th style="text-align:left">${c}</th>`).join('')}</tr>${rows.map(fmt).join('')}</table></div></div>`:'';
    if(d.note)h+=`<div style="font-size:10px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:5px 8px;margin-bottom:4px">ℹ️ ${esc(d.note)}</div>`;
    if(d.biz_no)h+=`<div style="font-size:10px;background:#eef2ff;border:1px solid #d6e0ff;border-radius:6px;padding:5px 8px;margin-bottom:4px">🔖 主业务流水号 <b>${esc(d.biz_no)}</b>（该业务申请/订单/入库共用，可区分公司）</div>`;
    if(d.request)h+=sec('📝 采购申请（溯源根）',[d.request],['申请单号','部门','事由/物资','状态','申请日期'],x=>`<tr><td><b>${esc(x.req_no)}</b></td><td>${esc(x.dept||'-')}</td><td>${esc((x.purpose||x.item_name||'').slice(0,30))}</td><td>${tag(x.status)}</td><td>${esc((x.apply_date||x.created_at||'').slice(0,10))}</td></tr>`);
    h+=sec('🔍 三方询价',d.inquiries,['询价单号','标题','状态','溯源号'],x=>`<tr><td><b>${esc(x.inq_no)}</b></td><td>${esc(x.title||'-')}</td><td>${tag(x.status)}</td><td style="font-size:8px">${esc(x.trace_no||'-')}</td></tr>`);
    h+=sec('📋 采购订单',_ords,['单号','物资','数量','供应商','状态','金额'],x=>`<tr><td><b>${esc(x.order_no)}</b></td><td>${esc(x.item_name||'')}</td><td>${x.quantity||''}${esc(x.unit||'')}</td><td>${esc(x.supplier||'-')}</td><td>${tag(x.status)}</td><td>¥${(x.total_amount||0).toFixed(0)}</td></tr>`);
    h+=sec('📄 采购合同',d.contracts,['合同号','名称','金额','模板','状态'],x=>`<tr><td><b>${esc(x.contract_no)}</b></td><td>${esc(x.contract_name||'-')}</td><td>¥${(x.amount||0).toFixed(0)}</td><td style="font-size:8px">${esc((x.template_name||'').replace('买卖合同-','')||'-')}</td><td>${tag(x.status)}</td></tr>`);
    h+=sec('📦 入库单',d.receivings,['入库单号','物资','数量','批次','溯源号','状态'],x=>`<tr><td><b>${esc(x.receive_no)}</b></td><td>${esc(x.item_name||'-')}</td><td>${x.quantity}</td><td>${esc(x.batch_no||'整批')}</td><td style="font-size:8px">${esc(x.trace_no||'-')}</td><td>${tag(x.status)}</td></tr>`);
    h+=sec('🏢 库存流水',d.flows,['时间','物资','类型','数量','结存','单据','溯源号'],x=>`<tr><td style="font-size:8px">${esc((x.created_at||'').slice(5,16))}</td><td>${esc(x.item_name)}</td><td>${esc(x.flow_type)}</td><td>${x.qty}</td><td>${x.balance_after}</td><td style="font-size:8px">${esc(x.doc_no||'-')}</td><td style="font-size:8px">${esc(x.trace_no||'-')}</td></tr>`);
    h+=sec('🚚 出库领用',d.requisitions,['出库单','物资','数量','领取人','部门','溯源号'],x=>`<tr><td><b>${esc(x.req_no||('-#'+x.requisition_id))}</b></td><td>${esc(x.item_name)}</td><td>${x.quantity}${esc(x.unit||'')}</td><td>${esc(x.requester||'-')}</td><td>${esc(x.receive_dept||'-')}</td><td style="font-size:8px">${esc(x.trace_no||'-')}</td></tr>`);
    box.innerHTML=h;
  }catch(e){box.innerHTML='<div style="color:#c0392b">⚠️ 查询异常</div>'}
}
// V11.251: 存量历史数据溯源补录(仅配置管理员) — 空溯源号按关联订单批量回填
async function backfillTrace(){
  const box=id('traceBox');if(!box)return;
  if(!confirm('将扫描全部历史单据(入库单/合同/询价/库存流水/库存台账)中溯源编号为空且有关联订单的记录，按关联采购订单批量回填溯源编号。继续？'))return;
  box.innerHTML='<div class="loading">补录中...</div>';
  try{
    const r=await api('/admin/backfill-trace',{method:'POST',body:'{}'});
    if(r&&r.success){
      const b=r.backfilled||{};
      box.innerHTML=`<div style="color:#16a34a">✅ 存量溯源补录完成：入库单 <b>${b.receivings||0}</b>、合同 <b>${b.contracts||0}</b>、询价 <b>${b.inquiries||0}</b>、库存流水 <b>${b.flows||0}</b>、库存台账 <b>${b.inventory||0}</b> 条已回填</div>`;
    }else box.innerHTML='<div style="color:#c0392b">⚠️ '+(r&&r.error?esc(r.error):'补录失败')+'</div>';
  }catch(e){box.innerHTML='<div style="color:#c0392b">⚠️ 补录异常</div>'}
}
// V11.254(需求): 部门单号前缀后台维护 — 加载列表可编辑保存
async function deptPrefixCard(){
  const box=id('deptPrefixBox');if(!box)return;
  box.innerHTML='<div class="loading">加载中...</div>';
  try{
    const d=await api('/admin/dept-prefix');
    if(d&&d.list){
      box.innerHTML=`<table class="tb" style="font-size:9px"><thead><tr><th>部门</th><th>单号前缀(2位)</th></tr></thead><tbody>
        ${d.list.map(x=>`<tr><td>${esc(x.dept)}${x.extra?' <span class="tag" style="background:#f3f4f6;color:#888">内置</span>':''}</td>
        <td><input value="${esc(x.prefix)}" style="width:56px;padding:3px 6px;border:1px solid #ccc;border-radius:4px;text-align:center;text-transform:uppercase" data-dept="${esc(x.dept)}" maxlength="2"></td></tr>`).join('')}
        </tbody></table>
        <div style="color:#888;margin-top:4px">新增部门：先在部门管理中建部门，再来此设前缀（默认自动生成，冲突时手动改）。保存后新单据立即按新前缀编号。</div>`;
    }else box.innerHTML='<div style="color:#c0392b">加载失败</div>';
  }catch(e){box.innerHTML='<div style="color:#c0392b">加载失败</div>'}
}
async function saveDeptPrefix(){
  const box=id('deptPrefixBox');if(!box)return;
  const mp={};
  box.querySelectorAll('input[data-dept]').forEach(inp=>{
    const v=(inp.value||'').trim().toUpperCase();
    if(v)mp[inp.dataset.dept]=v;
  });
  if(!Object.keys(mp).length){alert('无修改');return}
  if(!confirm('保存部门单号前缀映射？新单据将按新前缀编号（历史单据不变）。'))return;
  const r=await api('/admin/dept-prefix',{method:'POST',body:JSON.stringify({map:mp})});
  if(r&&r.success){alert('✅ 已保存');deptPrefixCard()}else alert((r&&r.error)||'保存失败');
}
// V11.244: 业务卡点排查(①已审批未采购 ②已采购未到货 ③已入库未回票) — 报表中心面板
let _ckCache=null;
function _ckTab(list, cols){ // 通用渲染: list=行数组, cols=[{k,label}]
  if(!list||!list.length) return '<div style="color:#999;font-size:11px">无该类型卡点 ✅</div>';
  let h='<table style="width:100%;font-size:10px;border-collapse:collapse"><tr style="background:#f7f9fc">';
  cols.forEach(c=>h+=`<th style="padding:3px;border:1px solid #eee;text-align:left">${c.label}</th>`);
  h+='</tr>';
  list.slice(0,60).forEach(r=>{
    h+='<tr>';
    cols.forEach(c=>{let v=r[c.k]; if(v===null||v===undefined)v=''; h+=`<td style="padding:3px;border:1px solid #eee">${esc(String(v))}</td>`});
    h+='</tr>';
  });
  if(list.length>60) h+=`<tr><td colspan="${cols.length}" style="padding:3px;color:#999">…共 ${list.length} 条,已显示前60条</td></tr>`;
  return h+'</table>';
}
function _ckFail(msg){ // V11.268: 加载失败可见(原静默卡在"查询中")
  ['ckA','ckB','ckC'].forEach(i=>{const el=id(i);if(el){el.textContent='⚠️ 加载失败';el.style.color='#c62828';el.style.cursor='pointer';el.onclick=loadCheckpoints}});
  const w=id('ckWrap'); if(w) w.innerHTML=`<div style="color:#c62828;font-size:11px">⚠️ 数据加载失败：${esc(msg||'网络较慢或服务异常')} <button class="btn btn-p btn-sm" onclick="loadCheckpoints()">重试</button></div>`;
}
// V11.286: 维修金额差异表(预估/定损/实际/差异率) — 报表中心面板
async function loadRepairDiff(){
  const w=id('repairDiffWrap'); if(!w)return;
  w.innerHTML='<span style="color:#999">加载中…</span>';
  let j={};
  try{ j=await api('/reports/repair-diff'); }catch(e){ w.innerHTML='<span style="color:#c62828">加载失败：'+(e.message||'')+' <button class="btn btn-p btn-sm" onclick="loadRepairDiff()">重试</button></span>'; return; }
  const s=j.summary||{}, rows=j.rows||[];
  if(!rows.length){ w.innerHTML='<span style="color:#999">暂无维修记录</span>'; return; }
  w.innerHTML=`<div style="font-size:10px;color:#555;margin-bottom:4px">共 <b>${s.total}</b> 张 ｜ 已完工 <b>${s.done}</b> ｜ 预估合计 ¥${(s.est||0).toFixed(2)} ｜ 定损合计 ¥${(s.det||0).toFixed(2)} ｜ 实际合计 ¥<b style="color:#c0392b">${(s.actual||0).toFixed(2)}</b> ｜ 超预估 <b style="color:#c0392b">${s.over_cnt||0}</b> 张 合计 ¥${(s.over_amt||0).toFixed(2)}${s.unfilled?` ｜ <span style="color:#b7791f">${s.unfilled} 张完工单未填实际金额</span>`:''}</div>
  <div style="overflow-x:auto"><table class="tb" style="font-size:10px;min-width:920px"><thead><tr><th>申请号</th><th>设备</th><th>预估(元)</th><th>定损合计(元)</th><th>实际结算(元)</th><th>差异额(元)</th><th>差异率</th><th>阶段</th><th>完工日期</th></tr></thead><tbody>${rows.map(x=>`<tr style="${x.diff>0?'background:#fdeaea':''}"><td><b>${esc(x.req_no)}</b></td><td>${esc(x.device||'—')}</td><td style="text-align:right">${(x.est||0).toFixed(2)}</td><td style="text-align:right">${(x.det||0).toFixed(2)}</td><td style="text-align:right">${(x.actual||0).toFixed(2)}</td><td style="text-align:right;${x.diff>0?'color:#c0392b;font-weight:700':''}">${x.diff>0?'+':''}${(x.diff||0).toFixed(2)}</td><td style="text-align:right">${(x.rate===null||x.rate===undefined)?'—':x.rate+'%'}</td><td>${esc(x.stage||'')}</td><td>${esc(x.done_date||'—')}</td></tr>`).join('')}</tbody></table></div>`;
}
async function loadCheckpoints(){
  const tb=id('tbCard');
  if(tb) tb.style.display=(ME&&ME.role==='系统管理员')?'':'none';
  ['ckA','ckB','ckC'].forEach(i=>{const el=id(i); if(el){el.textContent=el.textContent.replace('加载中','查询中').replace('⚠️ 加载失败','查询中')}});
  let d;
  try{ d=await api('/reports/checkpoints'); }   // V11.268: 修正原 api('/api/...') 双前缀404
  catch(e){ _ckFail(e&&e.message); return }
  if(!d||d.error){ _ckFail(d&&d.error); return }
  _ckCache=d;
  const A=(d.approved_no_purchase||[]), B=(d.purchased_no_goods||[]), C=(d.stored_no_invoice||[]);
  if(id('ckA')) id('ckA').textContent=`① 已审批未采购: ${A.length} 单`;
  if(id('ckB')) id('ckB').textContent=`② 已采购未到货: ${B.length} 单`;
  if(id('ckC')) id('ckC').textContent=`③ 已入库未回票: ${C.length} 单`;
  const h=
   `<div style="margin-bottom:4px;font-size:11px;color:#e65100">■ ① 已审批采购申请、尚未发起采购(${A.length}) — 对应单据: 采购申请</div>`+
   _ckTab(A,[{k:'req_no',label:'申请单号'},{k:'purpose',label:'采购事由'},{k:'dept',label:'部门'},{k:'apply_date',label:'申请日期'},{k:'total_estimated',label:'预估金额'}])+
   `<div style="margin:8px 0 4px;font-size:11px;color:#f9a825">■ ② 已采购、货物未回(${B.length}) — 待验收待定余量&gt;0(对应单据: 采购订单, 可在订单内分批验收/封单)</div>`+
   _ckTab(B,[{k:'order_no',label:'订单号'},{k:'supplier',label:'供应商'},{k:'req_no',label:'申请单号'},{k:'purpose',label:'采购事由'},{k:'order_qty',label:'订购数'},{k:'in_qty',label:'已入库数'},{k:'target_date',label:'目标日期'}])+
   `<div style="margin:8px 0 4px;font-size:11px;color:#c62828">■ ③ 已入库、发票未回未核对(${C.length}) — 暂估挂账中(对应单据: 入库单, 收到发票后点单号旁🧾发票核对红冲转正式)</div>`+
   _ckTab(C,[{k:'receive_no',label:'入库单号'},{k:'order_no',label:'订单号'},{k:'supplier',label:'供应商'},{k:'req_no',label:'申请单号'},{k:'purpose',label:'采购事由'},{k:'quantity',label:'入库数'}]);
  const w=id('ckWrap'); if(w) w.innerHTML=h;
}
function ckExport(){
  if(!_ckCache){alert('请先点击「🔄 刷新」加载数据');return}
  // 组装CSV三块
  const rows=[['== ① 已审批未采购 ==']];
  (_ckCache.approved_no_purchase||[]).forEach(x=>rows.push([x.req_no,x.purpose,x.dept,x.apply_date,x.total_estimated??'']));
  rows.push(['== ② 已采购未到货 ==']);
  (_ckCache.purchased_no_goods||[]).forEach(x=>rows.push([x.order_no,x.supplier,x.purpose,x.order_qty,x.in_qty,x.target_date]));
  rows.push(['== ③ 已入库未回票 ==']);
  (_ckCache.stored_no_invoice||[]).forEach(x=>rows.push([x.receive_no,x.order_no,x.supplier,x.purpose,x.quantity]));
  const csv='\ufeff'+rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  a.download=`业务卡点排查_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
}
// V11.246: 数据工具箱(仅系统管理员) — 生成测试链/清理【测试】/只读SQL
async function mkTestChain(){
  const name=(id('tbName').value||'').trim();
  if(!name){alert('请填物料名');return}
  if(!confirm(`生成测试链: ${name} × ${id('tbQty').value||10} ${id('tbUnit').value} @ ¥${id('tbPrice').value||50}？\n将创建 采购申请→订单→暂估入库(已入库,发票未回), 不触发审批/钉钉。`))return;
  const r=await api('/toolbox/mk-test-chain',{method:'POST',body:JSON.stringify({
    item_name:name,quantity:parseFloat(id('tbQty').value)||10,price:parseFloat(id('tbPrice').value)||0,
    spec:id('tbSpec').value||'',unit:id('tbUnit').value||'个',supplier:id('tbSup').value||''})});
  if(r.success){id('tbOut').innerHTML=`<div style="color:#2e7d32">✅ 已生成: 申请 ${r.req_no} → 订单 ${r.order_no} → <b>入库单 ${r.receive_no}</b>（暂估已入库 ¥${r.total}）<br>${r.tip}</div>`;alert('✅ 测试链已生成\n入库单 '+r.receive_no+'\n去 入库 列表可点🧾发票核对测试红冲')}
  else alert('失败: '+(r.error||''));
}
// V11.249: 生成测试合同链(合同·待审批)
async function mkTestContract(){
  const name=(id('tbName').value||'').trim();
  if(!name){alert('请填物料名');return}
  if(!confirm(`生成测试合同链: ${name} × ${id('tbQty').value||10} ${id('tbUnit').value} @ ¥${id('tbPrice').value||50}？\n将创建 采购申请→订单→合同(待审批), 审批人挂合同流程首节点, 不触发钉钉。`))return;
  const r=await api('/toolbox/mk-contract-chain',{method:'POST',body:JSON.stringify({
    item_name:name,quantity:parseFloat(id('tbQty').value)||10,price:parseFloat(id('tbPrice').value)||0,
    spec:id('tbSpec').value||'',unit:id('tbUnit').value||'个',supplier:id('tbSup').value||''})});
  if(r.success){id('tbOut').innerHTML=`<div style="color:#2e7d32">✅ 已生成测试合同: <b>${r.contract_no}</b>(${r.name} ¥${r.total}, 待审批, 审批人:${r.approver})<br>${r.tip}</div>`;alert('✅ 测试合同已生成\n合同号 '+r.contract_no+'\n去 合同管理-待审批 列表查看/测试审批')}
  else alert('失败: '+(r.error||''));
}
async function cleanTest(){
  if(!confirm('确认删除全部【测试】标签数据(申请/订单/入库/合同)?此操作不可恢复!'))return;
  if(!confirm('再确认一次: 只删【测试】开头的数据, 生产真实数据不受影响。确认清理?'))return;
  const r=await api('/toolbox/cleanup-test',{method:'POST',body:'{}'});
  if(r.success){id('tbOut').innerHTML=`<div style="color:#2e7d32">✅ 已清理: 申请${r.requests} 订单${r.orders} 入库${r.receivings}</div>`;alert('✅ 已清理测试数据 '+r.requests+' 申请 / '+r.receivings+' 入库');loadReceivings&&loadReceivings()}
  else alert('失败: '+(r.error||''));
}
async function runToolSql(){
  const sql=(id('tbSql').value||'').trim();
  if(!sql){alert('请填SQL');return}
  const r=await api('/toolbox/query',{method:'POST',body:JSON.stringify({sql})});
  const w=id('tbOut');
  if(!r||r.error){w.innerHTML=`<div style="color:#c62828">${esc(r?.error||'查询失败')}</div>`;return}
  if(!r.cols||!r.cols.length){w.innerHTML='<div style="color:#999">查询成功, 0 行</div>';return}
  let h=`<table style="width:100%;border-collapse:collapse;font-size:10px"><tr style="background:#f0f4fa">${r.cols.map(c=>`<th style="border:1px solid #e3e8f0;padding:2px;text-align:left">${esc(c)}</th>`).join('')}</tr>`;
  (r.rows||[]).forEach(row=>{h+='<tr>'+row.map(v=>`<td style="border:1px solid #eee;padding:2px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v===null||v===undefined?'':String(v))}</td>`).join('')+'</tr>'});
  h+=`</table><div style="color:#888;margin-top:3px">共 ${r.total} 行(最多显示300)</div>`;
  w.innerHTML=h;
}
async function loadReports2(){
  try{
    const d=await api('/reports2');
    // 采购报表
    id('rExec').innerHTML=rnder((d.exec||[]).slice(0,20),['order_no','item_name','supplier','total_amount','trade_mode','status','target_date'],['订单号','物资','供应商','金额','模式','状态','目标日'],
      x=>`<td><b>${esc(x.order_no)}</b></td><td>${esc(x.item_name)}</td><td>${esc(x.supplier)}</td><td>¥${(x.total_amount||0).toFixed(0)}</td><td>${esc(x.trade_mode||'-')}</td><td>${tag(x.status)}</td><td>${esc(x.target_date||'')}</td>`);
    id('rByItem').innerHTML=rnder((d.by_item||[]),['item_name','cnt','qty','s'],['商品','单数','数量','金额'],
      x=>`<td><b>${esc(x.item_name)}</b></td><td>${x.cnt}</td><td>${x.qty}</td><td>¥${(x.s||0).toFixed(0)}</td>`);
    id('rBySup').innerHTML=rnder((d.by_sup||[]),['supplier','cnt','s'],['供应商','单数','金额'],
      x=>`<td><b>${esc(x.supplier)}</b></td><td>${x.cnt}</td><td>¥${(x.s||0).toFixed(0)}</td>`);
    id('rPrice').innerHTML=rnder((d.price_track||[]).slice(0,30),['item_name','spec','price','supplier','created_at'],['商品','规格','成交价','供应商','时间'],
      x=>`<td>${esc(x.item_name)}</td><td>${esc(x.spec||'')}</td><td><b>¥${(x.price||0).toFixed(2)}</b></td><td>${esc(x.supplier)}</td><td style="font-size:8px">${esc((x.created_at||'').slice(0,19))}</td>`);
    // 库存报表
    id('stockKpi').innerHTML=`<div class="kc"><div class="kl">当前库存品类</div><div class="kv cp">${(d.stock_low||[]).length}</div></div>
      <div class="kc"><div class="kl">30天入库</div><div class="kv cs">${d.in_sum||0}</div></div>
      <div class="kc"><div class="kl">30天出库</div><div class="kv cw">${d.out_sum||0}</div></div>`;
    id('rStock').innerHTML=rnder((d.stock_low||[]),['item_name','quantity','safe_stock'],['物资','现存量','安全库存'],
      x=>`<td><b>${esc(x.item_name)}</b></td><td style="color:var(--d);font-weight:600">${x.quantity}</td><td>${x.safe_stock}</td>`);
    id('rStockLow').innerHTML=rnder((d.stock_low||[]),['item_name','quantity','safe_stock'],['物资','库存','安全线'],
      x=>`<td><b>${esc(x.item_name)}</b></td><td style="color:${x.quantity<=0?'var(--d)':'var(--w)'};font-weight:600">${x.quantity}</td><td>${x.safe_stock}</td>`);
    id('rInOut').innerHTML=rnder((d.inout||[]).slice(0,50),['type','no','item_name','qty','t'],['类型','单号','物资','数量','时间'],
      x=>`<td><span class="tag ${x.type=='入库'?'tg-g':'tg-o'}">${esc(x.type)}</span></td><td>${esc(x.no)}</td><td>${esc(x.item_name)}</td><td>${x.qty}</td><td style="font-size:8px">${esc((x.t||'').slice(0,19))}</td>`);
    // V11.206c 模块七: 入库/出库统计卡
    id('rRcvStats').innerHTML=rnder((d.rcv_stats||[]),['typ','cnt','qty'],['类型','单数','数量'],
      x=>`<td><span class="tag" style="background:${x.typ.includes('暂估')?'#fff3e0':'#e8f5e9'};color:${x.typ.includes('暂估')?'#e65100':'#2e7d32'}">${esc(x.typ)}</span></td><td>${x.cnt}</td><td><b>${x.qty}</b></td>`);
    id('rReqStats').innerHTML=rnder((d.req_stats||[]),['dept','cnt','qty'],['部门','单数','数量'],
      x=>`<td><b>${esc(x.dept)}</b></td><td>${x.cnt}</td><td>${x.qty}</td>`);
    if(!(d.rcv_stats||[]).length)id('rRcvStats').innerHTML='<div style="padding:8px;color:#999;font-size:10px">暂无已入库数据</div>';
    if(!(d.req_stats||[]).length)id('rReqStats').innerHTML='<div style="padding:8px;color:#999;font-size:10px">暂无出库数据</div>';
    // 往来报表
    id('trafficKpi').innerHTML=`<div class="kc"><div class="kl">累计已付款</div><div class="kv cp">¥${((d.pay_sum||0)/10000).toFixed(1)}万</div></div>
      <div class="kc"><div class="kl">超期应付款</div><div class="kv cd">${(d.overdue_pay||[]).length}笔</div></div>`;
    id('rPay').innerHTML=`<div style="padding:6px;font-size:11px">累计付款金额: <b>¥${(d.pay_sum||0).toFixed(2)}</b></div>`;
    id('rOverduePay').innerHTML=rnder((d.overdue_pay||[]),['credit_no','supplier','amount','created_at'],['挂账单','供应商','金额','挂账时间'],
      x=>`<td>${esc(x.credit_no)}</td><td>${esc(x.supplier)}</td><td style="color:var(--d)">¥${(x.amount||0).toFixed(0)}</td><td style="font-size:8px">${esc((x.created_at||'').slice(0,19))}</td>`);
    id('rSupLedger').innerHTML=rnder((d.sup_ledger||[]),['supplier','cnt','s'],['供应商','订单数','累计金额'],
      x=>`<td><b>${esc(x.supplier)}</b></td><td>${x.cnt}</td><td>¥${(x.s||0).toFixed(0)}</td>`);
  }catch(e){}
}

// ================= V11.224 模块二: 全维度时间查询中心 =================
let _TQ_META = null;
async function showTimeQuery(preBiz){
  if(__guardOpen('tq:main'))return;
  try{
    if(!_TQ_META)_TQ_META=(await api('/timequery/meta')).bizs||[];
  }catch(e){}
  if(!_TQ_META||!_TQ_META.length){alert('时间查询元数据加载失败');return}
  const preB=(preBiz&&_TQ_META.find(b=>b.key==preBiz))?_TQ_META.find(b=>b.key==preBiz):_TQ_META[0];
  id('dmTitle').textContent='⏱️ 全维度时间查询';
  id('dmBody').innerHTML=`
    <div style="font-size:9px;color:#666;margin-bottom:6px">按 <b>业务类型 + 时间字段 + 时间范围</b> 精准查询全量单据（支持快捷区间 / 自定义起止 / 精确到时分），可查看关联明细、一键导出Excel。金额字段按您的角色权限自动脱敏。</div>
    <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-bottom:4px">
      <select id="tqBiz" class="fc" style="width:130px" onchange="tqFieldReload()">${_TQ_META.map(b=>`<option value="${b.key}" ${b.key==preB.key?'selected':''}>${esc(b.label)}</option>`).join('')}</select>
      <select id="tqField" class="fc" style="width:130px"></select>
      <span style="font-size:9px;color:#888">快捷:</span>
      <button class="btn btn-sm ${preB.quick=='today'?'btn-p':''}" id="tqQ_today" onclick="tqQuick('today')">今日</button>
      <button class="btn btn-sm" id="tqQ_7d" onclick="tqQuick('7d')">近7天</button>
      <button class="btn btn-sm" id="tqQ_30d" onclick="tqQuick('30d')">近30天</button>
      <button class="btn btn-sm" id="tqQ_month" onclick="tqQuick('month')">本月</button>
      <button class="btn btn-sm" id="tqQ_year" onclick="tqQuick('year')">本年</button>
    </div>
    <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-bottom:4px">
      <input type="datetime-local" step="1" id="tqFrom" class="fc" style="width:158px" step="1" onchange="tqClearQuick()"> <span style="font-size:9px">~</span>
      <input type="datetime-local" step="1" id="tqTo" class="fc" style="width:158px" step="1" onchange="tqClearQuick()">
      <input id="tqKw" class="fc" style="width:120px" placeholder="关键词(单号/名称/供应商)" onkeydown="if(event.key==='Enter')tqSearch()">
      <button class="btn btn-p btn-sm" onclick="tqSearch()">🔍 查询</button>
      <button class="btn btn-o btn-sm" onclick="tqExport()">⬇️ 导出Excel</button>
      <span id="tqCnt" style="font-size:9px;color:#888"></span>
    </div>
    <div style="font-size:8.5px;color:#999;margin-bottom:3px">💡 快捷与自定义互斥：点快捷自动清空自定义起止；也可留空时间直接查（=全部时间）。时间精确到「分」，查询时自动按 00:00:00 ~ 59:59 秒边界。</div>
    <div id="tqRes" style="font-size:9.5px"><div class="loading">请选择条件后点击查询（默认已加载近30天）</div></div>`;
  id('dmFooter').innerHTML='<button class="btn btn-o" onclick="closeMod()">关闭</button>';
  id('detailModal').classList.add('show');
  window._tqQuick='30d';
  tqFieldReload();
  setTimeout(()=>{tqQuick('30d');tqSearch()},150);
}
function tqFieldReload(){
  const biz=id('tqBiz').value;
  const meta=_TQ_META.find(b=>b.key===biz);
  if(!meta)return;
  id('tqField').innerHTML=meta.fields.map(f=>`<option value="${f.col}">按${f.label}</option>`).join('');
  id('tqKw').placeholder=meta.key=='approval'?'关键词(类型/角色/审批人)':meta.key=='doclog'?'关键词(动作/操作人/单号)':'关键词(单号/名称/供应商)';
  window._tqLabel=meta.label;window._tqNoCol=(meta.key=='approval'||meta.key=='doclog')?'':(meta.key=='inventory'?'item_name':'');
}
function tqQuick(q){
  window._tqQuick=q;
  ['today','7d','30d','month','year'].forEach(k=>{const b=id('tqQ_'+k);if(b)b.classList.toggle('btn-p',k===q)});
  id('tqFrom').value='';id('tqTo').value='';
}
function tqClearQuick(){window._tqQuick='';['today','7d','30d','month','year'].forEach(k=>{const b=id('tqQ_'+k);if(b)b.classList.remove('btn-p')})}
function tqParams(){
  const biz=id('tqBiz').value,tf=id('tqField').value,kw=id('tqKw').value.trim();
  const p=new URLSearchParams({biz,tf});
  if(window._tqQuick)p.set('quick',window._tqQuick);
  const fr=id('tqFrom').value,to=id('tqTo').value;
  // V11.224 精确到秒: datetime-local带step=1可输入秒; 无秒时补00:00/59:59(含当天整秒)
  if(fr){let v=fr.replace('T',' ');v=v.length===16?v+':00':v;p.set('from',v)}
  if(to){let v=to.replace('T',' ');v=v.length===16?v+':59':v;p.set('to',v)}
  if(kw)p.set('kw',kw);
  return p.toString();
}
async function tqSearch(){
  const box=id('tqRes');if(!box)return;
  box.innerHTML='<div class="loading">查询中...</div>';
  const d=await api('/timequery?'+tqParams(),{noCache:true}).catch(e=>({error:(e.error||e.message||'查询失败')}));
  if(d.error){box.innerHTML=`<div style="color:#c0392b;padding:6px">❌ ${esc(d.error)}</div>`;return}
  const rows=d.rows||[];const noCol=d.no_col,dispCol=d.disp_col;
  id('tqCnt').textContent=`共 ${d.total} 条`;
  if(!rows.length){box.innerHTML='<div style="color:#999;padding:10px;text-align:center">暂无符合条件的数据</div>';return}
  // 展示列: 编号/内容/状态/时间字段值/明细行数/操作
  const tf=id('tqField').value;
  const tfLabel=id('tqField').selectedOptions[0]?.textContent||'时间';
  let h='<table class="tb" style="font-size:9px"><thead><tr><th>#</th><th>编号</th><th>内容</th><th>状态</th><th>'+esc(tfLabel)+'</th><th>明细</th><th>操作</th></tr></thead><tbody>';
  rows.forEach((x,i)=>{
    const no=x._disp_no||x[noCol]||x.id;
    const main=x._disp_main||x[dispCol]||x.device_name||x.purpose||x.contract_name||x.supplier||x.item_name||x.reason||x.title||'';
    const biz=id('tqBiz').value;
    const actBtn=biz=='approval'?'':`<button class="lnk" onclick="tqGoto('${biz}',${x.id})">👁 查看</button>`;
    h+=`<tr><td>${i+1}</td><td><b>${esc(String(no))}</b></td><td style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(String(main).slice(0,60))}</td><td>${x.status?esc(String(x.status)):'—'}</td><td style="font-size:8px">${esc(String(x[tf]||'').slice(0,19))}</td><td>${x._sub_cnt?'<span style="color:#1f6feb">'+x._sub_cnt+'行</span>':'—'}</td><td>${actBtn||''}</td></tr>`;
  });
  h+='</tbody></table>';
  box.innerHTML=h;
}
async function tqGoto(biz,bid){
  // 关联跳转: 打开对应业务详情(复用各模块查看函数); 无详情函数类型弹行数据
  const map={'purchase_request':'showPRequest','purchase_order':'showOrder','receiving':'showRcvDetail','requisition':'showRequisitionDetail','return_request':'showReturnDetail','repair_plan':'showRepairDetail','repair_change':'showPRequest','repair_direct':'showPRequest','contract':'showContract','inquiry':'showInquiry',
    'emergency_temp':'emgDetail','emergency_formal':'emgDetail','emergency_finance':'emgDetail','emergency_extend':'emgDetail','emergency_convert':'emgDetail'};
  const fn=map[biz];
  if(fn&&typeof window[fn]==='function'){try{await window[fn](bid);return}catch(e){}}
  // 降级: 展示原始行
  try{
    const d=await api('/timequery?'+tqParams(),{noCache:true});
    const row=(d.rows||[]).find(x=>x.id===bid);
    if(row){
      const kvs=Object.entries(row).filter(([k,v])=>!k.startsWith('_')&&v!==null&&v!==''&&!['id'].includes(k)).slice(0,24);
      showDetail('📄 '+((row._disp_no)||row[d.no_col]||('#id '+bid)),'<div class="c2">'+kvs.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(String(v).slice(0,80))}</dd></div>`).join('')+'</div>','<button class="btn btn-o" onclick="closeMod()">关闭</button>');
      return;
    }
  }catch(e){}
  alert('该类型详情暂不支持跳转');
}
async function tqExport(){
  const u='/timequery/export?'+tqParams();
  const a=document.createElement('a');
  const r=await fetch('/api'+u,{credentials:'include'}).catch(()=>null);
  if(!r||!r.ok){alert('导出失败(可能无数据或网络慢)');return}
  const blob=await r.blob();
  const fn=(r.headers.get('Content-Disposition')||'').match(/filename\*=UTF-8''([^;]+)/);
  a.href=URL.createObjectURL(blob);
  a.download=fn?decodeURIComponent(fn[1]):('时间查询.xlsx');
  document.body.appendChild(a);a.click();a.remove();
}
// 在系统设置页/报表页放统一入口(供 showTraceSearch 旁挂按钮调用)
function openTimeQueryFor(bizKey){sw('reports');setTimeout(()=>showTimeQuery(bizKey),300)}
function tqFromReports(){showTimeQuery('purchase_order')}

// ============================================================
// V11.332 应急采购全链路打通（需求《应急采购全链路后续流程打通》）
//   应急询价(单家) → 提交定标(自动生成应急订单) → 标记发货 → 应急入库验收(库管审批,分批)
//   → 自动临时入库「临时待分配库」 → 库管自主分配到正式库房(调拨流水+留痕,可撤回) → 补资料转正
// 与常规流程物理分区(独立Tab/独立页), 底层共用(订单/入库/库存/调拨/供应商档案/价格库)
// ============================================================
// V11.334 应急询价/采购接单: 供应商改为「下拉选择系统供应商档案」(与常规询价 V11.161 同口径) — 选档案自动填入名称, 仍可手工输入新供应商
let EMG_SUP_ARCHIVE=null;
async function emgSupArchive(){
  if(EMG_SUP_ARCHIVE)return EMG_SUP_ARCHIVE;
  try{EMG_SUP_ARCHIVE=await api('/suppliers/pick',{noCache:true})}catch(e){EMG_SUP_ARCHIVE=[]}
  return EMG_SUP_ARCHIVE||[]
}
function emgSupOpts(cur){
  const c=(cur||'').trim(), rows=(EMG_SUP_ARCHIVE||[]).filter(s=>s&&s.name);
  let h=rows.length
    ? '<option value="">— 从系统供应商档案选择 —</option>'+rows.map(s=>`<option value="${esc(s.name)}"${s.name===c?' selected':''}>${esc(s.name)}${s.contact?('｜'+esc(s.contact)):''}${s.phone?('｜'+esc(s.phone)):''}</option>`).join('')
    : '<option value="">暂无档案供应商（请手工输入）</option>';
  if(c&&!rows.some(s=>s.name===c))h+=`<option value="${esc(c)}" selected>${esc(c)}（当前）</option>`;
  return h;
}
function emgPickSup(dst){
  const s=id('emgSupSel'); if(!s)return; const v=s.value||''; if(!v)return;
  const t=id(dst||'emgInqSup'); if(t)t.value=v;
}
function emgInqCalc(){
  const a=parseFloat((id('emgInqAmt')||{}).value||0)||0, r0=parseFloat((id('emgInqRate')||{}).value||0)||0;
  const ex=a>0?(a/(1+r0/100)):0;
  if(id('emgInqEx'))id('emgInqEx').textContent='¥'+ex.toFixed(2);
  if(id('emgInqTax'))id('emgInqTax').textContent='¥'+(a-ex).toFixed(2);
}
async function emgInqUp(){
  const f=id('emgInqFile'); if(!f||!f.files||!f.files[0])return;
  const fd=new FormData(); fd.append('file',f.files[0]);
  const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  const p=r.file_path||r.path||r.url||r.filename;
  if(p){ window.__emgInqAtts=(window.__emgInqAtts||[]).concat(p); id('emgInqAtts').textContent='📎 已上传 '+window.__emgInqAtts.length+' 个'; }
  else alert('附件上传失败：'+(r.error||'请重试'));
}
async function emgInquiryForm(eid){
  const r=(window._emgRows||[]).find(x=>x.id==eid)||{};
  window.__emgInqAtts=[];
  await emgSupArchive();
  showDetail('📝 应急单家询价 · '+esc(r.emg_no||''),
    `<div style="font-size:10px;color:#666;margin-bottom:6px">应急通道仅支持 <b>1家供应商</b> 报价（精简流程，无需三方比价/开标）；保存后点【✅ 提交定标】即自动生成应急采购订单。</div>
     <div class="c2">
       <div><dt>物资</dt><dd>${esc(r.item_name||'')} ${esc(r.spec||'')} × ${r.quantity||0}${esc(r.unit||'')}</dd></div>
       <div><dt>供应商（限1家）*</dt><dd><select class="fc" id="emgSupSel" onchange="emgPickSup('emgInqSup')">${emgSupOpts(r.inq_supplier||'')}</select><input class="fc" id="emgInqSup" value="${esc(r.inq_supplier||'')}" placeholder="选上方档案自动填入，也可手工输入新供应商" style="margin-top:3px"></dd></div>
       <div><dt>报价金额(含税) *</dt><dd><input class="fc" type="number" step="0.01" id="emgInqAmt" value="${r.inq_amount||r.est_amount||0}" oninput="emgInqCalc()"></dd></div>
       <div><dt>税率 %</dt><dd><input class="fc" type="number" step="1" id="emgInqRate" value="${r.inq_tax_rate||13}" oninput="emgInqCalc()"></dd></div>
       <div><dt>不含税金额</dt><dd><b id="emgInqEx">—</b></dd></div>
       <div><dt>税额</dt><dd><b id="emgInqTax">—</b></dd></div>
       <div><dt>报价有效期</dt><dd><input class="fc" type="date" id="emgInqValid" value="${esc(r.inq_valid_until||'')}"></dd></div>
       <div><dt>交货周期(天)</dt><dd><input class="fc" id="emgInqDays" value="${esc(r.inq_delivery_days||'')}" placeholder="如 2"></dd></div>
       <div><dt>付款方式</dt><dd><select class="fc" id="emgInqPaySel" onchange="emgPaySel()">${emgPayOpts(r.inq_pay_method||'')}</select><input class="fc" id="emgInqPay" value="${esc(r.inq_pay_method||'')}" placeholder="自定义付款方式（如 承兑汇票/月结90天）" style="margin-top:3px;display:none"><div style="font-size:8px;color:#999;margin-top:2px">选「月结/月结30天/月结60天」→ 该应急订单月底自动进【合同管理 → 月结汇总】按厂家汇总生成月度结算合同</div></dd></div>
       <div><dt>报价单附件</dt><dd><input type="file" id="emgInqFile" onchange="emgInqUp()"><span id="emgInqAtts" style="font-size:9px;color:#666">未上传</span></dd></div>
     </div>`,
    `<button class="btn btn-p" onclick="emgInquirySave(${eid})">💾 保存报价</button> <button class="btn btn-o" onclick="closeMod()">取消</button>`);
  emgInqCalc();
  emgPaySel(true);   // V11.336 付款方式下拉: 回显(预设选中/自定义回填输入框)
}
// ============ V11.336 付款方式结构化(与采购订单"交易模式"同口径) ============
// 口径: 下拉预设 + 自定义; 含"月结"→结算方式=月结(月底进月结汇总), 其余→现结
const EMG_PAY_PRESET=['货到付款','月结','月结30天','月结60天','预付定金'];
function emgPayOpts(cur){
  const c=String(cur||''), custom=c&&!EMG_PAY_PRESET.includes(c);
  const rows=[['货到付款','货到付款（现结）'],['月结','月结'],['月结30天','月结30天'],['月结60天','月结60天'],['预付定金','预付定金'],['__custom__','自定义…']];
  return rows.map(([v,l])=>{
    const sel=custom?(v==='__custom__'):(v===(c||'货到付款'));
    return `<option value="${esc(v)}" ${sel?'selected':''}>${esc(l)}</option>`;
  }).join('');
}
function emgPaySel(init){
  const sel=id('emgInqPaySel'), inp=id('emgInqPay'); if(!sel||!inp)return;
  const custom=(sel.value==='__custom__');
  inp.style.display=custom?'':'none';
  if(!custom)inp.value=sel.value;
  else if(!init&&!inp.value)inp.value='';
}
function emgPayVal(){
  const sel=id('emgInqPaySel'), inp=id('emgInqPay'); if(!sel)return '';
  return (sel.value==='__custom__')?((inp&&inp.value||'').trim()):sel.value;
}
async function emgInquirySave(eid){
  const _sup=((id('emgInqSup')||{}).value||'').trim();
  if(!_sup){alert('请先在上方下拉选择系统供应商，或手工填写供应商名称');return}
  const _pay=emgPayVal();
  if(!_pay){alert('请选择付款方式，或在自定义里填写付款方式');return}
  const b={supplier:_sup, amount:(id('emgInqAmt')||{}).value||0,
           tax_rate:(id('emgInqRate')||{}).value||13, valid_until:(id('emgInqValid')||{}).value||'',
           delivery_days:(id('emgInqDays')||{}).value||'', pay_method:_pay,
           settle_type:(_pay.includes('月结')?'月结':'现结'),
           files:window.__emgInqAtts||[]};
  const r=await api('/emergency/'+eid+'/inquiry',{method:'POST',body:JSON.stringify(b)});
  if(r.success){toast('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'保存失败'));
}
async function emgAward(eid){
  if(!confirm('确认提交定标？\n应急单家询价确认后无需比价开标，系统将自动生成应急采购订单并流转入库验收。'))return;
  const r=await api('/emergency/'+eid+'/award',{method:'POST',body:JSON.stringify({})});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'定标失败'));
}
async function emgShipForm(eid){
  const r=(window._emgRows||[]).find(x=>x.id==eid)||{};
  const left=Math.max(0,(parseFloat(r.quantity||0)||0)-(parseFloat(r.recv_done_qty||0)||0));
  showDetail('🚚 标记发货 · '+esc(r.emg_no||''),
    `<div style="font-size:10px;color:#666;margin-bottom:6px">标记发货后自动生成<b>待验收入库单</b>（目标库：临时待分配库），并推送库管到「入库验收 → 应急入库验收」；支持分批发货/分批验收。</div>
     <div class="c2">
       <div><dt>应急订单</dt><dd>${esc(r.order_no||'—')}</dd></div>
       <div><dt>供应商</dt><dd>${esc(r.inq_supplier||r.supplier||'—')}</dd></div>
       <div><dt>订单数量</dt><dd>${r.quantity||0}${esc(r.unit||'')}（已验收 ${r.recv_done_qty||0}）</dd></div>
       <div><dt>本批发货数量 *</dt><dd><input class="fc" type="number" step="0.01" id="emgShipQty" value="${left||r.quantity||0}"></dd></div>
     </div>`,
    `<button class="btn btn-p" onclick="emgShipSave(${eid})">🚚 确认发货</button> <button class="btn btn-o" onclick="closeMod()">取消</button>`);
}
async function emgShipSave(eid){
  const q=(id('emgShipQty')||{}).value||0;
  const r=await api('/emergency/'+eid+'/ship',{method:'POST',body:JSON.stringify({qty:q})});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmergency();}else alert('⛔ '+(r.error||'发货失败'));
}

// ---- 入库验收页: 应急入库验收 子Tab(与常规入库分区展示) ----
function emgRcvTabGo(z){
  ['norm','emg'].forEach(k=>{const p=id('rcvPanel'+k),b=id('rcvTab'+k); if(p)p.style.display=(k===z?'':'none'); if(b)b.className=(k===z?'act':'');});
  if(z==='emg')loadEmgRcv();
}
async function loadEmgRcv(){
  const box=id('emgRcvBox'); if(!box)return;
  box.innerHTML='<div class="loading">加载中...</div>';
  let d=null; try{ d=await api('/emergency/receivings',{noCache:true}); }catch(e){}
  if(!d){ box.innerHTML='<div style="padding:10px;color:#c0392b;font-size:11px">加载失败，请重试</div>'; return; }
  const c=d.counts||{}, rows=d.rows||[];
  window._emgRcvRows=rows;
  const ck=(lbl,v,fg,bg)=>`<div style="min-width:110px;background:${bg};border:1px solid ${fg}22;border-radius:8px;padding:6px 10px"><div style="font-size:9px;color:#666">${lbl}</div><div style="font-size:16px;font-weight:800;color:${fg};line-height:1.3">${v}</div></div>`;
  const kpi=`<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${ck('待验收',c['待审批']||0,'#e65100','#fff6e9')}${ck('已驳回',c['已驳回']||0,'#c62828','#fee2e2')}${ck('今日已验收',c.today_in||0,'#0f9d58','#eefaf1')}</div>`;
  if(!rows.length){ box.innerHTML=kpi+'<div style="padding:12px;color:#999;font-size:11px">暂无应急采购待验收单据（应急订单标记发货后自动出现在这里）</div>'; return; }
  const canRecv=['库管员','部门负责人','分管领导','总经理','系统管理员'].includes(ME.role);
  let h=kpi+'<table><tr><th>入库单号</th><th>应急单号</th><th>项目/工地</th><th>物资</th><th>数量</th><th>供应商</th><th>到货时间</th><th>状态</th><th>操作</th></tr>';
  rows.forEach(r=>{
    const tag=r.status==='已驳回'?'<span class="tag" style="background:#fee2e2;color:#c62828">已驳回</span>':'<span class="tag" style="background:#fff3e0;color:#e65100">待验收</span>';
    let ops=`<button class="lnk" onclick="showRcvDetail(${r.id})">详情</button>`;
    if(canRecv&&r.status!=='已驳回')ops+=` <button class="lnk" style="color:var(--s);font-weight:600" onclick="emgRcvAcceptForm(${r.id})">✅ 验收</button>`;
    h+=`<tr><td><b>${esc(r.receive_no||'')}</b><div style="font-size:8px;color:#999">⚡应急采购-临时入库</div></td>
      <td>${esc(r.emg_no||'—')}</td><td>${esc(r.project||'—')}</td>
      <td>${esc(r.item_name||'')} <span style="font-size:8px;color:#999">${esc(r.spec||'')}</span></td>
      <td>${r.quantity||0}${esc(r.unit||'')}</td><td>${esc(r.inq_supplier||'—')}</td>
      <td>${esc(String(r.received_at||'').slice(0,16))}</td><td>${tag}</td><td>${ops}</td></tr>`;
  });
  box.innerHTML=h+'</table><div style="font-size:9px;color:#999;margin-top:4px">'+(d.note||'')+'</div>';
}
async function emgRcvUp(which){
  const f=id('emgRcvFile_'+which); if(!f||!f.files||!f.files[0])return;
  const fd=new FormData(); fd.append('file',f.files[0]);
  const r=await fetch('/api/upload',{method:'POST',body:fd,credentials:'include'}).then(x=>x.json()).catch(()=>({}));
  const p=r.file_path||r.path||r.url||r.filename;
  if(p){ window.__emgRcvAtts=(window.__emgRcvAtts||[]).concat(p); const el=id('emgRcvAtts_'+which); if(el)el.textContent='📎 已上传'; }
  else alert('附件上传失败：'+(r.error||'请重试'));
}
function emgRcvAcceptForm(rid){
  const r=(window._emgRcvRows||[]).find(x=>x.id==rid)||{};
  window.__emgRcvAtts=[];
  showDetail('✅ 应急入库验收 · '+esc(r.receive_no||''),
    `<div style="font-size:10px;color:#666;margin-bottom:6px">库管核对品名/规格/数量并上传凭证；验收通过后物资自动进入「临时待分配库」，再由库管自主分配到正式库房。</div>
     <div class="c2">
       <div><dt>应急单号</dt><dd>${esc(r.emg_no||'—')}</dd></div>
       <div><dt>供应商</dt><dd>${esc(r.inq_supplier||'—')}</dd></div>
       <div><dt>物资</dt><dd>${esc(r.item_name||'')} ${esc(r.spec||'')}</dd></div>
       <div><dt>通知到货量</dt><dd>${r.quantity||0}${esc(r.unit||'')}</dd></div>
       <div><dt>实收数量 *</dt><dd><input class="fc" type="number" step="0.01" id="emgRcvQty" value="${r.quantity||0}"></dd></div>
       <div><dt>验收结论 *</dt><dd><select class="fc" id="emgRcvQual"><option>合格</option><option>不合格</option></select></dd></div>
       <div><dt>拟放库位</dt><dd><input class="fc" id="emgRcvLoc" value="${esc(r.location||'')}" placeholder="如 A-01（临时库库位）"></dd></div>
       <div><dt>送货单 *</dt><dd><input type="file" id="emgRcvFile_send" onchange="emgRcvUp('send')"><span id="emgRcvAtts_send" style="font-size:9px;color:#666">未上传</span></dd></div>
       <div><dt>验收照片 *</dt><dd><input type="file" id="emgRcvFile_photo" onchange="emgRcvUp('photo')"><span id="emgRcvAtts_photo" style="font-size:9px;color:#666">未上传</span></dd></div>
       <div><dt>备注/差异说明</dt><dd><input class="fc" id="emgRcvRemark" placeholder="如 数量短少/外观破损"></dd></div>
     </div>`,
    `<button class="btn btn-p" onclick="emgRcvAcceptSave(${rid})">✅ 提交验收</button> <button class="btn btn-o" onclick="closeMod()">取消</button>`);
}
async function emgRcvAcceptSave(rid){
  const b={qty:(id('emgRcvQty')||{}).value||0, qualified:(id('emgRcvQual')||{}).value||'合格',
           location:(id('emgRcvLoc')||{}).value||'', remark:(id('emgRcvRemark')||{}).value||'',
           attachments:window.__emgRcvAtts||[]};
  const r=await api('/emergency/receivings/'+rid+'/accept',{method:'POST',body:JSON.stringify(b)});
  if(r.success){alert('✅ '+r.message);closeMod();loadEmgRcv();loadReceivings();}else alert('⛔ '+(r.error||'验收失败'));
}

// ---- 临时库存分配页(库存管理) ----
async function loadEmgAlloc(){
  const box=id('emgAllocBox'); if(!box)return;
  box.innerHTML='<div class="loading">加载中...</div>';
  let d=null; try{ d=await api('/emergency/temp-stock',{noCache:true}); }catch(e){}
  if(!d){ box.innerHTML='<div style="padding:10px;color:#c0392b;font-size:11px">加载失败，请点【🔄 刷新】重试</div>'; return; }
  const s=d.summary||{}, rows=d.rows||[];
  window._emgTempRows=rows;
  const whs=(d.warehouses||[]).map(w=>typeof w==='string'?w:(w.name||''));
  const ck=(lbl,v,fg,bg)=>`<div style="min-width:110px;background:${bg};border:1px solid ${fg}22;border-radius:8px;padding:6px 10px"><div style="font-size:9px;color:#666">${lbl}</div><div style="font-size:16px;font-weight:800;color:${fg};line-height:1.3">${v}</div></div>`;
  const kpi=`<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${ck('待分配品类',s.kinds||0,'#e65100','#fff6e9')}${ck('待分配数量',s.qty||0,'#1a6bff','#eef4ff')}${ck('暂估金额 ¥',s.amount||0,'#0891b2','#ecfeff')}${ck('超期预警(天)',s.overdue_days||3,'#7c3aed','#f5f0ff')}</div>`;
  const canOp=['库管员','系统管理员','分管领导','总经理'].includes(ME.role);
  const ops=canOp?`<div style="background:#f7f8fa;border:1px solid var(--b);border-radius:6px;padding:6px 8px;margin-bottom:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:10px">
      <b>批量分配：</b>已选 <span id="emgAllocSel">0</span> 项
      <select class="fc" id="emgAllocWh" style="max-width:170px"><option value="">选择目标库房 *</option>${whs.map(w=>`<option>${esc(w)}</option>`).join('')}</select>
      <input class="fc" id="emgAllocLoc" placeholder="目标货位(可选)" style="max-width:150px">
      <input class="fc" id="emgAllocRmk" placeholder="备注(可选)" style="max-width:170px">
      <button class="btn btn-p btn-sm" onclick="emgAllocSave()">📦 确认分配</button>
      <span style="color:#999">废旧/损坏物资可直接选「废旧物资库」，自动按0价核算</span></div>`:'';
  if(!rows.length){ box.innerHTML=kpi+ops+'<div style="padding:12px;color:#999;font-size:11px">临时待分配库暂无库存（应急采购验收通过后自动进入此库，再由库管分配）</div>'; }
  else{
    let h=ops+'<table><tr><th style="width:26px"><input type="checkbox" onchange="emgAllocTglAll(this)"></th><th>物资</th><th>规格</th><th>数量</th><th>库位</th><th>应急单</th><th>入库单</th><th>在库天数</th><th>操作</th></tr>';
    rows.forEach(r=>{
      const od=Number(r.days_in_temp||0)>(s.overdue_days||3);
      h+=`<tr><td><input type="checkbox" class="emgAllocCk" data-id="${r.id}" onchange="emgAllocCnt()"></td>
        <td>${esc(r.item_name||'')}<div style="font-size:8px;color:#999">${esc(r.warehouse||'')}</div></td>
        <td>${esc(r.spec||'')}</td><td>${r.quantity||0}${esc(r.unit||'')}</td><td>${esc(r.location||'—')}</td>
        <td>${esc(r.src_emg_no||'—')}</td><td>${esc(r.recv_no||'—')}</td>
        <td${od?' style="color:#c62828;font-weight:700"':''}>${r.days_in_temp||0} 天${od?' ⏰':''}</td>
        <td><button class="lnk" style="color:var(--p);font-weight:600" onclick="emgAllocOne(${r.id})">📦 分配</button></td></tr>`;
    });
    box.innerHTML=kpi+h+'</table><div style="font-size:9px;color:#999;margin-top:4px">'+(d.note||'')+'</div>';
  }
  // 分配记录(留痕)
  const lgBox=id('emgAllocLogBox');
  if(lgBox){
    let l=null; try{ l=await api('/emergency/alloc-logs',{noCache:true}); }catch(e){}
    const lr=(l&&l.rows)||[];
    if(!lr.length){ lgBox.innerHTML='<div style="padding:8px;color:#999;font-size:11px">暂无分配记录</div>'; }
    else{
      let t='<table><tr><th>流水号</th><th>物资</th><th>数量</th><th>调入库房</th><th>货位</th><th>应急单</th><th>操作人</th><th>时间</th><th>状态</th><th>操作</th></tr>';
      lr.forEach(g=>{
        const rev=Number(g.revoked||0)===1;
        t+=`<tr><td>${esc(g.alloc_no||'')}</td><td>${esc(g.item_name||'')} <span style="font-size:8px;color:#999">${esc(g.spec||'')}</span></td>
          <td>${g.quantity||0}${esc(g.unit||'')}</td><td>${esc(g.to_wh||'')}</td><td>${esc(g.to_location||'—')}</td>
          <td>${esc(g.emg_no||'—')}</td><td>${esc(g.operator||'')}</td><td>${esc(String(g.created_at||'').slice(0,16))}</td>
          <td>${rev?'<span class="tag" style="background:#fee2e2;color:#c62828">已撤回</span>':'<span class="tag" style="background:#e8f5e9;color:#2e7d32">已分配</span>'}</td>
          <td>${(!rev&&canOp)?`<button class="lnk" style="color:#c62828" onclick="emgAllocRevoke(${g.id})">↩️ 撤回重分</button>`:'—'}</td></tr>`;
      });
      lgBox.innerHTML=t+'</table>';
    }
  }
}
function emgAllocTglAll(cb){document.querySelectorAll('.emgAllocCk').forEach(c=>c.checked=cb.checked);emgAllocCnt();}
function emgAllocCnt(){
  const n=document.querySelectorAll('.emgAllocCk:checked').length;
  const el=id('emgAllocSel'); if(el)el.textContent=n;
  return n;
}
async function emgAllocOne(id1){
  const r=(window._emgTempRows||[]).find(x=>x.id==id1); if(!r)return;
  const d=await api('/warehouse/options',{noCache:true}).catch(()=>null);
  const whs=((d&&d.warehouses)||[]).map(w=>typeof w==='string'?w:(w.name||''));
  showDetail('📦 临时库存分配 · '+esc(r.item_name||''),
    `<div style="font-size:10px;color:#666;margin-bottom:6px">从「${esc(r.warehouse||'临时待分配库')}」分配到正式库房；确认后自动扣减临时库、增加目标库库存并生成标准调拨流水（可撤回重分）。</div>
     <div class="c2">
       <div><dt>物资</dt><dd>${esc(r.item_name||'')} ${esc(r.spec||'')}</dd></div>
       <div><dt>临时库结存</dt><dd>${r.quantity||0}${esc(r.unit||'')}</dd></div>
       <div><dt>来源应急单</dt><dd>${esc(r.src_emg_no||'—')}</dd></div>
       <div><dt>本次分配数量 *</dt><dd><input class="fc" type="number" step="0.01" id="emgAllocQty1" value="${r.quantity||0}"></dd></div>
       <div><dt>目标库房 *</dt><dd><select class="fc" id="emgAllocWh1"><option value="">请选择</option>${whs.map(w=>`<option${w==='废旧物资库'?'':' flat'}>${esc(w)}</option>`).join('')}</select></dd></div>
       <div><dt>目标货位</dt><dd><input class="fc" id="emgAllocLoc1" placeholder="如 B-09"></dd></div>
       <div><dt>备注</dt><dd><input class="fc" id="emgAllocRmk1" placeholder="如 生产领用/损坏入废旧"></dd></div>
     </div>
     <div style="font-size:9px;color:#999">提示：选「废旧物资库」时按 <b>0 价</b> 核算入库。</div>`,
    `<button class="btn btn-p" onclick="emgAllocOneSave(${id1})">📦 确认分配</button> <button class="btn btn-o" onclick="closeMod()">取消</button>`);
  window.__emgAllocRow=r;
}
async function emgAllocOneSave(id1){
  const r=window.__emgAllocRow||{};
  const b={items:[{item_name:r.item_name, spec:r.spec||'', unit:r.unit||'个', qty:(id('emgAllocQty1')||{}).value||0,
                   to_wh:(id('emgAllocWh1')||{}).value||'', to_location:(id('emgAllocLoc1')||{}).value||'',
                   remark:(id('emgAllocRmk1')||{}).value||'', emg_no:r.src_emg_no||'', recv_no:r.recv_no||'', recv_id:r.recv_id||0}]};
  const x=await api('/emergency/alloc',{method:'POST',body:JSON.stringify(b)});
  if(x.success){alert('✅ '+x.message);closeMod();loadEmgAlloc();}else alert('⛔ '+(x.error||'分配失败'));
}
async function emgAllocSave(){
  const n=emgAllocCnt();
  if(!n){alert('请先勾选要分配的物资');return}
  const tw=(id('emgAllocWh')||{}).value||'';
  if(!tw){alert('请选择目标库房');return}
  const loc=(id('emgAllocLoc')||{}).value||'', rmk=(id('emgAllocRmk')||{}).value||'';
  const items=[];
  document.querySelectorAll('.emgAllocCk:checked').forEach(c=>{
    const r=(window._emgTempRows||[]).find(x=>String(x.id)===String(c.dataset.id)); if(!r)return;
    items.push({item_name:r.item_name, spec:r.spec||'', unit:r.unit||'个', qty:r.quantity||0, to_wh:tw,
                to_location:loc, remark:rmk, emg_no:r.src_emg_no||'', recv_no:r.recv_no||'', recv_id:r.recv_id||0});
  });
  if(!confirm('确认将已选 '+items.length+' 项物资分配到「'+tw+'」？\n将自动生成调拨流水，可在下方分配记录中撤回。'))return;
  const x=await api('/emergency/alloc',{method:'POST',body:JSON.stringify({items})});
  if(x.success){alert('✅ '+x.message);loadEmgAlloc();}else alert('⛔ '+(x.error||'分配失败'));
}
async function emgAllocRevoke(lid){
  const rsn=prompt('撤回原因（分配错误/重分，会写入留痕）：','分配错误，重新分配');
  if(rsn===null)return;
  const x=await api('/emergency/alloc/'+lid+'/revoke',{method:'POST',body:JSON.stringify({reason:rsn})});
  if(x.success){alert('✅ '+x.message);loadEmgAlloc();}else alert('⛔ '+(x.error||'撤回失败'));
}

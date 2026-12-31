;(function(){try{
if(window.__ohsidianTouchPatch==="22")return;window.__ohsidianTouchPatch="22";
/* Console -> main bridge (round 96b; error-level default since NF-016, 2026-11-22).
   The renderer console never reaches hilog natively. Mode is persisted in
   localStorage and takes effect on the next app start:
     absent/unset = ERRORS ONLY (default), "1" = all levels, "0" = off.
   The error-only default is the T2-9 fix: a plugin that dies silently in the
   renderer (BRAT 2.2.0's swallowed secretStorage failure, a truncated
   main.js) used to leave ZERO trace anywhere - not in hilog, not on disk -
   so the failure had to be reconstructed by code archaeology. The console
   methods + global error traps are wrapped and each line is forwarded to the
   main process (ipc 'ohs-console'), which re-prints it with the
   [OHSidian:web] prefix (shows up in hilog IF the engine routes
   main-process stderr there) and appends it to
   <Documents|userData>/OHSidian/console.log (512KB single rotation,
   pullable via 文件管理 or hdc file recv). Rate-limited to 40 lines/s. */
var consoleCaptureMode=(function(){
  try{
    var v=localStorage.getItem("ohsidianConsoleCapture");
    return v==="1"?"all":(v==="0"?"off":"error");
  }catch(e){return "error"}
})();
window.__ohsidianConsoleCaptureMode=consoleCaptureMode;
/* rev204: every log line is timestamped; keeping the boot instant lets the
   diagnostics show THIS session only instead of replaying older boots. */
window.__ohsidianBootAt=Date.now();
/* Renderer-side IPC handle. `@electron/remote` exports module getters only
   (app / BrowserWindow / dialog / ...) - it does NOT re-export ipcRenderer, so
   `require("@electron/remote").ipcRenderer` is undefined. The round-96b
   console bridge was built on exactly that expression, i.e. it never sent a
   single line: console.log was never created and the "opt-in logging" claim
   was never true (audit 2026-11-22, P1). The kernel itself uses
   `electron.ipcRenderer.sendSync(...)`, and this file already does the same
   for the frame probe - reuse that channel, with require("electron") as the
   fallback in case window.electron is not populated yet. */
function ohsidianIpcRenderer(){
  try{
    var el=window.electron;
    if(el&&el.ipcRenderer&&typeof el.ipcRenderer.send==="function")return el.ipcRenderer;
  }catch(e0){}
  try{
    var reqEl=require("electron");
    if(reqEl&&reqEl.ipcRenderer)return reqEl.ipcRenderer;
  }catch(e1){}
  return null;
}
var consoleForward=null;
if(consoleCaptureMode!=="off"){
  try{
    var __ohIpc=ohsidianIpcRenderer();
    if(__ohIpc&&typeof __ohIpc.send==="function"){
      var __cfSent=0,__cfSec=0;
      consoleForward=function(level,args){
        try{
          var now=Date.now();
          if(now-__cfSec>=1000){__cfSec=now;__cfSent=0}
          if(__cfSent++>=40)return;
          var parts=[];
          for(var i=0;i<args.length&&i<8;i++){
            var a=args[i],s;
            /* Error-like objects must keep their stack: JSON.stringify(Error)
               is "{}", which is exactly how a thrown plugin onLayoutReady
               callback (BRAT settings tab) used to vanish from console.log. */
            try{
              if(typeof a==="string")s=a;
              else if(a&&typeof a.stack==="string"&&a.stack)s=a.stack;
              else if(a&&typeof a.message==="string"&&!a.name)s=String(a.message);
              else s=JSON.stringify(a);
            }catch(e1){s=String(a)}
            if(typeof s!=="string")s=String(s);
            parts.push(s.length>2000?s.substring(0,2000)+"…":s);
          }
          __ohIpc.send("ohs-console",{level:level,text:parts.join(" ")});
        }catch(e2){}
      };
    }
  }catch(e){}
}
["log","info","warn","error","debug"].forEach(function(m){
  try{
    var orig=console[m];
    console[m]=function(){
      try{if(consoleForward&&(consoleCaptureMode==="all"||m==="error"))consoleForward(m,Array.prototype.slice.call(arguments))}catch(eF){}
      if(m==="error"){try{ohsidianRecordConsoleError(Array.prototype.slice.call(arguments))}catch(eR){}}
      return orig.apply(console,arguments);
    };
  }catch(e){}
});
try{
  window.addEventListener("error",function(ev){
    try{if(consoleForward)consoleForward("error",["window.onerror: "+(ev.message||"")+" @"+(ev.filename||"")+":"+(ev.lineno||0)])}catch(e){}
    try{ohsidianRecordConsoleError([ev&&ev.error?ev.error:((ev&&ev.message)||"window.onerror")])}catch(eR){}
  },true);
  window.addEventListener("unhandledrejection",function(ev){
    try{
      var r=ev&&ev.reason;
      if(consoleForward)consoleForward("error",["unhandledrejection: "+((r&&(r.stack||r.message))||String(r))]);
    }catch(e){}
    try{ohsidianRecordConsoleError([r||"unhandledrejection"])}catch(eR2){}
  },true);
}catch(e){}
/* Keep the renderer's view of the Electron major consistent with the main
   process shim: app.js requires >= 28.2.3 (Iie) before it stops showing the
   "manual update" notice. Replace the whole versions object - mutating the
   existing one can be silently ignored if it is read-only. */
try{
  var __ohEvVer=String(process.versions&&process.versions.electron||"");
  var __ohEvMajor=parseInt(__ohEvVer.split(".")[0]);
  if(!__ohEvMajor||__ohEvMajor<28){
    process.versions=Object.assign({},process.versions,{electron:"28.2.3"});
  }
}catch(e){}
/* ---------------------------------------------------------------------------
   NF-018 (report 2026-11-22): the kernel's DESKTOP secretStorage adapter (k6)
   constructor starts with `this.safeStorage = window.electron.remote.safeStorage`.
   This engine has no safeStorage at all (0 hits in the wrapper main.js and in
   the ArkTS tree), so the adapter object exists but its first call
   (isEncryptionAvailable) throws TypeError, the kernel's own load catch
   swallows it, `adapter` stays null, and every plugin that uses the Obsidian
   1.11.4+ app.secretStorage API dies silently. BRAT 2.2.0 is the reported
   case: its token migration runs BEFORE addSettingTab and its
   `.catch(console.error)` hides the failure (no notice, no settings tab,
   every boot - the migration marker is only written on success).
   Mirror the kernel's own MOBILE adapter semantics instead of failing: no OS
   keychain, values kept as plaintext, isEncryptionAvailable() = false so the
   kernel shows its stock "secrets are not encrypted" warning. The k6
   constructor itself is patched in update-obsidian.mjs and falls back to this
   object; the assignment below is a best effort for plugins that read
   window.electron.remote.safeStorage directly (remote.safeStorage may be a
   getter-only property - then the assignment is a silent no-op).
   SECURITY: secrets (e.g. BRAT tokens) are NOT encrypted at rest. That is
   already what the kernel does on mobile (adapter C6) and its keychain UI
   warns about it; this does not introduce a new exposure class, it makes the
   desktop adapter match the mobile one. */
var __ohPlainSafeStorage={
  isEncryptionAvailable:function(){return false},
  getSelectedStorageBackend:function(){return "basic_text"},
  encryptString:function(s){return String(s)},
  decryptString:function(v){return (v===null||v===undefined)?"":String(v)}
};
window.__ohsidianSafeStorageFallback=__ohPlainSafeStorage;
try{
  var __ohEl=window.electron;
  if(__ohEl&&__ohEl.remote&&!__ohEl.remote.safeStorage){
    __ohEl.remote.safeStorage=__ohPlainSafeStorage;
  }
}catch(eSS){}
var KEY="EmulateMobile";
/* OH-MODE-READ-BEGIN: renderer state split helpers. Slice-tested by
   scripts/verify-mode-file.cjs against a real temporary userData directory. */
var MODE_FILE="/ohsidian-mode.json";
/* Audit 2026-12-19 (WIN-02): fields written by the renderer live in their own
   file. The renderer never read-modify-writes the ArkTS-owned mode file, so an
   ArkTS geometry/inset/keyboard publish cannot be rolled back by a stale
   renderer snapshot (and vice versa). */
var RENDERER_FILE="/ohsidian-renderer.json";
var RENDERER_KEYS=["override","fontScaleOverride","systemFontOverride","backAck"];
/* Font payload lives in its own file: the mode file is rewritten by ArkTS on
   every geometry change, and parsing ~30KB of fonts on every poll tick was the
   dominant cost while a window is dragged. */
var FONTS_FILE="/ohsidian-fonts.json";
var modeTextCache=null,modeCfgCache=null,modeCacheValid=false;
var fontsTextCache=null,fontsCfgCache=null;
var fontsStatMtimeMs=-1,fontsStatSize=-1;
/* rev233: userData never changes within a session, but dataDir() was a
   cross-process synchronous IPC (@electron/remote) on EVERY call - pollTick
   alone burned 5 remote round-trips per second per window. Cache once. */
var __userDataDir=null;
function dataDir(){
  if(__userDataDir)return __userDataDir;
  try{__userDataDir=require("@electron/remote").app.getPath("userData")||null}catch(e){}
  if(!__userDataDir){
    try{__userDataDir=require("electron").remote.app.getPath("userData")||null}catch(e){}
  }
  return __userDataDir;
}
function readRendererRaw(){
  try{
    var dir=dataDir();if(!dir)return null;
    return require("fs").readFileSync(dir+RENDERER_FILE,"utf8");
  }catch(e){return null}
}
/* Distinguish a missing sidecar (safe to seed/migrate) from one that exists
   but is unreadable or not a plain object. The corrupt file must be preserved
   before the next write, not silently replaced. */
function readRendererStateInfo(){
  var dir=dataDir();
  if(!dir)return {missing:true,state:null,corrupt:false};
  var fsMod=require("fs");
  var p=dir+RENDERER_FILE;
  try{
    if(!fsMod.existsSync(p))return {missing:true,state:null,corrupt:false};
    var st=JSON.parse(fsMod.readFileSync(p,"utf8").replace(/^\uFEFF/,""));
    if(!st||typeof st!=="object"||Array.isArray(st)){
      return {missing:false,state:null,corrupt:true};
    }
    return {missing:false,state:st,corrupt:false};
  }catch(e){return {missing:false,state:null,corrupt:true}}
}
function readRendererState(){
  return readRendererStateInfo().state;
}
function parseModeAndRenderer(modeText,rendererText){
  var cfg=null;
  try{cfg=JSON.parse(modeText.replace(/^\uFEFF/,""))}catch(eM){cfg=null}
  if(!cfg||typeof cfg!=="object"||Array.isArray(cfg))return null;
  var st=null;
  if(rendererText){
    try{st=JSON.parse(rendererText.replace(/^\uFEFF/,""))}catch(eS){st=null}
  }
  if(st&&typeof st==="object"&&!Array.isArray(st)){
    for(var i=0;i<RENDERER_KEYS.length;i++){
      if(st[RENDERER_KEYS[i]]===undefined)delete cfg[RENDERER_KEYS[i]];
    }
    for(var k in st){
      if(RENDERER_KEYS.indexOf(k)>=0)cfg[k]=st[k];
    }
  }
  return cfg;
}
function readModeRawFiles(){
  var dir=dataDir();if(!dir)return null;
  var fsMod=require("fs");
  var modeText=fsMod.readFileSync(dir+MODE_FILE,"utf8");
  var rendererText=readRendererRaw()||"";
  return {modeText:modeText,rendererText:rendererText,
    key:modeText+"\n\u0000"+rendererText};
}
function readMode(){
  /* Cached: pollTick seeds the combined mode+renderer view from the texts it
     already read, so a tick that runs nine consumers performs ONE parse. */
  if(modeCacheValid)return modeCfgCache;
  try{
    var raw=readModeRawFiles();
    if(!raw)return null;
    modeTextCache=raw.modeText;
    modeCfgCache=parseModeAndRenderer(raw.modeText,raw.rendererText);
    modeCacheValid=true;
    return modeCfgCache;
  }catch(e){return null}
}
function invalidateModeCache(){modeCacheValid=false;modeTextCache=null;modeCfgCache=null}
/* OH-MODE-READ-END */
function readFonts(){
  try{
    var dir=dataDir();if(!dir)return null;
    /* rev233: the file only changes when ArkTS republishes fonts; a stat
       gate avoids the full re-read on every mode-file change ladder. */
    var st=require("fs").statSync(dir+FONTS_FILE);
    if(fontsStatMtimeMs===st.mtimeMs&&fontsStatSize===st.size&&fontsTextCache!==null){
      return fontsCfgCache;
    }
    fontsStatMtimeMs=st.mtimeMs;fontsStatSize=st.size;
    var txt=require("fs").readFileSync(dir+FONTS_FILE,"utf8");
    if(txt===fontsTextCache)return fontsCfgCache;
    fontsTextCache=txt;
    try{fontsCfgCache=JSON.parse(txt.replace(/^\uFEFF/,""))}catch(eF){fontsCfgCache=null}
    return fontsCfgCache;
  }catch(e){fontsStatMtimeMs=-1;fontsStatSize=-1;return null}
}
/* Handover WS-1/WS-5 (weak-sandbox decision): ArkTS publishes the sandbox type
   into the same mode file at boot ("sandbox": "weak"|"strong"), because the
   sandbox strength is a property of the INSTALLED package (the signing profile's
   ACL list), not of the JS bundle. 'weak' = ohos.permission.CUSTOM_SANDBOX is
   granted = the app MAY execve adhoc binaries; '' = unknown (older build, or the
   renderer booted before ArkTS wrote the field). */
function ohsidianSandboxMode(){
  try{
    var cfg=readMode();
    var s=cfg&&cfg.sandbox;
    return (s==="weak"||s==="strong")?s:"";
  }catch(e){return ""}
}
/* rev203: the ArkTS side now also publishes sandboxDeclared / sandboxApi, so a
   strong sandbox can be explained instead of just reported: is the permission
   missing from the PACKAGE (default build) or present in the package but not
   granted by the SIGNING PROFILE ACL, or is the device API too old? */
function ohsidianSandboxMeta(){
  try{
    var cfg=readMode()||{};
    return {
      mode:(cfg.sandbox==="weak"||cfg.sandbox==="strong")?cfg.sandbox:"",
      declared:cfg.sandboxDeclared==="true",
      declaredKnown:(cfg.sandboxDeclared==="true"||cfg.sandboxDeclared==="false"),
      api:(parseInt(cfg.sandboxApi,10)||0)
    };
  }catch(e){return {mode:"",declared:false,declaredKnown:false,api:0}}
}
function ohsidianSandboxLabel(v){
  if(v==="weak")return "弱沙箱（CUSTOM_SANDBOX 已授予，可执行外部二进制）";
  if(v==="strong"){
    var m=ohsidianSandboxMeta();
    var why="";
    if(m.declaredKnown&&!m.declared){
      why="本包未声明 CUSTOM_SANDBOX（默认构建不带该权限）：先 node scripts/weak-sandbox.mjs apply，再重新构建并用带 ACL 的 profile 重签";
    }else if(m.declaredKnown&&m.declared&&m.api>0&&m.api<18){
      why="权限已声明，但设备 API "+m.api+" < 18，弱沙箱不受支持";
    }else if(m.declaredKnown&&m.declared){
      why="权限已在包内声明但未被授予：签名 profile 缺 CUSTOM_SANDBOX ACL，需用带 ACL 的 profile 重签（诊断见 weak-sandbox.mjs status）";
    }else{
      why="模式文件没有声明状态字段（旧版本）：无法区分「未声明」与「profile 缺 ACL」";
    }
    return "强沙箱（外部二进制必然 EPERM）· "+why;
  }
  return "未知（旧版本，或模式文件里没有 sandbox 字段）";
}
/* rev205: built-in pandoc (WebAssembly). The renderer patch scripts/patches/
   pandoc-wasm.js loads the bundled Pandoc 3.10 WASM engine and routes plugin
   child_process calls to it, so no native binary / weak sandbox is needed.
   This label is shared by the status report and the settings diagnostics row. */
function ohsidianBuiltinPandocLabel(){
  try{
    var p=window.__ohsidianPandoc;
    if(!p)return "未接入（补丁未加载）";
    var s=p.status();
    if(!s)return "未初始化";
    if(s.ready)return "pandoc "+s.version+" (wasm) · 已就绪";
    if(s.error)return "pandoc "+s.version+" (wasm) · 不可用: "+s.error;
    return "pandoc "+s.version+" (wasm) · 未使用（懒加载）";
  }catch(e){return "未知: "+String((e&&e.message)||e)}
}
/* rev206: shared failure report. The self-test click used to die silently when
   the assets were missing (getService threw synchronously); the failure modal
   now always opens and carries the renderer path probe (mode fields, engine
   paths, every candidate dir and whether it exists). */
function ohsidianPandocProbeLines(){
  var L=[];
  try{
    var p=window.__ohsidianPandoc;
    if(!p){L.push("  window.__ohsidianPandoc 不存在（pandoc 补丁未加载）");return L}
    var s=p.status();
    L.push("  状态: "+(s.ready?("已就绪 · pandoc "+s.version):(s.error||"未初始化")));
    var pr0=p.probe?p.probe():null;
    if(pr0){
      L.push("  执行位置: "+(pr0.host==="main"?"主进程 / 工具进程（渲染进程 WebAssembly 不可用）":(pr0.wasmRenderer?"渲染进程":"未初始化/自动")));
      L.push("  WebAssembly(渲染进程): "+(pr0.wasmRenderer?"可用":"不可用"));
    }
    var pr=p.probe?p.probe():null;
    if(pr){
      if(pr.dir)L.push("  资源目录: "+pr.dir);
      L.push("  模式文件字段:");
      L.push("    pandocDir="+(pr.mode.pandocDir||"(空)"));
      L.push("    resourceDir="+(pr.mode.resourceDir||"(空)"));
      L.push("    bundleCodeDir="+(pr.mode.bundleCodeDir||"(空)"));
      L.push("  引擎路径:");
      L.push("    execPath="+(pr.env.execPath||"?"));
      L.push("    resourcesPath="+(pr.env.resourcesPath||"(空)"));
      L.push("    appPath="+(pr.env.appPath||"(空)"));
      if(pr.tried&&pr.tried.length){
        L.push("  尝试过的目录("+pr.tried.length+"):");
        for(var i=0;i<pr.tried.length;i++){
          L.push("    "+(pr.tried[i].exists?"[有] ":"[无] ")+pr.tried[i].dir);
        }
      }
    }
  }catch(eProbe){
    L.push("  探针失败: "+String((eProbe&&eProbe.message)||eProbe));
  }
  return L;
}
/* rev207: self-test failure report. Adds the per-process WebAssembly
   capability: the engine renderer has no WebAssembly, so the service runs in
   the main process; if the main process lacks it too the report says so. */
function ohsidianPandocShowFailure(err){
  var base=["OHSidian 诊断: Pandoc（内置 WASM）自检失败","",
    "  错误: "+String((err&&err.message)||err),""];
  base=base.concat(ohsidianPandocProbeLines());
  var shown=false;
  function show(){
    if(shown)return;shown=true;
    try{ohsidianShowReportModal("OHSidian 诊断: Pandoc（内置 WASM）",base)}catch(e){}
  }
  try{
    var p=window.__ohsidianPandoc;
    if(p&&p.hostInfo){
      p.hostInfo().then(function(hi){
        try{
          var rWasm=((hi&&hi.renderer)||{}).wasm;
          var mWasm=((hi&&hi.main)||{}).wasm;
          var util=((hi&&hi.main)||{}).utility||{};
          base.push("  宿主 WebAssembly: 渲染进程="+(rWasm||"undefined")+", 主进程="+(mWasm||"undefined"));
          base.push("  工具进程: wasm="+(util.wasm||"未启动")+", transport="+(util.transport||"-")+
            ", ready="+(util.ready?"是":"否")+(util.error?(" · "+util.error):""));
          if(hi&&hi.main&&hi.main.jsFlags)base.push("  js-flags: "+hi.main.jsFlags);
        }catch(eA){}
        show();
      }).catch(show);
    }else{show()}
  }catch(eH){show()}
}
/* OH-MODE-WRITE-BEGIN: renderer-owned state writer. */
/* Audit 2026-12-19 (WIN-02): one private temp name per write (pid + time +
   random), verify the written JSON, then rename. Never fall back to a direct
   truncate/write: a partial target is worse than a failed user action. */
function rendererTempSuffix(){
  var pid="0";
  try{pid=(typeof process!=="undefined"&&process&&process.pid)?(""+process.pid):"0"}catch(e){}
  return pid+"-"+Date.now()+"-"+Math.random().toString(36).slice(2);
}
function backupCorruptRendererState(){
  var fsMod=require("fs");
  var dir=dataDir();if(!dir)return false;
  var p=dir+RENDERER_FILE;
  var backup=p+".corrupt-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  try{fsMod.renameSync(p,backup);return true}catch(e){return false}
}
function writeRendererStateSync(state){
  if(!state||typeof state!=="object"||Array.isArray(state))return false;
  var fsMod=require("fs");
  var dir=dataDir();if(!dir)return false;
  var p=dir+RENDERER_FILE,tmp=p+".tmp-"+rendererTempSuffix();
  var json=JSON.stringify(state);
  try{
    fsMod.writeFileSync(tmp,json,"utf8");
    JSON.parse(fsMod.readFileSync(tmp,"utf8"));
    fsMod.renameSync(tmp,p);
    return true;
  }catch(e){
    try{fsMod.unlinkSync(tmp)}catch(eU){}
    return false;
  }
}
/* Field-owned renderer state (audit NF-010 + 2026-12-19 WIN-02). The renderer
   ONLY writes override / fontScaleOverride / systemFontOverride / backAck in
   its own file; the ArkTS mode file is read-only here. Existing mode-file
   renderer fields are migrated into the state file on the first write. */
function patchModeFile(patch,removeKeys){
  try{
    var dir=dataDir();if(!dir)return false;
    var info=readRendererStateInfo();
    var state=info.state;
    if(info.corrupt){
      if(!backupCorruptRendererState())return false;
      invalidateModeCache();
      state=null;
    }
    var k;
    if(!state){
      state={};
      var cur=readMode()||{};
      for(var i=0;i<RENDERER_KEYS.length;i++){
        var rk=RENDERER_KEYS[i];
        if(cur[rk]!==undefined)state[rk]=cur[rk];
      }
    }
    if(patch)for(k in patch)state[k]=patch[k];
    if(removeKeys)for(var j=0;j<removeKeys.length;j++)delete state[removeKeys[j]];
    return writeRendererStateSync(state);
  }catch(e){return false}
}
/* OH-MODE-WRITE-END */
/* Resolve the user-visible Documents root ONLY when the permission is really
   granted. ArkTS publishes documentsDirGranted alongside documentsDir (Sprint
   2, 2026-10-19); older mode files (field absent) keep the previous rule so an
   upgrade does not change behaviour. */
function documentsDirPath(cfg){
  try{
    if(!cfg||typeof cfg.documentsDir!=="string"||!cfg.documentsDir)return "";
    if(cfg.documentsDirGranted===false)return "";
    return cfg.documentsDir;
  }catch(e){return ""}
}
/* Round 87 (B2): window geometry lives per window under cfg.windows[<OHOS
   window id>] - concurrent windows used to clobber each other's top-level
   insets within one 200ms poll. The renderer has no OHOS window id (the
   engine exposes no renderer-visible window identity), so it matches its
   own window by SIZE (outerWidth/outerHeight, +-2px): the geometry payload
   (insets/decor) is a pure function of fullscreen-likeness, which the rect
   size encodes - windows of equal size carry equal geometry, so size
   matching is unambiguous. Same-size windows differ in keyboard (follows
   the focused window). Round 99: within the size-matched candidates the
   order is focused-window id (published by ArkTS as cfg.focusedWindow) ->
   unique non-zero keyboard -> position (screenX/screenY, only when
   non-zero) -> first candidate. In touch mode every window is the same
   fullscreen rect at (0,0), so that last resort used to pick the OLDEST
   window - the vault-switch bug where a new window read the previous
   window's keyboard:0. Fallbacks: the single entry of a one-window
   session, then the main window's legacy top-level fields (pre-B2 shape,
   still mirrored by the main window). Returns null when nothing matches
   (callers fall back to the legacy fields). */
/* OH-WINDOW-ID-BEGIN: identity/geometry/layout resolution. verify-window-machine
   slices this block (plus OH-WINDOW) and runs it with stubbed window/document,
   so the identity rules tested and shipped are one copy. Keep it top-level side
   effect free (only reads window/document/readMode inside functions). */
function resolveGeometry(cfg){
  try{
    var wins=cfg&&cfg.windows;
    if(wins&&typeof wins==="object"){
      var keys=Object.keys(wins);
      var entries=[];
      for(var i=0;i<keys.length;i++){
        var e=wins[keys[i]];
        if(e&&typeof e==="object"&&e.w>0&&e.h>0)entries.push({k:keys[i],e:e});
      }
      if(entries.length===1)return entries[0].e;
      if(entries.length>1){
        var ow=window.outerWidth||0,oh=window.outerHeight||0;
        if(ow>0&&oh>0){
          var bySize=entries.filter(function(q){
            return Math.abs(q.e.w-ow)<=2&&Math.abs(q.e.h-oh)<=2;
          });
          if(bySize.length===1)return bySize[0].e;
          if(bySize.length>1){
            /* Round 99: identity, only among candidates that already matched by
               size (so PC-mode windows of different sizes keep resolving by
               their own rect, exactly as before). The renderer has no OHOS
               window id and in touch mode EVERY window is the same fullscreen
               rect at (0,0), so this branch used to end at bySize[0] = the
               lowest key = the OLDEST window. Device-proven after a vault
               switch: windows 520/522 both 1244x818@0,0 while 522 held
               keyboard:344, so the new window read 520's keyboard:0 and the
               formatting toolbar never rose. The ArkTS side now publishes
               cfg.focusedWindow on WINDOW_ACTIVE/INACTIVE; the keyboard
               tiebreak below still covers a running HAP that predates it. */
            var focused=(cfg.focusedWindow===undefined||cfg.focusedWindow===null)?
              "":(""+cfg.focusedWindow);
            if(focused!==""){
              var byFocus=bySize.filter(function(q){return q.k===focused;});
              if(byFocus.length===1)return byFocus[0].e;
            }
            /* Only one window can own the IME at a time, so a non-zero
               keyboard is strictly better than the oldest entry's 0 while
               several same-size windows are on screen. */
            var withKb=bySize.filter(function(q){return (+q.e.keyboard||0)>0;});
            if(withKb.length===1)return withKb[0].e;
            var sx=window.screenX||0,sy=window.screenY||0;
            if(sx!==0||sy!==0){
              var byPos=bySize.filter(function(q){
                return Math.abs(q.e.l-sx)<=2&&Math.abs(q.e.t-sy)<=2;
              });
              if(byPos.length===1)return byPos[0].e;
            }
            return bySize[0].e;
          }
        }
        /* Round 100: the size gate can miss completely. Device samples of one
           fullscreen touch-mode window: 1140x724 right after boot, 1245x818
           once laid out, 1468x966 in a window whose dpr settled at 2.25 -
           against a published 1244x818 vp rect. With two windows open a miss
           would otherwise fall back to the primary window's mirrored top-level
           fields. Return the focus-published entry as a CANDIDATE only;
           ohsidianOwnGeometry() still rejects it when identity is unproven. */
        var fe=focusedEntry(cfg);
        if(fe)return fe;
        return null;
      }
    }
  }catch(e){}
  return null;
}
/* Return the geometry entry only when it is provably this renderer's own
   entry. Focus (document.hasFocus / cfg.focusedWindow) is not proof: both can
   lag a WMS transition, so every consumer goes through the size/single-entry
   trust rule below instead of adopting a sibling's identity. */
function ohsidianOwnGeometry(cfg){
  try{
    var g=resolveGeometry(cfg);
    if(!g)return null;
    if(!ohsidianOwnEntryTrusted(cfg,g,window.outerWidth||0,window.outerHeight||0))return null;
    return g;
  }catch(e){return null}
}
/* Round 100: focusedEntry is only a CANDIDATE selector for the size-gate-miss
   path, using cfg.focusedWindow (and document.hasFocus in desktop mode). It is
   NOT proof of this renderer's identity: focus and the ArkTS marker can lag
   each other during WMS transitions. Every consumer must pass candidates
   through ohsidianOwnEntryTrusted()/ohsidianOwnGeometry(). The touch hint keeps
   candidate selection independent of geometry to avoid the Round-21 recursion. */
function focusedEntry(cfg){
  try{
    /* Candidate selection only; see the identity gate in
       ohsidianOwnEntryTrusted(). */
    /* Round-21: do NOT call resolveWant here. resolveWant -> resolveSystemMode
       -> resolveGeometry -> focusedEntry recursed ~1.6k-2.9k frames on a size
       miss (RangeError swallowed by the catches below, 10-64ms per call and a
       result that depended on where the stack overflow landed). The touch hint
       needs no geometry. */
    var touch=ohsidianTouchHint(cfg);
    if(!touch&&!(document.hasFocus&&document.hasFocus()))return null;
    var wins=cfg&&cfg.windows;
    if(!wins||typeof wins!=="object")return null;
    var f=(cfg.focusedWindow===undefined||cfg.focusedWindow===null)?"":(""+cfg.focusedWindow);
    if(f==="")return null;
    var e=wins[f];
    if(e&&typeof e==="object"&&e.w>0&&e.h>0)return e;
  }catch(err){}
  return null;
}
function resolveKeyboardEntry(cfg){
  try{
    var own=ohsidianOwnGeometry(cfg);
    if(own)return own;
    /* Keyboard is presentational, not identity. The renderer still has no
       verifiable window id, so a focused window may be the only legitimate IME
       owner while a stale sibling entry keeps the geometry gate ambiguous
       (device Round-99). Only a renderer that reports focus may use this
       fallback; background windows stay at 0. Mode, native identity, insets
       and decor remain strict. */
    if(!(document.hasFocus&&document.hasFocus()))return null;
    var wins=cfg&&cfg.windows;
    if(!wins||typeof wins!=="object")return null;
    var keys=Object.keys(wins),kb=[];
    for(var i=0;i<keys.length;i++){
      var e=wins[keys[i]];
      if(e&&typeof e==="object"&&e.w>0&&e.h>0&&(+e.keyboard||0)>0)kb.push(e);
    }
    if(kb.length===1)return kb[0];
    if(kb.length>1){
      var fe=focusedEntry(cfg);
      if(fe&&typeof fe==="object"&&(+fe.keyboard||0)>0)return fe;
      var best=kb[0];
      for(var j=1;j<kb.length;j++){
        if((+kb[j].keyboard||0)>(+best.keyboard||0))best=kb[j];
      }
      return best;
    }
  }catch(e){}
  return null;
}
function resolveWant(cfg){
  if(!cfg)return null;
  var o=cfg.override||"auto";
  /* Explicit intent must not resolve geometry: before Round-21 this path ran
     resolveSystemMode for every override and inherited the recursion below. */
  if(o==="touch")return true;
  if(o==="desktop")return false;
  if(o==="auto"){
    var m=resolveSystemMode(cfg);
    /* 'ambiguous': a background window whose own entry cannot be told apart
       from a sibling's. Keep the layout it already renders instead of adopting
       the focused window's (or the primary's) mode. */
    if(m==="ambiguous")return null;
    return ohsidianWantFrom("auto",m);
  }
  return null;
}
/* Round-21: the identity source for the D-6 push signal. The old version
   resolved the geometry and echoed whatever entry it got; with a size-gate miss
   (device: outer 1140x724 / 1467x929 vs published 1244x818) that was the
   FOCUSED sibling's entry, so a background renderer echoed another window's
   pushId/seq and its report was learned as that window's. Now the resolved
   entry must pass ohsidianOwnEntryTrusted(); otherwise no identity is echoed
   and ArkTS refuses the anonymous report (safe degradation, no wrong learning). */
function ohsidianOwnWindowId(){
  try{
    var g=ohsidianOwnGeometry(readMode());
    if(!g||typeof g.xcomponentId!=="string"||!g.xcomponentId)return "";
    return g.xcomponentId;
  }catch(e){
  }
  return "";
}
/* Audit A-01 (2026-12-13 new-commit audit): the layout mode is a PER-WINDOW
   fact, but ohsidian-mode.json is one shared file. ArkTS publishes systemMode
   inside each windows[id] entry and only the PRIMARY window writes the shared
   top-level systemMode. Resolve THIS renderer's own entry the same way
   geometry/insets/decor/keyboard already do (resolveGeometry: size match, then
   cfg.focusedWindow), and only fall back to the shared field when it is safe.
   Audit B-02 (Round-20) added the same-size guard; Round-21 extends it to the
   size-gate miss that resolveGeometry answers through focusedEntry, and returns
   'ambiguous' instead of the primary's shared mode so a background popout is
   never flipped into the primary's layout. */
function resolveSystemMode(cfg){
  try{
    var g=ohsidianOwnGeometry(cfg);
    if(g&&(g.systemMode==="touch"||g.systemMode==="desktop")){
      return g.systemMode;
    }
    /* No usable entry: any multi-window session has no trustworthy shared
       source - keep its current layout. A single window keeps the legacy
       shared-field fallback. */
    if(ohsidianWindowCount(cfg)>1)return "ambiguous";
  }catch(eSM){}
  return cfg?cfg.systemMode:undefined;
}
/* Round-21: the "touch regime" hint focusedEntry needs, WITHOUT resolving
   geometry. It mirrors the pre-A-01 auto rule: explicit override first, then
   the shared systemMode (the primary window's mode). */
function ohsidianTouchHint(cfg){
  var o=(cfg&&cfg.override)||"auto";
  if(o==="touch")return true;
  if(o==="desktop")return false;
  return !!(cfg&&cfg.systemMode==="touch");
}
/* The window runs layout fullscreen (official immersive pattern): the app
   background extends under the visible status bar / navigation indicator and
   the WEB CONTENT must avoid them. Obsidian hardcodes a simulated iPhone
   notch for the emulated mobile layout
   (body.emulate-mobile { --safe-area-inset-top: 59px; --safe-area-inset-bottom: 34px })
   and zeroes these vars on desktop (isDesktopApp) - both are wrong here.
   The ArkTS layer publishes the REAL system-bar insets (CSS px) into
   ohsidian-mode.json (cfg.insets); apply them as body inline styles, which
   beat the stylesheet rule, and keep re-asserting them (MutationObserver +
   mode poll) so Obsidian's own desktop zeroing cannot wipe them. */
function readInsets(){
  try{
    var cfg=readMode();
    var g=ohsidianOwnGeometry(cfg);
    if(g){
      return {top:+g.insetsTop||0,bottom:+g.insetsBottom||0};
    }
    /* The top-level fields belong to the primary window; only reuse them
       when there is no multi-window identity ambiguity. */
    if(ohsidianWindowCount(cfg)<=1&&cfg&&cfg.insets){
      return {top:+cfg.insets.top||0,bottom:+cfg.insets.bottom||0};
    }
  }catch(e){}
  return {top:0,bottom:0};
}
/* OH-WINDOW-ID-END */
function ohsidianPinTabletTabFocus(){
  try{
    var b=document.body;
    if(!b||!b.classList||!b.classList.contains("is-tablet")||
      !b.classList.contains("is-mobile"))return;
    var cfg=readMode();
    if(cfg&&cfg.systemMode==="touch"&&!b.classList.contains("is-focused")){
      b.classList.add("is-focused");
    }
  }catch(eFocusPin){}
}
function applySafeArea(){
  try{
    var b=document.body;
    if(!b)return;
    /* OHSIDIAN-TAB-FOCUS-PIN: Obsidian removes is-focused from <body> when
       another split-screen app has input focus. In the tablet/mobile layout
       that dims the tab titles and icons to near-black on our dark theme, so
       only the tab outlines remain visible and the top chrome looks covered.
       The ordinary-tablet touch presentation is still one logical touch UI;
       keep its focused tab styling on while it is in touch layout. Re-assert
       here because Obsidian's own focus/blur listener also toggles the class,
       and watchBodyStyles() observes class mutations and calls us again. */
    ohsidianPinTabletTabFocus();
    var ins=readInsets();
    var want={"--safe-area-inset-top":ins.top+"px","--safe-area-inset-bottom":ins.bottom+"px",
      "--safe-area-inset-left":"0px","--safe-area-inset-right":"0px"};
    for(var k in want){
      if(b.style.getPropertyValue(k)!==want[k]){b.style.setProperty(k,want[k])}
    }
    /* NO padding when a system caption strip is up: the engine's viewport
       already follows drawableRect, which excludes the strip (that is the
       whole point of setWindowDecorVisible(true)). Padding here would
       avoid the strip twice and leave a blank band between it and the
       content.
       Round 89: the PRIMARY avoidance for the desktop layout in a
       fullscreen-like window is the ArkTS layer HIDING the system bars
       (setWindowSystemBarEnable([]) - they kept covering content no matter
       how the CSS avoided; bars hidden -> cfg insets are 0 -> this pad
       un-injects and the content fills the window edge to edge). THIS PAD
       IS THE FALLBACK for the case the WMS rejects the hide call: insets
       stay real, and body padding pushes the whole flow (titlebar +
       app-container) below/above the bars while the fixed full-viewport
       float roots (.modal-container, .suggestion-bg) get their own box
       padding. border-box keeps height:100% elements inside the padded
       box. Only applied when the window is fullscreen-like (insets > 0)
       AND desktop layout is active; mobile layout consumes the vars
       itself, and floating windows get insets 0 so this is inert. */
    var cfg=readMode();
    var desktopLayout=!(function(){
      try{return !!(cfg&&resolveWant(cfg))}catch(e){return false}
    })();
    /* Round 178: the DOM is the authority on which layout is actually running.
       The desktop fallback pad must never land on a mobile-layout page: there
       Obsidian's own CSS already consumes --safe-area-inset-top (e.g.
       --view-header-top-offset), so padding <body> as well avoids the status
       bar twice - the "顶部留白变成两倍" report. Require BOTH signals to say
       desktop; during a mode switch the page reloads anyway. */
    var mobileLayout=false;
    try{
      mobileLayout=!!(document.body&&document.body.classList&&
        document.body.classList.contains("is-mobile"));
    }catch(eMl){}
    if(mobileLayout)desktopLayout=false;
    /* viewportAvoidsBars is retired (round 87, B1): the engine never
       subtracts the bars anymore, so the ArkTS layer writes a constant
       false. The field is still honored so a stale true left by an older
       build converges (the ArkTS writer overwrites it) instead of
       suppressing the pad forever. */
    var alreadyAvoids=!!(cfg&&cfg.viewportAvoidsBars);
    var pad=desktopLayout&&!alreadyAvoids&&(ins.top>0||ins.bottom>0);
    var SID="ohsidian-desktop-safe-pad";
    var el=document.getElementById(SID);
    if(pad&&!el&&document.head){
      el=document.createElement("style");
      el.id=SID;
      el.textContent=".modal-container{padding-top:var(--safe-area-inset-top)!important;"+
        "padding-bottom:var(--safe-area-inset-bottom)!important;box-sizing:border-box}"+
        ".suggestion-bg{padding-top:var(--safe-area-inset-top)!important;"+
        "padding-bottom:var(--safe-area-inset-bottom)!important;box-sizing:border-box}";
      document.head.appendChild(el);
    }else if(!pad&&el&&el.parentNode){
      el.parentNode.removeChild(el);
    }
    /* Only touch the body padding we set ourselves (dataset marker): the
       MutationObserver re-runs this on every body style mutation, and
       removing a padding Obsidian set would corrupt its layout. */
    if(pad){
      if(b.style.getPropertyValue("padding-top")!==ins.top+"px"){
        b.style.setProperty("padding-top",ins.top+"px","important");
      }
      if(b.style.getPropertyValue("padding-bottom")!==ins.bottom+"px"){
        b.style.setProperty("padding-bottom",ins.bottom+"px","important");
      }
      if(b.style.getPropertyValue("box-sizing")!=="border-box"){
        b.style.setProperty("box-sizing","border-box","important");
      }
      b.setAttribute("data-ohsidian-pad","1");
    }else if(b.getAttribute("data-ohsidian-pad")){
      b.style.removeProperty("padding-top");
      b.style.removeProperty("padding-bottom");
      b.style.removeProperty("box-sizing");
      b.removeAttribute("data-ohsidian-pad");
    }
  }catch(e){}
}
function watchBodyStyles(){
  try{
    if(!window.MutationObserver)return;
    var mo=new MutationObserver(function(){
      applySafeArea();
      /* round 180: the mobile-titlebar rule keys off `is-mobile`, which is
         added during Obsidian's bootstrap - react to the class change. This
         only rewrites a <style> element, so it cannot re-trigger the body
         observer (no body mutation). */
      try{applyWindowDecor()}catch(eW){}
    });
    var hook=function(){
      var b=document.body;
      /* "class" too: the pad decision now depends on is-mobile, which Obsidian
         adds during its own bootstrap - a pad applied before that must be
         retracted without waiting for a geometry event (round 178). */
      if(b){mo.observe(b,{attributes:true,attributeFilter:["style","class"]})}
    };
    hook();
    document.addEventListener("DOMContentLoaded",hook);
  }catch(e){}
}
/* Tablet PC mode / free windows: the system caption strip (name + window
   buttons) is the only title bar that exists in every web layout, so the
   ArkTS layer keeps it visible. Obsidian's own desktop .titlebar would be
   a second bar under it, so hide the whole web bar while the system one
   is up. Fullscreen publishes decor "none" - no caption, no hiding.
   (cfg.caption is gone - round 87 C3: it never had a consumer.) */
var DECOR_STYLE_ID="ohsidian-window-decor";
function applyWindowDecor(){
  try{
    var cfg=readMode();
    var g=ohsidianOwnGeometry(cfg);
    var system=!!(g?g.decor==="system":
      (ohsidianWindowCount(cfg)<=1&&cfg&&cfg.windowDecor==="system"));
    /* Round 180: the MOBILE layout has no desktop title bar - Obsidian's own
       mobile chrome (drawer + floating nav) is the top of the UI. But with
       窗口边框样式 = 隐藏/custom the bootstrap still builds frameDom, body gets
       `is-frameless`, and app.css reserves --titlebar-height (30px) for it:
         body.is-frameless:not(.is-hidden-frameless, .is-fullscreen){padding-top:30px}
       On device this showed up as .app-container=30 on TOP of the 38.67px
       status-bar inset - the "顶部留白很宽" report (68.67px total). Drop both:
       no mobile chrome element and no reserved strip. */
    var mobile=false;
    try{mobile=!!(document.body&&document.body.classList&&
      document.body.classList.contains("is-mobile"))}catch(eM){}
    var css="";
    if(system)css+=".titlebar{display:none!important}"+
      /* Audit L: the system caption replaces Obsidian's titlebar, so the
         30px body reservation left behind by frame=custom is a blank band
         right below the system title bar. */
      "body.is-frameless:not(.is-hidden-frameless,.is-fullscreen){padding-top:0!important}"+
      "body.is-frameless:not(.is-hidden-frameless,.is-fullscreen) .titlebar{height:0!important}";
    if(mobile)css+="body.is-mobile .titlebar{display:none!important}"+
      "body.is-mobile.is-frameless{padding-top:0!important}"+
      "body.is-mobile .titlebar-button-container{display:none!important}"+
      /* Mobile layout has no window buttons at all, but Obsidian keeps the
         desktop frameless reservation (--frame-right-space: calc(126px - 0px),
         tab-header padding-right 134px) whenever body.is-frameless is set -
         the blank strip at the top-right of the tab bar. Zero it out. */
      "body.is-mobile.is-frameless{--frame-right-space:0px!important}"+
      "body.is-mobile .workspace-tab-header-container{padding-right:8px!important}"+
      "body.is-mobile .titlebar-button,body.is-mobile .titlebar-button-container{display:none!important}";
    var el=document.getElementById(DECOR_STYLE_ID);
    if(css&&!el&&document.head){
      el=document.createElement("style");
      el.id=DECOR_STYLE_ID;
      el.textContent=css;
      document.head.appendChild(el);
    }else if(!css&&el){
      if(el.parentNode){el.parentNode.removeChild(el)}
    }else if(el&&el.textContent!==css){
      el.textContent=css;
    }
  }catch(e){}
}
/* System font STYLE following (设置 → 显示与字体 → 字体样式). The
   decisive fact from device logs (round 67): when the user picks a style
   font, the system loads its ttf and registers it into the process text
   engine under the FIXED family name "OhosThemeFont" (RegisterTypeface
   family name: OhosThemeFont, shared memory) - NOT the font's original
   family name. So following the system style in CSS simply means putting
   "OhosThemeFont" first in the default stack; when no theme font is set
   it does not resolve and the stack falls through to HarmonyOS Sans.
   cfg.fontId (via ApplicationContext.onSystemConfigurationUpdated/
   onFontIdUpdated) still marks WHEN the style changed, and the STYLISH
   mapping/probe remain only as a diagnostic label for the cycle command.
   User-chosen fonts (--font-*-override via Obsidian settings or the
   cycle command) still win over this. */
var FONT_STYLE_ID="ohsidian-system-fonts";
var lastAppliedStack=null;
function styleFontFamilyFromCfg(cfg,fontsCfg){
  try{
    if(!cfg||typeof cfg.fontId!=="string"||!cfg.fontId)return null;
    var sf=(fontsCfg&&fontsCfg.styleFonts)||cfg.styleFonts;
    if(sf){
      var list=JSON.parse(sf);
      if(Array.isArray(list)){
        for(var i=0;i<list.length;i++){
          if(list[i]&&list[i].id===cfg.fontId&&list[i].family)return list[i].family;
        }
      }
    }
  }catch(e){}
  return null;
}
/* The theme font is registered by ArkUI's text engine (TexGine) at runtime
   and is NOT visible to the web engine's Skia font manager (which reads the
   static system font config) - CSS "OhosThemeFont" alone never resolved.
   Bridge it: ArkTS reads the active theme's font manifest from
   /data/themes/a|b/app/fonts (the same file ArkUI itself renders with -
   the public font enumeration APIs never expose it), copies the ttf into
   the app sandbox and publishes cfg.themeFontPath; here we read the bytes
   with Node (same mechanism as the mode file) and register a real FontFace
   named OhosThemeFont, which the CSS stack then resolves. Cached per path;
   an EMPTY path resets to the plain HarmonyOS Sans stack. */
var themeFontLoadedPath=null,failedThemePaths={};
/* F-N1: monotonically increasing request token. Two applyThemeFontFace runs
   may overlap when the style font flips twice within one 200ms poll - the
   first load's ok callback then fires AFTER the second request started and
   add()ed a SECOND OhosThemeFont face (CSS resolves a family to the first
   matching face, so the old font kept winning). The token invalidates the
   stale callback. */
var themeFontRequestSeq=0;
function applyThemeFontFace(cfg){
  try{
    var p=cfg&&cfg.themeFontPath;
    if(!p){
      /* Empty path = the style font was reset to default. Drop the stale
         face so the default stack falls through to HarmonyOS Sans again
         (previously the last theme font kept winning forever). Bump the
         request token too: a load still in flight would otherwise re-add
         its face AFTER this reset (round-94 self-audit). */
      themeFontRequestSeq++;
      if(themeFontLoadedPath){
        try{
          var stale=[];
          document.fonts.forEach(function(f){if(f.family==="OhosThemeFont")stale.push(f)});
          for(var di=0;di<stale.length;di++){try{document.fonts.delete(stale[di])}catch(de2){}}
        }catch(de1){}
        themeFontLoadedPath=null;lastAppliedStack=null;
      }
      return;
    }
    if(p===themeFontLoadedPath)return;
    /* A path whose stat/read/load once failed is never retried: the poll
       re-runs this every 200ms and a dead file (e.g. the stub the system
       publishes for the DEFAULT style) would be hammered forever. A real
       font switch always arrives under a NEW path (per-font copy names),
       so caching per path never blocks a legitimate load. */
    if(failedThemePaths[p])return;
    /* Remove stale faces first: FontFaceSet resolves a family to the
       FIRST matching face - without cleanup an old theme font keeps
       winning after the user switches (the reported "切换无效"). */
    try{
      var stale=[];
      document.fonts.forEach(function(f){if(f.family==="OhosThemeFont")stale.push(f)});
      for(var si=0;si<stale.length;si++){try{document.fonts.delete(stale[si])}catch(se){}}
    }catch(e0){}
    var fsMod=require("fs");
    var st=null;
    try{st=fsMod.statSync(p)}catch(se){
      console.warn("[OHSidian] themeFontPath stat failed:",p,String(se&&se.message||se));
      failedThemePaths[p]=1;
      return;
    }
    if(!st||!st.size){console.warn("[OHSidian] themeFontPath empty file:",p);failedThemePaths[p]=1;return}
    var buf;
    try{buf=fsMod.readFileSync(p)}catch(re){
      console.warn("[OHSidian] themeFontPath read failed (EACCES?):",p,String(re&&re.message||re));
      failedThemePaths[p]=1;
      return;
    }
    if(!buf||!buf.length||typeof FontFace!=="function"){console.warn("[OHSidian] themeFontPath unreadable bytes:",p);failedThemePaths[p]=1;return}
    var ff=new FontFace("OhosThemeFont",buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength));
    var reqSeq=++themeFontRequestSeq;
    var ok=function(f){
      if(reqSeq!==themeFontRequestSeq)return; /* superseded by a newer request */
      try{document.fonts.add(f)}catch(e){}
      themeFontLoadedPath=p;lastAppliedStack=null;applySystemFonts();
    };
    var bad=function(err){
      console.warn("[OHSidian] theme FontFace load rejected:",p,String(err&&err.message||err));
      failedThemePaths[p]=1;
      if(reqSeq!==themeFontRequestSeq)return; /* a newer request owns the state */
      themeFontLoadedPath=null;
    };
    var pr=ff.load();
    if(pr&&pr.then){pr.then(ok,bad)}else{ok(ff)}
  }catch(e){
    try{console.warn("[OHSidian] applyThemeFontFace error",String(e&&e.message||e))}catch(e2){}
  }
}
function applySystemFonts(){
  try{
    var cfg=readMode();
    applyThemeFontFace(cfg);
    var mapped=styleFontFamilyFromCfg(cfg,readFonts()); /* diagnostic only */
    /* OhosThemeFont first: resolves to the user's style font when one is
       active; silently falls through when it is not. HMOS Color Emoji is the
       explicit emoji fallback after the text families; the symbol/emoji fonts
       are intentionally not user-selectable in the picker. */
    var stack='"OhosThemeFont","HarmonyOS Sans","HarmonyOS Sans SC","HarmonyOS Sans TC","HMOS Color Emoji",ui-sans-serif,-apple-system,BlinkMacSystemFont,system-ui,"Segoe UI",Roboto,sans-serif;';
    if(stack===lastAppliedStack&&document.getElementById(FONT_STYLE_ID))return;
    lastAppliedStack=stack;
    var el=document.getElementById(FONT_STYLE_ID);
    if(!el&&document.head){
      el=document.createElement("style");
      el.id=FONT_STYLE_ID;
      document.head.appendChild(el);
    }
    /* Obsidian's app.css declares --font-default ON BODY - a :root-only
       rule is shadowed for everything inside body (the whole UI), which is
       why the OhosThemeFont stack never applied (round 74 device report).
       Declare on both html and body, and !important so the injected <style>
       wins regardless of its position relative to the app.css <link> (the
       script evaluates before the head may have finished parsing) and any
       later-injected theme styles. Obsidian's user font pick lives in the
       SEPARATE --font-interface-override inline var, so nothing collides. */
    if(el){el.textContent=":root,body{--font-default:"+stack+"!important}"}
  }catch(e){}
}
/* Pure event-driven keyboard handling (docs/window-state-machine.md §7).
   The ArkTS layer publishes the keyboard height (css px) as cfg.keyboard on
   EVERY keyboardHeightChange - each change writes the mode file. The
   renderer consumes pushes only: when the changed-file poll observes a new
   height it updates --keyboard-height and dispatches the corresponding
   event once. No keyboard-specific polling ladder exists. (Fallback for
   event-less IMEs, e.g. secure keyboards, belongs in the ArkTS layer.) */
var lastKeyboard=-1;
function applyKeyboard(){
  try{
    var cfg=readMode();
    var g=resolveKeyboardEntry(cfg);
    var kb=0;
    if(g){kb=+g.keyboard||0}
    else if(ohsidianWindowCount(cfg)<=1){
      kb=(cfg&&+cfg.keyboard)||0;
    }
    if(kb===lastKeyboard)return;
    lastKeyboard=kb;
    var de=document.documentElement;
    if(de){de.style.setProperty("--keyboard-height",kb+"px")}
    try{window.dispatchEvent(new Event(kb>0?"keyboardWillShow":"keyboardWillHide"))}catch(e){}
  }catch(e){}
}
/* System font-size scale (HarmonyOS 设置 → 显示与字体 → 字体大小). The
   framework scales native fp text but the web content never sees the
   factor, so the ArkTS layer publishes cfg.fontScale and we apply it.
   Round 59 redesign: the previous approach rewrote --font-text-size /
   html font-size inline, but Obsidian's own updateFontSize() rewrites
   BOTH on every css-change (baseFontSize setting, theme load, plugin
   css) - the scaled value got clobbered immediately, which is why "字体
   还是不生效". Now we drive the ENGINE zoom instead:
   webFrame.setZoomFactor(scale) multiplies the whole page (UI + text),
   cannot be clobbered from CSS, and mirrors how system font scale feels
   on phones. User zoom (设置→缩放 slider, window:zoom-in commands) still
   composes: Obsidian stores its own zoom level; we multiply only while
   fontScale != 1 and restore 1 when neutral. */
var lastFontScale=-1;
function applyFontScale(){
  try{
    var cfg=readMode();
    /* effective scale: explicit user override (command) wins, else the
       system-published factor, else neutral 1 */
    var sc=cfg&&cfg.fontScaleOverride!==undefined?(+cfg.fontScaleOverride||1):(cfg&&+cfg.fontScale)||1;
    if(!(sc>0))sc=1;
    sc=Math.min(3.2,Math.max(0.5,sc));
    if(sc===lastFontScale)return;
    lastFontScale=sc;
    var applied=false;
    try{
      var wf=window.electron&&window.electron.webFrame;
      if(wf&&typeof wf.setZoomFactor==="function"){wf.setZoomFactor(sc);applied=true}
      else if(window.electronWindow&&typeof window.electronWindow.setFrameZoomLevel==="function"){
        window.electronWindow.setFrameZoomLevel(Math.log(sc)/Math.log(1.2));applied=true;
      }
    }catch(e){}
    if(!applied){
      /* fallback: CSS override (can be clobbered by Obsidian's own font
         updates, better than nothing on engines without webFrame) */
      var v=window.app&&window.app.vault;
      var base=16;
      try{base=v.getConfig("baseFontSize")||16}catch(e){}
      if(typeof base!=="number"||!(base>0))base=16;
      var scaled=Math.min(base*3.2,Math.max(base*0.5,Math.round(base*sc*100)/100));
      var de=document.documentElement;
      if(de){de.style.setProperty("font-size",scaled+"px")}
      if(document.body){document.body.style.setProperty("--font-text-size",scaled+"px")}
    }
  }catch(e){}
}
/* Single mode-file consumer: re-reads the file every 200ms and re-applies
   every publisher (safe area / mode switch / decor / trash / keyboard /
   font scale / system fonts) ONLY when the file content changed - one small
   readFileSync per tick, no work and no event spam when nothing moved. The
   ArkTS side writes on every keyboardHeightChange / fontScale change, so
   consumers follow within one tick without dedicated polling ladders. */
var modePollMs=200,hiddenPollMs=1000,lastModeRaw=null;
/* Viewport report: the engine latches its device scale factor at window
   creation, so after the system lowers the density (自由多窗) the web viewport no
   longer matches the window pixels. ArkTS calibrates from these numbers. */
function ohsidianPublishViewport(){
  try{
    var dir=dataDir();if(!dir)return;
    var fs=require("fs");
    /* Own file: ArkTS owns ohsidian-mode.json (systemMode/insets/colorScheme),
       the renderer owns this one. Two read-modify-write cycles on ONE file lost
       updates in both directions (audit §5.6). */
    var p=dir+"/ohsidian-viewport.json";
    var next={
      w:Math.round(window.innerWidth||0),
      h:Math.round(window.innerHeight||0),
      dpr:window.devicePixelRatio||1,
      ts:Date.now()
    };
    /* Top-chrome geometry for verification: body pad + where the header sits.
       Without it a device dump cannot tell "safe-area not applied" from
       "applied twice"; the retired dbgDom probe used to answer that. */
    try{
      var cs=window.getComputedStyle(document.body);
      next.padTop=parseFloat(cs.paddingTop)||0;
      next.padLeft=parseFloat(cs.paddingLeft)||0;
      var hd=document.querySelector(".view-header, .workspace-leaf-header, .workspace-tab-header-container");
      if(hd&&hd.getBoundingClientRect){
        var hr=hd.getBoundingClientRect();
        next.hdrY=Math.round(hr.top);next.hdrH=Math.round(hr.height);
      }
      var tb=document.querySelector(".titlebar");
      if(tb&&tb.getBoundingClientRect){
        var tr=tb.getBoundingClientRect();
        next.tbY=Math.round(tr.top);next.tbH=Math.round(tr.height);
      }
      next.mobile=!!(document.body&&document.body.classList&&document.body.classList.contains("is-mobile"));
      next.insetTop=parseFloat(cs.getPropertyValue("--safe-area-inset-top"))||0;
      next.insetBottom=parseFloat(cs.getPropertyValue("--safe-area-inset-bottom"))||0;
      var vc=document.querySelector(".workspace-leaf-content .view-content");
      if(vc&&window.getComputedStyle){
        next.vcBottom=parseFloat(window.getComputedStyle(vc).paddingBottom)||0;
      }
    }catch(eProbe){}
    /* Spec v2.0 D-6 / Round-21: echo the causal identity of the push this
       renderer has seen (id + per-stage nonce + seq). readPushSignal is
       per-window; when this window's own entry cannot be trusted the fields are
       absent and ArkTS refuses the anonymous report (safe: no wrong learning). */
    try{
      var ps=readPushSignal(ohsidianOwnWindowId());
      if(ps&&typeof ps.seq==="number"){
        next.pushSeq=ps.seq;
        if(typeof ps.key==="string")next.pushKey=ps.key;
        if(typeof ps.id==="string"&&ps.id)next.pushId=ps.id;
        if(typeof ps.nonce==="string"&&ps.nonce)next.pushNonce=ps.nonce;
      }
    }catch(ePushSig){}
    var prev=null;
    try{prev=JSON.parse(fs.readFileSync(p,"utf8").replace(/^\uFEFF/,""))}catch(e0){}
    if(prev&&prev.w===next.w&&prev.h===next.h&&Math.abs((prev.dpr||0)-next.dpr)<0.001&&
      prev.padTop===next.padTop&&prev.hdrY===next.hdrY&&prev.mobile===next.mobile&&
      prev.insetBottom===next.insetBottom&&prev.vcBottom===next.vcBottom&&
      prev.pushSeq===next.pushSeq&&prev.pushId===next.pushId&&
      prev.pushKey===next.pushKey&&prev.pushNonce===next.pushNonce)return;
    fs.writeFileSync(p,JSON.stringify(next));
  }catch(e){}
}

/* Spec v2.0 D-6: the push signal ArkTS writes for THIS window
   (ohsidian-push-<xcomponentId>.json: id/nonce/seq/key/ts). The viewport report
   echoes pushId/pushNonce/pushSeq so ArkTS calibration only learns from a
   report that has seen this stage's latest push (Round-21 causal gate: no
   timestamp fallback is left for reports that cannot prove it). */
function readPushSignal(id){
  try{
    if(!id)return null;
    var dir=dataDir();if(!dir)return null;
    var txt=require("fs").readFileSync(dir+"/ohsidian-push-"+id+".json","utf8");
    return JSON.parse(txt.replace(/^\uFEFF/,""));
  }catch(e){return null}
}
function pollTick(){
  try{
    /* Focus can be taken by the sibling split app without any mode-file
       change. Re-check every tick as well as on body-class mutations/blur. */
    ohsidianPinTabletTabFocus();
    /* Round 100: a hidden window used to SKIP the read entirely and wait for
       a visibilitychange to resume. That assumed the engine always reports
       visibility correctly; after a vault switch the new window can stay
       document.hidden (created STARTUP_HIDE, shown later), which froze EVERY
       mode-file consumer in it - the toolbar never reacted until the old
       window died and its visibility event kicked the loop. Throttle instead
       of skip: one small read per second while hidden. */
    var raw=readModeRawFiles();
    if(raw){
      if(raw.key!==lastModeRaw){
        lastModeRaw=raw.key;
        /* Hand the freshly read text to every consumer below. */
        /* rev233: parse immediately. Setting modeCacheValid=true with a null
           cfg poisoned readMode() for every consumer until the next focus
           event (round-4 audit §3.1, sandbox-reproduced). */
        modeTextCache=raw.modeText;
        modeCfgCache=parseModeAndRenderer(raw.modeText,raw.rendererText);
        modeCacheValid=true;
        try{lastWant=syncFromSystem(lastWant)}catch(e){}
        /* Back gesture published by the @Entry pages (round 96). */
        try{applyBackPress()}catch(e){}
        /* Rotation / bar changes rewrite cfg.insets without touching
           systemMode - re-apply the safe area on every change too. */
        try{applySafeArea()}catch(e){}
        try{applyWindowDecor()}catch(e){}
        try{hookTrash()}catch(e){}
        try{applyKeyboard()}catch(e){}
        try{applyFontScale()}catch(e){}
        try{refreshSystemFontGlobals()}catch(e){}
        try{applyThemeFontFace(readMode())}catch(e){}
        try{applySystemFonts()}catch(e){}
      }
    }
  }catch(e){}
  setTimeout(pollTick,document.hidden?hiddenPollMs:modePollMs);
}
try{
  var vpTimer=-1;
  window.addEventListener("resize",function(){
    /* rev254: the mode file may already contain the new insets (a publish from
       ArkTS arrived before or with this resize). Drop both the raw-key cache
       and the parsed-mode cache, then apply immediately instead of waiting
       for the next 200ms poll. Idempotent when the file has not changed. */
    try{lastModeRaw=null;invalidateModeCache()}catch(eC){}
    try{applySafeArea()}catch(eA){}
    if(vpTimer!==-1)clearTimeout(vpTimer);
    vpTimer=setTimeout(function(){vpTimer=-1;ohsidianPublishViewport();},250);
  });
  setTimeout(ohsidianPublishViewport,1500);
  setInterval(ohsidianPublishViewport,5000);
}catch(eVp){}
document.addEventListener("visibilitychange",function(){
  if(!document.hidden){lastModeRaw=null}
});
/* Round 100: the keyboard/geometry pick now consults document.hasFocus(), so
   a focus transition must re-evaluate immediately instead of waiting for the
   next file change. */
try{
  window.addEventListener("focus",function(){
    try{lastModeRaw=null;invalidateModeCache()}catch(e){}
    try{applySafeArea()}catch(e){}
    try{applyKeyboard()}catch(e){}
  });
  window.addEventListener("blur",function(){
    try{ohsidianPinTabletTabFocus()}catch(eFocusPin){}
    try{applyKeyboard()}catch(e){}
  });
}catch(e){}
/* Bug 1 (HEVC, 2026-10-02 user report): the engine bundles the standard
   open-source Chromium ffmpeg - NO HEVC/H.265 (and some patent-pool audio)
   decoders - and the closed-source engine exposes no HarmonyOS MediaCodec
   bridge into the web <video> element, so locally recorded HEVC clips fail
   to play (the web build works because browsers call the OS codecs). The
   decoder cannot be added from this repo (libffmpeg/libelectron are closed
   binaries). What CAN be done is to say so at the exact moment the user
   hits it: capture media error events (code 3 = decode, 4 = source not
   supported - precisely the "no decoder" family), resolve the vault file
   behind the embed, and offer "open with the system player" through the
   engine's shell.openPath when that exists (feature-detected; the
   openExternal ArkTS path cannot help - its scheme allowlist blocks file://
   by design). Load/network errors (1/2) stay quiet. */
var __ohsidianMediaNotices=0;
function ohsidianResolveMediaPath(el){
  try{
    var v=window.app&&window.app.vault;
    if(v){
      /* Internal embeds: the container carries the vault-relative src. */
      var host=el&&el.closest?el.closest(".internal-embed"):null;
      var rel=host&&host.getAttribute?host.getAttribute("src"):"";
      if(rel&&typeof v.getAbstractFileByPath==="function"){
        var f=null;
        try{f=v.getAbstractFileByPath(rel)}catch(e0){}
        if(f&&v.adapter&&typeof v.adapter.getFullPath==="function"){
          try{return v.adapter.getFullPath(f.path)}catch(e1){}
        }
      }
    }
    /* Standalone media view. Clicking a video file in the vault opens a FILE
       VIEW, not an embed: there is no ".internal-embed", the <video> src is an
       app:// blob rather than file://, and the container does not carry
       "data-path" (that attribute lives on the file-explorer rows). A DOM
       attribute lookup therefore returns nothing here.
       The ACTIVE FILE is exactly that video, and that is an API fact:
       workspace.getActiveFile(). The extension guard keeps a note that merely
       embeds a video from resolving to the note itself. */
    var appObj=window.app;
    var af=(appObj&&appObj.workspace&&typeof appObj.workspace.getActiveFile==="function")
      ? appObj.workspace.getActiveFile() : null;
    var VIDEO_RE=/\.(mp4|m4v|mov|mkv|ts|webm|avi)$/i;
    if(af&&af.path&&VIDEO_RE.test(af.path)&&v&&v.adapter&&
       typeof v.adapter.getFullPath==="function"){
      try{return v.adapter.getFullPath(af.path)}catch(eAf){}
    }
    /* Last resort for a file view whose container DOES expose data-path. */
    var holder=(el&&el.closest)?el.closest("[data-path]"):null;
    var holderPath=(holder&&holder.getAttribute)?holder.getAttribute("data-path"):"";
    if(holderPath&&v&&typeof v.getAbstractFileByPath==="function"&&VIDEO_RE.test(holderPath)){
      var lf=null;
      try{lf=v.getAbstractFileByPath(holderPath)}catch(eMv){}
      if(lf&&v.adapter&&typeof v.adapter.getFullPath==="function"){
        try{return v.adapter.getFullPath(lf.path)}catch(eMv2){}
      }
    }
    var src=(el&&el.currentSrc)||(el&&el.src)||"";
    if(src.indexOf("file://")===0){
      var raw=src.substring("file://".length);
      try{return decodeURIComponent(raw)}catch(e2){return raw}
    }
  }catch(e){}
  return null;
}
var __ohsidianNativeVideoSeq=0;
/* Native video overlay policy (2026-12 migration): on the OLD 132 engine the
   in-app HEVC path is broken, so the AVPlayer overlay must be the default. On
   the new 138/144 engines the platform hardware decoder works and plain
   <video> is strictly better, so the overlay becomes an opt-in compatibility
   option (default OFF). A user pref always wins. */
function ohsidianNativeVideoDefaultOn(){
  try{
    var ver=process&&process.versions?process.versions:{};
    var chrome=parseInt(String(ver.chrome||"0").split(".")[0],10)||0;
    if(chrome>=138)return false;
    var electron=parseFloat(String(ver.electron||"0"))||0;
    if(electron>=37)return false;
  }catch(e0){}
  return true;
}
function ohsidianNativeVideoEnabled(){
  try{
    var p=ohsidianReadUiPrefs();
    if(p&&typeof p.videoOverlay==="boolean")return p.videoOverlay;
  }catch(e1){}
  return ohsidianNativeVideoDefaultOn();
}
/* One line in the console log makes the policy debuggable on device. */
try{
  var __ohsVidVer=process&&process.versions?process.versions:{};
  console.error("[OHSidian] native video overlay: "+
    (ohsidianNativeVideoEnabled()?"on (legacy AVPlayer)":"off (platform hardware decode)")+
    " chrome="+(__ohsVidVer.chrome||"?")+" electron="+(__ohsVidVer.electron||"?"));
}catch(eVid){}
var __ohsidianNativeTrack=null;
/* B route: the renderer cannot create an ArkTS surface itself. Write the
   <video> rect + absolute vault path to the same userData directory the
   ArkTS side already uses for the mode file; Index.ets polls it and stacks
   NativeVideoOverlay over the WebWindow. This is the inline B prototype, not
   the rejected full-screen B-prime page.

   The tracker is deliberately rAF-based: it follows scroll/resize, sends the
   full video rect plus the safe content region, and writes a close request
   when the IME rises or an Obsidian modal opens. IPC carries every display
   frame; the file channel is only the degraded fallback. Index.ets clips the
   native surface to the visible slice (video rect AND content region) and owns
   the hit test there, so a tap on the video never reaches the page behind it. */
function ohsidianNativeKeyboard(){
  try{
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-height"))||0;
  }catch(e){return 0}
}
var __ohsidianOccludedAt=0;
var __ohsidianOccludedValue=false;
function ohsidianNativeVisible(el){
  try{
    if(!el)return false;
    var cs=getComputedStyle(el);
    if(cs.display==="none"||cs.visibility==="hidden")return false;
    if(parseFloat(cs.opacity)===0)return false;
    var r=el.getBoundingClientRect();
    return !!r&&r.width>1&&r.height>1;
  }catch(e){return false}
}
function ohsidianNativeOccluded(){
  try{
    var now=Date.now();
    if(now-__ohsidianOccludedAt<150)return __ohsidianOccludedValue;
    __ohsidianOccludedAt=now;
    // 1.13.7 mobile drawer is ".workspace-drawer" + inline display:none when
    // collapsed; it has no ".is-active" / ".is-collapsed" class on the drawer
    // container. The backdrop is appended on expand and detached on collapse,
    // but the old is-active selectors were always false. Visibility filtering
    // covers both the persistent drawer and the transient backdrop.
    var list=document.querySelectorAll(
      ".modal-container, .prompt, .menu, .suggestion-container, " +
      ".modal, .modal-bg, .workspace-drawer, .workspace-drawer-backdrop"
    );
    for(var i=0;i<list.length;i++){
      var el=list[i];
      if(!ohsidianNativeVisible(el))continue;
      if(el.classList&&el.classList.contains("workspace-drawer")&&
        el.classList.contains("is-pinned"))continue;
      __ohsidianOccludedValue=true;
      return true;
    }
    __ohsidianOccludedValue=false;
    return false;
  }catch(e){return false}
}
/* The request file is shared by every window. Resolve THIS renderer's OHOS
   window id from the same size/focus match used for geometry, so Index.ets
   can reject a request that belongs to another window instead of showing the
   overlay in whichever window polled first. */
function ohsidianNativeWindowKey(){
  try{
    var cfg=readMode();
    if(!cfg)return "";
    var wins=cfg.windows;
    var g=ohsidianOwnGeometry(cfg);
    if(wins&&typeof wins==="object"&&g){
      for(var k in wins){
        if(wins[k]===g)return ""+k;
      }
    }
    if(ohsidianWindowCount(cfg)<=1&&
      cfg.focusedWindow!==undefined&&cfg.focusedWindow!==null){
      return ""+cfg.focusedWindow;
    }
  }catch(e){}
  return "";
}
function ohsidianNativeXComponentId(){
  try{
    var cfg=readMode();
    if(!cfg)return "";
    var g=ohsidianOwnGeometry(cfg);
    if(g&&g.xcomponentId)return ""+g.xcomponentId;
  }catch(e){}
  return "";
}
/* Persistent loopback IPC. The ArkTS Index publishes its ephemeral port per
   xcomponentId; one keep-alive socket replaces 25 file writes/second and the
   40ms reader wakeup. File remains the fallback if the socket cannot start. */
var __ohsidianNativeIpcSock=null;
var __ohsidianNativeIpcReady=false;
var __ohsidianNativeIpcTriedAt=0;
var __ohsidianNativeIpcIn="";
function ohsidianNativeIpcPort(){
  try{
    var xid=ohsidianNativeXComponentId();
    if(!xid)return null;
    var remote=require("@electron/remote");
    var fs=require("fs");
    var nodePath=require("path");
    var safe=xid.replace(/[^A-Za-z0-9_.-]/g,"_");
    var file=nodePath.join(remote.app.getPath("userData"),"ohsidian-native-port-"+safe+".json");
    if(!fs.existsSync(file))return null;
    var cfg=JSON.parse(fs.readFileSync(file,"utf8"));
    if(!cfg||!(cfg.port>0))return null;
    return {port:cfg.port,token:(cfg.token||"")};
  }catch(e){return null}
}
function ohsidianNativeIpcEnsure(){
  if(__ohsidianNativeIpcSock!==null&&__ohsidianNativeIpcReady)return true;
  if(__ohsidianNativeIpcSock!==null)return false;
  var now=Date.now();
  if(now-__ohsidianNativeIpcTriedAt<1500)return false;
  __ohsidianNativeIpcTriedAt=now;
  try{
    var cfg=ohsidianNativeIpcPort();
    if(!cfg||!cfg.port)return false;
    var port=cfg.port, token=cfg.token||"";
    var net=require("net");
    var s=net.createConnection({host:"127.0.0.1",port:port});
    s.setNoDelay(true);
    try{s.setKeepAlive(true,30000)}catch(eK){}
    s.on("connect",function(){
      __ohsidianNativeIpcReady=true;
      window.__ohsidianNativeIpcReady=true;
      __ohsidianNativeIpcTriedAt=0;
      __ohsidianNativeIpcIn="";
      try{s.write(JSON.stringify({hello:1,token:token})+"\n")}catch(eH){}
    });
    s.on("error",function(){
      __ohsidianNativeIpcReady=false;
      window.__ohsidianNativeIpcReady=false;
      try{s.destroy()}catch(eD){}
      if(__ohsidianNativeIpcSock===s)__ohsidianNativeIpcSock=null;
    });
    s.on("close",function(){
      __ohsidianNativeIpcReady=false;
      window.__ohsidianNativeIpcReady=false;
      if(__ohsidianNativeIpcSock===s)__ohsidianNativeIpcSock=null;
    });
    s.on("data",function(chunk){
      try{
        __ohsidianNativeIpcIn+=chunk.toString("utf8");
        var lines=__ohsidianNativeIpcIn.split("\n");
        __ohsidianNativeIpcIn=lines.pop()||"";
        for(var i=0;i<lines.length;i++){
          var line=lines[i].trim();
          if(!line)continue;
          var msg=JSON.parse(line);
          if(msg&&msg.event==="opened"&&typeof msg.seq==="number")ohsidianConfirmNativeOpen(msg.seq);
          if(msg&&msg.event==="close")ohsidianHandleNativeClosed();
          /* Hand writing bridge: the ink layer listens for stylus gestures,
             pen samples and PDF write-back results on this event. Dispatch
             every message so new consumers do not need another socket. */
          try{window.dispatchEvent(new CustomEvent("ohsidian-native-message",{detail:msg}))}catch(eM){}
        }
      }catch(eD){}
    });
    __ohsidianNativeIpcSock=s;
  }catch(e){
    __ohsidianNativeIpcSock=null;
    __ohsidianNativeIpcReady=false;
  }
  return false;
}
function ohsidianNativeIpcSend(req){
  if(!__ohsidianNativeIpcSock||!__ohsidianNativeIpcReady)return false;
  try{
    __ohsidianNativeIpcSock.write(JSON.stringify(req)+"\n");
    return true;
  }catch(e){
    __ohsidianNativeIpcReady=false;
    window.__ohsidianNativeIpcReady=false;
    try{__ohsidianNativeIpcSock.destroy()}catch(eD){}
    __ohsidianNativeIpcSock=null;
    return false;
  }
}
/* The ink layer (scripts/patches/ohsidian-ink.js) reuses this socket instead
   of opening a second connection: the ArkTS page accepts one client. It also
   shares the UI-preference file, which lives inside this closure. */
window.__ohsidianNativeSend=ohsidianNativeIpcSend;
window.__ohsidianNativeEnsure=ohsidianNativeIpcEnsure;
window.ohsidianReadUiPrefs=ohsidianReadUiPrefs;
window.ohsidianWriteUiPrefs=ohsidianWriteUiPrefs;
window.ohsidianShowReportModal=ohsidianShowReportModal;
function ohsidianNativeGeometry(el){
  try{
    if(!el||!el.getBoundingClientRect)return null;
    var r=el.getBoundingClientRect();
    if(!r||!(r.width>0)||!(r.height>0))return null;
    if(ohsidianNativeKeyboard()>0)return null;
    var vw=window.innerWidth||r.right||0;
    var vh=window.innerHeight||r.bottom||0;
    var vv=window.visualViewport;
    if(vv&&vv.height>0)vh=Math.min(vh,vv.height+(vv.offsetTop||0));
    var rootStyle=getComputedStyle(document.documentElement);
    var safeTop=parseFloat(rootStyle.getPropertyValue("--safe-area-inset-top"))||0;
    var safeBottom=parseFloat(rootStyle.getPropertyValue("--safe-area-inset-bottom"))||0;
    var safeLeft=parseFloat(rootStyle.getPropertyValue("--safe-area-inset-left"))||0;
    var safeRight=parseFloat(rootStyle.getPropertyValue("--safe-area-inset-right"))||0;
    var topGuard=safeTop;
    // The real text clipping boundary is the current leaf's view-content, not
    // the first .view-header in the document (a background/sidebar leaf could
    // be returned by a global query and shift the top edge). Resolve the
    // container from the video element itself.
    var leaf=el.closest?el.closest(".workspace-leaf, .workspace-leaf-content"):null;
    var content=el.closest?el.closest(".view-content"):null;
    var contentRect=content&&content.getBoundingClientRect?content.getBoundingClientRect():null;
    if(contentRect&&contentRect.width>0&&contentRect.height>0&&
      contentRect.top>=0&&contentRect.top<vh*0.5){
      topGuard=Math.max(topGuard,contentRect.top);
    }
    var header=null;
    if(leaf&&leaf.querySelectorAll){
      var hdrs=leaf.querySelectorAll(".view-header, .workspace-leaf-header");
      for(var hi=0;hi<hdrs.length;hi++){
        var hc=hdrs[hi].getBoundingClientRect?hdrs[hi].getBoundingClientRect():null;
        if(hc&&hc.height>0&&hc.bottom>0&&hc.bottom<vh*0.5){header=hdrs[hi];break}
      }
    }
    if(!header&&!contentRect){
      var gh=document.querySelectorAll(".view-header, .workspace-leaf-header, .workspace-tab-header-container");
      for(var gi=0;gi<gh.length;gi++){
        var gr=gh[gi].getBoundingClientRect?gh[gi].getBoundingClientRect():null;
        if(gr&&gr.height>0&&gr.bottom>0&&gr.bottom<vh*0.5){header=gh[gi];break}
      }
    }
    if(header){
      var hr=header.getBoundingClientRect();
      if(hr&&hr.height>0&&hr.bottom>0&&hr.bottom<vh*0.5)topGuard=Math.max(topGuard,hr.bottom);
    }
    // Phone floating-nav / auto-full-screen applies a top fade to markdown:
    // linear-gradient(... #000 calc(safe-top + view-header-height + 12px)).
    // The text is only fully opaque below that line, so the native overlay's
    // top edge must use the same line. header.bottom alone is 12px too high.
    var body=document.body;
    var phoneFloating=!!(body&&body.classList&&body.classList.contains("is-phone")&&
      (body.classList.contains("is-floating-nav")||body.classList.contains("auto-full-screen")));
    var hiddenNav=!!(body&&body.classList&&body.classList.contains("is-hidden-nav"));
    var markdownLeaf=el.closest?el.closest('.workspace-leaf-content[data-type="markdown"]'):null;
    if(phoneFloating&&!hiddenNav&&markdownLeaf){
      var headerHeight=parseFloat(rootStyle.getPropertyValue("--view-header-height"))||0;
      if(!(headerHeight>0)&&header)headerHeight=header.getBoundingClientRect().height||0;
      if(headerHeight>0){
        var maskTop=safeTop+headerHeight+12;
        if(maskTop>0&&maskTop<vh*0.5)topGuard=Math.max(topGuard,maskTop);
      }
    }
    // Bottom chrome: Obsidian's mobile toolbar/navbar, plus desktop/status bar
    // variants. Only accept bars anchored in the lower half so a top header
    // with the same class cannot steal the whole viewport.
    var bottom=Math.min(vh,vh-safeBottom);
    if(contentRect&&contentRect.height>0&&contentRect.bottom>vh*0.5&&contentRect.bottom<=vh){
      bottom=Math.min(bottom,contentRect.bottom);
    }
    var bars=document.querySelectorAll(
      ".mobile-toolbar, .mobile-navbar, .workspace-status-bar, .status-bar");
    for(var i=0;i<bars.length;i++){
      var br=bars[i]&&bars[i].getBoundingClientRect?bars[i].getBoundingClientRect():null;
      if(br&&br.height>0&&br.top>vh*0.35&&br.bottom>vh*0.55)bottom=Math.min(bottom,br.top);
    }
    // The native SURFACE is clipped by Index.ets to this content region, so the
    // video rect must stay the FULL element rect. Clamping the height here (as
    // the previous version did) scaled the video to the toolbar and exposed the
    // original <video> at the bottom.
    var region={
      left:Math.max(0,safeLeft),
      top:Math.max(0,topGuard),
      width:Math.max(0,vw-safeLeft-safeRight),
      height:Math.max(0,bottom-Math.max(0,topGuard))
    };
    if(!(region.width>20)||!(region.height>20))return null;
    var ix1=Math.max(region.left,r.left),iy1=Math.max(region.top,r.top);
    var ix2=Math.min(region.left+region.width,r.right);
    var iy2=Math.min(region.top+region.height,r.bottom);
    if(!(ix2>ix1+1)||!(iy2>iy1+1))return null;
    return {
      left:r.left,
      top:r.top,
      width:r.width,
      height:r.height,
      region:region,
      dpr:window.devicePixelRatio||1
    };
  }catch(e){return null}
}
var __ohsidianThemeCache=null;
var __ohsidianThemeAt=0;
var __ohsidianThemeSentAt=0;
var __ohsidianColorCanvas=null;
function ohsidianCssColor(value){
  try{
    if(!value)return "";
    if(!__ohsidianColorCanvas){
      __ohsidianColorCanvas=document.createElement("canvas");
      __ohsidianColorCanvas.width=1;
      __ohsidianColorCanvas.height=1;
    }
    var ctx=__ohsidianColorCanvas.getContext&&__ohsidianColorCanvas.getContext("2d");
    if(!ctx)return "";
    ctx.clearRect(0,0,1,1);
    // Sentinel detects invalid colors: fillStyle keeps the previous value.
    ctx.fillStyle="#010203";
    ctx.fillStyle=value;
    var out=String(ctx.fillStyle||"").toLowerCase();
    var m;
    if(out==="#010203")return "";
    if(/^#[0-9a-f]{3}$/.test(out)){
      return "#"+out[1]+out[1]+out[2]+out[2]+out[3]+out[3];
    }
    if(/^#[0-9a-f]{4}$/.test(out)){
      // #RGBA -> ArkUI #AARRGGBB.
      return "#"+out[4]+out[4]+out[1]+out[1]+out[2]+out[2]+out[3]+out[3];
    }
    if(/^#[0-9a-f]{6}$/.test(out))return out;
    if(/^#[0-9a-f]{8}$/.test(out)){
      // Canvas normalizes 8-digit input to #RRGGBBAA; ArkUI expects AARRGGBB.
      return "#"+out.slice(7,9)+out.slice(1,7);
    }
    m=out.match(/^rgba?\(([^)]+)\)$/);
    if(m){
      var parts=m[1].split(",").map(function(x){return parseFloat(x)});
      if(parts.length<3)return "";
      var hex="#";
      for(var i=0;i<3;i++){
        var c=Math.max(0,Math.min(255,Math.round(parts[i]||0))).toString(16);
        hex+=c.length<2?"0"+c:c;
      }
      if(parts.length>3&&parts[3]<1){
        var a=Math.max(0,Math.min(255,Math.round((parts[3]||0)*255))).toString(16);
        hex="#"+ (a.length<2?"0"+a:a) + hex.slice(1);
      }
      return hex;
    }
    return "";
  }catch(e){return ""}
}
function ohsidianThemeRgba(value,alpha,fallback){
  var hex=ohsidianCssColor(value);
  // Accept both #RRGGBB and the #AARRGGBB form produced for translucent
  // semantic colors; the bar's own alpha replaces the source alpha.
  if(/^#[0-9a-f]{8}$/.test(hex))hex="#"+hex.slice(3);
  if(!/^#[0-9a-f]{6}$/.test(hex))hex=fallback;
  if(/^#[0-9a-f]{8}$/.test(hex))hex="#"+hex.slice(3);
  var a=Math.max(0,Math.min(255,Math.round(alpha*255))).toString(16);
  return "#"+(a.length<2?"0"+a:a)+hex.slice(1);
}
function ohsidianThemePx(value,fallback){
  var n=parseFloat(value);
  return isFinite(n)&&n>=0?n:fallback;
}
function ohsidianNativeTheme(){
  try{
    var now=Date.now();
    if(__ohsidianThemeCache&&now-__ohsidianThemeAt<900)return __ohsidianThemeCache;
    var body=document.body||document.documentElement;
    var cs=getComputedStyle(body);
    var v=function(name,fallback){
      try{return (cs.getPropertyValue(name)||"").trim()||fallback}catch(e){return fallback}
    };
    var bg=v("--background-secondary","");
    var panel=v("--background-primary-alt","");
    var accent=v("--interactive-accent","");
    var interactive=v("--interactive-normal","");
    var text=v("--text-normal","");
    var muted=v("--text-muted","");
    var faint=v("--text-faint","");
    var border=v("--background-modifier-border","");
    var error=v("--text-error","");
    var onAccent=v("--text-on-accent","");
    var bgHex=ohsidianCssColor(bg)||"#1e1e1e";
    var accentHex=ohsidianCssColor(accent)||"#8b7cf6";
    __ohsidianThemeCache={
      bg:bgHex,
      panel:ohsidianCssColor(panel)||bgHex,
      bar:ohsidianThemeRgba(bg,0.92,bgHex),
      interactive:ohsidianCssColor(interactive)||"#363636",
      accent:accentHex,
      onAccent:ohsidianCssColor(onAccent)||"#ffffff",
      text:ohsidianCssColor(text)||"#e8e8e8",
      muted:ohsidianCssColor(muted)||"#b9b9b9",
      faint:ohsidianCssColor(faint)||"#8a8a8a",
      border:ohsidianCssColor(border)||"#4a4168",
      error:ohsidianCssColor(error)||"#ff6b6b",
      radiusS:ohsidianThemePx(v("--radius-s",""),4),
      radiusM:ohsidianThemePx(v("--radius-m",""),8),
      radiusL:ohsidianThemePx(v("--radius-l",""),12)
    };
    __ohsidianThemeAt=now;
    return __ohsidianThemeCache;
  }catch(e){
    return {bg:"#1e1e1e",panel:"#252525",bar:"#eb1e1e1e",interactive:"#363636",
      accent:"#8b7cf6",onAccent:"#ffffff",text:"#e8e8e8",muted:"#b9b9b9",faint:"#8a8a8a",
      border:"#4a4168",error:"#ff6b6b",radiusS:4,radiusM:8,radiusL:12};
  }
}
function ohsidianWriteJsonAtomic(out,obj){
  var fs=require("fs");
  var tmp=out+".tmp-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  try{
    fs.writeFileSync(tmp,JSON.stringify(obj));
    try{
      fs.renameSync(tmp,out);
    }catch(eRename){
      // Some Node/OHOS builds refuse to replace an existing target.
      if(fs.existsSync(out))fs.unlinkSync(out);
      fs.renameSync(tmp,out);
    }
    return true;
  }catch(e){
    try{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}catch(eCleanup){}
    return false;
  }
}
function ohsidianWriteNativeRequest(action,el,srcPath,identity,preG,reason){
  try{
    var remote=require("@electron/remote");
    var fs=require("fs");
    var nodePath=require("path");
    var dir=remote.app.getPath("userData");
    var g=(action==="close")?null:(preG||ohsidianNativeGeometry(el));
    if(action!=="close"&&!g)action="close";
    __ohsidianNativeVideoSeq=Math.max(Date.now(),__ohsidianNativeVideoSeq+1);
    var winId=identity&&identity.windowId!==undefined?identity.windowId:ohsidianNativeWindowKey();
    var xid=identity&&identity.xcomponentId!==undefined?identity.xcomponentId:ohsidianNativeXComponentId();
    var themeOut=null;
    if(g&&(action==="open"||Date.now()-__ohsidianThemeSentAt>1000)){
      themeOut=ohsidianNativeTheme();
      __ohsidianThemeSentAt=Date.now();
    }
    var req={
      seq:__ohsidianNativeVideoSeq,
      ts:Date.now(),
      action:action,
      windowId:winId,
      xcomponentId:xid,
      path:srcPath||"",
      title:(el&&el.getAttribute&&el.getAttribute("title"))||"",
      rect:g?{left:g.left,top:g.top,width:g.width,height:g.height}:null,
      region:g?g.region:null,
      thumbFile:(el&&el.__ohsidianThumbFile)||"",
      dpr:g?g.dpr:(window.devicePixelRatio||1),
      pointer:ohsidianPointerMode(),
      mode:ohsidianModeFlag(),
      reason:reason||"",
      theme:themeOut
    };
    var out=nodePath.join(dir,"ohsidian-native-video.json");
    if(ohsidianNativeIpcSend(req))return true;
    return ohsidianWriteJsonAtomic(out,req)&&!!g;
  }catch(e){return false}
}
/* Which sample entry a local MP4 carries. Chromium here ships no HEVC decoder,
   so an hvc1/hev1 track needs the native surface; avc1/avc3 must stay on the
   plain <video> path with no poster, no button and no notice - that identity of
   flow is the point. Only the first/last 256 KiB are scanned (moov may be at
   either end); results are cached per path because the scan runs on every
   mutation batch. */
var __ohsidianCodecCache={};
function ohsidianCodecOf(srcPath){
  try{
    if(!srcPath)return "";
    if(__ohsidianCodecCache[srcPath]!==undefined)return __ohsidianCodecCache[srcPath];
    var fs=require("fs");
    var st=fs.statSync(srcPath);
    var size=st.size;
    if(!(size>0))return "";
    var chunk=262144;
    var fd=fs.openSync(srcPath,"r");
    var read=function(pos,len){
      var b=Buffer.alloc(len);
      var n=0;
      try{n=fs.readSync(fd,b,0,len,pos)}catch(eR){n=0}
      return b.slice(0,n);
    };
    var head=read(0,Math.min(chunk,size));
    var tail=(size>chunk)?read(Math.max(0,size-chunk),Math.min(chunk,size)):Buffer.alloc(0);
    fs.closeSync(fd);
    var s=head.toString("latin1")+tail.toString("latin1");
    var codec="";
    if(s.indexOf("hvc1")>=0||s.indexOf("hev1")>=0)codec="hevc";
    else if(s.indexOf("avc1")>=0||s.indexOf("avc3")>=0)codec="avc";
    __ohsidianCodecCache[srcPath]=codec;
    return codec;
  }catch(e){return ""}
}
function ohsidianEngineCanHevc(el){
  try{
    if(!el||typeof el.canPlayType!=="function")return false;
    return el.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"')!=="";
  }catch(e){return false}
}
/* Entry surface. The earlier design put a text button in the corner plus a
   separate preview <img>; that reads as an add-on floating over the note, not
   as Obsidian's own video. The replacement is the video's own box: a poster
   (first decoded frame) fills the exact <video> rect, with one quiet play disc
   centred on it - the same affordance a native <video> shows before playback.
   One tap opens the native surface (which starts playing), so HEVC and AVC are
   entered the same way: look at the frame, tap, watch. */
/* Pointer detection lives in ArkTS: ArkUI's onHover fires for a mouse/trackpad
   and never for a finger. Chromium synthesises compatibility mouse events after
   a touch, so any JS-side probe flipped the poster and the native transport to
   the compact desktop density on a pure touch device - "icons still small"
   even after the sizes were raised. The poster therefore always uses the
   touch-sized disc, matching the native paused disc. */
function ohsidianPointerMode(){
  return false;
}
/* 0 = touch, 1 = desktop/window, -1 = unknown (mode file not ready). The
   ArkTS side hides the surface on a flip and shows it again only after the
   page has relaid out, so a mode switch never paints the old coordinates. */
function ohsidianModeFlag(){
  try{
    var cfg=readMode();
    if(!cfg)return -1;
    var want=resolveWant(cfg);
    if(want===null||want===undefined)return -1;
    return want?0:1;
  }catch(e){return -1}
}
function ohsidianEnsureNativeShell(el,srcPath){
  if(!ohsidianNativeVideoEnabled())return;
  try{
    if(!el||!srcPath)return;
    el.__ohsidianSrc=srcPath;
    var host=el.closest?el.closest(".internal-embed"):null;
    if(!host)host=el.parentElement;
    if(!host)return;
    try{
      if(getComputedStyle(host).position==="static")host.style.position="relative";
    }catch(eP){}
    var pointer=ohsidianPointerMode();
    var shell=el.__ohsidianNativeBtn;
    if(!shell||!shell.isConnected){
      shell=document.createElement("span");
      shell.className="ohsidian-native-shell";
      // Absolute over the embed box; pointer-events only on this layer so the
      // note keeps scrolling when the finger starts on the poster.
      shell.style.cssText="position:absolute;"+
        "z-index:2147482000;display:block;cursor:pointer;pointer-events:auto;"+
        "overflow:hidden;border-radius:var(--radius-s,4px);"+
        "background:var(--background-primary);-webkit-tap-highlight-color:transparent";
      var poster=document.createElement("img");
      poster.className="ohsidian-native-poster";
      poster.alt="";
      poster.style.cssText="position:absolute!important;inset:0!important;width:100%!important;"+
        "height:100%!important;max-width:none!important;max-height:none!important;"+
        "object-fit:contain!important;display:block;pointer-events:none;"+
        "background:var(--background-primary)";
      var discSize=pointer?44:64;
      var disc=document.createElement("span");
      disc.className="ohsidian-native-disc";
      disc.style.cssText="position:absolute;left:50%;top:50%;width:"+discSize+"px;height:"+discSize+"px;"+
        "margin:"+(-discSize/2)+"px 0 0 "+(-discSize/2)+"px;border-radius:50%;background:rgba(0,0,0,.42);"+
        "display:flex;align-items:center;justify-content:center;pointer-events:none;"+
        "opacity:"+(pointer?"0":"1")+";transition:opacity .12s linear";
      var triW=Math.round(discSize*0.29);
      var triH=Math.round(discSize*0.36);
      var tri=document.createElement("span");
      // Same 13:8 optical ratio as the native paused disc.
      tri.style.cssText="width:0;height:0;border-style:solid;"+
        "border-width:"+(triH/2)+"px 0 "+(triH/2)+"px "+triW+"px;"+
        "border-color:transparent transparent transparent rgba(255,255,255,.92);margin-left:"+
        Math.max(2,Math.round(discSize*0.06))+"px";
      disc.appendChild(tri);
      shell.appendChild(poster);
      shell.appendChild(disc);
      host.appendChild(shell);
      el.__ohsidianNativeBtn=shell;
      el.__ohsidianNativePoster=poster;
      el.__ohsidianNativeDisc=disc;
      if(pointer){
        shell.addEventListener("mouseenter",function(){try{disc.style.opacity="1"}catch(e1){}});
        shell.addEventListener("mouseleave",function(){try{disc.style.opacity="0"}catch(e2){}});
      }
    }
    // Match the shell to the <video> box, not the embed container: padding,
    // borders or a caption on .internal-embed used to shift the centre, and the
    // poster disc then sat on a different axis than the native paused disc.
    try{
      var hr=host.getBoundingClientRect();
      var vr=el.getBoundingClientRect();
      if(vr.width>1&&vr.height>1){
        shell.style.left=Math.round(vr.left-hr.left-host.clientLeft)+"px";
        shell.style.top=Math.round(vr.top-hr.top-host.clientTop)+"px";
        shell.style.width=Math.round(vr.width)+"px";
        shell.style.height=Math.round(vr.height)+"px";
      }
    }catch(eG){}
    // No per-node click listener: Obsidian re-renders can clone/replace the
    // embed and drop listeners. The capture-phase document delegate below
    // reads these properties instead.
    shell.__ohsidianNativeVideo=el;
    shell.__ohsidianNativePath=srcPath;
    ohsidianRequestNativeThumb(el,srcPath,host);
  }catch(e){}
}
function ohsidianThumbMime(buf){
  try{
    if(buf&&buf.length>8&&buf[0]===0x89&&buf[1]===0x50&&buf[2]===0x4e&&buf[3]===0x47)return "image/png";
  }catch(e){}
  return "image/jpeg";
}
/* Deterministic poster cache: name = basename + size + mtime. A second render
   of the same embed (or a reopened note) finds the JPEG and paints instantly
   with no IPC round-trip, which is what made the preview appear "only after
   you open the video once". */
function ohsidianThumbCachePath(srcPath){
  try{
    var remote=require("@electron/remote");
    var fs=require("fs");
    var nodePath=require("path");
    var dir=remote.app.getPath("userData");
    var st=null;
    try{st=fs.statSync(srcPath)}catch(e0){}
    var base=(srcPath.split(/[\\/]/).pop()||"clip");
    var key=base.replace(/[^A-Za-z0-9_.-]/g,"_")+"-"+(st?st.size:0)+"-"+(st?Math.floor(st.mtimeMs):0);
    if(key.length>90)key=key.slice(key.length-90);
    return nodePath.join(dir,"ohsidian-thumb-"+key+".jpg");
  }catch(e){return ""}
}
function ohsidianShowThumbFile(img,file,fs){
  try{
    if(!img||!file)return false;
    if(!fs.existsSync(file))return false;
    if(!(fs.statSync(file).size>0))return false;
    var buf=fs.readFileSync(file);
    var mime=ohsidianThumbMime(buf);
    try{
      img.src=URL.createObjectURL(new Blob([buf],{type:mime}));
    }catch(eB){
      img.src="data:"+mime+";base64,"+buf.toString("base64");
    }
    img.__ohsidianThumbLoaded=true;
    return true;
  }catch(e){return false}
}
function ohsidianRequestNativeThumb(el,srcPath,host){
  try{
    if(!el||!srcPath||!host)return;
    var poster=el.__ohsidianNativePoster;
    if(!poster||!poster.isConnected)return;
    var remote=require("@electron/remote");
    var fs=require("fs");
    var nodePath=require("path");
    var dir=remote.app.getPath("userData");
    var file=ohsidianThumbCachePath(srcPath);
    if(!file)return;
    if(poster.__ohsidianThumbPath===file&&poster.__ohsidianThumbLoaded)return;
    if(poster.__ohsidianThumbPath!==file){
      poster.__ohsidianThumbPath=file;
      poster.__ohsidianThumbAt=Date.now();
      poster.__ohsidianThumbLoaded=false;
      el.__ohsidianThumbFile=file;
    }
    if(ohsidianShowThumbFile(poster,file,fs))return;
    if(poster.__ohsidianThumbTimer)return;
    var tries=0;
    var sentFor="";
    var timer=setInterval(function(){
      tries++;
      try{
        if(!poster.isConnected||tries>40){
          clearInterval(timer);poster.__ohsidianThumbTimer=0;return;
        }
        if(ohsidianShowThumbFile(poster,file,fs)){
          clearInterval(timer);poster.__ohsidianThumbTimer=0;return;
        }
        if(!sentFor){
          // Identity must resolve first: a thumb request without xcomponentId
          // is rejected by Index (it cannot attribute it to a window), which is
          // why the poster sometimes only appeared after the player was opened.
          var xid=ohsidianNativeXComponentId();
          if(!xid)return;
          sentFor=xid;
          var req={
            seq:Math.max(Date.now(),__ohsidianNativeVideoSeq+1),
            ts:Date.now(),
            action:"thumb",
            windowId:ohsidianNativeWindowKey(),
            xcomponentId:xid,
            path:srcPath,
            thumbFile:file,
            rect:null,
            dpr:window.devicePixelRatio||1
          };
          __ohsidianNativeVideoSeq=req.seq;
          ohsidianNativeIpcEnsure();
          if(!ohsidianNativeIpcSend(req)){
            ohsidianWriteJsonAtomic(nodePath.join(dir,"ohsidian-native-video.json"),req);
          }
          return;
        }
        if(tries%8===0)sentFor="";
      }catch(eP){}
    },250);
    poster.__ohsidianThumbTimer=timer;
  }catch(e){}
}
function ohsidianSetNativeHtmlHidden(el,hide){
  try{
    if(!el||!el.style)return;
    if(hide){
      if(!el.__ohsidianHtmlState){
        el.__ohsidianHtmlState={
          controls:el.controls,
          muted:el.muted,
          visibility:el.style.visibility||"",
          opacity:el.style.opacity||""
        };
      }
      try{
        el.controls=false;
        el.muted=true;
        el.pause();
        el.style.visibility="hidden";
        el.style.opacity="0";
      }catch(eH){}
      if(el.__ohsidianThumbImg)el.__ohsidianThumbImg.style.display="none";
      if(el.__ohsidianNativeBtn)el.__ohsidianNativeBtn.style.display="none";
    }else{
      var s=el.__ohsidianHtmlState;
      if(s){
        try{
          el.controls=s.controls;
          el.muted=s.muted;
          el.style.visibility=s.visibility;
          el.style.opacity=s.opacity;
        }catch(eR){}
        el.__ohsidianHtmlState=null;
      }
      // No saved state means this element was never hidden by us; do not
      // overwrite a plugin's own visibility/opacity.
      if(el.__ohsidianThumbImg)el.__ohsidianThumbImg.style.display="block";
      if(el.__ohsidianNativeBtn){
        var sh=el.__ohsidianNativeBtn;
        // The poster shell is a full-box block; the legacy text button was
        // inline-flex. Keep both restorable from the saved markup.
        sh.style.display=(sh.className||"").indexOf("ohsidian-native-shell")>=0?"block":"inline-flex";
      }
    }
  }catch(e){}
}
function ohsidianHandleNativeClosed(){
  if(__ohsidianNativeTrack)ohsidianStopNativeTracking(false);
}
/* OPEN acknowledgement: "write succeeded" is not "ArkTS accepted it". Index
   writes this per-window marker after it has validated identity/rect and
   installed the request; the renderer hides the HTML <video> only then. */
function ohsidianNativeAckPath(identity){
  try{
    var remote=require("@electron/remote");
    var nodePath=require("path");
    var xid=(identity&&identity.xcomponentId!==undefined)?identity.xcomponentId:ohsidianNativeXComponentId();
    if(!xid&&identity&&identity.windowId)xid="win-"+identity.windowId;
    var safe=(xid||"").replace(/[^A-Za-z0-9_.-]/g,"_");
    return nodePath.join(remote.app.getPath("userData"),"ohsidian-native-opened-"+safe+".json");
  }catch(e){return ""}
}
function ohsidianNativeAckMatches(seq,identity){
  try{
    var xid=(identity&&identity.xcomponentId!==undefined)?identity.xcomponentId:ohsidianNativeXComponentId();
    if(!xid&&identity&&identity.windowId)xid="win-"+identity.windowId;
    var fs=require("fs");
    var j=null;
    /* Primary: the per-identity file. */
    var file=ohsidianNativeAckPath(identity);
    if(file&&fs.existsSync(file)){
      try{j=JSON.parse(fs.readFileSync(file,"utf8"))}catch(eAck){j=null}
    }
    /* Fallback: the SHARED ack. The two sides can disagree on the filename
       (ArkTS keys on xcomponentId, we fall back to win-<windowId> when we have
       none), and that mismatch kept a playing surface alive for only 1.2s -
       "close reason=noack" on a loop. The shared file carries both identities,
       so accept it when either field matches what we know. */
    if(!j){
      try{
        var nodePath=require("path");
        var remote=require("@electron/remote");
        var shared=nodePath.join(remote.app.getPath("userData"),"ohsidian-native-opened.json");
        if(fs.existsSync(shared))j=JSON.parse(fs.readFileSync(shared,"utf8"));
      }catch(eShared){j=null}
    }
    if(!j||typeof j.seq!=="number"||j.seq<seq)return false;
    var xidOk=!j.xcomponentId||!xid||j.xcomponentId===xid;
    var wid=(identity&&identity.windowId)?(""+identity.windowId):"";
    var widOk=!j.windowId||!wid||(""+j.windowId)===wid;
    /* Accept when the identity we have actually matches; when neither side
       carries a matching field, the request itself was already identity-checked
       on the ArkTS side, so seq freshness is the remaining gate. */
    return xidOk||widOk;
  }catch(e){return false}
}
function ohsidianConfirmNativeOpen(seq){
  var st=__ohsidianNativeTrack;
  if(!st||st.seq!==seq||st.opened)return;
  st.opened=true;
  if(st.ackTimer){try{clearTimeout(st.ackTimer)}catch(eT){}st.ackTimer=0}
  ohsidianSetNativeHtmlHidden(st.el,true);
}
function ohsidianWaitNativeOpen(st){
  if(!st||!st.running||st.opened)return;
  if(ohsidianNativeAckMatches(st.seq,st.id)){
    ohsidianConfirmNativeOpen(st.seq);
    return;
  }
  st.ackTries++;
  if(st.ackTries>15){
    // No acknowledgement means the request was not accepted (or the ack
    // channel is broken). Keep the HTML visible and close the unconfirmed
    // native request; never trade a maybe-working native surface for a black
    // rectangle with no fallback.
    ohsidianStopNativeTracking(true,"noack");
    return;
  }
  st.ackTimer=setTimeout(function(){ohsidianWaitNativeOpen(st)},80);
}

function ohsidianStopNativeTracking(writeClose,reason){
  var st=__ohsidianNativeTrack;
  if(!st)return;
  st.running=false;
  try{cancelAnimationFrame(st.raf)}catch(e0){}
  if(st.ackTimer){try{clearTimeout(st.ackTimer)}catch(eT){}st.ackTimer=0}
  __ohsidianNativeTrack=null;
  ohsidianSetNativeHtmlHidden(st.el,false);
  if(writeClose){
    try{ohsidianWriteNativeRequest("close",st.el,st.p,st.id,null,reason||"")}catch(e1){}
  }
}
function ohsidianNativeCloseMarked(st){
  try{
    var remote=require("@electron/remote");
    var fs=require("fs");
    var nodePath=require("path");
    var file=nodePath.join(remote.app.getPath("userData"),"ohsidian-native-closed.json");
    if(!fs.existsSync(file))return false;
    var j=JSON.parse(fs.readFileSync(file,"utf8"));
    if(!(j&&j.ts&&st&&st.startedAt&&j.ts>=st.startedAt))return false;
    var id=st.id||{};
    // The close marker is a single shared file. A close in window A must not
    // stop the native player in window B, so require the identities that were
    // captured at open time to agree. Missing fields keep compatibility with
    // markers written by older builds.
    if(j.xcomponentId&&id.xcomponentId&&j.xcomponentId!==id.xcomponentId)return false;
    if(j.windowId&&id.windowId&&(j.windowId+""!==id.windowId+""))return false;
    return true;
  }catch(e){return false}
}
function ohsidianNativeRectEqual(a,b){
  if(!a||!b)return false;
  if(Math.abs(a.left-b.left)>0.35||Math.abs(a.top-b.top)>0.35)return false;
  if(Math.abs(a.width-b.width)>0.35||Math.abs(a.height-b.height)>0.35)return false;
  var ar=a.region||{},br=b.region||{};
  if(Math.abs((ar.left||0)-(br.left||0))>0.35||Math.abs((ar.top||0)-(br.top||0))>0.35)return false;
  if(Math.abs((ar.width||0)-(br.width||0))>0.35||Math.abs((ar.height||0)-(br.height||0))>0.35)return false;
  return true;
}
function ohsidianStartNativeTracking(el,srcPath,identity,seq){
  ohsidianStopNativeTracking(false);
  var st={el:el,p:srcPath,id:identity,running:true,raf:0,last:0,lastRect:null,hidden:false,
    startedAt:Date.now(),lastCloseCheck:0,lastThemeAt:0,seq:seq||0,opened:false,ackTries:0,ackTimer:0,
    writeFails:0};
  __ohsidianNativeTrack=st;
  var loop=function(){
    if(!st.running)return;
    try{
      if(!el.isConnected){ohsidianStopNativeTracking(true,"detached");return}
      if(ohsidianNativeKeyboard()>0){ohsidianStopNativeTracking(true,"keyboard");return}
      if(ohsidianNativeOccluded()){
        ohsidianStopNativeTracking(true,"occluded");return;
      }
      var now=Date.now();
      if(now-st.lastCloseCheck>400){
        st.lastCloseCheck=now;
        if(ohsidianNativeCloseMarked(st)){
          ohsidianStopNativeTracking(false);
          return;
        }
      }
      var g=ohsidianNativeGeometry(el);
      if(!g){
        // Completely outside the allowed region: release the surface instead
        // of leaving a stale frame over the header/toolbar.
        if(st.lastRect!==null){
          if(ohsidianWriteNativeRequest("close",el,srcPath,st.id,null,"offscreen")){
            st.lastRect=null;
            st.writeFails=0;
          }else{
            st.writeFails++;
          }
        }
        st.hidden=true;
      }else if(st.hidden){
        if(__ohsidianNativeIpcReady||now-st.last>=40){
          if(ohsidianWriteNativeRequest("open",el,srcPath,st.id,g)){
            st.hidden=false;
            st.lastRect=g;
            st.last=now;
            st.writeFails=0;
          }else{
            st.writeFails++;
          }
        }
      }else if(!st.opened){
        /* Hold heartbeats until ArkTS acknowledges the open. Writing 'rect' now
           races the un-acked 'open' on the file channel (one shared JSON file),
           so the open is overwritten and the overlay never appears - the
           "close reason=noack" failure. */
      }else if(!st.lastRect||!ohsidianNativeRectEqual(st.lastRect,g)){
        // IPC can carry every display frame; the file fallback stays at 40ms
        // so a degraded path does not hammer the disk.
        if(__ohsidianNativeIpcReady||now-st.last>=40){
          if(ohsidianWriteNativeRequest("rect",el,srcPath,st.id,g)){
            st.lastRect=g;
            st.last=now;
            st.writeFails=0;
          }else{
            st.writeFails++;
          }
        }
      }else if(st.opened&&now-st.lastThemeAt>=1200){
        // Geometry is stable, but the user may have switched theme. A rect
        // request is also the only carrier of the theme payload; send a
        // low-rate heartbeat so CSS variables reach the native controls.
        if(ohsidianWriteNativeRequest("rect",el,srcPath,st.id,g)){
          st.lastThemeAt=now;
          st.writeFails=0;
        }else{
          st.writeFails++;
        }
      }
      if(st.writeFails>6){
        // A permanently failing request channel would otherwise leave a stale
        // native frame over the page with no recovery.
        ohsidianStopNativeTracking(true,"writefail");
        return;
      }
      st.raf=requestAnimationFrame(loop);
    }catch(e){
      ohsidianStopNativeTracking(true,"loop");
    }
  };
  st.raf=requestAnimationFrame(loop);
}
function ohsidianOpenNativePlayer(el,srcPath){
  if(!ohsidianNativeVideoEnabled())return;
  try{
    if(!srcPath)return;
    if(!el||!el.isConnected)return;
    try{
      var ae=document.activeElement;
      if(ae&&ae!==document.body&&(ae.isContentEditable||/^(INPUT|TEXTAREA)$/.test(ae.tagName||""))){
        ae.blur();
      }
    }catch(eB){}
    var g=ohsidianNativeGeometry(el);
    if(!g){
      var retries=el.__ohsidianOpenRetry||0;
      if(retries<2){
        el.__ohsidianOpenRetry=retries+1;
        try{el.scrollIntoView({block:"center",inline:"nearest"})}catch(eS){}
        setTimeout(function(){
          try{ohsidianOpenNativePlayer(el,srcPath)}catch(eR){}
        },220);
      }
      return;
    }
    el.__ohsidianOpenRetry=0;
    ohsidianEnsureNativeShell(el,srcPath);
    // Capture the window identity once, at open time. Recomputing it on every
    // rect would follow focusedWindow and make a background window's tracker
    // target whichever window was focused last.
    var identity={windowId:ohsidianNativeWindowKey(),xcomponentId:ohsidianNativeXComponentId()};
    if(!ohsidianWriteNativeRequest("open",el,srcPath,identity,g))return;
    var openSeq=__ohsidianNativeVideoSeq;
    ohsidianNativeIpcEnsure();
    // Do not pause/mute/hide the HTML until ArkTS acknowledges that it
    // accepted this exact request. Otherwise an identity/port mismatch leaves
    // a black rectangle with no fallback.
    ohsidianStartNativeTracking(el,srcPath,identity,openSeq);
    ohsidianWaitNativeOpen(__ohsidianNativeTrack);
  }catch(e){}
}
/* Capture-phase delegate: the button itself may be re-created by Obsidian's
   renderer, and a lost per-node click listener was the "sometimes no
   response" failure mode. */
document.addEventListener("click", function(ev){
  try{
    var t=ev.target;
    var btn=t&&t.closest?t.closest(".ohsidian-native-shell"):null;
    if(!btn)return;
    ev.preventDefault();
    ev.stopPropagation();
    var el=btn.__ohsidianNativeVideo;
    var p=btn.__ohsidianNativePath;
    if(!el){
      var host=btn.closest?btn.closest(".internal-embed"):null;
      if(host&&host.querySelector)el=host.querySelector("video");
    }
    if(el&&!el.isConnected){
      var liveHost=btn.closest?btn.closest(".internal-embed"):null;
      var liveVideo=liveHost&&liveHost.querySelector?liveHost.querySelector("video"):null;
      if(liveVideo)el=liveVideo;
    }
    if(el&&!p)p=el.__ohsidianSrc||ohsidianResolveMediaPath(el);
    if(el&&p)ohsidianOpenNativePlayer(el,p);
  }catch(e){}
}, true);
/* Settings toggle: disabling the overlay must tear down whatever is open. */
function ohsidianApplyVideoOverlayPref(){
  try{
    if(!ohsidianNativeVideoEnabled()){
      try{ohsidianStopNativeTracking(true,"overlay-off")}catch(eS){}
      try{
        var shells=document.querySelectorAll(".ohsidian-native-shell");
        for(var i=0;i<shells.length;i++){
          var sh=shells[i];
          var vid=sh.__ohsidianNativeVideo||null;
          if(vid){try{ohsidianSetNativeHtmlHidden(vid,false)}catch(eH){}}
          try{sh.remove()}catch(eR){}
        }
      }catch(eQ){}
      return;
    }
    ohsidianScheduleNativeScan();
  }catch(e){
  }
}

/* Re-attach the persistent entry after Obsidian replaces the embed DOM. */
var __ohsidianNativeScanTimer=0;
function ohsidianScanNativeButtons(){
  if(!ohsidianNativeVideoEnabled())return;
  try{
    var list=document.querySelectorAll("video");
    for(var i=0;i<list.length;i++){
      var v=list[i];
      var src=v.__ohsidianSrc||ohsidianResolveMediaPath(v);
      if(!src)continue;
      if(v.__ohsidianSrc){ohsidianEnsureNativeShell(v,src);continue}
      // Fresh embed: only HEVC needs an entry. An H.264 video must keep the
      // stock <video> look, so the codec probe decides before any DOM is added.
      try{
        if(ohsidianCodecOf(src)==="hevc")ohsidianEnsureNativeShell(v,src);
      }catch(eC){}
    }
  }catch(e){}
}
function ohsidianScheduleNativeScan(){
  try{
    clearTimeout(__ohsidianNativeScanTimer);
    __ohsidianNativeScanTimer=setTimeout(ohsidianScanNativeButtons,120);
  }catch(e){}
}
try{
  if(typeof MutationObserver!=="undefined"&&document.body){
    var __ohsidianNativeObserver=new MutationObserver(function(records){
      for(var i=0;i<records.length;i++){
        var added=records[i].addedNodes||[];
        for(var j=0;j<added.length;j++){
          var n=added[j];
          if(n&&n.nodeType===1&&(n.tagName==="VIDEO"||(n.querySelector&&n.querySelector("video")))){
            ohsidianScheduleNativeScan();
            return;
          }
        }
      }
    });
    __ohsidianNativeObserver.observe(document.body,{childList:true,subtree:true});
  }
}catch(e){}
/* Wake the receiver once at startup so its 200ms fallback poll can stop. If
   the port file is not published yet, focus/open retries establish it. */
try{setTimeout(function(){try{ohsidianNativeIpcEnsure()}catch(e){}},900)}catch(e){}
try{
  window.addEventListener("focus",function(){
    try{ohsidianNativeIpcEnsure()}catch(e){}
  });
}catch(e){}
/* Editing puts Obsidian's formatting toolbar above the IME. The native
   surface is always above web content, so close it on the first editable
   focus instead of waiting for the keyboard-height update.
   A focus event alone is not proof of a user gesture: mounting/unmounting the
   native XComponent makes ArkUI move window focus, Chromium then re-focuses
   the last editable node and we would close the player that the user just
   tapped ("tap once and the video closes"). Only a focus that follows a real
   pointer/touch on the page counts. */
var __ohsidianPagePointerAt=0;
document.addEventListener("pointerdown",function(){__ohsidianPagePointerAt=Date.now()},true);
document.addEventListener("touchstart",function(){__ohsidianPagePointerAt=Date.now()},true);
document.addEventListener("focusin", function(ev){
  try{
    if(!__ohsidianNativeTrack)return;
    var t=ev.target;
    if(!t)return;
    var tag=(t.tagName||"").toUpperCase();
    if(!(t.isContentEditable||tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT"))return;
    if(Date.now()-(__ohsidianPagePointerAt||0)>1000)return;
    ohsidianStopNativeTracking(true,"focus");
  }catch(e){}
}, true);
function ohsidianOfferSystemPlayer(el){
  try{
    var p=ohsidianResolveMediaPath(el);
    var openFn=null;
    var nativeFn=null;
    var isVideo=!!(el&&el.tagName&&el.tagName.toUpperCase()==="VIDEO");
    if(p&&isVideo){
      try{ohsidianEnsureNativeShell(el,p)}catch(eB){}
      // B route owns the video failure UX now. Only suppress the Notice when
      // the persistent entry is actually present; if button creation failed,
      // keep the Notice (and its "open built-in player" button) as fallback.
      if(el&&el.__ohsidianNativeBtn&&ohsidianNativeVisible(el.__ohsidianNativeBtn))return;
      nativeFn=function(){try{ohsidianOpenNativePlayer(el,p)}catch(eN){}}
    }
    // The 5-notice cap protects against Notice spam; it must NOT be consumed
    // before the persistent video entry is created, or the 6th HEVC video
    // would have neither a button nor a Notice.
    if(__ohsidianMediaNotices>=5)return;
    if(p){
      try{
        var remote=require("@electron/remote");
        if(remote&&remote.shell&&typeof remote.shell.openPath==="function"){
          openFn=function(){try{remote.shell.openPath(p)}catch(e1){}};
        }
      }catch(eR){}
    }
    var zh=true;
    try{var l=localStorage.getItem("language");if(l&&/^en/i.test(l))zh=false}catch(eL){}
    var msg=zh
      ?"OHSidian: 此视频/音频编码可能不受支持(常见于 HEVC/H.265 录制,内置解码器不含专有格式)。建议转码为 H.264/MP4 后重新插入。"
      :"OHSidian: This media codec is likely unsupported (HEVC/H.265 recordings; the bundled decoder ships no proprietary codecs). Transcode to H.264/MP4 and re-embed.";
    var n=new Notice(msg,(nativeFn||openFn)?12000:6000);
    if(!n)return;
    __ohsidianMediaNotices++;
    if(nativeFn&&n&&n.noticeEl){
      var nbtn=document.createElement("button");
      nbtn.className="mod-cta";
      nbtn.textContent=zh?"用内置播放器打开（HEVC）":"Open in built-in player (HEVC)";
      nbtn.style.marginTop="6px";
      nbtn.addEventListener("click",function(){try{nativeFn()}catch(eN){}try{n.hide()}catch(eH){}});
      n.noticeEl.appendChild(nbtn);
    }
    if(openFn&&n&&n.noticeEl){
      var btn=document.createElement("button");
      btn.className="mod-cta";
      btn.textContent=zh?"用系统播放器打开":"Open with system player";
      btn.style.marginTop="6px";
      btn.addEventListener("click",function(){try{openFn()}catch(e2){}try{n.hide()}catch(e3){}});
      n.noticeEl.appendChild(btn);
    }
  }catch(e){}
}
document.addEventListener("error",function(ev){
  try{
    var el=ev.target;
    if(!el||!el.tagName)return;
    var tag=el.tagName.toUpperCase();
    if(tag!=="VIDEO"&&tag!=="AUDIO")return;
    var code=el.error?el.error.code:0;
    if(code!==3&&code!==4)return;
    if(el.__ohsidianMediaNoticed)return;
    el.__ohsidianMediaNoticed=true;
    ohsidianOfferSystemPlayer(el);
  }catch(e){}
},true);
/* Round 95c, device-log follow-up: with the platform codec bridge engaged
   the engine's decoder init can HANG instead of reporting failure - the
   element keeps "playing" muted with zero decoded frames and NEVER fires
   an error event (hilog: OH_VideoDecoder_Configure invalid argument,
   then ~10s of MutePlaying). The error listener above can therefore stay
   silent for exactly the case it was built for. Watch local media after
   metadata: 8s with metadata but no decoded frame (video: no videoWidth;
   audio: readyState below HAVE_CURRENT_DATA) means the pipeline is hung -
   fire the same guidance. Remote/buffering cases are filtered by the
   internal-embed/file-source restriction and the 8s window. */
/* A paused local audio/video with only metadata is not a decoder hang. The 8s
   watcher must only judge media that the user/autoplay actually tried to play;
   otherwise every "preload=metadata" MP3 gets a false "unsupported" Notice. */
document.addEventListener("play",function(ev){
  try{
    var el=ev.target;
    if(el&&el.tagName&&/^(VIDEO|AUDIO)$/.test(el.tagName.toUpperCase())){
      el.__ohsidianPlayAttempted=true;
    }
  }catch(e){}
},true);
document.addEventListener("loadedmetadata",function(ev){
  try{
    var el=ev.target;
    if(!el||!el.tagName)return;
    var tag=el.tagName.toUpperCase();
    if(tag!=="VIDEO"&&tag!=="AUDIO")return;
    if(el.__ohsidianWatched)return;
    var local=!!(el.closest&&el.closest(".internal-embed"));
    var src=(el.currentSrc||el.src||"");
    if(src.indexOf("file://")===0)local=true;
    if(!local)return;
    el.__ohsidianWatched=true;
    // The persistent entry must exist before the user presses play; otherwise
    // a paused (preload=metadata) HEVC embed has neither an entry nor a Notice
    // now that the 8s watcher correctly ignores untouched paused media.
    if(tag==="VIDEO"){
      try{
        var nativePath=ohsidianResolveMediaPath(el);
        // No canPlayType gate: this engine answers optimistically for hvc1 and
        // then fails to decode, which silently dropped the poster ("even the
        // pre-entry preview disappeared"). Unknown codec waits for the
        // error/hang watcher, so an H.264 embed never gets an extra layer.
        if(nativePath&&ohsidianCodecOf(nativePath)==="hevc"){
          ohsidianEnsureNativeShell(el,nativePath);
        }
      }catch(eBtn){}
    }
    setTimeout(function(){
      try{
        if(!el.isConnected||el.error||el.__ohsidianMediaNoticed)return;
        if(el.paused&&!(el.currentTime>0)&&!el.__ohsidianPlayAttempted)return;
        var hasFrame=(el.tagName.toUpperCase()==="VIDEO")?(el.videoWidth>0):(el.readyState>=2);
        if(hasFrame)return;
        if(el.readyState<1)return; /* metadata not even there - not the hang shape */
        el.__ohsidianMediaNoticed=true;
        ohsidianOfferSystemPlayer(el);
      }catch(e){}
    },8000);
  }catch(e){}
},true);
/* Back-press consumer (round 96; ladder round 104; root exit round 105).
   The @Entry pages (Index/WindowNode) consume the system back gesture in
   onBackPress (previously the gesture DESTROYED the hosting ability - the
   reported "侧划直接退出") and publish cfg.backPress={seq,ts,windowId} into
   the mode file. Ladder, highest first (ordered the way mobile Obsidian's
   own back button behaves): close the top overlay with a synthetic Escape
   -> close the mobile tab switcher -> close the mobile drawer / sidebar ->
   Obsidian navigate-back -> report "nothing was consumed".
   Round 105 (user decision): that last case is no longer silent. The ack
   rides the same mode file (cfg.backAck={seq,handled}) and carries the
   verdict of THIS seq only, so a stale ack can never fire; the ArkTS page
   waits ~350ms for it and, when the renderer consumed nothing while in
   touch mode, tears the ability down (terminateSelf) - back at the ROOT
   exits the app like every native HarmonyOS app, which is what round 104
   left as the residual "no response".
   Identity: touch mode trusts the single visible window (the same rule
   focusedEntry() uses for the keyboard and the safe area); desktop/PC mode
   keeps the document.hasFocus() guard because several windows are visible
   and only the focused one may act. Round 104 moved the seq advance AFTER
   that gate - it used to run before, so one false focus reading dropped
   that gesture permanently.
   Notes: synthetic KeyboardEvent cannot carry keyCode (init dict ignored,
   reads back 0) - Obsidian's Scope/Modal Escape handling matches on key,
   so the event is dispatched ON the overlay element itself, which reaches
   container-scoped AND document/window-scoped listeners through the
   bubble path. lastBackSeq seeds from the file ONCE at boot (not lazily -
   a lazy seed would swallow the first gesture when the field is absent)
   so a stale entry left by a previous session never fires a phantom back;
   the ArkTS writer is monotonic against the published file, so seq keeps
   rising across restarts. Root detection reads leaf history, NOT
   view.navigation truthiness: app:go-back's checkCallback only requires a
   navigation object, and History.go(-1) with an empty backHistory neither
   loops nor navigates (it returns once n===t). */
var lastBackSeq=(function(){try{var b=(readMode()||{}).backPress;return (b&&typeof b.seq==="number")?b.seq:0}catch(e){return 0}})();
/* Publish the verdict for this gesture. NOTE: "both sides write atomically"
   does NOT make this read-modify-write safe - atomic rename only prevents a
   torn single write, while a stale snapshot still rolls back fields the ArkTS
   side published in between (keyboard height, insets, focused window: the
   toolbar is positioned from them). Hence patchModeFile, which re-reads and
   merges only our own fields. */
function ackBackPress(seq,handled){
  try{
    patchModeFile({backAck:{seq:seq,handled:!!handled,ts:Date.now()}});
  }catch(e){}
}
/* One pass of the ladder; returns true when the app consumed the gesture. */
function backLadder(touch){
  /* Audit 2026-12: an open select/color layer must close before the modal it
     was opened from - document order would hand Escape to the modal that was
     appended first and leave the layer behind. */
  if(ohsidianPopupMenu){ohsidianPopupClose();return true}
  /* .lightbox = the image/media viewer (lightbox-bg/-content/-media are its
     children); it pushes a handler on the same mobile back stack as a modal,
     so it belongs in the overlay rung. Leaving it out both skipped the close
     and, since round 105, mis-reported "nothing consumed" (the page would
     have exited with the viewer open). */
  var overlay=document.querySelector('.modal-container,.modal-bg,.suggestion-container,.menu,.prompt,.lightbox');
  if(overlay){
    try{
      var e={key:'Escape',code:'Escape',bubbles:true,cancelable:true};
      var t=(overlay.querySelector&&overlay.querySelector("input,textarea"))||overlay;
      t.dispatchEvent(new KeyboardEvent('keydown',e));
      t.dispatchEvent(new KeyboardEvent('keyup',e));
    }catch(e1){}
    return true;
  }
  /* Round 104: the mobile tab switcher is a transient fullscreen overlay
     (isVisible, detached on hide). It was not in the modal selectors either,
     so back fell through to app:go-back and the switcher stayed open. */
  var sw=window.app&&window.app.mobileTabSwitcher;
  if(sw&&sw.isVisible===true){
    try{if(typeof sw.hide==="function")sw.hide();else if(typeof sw.close==="function")sw.close()}catch(eS){}
    return true;
  }
  /* Round 104: the mobile drawer / sidebar. Its open state is the workspace
     container class is-<side>-sidedock-open (SideDock and the mobile Drawer
     add it in expand()/onExpand(); collapse()/onCollapse() remove it). The
     modal selectors never matched it, so back fell through to app:go-back,
     and History.go(-1) with an empty backHistory is a silent no-op: the
     reported "侧滑完全没反应". Desktop adds this class at construction (both
     sidebars start expanded), so this branch is touch-only. */
  var ws=window.app&&window.app.workspace;
  if(touch&&ws&&ws.containerEl&&ws.containerEl.classList){
    try{
      var cl=ws.containerEl.classList;
      if(cl.contains("is-left-sidedock-open")&&ws.leftSplit&&typeof ws.leftSplit.collapse==="function"&&ws.leftSplit.collapsed!==true){ws.leftSplit.collapse();return true}
      if(cl.contains("is-right-sidedock-open")&&ws.rightSplit&&typeof ws.rightSplit.collapse==="function"&&ws.rightSplit.collapsed!==true){ws.rightSplit.collapse();return true}
    }catch(eD){}
  }
  var cmds=window.app&&window.app.commands&&window.app.commands.commands;
  if(cmds&&window.app.commands.executeCommandById){
    var id=cmds["app:go-back"]?"app:go-back":"";
    if(!id){var ks=Object.keys(cmds);for(var i=0;i<ks.length;i++){if(/go-back|navigate-back/.test(ks[i])){id=ks[i];break}}}
    if(id){
      /* Round 105: decide "did that navigate?" BEFORE executing - leaf
         history is the only truthful signal (the command itself reports
         success as long as a navigation object exists). */
      var canBack=false;
      try{
        var leaf=ws&&ws.activeLeaf;
        var hist=leaf&&(leaf.history||(leaf.view&&leaf.view.navigation));
        canBack=!!(hist&&hist.backHistory&&hist.backHistory.length>0);
      }catch(eH){}
      try{window.app.commands.executeCommandById(id)}catch(e2){}
      return canBack;
    }
  }
  return false;
}
function applyBackPress(){
  try{
    var cfg=readMode();if(!cfg)return;
    var bp=cfg.backPress;
    if(!bp||typeof bp.seq!=="number")return;
    if(bp.seq<=lastBackSeq)return;
    var touch=false;
    try{touch=resolveWant(cfg)===true}catch(e0){}
    if(!touch){try{if(!document.hasFocus())return}catch(eF){}}
    lastBackSeq=bp.seq;
    var handled=false;
    try{handled=backLadder(touch)===true}catch(eL){}
    ackBackPress(bp.seq,handled);
  }catch(e){}
}
/* Delete-dialog destination note, called from the patched dialog site
   (see APP_BODY_PATCHES). Reflects where the trash hook will actually put
   the file: the relocated Documents trash when cfg.documentsDir is
   granted, the hidden in-vault .trash otherwise - both auto-purged after
   30 days. Language follows Obsidian's localStorage language setting
   (zh default on this port); null falls back to the stock notice. */
window.__ohsidianTrashNote=function(){
  try{
    var cfg=readMode();
    var docs=documentsDirPath(cfg);
    var v=window.app&&window.app.vault;
    var name=(v&&typeof v.getName==="function"&&v.getName())||"vault";
    var lang="zh";
    try{var l=localStorage.getItem("language");if(l&&/^en/i.test(l))lang="en"}catch(eL){}
    if(docs)return "zh"===lang
      ?"文件将优先移至 文档/OHSidianTrash/"+name+"/（30 天后自动清除）；若文档回收站不可用会回退到仓库内 .trash，并提示实际去向。"
      :"Moved to Documents/OHSidianTrash/"+name+"/ when available (auto-purged after 30 days); otherwise falls back to the vault's hidden .trash with a notice.";
    return "zh"===lang
      ?"未授权文档目录：文件将移至仓库内 .trash（文件管理不可见），30 天后自动清除。"
      :"Documents permission not granted: moved to the vault's hidden .trash; auto-purged after 30 days.";
  }catch(e){return null}
};
/* Deletion safety net + trash relocation. vault.trash(file, system) dispatches to
   adapter.trashSystem (engine bridge; HarmonyOS has no recycle-bin API for
   apps, so it may fail silently or unlink the file outright) or to
   adapter.trashLocal (pure-JS: mkdir .trash + rename, works everywhere).
   Force the local branch and make getConfig("trashOption") report "local"
   so Obsidian's own delete dialog labels the action correctly.
   OHSidian additionally RELOCATES the local trash into the user-visible
   Documents dir (<cfg.documentsDir>/OHSidianTrash/<vault>/<relPath>): a
   vault-local ".trash" is a dot-folder that 文件管理 never shows. Only the
   fs move is replaced - vault.trash still owns the index update, and any
   failure falls back to the stock trashLocal. */
function hookTrash(){
  try{
    var v=window.app&&window.app.vault;
    if(!v||v.__ohsidianTrashHook)return;
    if(typeof v.trash!=="function")return;
    v.__ohsidianTrashHook=true;
    var origTrash=v.trash;
    v.trash=function(file,system){
      try{return origTrash.call(this,file,false)}
      catch(e){return origTrash.call(this,file,system)}
    };
    /* Redirect the LOCAL trash into Documents. trashLocal receives a
       vault-relative path and must resolve only after the file has moved
       (vault.trash updates its index once the promise resolves).

       Data-safety rewrite (2026-10-19):
       - the Documents move falls back to copyTree+remove when rename fails
         (EXDEV: a sandbox vault and /storage/Users/.../Documents are different
         mounts), instead of silently leaving the file in the hidden .trash;
       - the vault-local fallback is performed HERE too (not by the stock
         trashLocal), so EVERY moved file gets a deletion timestamp - the
         purge used the original content mtime otherwise and could unlink a
         just-deleted old note on the next launch;
       - an owner marker is written so the purge only cleans trashes that this
         feature created (never a user/plugin .trash). */
    var ad=v.adapter;
    if(!ad||typeof ad.trashLocal!=="function"||ad.__ohsidianTrashRelocate)return;
    ad.__ohsidianTrashRelocate=true;
    var origLocal=ad.trashLocal;
    var pathMod=require("path"),fsMod=require("fs");
    var metaSuffix=".ohsidian-trash-meta.json";
    var ownerFile=".ohsidian-trash-owner.json";
    var ownerStamp=function(root){
      try{
        var marker=pathMod.join(root,ownerFile);
        if(!fsMod.existsSync(marker)){
          fsMod.writeFileSync(marker,JSON.stringify({owner:"OHSidian",createdAt:Date.now()}),"utf8");
        }
      }catch(eO){}
    };
    var stampOne=function(p){
      try{var now=new Date();fsMod.utimesSync(p,now,now);return}
      catch(eU){
        try{fsMod.writeFileSync(p+metaSuffix,JSON.stringify({deletedAt:Date.now()}),"utf8")}catch(eM){}
      }
    };
    var stampTree=function(p,depth){
      if(depth>64)return;
      try{
        var st=fsMod.lstatSync(p);
        if(st.isDirectory()&&!st.isSymbolicLink()){
          var names=[];try{names=fsMod.readdirSync(p)}catch(eR){names=[]}
          for(var i=0;i<names.length;i++)stampTree(pathMod.join(p,names[i]),depth+1);
          stampOne(p);
        }else if(!st.isSymbolicLink()){
          stampOne(p);
        }
      }catch(eS){}
    };
    var uniqueDest=function(dir,name){
      var ext=pathMod.extname(name),stem=pathMod.basename(name,ext);
      var dest=pathMod.join(dir,name);
      for(var n=2;fsMod.existsSync(dest);n++){
        dest=pathMod.join(dir,stem+" ("+n+")"+ext);
      }
      return dest;
    };
    var removeTreeSync=function(p,depth){
      if(depth>64)return;
      var st;try{st=fsMod.lstatSync(p)}catch(eL){return}
      if(st.isDirectory()&&!st.isSymbolicLink()){
        var names=[];try{names=fsMod.readdirSync(p)}catch(eR){names=[]}
        for(var i=0;i<names.length;i++)removeTreeSync(pathMod.join(p,names[i]),depth+1);
        try{fsMod.rmdirSync(p)}catch(eD){}
      }else{
        try{fsMod.unlinkSync(p)}catch(eU){}
      }
    };
    var copyTreeSync=function(s,d,depth){
      if(depth>64)throw new Error("trash move: nesting too deep");
      var st=fsMod.lstatSync(s);
      if(st.isSymbolicLink()){
        /* Preserve the link itself instead of silently dropping it; if the
           platform cannot create one, throw so the caller falls back to the
           same-filesystem rename (which keeps the link). */
        var linkTarget=fsMod.readlinkSync(s);
        fsMod.symlinkSync(linkTarget,d);
        return;
      }
      if(st.isDirectory()){
        fsMod.mkdirSync(d,{recursive:true});
        var names=fsMod.readdirSync(s);
        for(var i=0;i<names.length;i++){
          copyTreeSync(pathMod.join(s,names[i]),pathMod.join(d,names[i]),depth+1);
        }
      }else{
        fsMod.copyFileSync(s,d);
        try{fsMod.utimesSync(d,st.atime,st.mtime)}catch(eT){}
      }
    };
    var moveSync=function(src,dest){
      try{fsMod.renameSync(src,dest);return true}
      catch(eR){
        try{
          var st=fsMod.lstatSync(src);
          if(st.isDirectory()&&!st.isSymbolicLink()){copyTreeSync(src,dest,0);removeTreeSync(src,0)}
          else if(st.isSymbolicLink()){return false}
          else{fsMod.copyFileSync(src,dest);fsMod.unlinkSync(src)}
          return true;
        }catch(eC){
          try{console.warn("[OHSidian] trash cross-device move failed:",eC&&eC.message||eC)}catch(eW){}
          try{removeTreeSync(dest,0)}catch(eX){}
          return false;
        }
      }
    };
    var reconcile=function(rel){
      try{
        if(typeof ad.reconcileInternalFile==="function")return ad.reconcileInternalFile(rel);
      }catch(eRc){}
      return Promise.resolve();
    };
    var stampFallbackEntry=function(relText,baseResolved){
      try{
        var dir=pathMod.join(baseResolved,".trash",pathMod.dirname(relText));
        var targetName=pathMod.basename(relText);
        var names=fsMod.readdirSync(dir);
        for(var i=0;i<names.length;i++){
          var nm=names[i];
          var looksSame=(nm===targetName||nm.indexOf(targetName+" ")===0||nm.indexOf(targetName+".")===0);
          if(!looksSame)continue;
          var fp=pathMod.join(dir,nm);
          var st=fsMod.lstatSync(fp);
          /* Only stamp entries this delete just produced (engine naming may
             differ on collisions). */
          if(Date.now()-(st.ctimeMs||0)<120000)stampTree(fp,0);
        }
      }catch(eS){}
    };
    var localFallback=function(rel,baseResolved){
      var relText=typeof rel==="string"?rel.trim():"";
      /* OHS-004 (source audit 2026-12-13): a SYNCHRONOUS throw from the stock
         trashLocal means the file was NOT deleted. The old code returned a
         resolved promise here, so vault.trash marked the delete as done (index
         updated, file still on disk, note reappearing after a rescan) - a
         failure dressed up as success. Reject instead. */
      var res=__ohsidianCallOrReject(function(){return origLocal.call(ad,rel)},
        "[OHSidian] 系统回收站操作失败");
      if(relText&&baseResolved)try{stampFallbackEntry(relText,baseResolved)}catch(eS){}
      return res.then(function(v){
        if(relText&&baseResolved)try{stampFallbackEntry(relText,baseResolved)}catch(eS){}
        return v;
      });
    };
    ad.trashLocal=function(rel){
      try{
        var base=typeof ad.getBasePath==="function"?ad.getBasePath():(ad.basePath||"");
        var relText=typeof rel==="string"?rel.trim():"";
        if(!base||!relText){
          try{console.warn("[OHSidian] trash relocate refused empty path:",rel)}catch(eW0){}
          return Promise.reject(new Error("OHSidian 回收站：拒绝删除（空路径）"));
        }
        var baseResolved=pathMod.resolve(base);
        if(!fsMod.existsSync(baseResolved))return localFallback(rel,baseResolved);
        /* S2 + OHS-002 (source audit 2026-12-13): the textual prefix check was
           NOT enough. path.resolve only normalizes the STRING; it cannot see an
           intermediate directory symlink, so a vault-internal "linked-dir"
           pointing outside passed the check and the move relocated a file from
           OUTSIDE the vault. __ohsidianConfinePath resolves the real parent
           path and fails closed. A refusal is a REJECTED delete, never a
           silent success (audit §2.8). */
        var confine=__ohsidianConfinePath(base,relText,fsMod,pathMod);
        if(!confine.ok){
          try{console.warn("[OHSidian] trash relocate refused path:",rel,confine.reason)}catch(eW){}
          var why=confine.reason==="real-escape"
            ? "路径经符号链接指向仓库外部"
            : (confine.reason==="text-escape" ? "路径越出仓库范围"
              : "无法确认真实路径（"+confine.reason+"）");
          return Promise.reject(new Error("OHSidian 回收站：拒绝删除（"+why+"）"));
        }
        var src=confine.src;
        if(!fsMod.existsSync(src))return localFallback(rel,baseResolved);
        var docs=documentsDirPath(readMode());
        if(docs){
          var name=(typeof v.getName==="function"&&v.getName())||pathMod.basename(base);
          name=String(name).replace(/[\\\/:*?\"<>|]/g,"_").replace(/^\.+$/,"_")||"vault";
          var trashRoot=pathMod.resolve(docs,"OHSidianTrash");
          var targetRoot=pathMod.resolve(trashRoot,name);
          var destDir=pathMod.join(targetRoot,pathMod.dirname(relText));
          var resolvedDest=pathMod.resolve(destDir);
          if(resolvedDest!==targetRoot&&resolvedDest.indexOf(targetRoot+pathMod.sep)!==0){
            try{console.warn("[OHSidian] trash relocate refused escaping path:",rel)}catch(eW2){}
            return Promise.resolve();
          }
          try{
            fsMod.mkdirSync(destDir,{recursive:true});
            /* Symmetric OHS-002 guard: a symlink planted inside OUR trash root
               must not redirect the move outside it either. Fail closed. */
            var trashReal=fsMod.realpathSync(targetRoot);
            var destReal=fsMod.realpathSync(destDir);
            if(!__ohsidianRealPathInside(trashReal,destReal,pathMod)){
              try{console.warn("[OHSidian] trash relocate refused dest (symlink):",destDir)}catch(eW4){}
              return Promise.reject(new Error(
                "OHSidian 回收站：拒绝删除（回收站目标目录经符号链接指向外部）"));
            }
            ownerStamp(trashRoot);
            var dest=uniqueDest(destDir,pathMod.basename(src));
            if(moveSync(src,dest)){
              stampTree(dest,0);
              return reconcile(rel);
            }
          }catch(eDoc){
            try{console.warn("[OHSidian] trash relocate to Documents failed:",eDoc&&eDoc.message||eDoc)}catch(eW3){}
          }
        }
        var localRoot=pathMod.join(baseResolved,".trash");
        var localDir=pathMod.join(localRoot,pathMod.dirname(relText));
        fsMod.mkdirSync(localDir,{recursive:true});
        try{
          var localReal=fsMod.realpathSync(localRoot);
          var localDirReal=fsMod.realpathSync(localDir);
          if(!__ohsidianRealPathInside(localReal,localDirReal,pathMod)){
            try{console.warn("[OHSidian] trash relocate refused local dest (symlink):",localDir)}catch(eW5){}
            return Promise.reject(new Error(
              "OHSidian 回收站：拒绝删除（仓库内 .trash 目录经符号链接指向外部）"));
          }
        }catch(eLocalReal){
          return Promise.reject(new Error("OHSidian 回收站：拒绝删除（无法确认真实路径）"));
        }
        ownerStamp(localRoot);
        var localDest=uniqueDest(localDir,pathMod.basename(src));
        if(moveSync(src,localDest)){
          stampTree(localDest,0);
          if(docs){
            try{new Notice("OHSidian: 文档回收站不可用，文件已移至仓库内隐藏 .trash（30 天内可恢复）")}catch(eN){}
          }
          return reconcile(rel);
        }
        return localFallback(rel,baseResolved);
      }catch(e){
        try{console.warn("[OHSidian] trash relocate failed, local fallback:",e&&e.message||e)}catch(e2){}
        return localFallback(rel,baseResolved);
      }
    };
    if(typeof v.getConfig==="function"){
      var origGetConfig=v.getConfig;
      v.getConfig=function(key){
        if(key==="trashOption")return "local";
        return origGetConfig.apply(this,arguments);
      };
    }
  }catch(e){}
}
/* Stock Obsidian keeps TWO separate workspace layouts:
   .obsidian/workspace.json (desktop) and .obsidian/workspace-mobile.json
   (emulated mobile). Toggling EmulateMobile reloads into the OTHER file:
   loadLayout -> setLayout restores THAT file's leaf nodes, each markdown
   leaf carrying {state:{type:"markdown",state:{file}}} and re-opening the
   file stored there (view.setState reads state.file -> loadFile). So after
   a touch<->window switch the reopened article is whatever the other
   layout last had - the reported "the article changes when switching".
   lastOpenFiles alone is useless here: it is consulted only when the
   layout has NO main split. The fix walks the TARGET layout's leaf nodes
   and rewrites the markdown view of the leaf that is marked active (falls
   back to the first markdown leaf) to the file currently being read, so
   both modes reopen the same article while keeping their own layout
   structure. Leaves that reference the same file keep working; a missing
   target layout file leaves nothing to rewrite (first switch, layout will
   be built fresh and empty-main fallback opens lastOpenFiles[0], which we
   also set). */
/* BUG-001 guard. "The article follows the user" must never drag a MEDIA/binary
   file into a markdown leaf: Leaf.setViewState() resolves the view from
   state.type and never re-checks the extension, so a path written here is
   opened by MarkdownView/TextFileView and decoded as UTF-8 (a 334 MB video =>
   a minute-long freeze and a page full of replacement characters). A blacklist
   is used instead of a whitelist so exotic TEXT formats keep the old
   "article follows" behaviour. */
var OHSIDIAN_BINARY_EXT=",mp4,m4v,mkv,webm,ogv,ogm,mov,avi,wmv,flv,3gp,mpg,mpeg,m2ts,"+
  "mp3,m4a,aac,wav,flac,ogg,oga,opus,wma,aiff,"+
  "png,jpg,jpeg,gif,webp,bmp,tif,tiff,ico,heic,avif,svg,"+
  "pdf,epub,mobi,azw3,djvu,doc,docx,xls,xlsx,ppt,pptx,odt,ods,odp,rtf,"+
  "zip,rar,7z,gz,bz2,xz,iso,dmg,exe,msi,apk,hap,";
function ohsidianLeafAcceptsPath(p){
  try{
    var s=String(p||"");
    var i=s.lastIndexOf(".");
    if(i<0||i===s.length-1)return true;
    var ext=s.slice(i+1).toLowerCase();
    return OHSIDIAN_BINARY_EXT.indexOf(","+ext+",")<0;
  }catch(e){return true}
}
/* Writes the active path into a markdown leaf, or SCRUBS a stale binary path an
   older build already left there (the damage persists in workspace-mobile.json
   otherwise, so every touch-mode boot reopens the video as text). Returns true
   only when the layout actually changed. */
function ohsidianSetLeafFile(st,path){
  try{
    if(!st||typeof st.state!=="object"||st.state===null)return false;
    var cur=st.state.file;
    if(ohsidianLeafAcceptsPath(path)){
      if(cur===path)return false;
      st.state.file=path;
      return true;
    }
    if(typeof cur==="string"&&cur&&!ohsidianLeafAcceptsPath(cur)){
      try{delete st.state.file}catch(eD){st.state.file=null}
      try{console.warn("[OHSidian] dropped binary path from a markdown leaf:",cur)}catch(eL){}
      return true;
    }
    return false;
  }catch(e){return false}
}
/* Last line of defense for BUG-001. The damage that destroyed a ~182 MiB video
   was a text view saving its UTF-8 rendering back over the original bytes.
   Every guard above removes a known cause (extension filter on the layout
   write, scrub of stale paths, skip-save of non-text views); this one removes
   the CLASS: a write is refused when ALL of
     - the target has a media/binary extension (the blacklist above),
     - the file currently on disk is binary (a NUL byte within the first 64),
     - and the payload about to be written is text (not a single NUL byte).
   Legit saves never hit this: notes are not in the blacklist, and Obsidian
   never writes a media file as text. The write is skipped and reported, so the
   bytes on disk stay intact - a lost save is recoverable, a rewritten video
   is not. */
function ohsidianInstallWriteGuard(){
  try{
    var fsMod=require("fs");
    if(!fsMod||fsMod.__ohsidianWriteGuard)return false;
    var headIsBinary=function(p){
      try{
        var fd=fsMod.openSync(p,"r");
        try{
          var b=Buffer.alloc(64);
          var n=fsMod.readSync(fd,b,0,64,0);
          for(var i=0;i<n;i++){if(b[i]===0)return true}
          return false;
        }finally{
          try{fsMod.closeSync(fd)}catch(eC){}
        }
      }catch(e){return false}
    };
    var payloadIsText=function(data){
      try{
        var buf=null;
        if(Buffer.isBuffer(data))buf=data;
        else if(typeof data==="string")buf=Buffer.from(data,"utf8");
        else if(data instanceof Uint8Array)buf=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
        else return false;
        for(var i=0;i<buf.length;i++){if(buf[i]===0)return false}
        return true;
      }catch(e){return false}
    };
    var block=function(p){
      try{console.error("[OHSidian] blocked text write over binary file:",p)}catch(e){}
      try{new Notice("OHSidian: 已阻止把文本写进媒体文件（"+p+"），文件未被改动",9000)}catch(e2){}
    };
    var check=function(p,data){
      try{
        if(typeof p!=="string"||!p)return false;
        if(ohsidianLeafAcceptsPath(p))return false;
        if(!payloadIsText(data))return false;
        if(!headIsBinary(p))return false;
        block(p);
        return true;
      }catch(e){return false}
    };
    /* Overwrite insurance (BUG-001). The write guard above only catches the
       "text over binary" signature; this one covers every OTHER way a binary
       file could be rewritten (a plugin, a future bug we cannot imagine). It
       copies the CURRENT bytes aside before the first overwrite of that path
       in this session, so a wrong write costs one restore instead of the file.
       Deduped per path, size-capped, and pruned to the newest few, because
       media files are large and rare - we are not building a version history,
       just a last-resort copy. */
    var snapshotDir="";
    var snapshotDirFor=function(){
      if(snapshotDir)return snapshotDir;
      try{
        var np=require("path"),remote=require("@electron/remote");
        snapshotDir=np.join(remote.app.getPath("userData"),"ohsidian-snapshots");
        try{fsMod.mkdirSync(snapshotDir,{recursive:true})}catch(eM){}
      }catch(e){snapshotDir=""}
      return snapshotDir;
    };
    /* Storage budget for the overwrite insurance. A snapshot is a FULL COPY, so
       the policy has to bound the directory, not just each file: one media file
       can be hundreds of megabytes and six of them would be gigabytes. Three
       numbers, all enforced together:
         SNAP_MAX_FILE - larger files are not copied (a 2 GB copy freezes the UI
                         for seconds and is not worth the space);
         SNAP_BUDGET   - total bytes across the whole directory;
         SNAP_KEEP     - newest entries kept, whatever their size.
       Plus a free-space check before copying (256 MiB headroom), so the guard
       never fills the disk on its own. Every refusal is logged. */
    var SNAP_MAX_FILE=1024*1024*1024;      /* 1 GiB per file */
    var SNAP_BUDGET=1536*1024*1024;        /* 1.5 GiB total */
    var SNAP_KEEP=3;                       /* newest entries */
    var snapshotsTaken={};
    var listSnapshots=function(dir){
      var list=[];
      try{
        var names=fsMod.readdirSync(dir);
        for(var i=0;i<names.length;i++){
          var f=dir+"/"+names[i],st=null;
          try{st=fsMod.statSync(f)}catch(e){continue}
          if(st&&st.isFile())list.push({f:f,t:st.mtimeMs||0,s:st.size||0});
        }
        list.sort(function(a,b){return b.t-a.t});
      }catch(e){}
      return list;
    };
    var pruneSnapshots=function(dir,need){
      try{
        var list=listSnapshots(dir);
        var total=0;
        for(var i=0;i<list.length;i++)total+=list[i].s;
        /* drop oldest (end of the mtime-desc list) until both bounds hold */
        for(var k=list.length-1;k>=0;k--){
          if(list.length<=SNAP_KEEP&&(total+need)<=SNAP_BUDGET)break;
          try{fsMod.unlinkSync(list[k].f)}catch(eU){}
          total-=list[k].s;
          list.pop();
        }
      }catch(e){}
    };
    var snapshotBefore=function(p){
      try{
        if(typeof p!=="string"||!p)return;
        if(ohsidianLeafAcceptsPath(p))return;      /* text targets: Obsidian owns them */
        if(snapshotsTaken[p])return;
        var st=null;
        try{st=fsMod.lstatSync(p)}catch(e){return}  /* new file: nothing to save */
        if(!st||!st.isFile()||st.size<=0)return;
        if(st.size>SNAP_MAX_FILE){
          try{console.warn("[OHSidian] snapshot skipped (too large):",p,st.size)}catch(eL){}
          snapshotsTaken[p]=1;                      /* do not retry every write */
          return;
        }
        var dir=snapshotDirFor();
        if(!dir)return;
        try{
          if(typeof fsMod.statfsSync==="function"){
            var sfs=fsMod.statfsSync(dir);
            var free=(sfs.bavail!==undefined?sfs.bavail:sfs.bfree)*(sfs.bsize||4096);
            if(free<st.size+256*1024*1024){
              try{console.warn("[OHSidian] snapshot skipped (low space):",p)}catch(eS){}
              snapshotsTaken[p]=1;
              return;
            }
          }
        }catch(eFs){}
        pruneSnapshots(dir,st.size);
        var np2=require("path");
        var dst=np2.join(dir,np2.basename(p)+"-"+Date.now()+".bak");
        fsMod.copyFileSync(p,dst);
        snapshotsTaken[p]=1;
        try{console.warn("[OHSidian] snapshot before overwrite:",p,"->",dst)}catch(eL){}
      }catch(e){}
    };
    var wrapSync=function(name){
      var orig=fsMod[name];
      if(typeof orig!=="function")return;
      fsMod[name]=function(p,data){
        if(check(p,data))return;
        snapshotBefore(p);
        return orig.apply(fsMod,arguments);
      };
    };
    wrapSync("writeFileSync");
    if(fsMod.promises&&typeof fsMod.promises.writeFile==="function"){
      var origP=fsMod.promises.writeFile;
      fsMod.promises.writeFile=function(p,data){
        if(check(p,data))return Promise.resolve();
        snapshotBefore(p);
        return origP.apply(fsMod.promises,arguments);
      };
    }
    fsMod.__ohsidianWriteGuard=1;
    try{console.log("[OHSidian] text-over-binary write guard installed")}catch(e3){}
    return true;
  }catch(e){return false}
}
function syncActiveFileToTargetLayout(on,done){
  /* settle() fires exactly once, after every write chain finished (or on an
     early return with nothing to write). The caller reloads on it: a fixed
     800ms timer raced slow storage and reloaded onto the stale layout. */
  var settled=false;
  var settle=function(){if(!settled){settled=true;if(done)done()}};
  var awaitWrite=function(w){
    /* H18: a rejected write (disk full, EACCES) still settles - the reload
       keeps the mode-switch UX - but the failure is logged instead of being
       swallowed: the reload then reopens the stale layout's active file. */
    if(w&&typeof w.then==="function"){
      w.then(settle,function(e){
        try{console.warn("[OHSidian] target layout write failed, reloading anyway:",e&&e.message||e)}catch(e2){}
        settle();
      });
    }
    else{settle()}
  };
  try{
    var v=window.app&&window.app.vault;
    if(!v||!v.adapter||!v.configDir){settle();return}
    var active=null;
    try{active=window.app.workspace.getActiveFile()}catch(e){}
    if(!active||!active.path){settle();return}
    var target=on?"workspace-mobile.json":"workspace.json";
    var p=v.configDir+"/"+target;
    var rewriteLeaves=function(node){
      /* returns number of markdown leaves rewritten */
      var changed=0;
      if(!node||typeof node!=="object")return 0;
      if(node.type==="leaf"){
        var st=node.state;
        if(st&&st.type==="markdown"&&st.state&&typeof st.state==="object"){
          if(ohsidianSetLeafFile(st,active.path))changed++;
        }
        return changed;
      }
      var kids=node.children;
      if(Array.isArray(kids)){
        for(var i=0;i<kids.length;i++){changed+=rewriteLeaves(kids[i])}
      }
      return changed;
    };
    var finish=function(layout){
      try{
        if(!layout||typeof layout!=="object")return;
        /* 1) point the active markdown leaf (or the first one) at the file */
        var touched=0;
        var mark=function(node){
          if(touched||!node||typeof node!=="object")return;
          if(node.type==="leaf"){
            var st=node.state;
            if(st&&st.type==="markdown"&&st.state&&typeof st.state==="object"){
              if(ohsidianSetLeafFile(st,active.path))touched++;
            }
            return;
          }
          var kids=node.children;
          if(Array.isArray(kids)){for(var i=0;i<kids.length;i++)mark(kids[i])}
        };
        if(layout.active!=null){
          /* walk the whole tree, but only rewrite the node whose id matches
             the active leaf; fall back to first markdown leaf below */
          var visit=function(node){
            if(!node||typeof node!=="object")return;
            if(node.type==="leaf"&&node.id===layout.active){
              var st=node.state;
              if(st&&st.type==="markdown"&&st.state&&typeof st.state==="object"){
                if(ohsidianSetLeafFile(st,active.path))touched++;
              }
              return;
            }
            var kids=node.children;
            if(Array.isArray(kids)){for(var i=0;i<kids.length;i++)visit(kids[i])}
          };
          ["main","left","right","floating"].forEach(function(k){
            if(layout[k])visit(layout[k]);
          });
        }
        if(!touched){
          ["main","left","right","floating"].forEach(function(k){
            if(layout[k]&&!touched)touched+=rewriteLeaves(layout[k]);
          });
        }
        /* 2) also head the recent list for the empty-layout first-switch case */
        var list=(layout.lastOpenFiles&&layout.lastOpenFiles.length)?layout.lastOpenFiles:[];
        list=list.filter(function(x){return x!==active.path});
        list.unshift(active.path);
        layout.lastOpenFiles=list.slice(0,26);
        return v.adapter.write(p,JSON.stringify(layout,null,2));
      }catch(e){}
    };
    v.adapter.read(p).then(function(txt){
      var layout=null;
      try{layout=txt?JSON.parse(txt):null}catch(e){}
      awaitWrite(finish(layout));
    },function(){/* target file missing: first switch. Seed a minimal
      layout marker so the empty-main fallback opens the right file. */
      try{
        var seed={lastOpenFiles:[active.path]};
        awaitWrite(v.adapter.write(p,JSON.stringify(seed,null,2)));
      }catch(e){settle()}
    });
  }catch(e){settle()}
}
function applyMobile(on,reason){
  try{
    var cur=!!localStorage.getItem(KEY);
    if(cur===on){applySafeArea();return false}
    /* Reload only after the target layout write settled - see
       syncActiveFileToTargetLayout. Mode flag + notice go out immediately. */
    syncActiveFileToTargetLayout(on,function(){window.location.reload()});
    if(on)localStorage.setItem(KEY,"1");else localStorage.removeItem(KEY);
    try{new Notice("OHSidian: "+(on?"进入触屏模式(移动布局)":"返回桌面模式")+(reason?(" ["+reason+"]"):"")+",即将重载…")}catch(e){}
    return true;
  }catch(e){return false}
}
/* Layout-flip merge (spec v2.0 D-5 / I2-9). One window action can make ArkTS
   publish systemMode several times in a row, and every applyMobile() ends in
   location.reload(). The old FIXED 2000ms window merged those publishes but
   made the perceived layout switch 2~4s; now the window closes as soon as the
   pending target has been stable for a short beat AND the geometry stopped
   moving, with the old 2000ms kept as a hard ceiling for a wedged transition.
   The manual command path stays immediate and cancels any pending window.
   `lastWant` is the last value actually RENDERED - it is only advanced when
   applyMobile() reports a real flip, never on a tick that merely read a value.
   Round-21: the B-04 500ms "return flip" window is removed. It could only act
   inside the old page after the flip had already scheduled location.reload(),
   and the new page starts with lastWant=null and applies immediately; the
   measurement could not reduce the A->B->A reload count. The tradeoff is
   documented honestly in WINDOW-BEHAVIOR §11 instead. */
var ohsidianFlipStableMs=300;      /* pending target + geometry stable this long */
var ohsidianFlipCeilingMs=2000;    /* hard ceiling (the old fixed merge window) */
var ohsidianFlipPollMs=100;
var ohsidianFlipSettleTimer=null;
var ohsidianFlipPendingWant=null;
var ohsidianFlipPendingSince=0;
var ohsidianFlipGeom="";
var ohsidianFlipGeomStableSince=0;
function ohsidianFlipGeomNow(){
  return (window.innerWidth||0)+"x"+(window.innerHeight||0)+"@"+
    (Math.round(window.screenX||0))+","+(Math.round(window.screenY||0));
}
function ohsidianFlipSettleCancel(){
  if(ohsidianFlipSettleTimer){
    try{clearTimeout(ohsidianFlipSettleTimer)}catch(e){}
    ohsidianFlipSettleTimer=null;
  }
  ohsidianFlipPendingWant=null;
  ohsidianFlipPendingSince=0;
  ohsidianFlipGeom="";
  ohsidianFlipGeomStableSince=0;
}
function ohsidianFlipSettleRun(){
  ohsidianFlipSettleTimer=null;
  var target=ohsidianFlipPendingWant;
  ohsidianFlipPendingWant=null;
  /* merged back to the rendered value: no reload, no Notice */
  if(target===null||target===lastWant)return;
  if(applyMobile(target,"跟随系统"))lastWant=target;
}
/* OH-WINDOW-BEGIN: pure window-decision helpers (no DOM, no timers, no I/O).
   scripts/verify-window-machine.cjs slices THIS block out and runs it in Node,
   so the decision table tested and the decision table shipped are one copy
   (same pattern as the OH-SAFETY block). Keep it dependency-free. */
function ohsidianFlipShouldApply(now,pendingSince,geomStableSince,stableMs,ceilingMs){
  var stableFor=now-pendingSince;
  var geomStableFor=now-geomStableSince;
  if(stableFor>=ceilingMs)return true;
  return stableFor>=stableMs&&geomStableFor>=stableMs;
}
function ohsidianWantFrom(override,ownMode){
  if(override==="touch")return true;
  if(override==="desktop")return false;
  if(override==="auto")return ownMode==="touch";
  return null;
}
/* Audit B-02 / Round-21: how many windows entries have the same outer size as
   this renderer (+-2px, the same tolerance resolveGeometry uses). >1 means the
   size match cannot identify this window by itself. Explicit outer size so the
   gate tests this exact copy without a DOM. */
function ohsidianSameSizeWindowCount(cfg,ow,oh){
  try{
    var wins=cfg&&cfg.windows;
    if(!wins||typeof wins!=="object")return 0;
    if(!(ow>0&&oh>0))return 0;
    var keys=Object.keys(wins),n=0;
    for(var i=0;i<keys.length;i++){
      var e=wins[keys[i]];
      if(e&&typeof e==="object"&&e.w>0&&e.h>0&&
        Math.abs(e.w-ow)<=2&&Math.abs(e.h-oh)<=2)n++;
    }
    return n;
  }catch(e){return 0}
}
/* Number of live windows in the session. ArkTS publishes this derived count as
   windowCount (live ability proxies); older mode files lack it, so fall back to
   the valid entries. The count is global (not per-window) and lets a single
   stale entry be rejected when another window is still alive. */
function ohsidianWindowCount(cfg){
  try{
    if(cfg&&typeof cfg.windowCount==="number"&&isFinite(cfg.windowCount)&&cfg.windowCount>0){
      return Math.floor(cfg.windowCount);
    }
    var wins=cfg&&cfg.windows;
    if(!wins||typeof wins!=="object")return 0;
    var keys=Object.keys(wins),n=0;
    for(var i=0;i<keys.length;i++){
      var e=wins[keys[i]];
      if(e&&typeof e==="object"&&e.w>0&&e.h>0)n++;
    }
    return n;
  }catch(e){return 0}
}
/* Audit 2026-12-19 (WIN-01): is the entry resolveGeometry returned really OURS?
   Trusted when the session really has one window, or when this is the unique
   size match and its size really matches this renderer. A live window count
   prevents a lone stale entry from being trusted in a multi-window session.
   document.hasFocus() and cfg.focusedWindow can disagree with each other while
   focus/WMS events are in flight, so focus is NEVER an identity proof for
   geometry, layout mode or native identity. */
function ohsidianOwnEntryTrusted(cfg,g,ow,oh){
  try{
    if(!g)return false;
    var wins=cfg&&cfg.windows;
    if(!wins||typeof wins!=="object")return false;
    var keys=Object.keys(wins),valid=0;
    for(var i=0;i<keys.length;i++){
      var e=wins[keys[i]];
      if(e&&typeof e==="object"&&e.w>0&&e.h>0)valid++;
    }
    var live=ohsidianWindowCount(cfg);
    if(live<=1)return true;
    if(valid<=1)return false;
    if(ohsidianSameSizeWindowCount(cfg,ow,oh)>1)return false;
    if(!(ow>0&&oh>0))return false;
    return Math.abs((+g.w)-ow)<=2&&Math.abs((+g.h)-oh)<=2;
  }catch(e){return false}
}
/* OH-WINDOW-END */
function ohsidianFlipTick(){
  ohsidianFlipSettleTimer=null;
  var target=ohsidianFlipPendingWant;
  if(target===null||target===lastWant){ohsidianFlipSettleCancel();return}
  var now=Date.now();
  var geom=ohsidianFlipGeomNow();
  if(geom!==ohsidianFlipGeom){
    ohsidianFlipGeom=geom;
    ohsidianFlipGeomStableSince=now;
  }
  if(!ohsidianFlipGeomStableSince)ohsidianFlipGeomStableSince=now;
  if(ohsidianFlipShouldApply(now,ohsidianFlipPendingSince,ohsidianFlipGeomStableSince,
    ohsidianFlipStableMs,ohsidianFlipCeilingMs)){
    ohsidianFlipSettleRun();
    return;
  }
  ohsidianFlipSettleTimer=setTimeout(ohsidianFlipTick,ohsidianFlipPollMs);
}
function ohsidianFlipSettleArm(want){
  var same=(ohsidianFlipPendingWant===want);
  ohsidianFlipPendingWant=want;
  if(!same){
    ohsidianFlipPendingSince=Date.now();
    /* Round-21: start the geometry clock at ARM time when the geometry is
       already stable, so the documented "300ms" is the real minimum (the old
       code reset it to "" and only started the clock on the first tick, i.e.
       arm+400ms). A real geometry change still resets it in tick(). */
    ohsidianFlipGeom=ohsidianFlipGeomNow();
    ohsidianFlipGeomStableSince=ohsidianFlipPendingSince;
  }
  if(ohsidianFlipSettleTimer){try{clearTimeout(ohsidianFlipSettleTimer)}catch(e){}}
  ohsidianFlipSettleTimer=setTimeout(ohsidianFlipTick,ohsidianFlipPollMs);
}

function syncFromSystem(curWant){
  var cfg=readMode();
  var want=resolveWant(cfg);
  if(want===null){
    /* Round-21 (self-audit): an ambiguous identity (or an unknown override)
       must also cancel an armed flip. A target resolved before the ambiguity
       would otherwise still fire after the settle timer and flip away from the
       layout that "keep current on ambiguity" promised to preserve. */
    ohsidianFlipSettleCancel();
    return curWant;
  }
  /* First read (startup): the initial layout is not a "flip" - apply now. */
  if(curWant===null){
    applyMobile(want,"跟随系统");
    return want;
  }
  if(want===curWant){
    /* An armed window whose value came back: keep the latest value so the
       expiry takes the no-op branch instead of applying a stale target.
       Steady state (nothing armed) stays timer-free. */
    if(ohsidianFlipPendingWant!==null&&ohsidianFlipPendingWant!==want){
      ohsidianFlipSettleArm(want);
    }
    return curWant;
  }
  /* A value CHANGE resets the window; re-reading the same pending target does
     not (an unrelated mode-file write must not extend it). */
  if(ohsidianFlipPendingWant!==want)ohsidianFlipSettleArm(want);
  return curWant;
}
var lastWant=null;
try{lastWant=syncFromSystem(lastWant)}catch(e){}
/* Full system family list for Obsidian's settings font picker (injected
   into its candidate array by a body patch). Obsidian's own availability
   probe (app.js _ne/Wne) measures "abcdefghijklmnopqrstuvwxyz0123456789"
   and reports 系统中不存在此字体 when the width does not change - which is
   ALWAYS the case for symbol/emoji fonts (HM Symbol, HMOS Color Emoji
   Flags: no Latin glyphs at all, so selecting them is useless and only
   produces the warning). Mirror that exact probe here and filter such
   families OUT of the picker list: a font that would fail Obsidian's
   check is simply not offered (round 80, user request). */
var FONT_PROBE_SAMPLE="abcdefghijklmnopqrstuvwxyz0123456789";
function refreshSystemFontGlobals(){
  try{
    var f=readFonts();
    var c=(f&&(f.systemFonts||f.fontFiles))?f:readMode();
    if(c&&c.systemFonts){
      /* Re-parse only when the payload text itself changed. */
      if(c.systemFonts!==window.__ohsidianSystemFontsRawText){
        window.__ohsidianSystemFontsRawText=c.systemFonts;
        try{window.__ohsidianSystemFontsRaw=JSON.parse(c.systemFonts)}catch(e1){window.__ohsidianSystemFontsRaw=null}
      }
    }
    if(!window.__ohsidianFontUsable)window.__ohsidianFontUsable={};
    if(!window.__ohsidianFontBridge)window.__ohsidianFontBridge={};
    var recompute=function(){
      var raw=window.__ohsidianSystemFontsRaw||[],list=[];
      for(var i=0;i<raw.length;i++){
        var f=raw[i];
        if(window.__ohsidianFontUsable[f]===false)continue;
        list.push(f);
      }
      window.__ohsidianSystemFonts=list;
    };
    recompute();
    if(c&&c.fontFiles){
      var map;try{map=JSON.parse(c.fontFiles)}catch(e){map=null}
      if(Array.isArray(map)&&map.length){
        var cv=document.createElement("canvas"),cx=cv.getContext("2d");
        var base=0;
        if(cx){cx.font="48px serif";base=cx.measureText(FONT_PROBE_SAMPLE).width}
        var usable=function(fam){
          if(!cx)return true;
          try{
            cx.font='48px "'+fam+'", serif';
            return cx.measureText(FONT_PROBE_SAMPLE).width!==base;
          }catch(e){return true}
        };
        var done=0,pending=0,dirty=false;
        var mark=function(fam,ok){window.__ohsidianFontUsable[fam]=ok;dirty=true};
        var flush=function(){if(dirty){dirty=false;recompute()}};
        for(var i=0;i<map.length&&done<400;i++){
          var fam=map[i]&&map[i].f,fp=map[i]&&map[i].p;
          if(!fam||!fp)continue;
          if(fp.indexOf('/system/fonts/')===0){
            /* /system fonts: Skia resolves them natively - no FontFace
               needed. Probe once (cached): no Latin coverage -> excluded
               from the picker (symbol/emoji fonts). */
            if(window.__ohsidianFontUsable[fam]===undefined){
              mark(fam,usable(fam));
            }
            done++;continue;
          }
          /* Sandbox-copied style/theme fonts: Skia does not see them, so
             load the FontFace unconditionally (a probe BEFORE the load
             would always say "unresolved" and the face would never
             register), then probe AFTER the load to decide picker
             visibility. */
          if(window.__ohsidianFontBridge[fam]!==undefined){
            continue; /* handled in an earlier refresh */
          }
          window.__ohsidianFontBridge[fam]=null;
          try{
            var buf=require("fs").readFileSync(fp);
            if(!buf||!buf.length||typeof FontFace!=="function"){
              console.warn("[OHSidian] font bridge unusable file:",fam,fp);
              mark(fam,false);done++;continue
            }
            var ff=new FontFace(fam,buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength));
            pending++;
            (function(fam2,fp2,face){
              face.load().then(function(f){
                  try{document.fonts.add(f)}catch(e){}
                  mark(fam2,usable(fam2));
                },
                function(err){console.warn("[OHSidian] font bridge load rejected:",fam2,fp2,String(err&&err.message||err));mark(fam2,false);})
                .then(function(){pending--;if(pending<=0){lastAppliedStack=null;flush()}});
            })(fam,fp,ff);
            done++;
          }catch(e){
            console.warn("[OHSidian] font bridge read failed:",fam,fp,String(e&&e.message||e));
            mark(fam,false);done++
          }
        }
        flush();
      }
    }
  }catch(e){}
}
refreshSystemFontGlobals();
applySafeArea();
applyWindowDecor();
applySystemFonts();
applyToolbarHitFix();
applyPlatformClassFix();
try{ohsidianPublishFrameStyle()}catch(eFs){}
hookTrash();
applyKeyboard();
watchBodyStyles();
/* Round 179: remember the last contextmenu so the diagnostic can say where it
   came from (engine gesture vs script synthesis). One listener, no logging,
   works even with the console bridge off. */
try{
  document.addEventListener("contextmenu",function(ev){
    try{
      window.__ohsidianCtxMenu={
        trusted:!!ev.isTrusted,
        touch:!!(ev.sourceCapabilities&&ev.sourceCapabilities.firesTouchEvents),
        button:ev.button,
        t:Date.now()
      };
    }catch(e0){}
  },true);
}catch(e1){}
document.addEventListener("DOMContentLoaded",function(){applySafeArea();applyWindowDecor();
applySystemFonts();applyToolbarHitFix();applyPlatformClassFix();try{ohsidianPublishFrameStyle()}catch(eFs2){}hookTrash();applyKeyboard()});
pollTick();
/* Frame style can change WITHOUT a reload: Obsidian applies 窗口边框样式到 DOM
   immediately (frameDom created/removed), but ArkTS only knows what we publish.
   A 1 s re-publish gives the native side the new value without a restart, and
   the writer only touches the file when the value actually changed. */
try{setInterval(function(){try{ohsidianPublishFrameStyle()}catch(eFp){}},1000)}catch(eFp0){}
/* The touch-mode drawer exposes the vault switcher as a <select> whose
   options are rendered through an engine-native popup. That popup's render
   is filtered by the engine (a blank one-row strip, size 536x61) and its
   options can never be picked, so neither vault switching nor "manage
   vaults" is reachable in touch mode. Intercept taps on that select and
   open the desktop vault chooser window (starter) instead - it routes
   through the working createWindow path. */
function hookVaultSelect(){
  try{
    var handling=false;
    var isVaultSelect=function(el){
      try{
        return !!(el&&el.tagName==="SELECT"&&el.querySelector('option[value="manage-vaults"]'));
      }catch(e){return false}
    };
    var onCapture=function(ev){
      try{
        if(!isVaultSelect(ev.target))return;
        ev.preventDefault();ev.stopPropagation();
        if(handling)return;
        handling=true;
        setTimeout(function(){handling=false},800);
        try{window.app.openVaultChooser()}catch(e){}
      }catch(e){}
    };
    document.addEventListener("touchstart",onCapture,true);
    document.addEventListener("mousedown",onCapture,true);
    document.addEventListener("click",onCapture,true);
  }catch(e){}
}
hookVaultSelect();

/* ================= Generic native-popup interceptor =========================
   Audit 2026-12 ("弹窗控件审计与改造定谳 v1.1"). The engine draws <select>,
   <input type=date|datetime-local|color> popups in a separate OHOS sub-window
   (SubWindow.Create → WebSubWindow): that carrier cannot see the page CSS
   (white rectangle, engine fonts, wrong theme, a >=150 ms SurfaceReady gate,
   no keyboard focus). Obsidian draws every OTHER menu as a .menu DOM node, so
   this layer intercepts the native open and reuses that markup: theme colours,
   radius, shadow, layer (--layer-menu 65 > modal 50) and fonts come from app.css.

   rev215 fixes from the first device round:
   - hidden/programmatic colour inputs (the ink layer's hidden <input
     type=color> opened with .click()) are NOT intercepted - they keep using
     the engine picker, which is what the ink palette expects;
   - the "系统取色器…" escape sets a bypass counter so the synthetic click
     really reaches the engine instead of being re-captured;
   - date / datetime-local get a calendar layer (still no native sub-window);
   - placement uses visualViewport bounds with per-side max-height, the list
     scrolls with touch-action:pan-y, and scrolling INSIDE the layer no longer
     closes it (the old window-scroll capture treated inner scroll as a close).

   Contracts this layer relies on (verified in the audit):
   - Obsidian's only integration point is a `change` event
     (DropdownComponent; the date property editor parses input.value on
     input/change) — the takeover writes the value and dispatches it.
   - backLadder closes this layer BEFORE any modal: document order would
     otherwise hand Escape to the modal that was appended first.
   - Any unexpected failure disables the takeover (native popups come back)
     instead of silently breaking a control; ui-prefs selectPopup:"native"
     forces that from the settings row. */
var ohsidianPopupMenu=null,ohsidianPopupFor=null,ohsidianPopupOpenedAt=0;
/* Page-style popups are the DEFAULT (feature on, switch off). The settings
   switch means "restore the previous system widgets": only an explicit
   selectPopup:"native" turns the takeover off. */
var ohsidianPopupMode=(function(){
  try{
    var p=ohsidianReadUiPrefs();
    return (p&&p.selectPopup==="native")?"native":"custom";
  }catch(e){return "custom"}
})();
var ohsidianPopupOk=true;
/* >0 while a takeover path deliberately re-dispatches an event to the engine
   (the "系统取色器" escape). Every capture handler checks it first. */
var ohsidianPopupBypass=0;

function ohsidianPopupNative(){return !ohsidianPopupOk||ohsidianPopupMode==="native"||ohsidianPopupBypass>0}
function ohsidianPopupMake(tag,cls,text){
  var el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined&&text!==null)el.textContent=String(text);
  return el;
}
function ohsidianPopupCssVar(name){
  try{
    var v=getComputedStyle(document.body).getPropertyValue(name);
    if(v)return v.trim();
  }catch(e){}
  return "";
}
function ohsidianPopupHex(v){
  try{
    var m=/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(v||"");
    if(m){
      var out="#";
      for(var i=1;i<=3;i++){var h=parseInt(m[i],10).toString(16);out+=h.length<2?"0"+h:h}
      return out;
    }
  }catch(e){}
  return /^#[0-9a-f]{6}$/i.test(v||"")?v.toLowerCase():"";
}
/* Visible = the user can actually see and click it. Hidden colour inputs driven
   programmatically (ink palette) must fall through to the engine picker. */
function ohsidianPopupVisible(el){
  try{
    if(!el||!el.getBoundingClientRect)return false;
    if(el.getAttribute&&el.getAttribute("aria-hidden")==="true")return false;
    var r=el.getBoundingClientRect();
    if(!(r.width>1&&r.height>1))return false;
    var cs=getComputedStyle(el);
    if(cs.display==="none"||cs.visibility==="hidden")return false;
    if(parseFloat(cs.opacity)===0)return false;
    return true;
  }catch(e){return false}
}
function ohsidianPopupClose(){
  try{
    if(ohsidianPopupMenu&&ohsidianPopupMenu.parentNode)ohsidianPopupMenu.parentNode.removeChild(ohsidianPopupMenu);
  }catch(e){}
  ohsidianPopupMenu=null;ohsidianPopupFor=null;ohsidianPopupOpenedAt=0;
}
function ohsidianPopupFail(err){
  ohsidianPopupOk=false;
  try{ohsidianPopupClose()}catch(e){}
  try{window.__ohsidianPopupState={ok:false,mode:ohsidianPopupMode,selftest:"failed",error:String((err&&err.message)||err)}}catch(eS){}
  try{console.error("[OHSidian] native popup takeover disabled: "+String((err&&err.message)||err))}catch(e2){}
}
/* Selects we may take over. */
function ohsidianPopupValidSelect(el,ignoreVisible){
  try{
    if(!el||el.tagName!=="SELECT")return false;
    if(el.disabled)return false;
    if(el.multiple)return false;
    if(parseInt(el.getAttribute("size")||"0",10)>1)return false;
    if(!el.options||el.options.length===0)return false;
    if(!ignoreVisible&&!ohsidianPopupVisible(el))return false;
    if(el.dataset&&el.dataset.ohsidianNative==="1")return false;
    if(el.closest&&el.closest("iframe"))return false;
    /* The touch-mode vault switcher has its own verified reroute
       (hookVaultSelect); taking it over here would open a duplicate layer. */
    if(el.querySelector&&el.querySelector('option[value="manage-vaults"]'))return false;
    return true;
  }catch(e){return false}
}
function ohsidianPopupDateKind(el){
  try{
    if(!el||el.tagName!=="INPUT")return "";
    var t=(el.getAttribute("type")||"").toLowerCase();
    if(t!=="date"&&t!=="datetime-local")return "";
    if(el.disabled||el.readOnly)return "";
    if(!ohsidianPopupVisible(el))return "";
    if(el.dataset&&el.dataset.ohsidianNative==="1")return "";
    if(el.closest&&el.closest("iframe"))return "";
    return t==="datetime-local"?"datetime":"date";
  }catch(e){return ""}
}
function ohsidianPopupValidColor(el){
  try{
    if(!el||el.tagName!=="INPUT")return false;
    if((el.getAttribute("type")||"").toLowerCase()!=="color")return false;
    if(el.disabled)return false;
    if(!ohsidianPopupVisible(el))return false;
    if(el.dataset&&el.dataset.ohsidianNative==="1")return false;
    if(el.closest&&el.closest("iframe"))return false;
    return true;
  }catch(e){return false}
}
/* Placement: visualViewport-aware, flips above when there is no room below,
   caps the scrollable area on the CHOSEN side and enables touch panning. */
function ohsidianPopupPosition(menu,anchor,width,scrollEl){
  try{
    var r=anchor.getBoundingClientRect();
    var vv=window.visualViewport;
    var vw=window.innerWidth||1024;
    var vh=(vv&&vv.height)||window.innerHeight||768;
    var topInset=(vv&&vv.offsetTop)||0;
    var margin=8;
    var mw=Math.min(Math.max(width||0,r.width||180),vw-2*margin);
    menu.style.position="fixed";
    menu.style.minWidth=Math.round(mw)+"px";
    menu.style.maxWidth=(vw-2*margin)+"px";
    menu.style.boxSizing="border-box";
    menu.style.overflowX="hidden";
    // rev217: clamp with the RENDERED width - the palette grid is wider than
    // the requested min-width, and the old clamp let it overflow the right edge.
    var actualW=mw;
    try{
      var measured=menu.getBoundingClientRect().width||0;
      if(measured>0)actualW=Math.min(Math.max(measured,mw),vw-2*margin);
    }catch(eW){};
    menu.style.left=Math.round(Math.min(Math.max(margin,r.left),Math.max(margin,vw-actualW-margin)))+"px";
    menu.style.zIndex="var(--layer-menu)";
    menu.style.maxHeight="none";
    var fullHeight=menu.getBoundingClientRect().height||0;
    var mh=Math.min(fullHeight,vh-2*margin);
    var below=vh-r.bottom-margin-topInset;
    var above=r.top-topInset-margin;
    var placeBelow=(below>=mh)||(below>=above);
    var avail=Math.max(72,(placeBelow?below:above)-2);
    menu.style.top=Math.round(placeBelow?r.bottom+2:Math.max(topInset+margin,r.top-mh-2))+"px";
    if(fullHeight>avail){
      if(scrollEl){
        scrollEl.style.maxHeight=Math.round(avail-8)+"px";
        scrollEl.style.overflowY="auto";
        scrollEl.style.overscrollBehavior="contain";
        scrollEl.style.touchAction="pan-y";
        try{scrollEl.style.webkitOverflowScrolling="touch"}catch(e1){}
      }
      menu.style.maxHeight=Math.round(avail)+"px";
      menu.style.overflowY="auto";
    }
    menu.style.touchAction="pan-y";
    menu.style.overscrollBehavior="contain";
  }catch(e){}
}
function ohsidianPopupCommitSelect(item,sel){
  try{
    if(!sel||!sel.isConnected){ohsidianPopupClose();return}
    var idx=parseInt(item.getAttribute("data-idx")||"-1",10);
    if(!(idx>=0)||!sel.options[idx]||sel.options[idx].disabled)return;
    sel.selectedIndex=idx;
    try{sel.dispatchEvent(new Event("change",{bubbles:true}))}catch(e1){}
  }finally{
    ohsidianPopupClose();
    try{sel.focus({preventScroll:true})}catch(e2){}
  }
}
function ohsidianPopupOpenSelect(sel,selfTest){
  if(ohsidianPopupNative()||!ohsidianPopupValidSelect(sel,selfTest===true))return false;
  ohsidianPopupClose();
  var menu=ohsidianPopupMake("div","menu ohsidian-select-menu");
  menu.setAttribute("role","listbox");
  var width=0;
  try{width=parseFloat(getComputedStyle(sel).getPropertyValue("--dropdown-fitted-width"))||0}catch(eW){}
  var cs=null;
  try{cs=getComputedStyle(sel)}catch(eC){}
  if(!(width>0)&&cs){
    var pad=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0);
    width=sel.getBoundingClientRect().width;
    try{
      var cv=document.createElement("canvas"),ctx=cv.getContext("2d");
      if(ctx&&cs.fontFamily){
        ctx.font=(cs.fontSize||"14px")+" "+cs.fontFamily;
        for(var m=0;m<sel.options.length;m++){
          var tw=ctx.measureText(sel.options[m].text||"").width+pad+16;
          if(tw>width)width=tw;
        }
      }
    }catch(eM){}
  }
  var scroll=ohsidianPopupMake("div","menu-scroll");
  for(var i=0;i<sel.options.length;i++){
    (function(idx){
      var opt=sel.options[idx];
      var item=ohsidianPopupMake("div","menu-item");
      item.setAttribute("data-idx",String(idx));
      item.setAttribute("tabindex","-1");
      if(idx===sel.selectedIndex)item.classList.add("selected");
      if(opt.disabled)item.classList.add("is-disabled");
      item.textContent=opt.text||"";
      item.addEventListener("click",function(ev){
        try{ev.preventDefault();ev.stopPropagation()}catch(eP){}
        ohsidianPopupCommitSelect(item,sel);
      });
      scroll.appendChild(item);
    })(i);
  }
  menu.appendChild(scroll);
  document.body.appendChild(menu);
  ohsidianPopupMenu=menu;ohsidianPopupFor=sel;ohsidianPopupOpenedAt=Date.now();
  ohsidianPopupPosition(menu,sel,width,scroll);
  return true;
}
/* ------------------------------- colour ---------------------------------- */
function ohsidianPopupCommitColor(hex,input){
  try{
    input.value=hex;
    try{input.dispatchEvent(new Event("input",{bubbles:true}))}catch(e1){}
    try{input.dispatchEvent(new Event("change",{bubbles:true}))}catch(e2){}
  }finally{
    ohsidianPopupClose();
    try{input.focus({preventScroll:true})}catch(e3){}
  }
}
function ohsidianPopupOpenColor(input){
  if(ohsidianPopupNative()||!ohsidianPopupValidColor(input))return false;
  ohsidianPopupClose();
  var menu=ohsidianPopupMake("div","menu ohsidian-select-menu ohsidian-color-menu");
  var scroll=ohsidianPopupMake("div","menu-scroll");
  var grid=ohsidianPopupMake("div");
  grid.style.cssText="display:grid;grid-template-columns:repeat(auto-fit,minmax(22px,1fr));gap:6px;padding:8px;"+
    "justify-content:center;max-width:100%;box-sizing:border-box";
  var vars=["--color-red","--color-orange","--color-yellow","--color-green",
    "--color-cyan","--color-blue","--color-purple","--color-pink"];
  var seen={},list=[];
  for(var i=0;i<vars.length;i++){
    var hex=ohsidianPopupHex(ohsidianPopupCssVar(vars[i]));
    if(hex&&!seen[hex]){seen[hex]=1;list.push(hex)}
  }
  if(!list.length)list=["#e93147","#ec7500","#e0ac00","#08b94e","#00bfbc","#086ddd","#7852ee","#ec4899"];
  list.push("#000000","#ffffff","#7f7f7f");
  for(var j=0;j<list.length;j++){
    (function(hex2){
      var sw=ohsidianPopupMake("button","ohsidian-popup-swatch");
      sw.type="button";
      sw.setAttribute("aria-label",hex2);
      sw.style.cssText="width:22px;height:22px;border-radius:4px;border:1px solid var(--background-modifier-border);"+
        "background:"+hex2+";padding:0;cursor:pointer";
      sw.addEventListener("click",function(ev){
        try{ev.preventDefault();ev.stopPropagation()}catch(eS){}
        ohsidianPopupCommitColor(hex2,input);
      });
      grid.appendChild(sw);
    })(list[j]);
  }
  scroll.appendChild(grid);
  /* Escape hatch: hand the click back to the engine picker. The bypass counter
     makes every capture handler ignore this re-dispatch, otherwise the layer
     would intercept its own synthetic click (device report: "系统取色器没有反应"). */
  var sys=ohsidianPopupMake("div","menu-item","系统取色器…");
  sys.setAttribute("tabindex","-1");
  sys.addEventListener("click",function(ev){
    try{ev.preventDefault();ev.stopPropagation()}catch(eN){}
    ohsidianPopupClose();
    try{
      ohsidianPopupBypass++;
      input.click();
    }catch(eC2){
      try{new Notice("OHSidian: 无法打开系统取色器")}catch(eN2){}
    }finally{
      ohsidianPopupBypass=Math.max(0,ohsidianPopupBypass-1);
    }
  });
  scroll.appendChild(sys);
  menu.appendChild(scroll);
  document.body.appendChild(menu);
  ohsidianPopupMenu=menu;ohsidianPopupFor=input;ohsidianPopupOpenedAt=Date.now();
  ohsidianPopupPosition(menu,input,Math.max(220,input.getBoundingClientRect().width),scroll);
  return true;
}
/* -------------------------------- date ----------------------------------- */
function ohsidianPopupDateParts(value,kind){
  var now=new Date();
  var p={y:now.getFullYear(),m:now.getMonth()+1,d:now.getDate(),h:now.getHours(),mi:0,kind:kind};
  try{
    var m=/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value||"");
    if(m){
      p.y=parseInt(m[1],10);p.m=parseInt(m[2],10);p.d=parseInt(m[3],10);
      if(m[4]!==undefined){p.h=parseInt(m[4],10);p.mi=parseInt(m[5],10)}
    }
  }catch(e){}
  return p;
}
function ohsidianPopupDateFmt(p,kind){
  var mm=("0"+p.m).slice(-2),dd=("0"+p.d).slice(-2);
  if(kind==="datetime"){
    return p.y+"-"+mm+"-"+dd+"T"+("0"+p.h).slice(-2)+":"+("0"+p.mi).slice(-2);
  }
  return p.y+"-"+mm+"-"+dd;
}
function ohsidianPopupCommitDate(input,p){
  try{
    input.value=ohsidianPopupDateFmt(p,input.__ohsidianDateKind||"date");
    try{input.dispatchEvent(new Event("input",{bubbles:true}))}catch(e1){}
    try{input.dispatchEvent(new Event("change",{bubbles:true}))}catch(e2){}
  }finally{
    ohsidianPopupClose();
    try{input.focus({preventScroll:true})}catch(e3){}
  }
}
function ohsidianPopupOpenDate(input,kind){
  if(ohsidianPopupNative()||!kind||ohsidianPopupDateKind(input)!==kind)return false;
  ohsidianPopupClose();
  input.__ohsidianDateKind=kind;
  var sel=ohsidianPopupDateParts(input.value,kind);
  /* rev220 (audit F-18): the time row steps in 5-minute units and displays a
     rounded value; normalise the state once so "确定" commits exactly what
     the user saw (was: shows 05, commits 09:03). */
  if(kind==="datetime")sel.mi=(Math.round(sel.mi/5)*5)%60;
  var viewY=sel.y,viewM=sel.m;
  var menu=ohsidianPopupMake("div","menu ohsidian-select-menu ohsidian-date-menu");
  var scroll=ohsidianPopupMake("div","menu-scroll");
  var head=ohsidianPopupMake("div");
  head.style.cssText="display:flex;align-items:center;gap:4px;padding:6px 8px";
  var prev=ohsidianPopupMake("div","menu-item","‹");
  var next=ohsidianPopupMake("div","menu-item","›");
  prev.style.cssText=next.style.cssText="width:28px;height:28px;min-width:28px;padding:0;display:flex;align-items:center;justify-content:center;font-size:var(--font-ui-large)";
  var title=ohsidianPopupMake("div");
  title.style.cssText="flex:1;text-align:center;font-weight:var(--font-semibold,600)";
  head.appendChild(prev);head.appendChild(title);head.appendChild(next);
  var grid=ohsidianPopupMake("div");
  grid.style.cssText="display:grid;grid-template-columns:repeat(7,34px);gap:2px;padding:2px 8px 8px;justify-content:center";
  var timeRow=null, hourText=null, minText=null;
  var render=function(){
    while(grid.firstChild)grid.removeChild(grid.firstChild);
    title.textContent=viewY+"年"+(viewM)+"月";
    var wk=["日","一","二","三","四","五","六"];
    for(var w=0;w<7;w++){
      var hd=ohsidianPopupMake("div","",wk[w]);
      hd.style.cssText="text-align:center;font-size:var(--font-ui-smaller,11px);opacity:.6;padding:2px 0";
      grid.appendChild(hd);
    }
    var first=new Date(viewY,viewM-1,1);
    var lead=first.getDay();
    var days=new Date(viewY,viewM,0).getDate();
    for(var b=0;b<lead;b++)grid.appendChild(ohsidianPopupMake("div",""));
    for(var d=1;d<=days;d++){
      (function(day){
        var cell=ohsidianPopupMake("div","ohsidian-date-cell",String(day));
        cell.style.cssText="width:34px;height:32px;display:flex;align-items:center;justify-content:center;"+
          "border-radius:4px;cursor:pointer;font-size:var(--font-ui-small)";
        if(day===sel.d&&viewY===sel.y&&viewM===sel.m){
          cell.style.background="var(--interactive-accent)";
          cell.style.color="var(--text-on-accent,var(--text-on-accent-inverted,#fff))";
        }
        cell.addEventListener("click",function(ev){
          try{ev.preventDefault();ev.stopPropagation()}catch(eP){}
          sel.y=viewY;sel.m=viewM;sel.d=day;
          if(kind==="date"){ohsidianPopupCommitDate(input,sel);return}
          render();
        });
        grid.appendChild(cell);
      })(d);
    }
    if(kind==="datetime"){
      if(!timeRow){
        timeRow=ohsidianPopupMake("div");
        timeRow.style.cssText="display:flex;align-items:center;justify-content:center;gap:6px;padding:0 8px 6px";
        var mkStep=function(delta,field){
          var b=ohsidianPopupMake("div","menu-item",delta<0?"−":"+");
          b.style.cssText="width:30px;height:30px;padding:0;display:flex;align-items:center;justify-content:center";
          b.addEventListener("click",function(ev){
            try{ev.preventDefault();ev.stopPropagation()}catch(eP2){}
            if(field==="h")sel.h=(sel.h+delta+24)%24;
            else sel.mi=(sel.mi+delta*5+60)%60;
            render();
          });
          return b;
        };
        hourText=ohsidianPopupMake("div");
        minText=ohsidianPopupMake("div");
        hourText.style.cssText=minText.style.cssText="min-width:38px;text-align:center;font-size:var(--font-ui-medium)";
        var hourWrap=ohsidianPopupMake("div");
        hourWrap.style.cssText="display:flex;align-items:center;gap:2px";
        hourWrap.appendChild(mkStep(-1,"h"));hourWrap.appendChild(hourText);hourWrap.appendChild(mkStep(1,"h"));
        var minWrap=ohsidianPopupMake("div");
        minWrap.style.cssText="display:flex;align-items:center;gap:2px";
        minWrap.appendChild(mkStep(-1,"m"));minWrap.appendChild(minText);minWrap.appendChild(mkStep(1,"m"));
        var ok=ohsidianPopupMake("div","menu-item","确定");
        ok.style.cssText="padding:4px 10px;border-radius:4px;background:var(--interactive-accent);color:var(--text-on-accent,#fff)";
        ok.addEventListener("click",function(ev){
          try{ev.preventDefault();ev.stopPropagation()}catch(eP3){}
          ohsidianPopupCommitDate(input,sel);
        });
        timeRow.appendChild(hourWrap);timeRow.appendChild(minWrap);timeRow.appendChild(ok);
      }
      hourText.textContent=("0"+sel.h).slice(-2);
      minText.textContent=("0"+((Math.round(sel.mi/5)*5)%60)).slice(-2);
      if(!timeRow.parentNode)scroll.appendChild(timeRow);
    }
  };
  prev.addEventListener("click",function(ev){
    try{ev.preventDefault();ev.stopPropagation()}catch(eP4){}
    viewM--;if(viewM<1){viewM=12;viewY--}render();
  });
  next.addEventListener("click",function(ev){
    try{ev.preventDefault();ev.stopPropagation()}catch(eP5){}
    viewM++;if(viewM>12){viewM=1;viewY++}render();
  });
  scroll.appendChild(head);
  scroll.appendChild(grid);
  render();
  menu.appendChild(scroll);
  document.body.appendChild(menu);
  ohsidianPopupMenu=menu;ohsidianPopupFor=input;ohsidianPopupOpenedAt=Date.now();
  ohsidianPopupPosition(menu,input,Math.max(280,input.getBoundingClientRect().width),scroll);
  return true;
}
/* One capture path for every opener; repeats of the same gesture are swallowed
   while the layer for that anchor is open (no timer ladder). */
function ohsidianPopupOnOpen(ev){
  try{
    if(ohsidianPopupNative()||!ev)return;
    var t=ev.target;
    var sel=t&&t.closest?t.closest("select"):null;
    var dateEl=t&&t.closest?t.closest('input[type="date"],input[type="datetime-local"]'):null;
    var col=t&&t.closest?t.closest('input[type="color"]'):null;
    if(ohsidianPopupMenu){
      if(t&&ohsidianPopupMenu.contains&&ohsidianPopupMenu.contains(t))return;
      if(ohsidianPopupFor&&(ohsidianPopupFor===sel||ohsidianPopupFor===dateEl||ohsidianPopupFor===col)&&
        Date.now()-ohsidianPopupOpenedAt<700){
        try{ev.preventDefault()}catch(e0){}
        return;
      }
      ohsidianPopupClose();
      return;
    }
    if(sel){
      if(!ohsidianPopupValidSelect(sel))return;
      try{ev.preventDefault();ev.stopPropagation()}catch(e1){}
      ohsidianPopupOpenSelect(sel);
      return;
    }
    if(dateEl&&ev.type!=="click"){
      var kind=ohsidianPopupDateKind(dateEl);
      if(!kind)return;
      try{ev.preventDefault();ev.stopPropagation()}catch(e2){}
      ohsidianPopupOpenDate(dateEl,kind);
      return;
    }
    if(col&&ev.type==="click"){
      if(!ohsidianPopupValidColor(col))return;
      try{ev.preventDefault();ev.stopPropagation()}catch(e3){}
      ohsidianPopupOpenColor(col);
    }
  }catch(e){ohsidianPopupFail(e)}
}
function ohsidianPopupOnClick(ev){
  try{
    if(ohsidianPopupNative()||!ev)return;
    var t=ev.target;
    var col=t&&t.closest?t.closest('input[type="color"]'):null;
    if(col){
      if(ohsidianPopupMenu){
        if(ohsidianPopupFor===col&&Date.now()-ohsidianPopupOpenedAt<700){
          try{ev.preventDefault()}catch(e0){}
        }
        return;
      }
      if(!ohsidianPopupValidColor(col))return;
      try{ev.preventDefault();ev.stopPropagation()}catch(e1){}
      ohsidianPopupOpenColor(col);
      return;
    }
    var dateEl=t&&t.closest?t.closest('input[type="date"],input[type="datetime-local"]'):null;
    if(dateEl){
      var kind=ohsidianPopupDateKind(dateEl);
      if(!kind)return;
      if(ohsidianPopupMenu){
        if(ohsidianPopupFor===dateEl&&Date.now()-ohsidianPopupOpenedAt<700){
          try{ev.preventDefault()}catch(eD0){}
          return;
        }
        return;
      }
      try{ev.preventDefault();ev.stopPropagation()}catch(eD1){}
      ohsidianPopupOpenDate(dateEl,kind);
      return;
    }
    ohsidianPopupOnOpen(ev);
  }catch(e){ohsidianPopupFail(e)}
}
function ohsidianPopupOnKey(ev){
  try{
    if(ohsidianPopupMenu){
      if(ev.key==="Escape"||ev.key==="Esc"){
        try{ev.preventDefault();ev.stopPropagation()}catch(e0){}
        ohsidianPopupClose();
        return;
      }
      /* rev220 (audit F-17): a focused date/color input under the layer still
         receives Enter/Space/arrows; those re-open the ENGINE popup on top of
         this layer (two layers at once). Swallow them while the layer is open. */
      var navKeys=["Enter"," ","Spacebar","ArrowUp","ArrowDown","ArrowLeft",
        "ArrowRight","Tab","PageUp","PageDown","Home","End"];
      if(navKeys.indexOf(ev.key)>=0){
        try{ev.preventDefault();ev.stopPropagation()}catch(e1){}
      }
      return;
    }
    if(ohsidianPopupNative()||!ev)return;
    var t=ev.target;
    var open=(ev.key==="Enter"||ev.key===" "||ev.key==="ArrowDown"||ev.key==="ArrowUp");
    if(!open)return;
    var sel=t&&t.closest?t.closest("select"):null;
    if(sel&&ohsidianPopupValidSelect(sel)){
      try{ev.preventDefault()}catch(e1){}
      if(ohsidianPopupOpenSelect(sel)){
        var focusEl=ohsidianPopupMenu&&
          ohsidianPopupMenu.querySelector(".menu-item.selected,.menu-item");
        if(focusEl&&focusEl.focus)try{focusEl.focus({preventScroll:true})}catch(e2){}
      }
      return;
    }
    var dateEl=t&&t.closest?t.closest('input[type="date"],input[type="datetime-local"]'):null;
    if(dateEl){
      var kind=ohsidianPopupDateKind(dateEl);
      if(!kind)return;
      try{ev.preventDefault()}catch(eD2){}
      ohsidianPopupOpenDate(dateEl,kind);
      return;
    }
    var col=t&&t.closest?t.closest('input[type="color"]'):null;
    if(col){
      if(!ohsidianPopupValidColor(col))return;
      try{ev.preventDefault()}catch(e3){}
      ohsidianPopupOpenColor(col);
    }
  }catch(e){ohsidianPopupFail(e)}
}
/* Install self-test: throwaway select through open→commit→change, plus a date
   layer build. Any failure switches the takeover off (native popups return)
   instead of leaving a dead control behind. */
function ohsidianPopupSelfTest(){
  var test=document.createElement("select");
  test.style.cssText="position:fixed;left:-9999px;top:-9999px;width:10px;height:10px;opacity:0";
  var a=document.createElement("option");a.value="ohs-a";a.textContent="A";
  var b=document.createElement("option");b.value="ohs-b";b.textContent="B";
  test.appendChild(a);test.appendChild(b);
  document.body.appendChild(test);
  var changed=0;
  test.addEventListener("change",function(){changed++});
  var ok=false;
  try{
    ok=ohsidianPopupOpenSelect(test,true)===true;
    var menu=document.querySelector(".ohsidian-select-menu");
    var items=menu?menu.querySelectorAll(".menu-item"):[];
    ok=ok&&!!menu&&items.length===2;
    if(ok){
      ohsidianPopupCommitSelect(items[1],test);
      ok=(test.value==="ohs-b"&&changed===1);
    }
  }finally{
    ohsidianPopupClose();
    try{test.parentNode.removeChild(test)}catch(eR){}
  }
  if(!ok)throw new Error("popup self-test failed");
  window.__ohsidianPopupSelftest="ok";
  try{window.__ohsidianPopupState={ok:true,mode:ohsidianPopupMode,selftest:"ok"}}catch(eST){}
}
function ohsidianPopupInstall(){
  if(window.__ohsidianPopupInstalled)return false;
  window.__ohsidianPopupInstalled=1;
  document.addEventListener("touchstart",ohsidianPopupOnOpen,true);
  document.addEventListener("mousedown",ohsidianPopupOnOpen,true);
  document.addEventListener("click",ohsidianPopupOnClick,true);
  document.addEventListener("keydown",ohsidianPopupOnKey,true);
  window.addEventListener("blur",function(){try{ohsidianPopupClose()}catch(e){}});
  window.addEventListener("resize",function(){try{ohsidianPopupClose()}catch(eR){}},true);
  window.addEventListener("scroll",function(evS){
    try{
      if(ohsidianPopupMenu&&evS&&evS.target&&evS.target.nodeType===1&&
        ohsidianPopupMenu.contains(evS.target))return;
      ohsidianPopupClose();
    }catch(eS){}
  },true);
  if(ohsidianPopupMode==="custom"){
    try{ohsidianPopupSelfTest()}catch(e){ohsidianPopupFail(e)}
  }else{
    /* The user restored the system default widgets: no probe, dormant. */
    try{window.__ohsidianPopupState={ok:true,mode:"native",selftest:"off(user)"}}catch(e0){}
  }
  return true;
}

/* Enabling from settings runs the self-test on demand; a failure must leave
   the user on the system default widgets (never a half-installed takeover). */
function ohsidianPopupEnsure(){
  try{ohsidianPopupInstall()}catch(eI){}
  if(ohsidianPopupMode!=="custom")return false;
  if(ohsidianPopupOk&&window.__ohsidianPopupSelftest==="ok")return true;
  try{
    ohsidianPopupSelfTest();
    return true;
  }catch(e){
    ohsidianPopupFail(e);
    return false;
  }
}
try{ohsidianPopupInstall()}catch(ePopupInstall){
  try{console.warn("[OHSidian] popup install failed: "+String((ePopupInstall&&ePopupInstall.message)||ePopupInstall))}catch(eL){}
}
/* Touch mode is single-window by design, but the engine's vault-open IPC
   always creates a NEW BrowserWindow (a separate OHOS mission). The chooser
   window then closes itself, and HarmonyOS restores focus to the mission that
   was active BEFORE the new one - the OLD vault window - so the user is left
   looking at the vault they just left and has to swipe/switch missions by
   hand ("在仓库管理页面选择仓库,窗口没有到新开的仓库,还是旧的").
   There is no API (this SDK has no moveAbilityToForeground) to raise a
   background mission, so the deterministic fix is the one the user did by
   hand: the newly opened vault window closes its siblings. Once the old
   window is gone, focus has nowhere else to go. Only vault windows do this -
   the starter chooser (starter.html) is excluded, and desktop/PC mode keeps
   multi-window behaviour. */
function reapSiblingVaultWindows(){
  try{
    if(location.href.indexOf("starter.html")>=0)return;
    var tries=0;
    var tick=function(){
      tries++;
      var again=false;
      try{
        var cfg=readMode();
        /* Audit A-01: judge by THIS window's mode, not the shared field - a
           popout renderer reading the main window's 'touch' used to run the
           touch-only sibling reaping and could close the main window. */
        var ownMode=resolveSystemMode(cfg);
        if(!cfg||ownMode===undefined){
          /* Mode file not readable yet (ArkTS write still in flight): retry
             and never act on an unknown mode - closing windows on a guess is
             not recoverable. */
          again=tries<6;
        }else if(ownMode==="touch"){
          var rem=require("@electron/remote");
          var BW=(rem&&rem.BrowserWindow)||(rem&&rem.getGlobal&&rem.getGlobal("BrowserWindow"));
          var cur=(rem&&rem.getCurrentWindow)?rem.getCurrentWindow():null;
          if(BW&&cur&&cur.id!==undefined&&cur.id!==null){
            /* Raise ourselves first: if the engine maps show()/moveTop() onto
               a window raise, this alone fixes the foreground, and it also
               means closing the old window cannot strand focus on an empty
               desktop. */
            try{if(cur.isVisible&&!cur.isVisible())cur.show()}catch(e0){}
            try{cur.moveTop()}catch(e1){}
            try{cur.focus()}catch(e2){}
            var others=BW.getAllWindows().filter(function(w){
              try{
                if(w.id===cur.id)return false;
                var u=(w.webContents&&w.webContents.getURL)?String(w.webContents.getURL()):"";
                if(/starter\.html|help|sandbox|devtools/i.test(u))return false;
                return true;
              }catch(e3){return false}
            });
            if(others.length){
              /* Do not close while this window may still be unmapped: the
                 system plays its "app leaves, the icon flies home" exit
                 animation when the last VISIBLE window of the app goes away,
                 which is the flash seen behind the switch. Wait (bounded) until
                 this window reports itself on screen, then take the siblings
                 off screen BEFORE terminating them: terminateSelf() on an
                 already backgrounded ability has no on-screen window left to
                 animate, so the old vault disappears without the transition. */
              var onScreen=true;
              try{if(cur.isVisible)onScreen=!!cur.isVisible()}catch(e4){}
              if(!onScreen&&tries<6){
                again=true;
              }else{
                for(var i=0;i<others.length;i++){
                  try{if(others[i].hide)others[i].hide()}catch(e5){}
                }
                (function(list){
                  setTimeout(function(){
                    for(var j=0;j<list.length;j++){
                      try{
                        if(!(list[j].isDestroyed&&list[j].isDestroyed()))list[j].close();
                      }catch(e6){}
                    }
                  },350);
                })(others);
                /* Keep retrying: close() is asynchronous, a sibling may refuse
                   to close (beforeunload) or a second vault window may appear. */
                again=tries<6;
              }
            }
          }
        }
      }catch(e5){
        again=tries<6;
      }
      if(again)setTimeout(tick,400);
    };
    setTimeout(tick,400);
  }catch(e){}
}
reapSiblingVaultWindows();
/* ===== OHS-SAFETY-LIB (patch rev 242) ======================================
   Dependency-free helpers for the file-safety fixes of the 2026-12-13 source
   audit. scripts/verify-safety.cjs SLICES THIS BLOCK OUT (between the exact
   OH-SAFETY-BEGIN / OH-SAFETY-END markers) and exercises it in Node against a
   real temporary directory tree, so the shipped logic and the tested logic are
   the same bytes - a string marker can prove a patch is present, only running
   the code proves it behaves.
     OHS-001  __ohsidianSaveBarrier    the save barrier ABORTS on a rejected or
                                       timed-out editor save; it never lets the
                                       copy start on a half-written vault.
     OHS-002  __ohsidianConfinePath    a textual prefix check cannot see an
                                       INTERMEDIATE DIRECTORY symlink; the real
                                       path of the target's parent is resolved
                                       and must stay inside the vault's real root.
     OHS-004  __ohsidianCallOrReject   a synchronous throw from the stock
                                       trashLocal becomes a Promise rejection,
                                       not a fake success.
     OHS-005  __ohsidianMigrateTree    copies through a sibling staging
                                       directory, verifies file count + total
                                       bytes, and only then publishes into the
                                       target - so a failed migration cleans up
                                       exactly what it created (an existing
                                       EMPTY target stays an empty directory).
   Keep the block free of DOM / Electron / global state. */
/* OH-SAFETY-BEGIN */
function __ohsidianRealPathInside(rootReal,targetReal,pathMod){
  try{
    if(typeof rootReal!=="string"||typeof targetReal!=="string")return false;
    if(rootReal===targetReal)return true;
    var rel=pathMod.relative(rootReal,targetReal);
    if(!rel)return false;
    if(pathMod.isAbsolute(rel))return false;
    if(rel===".."||rel.indexOf(".."+pathMod.sep)===0)return false;
    return true;
  }catch(eInside){return false}
}
/* Resolve the vault root and the target's PARENT through the filesystem, then
   compare real paths. A parent that cannot be resolved (missing / dangling /
   permission denied) fails closed. The final path component is intentionally
   NOT resolved: if it is a symlink, the trash move relocates the link itself
   (rename), never the object it points at. */
function __ohsidianConfinePath(baseResolved,relText,fsMod,pathMod){
  try{
    if(!baseResolved||!relText)return{ok:false,reason:"empty"};
    var baseNorm=pathMod.resolve(baseResolved);
    var src=pathMod.resolve(baseNorm,relText);
    if(src===baseNorm||src.indexOf(baseNorm+pathMod.sep)!==0){
      return{ok:false,reason:"text-escape"};
    }
    var baseReal,parentReal;
    try{baseReal=fsMod.realpathSync(baseNorm)}catch(eB){return{ok:false,reason:"base-unresolvable"}}
    try{parentReal=fsMod.realpathSync(pathMod.dirname(src))}catch(eP){return{ok:false,reason:"parent-unresolvable"}}
    if(!__ohsidianRealPathInside(baseReal,parentReal,pathMod))return{ok:false,reason:"real-escape"};
    return{ok:true,src:src,baseReal:baseReal,parentReal:parentReal};
  }catch(eConfine){return{ok:false,reason:"error:"+(eConfine&&eConfine.message||eConfine)}}
}
/* OHS-001. Resolves only when every save settled successfully. A rejection or
   the timeout rejects with a distinguishable message; the caller must abort the
   migration and copy NOTHING. */
function __ohsidianSaveBarrier(promises,timeoutMs){
  return new Promise(function(resolve,reject){
    var list=Array.isArray(promises)?promises:[];
    var ms=(typeof timeoutMs==="number"&&timeoutMs>0)?timeoutMs:3000;
    var done=false;
    var timer=null;
    var finish=function(err){
      if(done)return;
      done=true;
      if(timer){try{clearTimeout(timer)}catch(eT){}}
      if(err)reject(err);else resolve({count:list.length});
    };
    timer=setTimeout(function(){finish(new Error("save-timeout"))},ms);
    var firstErr=null;
    var wrapped=list.map(function(p){
      return Promise.resolve(p).then(function(){},function(e){
        if(!firstErr)firstErr=e;
      });
    });
    Promise.all(wrapped).then(function(){
      finish(firstErr?((firstErr instanceof Error)?firstErr:new Error(String(firstErr))):null);
    },function(eAll){finish(eAll instanceof Error?eAll:new Error(String(eAll)))});
  });
}
/* OHS-004: run a stock adapter call that may throw SYNCHRONOUSLY and always
   return a promise - a throw must surface as a rejected delete, never as a
   resolved one. */
function __ohsidianCallOrReject(fn,label){
  try{
    return Promise.resolve(fn());
  }catch(eSync){
    var err=(eSync instanceof Error)?eSync:new Error(String(eSync));
    if(label)err.message=label+": "+err.message;
    return Promise.reject(err);
  }
}
/* OHS-005 planning: never copy straight into the user's directory. A sibling
   staging directory is filled first; an already-existing EMPTY target is
   merged from it only after verification (mode "merge"), a new target is
   renamed into place atomically (mode "rename"). */
function __ohsidianMigrationPlan(target,exists,nonEmpty,pathMod,nowMs){
  try{
    if(nonEmpty)return{ok:false,reason:"target-non-empty"};
    var abs=pathMod.resolve(target);
    var parent=pathMod.dirname(abs);
    if(!parent||parent===abs)return{ok:false,reason:"bad-target"};
    var stamp=String((typeof nowMs==="number"&&nowMs>0)?nowMs:Date.now()).toString(36);
    return{
      ok:true,
      mode:exists?"merge":"rename",
      target:abs,
      parent:parent,
      staging:pathMod.join(parent,".ohsidian-migration-"+stamp+".tmp")
    };
  }catch(ePlan){return{ok:false,reason:"error:"+(ePlan&&ePlan.message||ePlan)}}
}
/* A destination is never allowed to be the source or one of its ancestors' own
   descendants: copying a vault into itself can recurse forever. */
function __ohsidianTargetInsideSource(srcNorm,dstNorm,pathMod){
  try{
    var s=pathMod.resolve(srcNorm),d=pathMod.resolve(dstNorm);
    if(s===d)return true;
    var rel=pathMod.relative(s,d);
    if(!rel)return true;
    if(pathMod.isAbsolute(rel))return false;
    return !(rel===".."||rel.indexOf(".."+pathMod.sep)===0);
  }catch(eT){return true}
}
/* Copy srcDir into staging, verify count+bytes, then publish into target and
   resolve with {mode,copied,skipped,files,bytes}. The whole staging tree - and
   ONLY what this run moved into the target - is removed on any failure. */
function __ohsidianMigrateTree(srcDir,target,fsMod,pathMod){
  return new Promise(function(resolve,reject){
    var stat=function(root){
      var files=0,bytes=0,symlinks=0;
      var walk=function(dir,depth){
        if(depth>64)throw new Error("目录嵌套过深，已停止迁移");
        var names=fsMod.readdirSync(dir);
        for(var i=0;i<names.length;i++){
          var p=pathMod.join(dir,names[i]);
          var st=fsMod.lstatSync(p);
          if(st.isSymbolicLink()){symlinks++;continue;}
          if(st.isDirectory())walk(p,depth+1);
          else{files++;bytes+=st.size}
        }
      };
      walk(root,0);
      return{files:files,bytes:bytes,symlinks:symlinks};
    };
    var copyTree=function(src,dst,depth,cb){
      if(depth>64)return cb(new Error("目录嵌套过深，已停止迁移"));
      fsMod.mkdir(dst,{recursive:true},function(eMk){
        if(eMk)return cb(eMk);
        fsMod.readdir(src,function(eRd,names){
          if(eRd)return cb(eRd);
          if(!names.length)return cb(null);
          var pending=names.length,fail=null;
          var done=function(e){if(e&&!fail)fail=e;if(--pending===0)cb(fail)};
          names.forEach(function(nm){
            var sp=pathMod.join(src,nm),dp=pathMod.join(dst,nm);
            fsMod.lstat(sp,function(eL,st){
              if(eL)return done(eL);
              if(st.isSymbolicLink())return done(null); /* reported as skipped */
              if(st.isDirectory())return copyTree(sp,dp,depth+1,done);
              fsMod.copyFile(sp,dp,function(eC){
                if(eC)return done(eC);
                try{fsMod.utimes(dp,st.atime,st.mtime,function(){done(null)})}
                catch(eU){done(null)}
              });
            });
          });
        });
      });
    };
    var exists=false;
    try{exists=fsMod.existsSync(target)}catch(eEx){exists=false}
    var nonEmpty=false;
    if(exists){
      try{
        var stT=fsMod.lstatSync(target);
        nonEmpty=!stT.isDirectory()||stT.isSymbolicLink()||fsMod.readdirSync(target).length>0;
      }catch(eNe){nonEmpty=true}
      if(nonEmpty)return reject(new Error("目标目录非空"));
    }
    var plan=__ohsidianMigrationPlan(target,exists,false,pathMod,Date.now());
    if(!plan||!plan.ok)return reject(new Error(plan&&plan.reason||"迁移计划失败"));
    var moved=[];
    var removeStaging=function(){
      try{fsMod.rmSync(plan.staging,{recursive:true,force:true})}catch(eRs){}
    };
    var fail=function(e){
      removeStaging();
      for(var i=0;i<moved.length;i++){
        try{fsMod.rmSync(pathMod.join(plan.target,moved[i]),{recursive:true,force:true})}catch(eRm){}
      }
      if(plan.mode==="rename"){
        try{
          var stNow=fsMod.lstatSync(plan.target);
          if(stNow.isDirectory()&&fsMod.readdirSync(plan.target).length===0)fsMod.rmdirSync(plan.target);
        }catch(eRt){}
      }
      reject(e instanceof Error?e:new Error(String(e)));
    };
    try{
      fsMod.mkdirSync(plan.parent,{recursive:true});
      removeStaging();
      fsMod.mkdirSync(plan.staging,{recursive:true});
    }catch(eMkDir){return reject(eMkDir)}
    var moveChildren=function(){
      var names=fsMod.readdirSync(plan.staging);
      for(var i=0;i<names.length;i++){
        fsMod.renameSync(pathMod.join(plan.staging,names[i]),pathMod.join(plan.target,names[i]));
        moved.push(names[i]);
      }
      try{fsMod.rmdirSync(plan.staging)}catch(eRd){}
    };
    copyTree(srcDir,plan.staging,0,function(errCopy){
      if(errCopy)return fail(errCopy);
      var srcStats,dstStats;
      try{srcStats=stat(srcDir);dstStats=stat(plan.staging)}
      catch(eSt){return fail(eSt)}
      if(srcStats.files!==dstStats.files||srcStats.bytes!==dstStats.bytes){
        return fail(new Error("复制校验失败：源 "+srcStats.files+" 个文件/"+srcStats.bytes+
          " 字节，目标 "+dstStats.files+" 个/"+dstStats.bytes+" 字节"));
      }
      try{
        if(plan.mode==="rename"){
          try{
            fsMod.renameSync(plan.staging,plan.target);
          }catch(eRen){
            /* Same parent directory, so this normally cannot fail; fall back to
               moving the children into a created target. */
            fsMod.mkdirSync(plan.target,{recursive:true});
            moveChildren();
          }
        }else{
          moveChildren();
        }
      }catch(ePub){return fail(ePub)}
      resolve({mode:plan.mode,copied:srcStats.files,skipped:srcStats.symlinks,
        files:srcStats.files,bytes:srcStats.bytes});
    });
  });
}
/* OH-SAFETY-END */
/* Migrate the current vault into a user-visible folder: HarmonyOS sandboxes
   app files, so a vault inside userData (the quick-start default) and its
   .trash can never be reached from 文件管理 or a PC. There is no API to
   expose a sandbox directory to the system browser (fileShare only grants
   access to specific apps); the system folder picker (DocumentViewPicker
   FOLDER mode + FILE_ACCESS_PERSIST, wired through the engine's
   showOpenDialog) grants access to real user storage instead. Copy every
   file of the current vault there - including .trash - then open the copy. */
function migrateVaultToVisibleFolder(){
  try{
    var v=window.app&&window.app.vault;
    if(!v){try{new Notice("OHSidian: 仓库未就绪")}catch(e){}return}
    if(globalThis.__ohsidianMigrating){try{new Notice("OHSidian: 迁移正在进行中，请稍候")}catch(e){}return}
    /* If the current vault lives in the app sandbox (userData, wiped on
       uninstall) and the Documents root is available, offer the ONE-TAP
       default migration: copy to <documents>/OHSidian/<当前仓库名> and
       reopen. Otherwise fall back to the directory picker. */
    var remote=require("@electron/remote");
    if(!remote||!remote.dialog){try{new Notice("OHSidian: 无法调起文件夹选择器")}catch(e){}return}
    var fsMod=require("fs"),pathMod=require("path");
    /* OHS-001 (source audit 2026-12-13): collect the save() promises AND their
       failures. The old code mapped every rejection to a resolved promise and
       ran a hard 3 s escape timer that started the copy regardless, so a failed
       or still-writing editor produced a half-written target vault. The barrier
       now ABORTS the migration instead (see __ohsidianSaveBarrier), which is
       also why the comment above can promise "copy what was saved". */
    var flushEditors=function(){
      var pending=[];
      try{
        if(window.app&&window.app.workspace&&typeof window.app.workspace.iterateAllLeaves==="function"){
          window.app.workspace.iterateAllLeaves(function(leaf){
            try{
              /* BUG-001: never let a text view write a media file back. If a
                 markdown leaf ever points at a video - which is what the
                 layout sync used to produce - save() re-encodes the raw bytes
                 as text, and that is exactly how a 182 MiB sample in this
                 round was destroyed. */
              var vf=(leaf&&leaf.view&&leaf.view.file&&leaf.view.file.path)?leaf.view.file.path:"";
              if(vf&&!ohsidianLeafAcceptsPath(vf)){
                try{console.warn("[OHSidian] skip save of non-text view:",vf)}catch(eL){}
                return;
              }
              if(leaf&&leaf.view&&typeof leaf.view.save==="function"){
                /* A synchronous throw must reject, not vanish (OHS-004 class
                   of bug: a swallowed save looked like success). */
                pending.push(__ohsidianCallOrReject(function(){return leaf.view.save()},
                  "编辑器保存"));
              }
            }catch(eS){
              pending.push(Promise.reject(eS instanceof Error?eS:new Error(String(eS))));
            }
          });
        }
      }catch(e){}
      return pending;
    };
    /* Run cb(null) only when every editor save really finished. cb(err) means
       the caller must ABORT: a rejected save or a save that stayed pending for
       3 s is a hard failure, never a reason to copy anyway. */
    var flushThen=function(cb){
      var p;
      try{p=flushEditors()}catch(e){p=[Promise.reject(e instanceof Error?e:new Error(String(e)))]}
      __ohsidianSaveBarrier(p,3000).then(function(){try{cb(null)}catch(eCb){}},
        function(err){try{cb(err instanceof Error?err:new Error(String(err)))}catch(eCb2){}});
    };
    /* Audit A-07: a broken/disabled plugin whose save() never resolves must not
       make migration IMPOSSIBLE forever. Only the TIMEOUT case gets an explicit
       escape hatch, and the copy still runs on the current on-disk content.
       A save() that explicitly FAILED stays a hard abort (we know it is
       unsaved). */
    var migrateAnyway=function(target,why){
      try{
        if(!remote||!remote.dialog||typeof remote.dialog.showMessageBox!=="function"){
          try{new Notice("OHSidian: 迁移已取消 —— "+why+"（无可用确认对话框）",8000)}catch(eN){}
          return;
        }
        remote.dialog.showMessageBox({
          type:"warning",
          buttons:["取消迁移","仍然迁移"],
          defaultId:0,
          cancelId:0,
          title:"编辑器保存未完成",
          message:"有编辑器在 3 秒内没有完成保存。",
          detail:why+"\n\n仍然迁移只复制当前磁盘内容：这些编辑器里尚未保存的修改不会进入新仓库；已保存的文件不受影响。"
        }).then(function(res){
          if(res&&res.response===1){startMigration(target);return}
          try{new Notice("OHSidian: 已取消迁移，未复制任何文件")}catch(eN2){}
        },function(){try{new Notice("OHSidian: 已取消迁移，未复制任何文件")}catch(eN3){}});
      }catch(eDlg){
        try{new Notice("OHSidian: 迁移已取消 —— "+why,8000)}catch(eN4){}
      }
    };
    var dirNonEmpty=function(p){
      try{
        if(!fsMod.existsSync(p))return false;
        var st=fsMod.lstatSync(p);
        if(st.isSymbolicLink())return true;
        if(!st.isDirectory())return true;
        return fsMod.readdirSync(p).length>0;
      }catch(e){return true}   /* unknown -> treat as non-empty (never overwrite) */
    };
    var startMigration=function(target){
      var srcDir;
      try{srcDir=v.adapter.getFullPath("/")}catch(e){}
      if(!srcDir){try{new Notice("OHSidian: 无法定位仓库根目录")}catch(e){}return}
      var norm=function(p){try{return pathMod.resolve(p)}catch(e){return p}};
      var srcNorm=norm(srcDir),dstNorm=norm(target);
      if(__ohsidianTargetInsideSource(srcNorm,dstNorm,pathMod)){
        try{new Notice("OHSidian: 目标目录在当前仓库内,请选择仓库以外的位置")}catch(e){}return;
      }
      /* Never merge into a non-empty directory: the copy would overwrite
         silently and a repeated migration would roll the copy back. */
      if(dirNonEmpty(target)){
        try{new Notice("OHSidian: 目标目录非空，请选择空目录或新建目录（已取消，未写入任何文件）")}catch(e){}return;
      }
      globalThis.__ohsidianMigrating=true;
      try{new Notice("OHSidian: 开始迁移仓库到 "+target)}catch(e){}
      /* OHS-005: __ohsidianMigrateTree stages the copy in a sibling directory,
         verifies file count + total bytes, and only then publishes it into the
         target. A failure (or a mismatch) leaves NEITHER a half-copied target
         NOR an unusable non-empty directory behind. */
      __ohsidianMigrateTree(srcDir,target,fsMod,pathMod).then(function(stats){
        globalThis.__ohsidianMigrating=false;
        var n=(stats&&typeof stats.copied==="number")?stats.copied:0;
        var sk=(stats&&typeof stats.skipped==="number")?stats.skipped:0;
        try{new Notice("OHSidian: 已复制 "+n+" 个文件到 "+target+"（跳过软链接 "+sk+
          " 个，已校验文件数与总字节），正在打开新仓库…")}catch(e){}
        try{
          /* Same dead handle as the console bridge: @electron/remote has no
             ipcRenderer (audit 2026-11-22, P1 follow-up), so the last step of
             "migrate vault to a visible folder" always failed with
             "Cannot read properties of undefined". */
          var vaultIpc=ohsidianIpcRenderer();
          if(!vaultIpc)throw new Error("ipcRenderer unavailable");
          var r=vaultIpc.sendSync("vault-open",target,!1);
          if(r!==!0){try{new Notice("OHSidian: 打开新仓库返回 "+r)}catch(e){}}
        }catch(e){try{new Notice("OHSidian: 打开新仓库失败 "+e.message)}catch(e2){}}
      },function(err){
        globalThis.__ohsidianMigrating=false;
        try{new Notice("OHSidian: 迁移失败 "+(err&&err.message||err)+
          "（未保留半成品副本，源仓库未改动；目标目录保持迁移前的状态）")}catch(e){}
      });
    };
    var pickMigration=function(){
      var docsRoot=documentsDirPath(readMode());
      var opts={properties:["openDirectory","createDirectory"],buttonLabel:"迁移仓库到这里"};
      if(docsRoot)opts.defaultPath=pathMod.join(docsRoot,"OHSidian");
      remote.dialog.showOpenDialog(opts).then(function(res){
        try{
          if(!res||!res.filePaths||!res.filePaths.length)return;
          var target=res.filePaths[0];
          flushThen(function(err){
            if(err){
              /* A-07: timeout -> offer the explicit escape hatch; an actual
                 save failure (err.message !== 'save-timeout') stays a hard
                 abort because its content is known-unsaved. */
              if(err.message==="save-timeout"){migrateAnyway(target,"编辑器保存超时。");return}
              try{new Notice("OHSidian: 迁移已取消 —— 编辑器保存失败（"+err.message+
                "）。未复制任何文件，请处理该编辑器后重试。",8000)}catch(eN){}
              return;
            }
            startMigration(target);
          });
        }catch(e){try{new Notice("OHSidian: 迁移失败 "+e.message)}catch(e2){}}
      },function(){/* canceled by user */});
    };
    var docsDir=documentsDirPath(readMode())||null;
    var inSandbox=false;
    try{
      var cur=v.adapter.getFullPath("/");
      var ud=require("@electron/remote").app.getPath("userData");
      var relSandbox=cur&&ud?pathMod.relative(ud,cur):"";
      inSandbox=!!(cur&&ud&&relSandbox&&relSandbox.indexOf("..")!==0&&!pathMod.isAbsolute(relSandbox));
    }catch(e){}
    if(docsDir&&inSandbox){
      /* one-tap default migration into the visible Documents root */
      var name=pathMod.basename(v.adapter.getFullPath("/"))||"Obsidian Vault";
      name=String(name).replace(/[\\\/:*?\"<>|]/g,"_").replace(/^\.+$/,"_")||"Obsidian Vault";
      var dest=pathMod.join(docsDir,"OHSidian",name);
      for(var i=2;dirNonEmpty(dest);i++){
        dest=pathMod.join(docsDir,"OHSidian",name+" ("+i+")");
      }
      try{new Notice("OHSidian: 当前仓库在应用沙箱内,卸载会丢数据。开始迁移到 "+dest+" …")}catch(e){}
      flushThen(function(err){
        if(err){
          if(err.message==="save-timeout"){migrateAnyway(dest,"编辑器保存超时。");return}
          try{new Notice("OHSidian: 迁移已取消 —— 编辑器保存失败（"+err.message+
            "）。未复制任何文件，请处理该编辑器后重试。",8000)}catch(eN){}
          return;
        }
        startMigration(dest);
      });
    }else{
      pickMigration();
    }
  }catch(e){}
}
/* TODO 7: "system fonts" as a first-class choice. Obsidian's font settings
   write interfaceFontFamily/textFontFamily/monospaceFontFamily, which land
   as --font-*-override and beat our HarmonyOS Sans default. The command
   below clears all three overrides so the UI falls back to the (patched)
   system-font default. The out-of-the-box state already IS system fonts
   (empty overrides), so the default needs no extra plumbing. */
function restoreSystemFonts(){
  try{
    var v=window.app&&window.app.vault;
    if(!v||typeof v.setConfig!=="function"){try{new Notice("OHSidian: 仓库未就绪")}catch(e){}return}
    v.setConfig("interfaceFontFamily","");
    v.setConfig("textFontFamily","");
    v.setConfig("monospaceFontFamily","");
    try{
      var b=document.body;
      ["--font-interface-override","--font-text-override","--font-monospace-override","--font-print-override"]
        .forEach(function(k){b.style.removeProperty(k)});
    }catch(e){}
    try{window.app.workspace.trigger("css-change")}catch(e){}
    try{new Notice("OHSidian: 已恢复系统字体 (HarmonyOS Sans)")}catch(e){}
  }catch(e){}
}
/* ===== PANDOC ENVIRONMENT DIAGNOSTICS =====
   The reported failure message is
     /bin/sh: /storage/.../.harmonybrew/bin/pandoc: inaccessible or not found
   and toybox merges ENOENT (gone / dangling symlink) with EACCES (exists but
   not executable) into that one sentence, so the cause cannot be read off the
   message. This check separates them in one click: file layer (lstat /
   realpath / stat / access X_OK) plus one real execve of `--version`, then
   shows the whole result in a dialog.
   Status: permanent (was introduced as the BUG-004 probe). The verdict table
   now also covers the two shapes the audit of the diagnostic itself found:
   EPERM (kernel/signature refusal - the harmonybrew adhoc binary case) and
   "target is a directory" (a Cellar keg directory is not a binary, and a
   directory target always fails with EACCES). Keep the verdict table in sync
   with docs/PLATFORM-ADAPTATION.md A6. */
/* Pandoc environment check - a FEATURE, not a throwaway probe.
   Product shape: the path is a setting (OHSidian → Pandoc), the check only runs
   when asked, results are shown in place, and nothing here fires at startup.
   rev211: the DEFAULT path is the built-in pandoc engine location (published
   as pandocDir by ArkTS); a user-typed path wins and is remembered in
   ohsidian-ui-prefs.json. */
function ohsidianBuiltinPandocDir(){
  try{
    var p=window.__ohsidianPandoc;
    if(p&&typeof p.dir==="function"){var d=p.dir();if(d)return d}
  }catch(e0){}
  try{var m=readMode();if(m&&m.pandocDir)return m.pandocDir}catch(e1){}
  return "";
}
var OHSIDIAN_PANDOC_DEFAULT=(function(){
  try{
    var p=window.__ohsidianPandoc;
    if(p&&typeof p.dir==="function"){var d=p.dir();if(d)return d}
  }catch(e0){}
  try{var m=readMode();if(m&&m.pandocDir)return m.pandocDir}catch(e1){}
  return "/storage/Users/currentUser/.harmonybrew/bin/pandoc";
})();
function ohsidianPandocPath(){
  try{
    var p=ohsidianReadUiPrefs().pandocPath;
    if(typeof p==="string"&&p.trim())return p.trim();
  }catch(e){}
  return OHSIDIAN_PANDOC_DEFAULT;
}
function ohsidianSetPandocPath(v){
  try{
    var prefs=ohsidianReadUiPrefs();
    var s=String(v||"").trim();
    var builtin=ohsidianBuiltinPandocDir();
    if(!s||s===OHSIDIAN_PANDOC_DEFAULT||(builtin&&s===builtin))delete prefs.pandocPath;
    else prefs.pandocPath=s;
    return ohsidianWriteUiPrefs(prefs);
  }catch(e){return false}
}
/* NF-019/F-2 (audit 2026-11-22): scripts/patches/pandoc-wasm.js hooks
   Module._load, so ANY require("child_process") in this renderer - including the
   two probes below - gets the pandoc shim. Until rev213 that shim answered every
   sync call with a fabricated result, so an external path that was never
   executed was reported as "能启动，但退出码 127 —— 路径没问题，问题在这个程序内部"
   (the exact reverse diagnosis the HB-2 fix had removed). The shim now passes
   non-pandoc calls through AND exposes the original module; the probes use it.
   The report prints which execution surface it measured, so "built-in engine
   took over" can never masquerade as a platform verdict. */
function ohsidianRealChildProcess(){
  try{
    var p=window.__ohsidianPandoc;
    if(p&&p.realChildProcess&&typeof p.realChildProcess.spawnSync==="function")return p.realChildProcess;
  }catch(e0){}
  try{
    var cp=require("child_process");
    if(cp&&cp.__ohsidianPandocReal&&typeof cp.__ohsidianPandocReal.spawnSync==="function")return cp.__ohsidianPandocReal;
  }catch(e1){}
  return null;
}
function ohsidianPandocExecSurface(){
  return ohsidianRealChildProcess()?"原始 child_process（直测 execve）":"内置引擎已接管（无原始 child_process）";
}
function ohsidianProbeExecutable(exePath,opt){
  opt=opt||{};
  var out={path:exePath,isLink:false,target:"",exists:false,size:0,mode:"",execBits:false,
    xOk:false,fsErr:"",verdict:"unknown",human:"",errno:"",status:null,signal:null,version:"",
    dirOk:false,isDir:false};
  var fs2,np;
  try{fs2=require("fs");np=require("path")}catch(e){out.verdict="no-node";out.human="渲染进程里没有 Node 的 fs";return out}
  var probePath=exePath;
  try{
    var ls=fs2.lstatSync(exePath);
    out.isLink=!!(ls.isSymbolicLink&&ls.isSymbolicLink());
    if(out.isLink){
      out.target=fs2.realpathSync(exePath);   /* dangling link throws ENOENT here */
      probePath=out.target;
    }
    var st=fs2.statSync(probePath);
    out.exists=true;
    out.size=st.size;
    out.isDir=!!(st.isDirectory&&st.isDirectory());
    out.execBits=(st.mode&0o111)!==0;
    out.mode="0"+(st.mode&0o777).toString(8);
    try{fs2.accessSync(probePath,fs2.constants.X_OK);out.xOk=true}catch(eA){out.xOk=false}
    try{fs2.statSync(np.dirname(exePath));out.dirOk=true}catch(eD){out.dirOk=false}
  }catch(e){
    out.fsErr=(e&&e.code)?e.code:String(e);
    if(out.fsErr==="ENOENT"){
      out.verdict="missing";
      out.human=out.isLink?("软链接存在但目标不存在（悬空）："+exePath):("路径不存在或上级目录不可访问："+exePath);
    }else if(out.fsErr==="EACCES"){
      out.verdict="stat-eacces";
      out.human="连 stat 都被拒（EACCES）："+exePath+" —— 文件层面就读不到，exec 更不可能";
    }else{
      out.verdict="stat-error";
      out.human="文件预检失败（"+(out.fsErr||"?")+"）："+exePath;
    }
    return out;
  }
  /* The stat is already in hand, so "the target is a directory" costs no extra
     IO. Without this branch execve on a Cellar keg DIRECTORY answers EACCES and
     the old template blamed SELinux/sandbox (audit HB-3: the plugin's
     harmonybrew/Cellar/pandoc candidate is exactly this shape). */
  if(out.isDir){
    out.verdict="target-is-directory";
    out.human="目标是一个目录，不是可执行文件：execve 目录必然失败（EACCES），与 SELinux/沙箱无关。改成目录里的 bin/pandoc：" +
      exePath.replace(/\/+$/,"") + "/<版本>/bin/pandoc";
    return out;
  }
  if(opt.fsOnly){
    out.verdict=(out.execBits&&out.xOk)?"fs-ok":"fs-suspect";
    out.human="仅文件预检：可执行位"+(out.execBits?"有":"无")+"，X_OK "+(out.xOk?"通过":"不通过")+"（不含 SELinux 裁决）";
    return out;
  }
  var cp;
  var realCp=ohsidianRealChildProcess();
  cp=realCp;
  out.execSurface=realCp?"real":"wrapped";
  if(!cp){try{cp=require("child_process")}catch(e){out.verdict="no-child_process";out.human="引擎没有提供 child_process，无法做 execve 探测";return out}}
  var r=null;
  try{
    r=cp.spawnSync(probePath,["--version"],{timeout:opt.timeout||2500,encoding:"utf8"});
  }catch(eS){
    out.verdict="spawn-threw";
    out.human="探测调用本身抛错："+String(eS&&eS.message||eS);
    return out;
  }
  if(!r){out.verdict="spawn-null";out.human="探测没有返回结果";return out}
  /* Defense in depth: if the shim (an older rev or a platform-variant hook)
     answers with its fabricated "unavailable" payload, say "taken over" instead
     of interpreting status=127 as "the program ran and failed internally". */
  if(!realCp&&r.error&&/OHSidian:\s*child_process|内置 pandoc/.test(String(r.error.message||""))){
    out.verdict="probe-taken-over";
    out.human="拿不到原始 child_process（内置 pandoc 引擎已接管执行面），无法直测 execve —— 不是路径或程序的问题";
    return out;
  }
  out.status=(typeof r.status==="number")?r.status:null;
  out.signal=r.signal||null;
  out.errno=(r.error&&(r.error.code||String(r.error.errno)))?r.error.code||String(r.error.errno):"";
  out.version=String(r.stdout||"").split("\n")[0].slice(0,120);
  if(out.errno==="ENOENT"){
    out.verdict="exec-enoent";
    out.human="execve 报 ENOENT：可执行文件或它的 #! 解释器不存在（软链接目标失效也算这个）";
  }else if(out.errno==="EACCES"){
    if(!out.execBits||!out.xOk){
      /* HB-8: the file layer already answered "no execute permission". That one
         is FIXABLE (chmod / reinstall), so it must not be reported as the
         platform refusal the old single EACCES sentence claimed. */
      out.verdict="exec-eacces-perm";
      out.human="execve 报 EACCES：执行位缺失或 X_OK 不通过（权限位 " + out.mode +
        "）—— 先 chmod +x 或重装该文件，这一条可以自己修";
    }else{
      out.verdict="exec-eacces";
      out.human="execve 报 EACCES：权限位正常但仍被拒绝执行 —— SELinux/沙箱限制，应用层绕不过去，只能换位置或换方案";
    }
  }else if(out.errno==="EPERM"){
    /* Audit HB-2: the harmonybrew binary is an adhoc/unsigned ELF, and the
       platform refuses execve of it from a strong-sandbox app domain. The old
       template fell through to the "exit code" tail and told the user the
       program had STARTED and failed internally - it never started at all.
       B-WS-6: in a WEAK-sandbox build that gate is already open, so the same
       errno means something else and must not repeat the signature story. */
    out.verdict="exec-eperm";
    if(opt.sandbox==="weak"){
      out.human="execve 报 EPERM：当前是弱沙箱（CUSTOM_SANDBOX 已授予），所以这不是签名裁决 —— 逐项查：文件所在分区是否 noexec / 文件是否损坏 / 架构是否相符；刚重签过 profile 的话先确认 ACL 真的生效（诊断里的沙箱形态应为「弱沙箱」）";
    }else{
      out.human="execve 报 EPERM：内核拒绝执行这个文件 —— 鸿蒙的强制代码签名 + 应用执行域裁决（与 SELinux 同级的系统策略），chmod/换路径/换调用方式都无效；" +
        "应用层无解，只能随包分发（HNP）、申请弱沙箱（CUSTOM_SANDBOX）或在系统终端（HiShell）里使用";
    }
  }else if(out.errno==="ENOEXEC"){
    out.verdict="exec-noexec";
    out.human="execve 报 ENOEXEC：不是本机可执行格式（架构不符或缺解释器）";
  }else if(out.errno==="ETXTBSY"){
    out.verdict="exec-txtbusy";
    out.human="execve 报 ETXTBSY：文件正被写入/占用，稍后重试";
  }else if(out.errno==="ETIMEDOUT"){
    out.verdict="timeout";
    out.human="探测超时（"+(opt.timeout||2500)+"ms）≠ 文件有问题：大文件首次执行含签名校验/冷启动，建议再点一次「检查」";
  }else if(out.status===0){
    out.verdict="ok";
    out.human="可以执行："+(out.version||"（无输出）");
  }else{
    out.verdict="exit-"+(out.status===null?("signal:"+out.signal):out.status);
    out.human="能启动，但退出码 "+(out.status===null?("signal:"+out.signal):out.status)+" —— 路径没问题，问题在这个程序内部";
  }
  return out;
}
function ohsidianPathReportLines(d){
  var L=[];
  L.push("结论: "+d.human);
  L.push("检查路径: "+d.path);
  L.push("是否软链接: "+(d.isLink?"是":"否")+(d.isLink?("  →  "+d.target):""));
  L.push("目标存在: "+(d.exists?"是":"否")+(d.exists?("  ("+d.size+" B)"):""));
  if(d.exists){
    L.push("目标类型: "+(d.isDir?"目录（不是可执行文件）":"文件"));
    L.push("权限位: "+d.mode+"   执行位: "+(d.execBits?"有":"无")+"   访问(X_OK): "+(d.xOk?"通过":"不通过"));
  }
  L.push("上级目录可读: "+(d.dirOk?"是":"否"));
  L.push("文件层错误: "+(d.fsErr||"无"));
  if(d.verdict!=="fs-ok"&&d.verdict!=="fs-suspect"&&d.verdict!=="target-is-directory"){
    L.push("execve 结果: errno="+(d.errno||"无")+"  exit="+(d.status===null?"-":String(d.status))+
      "  signal="+(d.signal||"无"));
    L.push("程序输出首行: "+(d.version||"（无）"));
  }
  L.push("");
  if(d.verdict==="exec-eacces-perm"){
    L.push("说明: 这是**可修**的问题——文件存在但没有执行权限。chmod +x 或重新安装该文件后再检查一次。");
  }else if(d.verdict==="exec-eacces"){
    L.push("说明: 文件层检查通过、execve 仍被拒 → 这是系统级执行限制（不是路径写错，也不是文件损坏）。");
  }else if(d.verdict==="exec-eperm"){
    L.push("说明: 程序根本没有启动 —— 平台在 execve 处拒绝了这个文件（强制代码签名 + 应用执行域裁决）。");
    L.push("      这不是路径写错、不是权限位问题、也不是程序内部报错；应用侧改路径/chmod/换调用方式都不会改变结局。");
    L.push("      下一步可以做三件事：");
    L.push("      ① 在系统终端（HiShell）里执行同一路径的 --version —— 若那里能跑，就坐实是执行域差异；");
    L.push("      ② 把插件 data.json 里的路径与上面「候选」逐字对齐（插件读的是它自己的配置）；");
    L.push("      ③ 临时绕行：改为导出 Markdown，再到电脑上用 pandoc 转换（本应用不执行外部二进制是平台策略，不是缺功能）。");
    L.push("      长远方向是随包分发（HNP）或申请弱沙箱权限，属于产品路线决策；见 docs/PLATFORM-ADAPTATION.md A6。");
  }else if(d.verdict==="target-is-directory"){
    L.push("说明: 插件配置指向的是一个 keg 目录。execve 目录永远失败（EACCES），与 SELinux/沙箱无关。");
    L.push("      正确写法是目录里的可执行文件全路径（Cellar/pandoc/<版本>/bin/pandoc）。");
  }else if(d.verdict==="missing"){
    L.push("说明: 路径或软链接目标不存在 → 重新安装/修正链接即可，应用层可以顺手做路径预检。");
  }else if(d.verdict==="ok"){
    L.push("说明: 这条路径可以被执行 → 插件失败的原因在别处（例如插件里填的路径不是这一条、或 cwd/env 不同）。");
  }
  return L;
}
/* Clipboard helper shared by the diagnostics surfaces. The embedded Electron
   renderer may refuse navigator.clipboard (permission policy / no user
   activation), so the deprecated textarea + execCommand("copy") path - still
   the only one that works there - is the fallback. cb(ok) fires exactly once,
   synchronously or from the promise, never twice. */
function ohsidianCopyText(text,cb){
  cb=cb||function(){};
  var settled=false;
  var settle=function(ok){
    if(settled)return;
    settled=true;
    try{cb(ok)}catch(e){}
  };
  var legacyCopy=function(){
    try{
      var ta=document.createElement("textarea");
      ta.value=(text===undefined||text===null)?"":String(text);
      ta.setAttribute("readonly","");
      ta.style.cssText="position:fixed;top:0;left:0;width:1px;height:1px;"+
        "padding:0;border:0;opacity:0;";
      document.body.appendChild(ta);
      var ok=false;
      try{
        ta.select();
        try{ta.setSelectionRange(0,ta.value.length)}catch(eSel){}
        ok=!!document.execCommand("copy");
      }catch(eExec){ok=false}
      try{document.body.removeChild(ta)}catch(eDel){}
      settle(ok);
    }catch(e){settle(false)}
  };
  try{
    var nc=navigator.clipboard;
    if(nc&&typeof nc.writeText==="function"){
      var pr=nc.writeText(text);
      /* Electron 22 returns undefined from writeText(); Electron >= 28
         returns a Promise. Treat a non-Promise return as success, a rejected
         Promise as "fall back", so a refused clipboard still copies. */
      if(pr&&typeof pr.then==="function"){
        pr.then(function(){settle(true)},function(){legacyCopy()});
        return;
      }
      settle(true);
      return;
    }
  }catch(e){}
  legacyCopy();
}
function ohsidianShowReportModal(title,lines,onClose){
  try{
    var d=document,body=d.body;
    var back=d.createElement("div");
    back.style.cssText="position:fixed;inset:0;z-index:2147483600;background:rgba(0,0,0,.45);"+
      "display:flex;align-items:center;justify-content:center;padding:24px";
    var panel=d.createElement("div");
    panel.style.cssText="max-width:760px;width:100%;max-height:82vh;overflow:auto;"+
      "background:var(--background-primary,#fff);color:var(--text-normal,#222);"+
      "border:1px solid var(--background-modifier-border,#ccc);border-radius:12px;"+
      "padding:18px 20px;box-shadow:0 14px 44px rgba(0,0,0,.38);font-size:13px;line-height:1.55";
    var h=d.createElement("div");
    h.style.cssText="font-weight:600;font-size:15px;margin-bottom:10px";
    h.textContent=title;
    var pre=d.createElement("pre");
    pre.style.cssText="white-space:pre-wrap;word-break:break-all;margin:0 0 14px;padding:12px;"+
      "border-radius:8px;background:var(--background-secondary,#f2f2f2);font-size:12px;"+
      "max-height:50vh;overflow:auto";
    pre.textContent=lines.join("\n");
    var row=d.createElement("div");
    row.style.cssText="display:flex;gap:8px;justify-content:flex-end";
    var btnCss="padding:6px 12px;border-radius:8px;cursor:pointer;font-size:13px;"+
      "border:1px solid var(--background-modifier-border,#ccc)";
    var copy=d.createElement("button");
    copy.textContent="复制详细信息";
    copy.style.cssText=btnCss+";background:var(--interactive-normal,#eee);color:inherit";
    copy.addEventListener("click",function(){
      try{navigator.clipboard.writeText(title+"\n"+lines.join("\n"));copy.textContent="已复制"}catch(e){copy.textContent="复制失败"}
    });
    var done=false;
    var finish=function(){
      if(done)return;done=true;
      try{back.remove()}catch(e){}
      try{if(typeof onClose==="function")onClose()}catch(e2){}
    };
    var ok=d.createElement("button");
    ok.textContent="关闭";
    ok.style.cssText=btnCss+";background:var(--interactive-accent,#7b6cf6);color:var(--text-on-accent,#fff)";
    ok.addEventListener("click",finish);
    row.appendChild(copy);row.appendChild(ok);
    panel.appendChild(h);panel.appendChild(pre);panel.appendChild(row);
    back.appendChild(panel);
    back.addEventListener("click",function(ev){if(ev.target===back)finish()});
    body.appendChild(back);
    return back;
  }catch(e){
    try{new Notice(title+"\n"+lines.join("\n"),20000)}catch(e2){}
  }
}
/* rev211: only one diagnostic may run/show at a time. The lock is released
   when its report modal closes (or immediately on a synchronous failure). */
var __ohsidianDiagBusy=false;
function ohsidianDiagRunWithLock(btn,run){
  if(__ohsidianDiagBusy){
    try{new Notice("OHSidian: 已有诊断在运行，请先关闭当前报告")}catch(eN){}
    return;
  }
  __ohsidianDiagBusy=true;
  var label=btn?btn.textContent:"";
  if(btn){btn.disabled=true;btn.textContent="运行中…"}
  var released=false;
  var release=function(){
    if(released)return;released=true;
    __ohsidianDiagBusy=false;
    if(btn){btn.disabled=false;btn.textContent=label||"运行"}
  };
  try{run(release)}catch(e){release();try{new Notice("OHSidian: 诊断失败 "+String((e&&e.message)||e))}catch(e2){}}
}
/* Where the two pandoc plugins actually keep their configured binary.
   obsidian-pandoc (OliverBalfour): settings.pandoc, data.json key "pandoc".
   pandoc-gui (pan4ratte): platform-keyed path setting. Neither schema is
   hardcoded here - every string value that looks like a pandoc binary is
   collected, so a plugin update that renames its key cannot hide the answer. */
function ohsidianPluginPandocPaths(){
  var out=[],seen={};
  try{
    var fs2=require("fs"),np=require("path"),remote=require("@electron/remote");
    var base="";
    try{base=window.app.vault.adapter.getBasePath()}catch(eB){base=remote.app.getPath("userData")}
    var dirs=[];
    try{dirs=fs2.readdirSync(np.join(base,".obsidian","plugins"))}catch(eD){dirs=[]}
    var walk=function(v,depth,src){
      if(depth>5||v===null||v===undefined)return;
      if(typeof v==="string"){
        var s=v.replace(/^"+|"+$/g,"");
        if(/pandoc(\.exe)?$/i.test(s)&&s.length<512&&!seen[s]){seen[s]=1;out.push({path:s,source:src})}
        return;
      }
      if(typeof v==="object"){
        for(var k in v){try{walk(v[k],depth+1,src)}catch(eW){}}
      }
    };
    for(var i=0;i<dirs.length;i++){
      var p=np.join(base,".obsidian","plugins",dirs[i],"data.json");
      try{walk(JSON.parse(fs2.readFileSync(p,"utf8")),0,dirs[i]+"/data.json")}catch(eF){}
    }
  }catch(e){}
  var wanted=ohsidianPandocPath();
  if(!seen[wanted]){out.push({path:wanted,source:"OHSidian 设置里的路径"})}
  return out;
}
/* The two plugins fail in completely different places, so probe BOTH ways:
   spawn() directly (obsidian-pandoc) and /bin/sh -c "path --version"
   (pandoc-gui). One failing while the other works points at shell/quoting,
   both failing at the same errno points at the file or the platform. */
function ohsidianProbeExecModes(exePath,timeout){
  var res={direct:{errno:"",status:null,out:"",err:""},
    shell:{errno:"",status:null,out:"",err:""}};
  var cp;
  var realCp=ohsidianRealChildProcess();
  cp=realCp;
  res.surface=realCp?"real":"wrapped";
  if(!cp){try{cp=require("child_process")}catch(e){res.direct.errno="no-child_process";res.shell.errno="no-child_process";return res}}
  try{
    var r=cp.spawnSync(exePath,["--version"],{timeout:timeout||2000,encoding:"utf8"});
    res.direct.errno=(r&&r.error&&(r.error.code||String(r.error.errno)))||"";
    res.direct.status=(r&&typeof r.status==="number")?r.status:null;
    res.direct.out=String((r&&r.stdout)||"").split("\n")[0].slice(0,90);
    res.direct.err=String((r&&r.stderr)||"").split("\n")[0].slice(0,160);
  }catch(e1){res.direct.errno="throw";res.direct.err=String(e1&&e1.message||e1)}
  try{
    /* Handover HB-11: hand the path over as $0 instead of pasting it into the
       command string. A plugin-configured path containing spaces, quotes,
       semicolons or $(...) used to be interpreted by the shell - which both
       executed attacker-controlled text and produced the "direct execve works,
       /bin/sh fails" false divergence this probe exists to explain. */
    var r2=cp.spawnSync("/bin/sh",["-c",'"$0" --version',exePath],{timeout:timeout||2000,encoding:"utf8"});
    res.shell.errno=(r2&&r2.error&&(r2.error.code||String(r2.error.errno)))||"";
    res.shell.status=(r2&&typeof r2.status==="number")?r2.status:null;
    res.shell.out=String((r2&&r2.stdout)||"").split("\n")[0].slice(0,90);
    res.shell.err=String((r2&&r2.stderr)||"").split("\n")[0].slice(0,160);
  }catch(e2){res.shell.errno="throw";res.shell.err=String(e2&&e2.message||e2)}
  return res;
}
/* One sweep over: the path from the settings row, then whatever the installed
   plugins actually point at (so a mismatch is visible instead of guessed).
   Pure: returns {lines, report}; showing or writing is the caller's business. */
function ohsidianVerdictLabel(v){
  var m={ok:"可执行",missing:"路径不存在", "exec-eperm":"平台拒绝执行（EPERM）",
    "exec-eacces":"被拒绝执行（EACCES/沙箱）", "exec-eacces-perm":"缺执行权限（可修）",
    "target-is-directory":"目标是目录（不是可执行文件）", "exec-enoent":"可执行文件或解释器缺失",
    "exec-noexec":"架构或格式不符", "exec-txtbusy":"文件被占用", "timeout":"执行超时（再点一次检查）",
    "fs-ok":"文件层通过（未实测执行）", "fs-suspect":"文件层可疑", "stat-eacces":"连 stat 都被拒",
    "stat-error":"文件预检失败", "no-node":"渲染进程没有 fs", "no-child_process":"引擎没有 child_process",
    "spawn-threw":"探测调用抛错", "spawn-null":"探测无结果", "probe-taken-over":"内置引擎已接管执行面（无法直测）"};
  return m[v]||v||"?";
}
function ohsidianBuildPandocReport(){
  var sandbox=ohsidianSandboxMode();
  var lines=ohsidianDiagHead();
  var report={configured:ohsidianPandocPath(),sandbox:sandbox,candidates:[],at:new Date().toISOString()};
  var cands=[{path:report.configured,source:"设置"}];
  try{
    var extra=ohsidianPluginPandocPaths();
    for(var x=0;x<extra.length;x++){
      var dup=false;
      for(var y=0;y<cands.length;y++){if(cands[y].path===extra[x].path)dup=true}
      if(!dup)cands.push(extra[x]);
    }
  }catch(eC){}
  lines.push("");lines.push("▍外部");
  lines.push("执行面: "+ohsidianPandocExecSurface());
  lines.push("配置: "+report.configured);
  lines.push("候选: "+cands.length);
  for(var i=0;i<cands.length;i++){
    var c=cands[i],d=null;
    var builtinDir=ohsidianBuiltinPandocDir();
    lines.push("候选"+(i+1)+": "+c.path);
    if(builtinDir&&c.path===builtinDir){
      lines.push("  来源: "+c.source);
      lines.push("  类型: 内置(WASM)");
      report.candidates.push({source:c.source,builtin:true});
      continue;
    }
    try{d=ohsidianProbeExecutable(c.path,{timeout:2000,sandbox:sandbox})}catch(eP){d=null}
    if(!d){lines.push("  来源: "+c.source);lines.push("  类型: probe-error");continue}
    lines.push("  来源: "+c.source);
    lines.push("  类型: "+(d.verdict||"?"));
    if(d.size!==undefined)lines.push("  大小: "+d.size);
    if(d.mode!==undefined)lines.push("  权限: "+d.mode);
    if(d.verdict==="target-is-directory"){
      report.candidates.push({source:c.source,file:d,direct:null,shell:null});
      continue;
    }
    if(c.path.charAt(0)!=="/"){
      lines.push("  execve: skipped (relative)");
      report.candidates.push({source:c.source,file:d,direct:null,shell:null});
      continue;
    }
    var modes=ohsidianProbeExecModes(c.path,2000);
    lines.push("  execve: "+(modes.direct.errno?("errno="+modes.direct.errno):("exit="+(modes.direct.status===null?"-":String(modes.direct.status)))));
    lines.push("  shell: "+(modes.shell.errno?("errno="+modes.shell.errno):("exit="+(modes.shell.status===null?"-":String(modes.shell.status)))));
    report.candidates.push({source:c.source,file:d,direct:modes.direct,shell:modes.shell});
  }
  lines.push("");
  lines.push("沙箱: "+(sandbox||"unknown"));
  return {lines:ohsidianCompactLines(lines),report:report};
}
function ohsidianWritePandocReport(report){
  try{
    var fs2=require("fs"),np=require("path"),remote=require("@electron/remote");
    var out=np.join(remote.app.getPath("userData"),"ohsidian-pandoc-check.json");
    fs2.writeFileSync(out,JSON.stringify(report,null,2));
    try{console.warn("[OHSidian] pandoc check",JSON.stringify(report))}catch(eL){}
  }catch(eW){}
}
/* Command-palette entry: the same report, shown in a dialog. */
function ohsidianRunPandocProbe(){
  try{new Notice("OHSidian: 正在检测 pandoc…",4000)}catch(e){}
  var r=null;
  try{r=ohsidianBuildPandocReport()}catch(eB){r=null}
  if(!r){
    ohsidianShowReportModal("OHSidian 诊断: Pandoc 环境",["检测本身失败，无法生成报告。"]);
    return;
  }
  ohsidianShowReportModal("OHSidian 诊断: Pandoc 环境",r.lines);
  ohsidianWritePandocReport(r.report);
}
/* rev210: one Pandoc report for the settings card. Environment probe (uses
   the path saved by the input below) + built-in WASM status/host/path probe
   + async self-test (version/html/docx), all in one modal. */
function ohsidianRunPandocDiag(onClose){
  var L=[];
  try{
    var env=ohsidianBuildPandocReport();
    L=L.concat(env.lines);
    ohsidianWritePandocReport(env.report);
  }catch(eEnv){
    L.push("环境检查失败: "+String((eEnv&&eEnv.message)||eEnv));
  }
  L.push("");
  L.push("▍内置 Pandoc (WASM)");
  var p=window.__ohsidianPandoc;
  if(!p){
    L.push("  pandoc 补丁未加载（无法自检）");
    try{ohsidianShowReportModal("OHSidian 诊断",ohsidianCompactLines(L),onClose)}catch(eM0){}
    return;
  }
  try{L=L.concat(ohsidianPandocProbeLines());}catch(eProbe){}
  try{
    p.selfTest().then(function(r){
      var lines=L.slice();
      lines.push("");
      lines.push("  版本: pandoc "+r.version+(r.ready?" · 已就绪":" · 未初始化"));
      for(var i=0;i<r.checks.length;i++){
        lines.push("  "+(r.checks[i].ok?"OK  ":"FAIL")+" "+r.checks[i].name+(r.checks[i].detail?(" · "+r.checks[i].detail):""));
      }
      lines.push("  限制: 无 PDF / 不联网 / 仅 Lua filter；插件 execFile/spawn 调用自动接管。");
      try{ohsidianShowReportModal("OHSidian 诊断",ohsidianCompactLines(lines),onClose)}catch(eM){}
    }).catch(function(eST){
      var lines=L.slice();
      lines.push("");
      lines.push("  内置 pandoc 自检失败: "+String((eST&&eST.message)||eST));
      try{ohsidianShowReportModal("OHSidian 诊断",ohsidianCompactLines(lines),onClose)}catch(eM2){}
    });
  }catch(eStart){
    try{ohsidianShowReportModal("OHSidian 诊断",ohsidianCompactLines(L),onClose)}catch(eM3){}
  }
}
/* ===== end pandoc diagnostics ===== */

/* BUG-002 user switch. "No frame => no system trio" is right by default, but
   some users WANT the native buttons while keeping Obsidian's 隐藏 frame style
   (that is exactly what a Hider-style setup gives them today). ArkTS reads this
   flag when it decides button visibility (WebAbility.keepSystemTitleButtons),
   so it applies on the next start - the same rule as the frame-style setting. */
function ohsidianUiPrefsPath(){
  try{
    var remote=require("@electron/remote"),np=require("path");
    return np.join(remote.app.getPath("userData"),"ohsidian-ui-prefs.json");
  }catch(e){return ""}
}
/* Round-21 (F10 self-audit): a present-but-unparseable ui-prefs file must not
   be rewritten from {} - one BOM/malformed read used to wipe frameStyle,
   hideSystemBar, keepSystemTitleButtons and the other settings. The flag is set
   by every failed read and refused by every write until a clean read succeeds. */
var __ohsidianUiPrefsCorrupt=false,__ohsidianUiPrefsCorruptLogged=false;
function ohsidianUiPrefsReadFail(err){
  __ohsidianUiPrefsCorrupt=true;
  if(!__ohsidianUiPrefsCorruptLogged){
    __ohsidianUiPrefsCorruptLogged=true;
    try{console.warn("[OHSidian] ui-prefs unreadable; refusing to overwrite it (settings unchanged until the file is repaired):",
      (err&&err.message)||err)}catch(eW){}
  }
  return {};
}
function ohsidianReadUiPrefs(){
  try{
    var p=ohsidianUiPrefsPath(),fs2=require("fs");
    if(!p||!fs2.existsSync(p)){
      __ohsidianUiPrefsCorrupt=false;
      __ohsidianUiPrefsCorruptLogged=false;
      return {};
    }
    var text=fs2.readFileSync(p,"utf8");
    /* A UTF-8 BOM makes JSON.parse throw, and the caller then rewrites the file
       from an empty object - wiping every other preference. Strip it. */
    var j=JSON.parse(String(text).replace(/^\uFEFF/,""));
    if(!j||typeof j!=="object"||Array.isArray(j))return ohsidianUiPrefsReadFail("root is not an object");
    __ohsidianUiPrefsCorrupt=false;
    __ohsidianUiPrefsCorruptLogged=false;
    return j;
  }catch(e){return ohsidianUiPrefsReadFail(e)}
}
function ohsidianWriteUiPrefs(obj){
  try{
    if(__ohsidianUiPrefsCorrupt){
      if(!__ohsidianUiPrefsCorruptLogged){
        __ohsidianUiPrefsCorruptLogged=true;
        try{console.warn("[OHSidian] ui-prefs unreadable; write refused so the existing file is not wiped")}catch(eW){}
      }
      return false;
    }
    var p=ohsidianUiPrefsPath();if(!p)return false;
    var fs2=require("fs");
    var tmp=p+".tmp-"+Date.now();
    fs2.writeFileSync(tmp,JSON.stringify(obj,null,2));
    try{fs2.renameSync(tmp,p)}catch(eR){try{fs2.unlinkSync(p)}catch(eU){};fs2.renameSync(tmp,p)}
    return true;
  }catch(e){return false}
}
function ohsidianSetKeepSystemTitleButtons(on){
  var prefs=ohsidianReadUiPrefs();
  prefs.keepSystemTitleButtons=!!on;
  var ok=ohsidianWriteUiPrefs(prefs);
  try{new Notice("OHSidian: 隐藏模式下"+(on?"保留":"不保留")+"系统窗口按钮 —— "+(ok?"重启应用后生效":"写入失败"),6000)}catch(e){}
  return ok;
}
/* OHSidian settings section.
   Two things had to be right, and the first attempt got both wrong:
   1) TIMING - `install(app)` runs before `app.setting` exists, so a one-shot
      registration silently did nothing and never retried;
   2) SHAPE - the settings modal renders a tab through the real `SettingTab`
      base class: it needs `containerEl` (created by that constructor) and the
      modal assigns/opens it. A bare object literal has no containerEl, so even
      when registered the pane came up empty.
   Now the tab is built from the class of an EXISTING core tab (borrowing it
   from `app.setting.settingTabs[0]`), and registration retries until the
   settings module is ready. Everything is guarded: worst case the section is
   absent and the commands still work. */
/* Every switch on our settings pages goes through here. It MUST be built the
   way Obsidian's own ToggleComponent builds one (app.js, `new ToggleComponent`):
       <label class="checkbox-container" tabindex="0">
         <input type="checkbox" tabindex="-1">
       </label>
   ...plus a `change` hook (Obsidian binds it on the label; ours sits on the
   input, whose change event bubbles to the label - same hook) and Space/Enter
   on the label.
   The element type is not cosmetic - it is the whole hit area. The theme only
   makes room for the switch itself:
       .checkbox-container                 -> 52x30 on touch, thumb 26px
       .checkbox-container input[type=checkbox] -> position:absolute;opacity:0;left:0
       input[type=checkbox]                -> width/height:var(--checkbox-size) (~15px)
       .checkbox-container:after           -> the visible thumb, pointer-events:none
   So the ONLY clickable pixel of the row is an invisible ~15x15 square in the
   container's top-left corner; the rest of the track is background, and the
   thumb lets the tap straight through. A <label> forwards a tap anywhere on
   itself to the nested input, which is exactly how Obsidian's rows respond to
   a tap on the knob; a <div> has no such behaviour.
   With a <div> (what this used to be) the corner tap still worked while the
   thumb was on the left - i.e. while the switch was OFF - but an ENABLED row
   has its thumb on the RIGHT, so nothing on the visible switch could ever turn
   it back off: "新加的开关按半天没反应". All rows shared the defect; the one the
   user happens to be fighting is the one that was already on. */
function ohsidianMakeToggle(ctl,on,onChange){
  var box=document.createElement("label");
  box.className="checkbox-container"+(on?" is-enabled":"");
  box.setAttribute("tabindex","0");
  var inp=document.createElement("input");
  inp.type="checkbox";
  inp.checked=!!on;
  /* Obsidian keeps the input out of the tab order; the label owns focus and
     answers the keyboard itself. */
  inp.tabIndex=-1;
  box.appendChild(inp);
  inp.addEventListener("change",function(){
    if(inp.checked){box.classList.add("is-enabled")}
    else{box.classList.remove("is-enabled")}
    onChange(!!inp.checked);
  });
  box.addEventListener("keydown",function(e){
    /* Only when the label itself holds focus - a Space pressed while the
       input is focused is already handled natively (and would double-toggle
       if we forwarded it again). */
    if(e.target!==box)return;
    if(e.key!==" "&&e.key!=="Enter")return;
    e.preventDefault();
    inp.click();
  });
  ctl.appendChild(box);
  return box;
}
function ohsidianSettingsRows(root){
  try{
    if(!root)return;
    while(root.firstChild){root.removeChild(root.firstChild)}
    var mk=function(tag,cls,text){
      var el=document.createElement(tag);
      if(cls)el.className=cls;
      if(text!==undefined)el.textContent=text;
      return el;
    };
    var tx=function(el,t){el.textContent=t;return el};
    /* Page skeleton mirrors Obsidian's own (app.js: Qb + Xb + Setting):
         .setting-page.vertical-tab-content      (page root - our container)
           .setting-page-content                 (page padding)
             [page title block]
             .setting-group > .setting-items > .setting-item ...
       Item markup is exactly what `new Setting(parent)` builds:
         .setting-item > .setting-item-info > .setting-item-name/.setting-item-description
                      > .setting-item-control
       Sizes: the theme gives EVERY .setting-item-name the same
       --setting-group-heading-size (medium), so a bare heading row is visually
       identical to an item name - section headings therefore get one explicit
       step up (1.18x of --font-ui-medium); everything else stays on theme. */
    root.classList.add("setting-page");
    var page=mk("div","setting-page-content");
    /* Breathing room at the top. No page title and no version/patch line here:
       the settings nav already names this page, and "补丁 188 / 搜索命令面板"
       is developer-facing noise on a settings screen. The patch number and the
       full status dump stay in 命令面板 → OHSidian 诊断. */
    page.style.paddingTop="var(--size-4-6)";
    root.appendChild(page);
    var newGroup=function(heading){
      var group=mk("div","setting-group");
      page.appendChild(group);
      if(heading){
        var h=mk("div","setting-item setting-item-heading");
        var n=mk("div","setting-item-name",heading);
        /* explicit step above item names; the theme would render it at
           --setting-group-heading-size, identical to the rows below */
        n.style.cssText="font-size:calc(var(--font-ui-medium) * 1.18);"+
          "font-weight:var(--font-semibold,600)";
        h.appendChild(n);h.appendChild(mk("div","setting-item-control"));
        group.appendChild(h);
      }
      var list=mk("div","setting-items");
      group.appendChild(list);
      return list;
    };
    /* Collapsible section: heading row + chevron, body collapsed by default.
       Used by 旧功能 (Legacy) and Pandoc, which are secondary surfaces: they must
       not push the everyday switches off screen. Returns the body list, so the
       row builders below work unchanged. */
    var collapsibleGroup=function(heading,desc,openDefault){
      var group=mk("div","setting-group");
      page.appendChild(group);
      var h=mk("div","setting-item setting-item-heading");
      h.style.cursor="pointer";
      var info=mk("div","setting-item-info");
      var n=mk("div","setting-item-name",heading);
      n.style.cssText="font-size:calc(var(--font-ui-medium) * 1.18);"+
        "font-weight:var(--font-semibold,600)";
      info.appendChild(n);
      if(desc)info.appendChild(tx(mk("div","setting-item-description"),desc));
      var ctl=mk("div","setting-item-control");
      var chev=mk("span","",openDefault?"\u25be":"\u25b8");
      chev.style.cssText="font-size:var(--font-ui-small);color:var(--text-muted);";
      chev.setAttribute("aria-hidden","true");
      ctl.appendChild(chev);
      h.appendChild(info);h.appendChild(ctl);
      group.appendChild(h);
      var list=mk("div","setting-items");
      list.style.display=openDefault?"":"none";
      group.appendChild(list);
      h.addEventListener("click",function(){
        var open=list.style.display!=="none";
        list.style.display=open?"none":"";
        chev.textContent=open?"\u25b8":"\u25be";
      });
      return list;
    };
    var itemEl=function(list,name,desc,toggleRow){
      var r=mk("div","setting-item"+(toggleRow?" mod-toggle":""));
      r.setAttribute("tabindex","-1");
      var info=mk("div","setting-item-info");
      info.appendChild(tx(mk("div","setting-item-name"),name));
      info.appendChild(tx(mk("div","setting-item-description"),desc));
      var ctl=mk("div","setting-item-control");
      r.appendChild(info);r.appendChild(ctl);
      list.appendChild(r);
      return ctl;
    };
    /* label-based switch, see ohsidianMakeToggle() for why the element type
       decides whether the row reacts at all */
    var toggleEl=ohsidianMakeToggle;
    var basic=newGroup("常规");
    /* Default OFF: the system status bar stays visible in EVERY shape, including
       touch fullscreen (the layout stays edge-to-edge and the renderer pads by
       the published safe-area inset, so nothing hides under the bar). Turning it
       ON hides the bar in touch fullscreen and in window-mode fullscreen. */
    /* Spec v2.0 B3/E-3: only fullscreen-like states have a system bar strip to
       hide; a free window does not cover the display bars, so the switch does
       not apply there - say so in the description instead of letting users
       expect it to work in a floating window. */
    toggleEl(itemEl(basic,"隐藏系统状态栏",
      "全屏与最大化时隐藏鸿蒙状态栏；自由窗口不占用系统栏，此开关不适用。",true),
      ohsidianReadUiPrefs().hideSystemBar===true,
      function(on){
        var prefsBar=ohsidianReadUiPrefs();
        prefsBar.hideSystemBar=!!on;
        var okBar=ohsidianWriteUiPrefs(prefsBar);
        try{
          if(okBar)window.__ohsidianHideSystemBarPending=true;
          new Notice("OHSidian: 隐藏系统状态栏 → "+(on?"开":"关")+
            (okBar?"（数秒内生效）":"（写入失败）"),4000);
        }catch(eBar){}
      });
    toggleEl(itemEl(basic,"隐藏模式下保留系统窗口按钮",
      "边框样式选「隐藏」时仍显示系统窗口按钮。",true),
      ohsidianReadUiPrefs().keepSystemTitleButtons,
      function(on){ohsidianSetKeepSystemTitleButtons(on)});
    toggleEl(itemEl(basic,"嵌入网页跟随界面字体",
      "网页视图也使用当前字体，只改正文。",true),
      ohsidianReadUiPrefs().webviewFonts===true,
      function(on){
        var prefs=ohsidianReadUiPrefs();
        prefs.webviewFonts=!!on;
        var ok=ohsidianWriteUiPrefs(prefs);
        try{new Notice("OHSidian: 嵌入网页字体跟随 → "+(on?"开":"关")+(ok?"（重开该网页生效）":"（写入失败）"),5000)}catch(e){}
      });
    /* OHS-006 (source audit 2026-12-13): the kernel's secretStorage falls back
       to PLAINTEXT because this engine ships no safeStorage implementation. The
       kernel already warns when a plugin stores a secret; this read-only row
       states the same fact where users look for settings, so "应用沙箱保护"
       can never be mistaken for "密钥已加密". There is deliberately no toggle:
       an encrypted implementation does not exist yet (tracked as security
       debt in docs/SECURITY.md). */
    itemEl(basic,"插件密钥存储（明文）",
      "引擎没有系统密钥库，插件 Token / API Key 由内核明文保存在应用数据目录；应用沙箱不等同于加密存储。详见 docs/SECURITY.md。",false);
    /* Audit 2026-12: native <select>/color popups are replaced by an
       Obsidian-styled .menu layer (see the interceptor above). This switch is
       the hand-revert: turning it off restores the engine popup instantly. */
    /* Feature is ON by default; this switch is the opt-OUT that restores the
       previous system widgets (maintainer requirement). */
    var popupCtl=itemEl(basic,"恢复系统默认弹窗控件",
      "改用系统自带的弹窗控件。",true);
    toggleEl(popupCtl,ohsidianPopupMode==="native",function(on){
      if(on){
        ohsidianPopupMode="native";
        try{
          var prefsOld=ohsidianReadUiPrefs();
          prefsOld.selectPopup="native";
          ohsidianWriteUiPrefs(prefsOld);
        }catch(eOld){}
        try{ohsidianPopupClose()}catch(eC){return}
        return;
      }
      ohsidianPopupMode="custom";
      var ok=false;
      try{ok=ohsidianPopupEnsure()}catch(eOn){ok=false}
      if(!ok){
        ohsidianPopupMode="native";
        try{
          var prefsFail=ohsidianReadUiPrefs();
          prefsFail.selectPopup="native";
          ohsidianWriteUiPrefs(prefsFail);
        }catch(eFail){}
        /* Keep the visible switch honest: it must show "system widgets". */
        try{
          var cbEl=popupCtl.querySelector("input[type=checkbox]");
          if(cbEl){
            cbEl.checked=true;
            if(cbEl.parentNode&&cbEl.parentNode.classList){
              cbEl.parentNode.classList.add("is-enabled");
            }
          }
        }catch(eUI){}
        try{new Notice("页面弹窗不可用，已保留系统默认控件")}catch(eN){}
        return;
      }
      try{
        var prefsOn=ohsidianReadUiPrefs();
        prefsOn.selectPopup="custom";
        ohsidianWriteUiPrefs(prefsOn);
      }catch(eOn2){}
    });
    /* rev212: advanced sections (Pandoc / 诊断 / 日志) are hidden by default;
       normal users do not need them. The switch below reveals them and the
       choice is remembered in ui-prefs. */
    var advEls=[];
    /* 折叠分区按创建顺序排列：先建 Pandoc，旧功能在其下方。行内容在后面补。 */
    var pandocGroup=collapsibleGroup("Pandoc","内置引擎信息与自检。",false);
    var legacyGroup=collapsibleGroup("旧功能","旧方案的兼容开关。",false);
    toggleEl(itemEl(legacyGroup,"视频使用原生覆盖层",
      "用原生播放器覆盖层，视频异常时才需要。",true),
      ohsidianNativeVideoEnabled(),
      function(on){
        var prefs=ohsidianReadUiPrefs();
        prefs.videoOverlay=!!on;
        ohsidianWriteUiPrefs(prefs);
        try{
          new Notice("OHSidian: 视频原生覆盖层 → "+(on?"开（旧方案）":"关（系统硬解）"),4000);
        }catch(eN){}
        ohsidianApplyVideoOverlayPref();
      });
    var showAdvRow=itemEl(basic,"显示高级信息","显示诊断与日志。");
    toggleEl(showAdvRow,ohsidianReadUiPrefs().showDiagnostics===true,
      function(on){
        try{
          var prefs=ohsidianReadUiPrefs();
          prefs.showDiagnostics=!!on;
          ohsidianWriteUiPrefs(prefs);
        }catch(eS){ }
        for(var i=0;i<advEls.length;i++){
          try{advEls[i].style.display=on?"":"none"}catch(eD){}
        }
      });
    /* 手写笔设置现在是独立的“手写笔”选项卡，见 ohsidianBuildStylusTab(). */
    /* --- Pandoc（内置引擎信息） --- */
    /* rev212: info rows only; paths are copy buttons (they were clipped when
       displayed inline). One control per row. */
    var pvInfo=function(){
      try{
        var p=window.__ohsidianPandoc;
        if(!p)return {version:"-",status:"未加载",dir:"-",host:"-"};
        var s=p.status();
        return {
          version:s.version||"-",
          status:(s.ready?"已就绪":(s.error?"不可用":"按需加载")),
          dir:s.dir||p.dir()||"-",
          host:(s.host==="main"?"主进程 / 工具进程":(s.host==="renderer"?"渲染进程":"-"))
        };
      }catch(eV){return {version:"-",status:"未知",dir:"-",host:"-"}}
    };
    var addInfoValue=function(list,title,desc,value){
      var ctl=itemEl(list,title,desc);
      var v=mk("span","",String(value));
      v.style.cssText="font-size:var(--font-ui-smaller);color:var(--text-muted);";
      ctl.appendChild(v);
      return v;
    };
    var addCopyRow=function(list,title,desc,getValue){
      var ctl=itemEl(list,title,desc);
      if(!ctl)return;
      var btn=mk("button","","复制");
      btn.addEventListener("click",function(){
        try{
          var value=String(getValue()||"");
          ohsidianCopyText(value,function(ok){
            btn.textContent=ok?"已复制":"复制失败";
            setTimeout(function(){btn.textContent="复制"},1500);
          });
        }catch(eC){btn.textContent="复制失败";setTimeout(function(){btn.textContent="复制"},1500)}
      });
      btn.style.cssText="padding:2px 10px;font-size:var(--font-ui-smaller);";
      ctl.appendChild(btn);
    };
    var pandocNow=pvInfo();
    addInfoValue(pandocGroup,"版本","内核版本",pandocNow.version);
    addInfoValue(pandocGroup,"状态","运行状态",pandocNow.status);
    addCopyRow(pandocGroup,"位置","随安装包附带的资源目录",function(){return pandocNow.dir});
    addInfoValue(pandocGroup,"宿主","运行进程",pandocNow.host);
    var extPathCtl=itemEl(pandocGroup,"外部路径","仅供环境检查");
    if(extPathCtl){
      var extInp=document.createElement("input");
      extInp.type="text";
      extInp.placeholder=OHSIDIAN_PANDOC_DEFAULT;
      extInp.value=ohsidianPandocPath();
      extInp.style.cssText="min-width:220px;font-size:var(--font-ui-smaller);height:28px;";
      var extSave=function(){
        try{
          var ok=ohsidianSetPandocPath(extInp.value);
          if(!ok)new Notice("OHSidian: Pandoc 路径保存失败",4000);
        }catch(eSave){}
      };
      extInp.addEventListener("change",extSave);
      extInp.addEventListener("blur",extSave);
      extPathCtl.appendChild(extInp);
    }
    var selfTestCtl=itemEl(pandocGroup,"自检","执行 version / html / docx 转换");
    if(selfTestCtl){
      var selfTestBtn=mk("button","","运行");
      selfTestBtn.addEventListener("click",function(){
        ohsidianDiagRunWithLock(selfTestBtn,function(release){
          var p=window.__ohsidianPandoc;
          if(!p){try{new Notice("OHSidian: pandoc 补丁未加载")}catch(eN){};release();return}
          try{
            var box=["补丁: "+OHSIDIAN_PATCH_REV,"","▍自检"];
            p.selfTest().then(function(r){
              box.push("版本: "+r.version);
              for(var i=0;i<r.checks.length;i++){
                box.push(r.checks[i].name+": "+(r.checks[i].ok?"OK":"FAIL")+(r.checks[i].detail?(" ("+r.checks[i].detail+")"):""));
              }
              ohsidianShowReportModal("OHSidian 诊断",ohsidianCompactLines(box),release);
            }).catch(function(eS){
              box.push("自检: FAIL ("+String((eS&&eS.message)||eS)+")");
              ohsidianShowReportModal("OHSidian 诊断",ohsidianCompactLines(box),release);
            });
          }catch(eST){release()}
        });
      });
      selfTestCtl.appendChild(selfTestBtn);
    }
    /* Pandoc is a first-class section now (not gated by 显示高级信息). */

    /* --- 诊断（页面底部） --- */
    var diag=newGroup("诊断");
    var diagRunRow=function(list,title,desc,run){
      var ctl=itemEl(list,title,desc);
      if(!ctl)return;
      var btn=mk("button","","运行");
      btn.addEventListener("click",function(){
        ohsidianDiagRunWithLock(btn,function(release){run(release)});
      });
      ctl.appendChild(btn);
      return ctl;
    };
    /* Engine identity at a glance: with the Electron-OH migration the runtime
       can differ between builds, so the settings page states it explicitly. */
    var engineVersions=(function(){
      var out={obsidian:"未知",chromium:"未知",electron:"未知",node:"未知"};
      try{
        var appv=ohsidianObsidianVersion();
        if(appv)out.obsidian=appv;
      }catch(eO){}
      try{
        var v=(process&&process.versions)?process.versions:{};
        if(v.chrome)out.chromium=String(v.chrome);
        if(v.electron)out.electron=String(v.electron);
        if(v.node)out.node=String(v.node);
      }catch(eV){}
      return out;
    })();
    addInfoValue(diag,"Obsidian 内核","随安装包附带的版本",engineVersions.obsidian);
    addInfoValue(diag,"Chromium 内核","引擎使用的版本",engineVersions.chromium);
    addInfoValue(diag,"Electron 版本","Electron-OH 版本",engineVersions.electron);
    addInfoValue(diag,"Node 版本","内嵌 Node 版本",engineVersions.node);
    diagRunRow(diag,"通用诊断","窗口 / 环境 / 插件概况",function(r){ohsidianShowStatusReport(r)});
    diagRunRow(diag,"Pandoc 诊断","外部路径环境检查 + 内置引擎自检",function(r){ohsidianRunPandocDiag(r)});
    diagRunRow(diag,"插件诊断","插件清单 / 加载状态 / 错误记录",function(r){ohsidianRunPluginIntegrityProbe(r)});
    var clearPluginCtl=itemEl(diag,"清空插件错误记录","删除 plugin-errors.json");
    if(clearPluginCtl){
      var clearPluginBtn=mk("button","","清空");
      clearPluginBtn.addEventListener("click",function(){try{ohsidianClearPluginErrors()}catch(eC){} });
      clearPluginCtl.appendChild(clearPluginBtn);
    }
    advEls.push(diag.parentNode);

    /* --- 日志（最底部，独立分区；开关 + 选项卡） --- */
    var logGroup=newGroup("日志");
    var captureRow=itemEl(logGroup,"日志捕获","渲染层日志写入文件");
    toggleEl(captureRow,ohsidianLogCaptureOn(),function(on){
      ohsidianSetLogCapture(on);
      if(typeof refreshLogPreview==="function")refreshLogPreview();
    });
    var verboseRow=itemEl(logGroup,"详细日志","记录全部级别，重启生效");
    toggleEl(verboseRow,ohsidianLogVerboseOn(),function(on){
      ohsidianSetLogVerbose(on);
      if(typeof refreshLogPreview==="function")refreshLogPreview();
    });
    var logTabRow=itemEl(logGroup,"日志详情","运行日志 / 插件错误");
    var logTab="app";
    var tabAppBtn=mk("button","","运行日志");
    var tabPluginBtn=mk("button","","插件错误");
    var logPre=mk("pre","ohsidian-log-preview");
    logPre.style.cssText="white-space:pre-wrap;word-break:break-all;margin:0 0 8px;padding:8px;"+
      "border-radius:6px;background:var(--background-secondary);font-size:11px;max-height:180px;overflow:auto;";
    var refreshLogPreview=function(){
      var text="";
      try{
        if(logTab==="app"){
          var lines=ohsidianLogTailLines(40)||[];
          text=lines.join("\n");
        }else{
          var errs=typeof ohsidianEnsurePluginErrors==="function"?ohsidianEnsurePluginErrors():[];
          var out=[];
          for(var i=0;i<errs.length;i++){
            var e2=errs[i];
            out.push((e2.plugin||"?")+"  "+(e2.line||"")+(e2.count&&e2.count>1?(" x"+e2.count):""));
          }
          text=out.join("\n");
        }
      }catch(eR){text="读取失败"}
      if(!text)text="(空)";
      logPre.textContent=text;
      tabAppBtn.disabled=(logTab==="app");
      tabPluginBtn.disabled=(logTab==="plugin");
    };
    tabAppBtn.addEventListener("click",function(){logTab="app";refreshLogPreview()});
    tabPluginBtn.addEventListener("click",function(){logTab="plugin";refreshLogPreview()});
    logTabRow.appendChild(tabAppBtn);
    logTabRow.appendChild(tabPluginBtn);
    logGroup.appendChild(logPre);
    refreshLogPreview();
    var copyLogCtl=itemEl(logGroup,"复制日志","复制当前选项卡内容");
    if(copyLogCtl){
      var copyLogBtn=mk("button","","复制");
      copyLogBtn.addEventListener("click",function(){
        try{ohsidianCopyText(logPre.textContent||"",function(ok){
          copyLogBtn.textContent=ok?"已复制":"复制失败";
          setTimeout(function(){copyLogBtn.textContent="复制"},1500);
        })}catch(eCL){}
      });
      copyLogCtl.appendChild(copyLogBtn);
    }
    var clearLogCtl=itemEl(logGroup,"清空当前日志","清空当前选项卡对应的日志");
    if(clearLogCtl){
      var clearLogBtn=mk("button","","清空");
      clearLogBtn.addEventListener("click",function(){
        try{
          if(logTab==="app")ohsidianClearConsoleLog();
          else if(typeof ohsidianClearPluginErrors==="function")ohsidianClearPluginErrors();
          refreshLogPreview();
        }catch(eCLR){}
      });
      clearLogCtl.appendChild(clearLogBtn);
    }
    addCopyRow(logGroup,"日志文件","日志文件位置",function(){return ohsidianConsoleLogPath()||""});
    addCopyRow(logGroup,"错误记录","插件错误位置",function(){
      try{return ohsidianPluginErrorsPath()||""}catch(eE){return ""}
    });
    advEls.push(logGroup.parentNode);
    for(var advI=0;advI<advEls.length;advI++){
      try{advEls[advI].style.display=(ohsidianReadUiPrefs().showDiagnostics===true)?"":"none"}catch(eAdv){}
    }
  }catch(e){
    window.__ohsidianSettingsError="渲染设置页失败: "+String((e&&e.message)||e);
    try{console.warn("[OHSidian] settings rows failed:",window.__ohsidianSettingsError)}catch(e2){}
  }
}
/* The tab has to be a REAL SettingTab instance, not a look-alike: app.setting
   .addSettingTab() calls tab.update() before it appends anything, and the base
   implementation is
       update(){ this.settingItems=this.getSettingDefinitions(); H2(...);
                 this.setting.refreshSearch(); this.setting.refreshCurrentPage(this) }
   - `this.setting` is the SECOND constructor argument. Round 170 passed null
   there, so addSettingTab threw "Cannot read properties of null (reading
   'refreshSearch')" from our own tab, not from Obsidian's search component.
   The readiness gate fixed the other half (searchComponent must exist for
   refreshSearch to call getValue on it), but registration kept dying on this
   one. Pass the settings modal itself; that is what Obsidian passes to every
   core tab it constructs. */
function ohsidianSettingsTabBase(s){
  try{
    var tabs=s.settingTabs||[],i=0,t=null,isPlugin=false;
    for(i=0;i<tabs.length;i++){
      t=tabs[i];
      if(!t||!t.constructor)continue;
      isPlugin=false;
      try{isPlugin=typeof s.isPluginSettingTab==="function"&&s.isPluginSettingTab(t)}catch(eP){}
      /* plugin tabs need a manifest and would be filed under "community
         plugins"; a plain core tab gives us the untouched base class */
      if(!isPlugin&&!t.plugin&&!t.manifest)return t.constructor;
    }
  }catch(e){}
  return null;
}
function ohsidianBuildSettingsTab(){
  try{
    var s=window.app&&window.app.setting;
    if(!s)return null;
    if(window.__ohsidianSettingsTabObj)return window.__ohsidianSettingsTabObj;
    var Base=ohsidianSettingsTabBase(s);
    if(!Base){
      try{
        var pt=(s.pluginTabs&&s.pluginTabs.length)?s.pluginTabs[0]:null;
        if(pt&&pt.constructor)Base=pt.constructor;
      }catch(e2){}
    }
    var tab=null;
    if(Base){
      try{tab=new Base(window.app,s)}catch(e3){tab=null}
    }
    if(!tab){
      /* last resort: shape addSettingTab accepts (navEl is created by it) */
      tab={
        setting:s,
        settingItems:[],
        getSettingDefinitions:function(){return[]},
        update:function(){return this}
      };
      try{
        tab.containerEl=document.createElement("div");
        tab.containerEl.className="vertical-tab-content";
      }catch(e4){}
    }
    tab.id="ohsidian";
    tab.name="OHSidian";
    tab.display=function(){
      try{
        var c=this.containerEl;
        if(c){
          /* Record what was already in here: settingTabs[0] is the *subclass*
             for that particular page (关于/外观/...), so a borrowed class may
             have filled this container with ITS items before we ever render.
             That is exactly the "OHSidian 选项卡里是『关于』页面" report. */
          window.__ohsidianSettingsPre=(c.children?c.children.length:0);
          while(c.firstChild){c.removeChild(c.firstChild)}
        }
        ohsidianSettingsRows(c);
        window.__ohsidianSettingsPost=(c&&c.children)?c.children.length:0;
        window.__ohsidianSettingsRows=(c&&c.querySelectorAll)?
          c.querySelectorAll(".setting-item").length:0;
      }catch(eD){
        window.__ohsidianSettingsError="渲染设置页失败: "+String((eD&&eD.message)||eD);
      }
    };
    tab.hide=function(){};
    /* Neutralise the borrowed class's own rendering. addSettingTab() calls
       update() before anything else; the core tabs' update() fills
       this.containerEl with THEIR settings, so our page would open showing
       关于 instead of ours. Keep settingItems defined because searchIndex
       iterates it. */
    tab.update=function(){this.settingItems=[];return this};
    tab.getSettingDefinitions=function(){return[]};
    if(!tab.containerEl&&!tab.navEl)return null;
    window.__ohsidianSettingsTabObj=tab;
    return tab;
  }catch(e){return null}
}
/* The settings modal builds its search component in onOpen(), and
   addSettingTab() touches it (refreshSearch) - registering at startup throws
   "Cannot read properties of null (reading 'refreshSearch')" and the tab never
   appears. So: only register once that machinery exists, which means after the
   user opens settings at least once. */
function ohsidianSettingsReady(){
  try{
    var s=window.app&&window.app.setting;
    return !!(s&&s.searchComponent&&s.searchIndex&&s.tabContainer);
  }catch(e){return false}
}
function ohsidianEnsureSettingsTab(){
  try{
    var s=window.app&&window.app.setting;
    if(!s||typeof s.addSettingTab!=="function"){
      window.__ohsidianSettingsError="app.setting 不可用";
      return false;
    }
    if(window.__ohsidianSettingsTab)return true;
    if(!ohsidianSettingsReady()){
      window.__ohsidianSettingsError="等待设置面板打开（searchComponent 尚未创建）";
      return false;
    }
    window.__ohsidianSettingsTries=(window.__ohsidianSettingsTries||0)+1;
    var tab=ohsidianBuildSettingsTab();
    if(!tab){
      window.__ohsidianSettingsError="无法构造 SettingTab（找不到基类）";
      return false;
    }
    try{
      if(!s.settingTabs||s.settingTabs.indexOf(tab)<0)s.addSettingTab(tab);
    }catch(eAdd){
      var where="";
      try{where=String((eAdd&&eAdd.stack)||"").split("\n").slice(1,3).join(" | ").slice(0,180)}catch(eS){}
      window.__ohsidianSettingsError="addSettingTab 抛错: "+
        String((eAdd&&eAdd.message)||eAdd)+(where?"  @"+where:"");
      try{console.warn("[OHSidian] settings section failed:",window.__ohsidianSettingsError)}catch(e2){}
      return false;
    }
    window.__ohsidianSettingsTab=tab;
    window.__ohsidianSettingsError="";
    window.__ohsidianSettingsNote="";
    try{
      var nav=(s.tabContainer&&s.tabContainer.querySelector)?
        s.tabContainer.querySelector('[data-setting-id="ohsidian"]'):null;
      if(!nav)window.__ohsidianSettingsNote="已注册，但导航项未出现";
    }catch(eN){}
    try{console.log("[OHSidian] settings section registered")}catch(eL){}
    return true;
  }catch(e){
    window.__ohsidianSettingsError=String(e&&e.message||e);
    try{console.warn("[OHSidian] settings section failed:",window.__ohsidianSettingsError)}catch(e2){}
    return false;
  }
}
/* Dedicated “手写笔” settings tab. It borrows a real core SettingTab for the
   same reasons as the OHSidian tab above, but renders only the ink patch's
   groups. Keeping it separate means users who never touch a pen never see
   pressure/toolbar rows in the main OHSidian page. */
function ohsidianBuildStylusTab(){
  try{
    var s=window.app&&window.app.setting;
    if(!s)return null;
    if(window.__ohsidianStylusTabObj)return window.__ohsidianStylusTabObj;
    var Base=ohsidianSettingsTabBase(s);
    if(!Base){
      try{
        var pt=(s.pluginTabs&&s.pluginTabs.length)?s.pluginTabs[0]:null;
        if(pt&&pt.constructor)Base=pt.constructor;
      }catch(e2){}
    }
    var tab=null;
    if(Base){try{tab=new Base(window.app,s)}catch(e3){tab=null}}
    if(!tab){
      tab={
        setting:s,
        settingItems:[],
        getSettingDefinitions:function(){return[]},
        update:function(){return this}
      };
      try{
        tab.containerEl=document.createElement("div");
        tab.containerEl.className="vertical-tab-content";
      }catch(e4){}
    }
    tab.id="ohsidian-stylus";
    tab.name="手写笔";
    tab.display=function(){
      try{
        var c=this.containerEl;
        if(c){
          while(c.firstChild)c.removeChild(c.firstChild);
          c.classList.add("setting-page");
        }
        var mk=function(tag,cls,text){
          var el=document.createElement(tag);
          if(cls)el.className=cls;
          if(text!==undefined)el.textContent=text;
          return el;
        };
        var page=mk("div","setting-page-content");
        page.style.paddingTop="var(--size-4-6)";
        c.appendChild(page);
        var newGroup=function(heading){
          var group=mk("div","setting-group");
          page.appendChild(group);
          if(heading){
            var h=mk("div","setting-item setting-item-heading");
            var n=mk("div","setting-item-name",heading);
            n.style.cssText="font-size:calc(var(--font-ui-medium) * 1.18);"+
              "font-weight:var(--font-semibold,600)";
            h.appendChild(n);h.appendChild(mk("div","setting-item-control"));
            group.appendChild(h);
          }
          var list=mk("div","setting-items");
          group.appendChild(list);
          return list;
        };
        var itemEl=function(list,name,desc,toggleRow){
          var r=mk("div","setting-item"+(toggleRow?" mod-toggle":""));
          r.setAttribute("tabindex","-1");
          var info=mk("div","setting-item-info");
          info.appendChild(mk("div","setting-item-name",name));
          info.appendChild(mk("div","setting-item-description",desc));
          var ctl=mk("div","setting-item-control");
          r.appendChild(info);r.appendChild(ctl);
          list.appendChild(r);
          return ctl;
        };
        /* label-based switch, see ohsidianMakeToggle() for why the element
           type decides whether the row reacts at all */
        var toggleEl=ohsidianMakeToggle;
        var ctx={newGroup:newGroup,itemEl:itemEl,toggleEl:toggleEl,mk:mk};
        if(window.__ohsidianInkHooks&&typeof window.__ohsidianInkHooks.buildSettings==="function"){
          window.__ohsidianInkHooks.buildSettings(ctx);
        }else{
          page.appendChild(mk("p","","手写笔模块未加载。请重新加载 OHSidian。"));
        }
      }catch(eD){
        window.__ohsidianStylusSettingsError="渲染手写笔设置失败: "+String((eD&&eD.message)||eD);
        try{console.warn("[OHSidian] stylus settings failed:",window.__ohsidianStylusSettingsError)}catch(e2){}
      }
    };
    tab.hide=function(){};
    tab.update=function(){this.settingItems=[];return this};
    tab.getSettingDefinitions=function(){return[]};
    if(!tab.containerEl&&!tab.navEl)return null;
    window.__ohsidianStylusTabObj=tab;
    return tab;
  }catch(e){return null}
}
function ohsidianEnsureStylusTab(){
  try{
    var s=window.app&&window.app.setting;
    if(!s||typeof s.addSettingTab!=="function")return false;
    if(window.__ohsidianStylusTab)return true;
    if(!ohsidianSettingsReady())return false;
    var tab=ohsidianBuildStylusTab();
    if(!tab)return false;
    try{
      if(!s.settingTabs||s.settingTabs.indexOf(tab)<0)s.addSettingTab(tab);
    }catch(eAdd){
      window.__ohsidianStylusSettingsError="addSettingTab(手写笔) 抛错: "+
        String((eAdd&&eAdd.message)||eAdd);
      return false;
    }
    window.__ohsidianStylusTab=tab;
    window.__ohsidianStylusSettingsError="";
    return true;
  }catch(e){
    window.__ohsidianStylusSettingsError=String((e&&e.message)||e);
    return false;
  }
}
function ohsidianEnsureAllSettingsTabs(){
  try{ohsidianEnsureSettingsTab()}catch(e1){}
  try{ohsidianEnsureStylusTab()}catch(e2){}
}
/* rev198 compatibility shim: a plugin whose workspace.onLayoutReady callback
   throws in this port (BRAT: its addSettingTab call) keeps a constructed
   settingsTab object but never gets it registered - Obsidian shows
   "插件在加载时遇到错误" and the settings page stays missing forever. Register
   any such tab ourselves once the settings modal exists. Per-plugin failures
   are returned with stacks so the on-device diagnostic can show them. */
/* 2026-11-22 rev202: a plugin may already own a tab entry (by plugin id) even
   when the instance differs, and the repair pass can run before the plugin's
   own onLayoutReady callback - both adding the same tab produced duplicate
   nav entries (report showed obsidian42-brat twice). Register by plugin id and
   de-duplicate the existing list (keeping the first entry). */
function ohsidianPluginTabId(tab){
  try{
    if(!tab)return "";
    if(tab.plugin&&tab.plugin.manifest&&tab.plugin.manifest.id)return tab.plugin.manifest.id;
    if(typeof tab.id==="string"&&tab.id)return tab.id;
  }catch(e){}
  return "";
}
function ohsidianDedupePluginSettingTabs(setting,out){
  try{
    var tabs=setting.pluginTabs||[];
    if(!tabs.length)return;
    var seen={},dups=[];
    for(var i=0;i<tabs.length;i++){
      var tid=ohsidianPluginTabId(tabs[i]);
      if(!tid)continue;
      if(!seen[tid]){seen[tid]=true;continue}
      dups.push(tabs[i]);
    }
    for(var d=0;d<dups.length;d++){
      var dup=dups[d];
      var pid=ohsidianPluginTabId(dup);
      try{
        if(typeof setting.removeSettingTab==="function")setting.removeSettingTab(dup);
        else{
          var idx=(setting.pluginTabs||[]).indexOf(dup);
          if(idx>=0)setting.pluginTabs.splice(idx,1);
          if(dup&&dup.navEl&&dup.navEl.parentNode)dup.navEl.parentNode.removeChild(dup.navEl);
        }
        out.push(pid+": 重复设置页已清理");
        try{console.log("[OHSidian] duplicate plugin setting tab removed: "+pid)}catch(eL){}
      }catch(eDup){
        out.push(pid+": 重复设置页清理失败 "+String((eDup&&(eDup.stack||eDup.message))||eDup));
      }
    }
    if(dups.length){try{setting.updatePluginSection()}catch(eUp){}}
  }catch(eOuter){}
}
function ohsidianRepairPluginSettingTabs(){
  var out=[];
  try{
    var app=window.app;
    var pl=app&&app.plugins;
    var setting=app&&app.setting;
    if(!pl||!setting||typeof setting.addSettingTab!=="function")return out;
    ohsidianDedupePluginSettingTabs(setting,out);
    var loaded=pl.plugins||{};
    var tabs=setting.pluginTabs||[];
    var registered={};
    for(var ti=0;ti<tabs.length;ti++){
      var tabId=ohsidianPluginTabId(tabs[ti]);
      if(tabId&&!registered[tabId])registered[tabId]=true;
    }
    for(var id in loaded){
      try{
        var pinst=loaded[id];
        if(!pinst)continue;
        var pid=(pinst.manifest&&pinst.manifest.id)||id;
        if(registered[pid])continue;
        var stab=pinst.settingsTab;
        if(!stab)continue;
        if((setting.pluginTabs||[]).indexOf(stab)>=0)continue;
        setting.addSettingTab(stab);
        registered[pid]=true;
        out.push(id+": 已补注册");
        try{console.log("[OHSidian] plugin setting tab registered late: "+id)}catch(eL){}
      }catch(eR){
        var errText=String((eR&&(eR.stack||eR.message))||eR);
        out.push(id+": 补注册失败 "+errText);
        try{window.__ohsidianPluginTabError={id:id,stack:errText}}catch(eKeep){}
        try{console.error("[OHSidian] plugin setting tab registration failed: "+id,eR)}catch(eL2){}
      }
    }
  }catch(eOuter){}
  return out;
}

/* Registration has to happen while the settings modal is open: its container and
   search component are created there. Wrapping open() gives us that moment, and
   a few delayed retries cover the gap between open() and onOpen(). */
function ohsidianHookSettingsOpen(){
  try{
    var s=window.app&&window.app.setting;
    if(!s||typeof s.open!=="function"||s.__ohsidianOpenHooked)return false;
    var orig=s.open;
    s.open=function(){
      try{ohsidianRepairPluginSettingTabs()}catch(eRepairOpen){}
      var r=orig.apply(s,arguments);
      try{
        var delays=[80,300,800,1600,3000];
        for(var i=0;i<delays.length;i++){
          (function(d){setTimeout(function(){try{
            ohsidianRepairPluginSettingTabs();
            ohsidianEnsureAllSettingsTabs();
          }catch(e){}},d)})(delays[i]);
        }
      }catch(e){}
      return r;
    };
    s.__ohsidianOpenHooked=1;
    return true;
  }catch(e){return false}
}
/* BUG-005 touch probe — TEMPORARY (remove once the toolbar is fixed).
   ArkTS logs already prove the touch reaches the page: the hit chain ends at
   the WebEngine XComponent and the editor gets focus. What they cannot show is
   WHICH element inside the page received it, or whether the toolbar's painted
   position differs from its layout box. This logs exactly that for touches in
   the lower part of the screen - one tap answers it.
   Needs the console bridge: run "OHSidian: 运行日志捕获 开/关" first. */
/* The frame style, asked the same way Obsidian asks it.
   app.js does `var t = electron.ipcRenderer.sendSync("frame") || "hidden"` in the
   window bootstrap, so the main process is the source of truth (it reads
   <userData>/obsidian.json's `frame`). The renderer can therefore obtain the
   EXACT value Obsidian is using - no file parsing, no guessing - and publish it
   for the ArkTS side, which cannot see that config at all:
     native           -> system caption + system buttons; no Obsidian titlebar
     hidden / custom  -> Obsidian draws its own titlebar (frameDom) AND the engine
                         implements -webkit-app-region, so that bar also drags the
                         window; a system caption on top of it is the duplicate
   ArkTS uses `frameStyle` in ohsidian-ui-prefs.json to decide whether to honour
   or ignore the engine's "use native frame" callback. */
function ohsidianReadFrameStyle(){
  try{
    var el=require("electron");
    if(el&&el.ipcRenderer&&typeof el.ipcRenderer.sendSync==="function"){
      var v=el.ipcRenderer.sendSync("frame");
      if(typeof v==="string"&&v)return v;
    }
  }catch(e){}
  try{
    var fs2=require("fs"),np=require("path"),remote=require("@electron/remote");
    var j=JSON.parse(fs2.readFileSync(np.join(remote.app.getPath("userData"),"obsidian.json"),"utf8"));
    if(j&&typeof j.frame==="string"&&j.frame)return j.frame;
  }catch(e2){}
  return "hidden";   /* Obsidian's own fallback in the bootstrap above */
}
function ohsidianAppDrawsFrame(){
  var st=ohsidianReadFrameStyle();
  return st==="hidden"||st==="custom";
}
function ohsidianPublishFrameStyle(){
  try{
    var st=ohsidianReadFrameStyle();
    var prefs=ohsidianReadUiPrefs();
    if(prefs.frameStyle!==st){
      prefs.frameStyle=st;
      /* Round-21: only claim/log the change when the write was accepted; a
         corrupt prefs file makes WriteUiPrefs refuse (no 1s log spam). */
      if(ohsidianWriteUiPrefs(prefs)){
        /* log transitions only: this also runs from the 1 s poll */
        try{console.log("[OHSidian] frame style:",st)}catch(eL){}
      }
    }
    return st;
  }catch(e){return ""}
}
/* Obsidian derives `mod-windows` / `mod-linux` / `mod-macos` from the user
   agent, and several frame rules only exist under one of them - notably
   `--frame-right-space: 126px`, the room reserved on the right for the window
   buttons. If this engine's UA carries none of the tokens Obsidian looks for,
   those rules silently disappear and the title bar degrades (controls flush to
   the edge, no reservation). Declare the closest equivalent so the geometry
   rules apply; harmless if the class is already there. */
function applyPlatformClassFix(){
  try{
    var b=document.body;
    if(!b||!b.classList)return;
    var cl=b.classList;
    if(cl.contains("mod-windows")||cl.contains("mod-macos")||cl.contains("mod-linux"))return;
    cl.add("mod-linux");
    try{console.log("[OHSidian] platform class fallback: mod-linux")}catch(eL){}
  }catch(e){}
}
/* BUG-005 root cause (device log + obsidian's own app.css):
   `.mobile-toolbar { -webkit-app-region: drag }` marks the whole mobile toolbar
   as a WINDOW DRAG REGION, and THIS engine implements app-region - its C++ side
   calls AppWindow.StartWindowMoving the moment a pan is recognised
   (log: "PAN RACC, T: NodeContainer, DIS x 5.000000, y 2.000000" immediately
   followed by "AppWindowAdapter#startWindowMoving(1)"). A finger on the bar can
   therefore never produce a click: 5 px of travel turns it into a window drag.
   That is the entire "looks fine, does not respond" report - the native video
   overlay was a red herring.
   Fix: drop the drag region for the bar only. Moving the window keeps working
   through .titlebar and the tab header, which are separate drag regions. */
var TOOLBAR_HIT_CSS_ID="ohsidian-toolbar-hit";
function applyToolbarHitFix(){
  try{
    var css=".mobile-toolbar,.mobile-toolbar *{-webkit-app-region:no-drag!important}";
    var el=document.getElementById(TOOLBAR_HIT_CSS_ID);
    if(!el){
      if(!document.head)return;
      el=document.createElement("style");
      el.id=TOOLBAR_HIT_CSS_ID;
      document.head.appendChild(el);
    }
    if(el.textContent!==css)el.textContent=css;
  }catch(e){}
}
function ohsidianScheduleSettingsTab(){
  try{window.app.workspace.onLayoutReady(function(){
    /* no tab repair here on purpose (rev202): plugins register their own tabs
       from this same callback loop; registering first creates duplicates. */
    ohsidianEnsureAllSettingsTabs();
  })}catch(e){}
  try{ohsidianHookSettingsOpen()}catch(eH){}
  /* Try once now (harmless: it just records "waiting for the settings panel"),
     then let the open() hook do the real work. No polling ladder - the modal is
     the only moment registration can succeed. */
  setTimeout(function(){try{ohsidianEnsureAllSettingsTabs()}catch(e){}},2000);
  /* the throwing callback runs inside the layout-ready loop, so repair AFTER
     the loop settles; a too-early pass can register a tab the plugin is about
     to register itself (duplicate nav entries - rev202 report). The
     settings-open hook retries again on every open. */
  setTimeout(function(){try{ohsidianRepairPluginSettingTabs()}catch(e){}},3500);
}
/* ---------------------------------------------------------------------------
   rev 201: generic plugin-troubleshooting data. Any renderer error that can be
   attributed to a plugin is recorded here, deduped, and persisted next to the
   console log (<Documents|userData>/OHSidian/plugin-errors.json) so the next
   session can still show what happened. Attribution comes from the error stack
   sourceURL (`plugin:<id>:<line>:<col>` in every evaluated plugin module), the
   kernel's "Plugin failure: <id>" line, and our own settings-tab registration
   diagnostics. Recording is independent of the console capture mode: it is a
   small rolling list (60 entries), not a full transcript. */
var OHSIDIAN_PLUGIN_ERR_MAX=60;
var __ohsidianPluginErrors=null;
var __ohsidianPluginErrSession=Date.now();
var __ohsidianPluginErrTimer=0;
var __ohsidianPluginErrSrcRe=/plugin:([^:\s()"]+):(\d+):(\d+)/;
function ohsidianSupportDir(){
  try{
    var np=require("path");
    if(typeof readMode==="function"){
      var cfg=readMode()||{};
      if(typeof cfg.documentsDir==="string"&&cfg.documentsDir&&cfg.documentsDirGranted!==false){
        return np.join(cfg.documentsDir,"OHSidian");
      }
    }
    if(typeof dataDir==="function"){var ud=dataDir();if(ud)return np.join(ud,"OHSidian")}
  }catch(e){}
  return null;
}
function ohsidianPluginErrorsPath(){
  var base=ohsidianSupportDir();
  if(!base)return null;
  try{return require("path").join(base,"plugin-errors.json")}catch(e){return null}
}
function ohsidianEnsurePluginErrors(){
  if(__ohsidianPluginErrors)return __ohsidianPluginErrors;
  var arr=[];
  try{
    var p=ohsidianPluginErrorsPath();
    if(p&&require("fs").existsSync(p)){
      var j=JSON.parse(require("fs").readFileSync(p,"utf8"));
      if(Array.isArray(j))arr=j.slice(-OHSIDIAN_PLUGIN_ERR_MAX);
    }
  }catch(eLoad){}
  __ohsidianPluginErrors=arr;
  return arr;
}
function ohsidianPersistPluginErrors(){
  try{clearTimeout(__ohsidianPluginErrTimer)}catch(e){
  }
  __ohsidianPluginErrTimer=setTimeout(function(){
    try{
      var p=ohsidianPluginErrorsPath();if(!p)return;
      var np=require("path"),fsP=require("fs");
      try{fsP.mkdirSync(np.dirname(p),{recursive:true})}catch(eMk){}
      fsP.writeFileSync(p,JSON.stringify(ohsidianEnsurePluginErrors().slice(-OHSIDIAN_PLUGIN_ERR_MAX)),"utf8");
    }catch(eP){}
  },800);
}
function ohsidianRecordConsoleError(args){
  try{
    var arr=ohsidianEnsurePluginErrors();
    var plugin=null,source=null,stack="",msg="";
    for(var i=0;i<args.length;i++){
      var a=args[i];
      if(a&&typeof a.stack==="string"&&a.stack&&!stack)stack=a.stack;
      if(typeof a!=="string")continue;
      if(!msg)msg=a;
      var mFail=a.match(/Plugin failure: ([^\s]+)/);
      if(mFail&&!plugin)plugin=mFail[1];
      var mReg=a.match(/\[OHSidian\] plugin setting tab (?:re-)?registration failed: ([^\s]+)/);
      if(mReg&&!plugin)plugin=mReg[1];
      var mSrc=__ohsidianPluginErrSrcRe.exec(a);
      if(mSrc&&!plugin){plugin=mSrc[1];source={line:+mSrc[2],col:+mSrc[3]}}
    }
    if(!plugin&&stack){
      var mStack=__ohsidianPluginErrSrcRe.exec(stack);
      if(mStack){plugin=mStack[1];source={line:+mStack[2],col:+mStack[3]}}
    }
    if(!plugin&&!stack)return;
    if(plugin){try{plugin=decodeURIComponent(plugin)}catch(eDec){}}
    if(!msg){
      for(var k=0;k<args.length;k++){
        var b=args[k];
        if(b&&typeof b.message==="string"){msg=b.message;break}
        if(typeof b==="string"){msg=b;break}
      }
    }
    var firstLine=String(msg||"").split("\n")[0].slice(0,300);
    var now=Date.now();
    var last=arr.length?arr[arr.length-1]:null;
    if(last&&last.plugin===plugin&&last.line===firstLine){
      last.count=(last.count||1)+1;
      last.t=now;
      ohsidianPersistPluginErrors();
      return;
    }
    arr.push({
      t:now,
      session:__ohsidianPluginErrSession,
      plugin:plugin||"(unknown)",
      line:firstLine,
      msg:String(msg||"").slice(0,800),
      stack:String(stack||"").split("\n").slice(0,8).join("\n").slice(0,3000),
      source:source
    });
    while(arr.length>OHSIDIAN_PLUGIN_ERR_MAX)arr.shift();
    ohsidianPersistPluginErrors();
  }catch(eRec){}
}
function ohsidianClearConsoleLog(){
  try{
    var p=ohsidianConsoleLogPath();
    if(p&&require("fs").existsSync(p))require("fs").writeFileSync(p,"","utf8");
    try{new Notice("OHSidian: 渲染层日志已清空")}catch(eN){}
  }catch(e){
    try{new Notice("OHSidian: 清空渲染层日志失败 "+String((e&&e.message)||e))}catch(eN2){}
  }
}
function ohsidianClearPluginErrors(){
  __ohsidianPluginErrors=[];
  try{
    var p=ohsidianPluginErrorsPath();
    if(p)require("fs").unlinkSync(p);
  }catch(eDel){}
  try{new Notice("OHSidian: 插件错误记录已清空")}catch(eN){}
}

/* rev203: console.log surface shared by every report. The path resolution was
   duplicated in the plugin probe; it lives here now so the status report, the
   settings rows and the plugin report all agree on the same file. */
function ohsidianConsoleLogPath(){
  try{
    var np=require("path");
    var cfg=readMode()||{};
    var base=null;
    if(typeof cfg.documentsDir==="string"&&cfg.documentsDir&&cfg.documentsDirGranted!==false){
      base=np.join(cfg.documentsDir,"OHSidian");
    }
    if(!base){var ud=dataDir();base=ud||null}
    return base?np.join(base,"console.log"):null;
  }catch(e){return null}
}
function ohsidianLogTailLines(max){
  var out=[];
  try{
    var fsL=require("fs"),logPath=ohsidianConsoleLogPath();
    if(!logPath||!fsL.existsSync(logPath)){
      out.push("  (没有 console.log：本次会话没有 error 级输出，或路径不可达)");
      out.push("  期望路径: "+(logPath||"(未知)"));
      return out;
    }
    var linesL=fsL.readFileSync(logPath,"utf8").split(/\r?\n/);
    /* rev204: keep only THIS session. The file is append-only across boots, so
       a report used to replay old failures (fixed-build bugs, broken-bundle era)
       and looked like live defects on device. Stack continuation lines (no
       leading timestamp) follow the header they belong to. */
    var bootAt=0;
    try{bootAt=window.__ohsidianBootAt||0}catch(eB){}
    var sessionLines=[];
    var keepStack=false;
    for(var si=0;si<linesL.length;si++){
      var ln=linesL[si];
      if(/^\[\d{4}-\d\d-\d\dT/.test(ln)){
        keepStack=false;
        if(bootAt){
          var tm=Date.parse(ln.slice(1,ln.indexOf("]")));
          keepStack=!isNaN(tm)&&tm>=bootAt-3000;
        }else{
          keepStack=true;
        }
        if(keepStack)sessionLines.push(ln);
      }else if(keepStack&&ln.trim()!==""){
        sessionLines.push(ln);
      }
    }
    var errLines=sessionLines.filter(function(l){
      return /\[OHSidian:web\]\[error\]|Plugin failure|plugin:/.test(l);
    });
    var tailL=(errLines.length?errLines:sessionLines).slice(-(max+1)).filter(function(l){return l.trim()!==""});
    var histCount=linesL.length-sessionLines.length;
    out.push("  本会话日志 "+sessionLines.length+" 行"+(histCount>0?("（已折叠更早会话 "+histCount+" 行）"):"")+
      (errLines.length?("，其中错误/插件相关 "+errLines.length+" 行"):"")+"; 下面最多 "+max+" 行");
    if(!sessionLines.length){
      out.push("  (本会话还没有日志行：刚启动或未触发错误)")
      out.push("  日志文件: "+logPath);
      return out;
    }
    if(!tailL.length)out.push("  (本会话没有错误/插件相关行，显示普通日志尾部)");
    for(var li=0;li<tailL.length;li++)out.push("  "+tailL[li]);
  }catch(e){out.push("  读取失败: "+String((e&&e.message)||e))}
  return out;
}
function ohsidianConsoleCaptureLabel(){
  try{
    var v=localStorage.getItem("ohsidianConsoleCapture");
    return v==="1"?"全量":(v==="0"?"关闭":"仅错误(默认)");
  }catch(e){return "?"}
}
function ohsidianCycleConsoleCapture(){
  var label="";
  try{
    var cur=localStorage.getItem("ohsidianConsoleCapture");
    if(cur==="1"){localStorage.setItem("ohsidianConsoleCapture","0");label="关闭"}
    else if(cur==="0"){localStorage.removeItem("ohsidianConsoleCapture");label="仅错误 (默认)"}
    else{localStorage.setItem("ohsidianConsoleCapture","1");label="全量"}
  }catch(e){}
  return label;
}
/* rev212: switches used by the Logs section. Capture off = "0"; capture on
   = default (errors only); verbose = "1". */
function ohsidianLogCaptureOn(){
  try{return localStorage.getItem("ohsidianConsoleCapture")!=="0"}catch(e){return true}
}
function ohsidianLogVerboseOn(){
  try{return localStorage.getItem("ohsidianConsoleCapture")==="1"}catch(e){return false}
}
function ohsidianSetLogCapture(on){
  try{
    if(on)localStorage.removeItem("ohsidianConsoleCapture");
    else localStorage.setItem("ohsidianConsoleCapture","0");
  }catch(e){}
}
function ohsidianSetLogVerbose(on){
  try{
    if(on)localStorage.setItem("ohsidianConsoleCapture","1");
    else if(ohsidianLogCaptureOn())localStorage.removeItem("ohsidianConsoleCapture");
  }catch(e){}
}
/* rev203: the status report (command palette AND settings) also carries the
   console.log tail, so "补丁与设置状态" is a single support attachment too. */
function ohsidianShowStatusReport(onClose){
  var L=ohsidianBuildStatusLines();
  try{ohsidianShowReportModal("OHSidian 诊断: 补丁与设置状态",L,onClose)}catch(e2){}
}
/* NF-015 / NF-018 on-device adjudication (report 2026-11-22 §五). The console
   probes in that report are impossible to type on a tablet, so the two decisive
   checks run here and land in the copyable report modal:
     - per installed plugin: main.js byte size + whether it PARSES the same way
       loadPlugin evaluates it (a truncated download always dies there, and the
       user only sees the generic 563 "插件加载失败" notice);
     - secretStorage: adapter presence and isEncryptionAvailable() - the exact
       call BRAT 2.2.0's migration dies on - plus the raw engine
       window.electron.remote.safeStorage gap;
     - the BRAT migration marker (absent = fresh install, so the migration
       re-runs on every boot).
   Read-only. Plugin bodies are parsed one at a time (never all at once: a vault
   with 20 multi-MB plugins would otherwise hold ~100 MB of text) and the list
   is capped, so the command cannot stall the renderer on a big vault. */
function ohsidianRunPluginIntegrityProbe(onClose){
  var L=[];
  var add=function(s){L.push(s)};
  var show=function(){
    try{ohsidianShowReportModal("OHSidian 诊断",typeof ohsidianCompactLines==="function"?ohsidianCompactLines(L):L,onClose)}catch(eShow){}
  };
  /* rev198: the renderer error itself lives in <Documents|userData>/OHSidian/
     console.log (NF-016 writes error lines by default). Reading its tail here
     is what turns "插件在加载时遇到错误" into an actual stack without a PC. */
  var appendLogTail=function(){
    add("");
    add("▍日志");
    var tailL=[];
    try{
      if(typeof ohsidianLogTailLines==="function")tailL=ohsidianLogTailLines(40);
      else tailL=[];
    }catch(eLT){tailL=[]}
    for(var tli=0;tli<tailL.length;tli++){
      var tl=tailL[tli];
      if(/本会话日志|源文件共|日志文件|读取失败/.test(tl))add(tl);
    }
    try{
      add("");
      add("▍支持文件");
      add("  console.log: "+(ohsidianConsoleLogPath()||"(不可用)"));
      var errFilePath="(不可用)";
      try{if(typeof ohsidianPluginErrorsPath==="function")errFilePath=ohsidianPluginErrorsPath()||"(不可用)"}catch(eEP){}
      add("  plugin-errors.json: "+errFilePath);
    }catch(eSupport){}
  };
  try{
    add("OHSidian 补丁 "+OHSIDIAN_PATCH_REV+" · "+new Date().toISOString());
    add("");
    add("▍安全存储 (secretStorage)");
    var ss=window.app&&window.app.secretStorage;
    if(!ss){
      add("  无此 API（内核 < 1.11.4，插件不会用到）");
    }else{
      var enc="?";
      try{enc=String(ss.isEncryptionAvailable())}catch(eEnc){enc="THROWN: "+String((eEnc&&eEnc.message)||eEnc)}
      var hasAdapter=false;
      try{hasAdapter=!!ss.adapter}catch(eAd){hasAdapter=false}
      if(enc==="true"){
        add("  OK   adapter="+(hasAdapter?"有":"无")+" · isEncryptionAvailable=true（系统密钥库可用）");
      }else if(enc==="false"){
        add("  WARN adapter="+(hasAdapter?"有":"无")+" · isEncryptionAvailable=false（明文模式：插件可用，密钥不加密）");
        add("       内核会在钥匙串设置页显示\"密钥未加密\"警告，属预期");
      }else{
        add("  BAD  adapter="+(hasAdapter?"有":"无")+" · isEncryptionAvailable="+enc);
        add("       使用 app.secretStorage 的插件会静默失败（BRAT 迁移即此类）");
      }
    }
    try{
      var rawSS="window.electron.remote 不可用";
      if(window.electron&&window.electron.remote){
        rawSS="undefined";
        try{rawSS=typeof window.electron.remote.safeStorage}catch(eRaw){rawSS="THROWN: "+String((eRaw&&eRaw.message)||eRaw)}
      }
      add("  引擎 safeStorage: "+rawSS+
        (rawSS==="undefined"?"（引擎缺口；补丁已兜底为明文透传）":""));
    }catch(eR){}
    var a=window.app&&window.app.vault&&window.app.vault.adapter;
    var man=(window.app&&window.app.plugins&&window.app.plugins.manifests)||{};
    var ids=Object.keys(man);
    add("");
    add("▍插件加载状态");
    var pl=window.app&&window.app.plugins;
    var bratMan=man["obsidian42-brat"];
    add("  BRAT  manifest 版本: "+(bratMan&&bratMan.version?bratMan.version:"(未安装)"));
    var bratObj=null;
    try{bratObj=pl&&pl.plugins&&pl.plugins["obsidian42-brat"]||null}catch(eBrat){}
    add("  插件实例: "+(bratObj?"已加载":"未加载")+
      " · loadingPluginId="+(pl&&pl.loadingPluginId?pl.loadingPluginId:"(none)"));
    var repairLog=[];
    try{repairLog=ohsidianRepairPluginSettingTabs()||[]}
    catch(eRepair){repairLog=["补注册异常: "+String((eRepair&&eRepair.message)||eRepair)]}
    var pTabIds=[];
    try{
      var pTabs=(window.app.setting&&window.app.setting.pluginTabs)||[];
      for(var pti=0;pti<pTabs.length;pti++){
        var pt=pTabs[pti];
        pTabIds.push((pt&&(pt.id||(pt.plugin&&pt.plugin.manifest&&pt.plugin.manifest.id)))||"?");
      }
    }catch(ePTabs){}
    add("  已注册插件设置页("+pTabIds.length+"): "+((pTabIds.join(", "))||"(none)"));
    if(repairLog.length){
      for(var rli=0;rli<repairLog.length;rli++)add("  设置页自愈: "+repairLog[rli]);
    }else{
      add("  设置页自愈: 没有需要补注册的插件设置页");
    }
    /* rev201: recorded plugin-attributed errors (current + previous session). */
    add("");
    add("▍插件错误（最近 12 条）");
    var errList=[];
    try{errList=ohsidianEnsurePluginErrors().slice(-12)}catch(eErrList){}
    if(!errList.length){
      add("  (没有记录到插件错误)");
    }else{
      for(var eri=0;eri<errList.length;eri++){
        var ent=errList[eri];
        var when="?";
        try{when=new Date(ent.t).toISOString().slice(11,19)}catch(eWhen){}
        var prev=(ent.session!==__ohsidianPluginErrSession)?" (上次会话)":"";
        add("  ["+when+"] "+ent.plugin+prev+" · "+(ent.line||"(无消息)")+
          ((ent.count&&ent.count>1)?(" ×"+ent.count):"")+
          (ent.source?(" · 第 "+ent.source.line+" 行 / 第 "+ent.source.col+" 列"):""));
        if(ent.stack){
          var stk=String(ent.stack).split("\n").slice(0,4);
          for(var ski=0;ski<stk.length;ski++)add("      "+stk[ski]);
        }
      }
    }
    var recordFileTxt="(不可用)";
    try{if(typeof ohsidianPluginErrorsPath==="function")recordFileTxt=ohsidianPluginErrorsPath()||"(不可用)"}catch(eRF){}
    add("  记录文件: "+recordFileTxt);
    add("");
    add("▍插件清单（文件 / 加载 / 设置页）");
    if(!a||typeof a.read!=="function"){add("  仓库适配器不可用");show();return}
    /* Exactly the transform loadPlugin applies before evaluating the file
       (`d.replace(f4,"")+v4` in installPlugin), so the verdict here is the
       same verdict the kernel reaches - not a different parser. */
    var f4p=/^\/\/[@#] sourceMappingURL=data:application\/json(?:;charset[:=][^;]+)?;base64,.*$/gm;
    var v4p="\n/* nosourcemap */";
    var probeFile=function(id){
      var dir=(man[id]&&man[id].dir)||(".obsidian/plugins/"+id);
      var file=dir+"/main.js";
      return a.stat(file).then(function(st){
        var size=(st&&st.size)||0;
        /* Parsing is synchronous (~100 ms for 4 MB). A vault with twenty
           multi-MB plugins would freeze the renderer for seconds, so bodies
           above 6 MB only report their size: the probe looks for TRUNCATION,
           which by definition is the small/shorter file. */
        if(size>6*1024*1024){
          /* Unchecked != OK: a truncated >6 MB body must not be counted as
             "parseable" in the verdict. */
          return {id:id,size:size,ok:true,unchecked:true,why:"超过 6 MB，只报大小、未解析"};
        }
        return a.read(file).then(function(txt){
          var ok=true,why="";
          try{new Function(String(txt).replace(f4p,"")+v4p)}catch(eP){ok=false;why=String((eP&&eP.message)||eP)}
          if(id==="obsidian42-brat"){try{window.__ohsidianProbeBratText=String(txt)}catch(eKeepB){}
            try{window.__ohsidianProbeBratSize=size}catch(eKeepS){}}
          return {id:id,size:size,ok:ok,why:why};
        });
      }).catch(function(eF){
        return {id:id,size:-1,ok:false,why:"读取失败: "+String((eF&&eF.message)||eF)};
      });
    };
    if(!ids.length){add("  没有已安装的插件");add("");show();return}
    var limited=ids.slice(0,20);
    if(ids.length>limited.length)add("  插件较多，只检查前 "+limited.length+" 个");
    var queue=limited.slice(0),results=[];
    var step=function(){
      if(!queue.length)return Promise.resolve(results);
      var id=queue.shift();
      return probeFile(id).then(function(r){results.push(r);return step()});
    };
    step().then(function(res){
      res.sort(function(x,y){
        if(x.ok!==y.ok)return x.ok?1:-1;
        return y.size-x.size;
      });
      var bad=0,unchecked=0;
      for(var i=0;i<res.length;i++){
        var r=res[i];
        if(!r.ok)bad++;
        if(r.unchecked)unchecked++;
        var sizeTxt=r.size<0?"?":(r.size>=1048576?(Math.round(r.size/1048576*10)/10+" MB"):(Math.round(r.size/1024)+" KB"));
        var manVer=(man[r.id]&&man[r.id].version)||"";
        var isLoaded=false,isEnabled=false;
        try{isLoaded=!!(pl&&pl.plugins&&pl.plugins[r.id])}catch(eLd){}
        try{isEnabled=!!(pl&&pl.enabledPlugins&&pl.enabledPlugins.has(r.id))}catch(eEn){}
        var hasTab=false;
        try{hasTab=pTabIds.indexOf(r.id)>=0}catch(eHt){}
        var lastErr=null;
        try{
          var allErr=ohsidianEnsurePluginErrors();
          for(var qe=allErr.length-1;qe>=0;qe--){
            if(allErr[qe].plugin===r.id){lastErr=allErr[qe];break}
          }
        }catch(eLe){}
        var statusTxt=(isEnabled?"已启用":"未启用")+" · "+(isLoaded?"运行中":"未加载")+
          " · "+(hasTab?"设置页有":"设置页无");
        add("  "+(r.unchecked?"SKIP":(r.ok?"OK  ":"BAD "))+r.id+(manVer?(" v"+manVer):"")+
          " · "+sizeTxt+" · "+statusTxt+
          (r.ok?(r.why?(" · "+r.why):""):(" · 无法解析（文件可能被截断）："+r.why))+
          (lastErr?(" · ! "+(lastErr.line||"有错误记录")):""));
      }
      add("");
      /* rev199: identify WHICH build is on disk. A bundle can parse and still
         be broken (a repackaged/mirror build with a missing internal helper:
         BRAT 2.2.0 calls `R()` = getTranslations and dies with "R is not a
         function"). Known official fingerprints let support say "reinstall"
         instead of chasing the kernel. */
      var BRAT_KNOWN={"d2fb579d4e83162a":"官方 2.2.0（完整）",
        "668c9ad121c04108":"官方 2.3.0-beta.1（完整）"};
      try{
        var bratTxt=window.__ohsidianProbeBratText||"";
        if(bratTxt){
          var cr=require("crypto");
          var bratBytes=0;
          try{bratBytes=Buffer.byteLength(bratTxt,"utf8")}catch(eBB){bratBytes=bratTxt.length}
          var bratLines=bratTxt.split("\n").length;
          var bratSha=cr.createHash("sha256").update(bratTxt,"utf8").digest("hex").slice(0,16);
          /* installPlugin appends the "nosourcemap" marker (+18 B, +1 line), so a
             legitimate market install never hashes like the raw release asset.
             Strip that marker (and any sourcemap comment) before comparing. */
          var bratNorm=bratTxt;
          try{bratNorm=bratTxt.replace(/\n\/\* nosourcemap \*\/\s*$/,"").replace(f4p,"")}catch(eNorm){}
          var bratNormBytes=0;
          try{bratNormBytes=Buffer.byteLength(bratNorm,"utf8")}catch(eNB){bratNormBytes=bratNorm.length}
          var bratNormSha=cr.createHash("sha256").update(bratNorm,"utf8").digest("hex").slice(0,16);
          add("  BRAT main.js 指纹: "+bratBytes+" B · "+bratLines+" 行 · sha256(16)="+bratSha);
          if(bratNormSha!==bratSha){
            add("  归一化(去掉内核追加的 nosourcemap 标记): "+bratNormBytes+" B · "+(bratNorm.split("\n").length)+" 行 · sha256(16)="+bratNormSha);
          }
          if(BRAT_KNOWN[bratNormSha]){
            add("  判定: "+BRAT_KNOWN[bratNormSha]+"（归一化后匹配；安装时追加的 +18 B 标记属正常）");
          }else if(BRAT_KNOWN[bratSha]){
            add("  判定: "+BRAT_KNOWN[bratSha]);
          }else{
            add("  判定: 未收录的构建（可能是较新的官方版、镜像站重打包或开发版）。");
            add("        只有注册失败信息含 \"is not a function\" 时才指向 bundle 内部函数缺失；");
            add("        若只是版本较新，先用即可，不必重装；确认函数缺失再从官方市场或 GitHub Release 重装（官方 2.2.0 = 138873 B）。");
          }
          add("  i18n 函数名: "+(bratTxt.indexOf("function R(")>=0?"含 function R(（官方同构）":(bratTxt.indexOf("getTranslations")>=0?"含 getTranslations 标识":"两者都没有 —— bundle 不完整")));
        }
      }catch(eFP){add("  BRAT 指纹计算失败: "+String((eFP&&eFP.message)||eFP))}
      /* locate the failing source line from the last registration stack */
      try{
        var tabErr=window.__ohsidianPluginTabError;
        var bratTxt2=window.__ohsidianProbeBratText||"";
        if(tabErr&&tabErr.stack&&bratTxt2){
          var mm=tabErr.stack.match(/plugin:obsidian42-brat:(\d+):(\d+)/);
          if(mm){
            var errLine=parseInt(mm[1],10),errCol=parseInt(mm[2],10);
            var allLines=bratTxt2.split("\n");
            var target=allLines[errLine-1]||"";
            add("");
            add("▍BRAT 失败位置（"+tabErr.id+" · 第 "+errLine+" 行 / 第 "+errCol+" 列）");
            var seg=target.slice(Math.max(0,errCol-240),errCol+240);
            add("  "+seg);
            var gsd=bratTxt2.indexOf("getSettingDefinitions");
            if(gsd>=0){
              add("");
              add("  getSettingDefinitions 附近：" + bratTxt2.slice(gsd,gsd+420).replace(/\n/g," ⏎ "));
            }
            add("  提示: 上面若出现 R()/getTranslations 这类调用而文件里没有对应定义，");
            add("        就是 bundle 不完整；无需改内核，重装官方插件即可。");
          }
        }
      }catch(eLoc){add("  失败位置定位异常: "+String((eLoc&&eLoc.message)||eLoc))}
      add("");
      add("  可解析: "+(res.length-bad-unchecked)+" / 失败: "+bad+" / 未解析: "+unchecked);
      var diagCfgDir=(window.app&&window.app.vault&&window.app.vault.configDir)||".obsidian";
      var diagBratDir=(man["obsidian42-brat"]&&man["obsidian42-brat"].dir)||(diagCfgDir+"/plugins/obsidian42-brat");
      a.exists(diagBratDir+"/brat-migrations.json").then(function(has){
                add("  迁移标记: "+(has?"存在":"不存在"));
      },function(){}).then(function(){
        appendLogTail();
        /* rev200: reinstalling a plugin while the app runs does NOT reload it;
           the in-memory instance keeps the old code until a full restart. The
           disk mtime vs renderer boot time makes that visible (the 2026-11-22
           report showed errors from a stale instance right after a reinstall). */
        return a.stat(diagBratDir+"/main.js").then(function(stB){
          try{
            var bootAt=0;
            try{bootAt=performance.timeOrigin||0}catch(eBt){}
            var mtimeB=(stB&&stB.mtime)||0;
            if(bootAt&&mtimeB){
              add("");
              add("▍BRAT 文件时效");
              add("  本会话启动: "+new Date(bootAt).toISOString());
              add("  main.js 修改: "+new Date(mtimeB).toISOString());
              add("  状态: "+(mtimeB>bootAt+1500?"stale(文件晚于本会话启动)":"current"));
            }
          }catch(eMt){}
        },function(){});
      }).then(function(){show()});
    },function(){show()});
  }catch(eOuter){
    add("  检查失败: "+String((eOuter&&eOuter.message)||eOuter));
    appendLogTail();
    show();
  }
}
/* One-glance answer to "is the patch I am running the one we just built?".
   It reports the patch revision this file was packed with, whether the
   settings section registered (and why not), and whether the two most recent
   behavioural fixes are live. Costs nothing until someone runs it. */
var OHSIDIAN_PATCH_REV="255";
/* The frame style lives in Obsidian's GLOBAL config (<userData>/obsidian.json,
   key "frame"), not in the vault, so the renderer has to read that file itself.
   ArkTS cannot answer "did the user pick 隐藏?" on its own - this is how the
   answer becomes visible in diagnostics (and, later, to the ArkTS side). */
function ohsidianFrameStyle(){
  try{
    var fs2=require("fs"),np=require("path"),remote=require("@electron/remote");
    var p=np.join(remote.app.getPath("userData"),"obsidian.json");
    var j=JSON.parse(fs2.readFileSync(p,"utf8"));
    if(j&&typeof j.frame==="string"&&j.frame)return j.frame;
    return "(unset)";
  }catch(e){return "(unreadable: "+String(e&&e.message||e)+")"}
}
/* One-glance status for a HUMAN: four short sections, one line per fact.
   This used to dump everything (UA, body classes, element census); that is
   unreadable on a tablet and most of it was only ever needed while chasing one
   specific bug. Anything niche lives in 调试. Values that only matter when
   something is broken are merged into the line they belong to. */
/* The settings page can be built before window.app.version is populated;
   the diagnostic header already falls back to the remote app version. Share
   that lookup so both surfaces report the same Obsidian kernel version. */
function ohsidianObsidianVersion(){
  var version="";
  try{
    var obsidianApp=window.app;
    if(obsidianApp)version=obsidianApp.appVersion||obsidianApp.version||"";
  }catch(eK){}
  if(!version){
    try{version=require("@electron/remote").app.getVersion()||""}catch(eK2){}
  }
  return version?String(version):"";
}
/* rev210: every diagnostic report shares this header (facts only). */
function ohsidianDiagHead(){
  var kernel=ohsidianObsidianVersion()||"?";
  return ["补丁: "+OHSIDIAN_PATCH_REV,"内核: "+kernel];
}
/* rev210: keep facts only. Drops prose/advice lines ("请…", "建议…", "→…",
   "结论…", lines ending with 。, explanation bullets) so all three reports
   read the same: ▍section + "key: value" lines. */
function ohsidianCompactLines(lines){
  var out=[];
  var blank=false;
  var dropPrefix=/^(→|·|请|建议|提示|结论|说明|报告文件|怎么读|注意|上面|上面若|因此|所以|另外)/;
  for(var i=0;i<lines.length;i++){
    var ln=String(lines[i]===undefined?"":lines[i]);
    var t=ln.replace(/^\s+/,"");
    if(!t){
      if(!blank){out.push("");blank=true}
      continue;
    }
    blank=false;
    if(dropPrefix.test(t))continue;
    if(/。\s*$/.test(t))continue;
    out.push(ln);
  }
  while(out.length&&out[0]==="")out.shift();
  return out;
}
function ohsidianBuildStatusLines(){
  var L=ohsidianDiagHead();
  var sec=function(t){L.push("");L.push("▍"+t)};
  var row=function(k,v){L.push(k+": "+v)};
  var body=(document.body&&document.body.className)||"";
  var live="?",decor="?",insTop="?",insTopNum="?";
  try{live=ohsidianReadFrameStyle()}catch(eL){}
  try{var cfgM=readMode();decor=(cfgM&&cfgM.windowDecor)||"?";
    insTopNum=(cfgM&&cfgM.insets&&cfgM.insets.top!==undefined)?cfgM.insets.top:"?"}catch(eM){}
  try{insTop=String(insTopNum)}catch(eT){}
  try{
    var pst=window.__ohsidianPopupState||{};
    row("弹层接管",(ohsidianPopupMode==="native"?"原生(手动)":(ohsidianPopupOk?"页面弹层":"已回退"))+
      " / 自检 "+(pst.selftest||"未跑")+(pst.error?" / "+pst.error:""));
  }catch(ePst){}
  sec("窗口");
  row("样式",live+" / "+(ohsidianAppDrawsFrame()?"自绘标题栏":"系统标题条")+" / decor="+decor);
  row("安全区",insTop);
  row("布局",(body.indexOf("is-mobile")>=0?"移动":"桌面")+
    (body.indexOf("is-hidden-frameless")>=0?" / 无边框":" / 有边框")+" / "+
    Math.round(window.innerWidth)+"x"+Math.round(window.innerHeight)+"@"+(window.devicePixelRatio||"?"));
  /* 视口 vs 窗口: inner 是引擎给网页的 CSS 视口, outer 是窗口;
     inner*dpr 应约等于窗口像素尺寸, 否则内容会留白/被裁。 */
  try{
    var innerW=Math.round(window.innerWidth), innerH=Math.round(window.innerHeight);
    var dpr=window.devicePixelRatio||1;
    row("视口",innerW+"x"+innerH+"@"+dpr+
      " → "+Math.round(innerW*dpr)+"x"+Math.round(innerH*dpr)+"px");
  }catch(eVp){}
  try{
    var mq=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)");
    row("深色查询",mq?(mq.matches?"dark":"light"):"不可用");
  }catch(eMq){}
  sec("环境");
  row("沙箱",ohsidianSandboxMode()||"unknown");
  var pandocPath="?";
  try{pandocPath=ohsidianPandocPath()}catch(eP){}
  row("Pandoc",pandocPath);
  var builtin="未加载";
  try{var bp=window.__ohsidianPandoc&&window.__ohsidianPandoc.status();
    if(bp)builtin=bp.version+" / "+(bp.host||"renderer")+" / "+(bp.ready?"ready":(bp.error?"error":"lazy"))}catch(eB){}
  row("Pandoc内置",builtin);

  sec("插件");
  var installed="?",tabs="?",errors="0";
  try{installed=String(Object.keys((window.app.plugins&&window.app.plugins.manifests)||{}).length)}catch(eI){}
  try{tabs=String(((window.app.setting&&window.app.setting.pluginTabs)||[]).length)}catch(eTb){}
  try{errors=String(ohsidianEnsurePluginErrors().length)}catch(eEr){}
  row("已安装",installed);
  row("设置页",tabs);
  row("错误记录",errors);
  return ohsidianCompactLines(L);
}
var install=function(app){
  if(!app||!app.commands||typeof app.commands.addCommand!=="function")return false;
  /* rev251: the 1.16.2 vault-switch helper CS(o) is patched to call
     window.__ohsidianApp.openVaultChooser() instead of the mobile
     localStorage+reload dead end. Publish the app handle here (this block is
     a plain injected script, not a plugin - there is no onload()). */
  try{window.__ohsidianApp=app}catch(e){}
  /* Round 93 (93e): the frame default is enforced by the MAIN-PROCESS body
     patch (update-obsidian.mjs main(): Ae=D.frame==="native" becomes
     "unset counts as native"). The renderer-side migration (93b/93c/93d)
     targeted the WRONG file - frame lives in the GLOBAL config
     (<userData>/obsidian.json, the D object in main.js), NOT in the
     vault's .obsidian/app.json; vault.setConfig never touched it and the
     whole block was inert on device. Removed. */
  try{
    app.commands.addCommand({id:"ohsidian-touch-mode",name:"OHSidian: 切换触屏模式 (自动 → 触摸 → 桌面)",
      callback:function(){
        var cfg=readMode()||{};
        var cur=cfg.override||"auto";
        var next=cur==="auto"?"touch":(cur==="touch"?"desktop":"auto");
        /* Round-21: resolve the want from the REAL mode file (with the new
           override applied) instead of a hand-built {override,systemMode} probe:
           the probe bypassed the per-window entry and could resolve 'ambiguous'
           into desktop. When auto cannot be resolved yet (ambiguous identity),
           persist the choice and let the next mode-file change apply it. */
        var probe={};
        for(var pk in cfg)probe[pk]=cfg[pk];
        probe.override=next;
        var want=resolveWant(probe);
        var label=next==="auto"?(want===null?"跟随系统(暂未判定)":("系统当前: "+(want?"触摸":"桌面"))):(next==="touch"?"始终触摸":"始终桌面");
        var saved=patchModeFile({override:next});
        try{new Notice("OHSidian 触屏模式 → "+label+(saved?"":"(写入失败,重启后失效)"))}catch(e){}
        /* Manual switch is immediate, never merged: drop any auto flip that
           the pending merge window still holds, or it could fire after the user has
           already chosen a layout and reload them into the wrong one. */
        if(want!==null){ohsidianFlipSettleCancel();lastWant=want;applyMobile(want,"手动切换")}
      }});
    app.commands.addCommand({id:"ohsidian-vault-visible",name:"OHSidian: 迁移仓库到文件管理可见的位置",
      callback:function(){migrateVaultToVisibleFolder()}});
    app.commands.addCommand({id:"ohsidian-system-fonts",name:"OHSidian: 恢复系统字体 (HarmonyOS Sans)",
      callback:function(){restoreSystemFonts()}});
    /* BUG-002 fallback entry: the settings tab above may not render in every
       layout, so the same switch also lives in the command palette. */
    app.commands.addCommand({id:"ohsidian-title-buttons",name:"OHSidian: 隐藏模式下保留系统窗口按钮 开/关 (重启生效)",
      callback:function(){
        ohsidianSetKeepSystemTitleButtons(!ohsidianReadUiPrefs().keepSystemTitleButtons);
      }});
    /* Diagnostics are namespaced on purpose: every command whose only job is
       troubleshooting starts with "OHSidian 诊断:" so it reads as a tool, and
       sits next to its siblings in the palette. */
                                    try{ohsidianScheduleSettingsTab()}catch(eTab){}
    /* The ink layer needs the loopback socket even when no native video was
       opened; retry until the ArkTS page has published its port file. */
    try{
      var inkIpcTries=0;
      var inkIpcTimer=setInterval(function(){
        inkIpcTries++;
        try{
          if(ohsidianNativeIpcEnsure()||inkIpcTries>150)clearInterval(inkIpcTimer);
        }catch(eIpc){clearInterval(inkIpcTimer)}
      },2000);
      setTimeout(function(){try{ohsidianNativeIpcEnsure()}catch(eIpc0){}},1200);
    }catch(eIpcBoot){}
    /* rev220 (audit F-20): the temporary toolbar hit-test probe was removed;
       its fix (rev202 toolbar no-drag) shipped in 2.1.x. */
    /* BUG-001: install the text-over-binary write guard as early as the vault
       allows - it is the only guard that covers code paths we do not know. */
    try{ohsidianInstallWriteGuard()}catch(eWG){}
    /* NF-016 tri-state, cycled by this one command:
       仅错误(默认) -> 全量 -> 关闭 -> 仅错误 ...
       "仅错误" is the default for new/updated installs (no localStorage key),
       so a renderer failure leaves a forensic trail with zero setup; "关闭" is
       an explicit opt-out. Takes effect on the next app start (same as before). */
        /* Zoom-style font scale chooser: cycles 跟随系统 → 100% → 110% → 125% →
       150% → 100%... Written into the mode file as cfg.fontScaleOverride;
       the effective scale = override || cfg.fontScale (system). This gives
       the user an in-app choice without waiting for the system setting. */
    var FONT_STEPS=[0,"auto",1,1.1,1.25,1.5,1.75,2];
    app.commands.addCommand({id:"ohsidian-font-scale",name:"OHSidian: 界面文字缩放 (跟随系统/100%–200%)",
      callback:function(){
        var cfg=readMode()||{};
        var cur=cfg.fontScaleOverride!==undefined?cfg.fontScaleOverride:"auto";
        var idx=FONT_STEPS.indexOf(cur);
        if(idx<0)idx=0;
        idx=(idx+1)%FONT_STEPS.length;
        var next=FONT_STEPS[idx];
        var saved=next==="auto"
          ? patchModeFile(null,["fontScaleOverride"])
          : patchModeFile({fontScaleOverride:next});
        var eff=next==="auto"?(cfg.fontScale||1):next;
        lastFontScale=-1;
        applyFontScale();
        try{new Notice("OHSidian 界面文字 → "+(next==="auto"?("跟随系统 ("+Math.round((cfg.fontScale||1)*100)+"%)"):(Math.round(next*100)+"%"))+(saved?"":"（写入失败）"))}catch(e){}
      }});
    /* Font FAMILY picker: cycle through the system font families published
       by ArkTS (cfg.systemFonts, from font.getSystemFontList). "跟随系统"
       keeps the HarmonyOS Sans default (the system resolves it to the user
       chosen style font where supported); any other pick writes that
       family into Obsidian's interfaceFontFamily + textFontFamily (via
       vault.setConfig, which triggers updateFontFamily immediately and
       persists). Run the command repeatedly to cycle; current selection
       is announced each time. */
    var ohsidianFontCycle=function(){
      try{
        var v=window.app&&window.app.vault;
        if(!v||typeof v.setConfig!=="function"){try{new Notice("OHSidian: 仓库未就绪")}catch(e){}return}
        var cfg=readMode()||{};
        var fcfg=readFonts()||{};
        var fams=["@system"];
        try{
          var famSrc=fcfg.systemFonts||cfg.systemFonts;
          var list=famSrc?JSON.parse(famSrc):[];
          for(var i=0;i<list.length&&fams.length<60;i++){
            if(typeof list[i]==="string"&&list[i]&&fams.indexOf(list[i])<0)fams.push(list[i]);
          }
        }catch(e){}
        var curFamily=(function(){
          try{
            var val=v.getConfig("interfaceFontFamily");
            if(val)return val.split(",")[0].replace(/["]/g,"").trim();
          }catch(e){}
          return "";
        })();
        var idx=fams.indexOf(curFamily);
        var next=fams[(idx+1+fams.length)%fams.length]||"@system";
        var styleFamily=(function(){
          try{var f=styleFontFamilyFromCfg(readMode(),readFonts());return typeof f==="string"?f:null}catch(e){return null}
        })();
        var followLabel=styleFamily?("跟随系统("+styleFamily+")"):"跟随系统(默认栈)";
        if(next==="@system"){
          v.setConfig("interfaceFontFamily","");
          v.setConfig("textFontFamily","");
          try{
            var b=document.body;
            ["--font-interface-override","--font-text-override"].forEach(function(k){b.style.removeProperty(k)});
          }catch(e){}
          try{new Notice("OHSidian 界面字体 → "+followLabel)}catch(e){}
        }else{
          v.setConfig("interfaceFontFamily",next);
          v.setConfig("textFontFamily",next);
          try{new Notice("OHSidian 界面字体 → "+next+" (再次执行可切换下一个)")}catch(e){}
        }
      }catch(e){}
    };
    app.commands.addCommand({id:"ohsidian-font-family",name:"OHSidian: 界面字体 (跟随系统/系统字体循环)",
      callback:function(){ohsidianFontCycle()}});
    return true;
  }catch(e){return false}
};
if(window.app&&install(window.app))return;
var tries=0,timer=setInterval(function(){
  tries++;
  if(window.app&&install(window.app)){clearInterval(timer)}
  else if(tries>120){clearInterval(timer)}
},250);
}catch(e){}})();/*OHSIDIAN-PATCH-END*/

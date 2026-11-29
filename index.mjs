/**
 * code-search：工作区内的 ripgrep 检索 + 只预览不落盘的替换预览。
 *
 * 三条硬要求（写在任务口径里，也写进断言里）：
 *   ① **只在工作区内**：相对路径按工作区解析，绝对路径必须本来就在工作区里，`..` 也挡；
 *   ② **条数硬上限**：max_results 默认 50、上限 200，超了截断并如实标 `truncated`；
 *   ③ **单行输出 ≤300 字符**：每条 text 截断到 300，标 `text_truncated`。
 *
 * ripgrep 二进制来自 `@vscode/ripgrep`（它把 win32-x64 的 rg.exe 放在一个可选依赖包里）。
 * 解析用 rg 的 `--json`，不用 `--vimgrep`：上下文行在文本模式里和命中行混在一起，容易解析歪。
 */
import {t} from 'a2p2a-agents/host';
import {tool} from 'a2p2a-agents/host';
import {resolveInside, resolveWorkspaceRoot, runChild} from 'a2p2a-agents/host';

/** 默认排除的目录（rg 自己也会跳过隐藏文件与 .gitignore 里的东西，这两类不总在里面）。 */
const DEFAULT_EXCLUDES=['node_modules','.git','dist','.shen'];
const HARD_MAX_RESULTS=200;

async function loadRipgrep(){
 let mod;
 try{
  mod=await import('@vscode/ripgrep');
 }catch(error){
  throw new Error(t('plugin.code-search.load-ripgrep.missing-dependency-vscode-ripgrep', {arg1: `${String(error?.message||error).slice(0,120)}`})+
   'npm.cmd i --save --registry=https://registry.npmmirror.com @vscode/ripgrep');
 }
 const exe=mod.rgPath;
 if(!exe)throw new Error(t('plugin.code-search.load-ripgrep.vscode-ripgrep-did-return'));
 try{
  const check=await runChild(exe,['--version'],{timeoutMs:15000});
  if(check.code!==0)throw new Error(t('plugin.code-search.load-ripgrep.rg-version-exit-code', {arg1: `${check.code}`, arg2: `${check.stderr.trim().slice(0,200)}`}));
  return {exe,version:(check.stdout.split('\n')[0]||'').trim()};
 }catch(error){
  throw new Error(t('plugin.code-search.load-ripgrep.could-start-rg-exe', {exe: `${exe}`, arg2: `${String(error?.message||error).slice(0,160)}`}));
 }
}

function checkPattern(pattern){
 const text=String(pattern==null?'':pattern);
 if(!text.trim())throw new Error(t('plugin.code-search.check-pattern.pattern-cannot-empty-provide'));
 if(text.length>500)throw new Error(t('plugin.code-search.check-pattern.pattern-too-long-arg1', {arg1: `${text.length}`}));
 if(text.includes('\0'))throw new Error(t('plugin.code-search.check-pattern.pattern-contains-null-character'));
 return text;
}

/** 目标路径：默认整个工作区；给了就必须在工作区里（目录或文件都行）。 */
function resolveTarget(root,value){
 const text=String(value??'').trim();
 if(!text)return {target:root,label:'.'};
 const target=resolveInside(root,text,{label:'path',kind:'dir'});
 return {target,label:text};
}

function clip(text,maxChars){
 const flat=String(text??'').replace(/\r?\n$/,'').replace(/\r?\n/g,'⏎');
 if(flat.length<=maxChars)return {text:flat,truncated:false};
 return {text:flat.slice(0,maxChars),truncated:true};
}

/** 把 rg 的 --json 事件流解析成 [{file,line,column,text}]。 */
export function parseRipgrepJson(stdout,root,maxChars){
 const rows=[];
 for(const line of String(stdout||'').split('\n')){
  const trimmed=line.trim();
  if(!trimmed.startsWith('{'))continue;
  let event;
  try{event=JSON.parse(trimmed);}catch{continue;}
  if(event.type!=='match')continue;
  const data=event.data||{};
  const abs=data.path&&(data.path.text||'');
  if(!abs)continue;
  const relative=abs.replace(/\\/g,'/');
  const clipped=clip((data.lines&&data.lines.text)||'',maxChars);
  rows.push({
   file:relative.startsWith(root.replace(/\\/g,'/'))?relative.slice(root.replace(/\\/g,'/').length+1):relative,
   line:data.line_number??0,
   column:(data.submatches&&data.submatches[0]&&data.submatches[0].start)||0,
   text:clipped.text,
   text_truncated:clipped.truncated,
  });
 }
 return rows;
}

export default {
 async setup(api){
  const {exe,version}=await loadRipgrep();
  const configMax=Math.min(HARD_MAX_RESULTS,Math.max(1,Number(api.config.maxResults)||50));
  const configMaxChars=Math.min(300,Math.max(40,Number(api.config.maxLineChars)||300));
  const timeoutMs=Math.max(2000,Number(api.config.timeoutMs)||30000);
  api.log('info',`rg 就绪：${version}（${exe}）· 默认条数上限 ${configMax} · 单行 ≤${configMaxChars} 字符`);

  const limitOf=(asked)=>{
   if(asked==null)return configMax;
   const value=Number(asked);
   if(!Number.isInteger(value)||value<1)throw new Error(t('plugin.code-search.limit-of.invalid-max-results-arg1', {arg1: `${JSON.stringify(asked)}`}));
   return Math.min(value,HARD_MAX_RESULTS);
  };

  /** 一次 rg 调用（search 与 replace_preview 共用）。 */
  const runSearch=async({pattern,target,glob,caseSensitive,contextLines,perFileCap,exec})=>{
   const args=['--json','--no-messages','--max-count',String(perFileCap)];
   if(caseSensitive===false)args.push('-i');
   else if(caseSensitive==='smart')args.push('-S');
   if(contextLines>0)args.push('-C',String(contextLines));
   for(const name of DEFAULT_EXCLUDES)if(!glob||!String(glob).includes(name))args.push('-g',`!${name}`);
   if(glob)args.push('-g',String(glob));
   args.push('-e',pattern,'--',target);
   return runChild(exe,args,{timeoutMs,signal:exec?.signal});
  };

  api.registerTool({...tool('code_search','Search files with ripgrep inside the workspace; returns {file,line,text} rows.',
   {pattern:{type:'string'},path:{type:'string'},glob:{type:'string'},case_sensitive:{type:'boolean'},
    max_results:{type:'integer'},context_lines:{type:'integer'}},['pattern'],async(args,exec)=>{
    const root=resolveWorkspaceRoot(exec);
    const pattern=checkPattern(args.pattern);
    const {target,label}=resolveTarget(root,args.path);
    const glob=String(args.glob??'').trim();
    if(glob.length>200)throw new Error(t('plugin.code-search.setup.glob-too-long-arg1', {arg1: `${glob.length}`}));
    if(typeof args.case_sensitive!=='undefined'&&typeof args.case_sensitive!=='boolean'){
     throw new Error(t('plugin.code-search.setup.case-sensitive-must-boolean', {arg1: `${JSON.stringify(args.case_sensitive)}`}));
    }
    const limit=limitOf(args.max_results);
    const context=args.context_lines==null?0:Number(args.context_lines);
    if(!Number.isInteger(context)||context<0||context>5)throw new Error(t('plugin.code-search.setup.context-lines-must-got', {arg1: `${JSON.stringify(args.context_lines)}`}));
    // ⚠ --max-count 必须用**固定**的单文件上限，不能等于 max_results：
    //   否则 total_found 会被"这一轮要几条"污染（要 2 条时总数只剩 6，看着像仓库里就 6 处）。
    const result=await runSearch({pattern,target,glob,caseSensitive:args.case_sensitive,contextLines:context,perFileCap:HARD_MAX_RESULTS,exec});
    if(result.cancelled)throw new Error(t('plugin.code-search.setup.search-was-canceled'));
    if(result.timedOut)throw new Error(t('plugin.code-search.setup.search-timed-out-timeout-ms', {timeoutMs: `${timeoutMs}`}));
    if(result.code===2)throw new Error(t('plugin.code-search.setup.rg-failed-exit-code', {arg1: `${result.stderr.trim().slice(0,400)||t('plugin.code-search.setup.no-error-output')}`}));
    const rows=parseRipgrepJson(result.stdout,root,configMaxChars);
    const sliced=rows.slice(0,limit);
    return {ok:true,pattern,path:label,glob:glob||null,case_sensitive:args.case_sensitive!==false,
     matches:sliced.length,total_found:rows.length,truncated:rows.length>limit,limit,
     per_file_cap:HARD_MAX_RESULTS,ms:result.ms,
     results:sliced};
   }),scope:'both'});

  api.registerTool({...tool('code_replace_preview','Preview a regex replacement without writing any file.',
   {pattern:{type:'string'},replacement:{type:'string'},path:{type:'string'},glob:{type:'string'},
    case_sensitive:{type:'boolean'},max_results:{type:'integer'}},['pattern','replacement'],async(args,exec)=>{
    const root=resolveWorkspaceRoot(exec);
    const pattern=checkPattern(args.pattern);
    const replacement=String(args.replacement??'');
    if(args.replacement==null)throw new Error(t('plugin.code-search.setup.replacement-required-empty-string'));
    if(replacement.length>500)throw new Error(t('plugin.code-search.setup.replacement-too-long-arg1', {arg1: `${replacement.length}`}));
    const {target,label}=resolveTarget(root,args.path);
    const glob=String(args.glob??'').trim();
    const limit=limitOf(args.max_results);
    // 预览用 JS 正则算替换；rg 用的是 Rust regex，语法有交集也有差异，这里明说
    let jsRegex;
    try{
     jsRegex=new RegExp(pattern,'g');
    }catch(error){
     throw new Error(t('plugin.code-search.setup.cannot-preview-replacement-pattern', {arg1: `${String(error?.message||error).slice(0,160)}`})+t('plugin.code-search.setup.you-can-still-search'));
    }
    const result=await runSearch({pattern,target,glob,caseSensitive:args.case_sensitive,contextLines:0,perFileCap:HARD_MAX_RESULTS,exec});
    if(result.cancelled)throw new Error(t('plugin.code-search.setup.preview-was-canceled'));
    if(result.timedOut)throw new Error(t('plugin.code-search.setup.preview-timed-out-timeout-ms', {timeoutMs: `${timeoutMs}`}));
    if(result.code===2)throw new Error(t('plugin.code-search.setup.rg-failed-exit-code', {arg1: `${result.stderr.trim().slice(0,400)}`}));
    const rows=parseRipgrepJson(result.stdout,root,900);
    const previews=rows.slice(0,limit).map(row=>{
     const after=row.text.replace(jsRegex,replacement);
     const clipped=clip(after,configMaxChars);
     return {file:row.file,line:row.line,before:clip(row.text,configMaxChars).text,
      after:clipped.text,changed:after!==row.text,after_truncated:clipped.truncated};
    });
    return {ok:true,preview_only:true,wrote:false,pattern,replacement,path:label,
     matches:previews.length,total_found:rows.length,truncated:rows.length>limit,limit,
     would_change:previews.filter(row=>row.changed).length,
     note:t('plugin.code-search.setup.preview-only-no-files'),
     files:[...new Set(previews.map(row=>row.file))],results:previews};
   }),scope:'both'});

  return () => {};
 },
};
